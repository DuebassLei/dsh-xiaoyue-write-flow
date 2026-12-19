// src/library-jobs.js
// 图库后台任务：文生图、图生图（Phase 4 追加局部重绘与整图改写）。任务在进程内跑，结果写进素材库。
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { generateCoverImage } from './cover.js'
import { acceptsReferenceImage, providerMeta } from './cover-options.js'
import { addAssetRecord, libraryStoreFor, saveLibraryFile } from './image-library.js'
import { loadInlineStyle } from './inline-skill.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { readRefImage, toDataUrl } from './library-refs.js'
import { hasImageProviderAuth, imageProviderConfig, readSettings } from './settings.js'

export const LIBRARY_ASPECTS = {
  cover: { ratio: [47, 20], dims: [3008, 1280], bailian: '2048*872', label: '2.35:1', gemini: '21:9' },
  inline: { ratio: [16, 9], dims: [2048, 1152], bailian: '2048*1152', label: '16:9', gemini: '16:9' },
  square: { ratio: [1, 1], dims: [2048, 2048], bailian: '1536*1536', label: '1:1', gemini: '1:1' },
  portrait: { ratio: [3, 4], dims: [1536, 2048], bailian: '1536*2048', label: '3:4', gemini: '3:4' },
}
const KEEP_FINISHED_MS = 10 * 60 * 1000
const jobTables = new WeakMap()

function redactSecret(text, apiKey) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (apiKey) out = out.split(apiKey).join('[已隐藏]')
  return out
    .replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
    .replace(/x-goog-api-key[:=\s]+\S+/gi, 'x-goog-api-key [已隐藏]')
}

export function formatLibraryJobError(err, apiKey = '') {
  if (err?.name === 'TimeoutError') return '生成超时，请重试。'
  const base = redactSecret(err?.message || String(err || '未知错误'), apiKey)
  const details = []
  const seen = new Set()
  const collect = node => {
    if (!node || typeof node !== 'object' || seen.has(node) || details.length >= 3) return
    seen.add(node)
    const code = typeof node.code === 'string' && node.code.trim() ? node.code.trim() : ''
    const msg = typeof node.message === 'string' ? redactSecret(node.message, apiKey) : ''
    const piece = code && msg && !msg.includes(code) ? `${code}: ${msg}` : (msg || code)
    if (piece && !base.includes(piece) && !details.includes(piece)) details.push(piece)
    if (Array.isArray(node.errors)) {
      for (const sub of node.errors) collect(sub)
    }
    if (node.cause) collect(node.cause)
  }
  if (err?.cause && !(err.cause?.name === 'TimeoutError' && /超时|600 秒/.test(base))) collect(err.cause)
  return details.length ? `${base}（${details.join('；')}）` : base
}

export function libraryImageOptions(provider, aspect) {
  const spec = LIBRARY_ASPECTS[aspect]
  if (!spec) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  if (provider === 'gemini') return { resolution: '2K', size: '2K', aspectRatio: spec.gemini }
  if (provider === 'openai-compat') return { aspectRatio: aspect === 'cover' ? '47:20' : spec.gemini }
  const dims = provider === 'bailian' ? spec.bailian : `${spec.dims[0]}x${spec.dims[1]}`
  return { resolution: dims, size: dims, ...(provider === 'chatgpt-sub' ? { aspectRatio: spec.gemini } : {}) }
}

export function buildLibraryPrompt({ prompt, aspect, style = null, hasReference = false }) {
  const spec = LIBRARY_ASPECTS[aspect]
  return [
    ...(style ? [style.content, ...(style.guidance ? ['STYLE USAGE GUIDANCE:', style.guidance] : [])] : []),
    ...(hasReference ? ['Use the supplied reference image as the visual starting point. Keep its subject and composition unless the request below says otherwise.'] : []),
    String(prompt).trim(),
    `Compose for a ${spec.label} frame and keep every important element inside the frame. Do not add watermarks or signatures.`,
  ].join('\n\n')
}

function table(store) {
  if (!jobTables.has(store)) jobTables.set(store, new Map())
  return jobTables.get(store)
}

export function listLibraryJobs(store) {
  const jobs = table(store)
  const now = Date.now()
  for (const [id, job] of jobs) if (job.finishedAt && now - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id)
  return [...jobs.values()]
    .map(({ finishedAt: _finishedAt, mask, ...job }) => ({ ...job, hasMask: Boolean(mask) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function getLibraryJobMask(store, jobId) {
  const jobs = table(store)
  const now = Date.now()
  for (const [id, job] of jobs) if (job.finishedAt && now - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id)
  const job = jobs.get(String(jobId ?? ''))
  if (!job?.mask) throw Object.assign(new Error('未找到对应的涂抹区域，可能已过期。'), { status: 404 })
  return job.mask
}

export function dismissLibraryJob(store, jobId) {
  const id = typeof jobId === 'string' ? jobId.trim() : ''
  if (!id) return false
  const jobs = table(store)
  const job = jobs.get(id)
  if (!job || job.status === 'running') return false
  return jobs.delete(id)
}

export async function resolveImageProvider(root) {
  const settings = await readSettings(root)
  const provider = settings.coverProvider
  const meta = providerMeta(provider)
  if (!(await hasImageProviderAuth(root, settings, provider))) throw Object.assign(new Error(meta.missingKeyError), { status: 400 })
  return { provider, ...imageProviderConfig(settings, provider), acceptsReference: acceptsReferenceImage(provider, settings) }
}

export async function validateGenerateInput(deps, body) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) throw Object.assign(new Error('请先写一句提示词。'), { status: 400 })
  if (prompt.length > 2000) throw Object.assign(new Error('提示词不能超过 2000 字。'), { status: 400 })
  if (!LIBRARY_ASPECTS[body.aspect]) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  const count = body.count ?? 1
  if (!Number.isInteger(count) || count < 1 || count > 4) throw Object.assign(new Error('生成张数需要在 1 至 4 之间。'), { status: 400 })
  let bindTo = null
  if (body.bindTo != null) {
    const target = body.bindTo?.target
    if (target !== 'cover' && target !== 'inline' && target !== 'bag') {
      throw Object.assign(new Error('生成后仅支持绑定到封面候选、正文插图或选题袋。'), { status: 400 })
    }
    if ((target === 'cover' || target === 'inline') && !body.bindTo.articleId) {
      throw Object.assign(new Error('请选择要绑定的文章。'), { status: 400 })
    }
    if (target === 'inline') {
      if (!body.bindTo.blockId) throw Object.assign(new Error('请选择要挂插图的段落。'), { status: 400 })
      if (count > 1) throw Object.assign(new Error('预选绑定到插图段落时，每次只能生成 1 张。'), { status: 400 })
    }
    if (target === 'bag' && !body.bindTo.bagId) throw Object.assign(new Error('请选择要绑定的选题袋。'), { status: 400 })
    bindTo = {
      target,
      articleId: body.bindTo.articleId ?? null,
      blockId: body.bindTo.blockId ?? null,
      bagId: body.bindTo.bagId ?? null,
    }
  }
  const styleId = body.styleId || null
  const style = styleId ? await loadInlineStyle(styleId, join(deps.store.root, 'skills'), { storeRoot: deps.store.root }) : null
  const retryJobId = typeof body.retryJobId === 'string' && body.retryJobId.trim() ? body.retryJobId.trim() : null
  return { prompt, aspect: body.aspect, count, styleId, style, referenceRef: body.referenceRef ?? null, bindTo, retryJobId }
}

/** 启动文生图或图生图；立即返回任务对象，结果异步写入素材库。 */
export async function startLibraryGeneration(deps, input, { bindAfter = null } = {}) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const provider = await resolveImageProvider(store.root)
  if (input.referenceRef && !provider.acceptsReference) {
    throw Object.assign(new Error('当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。'), { status: 400 })
  }
  const libraryStore = libraryStoreFor(store)
  let referenceImage = null
  if (input.referenceRef) {
    const [state, library] = await Promise.all([store.read(), libraryStore.read()])
    referenceImage = toDataUrl(await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, input.referenceRef))
  }
  const job = {
    id: randomUUID(), kind: input.referenceRef ? 'img2img' : 'generate', status: 'running',
    prompt: input.prompt, aspect: input.aspect, count: input.count,
    styleId: input.styleId ?? null,
    referenceRef: input.referenceRef ?? null,
    bindTo: input.bindTo ?? null,
    done: 0, assetIds: [], errors: [], bindErrors: [],
    createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `gen-${job.id.slice(0, 8)}`, { ownerId, host: hostLabel, label: '图库生图', kind: 'library', jobId: job.id })
  table(store).set(job.id, job)
  if (input.retryJobId) dismissLibraryJob(store, input.retryJobId)
  const prompt = buildLibraryPrompt({ ...input, hasReference: Boolean(referenceImage) })
  const options = { ...libraryImageOptions(provider.provider, input.aspect), apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl, ...(provider.compat ? { compat: provider.compat } : {}), format: 'png', referenceImage, storeRoot: store.root, subject: '图片' }
  const run = async () => {
    const { toRatio } = await import('../dist/image-ops.mjs')
    for (let index = 1; index <= input.count; index++) {
      let record = null
      try {
        const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
        const file = await saveLibraryFile(store.root, toRatio(raw, LIBRARY_ASPECTS[input.aspect].ratio))
        record = await libraryStore.update(state => addAssetRecord(state, {
          file, origin: job.kind, prompt: input.prompt, provider: provider.provider, model: provider.model,
          parentRef: input.referenceRef ?? null,
        }))
        job.assetIds.push(record.id)
      } catch (err) {
        const reason = formatLibraryJobError(err, provider.apiKey)
        console.error(`[library-jobs] ${job.kind} failed (job=${job.id}, provider=${provider.provider}, model=${provider.model || '-'}, baseUrl=${provider.baseUrl || 'default'}, index=${index}): ${reason}`)
        job.errors.push(`第 ${index} 张：${reason}`)
        if (err.nonRetryable) {
          job.done = index
          break
        }
        job.done = index
        continue
      }
      if (bindAfter && record) {
        try {
          await bindAfter(record)
        } catch (err) {
          job.bindErrors.push(`第 ${index} 张绑定失败：${err.message}`)
        }
      }
      job.done = index
    }
  }
  run().finally(() => {
    job.status = !job.assetIds.length ? 'failed' : (job.errors.length || job.bindErrors.length) ? 'partial' : 'succeeded'
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}

export const INPAINT_PROMPT = instruction => [
  'Edit the supplied image. A bright magenta outline marks the only region you may change.',
  `Inside that region: ${instruction}`,
  'Outside the outline, reproduce the image exactly: same composition, framing, colors, text and details.',
  'Do not draw the magenta outline in the result. Keep the same aspect ratio.',
].join('\n')

export const REWRITE_PROMPT = instruction => [
  'Use the supplied image as the base.',
  instruction,
  'Keep the overall composition and aspect ratio unless the instruction asks otherwise. Do not add watermarks, logos or extra text.',
].join('\n')

const nearestAspect = (width, height) => {
  const ratio = width / height
  return Object.entries(LIBRARY_ASPECTS).sort(([, a], [, b]) => Math.abs(a.ratio[0] / a.ratio[1] - ratio) - Math.abs(b.ratio[0] / b.ratio[1] - ratio))[0][0]
}

export async function startLibraryEdit(deps, body) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  if (!instruction) throw Object.assign(new Error('请先写一句改法。'), { status: 400 })
  if (instruction.length > 1000) throw Object.assign(new Error('改法不能超过 1000 字。'), { status: 400 })
  if (!['inpaint', 'rewrite'].includes(body.mode)) throw Object.assign(new Error('精修方式无效。'), { status: 400 })
  let mask = null
  if (body.mode === 'inpaint') {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.mask ?? ''))
    if (!match) throw Object.assign(new Error('请先涂出要修改的区域。'), { status: 400 })
    mask = Buffer.from(match[1], 'base64')
  }
  const provider = await resolveImageProvider(store.root)
  if (!provider.acceptsReference) {
    throw Object.assign(new Error('当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。'), { status: 400 })
  }
  const libraryStore = libraryStoreFor(store)
  const [state, library] = await Promise.all([store.read(), libraryStore.read()])
  const original = await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, body.ref)
  const ops = await import('../dist/image-ops.mjs')
  const { width, height } = ops.decodeImage(original)
  const reference = body.mode === 'inpaint' ? ops.inpaintReference(original, mask) : original
  const job = {
    id: randomUUID(), kind: body.mode, status: 'running', prompt: instruction, aspect: nearestAspect(width, height),
    referenceRef: body.ref ?? null,
    mask: body.mode === 'inpaint' ? String(body.mask) : null,
    count: 1, done: 0, assetIds: [], errors: [], bindErrors: [], createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `edit-${job.id.slice(0, 8)}`, {
    ownerId, host: hostLabel, label: body.mode === 'inpaint' ? '局部重绘' : '整图改写', kind: 'library', jobId: job.id,
  })
  table(store).set(job.id, job)
  if (body.retryJobId) dismissLibraryJob(store, body.retryJobId)
  const prompt = body.mode === 'inpaint' ? INPAINT_PROMPT(instruction) : REWRITE_PROMPT(instruction)
  const options = {
    ...libraryImageOptions(provider.provider, job.aspect),
    apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl,
    ...(provider.compat ? { compat: provider.compat } : {}),
    format: 'png', referenceImage: toDataUrl(reference), storeRoot: store.root, subject: '图片',
  }
  const run = async () => {
    try {
      const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
      const finished = body.mode === 'inpaint'
        ? ops.finishInpaint(original, raw, mask)
        : ops.encodeImage(ops.fitToSize(ops.decodeImage(raw), width, height), 'png')
      const file = await saveLibraryFile(store.root, finished)
      const record = await libraryStore.update(next => addAssetRecord(next, {
        file, origin: body.mode, prompt: instruction, provider: provider.provider, model: provider.model, parentRef: body.ref,
      }))
      job.assetIds.push(record.id)
    } catch (err) {
      const reason = formatLibraryJobError(err, provider.apiKey)
      console.error(`[library-jobs] ${job.kind} failed (job=${job.id}, provider=${provider.provider}, model=${provider.model || '-'}, baseUrl=${provider.baseUrl || 'default'}): ${reason}`)
      job.errors.push(reason)
    } finally {
      job.done = 1
    }
  }
  run().finally(() => {
    job.status = job.assetIds.length ? 'succeeded' : 'failed'
    if (job.status === 'succeeded') job.mask = null
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}

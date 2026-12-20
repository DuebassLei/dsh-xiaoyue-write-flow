// src/studio-runner.js
// 画室执行引擎：串行逐张生成、失败隔离、非重试错误中断、取消、重试、恢复与跨进程 job lease。
import { generateCoverImage } from './cover.js'
import { providerMeta } from './cover-options.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { hasImageProviderAuth, imageProviderConfig, readSettings } from './settings.js'
import { loadCatalog, readPackImage } from './studio-catalog.js'
import { resolveProviderModel, studioAspectFor, studioCapabilities, studioSize } from './studio-options.js'
import { comicPageCharacters, composeStudioPrompt, shouldAttachStyleReference } from './studio-prompt.js'
import {
  listStudioJobs, readStudioItemImage, readStudioJob, readStudioRefImage,
  removeStudioItemImage, saveStudioJob, writeStudioItemImage,
} from './studio-store.js'

const BUSY_RETRY_MS = 1200
const runnerStates = new Map()

function stateFor(root) {
  if (!runnerStates.has(root)) {
    runnerStates.set(root, { busy: false, kicked: false, timer: null, options: null })
  }
  return runnerStates.get(root)
}

function redactSecret(text, apiKey) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (apiKey) out = out.split(apiKey).join('[已隐藏]')
  return out
    .replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
    .replace(/x-goog-api-key[:=\s]+\S+/gi, 'x-goog-api-key [已隐藏]')
}

/** 从图片字节识别格式；不是受支持图片时返回 null。 */
export function detectStudioImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

export function formatStudioError(err, apiKey = '') {
  if (err?.code === 'MINIMAX_TIMEOUT') {
    return redactSecret(err?.message || 'MiniMax 生成已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。', apiKey)
  }
  if (err?.name === 'TimeoutError') return '生成超时，请重试。'
  return redactSecret(err?.message || '生成失败，请重试。', apiKey)
}

const NON_RETRYABLE_RE = /(鉴权失败|鉴权|API\s*Key|余额|额度不足|无权|未开通|模型不存在|已下线|内容安全审核|内容审核|不支持.*格式|资源包尚未就绪|未知的.*编号|无法使用参考图)/i

/** nonRetryable（鉴权失败、余额不足、内容审核、配置缺失）时中断剩余项。 */
export function isNonRetryableStudioError(err, message = '') {
  if (err?.nonRetryable === true) return true
  if (err?.code === 'MINIMAX_TIMEOUT') return true
  if (err?.name === 'TimeoutError') return false
  const text = String(message || err?.message || '')
  return NON_RETRYABLE_RE.test(text)
}

export const toDataUrl = (mimeType, buffer) => `data:${mimeType || 'image/png'};base64,${Buffer.from(buffer).toString('base64')}`

function touch(job) {
  job.updatedAt = new Date().toISOString()
}

async function patchJob(root, jobId, mutate) {
  const job = await readStudioJob(root, jobId)
  let result
  try { result = await mutate(job) } catch (err) { result = undefined }
  touch(job)
  await saveStudioJob(root, job)
  return { job, result }
}

async function collectItemAttachments({ root, job, item, recipe, characters, settings, env, catalog, fetchImpl, model, limit }) {
  const attachments = []
  let dropped = 0
  const add = (role, image) => { if (image && typeof image === 'string') attachments.push({ role, image }) }

  // 1) 用户参考图：只认可 job 内已落盘的 assetId 或安全 URL，不读取本地任意路径。
  const refs = Array.isArray(item.refs) && item.refs.length ? item.refs : (Array.isArray(recipe.refs) ? recipe.refs : [])
  let userCount = 0
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object') continue
    const role = typeof ref.role === 'string' && ref.role ? ref.role : 'style'
    if (ref.assetId) {
      try {
        const file = await readStudioRefImage(root, job.id, ref.assetId)
        add(role, toDataUrl(file.mimeType, file.buffer))
        userCount++
      } catch { /* 参考图缺失则跳过 */ }
      continue
    }
    if (typeof ref.url === 'string') {
      const url = ref.url.trim()
      if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(url)) {
        add(role, url.replace(/\s+/g, ''))
        userCount++
      } else if (/^https?:\/\//i.test(url)) {
        add(role, url)
        userCount++
      }
    }
    // ref.path 一律忽略（防读取本地任意路径）
  }
  if (userCount > 0 && limit <= 0) {
    const err = new Error('当前生图模型无法使用参考图，请移除参考图或更换模型。')
    err.nonRetryable = true
    throw err
  }

  // 2) 漫画角色参考图（受参考图名额限制；排在首图锚点之前，单参考图模型优先保留角色参考图）。
  const enabled = characters.filter(c => c && c.useReferences !== false)
  const characterRefs = enabled.map(c => ({ characterName: c.name, assetId: c.assetId }))
  if (job.mode === 'comic' && item.scene?.assetId) characterRefs.push({ role: 'scene', assetId: item.scene.assetId })
  for (const c of enabled) {
    for (const ref of Array.isArray(c.extraRefs) ? c.extraRefs : []) {
      if (ref?.assetId) characterRefs.push({ characterName: c.name, assetId: ref.assetId, type: ref.type })
    }
  }
  for (const { role = 'subject', characterName, assetId, type } of characterRefs) {
    if (!assetId) continue
    if (attachments.length >= limit) { dropped++; continue }
    try {
      const file = await readStudioRefImage(root, job.id, assetId)
      attachments.push({ role, characterName, type, image: toDataUrl(file.mimeType, file.buffer) })
    } catch { /* 跳过缺失角色参考图 */ }
  }

  // 3) 首图锚点（已成功的样张）用于系列/漫图其余页保持统一；锚点张自身不附。
  let hasAnchor = false
  if (job.anchorItemId && job.anchorItemId !== item.id) {
    const anchorItem = job.items.find((it) => it.id === job.anchorItemId)
    if (anchorItem && anchorItem.status === 'succeeded' && anchorItem.file && item.index !== anchorItem.index) {
      try {
        const file = await readStudioItemImage(root, job.id, anchorItem.id, job)
        add('anchor', toDataUrl(file.mimeType, file.buffer))
        hasAnchor = true
      } catch { hasAnchor = false }
    }
  }

  // 4) 自动附加画风参考图（仅本地/缓存资源包，懒下载失败则跳过）。
  const promptMode = item.promptLibraryText ? item.promptLibraryMode : recipe.promptLibraryMode
  if (recipe.style && limit > 0 && promptMode !== 'raw') {
    let attach = false
    try { attach = shouldAttachStyleReference(recipe.style, model, catalog) } catch { attach = false }
    if (attach) {
      try {
        const img = await readPackImage(root, 'style', recipe.style, { settings, env, fetchImpl })
        const buf = Buffer.isBuffer(img?.buffer) ? img.buffer : Buffer.from(img?.buffer ?? [])
        add('style', toDataUrl(img?.contentType || 'image/webp', buf))
      } catch { /* 画风参考图缺失则跳过 */ }
    }
  }

  const capped = limit > 0 ? attachments.slice(0, limit) : []
  dropped += Math.max(0, attachments.length - capped.length)
  const anchorIndex = capped.findIndex((a) => a.role === 'anchor')
  return {
    attachments: capped,
    anchor: anchorIndex >= 0 && hasAnchor,
    anchorNumber: anchorIndex >= 0 ? anchorIndex + 1 : 1,
    dropped,
  }
}

async function buildItemPrompt({ root, job, item, settings, env, catalog, fetchImpl, model, limit }) {
  const recipe = job.recipe && typeof job.recipe === 'object' ? job.recipe : {}
  const characters = job.mode === 'comic' ? comicPageCharacters(recipe.comic?.characterRefs, item.characterIds) : []
  const collected = await collectItemAttachments({ root, job, item, recipe, characters, settings, env, catalog, fetchImpl, model, limit })

  let prevTheme = ''
  if (job.mode === 'comic' && item.index > 0) {
    const prev = job.items[item.index - 1]
    if (prev && typeof prev.theme === 'string') prevTheme = prev.theme.trim().slice(0, 120)
  }

  const anchorDirectiveRequested = job.anchor !== false && recipe.anchor !== false
  const anchor = anchorDirectiveRequested && collected.anchor
  const mode = job.mode === 'comic' ? 'comic' : (job.mode === 'edit' ? 'edit' : (job.mode === 'series' ? 'series' : 'single'))

  const promptResult = await composeStudioPrompt(recipe, item, {
    root,
    catalog,
    mode,
    outline: typeof job.seriesOutline === 'string' ? job.seriesOutline : '',
    anchor,
    anchorNumber: collected.anchorNumber,
    attachments: collected.attachments.map(({ role, characterName, type }) => ({ role, characterName, type })),
    characters,
    prevTheme,
    redraw: mode === 'edit' || job.redraw === true || item.redraw === true,
  })

  return {
    prompt: promptResult.prompt,
    promptResult,
    attachments: collected.attachments,
    referenceImages: collected.attachments.map((a) => a.image),
    dropped: collected.dropped,
  }
}

export function buildStudioProviderOptions({ provider, model, resolution, ratio, config, referenceImages, storeRoot }) {
  const options = {
    apiKey: config.apiKey,
    model: model || config.model,
    resolution,
    format: 'png',
    referenceImage: referenceImages[0] ?? null,
    referenceImages,
    storeRoot,
    subject: '图片',
  }
  if (config.baseUrl) options.baseUrl = config.baseUrl
  if (config.compat) options.compat = config.compat
  if (provider === 'gemini') {
    options.aspectRatio = studioAspectFor(provider, ratio)
  } else if (provider === 'openai') {
    options.size = studioSize(provider, ratio, resolution)
  } else if (provider === 'chatgpt-sub') {
    options.size = studioSize(provider, ratio, resolution)
    options.aspectRatio = ratio
  } else if (provider === 'openai-compat') {
    options.size = studioSize(provider, ratio, resolution)
    options.aspectRatio = ratio
  } else {
    options.size = studioSize(provider, ratio, resolution)
  }
  return options
}

export function computeStudioIdleStatus(job) {
  const items = Array.isArray(job?.items) ? job.items : []
  const succeeded = items.filter((i) => i.status === 'succeeded').length
  const failed = items.filter((i) => i.status === 'failed').length
  const pending = items.filter((i) => i.status === 'pending' || i.status === 'interrupted' || i.status === 'running').length
  if (pending > 0) return succeeded > 0 ? 'partial' : (failed > 0 ? 'failed' : 'queued')
  if (failed === 0) {
    if (succeeded === items.length) return 'succeeded'
    if (succeeded > 0) return 'partial'
    return items.some((i) => i.status === 'canceled') ? 'canceled' : 'succeeded'
  }
  return succeeded > 0 ? 'partial' : 'failed'
}

function pickSampleTarget(job) {
  if (!job.items.length) return null
  if (job.anchorItemId) {
    const byId = job.items.find((it) => it.id === job.anchorItemId)
    if (byId) return byId
  }
  const idx = Number.isInteger(job.anchorIndex) && job.anchorIndex >= 0 && job.anchorIndex < job.items.length ? job.anchorIndex : 0
  return job.items[idx] ?? null
}

function collectTargets(job) {
  const pendingish = (s) => s === 'pending' || s === 'interrupted'
  if (job.sampleOnly) {
    const t = pickSampleTarget(job)
    if (!t) return []
    if (t.status === 'succeeded') return []
    if (pendingish(t.status) || t.status === 'failed') return [t.id]
    return []
  }
  return job.items.filter((it) => pendingish(it.status)).map((it) => it.id)
}

export async function resolveRunConfig({ settings, env, recipe }) {
  const provider = recipe.provider || settings.coverProvider || 'ark'
  const config = imageProviderConfig(settings, provider, env)
  let configured = ''
  try { configured = resolveProviderModel(settings, provider) || '' } catch { configured = '' }
  const model = String(recipe.model || config.model || configured || '').trim()
  const resolution = recipe.resolution || '2K'
  return { provider, config, model, resolution }
}

async function executeStudioJob(options, jobId) {
  const root = options.root
  const env = options.env ?? null
  const fetchImpl = options.fetchImpl
  const settings = options.settings ?? await readSettings(root)
  const initial = await readStudioJob(root, jobId)
  if (initial.status === 'canceled' || initial.status === 'succeeded' || initial.status === 'failed' || initial.status === 'interrupted' || initial.status === 'partial') return initial

  const recipe = initial.recipe && typeof initial.recipe === 'object' ? initial.recipe : {}
  const { provider, config, model, resolution } = await resolveRunConfig({ root, settings, env, recipe })
  const apiKey = config.apiKey || ''
  const catalog = await loadCatalog({ root, settings, env })

  if (initial.sampleOnly) {
    const t = pickSampleTarget(initial)
    if (t && t.status === 'succeeded' && !initial.anchorItemId) {
      await patchJob(root, jobId, (j) => { if (!j.anchorItemId) j.anchorItemId = t.id })
    }
  }
  let job = await readStudioJob(root, jobId)
  const targets = collectTargets(job)

  if (!targets.length) {
    const { job: done } = await patchJob(root, jobId, (j) => { if (j.status !== 'canceled') j.status = computeStudioIdleStatus(j) })
    return done
  }

  if (recipe.style && !catalog?.ready && !String(recipe.style).startsWith('local:')) {
    const message = '画室资源包尚未就绪，请先同步资源包或配置本地资源目录。'
    await patchJob(root, jobId, (j) => {
      if (j.status === 'canceled') return
      for (const id of targets) {
        const it = j.items.find((x) => x.id === id)
        if (it && it.status !== 'succeeded') { it.status = 'failed'; it.error = message }
      }
    })
    return finalizeStudioJob(root, jobId)
  }

  if (!(await hasImageProviderAuth(root, settings, provider, env))) {
    const message = providerMeta(provider).missingKeyError
    await patchJob(root, jobId, (j) => {
      if (j.status === 'canceled') return
      for (const id of targets) {
        const it = j.items.find((x) => x.id === id)
        if (it && it.status !== 'succeeded') { it.status = 'failed'; it.error = message }
      }
    })
    return finalizeStudioJob(root, jobId)
  }

  const cap = studioCapabilities({ provider, model, resolution, settings, catalog })
  const limit = Number.isFinite(cap?.maxReferenceImages) ? Math.max(0, cap.maxReferenceImages) : 0

  for (const targetId of targets) {
    const { job: current, result: started } = await patchJob(root, jobId, (j) => {
      if (j.status === 'canceled') return false
      const it = j.items.find((x) => x.id === targetId)
      if (!it) return false
      const allowed = j.sampleOnly ? (it.status === 'pending' || it.status === 'interrupted' || it.status === 'failed') : (it.status === 'pending' || it.status === 'interrupted')
      if (!allowed) return false
      it.status = 'running'
      it.attempts = (it.attempts || 0) + 1
      it.error = ''
      j.stage = j.sampleOnly ? 'sample' : 'generating'
      return true
    })
    if (!started) {
      if (current.status === 'canceled') break
      continue
    }
    const item = current.items.find((x) => x.id === targetId)
    const startedAt = Date.now()
    let built = null
    try {
      built = await buildItemPrompt({ root, job: current, item, settings, env, catalog, fetchImpl: fetchImpl || fetch, model, limit })
      const ratio = item.ratio || recipe.ratio || '1:1'
      const providerOptions = buildStudioProviderOptions({
        provider, model, resolution, ratio, config,
        referenceImages: built.referenceImages,
        storeRoot: root,
      })
      const raw = await generateCoverImage(provider, built.prompt, providerOptions, fetchImpl)
      const format = detectStudioImageFormat(raw)
      if (!format) throw new Error('生成结果不是有效的图片。')
      const saved = await writeStudioItemImage(root, jobId, targetId, raw, format)
      await patchJob(root, jobId, (j) => {
        const it = j.items.find((x) => x.id === targetId)
        if (!it) return
        if (it.file && it.file !== saved.file) removeStudioItemImage(root, jobId, it).catch(() => {})
        it.status = 'succeeded'
        it.error = ''
        it.prompt = built.prompt
        it.file = saved.file
        it.format = saved.format
        it.assetId = targetId
        it.width = null
        it.height = null
        it.durationMs = Date.now() - startedAt
        if (!j.anchorItemId) j.anchorItemId = targetId
      })
    } catch (err) {
      const message = formatStudioError(err, apiKey, provider)
      const { job: latest } = await patchJob(root, jobId, (j) => {
        const it = j.items.find((x) => x.id === targetId)
        if (!it) return
        if (built) it.prompt = built.prompt
        if (j.status === 'canceled') { it.status = 'canceled'; it.error = ''; return }
        it.status = 'failed'
        it.error = message
        it.durationMs = Date.now() - startedAt
      })
      if (latest.status === 'canceled') break
      if (isNonRetryableStudioError(err, message)) break
    }
  }

  return finalizeStudioJob(root, jobId)
}

async function finalizeStudioJob(root, jobId) {
  const { job } = await patchJob(root, jobId, (j) => {
    if (j.status === 'canceled') return
    j.status = computeStudioIdleStatus(j)
  })
  return job
}

function scheduleBusyRetry(root) {
  const state = stateFor(root)
  if (state.timer) return
  state.timer = setTimeout(() => {
    state.timer = null
    const opts = state.options
    if (opts) kickStudioRunner(opts)
  }, BUSY_RETRY_MS)
  if (typeof state.timer.unref === 'function') state.timer.unref()
}

export function kickStudioRunner(options) {
  if (!options?.root) return
  const root = options.root
  const state = stateFor(root)
  state.options = { ...(state.options ?? {}), ...options }
  if (state.timer) { clearTimeout(state.timer); state.timer = null }
  if (state.busy) { state.kicked = true; return }
  state.busy = true
  Promise.resolve().then(async () => {
    try {
      await processStudioQueue(state.options)
    } catch (err) {
      console.error(`[画室] 生成队列执行异常：${redactSecret(err?.message || '')}`)
    }
    state.busy = false
    if (state.kicked) {
      state.kicked = false
      kickStudioRunner(state.options)
    }
  })
}

/** 同步执行一轮生成泵（测试或 CLI 可直接调用）。 */
export async function processStudioQueue(options = {}) {
  const root = options.root
  if (!root) throw new Error('缺少画室存储目录。')
  const state = stateFor(root)
  state.options = { ...(state.options ?? {}), ...options }
  const leaseOwner = () => ({
    ownerId: state.options.ownerId ?? null,
    host: state.options.hostLabel || 'dsh',
    label: '画室生成',
    kind: 'studio',
  })

  let processed = 0
  const queuedJobs = async () => (await listStudioJobs(root))
    .filter((j) => j.status === 'queued')
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))

  if (!(await queuedJobs()).length) return { processed, busy: false }

  let globalLease = null
  try {
    globalLease = acquireJobLeaseSync(root, 'studio-global', 'studio', leaseOwner())
  } catch (err) {
    if (err?.status === 409 || err?.code === 'CROSS_HOST_JOB_BUSY') {
      scheduleBusyRetry(root)
      return { processed, busy: true }
    }
    throw err
  }

  try {
    while (true) {
      const queued = await queuedJobs()
      if (!queued.length) break
      let picked = null
      let jobLease = null
      for (const cand of queued) {
        try {
          jobLease = acquireJobLeaseSync(root, cand.id, 'studio', { ...leaseOwner(), jobId: cand.id })
          picked = cand
          break
        } catch (err) {
          if (err?.status === 409 || err?.code === 'CROSS_HOST_JOB_BUSY') continue
          throw err
        }
      }
      if (!picked) { scheduleBusyRetry(root); break }
      try {
        await executeStudioJob(state.options, picked.id)
        processed += 1
      } finally {
        try { jobLease.release() } catch { /* 忽略释放异常 */ }
      }
    }
  } finally {
    try { globalLease.release() } catch { /* 忽略释放异常 */ }
  }
  return { processed, busy: false }
}

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export async function queueStudioJob({ root, jobId, settings = null, fetchImpl, ownerId = null, hostLabel = 'dsh', env = null }) {
  kickStudioRunner({ root, jobId, settings, fetchImpl, ownerId, hostLabel, env })
}

export async function startStudioJob({ root, jobId, sampleOnly = false, settings = null, fetchImpl, ownerId = null, hostLabel = 'dsh', env = null }) {
  const job = await readStudioJob(root, jobId)
  if (job.status === 'running') throw httpError('画室任务正在运行中，请稍候。', 409)
  if (job.status === 'canceled') throw httpError('画室任务已取消，请先重试或继续。', 409)
  const wasSampleOnly = job.sampleOnly === true
  if (sampleOnly !== true && wasSampleOnly && !job.anchorItemId) {
    const sampleTarget = pickSampleTarget(job)
    if (sampleTarget && (sampleTarget.status === 'failed' || sampleTarget.status === 'interrupted')) {
      throw httpError('首张样张尚未生成成功，请先重试样张。', 409)
    }
  }
  job.sampleOnly = sampleOnly === true
  let runnable = []
  if (job.sampleOnly) {
    const target = pickSampleTarget(job)
    if (target && (target.status === 'failed' || target.status === 'interrupted')) {
      target.status = 'pending'
      target.error = ''
    }
    if (target && target.status === 'pending') runnable = [target]
  } else {
    for (const it of job.items) {
      if (it.status === 'interrupted') { it.status = 'pending'; it.error = '' }
    }
    runnable = job.items.filter((it) => it.status === 'pending')
  }
  if (!runnable.length) {
    job.status = computeStudioIdleStatus(job)
    job.updatedAt = new Date().toISOString()
    await saveStudioJob(root, job)
    return job
  }
  job.status = 'queued'
  job.stage = job.sampleOnly ? 'sample' : 'planning'
  job.updatedAt = new Date().toISOString()
  await saveStudioJob(root, job)
  kickStudioRunner({ root, jobId, settings, fetchImpl, ownerId, hostLabel, env })
  return job
}

export async function continueStudioJob({ root, jobId, settings = null, fetchImpl, ownerId = null, hostLabel = 'dsh', env = null }) {
  const job = await readStudioJob(root, jobId)
  if (job.status === 'running') throw httpError('画室任务正在运行中，请稍候。', 409)
  if (job.status === 'canceled') throw httpError('画室任务已取消，请先重试或继续。', 409)
  // 样张尚未成功（失败或中断）时继续保持样张模式，只重试样张，不直接跑批量。
  if (job.sampleOnly === true && !job.anchorItemId) {
    const target = pickSampleTarget(job)
    if (target && target.status === 'succeeded') {
      job.anchorItemId = target.id
    } else {
      if (target && (target.status === 'failed' || target.status === 'interrupted')) {
        target.status = 'pending'
        target.error = ''
      }
      const runnable = target && target.status === 'pending'
      if (!runnable) {
        job.status = computeStudioIdleStatus(job)
        job.updatedAt = new Date().toISOString()
        await saveStudioJob(root, job)
        return job
      }
      job.sampleOnly = true
      job.status = 'queued'
      job.stage = 'sample'
      job.updatedAt = new Date().toISOString()
      await saveStudioJob(root, job)
      kickStudioRunner({ root, jobId, settings, fetchImpl, ownerId, hostLabel, env })
      return job
    }
  }
  job.sampleOnly = false
  for (const it of job.items) {
    if (it.status === 'interrupted') { it.status = 'pending'; it.error = '' }
  }
  const pending = job.items.filter((it) => it.status === 'pending')
  if (!pending.length) {
    job.status = computeStudioIdleStatus(job)
    job.updatedAt = new Date().toISOString()
    await saveStudioJob(root, job)
    return job
  }
  job.status = 'queued'
  job.stage = 'planning'
  job.updatedAt = new Date().toISOString()
  await saveStudioJob(root, job)
  kickStudioRunner({ root, jobId, settings, fetchImpl, ownerId, hostLabel, env })
  return job
}

export async function cancelStudioJob({ root, jobId }) {
  const job = await readStudioJob(root, jobId)
  if (job.status === 'canceled') return job
  if (job.status === 'succeeded' || job.status === 'failed') return job
  job.status = 'canceled'
  for (const it of job.items) {
    if (it.status === 'pending' || it.status === 'queued' || it.status === 'interrupted') {
      it.status = 'canceled'
      it.error = ''
    }
  }
  job.updatedAt = new Date().toISOString()
  await saveStudioJob(root, job)
  return job
}

export async function retryStudioJob({ root, jobId, itemId = null, all = false, settings = null, fetchImpl, ownerId = null, hostLabel = 'dsh', env = null }) {
  const job = await readStudioJob(root, jobId)
  if (job.status === 'running') throw httpError('任务正在运行，请等待完成后再重试。', 409)
  const samplePending = job.sampleOnly === true && !job.anchorItemId
  const sampleTargetId = samplePending ? (pickSampleTarget(job)?.id ?? '') : ''
  let changed = 0
  if (itemId) {
    const item = job.items.find((it) => it.id === itemId)
    if (!item) throw httpError('画室条目不存在。', 404)
    if (samplePending && item.id !== sampleTargetId) {
      throw httpError('首张样张尚未生成成功，请先重试样张。', 409)
    }
    item.status = 'pending'
    item.error = ''
    changed = 1
  } else if (all) {
    for (const it of job.items) {
      if (samplePending && it.id !== sampleTargetId) continue
      if (it.status === 'failed' || it.status === 'interrupted') {
        it.status = 'pending'
        it.error = ''
        changed += 1
      }
    }
    if (!changed) throw httpError(samplePending ? '首张样张尚未生成成功，请先重试样张。' : '没有可重试的失败项。', samplePending ? 409 : 400)
  } else {
    throw httpError('请指定要重试的条目。', 400)
  }
  if (samplePending) job.sampleOnly = true
  job.status = 'queued'
  job.stage = samplePending ? 'sample' : 'planning'
  job.updatedAt = new Date().toISOString()
  await saveStudioJob(root, job)
  kickStudioRunner({ root, jobId, settings, fetchImpl, ownerId, hostLabel, env })
  return job
}

/** 轮询等待某存储根下不再有运行中/排队中的画室任务（测试辅助）。 */
export async function waitForStudioIdle(root, { timeoutMs = 20000, pollMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = stateFor(root)
    if (!state.busy && !state.kicked) {
      const jobs = await listStudioJobs(root)
      if (!jobs.some((j) => j.status === 'running' || j.status === 'queued')) return true
      // 存在排队任务但泵并未在运行：主动触发一次。
      if (!state.timer) kickStudioRunner(state.options || { root })
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
  return false
}

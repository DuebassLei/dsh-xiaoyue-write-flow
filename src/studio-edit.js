// src/studio-edit.js
// 画室改图：整图改写（rewrite）与带蒙版的局部重绘（inpaint）。
// 同一 item 原地更新图片文件，旧图写入 versions/ 作为历史版本（保留最近 N 版），不修改 job.json 之外的其它数据。
import { acceptsReferenceImage, providerMeta } from './cover-options.js'
import { generateCoverImage } from './cover.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { INPAINT_PROMPT, REWRITE_PROMPT } from './library-jobs.js'
import { hasImageProviderAuth, readSettings } from './settings.js'
import {
  buildStudioProviderOptions, detectStudioImageFormat, formatStudioError, resolveRunConfig, toDataUrl,
} from './studio-runner.js'
import {
  findStudioItem, readStudioItemImage, readStudioJob, removeStudioItemImage, removeStudioVersionImage,
  saveStudioJob, writeStudioItemImage, writeStudioVersionImage,
} from './studio-store.js'

export const STUDIO_HISTORY_LIMIT = 5

const httpError = (message, status = 400) => Object.assign(new Error(message), { status })

export async function editStudioItem(deps, body = {}) {
  if (!deps?.store?.root) throw httpError('画室存储不可用。', 500)
  const root = deps.store.root
  const jobId = typeof body?.id === 'string' ? body.id : String(body?.id ?? '')
  const job = await readStudioJob(root, jobId)
  if (job.status === 'running' || job.status === 'queued') {
    throw httpError('任务正在运行，请等生成结束后再改图。', 409)
  }
  const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : ''
  if (!itemId) throw httpError('请选择要改的图片。', 400)
  const item = findStudioItem(job, itemId)
  if (!item) throw httpError('找不到这张图片。', 404)
  if (item.status !== 'succeeded' || !item.file) throw httpError('这张图片还没有生成完成。', 409)

  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  if (!instruction) throw httpError('请先写一句改法。', 400)
  if (instruction.length > 1000) throw httpError('改法不能超过 1000 字。', 400)
  const rawMode = body.mode === undefined || body.mode === null || body.mode === '' ? 'rewrite' : String(body.mode).trim().toLowerCase()
  if (!['inpaint', 'rewrite'].includes(rawMode)) throw httpError('改图方式无效。', 400)
  const mode = rawMode
  let maskBuffer = null
  if (mode === 'inpaint') {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.mask ?? ''))
    if (!match) throw httpError('请先涂出要修改的区域。', 400)
    try { maskBuffer = Buffer.from(match[1], 'base64') } catch { maskBuffer = null }
    if (!maskBuffer || !maskBuffer.length) throw httpError('请先涂出要修改的区域。', 400)
  }

  const env = deps.env ?? null
  const settings = deps.settings ?? await readSettings(root)
  const recipe = job.recipe && typeof job.recipe === 'object' ? job.recipe : {}
  const { provider, config, model, resolution } = await resolveRunConfig({ root, settings, env, recipe })
  const meta = providerMeta(provider)
  if (!(await hasImageProviderAuth(root, settings, provider, env))) {
    throw httpError(meta.missingKeyError, 400)
  }
  if (!acceptsReferenceImage(provider, settings)) {
    throw httpError('当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。', 400)
  }

  const img = await readStudioItemImage(root, job.id, item.id, job)
  const ops = await import('../dist/image-ops.mjs')
  let width
  let height
  try {
    const decoded = ops.decodeImage(img.buffer)
    width = decoded.width
    height = decoded.height
  } catch (err) {
    throw httpError(err?.status === 400 ? err.message : '只支持 PNG 或 JPEG 图片。', 400)
  }
  let reference
  if (mode === 'inpaint') {
    try {
      reference = ops.inpaintReference(img.buffer, maskBuffer)
    } catch (err) {
      throw httpError(err?.status === 400 ? err.message : '请先涂出要修改的区域。', 400)
    }
  } else {
    reference = img.buffer
  }

  const prompt = mode === 'inpaint' ? INPAINT_PROMPT(instruction) : REWRITE_PROMPT(instruction)
  const ratio = (typeof item.ratio === 'string' && item.ratio.trim()) ? item.ratio.trim() : (recipe.ratio || '1:1')
  const options = buildStudioProviderOptions({
    provider,
    model,
    resolution,
    ratio,
    config,
    referenceImages: [toDataUrl('image/png', reference)],
    storeRoot: root,
  })
  const lease = acquireJobLeaseSync(root, 'studio', `edit-${job.id.slice(0, 8)}`, {
    ownerId: deps.ownerId ?? null,
    host: deps.hostLabel || 'dsh',
    label: mode === 'inpaint' ? '画室局部重绘' : '画室改图',
    kind: 'studio',
    jobId: job.id,
  })
  let raw
  let finished
  try {
    raw = await generateCoverImage(provider, prompt, options, deps.fetchImpl)
    if (!detectStudioImageFormat(raw)) throw httpError('生成结果不是有效的图片，请重试。', 502)
    finished = mode === 'inpaint'
      ? ops.finishInpaint(img.buffer, raw, maskBuffer)
      : ops.encodeImage(ops.fitToSize(ops.decodeImage(raw), width, height), 'png')
  } catch (err) {
    if (err?.status === 502 && err?.message === '生成结果不是有效的图片，请重试。') throw err
    if (err?.status === 400 && err?.message) throw err
    const message = formatStudioError(err, config.apiKey, provider)
    throw httpError(message || '改图失败，请稍后重试。', 502)
  } finally {
    lease.release()
  }

  const now = new Date().toISOString()
  let version
  try {
    version = await writeStudioVersionImage(root, job.id, img.buffer, img.format || img.ext || 'png')
  } catch {
    throw httpError('保存历史版本失败，请重试。', 500)
  }
  let stored
  try {
    stored = await writeStudioItemImage(root, job.id, item.id, finished, 'png')
  } catch (err) {
    await removeStudioVersionImage(root, job.id, version.versionId).catch(() => {})
    throw err
  }
  if (img.file && img.file !== stored.file) {
    await removeStudioItemImage(root, job.id, { file: img.file }).catch(() => {})
  }
  const entry = {
    versionId: version.versionId,
    file: version.file,
    format: version.format,
    mimeType: version.mimeType,
    prompt: String(item.prompt || ''),
    instruction: instruction.slice(0, 200),
    mode,
    createdAt: now,
  }
  const previousHistory = Array.isArray(item.history) ? item.history.filter(v => v && typeof v.versionId === 'string') : []
  const history = [entry, ...previousHistory]
  const overflow = history.splice(STUDIO_HISTORY_LIMIT)
  for (const old of overflow) {
    await removeStudioVersionImage(root, job.id, old.versionId).catch(() => {})
  }
  item.history = history
  item.file = stored.file
  item.format = stored.format
  item.assetId = item.assetId || stored.file
  item.prompt = prompt
  item.width = width
  item.height = height
  item.lastEdit = { mode, instruction: instruction.slice(0, 200), at: now }
  item.updatedAt = now
  job.updatedAt = now
  await saveStudioJob(root, job)
  return { job, item }
}

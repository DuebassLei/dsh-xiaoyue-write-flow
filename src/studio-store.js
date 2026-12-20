// src/studio-store.js
// 画室任务存储：<root>/image-studio/jobs/<jobId>/job.json、image-<itemId>.<ext>、refs/。
// job.json 不包含任何 API Key 或 provider 原始报错；图片文件不写进 JSON。
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { readJsonSafe, renameWithRetry, writeJsonAtomic } from './fs-json.js'
import { MAX_STUDIO_ITEMS, normalizeStudioRefs, studioTrim } from './studio-options.js'

export const STUDIO_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/
export const STUDIO_ITEM_STATUSES = ['pending', 'running', 'succeeded', 'failed', 'canceled', 'interrupted']
export const STUDIO_JOB_STATUSES = ['queued', 'running', 'succeeded', 'partial', 'failed', 'canceled', 'interrupted']
const STUDIO_FILE_RE = /^image-[\w-]+\.(png|jpg|jpeg|webp)$/i

const storeError = (message, status = 400, code = undefined) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) })

export function isStudioId(value) {
  return typeof value === 'string' && STUDIO_ID_RE.test(value)
}

export function studioRoot(root) {
  return join(root, 'image-studio')
}

export function studioJobsRoot(root) {
  return join(root, 'image-studio', 'jobs')
}

function assertJobId(jobId) {
  if (!isStudioId(jobId)) throw storeError('画室任务编号不正确。', 400)
  return jobId
}

export function studioJobDir(root, jobId) {
  assertJobId(jobId)
  return join(studioJobsRoot(root), jobId)
}

export function studioJobFile(root, jobId) {
  return join(studioJobDir(root, jobId), 'job.json')
}

export function mimeForExt(ext) {
  const e = String(ext ?? '').toLowerCase().replace(/^\./, '')
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg'
  if (e === 'webp') return 'image/webp'
  return 'image/png'
}

export function extForFormat(format) {
  const f = String(format ?? '').toLowerCase()
  if (f === 'jpg' || f === 'jpeg') return 'jpg'
  if (f === 'webp') return 'webp'
  return 'png'
}

export function computeStudioSummary(job) {
  const items = Array.isArray(job?.items) ? job.items : []
  const total = items.length
  const succeeded = items.filter(item => item.status === 'succeeded').length
  const failed = items.filter(item => item.status === 'failed').length
  const remaining = items.filter(item => item.status === 'pending' || item.status === 'running' || item.status === 'interrupted' || item.status === 'canceled').length
  const estCostNote = total
    ? `共 ${total} 张，已完成 ${succeeded} 张${failed ? `，失败 ${failed} 张` : ''}${remaining ? `，待生成 ${remaining} 张` : ''}`
    : ''
  return { total, succeeded, failed, estCostNote }
}

export function refreshStudioJobSummary(job) {
  job.summary = computeStudioSummary(job)
  job.updatedAt = new Date().toISOString()
  return job
}

function normalizeItemLayout(value, recipe) {
  const raw = value !== undefined && value !== null && value !== '' ? String(value) : String(recipe?.layout ?? 'none')
  const lower = raw.trim().toLowerCase()
  if (lower === 'none' || lower === 'auto') return lower
  return raw.trim().toUpperCase()
}

function normalizeItemRatio(value, recipe) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : (recipe?.ratio ?? '1:1')
  return /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(raw) ? raw : (recipe?.ratio ?? '1:1')
}

/** 构造一个新的待生成 item（不信任客户端传来的状态、文件与提示词）。 */
export function buildStudioItem(raw = {}, index = 0, recipe = {}) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const id = isStudioId(input.id) ? input.id : randomUUID()
  const theme = studioTrim(input.theme ?? input.title ?? '', 800)
  const book = recipe?.comic?.book === true
  const layout = book ? 'none' : normalizeItemLayout(input.layout, recipe)
  const variantRaw = Number(input.layoutVariant !== undefined && input.layoutVariant !== null && input.layoutVariant !== ''
    ? input.layoutVariant
    : recipe?.layoutVariant)
  const layoutVariant = Number.isInteger(variantRaw) && variantRaw >= 1 && variantRaw <= 7 ? variantRaw : 1
  return {
    id,
    index,
    title: studioTrim(input.title ?? theme, 120) || `第 ${index + 1} 张`,
    theme,
    text: studioTrim(input.text ?? '', 1600),
    ...(input.promptLibraryText ? {
      promptLibraryText: studioTrim(input.promptLibraryText, 100000),
      promptLibraryMode: input.promptLibraryMode === 'raw' ? 'raw' : 'merge',
    } : {}),
    layout,
    ...(layout === 'SC-021' ? { layoutVariant } : {}),
    ...(input.sceneId ? { sceneId: studioTrim(input.sceneId, 80) } : {}),
    ...(book ? { spread: input.spread === true } : {}),
    ratio: book ? (input.spread ? '3:2' : '3:4') : normalizeItemRatio(input.ratio, recipe),
    mode: book ? 'pure-image' : input.mode === 'pure-image' || input.mode === 'graphic-text'
      ? input.mode
      : (recipe?.mode === 'pure-image' ? 'pure-image' : 'graphic-text'),
    extra: input.extra !== undefined && input.extra !== null
      ? studioTrim(input.extra, 1200)
      : (typeof recipe?.extra === 'string' ? recipe.extra : ''),
    refs: input.refs !== undefined
      ? normalizeStudioRefs(input.refs)
      : normalizeStudioRefs(recipe?.refs ?? []),
    ...(input.narration !== undefined ? { narration: input.narration !== false } : {}),
    ...(input.bubble !== undefined ? { bubble: input.bubble !== false } : {}),
    ...(Array.isArray(input.characterIds) ? { characterIds: [...new Set(input.characterIds.map(value => studioTrim(value, 80)).filter(Boolean))].slice(0, 3) } : {}),
    status: 'pending',
    attempts: 0,
    error: '',
    prompt: '',
    assetId: null,
    file: null,
    format: null,
    width: null,
    height: null,
    durationMs: null,
    parentItemId: typeof input.parentItemId === 'string' ? input.parentItemId : null,
  }
}

export function buildStudioJob({
  mode = 'single', title = '', recipe = {}, topic = '', seriesOutline = '',
  items = [], articleId = null, ownerId = null, host = 'dsh', id = null,
} = {}) {
  if (!['single', 'series', 'comic', 'edit'].includes(mode)) throw storeError('画室任务模式不正确。', 400)
  if (!Array.isArray(items)) throw storeError('画室任务条目格式不正确。', 400)
  if (items.length > MAX_STUDIO_ITEMS) throw storeError(`画室最多支持 ${MAX_STUDIO_ITEMS} 张。`, 400)
  const now = new Date().toISOString()
  const jobId = isStudioId(id) ? id : randomUUID()
  const cleanTopic = studioTrim(topic, mode === 'comic' ? 8000 : 4000)
  const job = {
    id: jobId,
    mode,
    title: studioTrim(title, 120) || studioTrim(cleanTopic, 60) || '画室作品',
    recipe: recipe && typeof recipe === 'object' ? recipe : {},
    topic: cleanTopic,
    seriesOutline: studioTrim(seriesOutline, 4000),
    status: 'queued',
    stage: 'planning',
    articleId: typeof articleId === 'string' && articleId.trim() ? articleId.trim() : null,
    anchorItemId: null,
    createdAt: now,
    updatedAt: now,
    ownerId,
    host,
    items: items.map((raw, i) => buildStudioItem(raw, i, recipe)),
    summary: { total: 0, succeeded: 0, failed: 0, estCostNote: '' },
  }
  refreshStudioJobSummary(job)
  return job
}

export async function saveStudioJob(root, job) {
  if (!job || !isStudioId(job.id)) throw storeError('画室任务编号不正确。', 400)
  refreshStudioJobSummary(job)
  const dir = studioJobDir(root, job.id)
  await mkdir(dir, { recursive: true })
  await writeJsonAtomic(join(dir, 'job.json'), job)
  return job
}

export async function readStudioJob(root, jobId) {
  assertJobId(jobId)
  const { status, value } = await readJsonSafe(studioJobFile(root, jobId))
  if ((status !== 'ok' && status !== 'backup') || !value || typeof value !== 'object' || value.id !== jobId) {
    throw storeError('画室任务不存在。', 404)
  }
  if (!Array.isArray(value.items)) value.items = []
  value.summary = computeStudioSummary(value)
  return value
}

export async function readStudioJobSafe(root, jobId) {
  try { return await readStudioJob(root, jobId) } catch (err) { if (err?.status === 404) return null; throw err }
}

export async function listStudioJobs(root) {
  let entries
  try { entries = await readdir(studioJobsRoot(root), { withFileTypes: true }) } catch { return [] }
  const jobs = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !isStudioId(entry.name)) continue
    const job = await readStudioJobSafe(root, entry.name)
    if (job) jobs.push(job)
  }
  jobs.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  return jobs
}

export async function deleteStudioJob(root, jobId) {
  assertJobId(jobId)
  await rm(studioJobDir(root, jobId), { recursive: true, force: true })
}

/** 启动恢复：running 的 job/item 置 interrupted，保留已完成图片，不自动补发请求。 */
export async function recoverStudioJobs(root) {
  const jobs = await listStudioJobs(root)
  const recovered = []
  for (const job of jobs) {
    let changed = false
    if (job.status === 'running') { job.status = 'interrupted'; changed = true }
    for (const item of job.items) {
      if (item.status === 'running') { item.status = 'interrupted'; changed = true }
    }
    if (changed) {
      job.stage = 'planning'
      await saveStudioJob(root, job)
      recovered.push(job.id)
    }
  }
  return recovered
}

export const STUDIO_REF_MAX_BYTES = 24 * 1024 * 1024
export const STUDIO_ITEM_FILE_RE = /^image-([A-Za-z0-9][A-Za-z0-9_-]{5,79})\.(png|jpg|jpeg|webp)$/i
const REF_MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const REF_EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
const REF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/

function assertItemId(itemId) {
  if (!isStudioId(itemId)) throw storeError('画室条目编号不正确。', 400)
  return itemId
}

function isInsideReal(base, target) {
  const rel = relative(base, target)
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel)
}

export function referenceMime(raw) {
  const value = String(raw ?? '').split(';')[0].trim().toLowerCase()
  return REF_MIME_EXT[value] ? value : null
}

/** 解析上传的参考图 data URL；仅允许 PNG/JPEG/WebP 且不超过 24MB。 */
export function parseStudioImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    throw storeError('参考图格式不正确，请上传 PNG、JPEG 或 WebP 图片。', 400)
  }
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw storeError('参考图格式不正确，请上传 PNG、JPEG 或 WebP 图片。', 400)
  const header = dataUrl.slice(5, comma)
  const mimeType = referenceMime(header.split(';')[0])
  if (!mimeType || !/;base64/i.test(header)) {
    throw storeError('参考图仅支持 PNG、JPEG 或 WebP 格式。', 400)
  }
  const base64 = dataUrl.slice(comma + 1).replace(/\s+/g, '')
  if (base64.length > Math.ceil(STUDIO_REF_MAX_BYTES / 3) * 4 + 4) {
    throw storeError('参考图过大，请压缩到 24MB 以内后再上传。', 400)
  }
  let buffer
  try { buffer = Buffer.from(base64, 'base64') } catch { buffer = null }
  if (!buffer || !buffer.length) throw storeError('参考图内容为空或无法解析。', 400)
  if (buffer.length > STUDIO_REF_MAX_BYTES) {
    throw storeError('参考图过大，请压缩到 24MB 以内后再上传。', 400)
  }
  if (!matchesMagic(buffer, mimeType)) {
    throw storeError('参考图内容与声明的格式不一致，请上传 PNG、JPEG 或 WebP 图片。', 400)
  }
  return { mimeType, buffer }
}

function matchesMagic(buffer, mimeType) {
  if (mimeType === 'image/png') {
    return buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
  }
  if (mimeType === 'image/jpeg') {
    return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }
  if (mimeType === 'image/webp') {
    return buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  }
  return false
}

export async function writeStudioRefImage(root, jobId, buffer, mimeTypeRaw) {
  assertJobId(jobId)
  const mimeType = referenceMime(mimeTypeRaw)
  if (!mimeType) throw storeError('参考图仅支持 PNG、JPEG 或 WebP 格式。', 400)
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw storeError('参考图内容为空或无法解析。', 400)
  if (buffer.length > STUDIO_REF_MAX_BYTES) throw storeError('参考图过大，请压缩到 24MB 以内后再上传。', 400)
  if (!matchesMagic(buffer, mimeType)) {
    throw storeError('参考图内容与声明的格式不一致，请上传 PNG、JPEG 或 WebP 图片。', 400)
  }
  const ext = REF_MIME_EXT[mimeType]
  const refsDir = join(studioJobDir(root, jobId), 'refs')
  await mkdir(refsDir, { recursive: true })
  const assetId = randomUUID()
  const file = `${assetId}.${ext}`
  const target = join(refsDir, file)
  const tmp = join(refsDir, `.${file}.${randomUUID()}.tmp`)
  await writeFile(tmp, buffer, { mode: 0o600 })
  await renameWithRetry(tmp, target)
  return { assetId, file: `refs/${file}`, mimeType, bytes: buffer.length }
}

export async function readStudioRefImage(root, jobId, assetId) {
  assertJobId(jobId)
  if (typeof assetId !== 'string' || !REF_ID_RE.test(assetId)) {
    throw storeError('参考图编号不正确。', 400)
  }
  const jobDir = studioJobDir(root, jobId)
  const refsDir = join(jobDir, 'refs')
  let realRefs
  try { realRefs = await realpath(refsDir) } catch { throw storeError('参考图不存在。', 404) }
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    const candidate = join(refsDir, `${assetId}.${ext}`)
    let real
    try { real = await realpath(candidate) } catch { continue }
    if (!isInsideReal(realRefs, real)) throw storeError('参考图路径不正确。', 400)
    const info = await stat(real)
    if (!info.isFile()) continue
    const buffer = await readFile(real)
    return { buffer, ext, mimeType: REF_EXT_MIME[ext], file: `refs/${assetId}.${ext}` }
  }
  throw storeError('参考图不存在。', 404)
}

export async function writeStudioItemImage(root, jobId, itemId, buffer, format = 'png') {
  assertJobId(jobId)
  assertItemId(itemId)
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw storeError('生成结果为空，无法保存图片。', 502)
  const rawExt = String(format || 'png').toLowerCase().replace(/^image\//, '')
  const ext = rawExt === 'jpeg' ? 'jpg' : (['png', 'jpg', 'webp'].includes(rawExt) ? rawExt : 'png')
  const dir = studioJobDir(root, jobId)
  await mkdir(dir, { recursive: true })
  const file = `image-${itemId}.${ext}`
  const tmp = join(dir, `.${file}.${randomUUID()}.tmp`)
  await writeFile(tmp, buffer, { mode: 0o600 })
  await renameWithRetry(tmp, join(dir, file))
  return { file, ext, format: ext === 'jpg' ? 'jpeg' : ext }
}

export async function removeStudioItemImage(root, jobId, item) {
  if (!item || typeof item.file !== 'string' || !STUDIO_FILE_RE.test(item.file)) return
  assertJobId(jobId)
  await rm(join(studioJobDir(root, jobId), item.file), { force: true })
}

export async function readStudioItemImage(root, jobId, itemId, jobInput = null) {
  assertJobId(jobId)
  assertItemId(itemId)
  const job = jobInput && jobInput.id === jobId ? jobInput : await readStudioJob(root, jobId)
  const item = job.items.find((it) => it.id === itemId)
  if (!item || !item.file) throw storeError('画室图片不存在。', 404)
  const match = STUDIO_ITEM_FILE_RE.exec(String(item.file))
  if (!match || match[1] !== itemId) throw storeError('画室图片路径不正确。', 400)
  const dir = studioJobDir(root, jobId)
  let realDir
  let real
  try {
    realDir = await realpath(dir)
    real = await realpath(join(dir, item.file))
  } catch {
    throw storeError('画室图片不存在。', 404)
  }
  if (!isInsideReal(realDir, real)) throw storeError('画室图片路径不正确。', 400)
  const info = await stat(real)
  if (!info.isFile()) throw storeError('画室图片不存在。', 404)
  const buffer = await readFile(real)
  const ext = match[2].toLowerCase()
  return { buffer, ext, mimeType: REF_EXT_MIME[ext], file: item.file, item }
}

export function findStudioItem(job, itemId) {
  if (!job || typeof itemId !== 'string') return null
  return job.items.find((it) => it.id === itemId) ?? null
}

// 改图历史版本：固定存放在 <jobDir>/versions/<uuid>.<ext>，不覆盖原图文件。
const VERSION_ID_RE = /^[a-f0-9-]{36}$/
const VERSION_FILE_RE = /^[a-f0-9-]{36}\.(png|jpg|jpeg|webp)$/i

export function isStudioVersionId(value) {
  return typeof value === 'string' && VERSION_ID_RE.test(value)
}

export async function writeStudioVersionImage(root, jobId, buffer, format = 'png') {
  assertJobId(jobId)
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw storeError('历史版本内容为空，无法保存。', 400)
  const ext = extForFormat(format)
  const dir = join(studioJobDir(root, jobId), 'versions')
  await mkdir(dir, { recursive: true })
  const versionId = randomUUID()
  const file = `${versionId}.${ext}`
  const tmp = join(dir, `.${file}.${randomUUID()}.tmp`)
  await writeFile(tmp, buffer, { mode: 0o600 })
  await renameWithRetry(tmp, join(dir, file))
  return {
    versionId,
    file: `versions/${file}`,
    ext,
    format: ext === 'jpg' ? 'jpeg' : ext,
    mimeType: REF_EXT_MIME[ext],
    bytes: buffer.length,
  }
}

export async function readStudioVersionImage(root, jobId, versionId) {
  assertJobId(jobId)
  if (typeof versionId !== 'string' || !VERSION_ID_RE.test(versionId)) {
    throw storeError('画室历史版本编号不正确。', 400)
  }
  const jobDir = studioJobDir(root, jobId)
  const versionsDir = join(jobDir, 'versions')
  let realDir
  try { realDir = await realpath(versionsDir) } catch { throw storeError('画室历史版本不存在。', 404) }
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    const candidate = join(versionsDir, `${versionId}.${ext}`)
    let real
    try { real = await realpath(candidate) } catch { continue }
    if (!isInsideReal(realDir, real)) throw storeError('画室图片路径不正确。', 400)
    const info = await stat(real)
    if (!info.isFile()) continue
    const buffer = await readFile(real)
    return {
      buffer,
      ext,
      mimeType: REF_EXT_MIME[ext],
      file: `versions/${versionId}.${ext}`,
      versionId,
    }
  }
  throw storeError('画室历史版本不存在。', 404)
}

export async function removeStudioVersionImage(root, jobId, versionId) {
  if (typeof versionId !== 'string' || !VERSION_ID_RE.test(versionId)) return
  assertJobId(jobId)
  const dir = join(studioJobDir(root, jobId), 'versions')
  let entries = []
  try { entries = await readdir(dir) } catch { return }
  for (const name of entries) {
    if (!VERSION_FILE_RE.test(name) || !name.startsWith(`${versionId}.`)) continue
    await rm(join(dir, name), { force: true })
  }
}

export async function removeStudioItemHistory(root, jobId, item) {
  if (!item || !Array.isArray(item.history)) return
  for (const entry of item.history) {
    if (entry && typeof entry.versionId === 'string') {
      await removeStudioVersionImage(root, jobId, entry.versionId).catch(() => {})
    }
  }
}

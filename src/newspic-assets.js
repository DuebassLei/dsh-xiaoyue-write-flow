// 独立贴图素材池：按 SHA-256 内容去重存放在 newspic/assets/<sha256>，元数据保存在 newspic/assets/manifest.json。
// 禁止将用户文件名拼入路径；所有图片按魔数与头尺寸校验后再原子落盘。
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { imageDimensions } from './image-meta.js'
import { JsonStore } from './store.js'

export const SHA256_RE = /^[a-f0-9]{64}$/
export const NEWSPIC_ASSET_LIMITS = Object.freeze({
  maxBytes: 24 * 1024 * 1024,
  maxDimension: 12000,
  maxPixels: 80_000_000,
})

const MANIFEST_EMPTY = { v: 1, assets: {} }
const VALID_ROLES = new Set(['content', 'original', 'style', 'fixed'])

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function assetPath(hash) {
  if (typeof hash !== 'string' || !SHA256_RE.test(hash)) {
    throw bad('无效素材摘要', 400)
  }
  return `newspic/assets/${hash}`
}

export function newspicAssetUrl(hash) {
  assetPath(hash)
  return `/wechat-studio/newspic/assets?hash=${hash}`
}

async function sha256Hex(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function gifDimensions(buf) {
  if (buf.length < 10) return null
  const head = buf.toString('ascii', 0, 6)
  if (head !== 'GIF87a' && head !== 'GIF89a') return null
  return { format: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
}

function webpDimensions(buf) {
  if (buf.length < 30) return null
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    return { format: 'webp', width, height }
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21)
    return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return { format: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  }
  return { format: 'webp', width: null, height: null }
}

function sanitizeDisplayName(name) {
  const base = String(name ?? '').replace(/^.*[/\\]/, '').replace(/[\x00-\x1f\x7f]/g, '').trim()
  return base.slice(0, 120) || '未命名素材'
}

function isLikelyText(buf) {
  if (buf.length === 0) return false
  const sample = buf.subarray(0, Math.min(buf.length, 4096))
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return false
  }
  return true
}

export function inspectAssetBuffer(input, {
  filename = '',
  declaredMime = '',
  maxBytes = NEWSPIC_ASSET_LIMITS.maxBytes,
  maxDimension = NEWSPIC_ASSET_LIMITS.maxDimension,
  maxPixels = NEWSPIC_ASSET_LIMITS.maxPixels,
} = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input ?? [])
  if (buf.length === 0) throw bad('素材内容为空', 400)
  if (buf.length > maxBytes) {
    throw bad(`素材体积过大（${buf.length} 字节），超过上限 ${maxBytes} 字节`, 400)
  }

  const pngOrJpeg = imageDimensions(buf)
  if (pngOrJpeg) {
    if (pngOrJpeg.width > maxDimension || pngOrJpeg.height > maxDimension || (pngOrJpeg.width * pngOrJpeg.height) > maxPixels) {
      throw bad(`图片尺寸过大（${pngOrJpeg.width}×${pngOrJpeg.height}），超过安全上限`, 400)
    }
    return {
      kind: 'image',
      mimeType: pngOrJpeg.format === 'jpeg' ? 'image/jpeg' : 'image/png',
      width: pngOrJpeg.width,
      height: pngOrJpeg.height,
      size: buf.length,
    }
  }

  const gif = gifDimensions(buf)
  if (gif) {
    if (gif.width > maxDimension || gif.height > maxDimension) {
      throw bad(`GIF 尺寸过大（${gif.width}×${gif.height}）`, 400)
    }
    return { kind: 'image', mimeType: 'image/gif', width: gif.width, height: gif.height, size: buf.length }
  }

  const webp = webpDimensions(buf)
  if (webp) {
    if (webp.width && webp.height && (webp.width > maxDimension || webp.height > maxDimension)) {
      throw bad(`WebP 尺寸过大（${webp.width}×${webp.height}）`, 400)
    }
    return { kind: 'image', mimeType: 'image/webp', width: webp.width, height: webp.height, size: buf.length }
  }

  const lowerName = String(filename ?? '').toLowerCase()
  const lowerMime = String(declaredMime ?? '').toLowerCase()
  const claimsImage = lowerMime.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(lowerName)
  if (claimsImage) {
    throw bad('不支持或已损坏的图片文件，仅支持 PNG、JPEG、WebP 与 GIF', 400)
  }

  const isDocx = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
  if (isDocx && (lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml'))) {
    return { kind: 'document', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', width: null, height: null, size: buf.length }
  }

  const isPdf = buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-'
  if (isPdf) {
    return { kind: 'document', mimeType: 'application/pdf', width: null, height: null, size: buf.length }
  }

  if (isLikelyText(buf)) {
    const isMd = lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || lowerMime === 'text/markdown'
    return {
      kind: 'text',
      mimeType: isMd ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
      width: null,
      height: null,
      size: buf.length,
    }
  }

  throw bad('不支持的素材文件类型', 400)
}

export function createAssetRef({
  id,
  hash,
  url = '',
  originalName = '',
  roles = [],
  manual = null,
  suggested = null,
  note = '',
  source = null,
  pageHint = null,
  mimeType = null,
  width = null,
  height = null,
} = {}) {
  assetPath(hash)
  if (typeof url === 'string' && /^blob:/i.test(url.trim())) {
    throw bad('禁止保存临时 blob URL，请先落盘为工作区素材', 400)
  }
  const normalizeRoles = list => (Array.isArray(list) ? [...new Set(list.filter(r => VALID_ROLES.has(r)))] : [])
  const resolvedManual = manual !== null ? normalizeRoles(manual) : null
  const resolvedSuggested = suggested !== null ? normalizeRoles(suggested) : null
  const resolvedRoles = normalizeRoles(roles.length ? roles : (resolvedManual ?? resolvedSuggested ?? []))
  return {
    id: id || `ref_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    hash,
    originalName: sanitizeDisplayName(originalName),
    roles: resolvedRoles,
    ...(resolvedManual !== null ? { manual: resolvedManual } : {}),
    ...(resolvedSuggested !== null ? { suggested: resolvedSuggested } : {}),
    note: String(note ?? ''),
    source: source ? structuredClone(source) : null,
    pageHint: pageHint ?? null,
    mimeType,
    width,
    height,
  }
}

export function assetManifestStore(root) {
  return new JsonStore(root, { file: 'newspic/assets/manifest.json', empty: MANIFEST_EMPTY })
}

export async function storeNewspicAsset(root, input, {
  filename = '',
  declaredMime = '',
  maxBytes = NEWSPIC_ASSET_LIMITS.maxBytes,
  now = new Date().toISOString(),
} = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input ?? [])
  const meta = inspectAssetBuffer(buf, { filename, declaredMime, maxBytes })
  const hash = await sha256Hex(buf)
  const relPath = assetPath(hash)
  const assetsDir = join(root, 'newspic', 'assets')
  const finalPath = join(root, relPath)
  const tmpPath = join(assetsDir, `.${hash}.${globalThis.crypto.randomUUID().slice(0, 8)}.tmp`)

  await mkdir(assetsDir, { recursive: true })
  try {
    await writeFile(tmpPath, buf)
    const written = await readFile(tmpPath)
    const verifyHash = await sha256Hex(written)
    if (verifyHash !== hash) {
      throw bad('素材写入摘要校验失败，请重试', 500)
    }
    await rename(tmpPath, finalPath)
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }

  const manifest = assetManifestStore(root)
  const safeName = sanitizeDisplayName(filename)
  await manifest.update(state => {
    state.v = 1
    state.assets ||= {}
    const prev = state.assets[hash]
    state.assets[hash] = {
      hash,
      kind: meta.kind,
      mimeType: meta.mimeType,
      width: meta.width,
      height: meta.height,
      size: meta.size,
      originalName: prev?.originalName || safeName,
      createdAt: prev?.createdAt || now,
    }
  })

  return {
    hash,
    relPath,
    url: newspicAssetUrl(hash),
    originalName: safeName,
    ...meta,
  }
}

export async function readNewspicAsset(root, hash) {
  const relPath = assetPath(hash)
  let buffer
  try {
    buffer = await readFile(join(root, relPath))
  } catch (err) {
    if (err?.code === 'ENOENT') throw bad('素材文件不存在', 404)
    throw err
  }
  // 内容寻址：内容摘要必须等于路径里的哈希，否则是本地位腐坏 / 被改写，不能当图片用
  if (await sha256Hex(buffer) !== hash) {
    throw Object.assign(bad('素材文件已损坏（内容与摘要不符），请从云端同步或重新上传', 409), { code: 'NEWSPIC_ASSET_CORRUPT' })
  }
  const manifest = await assetManifestStore(root).read()
  const record = manifest?.assets?.[hash] ?? null
  let mimeType = record?.mimeType || null
  if (!mimeType) {
    try {
      mimeType = inspectAssetBuffer(buffer).mimeType
    } catch {
      mimeType = 'application/octet-stream'
    }
  }
  return {
    hash,
    buffer,
    mimeType,
    width: record?.width ?? null,
    height: record?.height ?? null,
    size: buffer.length,
    originalName: record?.originalName ?? `${hash.slice(0, 8)}`,
  }
}

function scanHashes(value, out) {
  if (!value) return
  if (typeof value === 'string') {
    if (SHA256_RE.test(value)) out.add(value)
    const matches = value.matchAll(/(?:newspic\/assets\/|newspic\/assets\?hash=)([a-f0-9]{64})/g)
    for (const m of matches) out.add(m[1])
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) scanHashes(item, out)
    return
  }
  if (typeof value === 'object') {
    for (const val of Object.values(value)) scanHashes(val, out)
  }
}

/** 收集作品（含归档、大纲、发布快照）、版本、品牌档案中所有仍被引用的素材 SHA-256。 */
export function collectReferencedAssetHashes({ works = [], runs = [], brands = [] } = {}) {
  const refs = new Set()
  scanHashes(works, refs)
  scanHashes(runs, refs)
  scanHashes(brands, refs)
  return refs
}

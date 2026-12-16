// src/image-library.js
// 图库素材库：<root>/images/<uuid>.<png|jpeg> + images/index.json。只存不属于任何文章的图、精修版本与版本链。
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { imageDimensions } from './image-meta.js'
import { refKey } from './library-aggregate.js'
import { JsonStore } from './store.js'

export const LIBRARY_EMPTY = { v: 1, assets: [] }
export const LIBRARY_FORMATS = ['png', 'jpeg']
export const LIBRARY_MIME = { png: 'image/png', jpeg: 'image/jpeg' }
export const ASSET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const LIBRARY_LIMITS = { maxBytes: 24 * 1024 * 1024, maxAssets: 2000, maxPrompt: 4000, maxTitle: 120, maxAnnotations: 200 }
export const ASSET_ORIGINS = ['generate', 'img2img', 'upload', 'refine', 'inpaint', 'rewrite', 'snapshot']
export const BINDING_TARGETS = ['cover', 'inline', 'bag', 'apply']

const stores = new WeakMap()

export function libraryStoreFor(store) {
  if (!stores.has(store)) stores.set(store, new JsonStore(join(store.root, 'images'), { file: 'index.json', empty: LIBRARY_EMPTY }))
  return stores.get(store)
}

export function assertAssetId(id) {
  if (!ASSET_ID_RE.test(String(id ?? ''))) throw Object.assign(new Error('无效的素材 ID。'), { status: 400 })
}

export function findAsset(state, id) {
  const asset = (state.assets ?? []).find(item => item.id === id)
  if (!asset) throw Object.assign(new Error('这张素材不存在或已删除。'), { status: 404 })
  return asset
}

export async function readLibraryFile(root, id, format) {
  assertAssetId(id)
  if (!LIBRARY_FORMATS.includes(format)) throw Object.assign(new Error('无效的素材格式。'), { status: 400 })
  try {
    return await readFile(join(root, 'images', `${id}.${format}`))
  } catch (err) {
    if (err.code === 'ENOENT') throw Object.assign(new Error('素材文件不存在。'), { status: 404 })
    throw err
  }
}

export async function saveLibraryFile(root, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error('图片内容不能为空。'), { status: 400 })
  if (buffer.length > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片不能超过 24 MB。'), { status: 400 })
  const meta = imageDimensions(buffer)
  if (!meta) throw Object.assign(new Error('只支持 PNG 或 JPEG 图片。'), { status: 400 })
  const dir = join(root, 'images')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const id = randomUUID()
  const temporary = join(dir, `.${id}.tmp`)
  try {
    await writeFile(temporary, buffer, { mode: 0o600 })
    await rename(temporary, join(dir, `${id}.${meta.format}`))
  } catch (err) {
    await rm(temporary, { force: true }).catch(() => {})
    throw Object.assign(new Error(`素材保存失败：${err.message}`), { cause: err })
  }
  return { id, format: meta.format, width: meta.width, height: meta.height, bytes: buffer.length }
}

export async function removeLibraryFile(root, id, format) {
  assertAssetId(id)
  if (!LIBRARY_FORMATS.includes(format)) return
  await rm(join(root, 'images', `${id}.${format}`), { force: true })
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif|heic)$/i
const GENERIC_UPLOAD_NAME_RE = /^(?:image|blob)$/i

export function cleanAssetTitle(value) {
  if (typeof value !== 'string') return ''
  const base = value.split(/[/\\]/).pop() ?? ''
  const stripped = base.replace(IMAGE_EXT_RE, '').replace(/\s+/g, ' ').trim()
  if (!stripped || GENERIC_UPLOAD_NAME_RE.test(stripped)) return ''
  return stripped.slice(0, LIBRARY_LIMITS.maxTitle)
}

function cleanText(value, max, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length > max) throw Object.assign(new Error(`${label}不能超过 ${max} 字。`), { status: 400 })
  return text
}

export function addAssetRecord(state, { file, origin, title = '', prompt = '', provider = '', model = '', parentRef = null, annotations = null, baseAssetId = null, now = new Date().toISOString() }) {
  state.assets ??= []
  if (state.assets.length >= LIBRARY_LIMITS.maxAssets) throw Object.assign(new Error(`素材库已满（${LIBRARY_LIMITS.maxAssets} 张），请先删除不用的素材。`), { status: 400 })
  if (!ASSET_ORIGINS.includes(origin)) throw Object.assign(new Error('素材来源无效。'), { status: 400 })
  assertAssetId(file?.id)
  if (annotations != null && (!Array.isArray(annotations) || annotations.length > LIBRARY_LIMITS.maxAnnotations)) {
    throw Object.assign(new Error(`标注最多 ${LIBRARY_LIMITS.maxAnnotations} 个。`), { status: 400 })
  }
  if (baseAssetId != null) findAsset(state, baseAssetId)
  let chainKey = `asset:${file.id}`
  if (parentRef?.kind === 'asset') chainKey = findAsset(state, parentRef.assetId).chainKey
  else if (parentRef) chainKey = refKey(parentRef)
  const record = {
    id: file.id, format: file.format, width: file.width, height: file.height, bytes: file.bytes,
    origin, title: cleanAssetTitle(title), prompt: cleanText(prompt, LIBRARY_LIMITS.maxPrompt, '提示词'),
    provider: String(provider ?? ''), model: String(model ?? ''),
    parentRef: parentRef ?? null, chainKey, annotations: annotations ?? null,
    baseAssetId: baseAssetId ?? null,
    bindings: [], createdAt: now,
  }
  state.assets.push(record)
  return record
}

export function setAssetAnnotations(state, id, { annotations, baseAssetId = null }) {
  const asset = findAsset(state, id)
  if (annotations != null && (!Array.isArray(annotations) || annotations.length > LIBRARY_LIMITS.maxAnnotations)) {
    throw Object.assign(new Error(`标注最多 ${LIBRARY_LIMITS.maxAnnotations} 个。`), { status: 400 })
  }
  if (baseAssetId != null) findAsset(state, baseAssetId)
  asset.annotations = annotations ?? null
  if (baseAssetId !== undefined) asset.baseAssetId = baseAssetId ?? null
  return asset
}

export function removeAssetRecord(state, id) {
  const asset = findAsset(state, id)
  for (const child of state.assets) {
    if (child.parentRef?.kind === 'asset' && child.parentRef.assetId === id) child.parentRef = asset.parentRef
  }
  state.assets = state.assets.filter(item => item.id !== id)
  return asset
}

export function addBinding(state, id, binding) {
  if (!BINDING_TARGETS.includes(binding?.target)) throw Object.assign(new Error('绑定目标无效。'), { status: 400 })
  const asset = findAsset(state, id)
  const same = item => item.target === binding.target && item.articleId === binding.articleId && item.bagId === binding.bagId && item.blockId === binding.blockId
  asset.bindings = [...(asset.bindings ?? []).filter(item => !same(item)), binding]
  return asset
}

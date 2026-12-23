import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { JsonStore } from './store.js'

const stores = new WeakMap()
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const ID_RE = /^[a-z0-9-]{8,64}$/
const ASSET_NAME_RE = /^[a-z0-9-]{8,64}\.(png|jpg|gif|webp)$/
const ASSET_MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
export const MAX_ASSET_BYTES = 8 * 1024 * 1024

const EMPTY = { version: 1, documents: [], folders: [] }

export function normalizeFolderPath(value, { allowEmpty = true } = {}) {
  if (typeof value !== 'string') throw Object.assign(new Error('目录路径无效'), { status: 400 })
  const raw = value.trim()
  if (!raw && allowEmpty) return ''
  const parts = raw.split('/').map(part => part.trim())
  if (!raw || parts.some(part => !part || part === '.' || part === '..')) {
    throw Object.assign(new Error('目录路径无效'), { status: 400 })
  }
  const path = parts.join('/')
  if (path.length > 120) throw Object.assign(new Error('目录路径不能超过120个字符'), { status: 400 })
  return path
}

export function folderPaths(path) {
  const parts = path.split('/')
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

export function checkedFolders(paths) {
  const folders = new Set()
  for (const path of paths) {
    for (const parent of folderPaths(path)) folders.add(parent)
    if (folders.size > 5000) throw Object.assign(new Error('知识库目录数量超出上限（含父目录最多 5000 个）'), { status: 400 })
  }
  return [...folders].sort()
}

export function knowledgeStoreFor(store) {
  if (!stores.has(store)) {
    stores.set(store, new JsonStore(join(store.root, 'knowledge'), { file: 'index.json', empty: EMPTY }))
  }
  return stores.get(store)
}

export function knowledgeRoot(store) {
  return join(store.root, 'knowledge')
}

export function assertKnowledgeId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw Object.assign(new Error('知识库文档标识无效'), { status: 400 })
  return id
}

export function documentMetadata(item = {}) {
  return {
    tags: Array.isArray(item.tags) ? item.tags.filter(tag => typeof tag === 'string') : [],
    favorite: item.favorite === true,
    pinned: item.pinned === true,
    lastOpenedAt: typeof item.lastOpenedAt === 'string' ? item.lastOpenedAt : null,
    status: typeof item.status === 'string' ? item.status : 'active',
  }
}

export function normalizeDocument(input, existing = {}) {
  const title = String(input?.title ?? existing.title ?? '').trim().slice(0, 200)
  const markdown = String(input?.markdown ?? '').slice(0, 2_000_000)
  const folder = String(input?.folder ?? existing.folder ?? '').trim().slice(0, 120)
  if (!title) throw Object.assign(new Error('文档标题不能为空'), { status: 400 })
  const now = new Date().toISOString()
  return {
    id: existing.id ?? input?.id,
    title,
    folder,
    markdown,
    ...documentMetadata({ ...documentMetadata(existing), ...Object.fromEntries(['tags', 'favorite', 'pinned', 'status'].filter(key => input?.[key] !== undefined).map(key => [key, input[key]])) }),
    createdAt: existing.createdAt ?? now,
    updatedAt: now,
  }
}

export function documentsRoot(store, generation) {
  const dir = generation == null ? 'documents' : `documents-${assertKnowledgeId(generation)}`
  return join(knowledgeRoot(store), dir)
}

export async function readKnowledgeDocument(store, id, generation) {
  assertKnowledgeId(id)
  try {
    return await readFile(join(documentsRoot(store, generation), `${id}.md`), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error('知识库文档不存在'), { status: 404 })
    throw error
  }
}

export async function writeKnowledgeDocument(store, document, generation) {
  const root = documentsRoot(store, generation)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, `${assertKnowledgeId(document.id)}.md`), document.markdown, 'utf8')
}

export async function deleteKnowledgeDocument(store, id, generation) {
  assertKnowledgeId(id)
  await rm(join(documentsRoot(store, generation), `${id}.md`), { force: true })
}

export function assetsRoot(store) {
  return join(knowledgeRoot(store), 'assets')
}

export function isKnowledgeAssetName(name) {
  return typeof name === 'string' && ASSET_NAME_RE.test(name)
}

export function assertAssetName(name) {
  if (!isKnowledgeAssetName(name)) throw Object.assign(new Error('图片标识无效'), { status: 400 })
  return name
}

export function assetMime(name) {
  assertAssetName(name)
  return ASSET_MIME[name.split('.').pop()]
}

export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { ext: 'png', mime: 'image/png' }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
  const head = Buffer.from(bytes.subarray(0, 12)).toString('ascii')
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return { ext: 'gif', mime: 'image/gif' }
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' }
  return null
}

export async function writeKnowledgeAsset(store, name, data) {
  const root = assetsRoot(store)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, assertAssetName(name)), data)
}

export async function readKnowledgeAsset(store, name) {
  try {
    return await readFile(join(assetsRoot(store), assertAssetName(name)))
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error('图片不存在'), { status: 404 })
    throw error
  }
}

export async function listKnowledgeAssetNames(store) {
  try {
    const entries = await readdir(assetsRoot(store), { withFileTypes: true })
    return entries.filter(entry => entry.isFile() && isKnowledgeAssetName(entry.name)).map(entry => entry.name).sort()
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export function encodeText(value) {
  return encoder.encode(value)
}

export function decodeText(value) {
  return decoder.decode(value)
}

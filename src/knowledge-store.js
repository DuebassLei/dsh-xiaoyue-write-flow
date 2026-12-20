import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { JsonStore } from './store.js'

const stores = new WeakMap()
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const ID_RE = /^[a-z0-9-]{8,64}$/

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

export function encodeText(value) {
  return encoder.encode(value)
}

export function decodeText(value) {
  return decoder.decode(value)
}

import { randomUUID } from 'node:crypto'
import { exportKnowledgeZip, importKnowledgeZip } from './knowledge-archive.js'
import { assertKnowledgeId, checkedFolders, knowledgeStoreFor, normalizeDocument, normalizeFolderPath, readKnowledgeDocument, writeKnowledgeDocument, deleteKnowledgeDocument } from './knowledge-store.js'

const MAX_MARKDOWN_JSON = 16_000_000
const MAX_IMPORT_BYTES = 100 * 1024 * 1024

export function isKnowledgePath(path) {
  return path === 'knowledge' || path.startsWith('knowledge/')
}

function publicDocument(item) {
  return { id: item.id, title: item.title, folder: item.folder ?? '', createdAt: item.createdAt, updatedAt: item.updatedAt }
}

async function handleKnowledge(deps, req, res, path, url, helpers) {
  const store = knowledgeStoreFor(deps.store)
  if (req.method === 'GET' && path === 'knowledge') {
    const state = await store.read()
    const q = String(url.searchParams.get('q') ?? '').trim().toLowerCase()
    const documents = state.documents
      .filter(item => !q || item.title.toLowerCase().includes(q) || (item.folder ?? '').toLowerCase().includes(q))
      .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    return helpers.json(res, 200, { documents, folders: Array.isArray(state.folders) ? state.folders : [] })
  }
  if (req.method === 'GET' && path === 'knowledge/document') {
    const id = assertKnowledgeId(url.searchParams.get('id'))
    const state = await store.read()
    const item = state.documents.find(entry => entry.id === id)
    if (!item) return helpers.json(res, 404, { error: '知识库文档不存在' })
    return helpers.json(res, 200, { document: { ...publicDocument(item), markdown: await readKnowledgeDocument(deps.store, id, state.generation) } })
  }
  if (req.method === 'GET' && path === 'knowledge/export') {
    const buffer = await exportKnowledgeZip(deps.store)
    res.statusCode = 200
    res.setHeader('content-type', 'application/zip')
    res.setHeader('content-disposition', 'attachment; filename="knowledge-base.zip"')
    return res.end(buffer)
  }
  if (req.method !== 'POST') return helpers.json(res, 405, { error: '不支持的请求方法' })
  if (path === 'knowledge/import') {
    const buffer = await helpers.readBuffer(req, MAX_IMPORT_BYTES)
    const result = await importKnowledgeZip(deps.store, buffer)
    return helpers.json(res, 200, result)
  }
  const body = await helpers.readJson(req, MAX_MARKDOWN_JSON)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('请求内容无效'), { status: 400 })
  }
  if (path === 'knowledge/folder') {
    const folder = normalizeFolderPath(body.path, { allowEmpty: false })
    let folders
    await store.update(async latest => {
      const current = Array.isArray(latest.folders) ? latest.folders : []
      const visible = latest.documents.some(item => {
        const path = (item.folder ?? '').split('/').map(part => part.trim()).filter(Boolean).join('/')
        return path === folder || path.startsWith(`${folder}/`)
      })
      if (current.includes(folder) || visible) throw Object.assign(new Error('目录已存在'), { status: 409 })
      latest.folders = checkedFolders([...current, folder])
      folders = latest.folders
    })
    return helpers.json(res, 200, { folders })
  }
  if (path === 'knowledge/save') {
    const requestedId = body.id == null || body.id === '' ? null : body.id
    let saved = null
    await store.update(async latest => {
      const current = requestedId !== null ? latest.documents.find(item => item.id === requestedId) : null
      if (requestedId !== null && !current) {
        throw Object.assign(new Error('知识库文档不存在，可能已被删除或替换'), { status: 404 })
      }
      const document = normalizeDocument(body, current ?? { id: randomUUID().replaceAll('-', '') })
      await writeKnowledgeDocument(deps.store, document, latest.generation)
      latest.documents = [...latest.documents.filter(item => item.id !== document.id), publicDocument(document)]
      saved = { ...publicDocument(document), markdown: document.markdown }
    })
    return helpers.json(res, 200, { document: saved })
  }
  if (path === 'knowledge/delete') {
    const id = assertKnowledgeId(body.id)
    await store.update(async latest => {
      await deleteKnowledgeDocument(deps.store, id, latest.generation)
      latest.documents = latest.documents.filter(item => item.id !== id)
    })
    const state = await store.read()
    return helpers.json(res, 200, { documents: state.documents, folders: Array.isArray(state.folders) ? state.folders : [] })
  }
  return helpers.json(res, 404, { error: '没有这个接口' })
}

export async function routeKnowledge(deps, req, res, path, url, helpers) {
  try { return await handleKnowledge(deps, req, res, path, url, helpers) } catch (error) {
    if (res.headersSent) return res.end()
    return helpers.json(res, error.status || 500, { error: error.message })
  }
}

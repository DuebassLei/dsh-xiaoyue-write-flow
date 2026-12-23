import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJsonAtomic } from './fs-json.js'
import { exportKnowledgeZip, importKnowledgeZip } from './knowledge-archive.js'
import { buildKnowledgeDocx } from './knowledge-docx.js'
import { sanitizeFileName } from './knowledge-markdown.js'
import { assetMime, assertAssetName, assertKnowledgeId, checkedFolders, deleteKnowledgeDocument, detectImageType, documentMetadata, knowledgeRoot, knowledgeStoreFor, MAX_ASSET_BYTES, normalizeDocument, normalizeFolderPath, readKnowledgeAsset, readKnowledgeDocument, writeKnowledgeAsset, writeKnowledgeDocument } from './knowledge-store.js'

const MAX_MARKDOWN_JSON = 16_000_000
const MAX_IMPORT_BYTES = 100 * 1024 * 1024
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const AI_ACTIONS = {
  edit: { label: '编辑', instruction: '根据用户意图改写选中文本，保持原意和 Markdown 结构，只返回改写后的文本。' },
  polish: { label: '润色', instruction: '润色选中文本，使表达自然、清晰、有感染力，保持原意和 Markdown 结构，只返回润色后的文本。' },
  summarize: { label: '总结', instruction: '提炼选中文本的核心信息，输出简洁准确的总结，使用 Markdown，不能添加原文没有的事实。' },
}
const MAX_AI_TEXT = 100_000

function attachmentHeader(filename) {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'document'
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

export function isKnowledgePath(path) {
  return path === 'knowledge' || path.startsWith('knowledge/')
}

function publicDocument(item) {
  return { id: item.id, title: item.title, folder: item.folder ?? '', ...documentMetadata(item), createdAt: item.createdAt, updatedAt: item.updatedAt }
}

function versionRoot(store, id) {
  return join(knowledgeRoot(store), 'versions', assertKnowledgeId(id))
}

async function readVersions(store, id) {
  try {
    const versions = JSON.parse(await readFile(join(versionRoot(store, id), 'index.json'), 'utf8'))
    return Array.isArray(versions) ? versions : []
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function saveVersion(store, document) {
  const root = versionRoot(store, document.id)
  const versions = await readVersions(store, document.id)
  const versionId = randomUUID().replaceAll('-', '')
  const next = [{ ...publicDocument(document), versionId, savedAt: new Date().toISOString() }, ...versions]
  await mkdir(root, { recursive: true })
  await writeFile(join(root, `${versionId}.md`), document.markdown, 'utf8')
  await writeJsonAtomic(join(root, 'index.json'), next.slice(0, 30))
  for (const version of next.slice(30)) await rm(join(root, `${assertKnowledgeId(version.versionId)}.md`), { force: true })
}


async function handleKnowledge(deps, req, res, path, url, helpers) {
  const store = knowledgeStoreFor(deps.store)
  if (req.method === 'GET' && path === 'knowledge') {
    const state = await store.read()
    const q = String(url.searchParams.get('q') ?? '').trim().toLowerCase()
    const documents = []
    for (const item of state.documents) {
      const document = publicDocument(item)
      if (q) {
        const markdown = await readKnowledgeDocument(deps.store, item.id, state.generation)
        const fields = { title: document.title, folder: document.folder, tags: document.tags.join(' '), markdown }
        const matches = Object.keys(fields).filter(key => fields[key].toLowerCase().includes(q))
        if (!matches.length) continue
        const offset = markdown.toLowerCase().indexOf(q)
        document.snippet = offset < 0 ? '' : markdown.slice(Math.max(0, offset - 60), offset + q.length + 60)
        document.matches = matches
      }
      documents.push(document)
    }
    documents.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    return helpers.json(res, 200, { documents, folders: Array.isArray(state.folders) ? state.folders : [] })
  }
  if (req.method === 'GET' && path === 'knowledge/document') {
    const id = assertKnowledgeId(url.searchParams.get('id'))
    const state = await store.read()
    const item = state.documents.find(entry => entry.id === id)
    if (!item) return helpers.json(res, 404, { error: '知识库文档不存在' })
    return helpers.json(res, 200, { document: { ...publicDocument(item), markdown: await readKnowledgeDocument(deps.store, id, state.generation) } })
  }
  if (req.method === 'GET' && path === 'knowledge/versions') {
    const id = assertKnowledgeId(url.searchParams.get('id'))
    const state = await store.read()
    if (!state.documents.some(item => item.id === id)) return helpers.json(res, 404, { error: '知识库文档不存在' })
    return helpers.json(res, 200, { versions: await readVersions(deps.store, id) })
  }
  if (req.method === 'GET' && path === 'knowledge/asset') {
    const name = assertAssetName(url.searchParams.get('name'))
    const data = await readKnowledgeAsset(deps.store, name)
    res.statusCode = 200
    res.setHeader('content-type', assetMime(name))
    res.setHeader('cache-control', 'public, max-age=31536000, immutable')
    res.setHeader('content-length', String(data.length))
    return res.end(data)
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
  if (path === 'knowledge/asset') {
    const buffer = await helpers.readBuffer(req, MAX_ASSET_BYTES)
    const type = detectImageType(buffer)
    if (!type) throw Object.assign(new Error('仅支持 PNG、JPG、GIF、WebP 图片'), { status: 415 })
    const name = `${randomUUID().replaceAll('-', '')}.${type.ext}`
    await writeKnowledgeAsset(deps.store, name, buffer)
    return helpers.json(res, 200, { asset: { name, url: `knowledge/asset?name=${name}`, mime: type.mime, size: buffer.length } })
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
  if (path === 'knowledge/export-document') {
    const title = String(body.title ?? '').trim().slice(0, 200) || '未命名文档'
    const markdown = String(body.markdown ?? '')
    if (markdown.length > 2_000_000) throw Object.assign(new Error('文档正文不能超过 2,000,000 个字符'), { status: 400 })
    const format = String(body.format ?? 'docx').toLowerCase()
    if (format === 'md' || format === 'markdown') {
      const buffer = Buffer.from(markdown, 'utf8')
      res.statusCode = 200
      res.setHeader('content-type', 'text/markdown; charset=utf-8')
      res.setHeader('content-disposition', attachmentHeader(sanitizeFileName(title, 'md')))
      return res.end(buffer)
    }
    if (format !== 'docx') throw Object.assign(new Error('不支持的导出格式'), { status: 400 })
    const buffer = await buildKnowledgeDocx({ title, markdown, store: deps.store })
    res.statusCode = 200
    res.setHeader('content-type', DOCX_MIME)
    res.setHeader('content-disposition', attachmentHeader(sanitizeFileName(title, 'docx')))
    return res.end(Buffer.from(buffer))
  }
  if (path === 'knowledge/open' || path === 'knowledge/metadata') {
    const id = assertKnowledgeId(body.id)
    let document
    await store.update(async latest => {
      const item = latest.documents.find(entry => entry.id === id)
      if (!item) throw Object.assign(new Error('知识库文档不存在'), { status: 404 })
      const fields = path === 'knowledge/open' ? { lastOpenedAt: new Date().toISOString() } : Object.fromEntries(
        ['tags', 'favorite', 'pinned', 'status'].filter(key => body[key] !== undefined).map(key => [key, body[key]]),
      )
      Object.assign(item, documentMetadata({ ...documentMetadata(item), ...fields }))
      document = publicDocument(item)
    })
    return helpers.json(res, 200, { document })
  }
  if (path === 'knowledge/ai') {
    const action = String(body.action ?? '')
    const spec = AI_ACTIONS[action]
    const text = typeof body.text === 'string' ? body.text : ''
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 2_000) : ''
    if (!spec || !text.trim()) throw Object.assign(new Error('AI 操作或选中文本无效'), { status: 400 })
    if (text.length > MAX_AI_TEXT) throw Object.assign(new Error('选中文本不能超过 100,000 个字符'), { status: 400 })
    const result = await deps.callModelFn(deps.ctx, {
      task: `knowledge-${action}`,
      system: `你是知识库 Markdown 编辑助手。${spec.instruction} 不要解释过程，不要使用代码围栏包裹结果。`,
      user: `${instruction ? `用户补充要求：${instruction}\\n\\n` : ''}选中文本：\\n${text}`,
      maxTokens: Math.min(12_000, Math.max(1_000, text.length * 2)),
    })
    const output = String(result ?? '').trim()
    if (!output) throw Object.assign(new Error('模型没有返回结果'), { status: 502 })
    return helpers.json(res, 200, { action, output })
  }
  if (path === 'knowledge/version/restore') {
    const id = assertKnowledgeId(body.id)
    const versionId = assertKnowledgeId(body.versionId)
    let saved
    await store.update(async latest => {
      const current = latest.documents.find(item => item.id === id)
      if (!current) throw Object.assign(new Error('知识库文档不存在'), { status: 404 })
      const version = (await readVersions(deps.store, id)).find(item => item.versionId === versionId)
      if (!version) throw Object.assign(new Error('版本不存在'), { status: 404 })
      let markdown
      try { markdown = await readFile(join(versionRoot(deps.store, id), `${versionId}.md`), 'utf8') } catch (error) {
        if (error.code === 'ENOENT') throw Object.assign(new Error('版本不存在'), { status: 404 })
        throw error
      }
      const document = normalizeDocument({ markdown }, current)
      await writeKnowledgeDocument(deps.store, document, latest.generation)
      await saveVersion(deps.store, document)
      Object.assign(current, publicDocument(document))
      saved = { ...publicDocument(document), markdown }
    })
    return helpers.json(res, 200, { document: saved })
  }
  if (path === 'knowledge/save' || path === 'knowledge/import-file') {
    if (path === 'knowledge/import-file') {
      if (typeof body.filename !== 'string' || !/^[^\\/]+\.(md|txt)$/i.test(body.filename) || typeof body.content !== 'string') {
        throw Object.assign(new Error('仅支持导入 md 或 txt 文本文件'), { status: 400 })
      }
      if (body.content.length > 2_000_000) throw Object.assign(new Error('文档正文不能超过 2,000,000 个字符'), { status: 400 })
      body.title = body.filename.replace(/\.(md|txt)$/i, '')
      body.markdown = body.content
      body.id = null
      if (body.folder !== undefined) body.folder = normalizeFolderPath(body.folder)
    }
    const requestedId = body.id == null || body.id === '' ? null : body.id
    let saved = null
    await store.update(async latest => {
      const current = requestedId !== null ? latest.documents.find(item => item.id === requestedId) : null
      if (requestedId !== null && !current) {
        throw Object.assign(new Error('知识库文档不存在，可能已被删除或替换'), { status: 404 })
      }
      const document = normalizeDocument(body, current ?? { id: randomUUID().replaceAll('-', '') })
      await writeKnowledgeDocument(deps.store, document, latest.generation)
      await saveVersion(deps.store, document)
      latest.documents = [...latest.documents.filter(item => item.id !== document.id), publicDocument(document)]
      saved = { ...publicDocument(document), markdown: document.markdown }
    })
    return helpers.json(res, 200, { document: saved })
  }
  if (path === 'knowledge/delete') {
    const id = assertKnowledgeId(body.id)
    await store.update(async latest => {
      await deleteKnowledgeDocument(deps.store, id, latest.generation)
      await rm(versionRoot(deps.store, id), { recursive: true, force: true })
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

import { createZip } from './zip.js'
import { readZipEntries } from './zip-reader.js'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { assetsRoot, assertKnowledgeId, checkedFolders, decodeText, detectImageType, documentMetadata, documentsRoot, encodeText, isKnowledgeAssetName, knowledgeStoreFor, listKnowledgeAssetNames, normalizeFolderPath, readKnowledgeAsset, readKnowledgeDocument, writeKnowledgeAsset, writeKnowledgeDocument } from './knowledge-store.js'
import { rm } from 'node:fs/promises'
import { withFileLock } from './store.js'
import { writeJsonAtomic } from './fs-json.js'

const MANIFEST = 'manifest.json'
const MAX_DOCUMENTS = 5000
const MAX_ASSETS = 5000
const MAX_MARKDOWN_CHARS = 2_000_000
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_BYTES = 100 * 1024 * 1024

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 })
}

function validTime(value, fallback) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : fallback
}

export async function exportKnowledgeZip(store) {
  const { documents, folders, generation } = await knowledgeStoreFor(store).read()
  if (documents.length > MAX_DOCUMENTS) throw badRequest('知识库文档数量超出导入上限，无法生成可恢复的备份')
  const index = { documents, folders: checkedFolders(folders ?? []) }
  const files = [{ name: MANIFEST, data: encodeText(JSON.stringify({ version: 1, documents: index.documents, folders: index.folders ?? [] }, null, 2)) }]
  for (const document of index.documents) {
    let markdown
    try {
      markdown = await readKnowledgeDocument(store, document.id, generation)
    } catch (error) {
      if (error.status !== 404) throw error
      throw Object.assign(new Error(`正文缺失，无法导出：${document.title}（${document.id}）`), { status: 409 })
    }
    files.push({ name: `documents/${document.id}.md`, data: encodeText(markdown) })
  }
  for (const name of await listKnowledgeAssetNames(store)) {
    files.push({ name: `assets/${name}`, data: await readKnowledgeAsset(store, name) })
  }
  return createZip(files)
}

export async function importKnowledgeZip(store, buffer) {
  const entries = await readZipEntries(buffer, {
    maxEntries: MAX_DOCUMENTS + MAX_ASSETS + 16,
    maxFileBytes: MAX_FILE_BYTES,
    maxTotalBytes: MAX_TOTAL_BYTES,
  })
  const manifest = entries.get(MANIFEST)
  if (!manifest) throw badRequest('知识库压缩包缺少 manifest.json')
  let parsed
  try { parsed = JSON.parse(decodeText(manifest)) } catch { throw badRequest('知识库清单无效') }
  if (parsed?.version !== 1 || !Array.isArray(parsed.documents)) throw badRequest('不支持的知识库压缩包')
  if (parsed.documents.length > MAX_DOCUMENTS) throw badRequest('知识库文档数量超出上限')

  const now = new Date().toISOString()
  const folders = Array.isArray(parsed.folders) ? parsed.folders.map(folder => normalizeFolderPath(folder, { allowEmpty: false })) : []
  const restoredFolders = checkedFolders(folders)
  const seenFolders = new Set()
  for (const folder of folders) {
    if (seenFolders.has(folder)) throw badRequest(`知识库清单存在重复目录：${folder}`)
    seenFolders.add(folder)
  }
  const seen = new Set()
  const documents = []
  const markdowns = new Map()
  for (const item of parsed.documents) {
    const id = assertKnowledgeId(item?.id)
    if (seen.has(id)) throw badRequest(`知识库清单存在重复文档：${id}`)
    seen.add(id)
    const title = String(item?.title ?? '').trim().slice(0, 200)
    if (!title) throw badRequest(`知识库清单文档标题为空：${id}`)
    const folder = String(item?.folder ?? '').trim().slice(0, 120)
    const bytes = entries.get(`documents/${id}.md`)
    if (!bytes) throw badRequest(`知识库压缩包缺少文档正文：${title}`)
    const markdown = decodeText(bytes)
    if (markdown.length > MAX_MARKDOWN_CHARS) throw badRequest(`文档正文超出长度上限：${title}`)
    documents.push({
      id,
      title,
      folder,
      ...documentMetadata(item),
      createdAt: validTime(item.createdAt, now),
      updatedAt: validTime(item.updatedAt, now),
    })
    markdowns.set(id, markdown)
  }

  const assets = new Map()
  for (const [entryName, bytes] of entries) {
    if (!entryName.startsWith('assets/')) continue
    const name = entryName.slice('assets/'.length)
    if (!isKnowledgeAssetName(name) || assets.has(name)) throw badRequest(`知识库压缩包含有无效图片：${entryName}`)
    const type = detectImageType(bytes)
    if (!type || !name.endsWith(`.${type.ext}`)) throw badRequest(`知识库压缩包含有无效图片：${entryName}`)
    assets.set(name, bytes)
    if (assets.size > MAX_ASSETS) throw badRequest('知识库压缩包图片数量超出上限')
  }

  const index = knowledgeStoreFor(store)
  const generation = randomUUID()
  let obsolete
  const writtenAssets = []
  try {
    for (const document of documents) {
      await writeKnowledgeDocument(store, { ...document, markdown: markdowns.get(document.id) }, generation)
    }
    for (const [name, bytes] of assets) {
      await writeKnowledgeAsset(store, name, bytes)
      writtenAssets.push(name)
    }
    // 不修改 JsonStore 的共享缓存；索引提交成功才让读者切换到新正文。
    await withFileLock(index.lockFile, async () => {
      const latest = await index.read({ bypassWriting: true })
      const next = { ...latest, generation, previousGeneration: latest.generation ?? null, documents, folders: restoredFolders }
      // .bak 仍引用上一版，只清理更早的正文。
      if (latest.previousGeneration !== undefined && latest.previousGeneration !== next.previousGeneration) {
        obsolete = documentsRoot(store, latest.previousGeneration)
      }
      await writeJsonAtomic(index.file, next)
      index.reset()
    })
  } catch (error) {
    await rm(documentsRoot(store, generation), { recursive: true, force: true }).catch(() => {})
    for (const name of writtenAssets) {
      await rm(join(assetsRoot(store), name), { force: true }).catch(() => {})
    }
    throw error
  }
  if (obsolete) await rm(obsolete, { recursive: true, force: true }).catch(() => {})
  return { documents: [...documents].sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))), folders: restoredFolders }
}

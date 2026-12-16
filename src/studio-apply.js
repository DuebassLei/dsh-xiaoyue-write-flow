// src/studio-apply.js
// 画室回写：把已生成的作品图复制到稿件封面（仅派生 47:20 副本）/ 正文插图 / 图库。
// 画室原图、job.json 与历史版本文件一律不改动。
import { randomUUID } from 'node:crypto'
import { touch } from './article.js'
import { coverRuns } from './duplicate-article.js'
import { removeCoverFiles, saveCover } from './cover.js'
import { removeInlineImages, saveInlineImage } from './inline-assets.js'
import { inlineAnchorOccupied, sourceHash } from './inline-diagrams.js'
import { addAssetRecord, libraryStoreFor, removeLibraryFile, saveLibraryFile } from './image-library.js'
import { findStudioItem, readStudioItemImage, readStudioJob } from './studio-store.js'

const conflict = (message, status = 409) => Object.assign(new Error(message), { status })
const badRequest = message => Object.assign(new Error(message), { status: 400 })

function activeArticle(state, id, archivedMessage) {
  const article = (state.articles ?? []).find(item => item.id === id)
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  if (article.archivedAt) throw conflict(archivedMessage)
  return article
}

function clamp01(value, fallback = 0.5) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

function coverEntriesOf(article) {
  const entries = []
  for (const run of coverRuns(article)) {
    const format = run?.format ?? 'png'
    for (const image of run?.images ?? []) {
      if (image?.id) entries.push({ id: image.id, format })
    }
  }
  if (article?.cover?.id) entries.push({ id: article.cover.id, format: article.cover.format ?? 'png' })
  return entries
}

function referencedCoverKeys(state) {
  const keys = new Set()
  for (const article of state.articles ?? []) {
    for (const entry of coverEntriesOf(article)) keys.add(`${entry.id}.${entry.format}`)
  }
  return keys
}

async function requireStore(deps) {
  if (!deps.store || typeof deps.store.read !== 'function' || typeof deps.store.update !== 'function') {
    throw Object.assign(new Error('稿件存储不可用。'), { status: 500 })
  }
  return deps.store
}

async function applyCover(deps, job, item, img, body, guards) {
  const articleId = typeof body.articleId === 'string' ? body.articleId.trim() : ''
  if (!articleId) throw badRequest('请先选择要设为封面的稿件。')
  if (guards?.isCoverBusy?.(articleId)) throw conflict('请等当前封面生成结束后再绑定。')
  const store = await requireStore(deps)
  // 预检：文章存在且未归档，避免裁切/写盘后再失败。
  activeArticle(await store.read(), articleId, '归档稿件不能设为封面，请先恢复。')
  const ext = String(img.ext || '').toLowerCase()
  const format = ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : (ext === 'png' ? 'png' : null)
  if (!format) throw badRequest('这张图片的格式暂不支持设为封面，请重新生成为 PNG 或 JPEG。')
  const crop = body.crop && typeof body.crop === 'object' ? body.crop : {}
  const offsetX = clamp01(crop.offsetX ?? crop.x, 0.5)
  const offsetY = clamp01(crop.offsetY ?? crop.y, 0.5)
  let cropped
  try {
    const { cropCover } = await import('../dist/image-crop.mjs')
    cropped = cropCover(img.buffer, format, { offsetX, offsetY })
  } catch {
    throw badRequest('图片尺寸太小或比例异常，无法裁切为 47:20 封面。')
  }
  let imageId
  try {
    imageId = await saveCover(deps.store.root, cropped, format)
  } catch {
    throw badRequest('封面裁切或保存失败，请重试。')
  }
  let replaced = []
  try {
    const result = await store.update(state => {
      const article = activeArticle(state, articleId, '归档稿件不能设为封面，请先恢复。')
      const now = new Date().toISOString()
      const runs = coverRuns(article)
      const isSameSource = r => r?.studioSource?.jobId === job.id && r?.studioSource?.itemId === item.id
      const dropped = runs.filter(isSameSource)
      const kept = runs.filter(r => !isSameSource(r))
      const prompt = String(item.prompt || item.theme || '').slice(0, 4000)
      const model = String(job.recipe?.model ?? '')
      const provider = String(job.recipe?.provider ?? '')
      const resolution = job.recipe?.resolution ?? null
      const run = {
        id: randomUUID(),
        title: article.title,
        style: 'studio',
        styleName: '画室',
        resolution,
        count: 1,
        format,
        model,
        provider,
        prompt,
        referenceImage: null,
        createdAt: now,
        images: [{ id: imageId }],
        errors: [],
        status: 'succeeded',
        studioSource: { jobId: job.id, itemId: item.id },
      }
      const nextRuns = [...kept, run]
      const dropEntries = []
      for (const oldRun of dropped) {
        for (const oldImage of oldRun?.images ?? []) {
          if (oldImage?.id) dropEntries.push({ id: oldImage.id, format: oldRun.format ?? 'png' })
        }
      }
      // 校验通过后才修改 state。
      article.coverRuns = nextRuns
      article.cover = {
        id: imageId,
        title: article.title,
        prompt,
        style: 'studio',
        styleName: '画室',
        model,
        createdAt: now,
        resolution,
        count: 1,
        format,
        provider,
        source: { jobId: job.id, itemId: item.id },
      }
      touch(article)
      return dropEntries
    })
    replaced = Array.isArray(result) ? result : []
  } catch (err) {
    const { removeCovers } = await import('./cover.js')
    await removeCovers(deps.store.root, [{ id: imageId, format }]).catch(() => {})
    throw err
  }
  if (replaced.length) {
    try {
      const state = await store.read({ bypassWriting: true })
      const inUse = referencedCoverKeys(state)
      const removable = replaced.filter(entry => !inUse.has(`${entry.id}.${entry.format}`))
      if (removable.length) await removeCoverFiles(deps.store.root, removable)
    } catch { /* 旧封面清理失败不影响回写结果 */ }
  }
  return {
    target: 'cover',
    articleId,
    imageId,
    jobId: job.id,
    itemId: item.id,
    format,
    crop: { offsetX, offsetY },
  }
}

async function applyInline(deps, job, item, img, body, guards) {
  const articleId = typeof body.articleId === 'string' ? body.articleId.trim() : ''
  if (!articleId) throw badRequest('请先选择要插入插图的稿件。')
  const blockId = typeof body.blockId === 'string' ? body.blockId.trim() : ''
  if (!blockId) throw badRequest('请选择要插入的段落。')
  if (guards?.isDiagramBusy?.(articleId)) throw conflict('请等当前插图任务结束后再绑定。')
  const store = await requireStore(deps)
  const previewArticle = activeArticle(await store.read(), articleId, '归档稿件不能绑定图片，请先恢复。')
  const previewAnchor = (previewArticle.blocks ?? []).find(b => b.id === blockId)
  if (!previewAnchor) throw conflict('这个段落已经不在了，请重新选择。')
  if (inlineAnchorOccupied(previewArticle, { id: '' }, previewAnchor.id)) {
    throw conflict('这个段落已有插图候选，一个段落只保留一条。')
  }
  let png
  try {
    const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
    png = normalizeImageFormat(img.buffer, 'png')
  } catch {
    throw badRequest('这张图片的格式暂不支持插入正文，请重新生成为 PNG 或 JPEG。')
  }
  const inlineId = await saveInlineImage(deps.store.root, png)
  const diagramId = randomUUID()
  try {
    await store.update(state => {
      const article = activeArticle(state, articleId, '归档稿件不能绑定图片，请先恢复。')
      const anchor = (article.blocks ?? []).find(b => b.id === blockId)
      if (!anchor) throw conflict('这个段落已经不在了，请重新选择。')
      if (inlineAnchorOccupied(article, { id: diagramId }, anchor.id)) {
        throw conflict('这个段落已有插图候选，一个段落只保留一条。')
      }
      const now = new Date().toISOString()
      if (!Array.isArray(article.inlineDiagrams)) article.inlineDiagrams = []
      article.inlineDiagrams.push({
        id: diagramId,
        anchorId: anchor.id,
        sourceHash: sourceHash(anchor.text),
        kind: 'concept',
        title: String(item.title || item.prompt || '画室插图').replace(/[\r\n]+/g, ' ').slice(0, 30),
        reason: '从画室回写',
        brief: String(item.prompt || item.theme || '').slice(0, 4000),
        status: 'generated',
        manual: true,
        source: 'studio',
        studioSource: { jobId: job.id, itemId: item.id },
        createdAt: now,
        error: null,
        style: null,
        provider: job.recipe?.provider ?? null,
        model: job.recipe?.model ?? null,
        assetId: inlineId,
        format: 'png',
        generatedAt: now,
      })
      article.inlineMessage = { error: false, text: '已从画室回写一张插图，确认位置后点击「插入」写进正文。', at: now }
      touch(article)
    })
  } catch (err) {
    await removeInlineImages(deps.store.root, [{ assetId: inlineId, format: 'png' }]).catch(() => {})
    throw err
  }
  return {
    target: 'inline',
    articleId,
    blockId,
    diagramId,
    assetId: inlineId,
    jobId: job.id,
    itemId: item.id,
  }
}

async function applyLibrary(deps, job, item, img) {
  const ext = String(img.ext || '').toLowerCase()
  if (ext !== 'png' && ext !== 'jpg' && ext !== 'jpeg') {
    throw badRequest('这张图片的格式暂不支持存入图库，请重新生成为 PNG 或 JPEG。')
  }
  const store = deps.store && deps.store.root ? deps.store : null
  if (!store) throw Object.assign(new Error('图库存储不可用。'), { status: 500 })
  const saved = await saveLibraryFile(store.root, img.buffer)
  const libraryStore = libraryStoreFor(store)
  let record
  try {
    record = await libraryStore.update(state => addAssetRecord(state, {
      file: saved,
      origin: 'generate',
      title: String(item.title || job.title || '').slice(0, 120),
      prompt: String(item.prompt || item.theme || '').slice(0, 4000),
      provider: String(job.recipe?.provider ?? ''),
      model: String(job.recipe?.model ?? ''),
      parentRef: null,
    }))
  } catch (err) {
    await removeLibraryFile(store.root, saved.id, saved.format).catch(() => {})
    throw err
  }
  return {
    target: 'library',
    assetId: record?.id || saved.id,
    format: saved.format,
    jobId: job.id,
    itemId: item.id,
  }
}

/** 把画室作品图回写为封面 / 正文插图 / 图库。 */
export async function applyStudioItem(deps, body = {}, guards = {}) {
  if (!deps?.store?.root) throw Object.assign(new Error('画室存储不可用。'), { status: 500 })
  const root = deps.store.root
  const jobId = typeof body?.id === 'string' ? body.id : String(body?.id ?? '')
  const job = await readStudioJob(root, jobId)
  const target = String(body?.target ?? '').trim().toLowerCase()
  if (!['cover', 'inline', 'library'].includes(target)) {
    throw badRequest('回写目标只能是 cover、inline 或 library。')
  }
  const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : ''
  if (!itemId) throw badRequest('请选择要回写的图片。')
  const item = findStudioItem(job, itemId)
  if (!item) throw Object.assign(new Error('找不到这张图片。'), { status: 404 })
  if (item.status !== 'succeeded' || !item.file) throw conflict('这张图片还没有生成完成。')
  const img = await readStudioItemImage(root, job.id, item.id, job)
  if (target === 'cover') return applyCover(deps, job, item, img, body, guards)
  if (target === 'inline') return applyInline(deps, job, item, img, body, guards)
  return applyLibrary(deps, job, item, img)
}

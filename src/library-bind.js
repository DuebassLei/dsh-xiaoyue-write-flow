// src/library-bind.js
// 图库绑定：复制文件，写回稿件或备稿的现有结构。文章删除、复制稿件、孤儿清理的语义因此不受影响。
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { touch } from './article.js'
import { readCover, removeCovers, saveCover } from './cover.js'
import { coverRuns } from './duplicate-article.js'
import { removeInlineImages, saveInlineImage } from './inline-assets.js'
import { inlineAnchorOccupied, sourceHash } from './inline-diagrams.js'
import { addBinding, findAsset, libraryStoreFor, readLibraryFile } from './image-library.js'
import { addNote, PREP_LIMITS, savePrepAsset } from './prep.js'

const conflict = message => Object.assign(new Error(message), { status: 409 })

function activeArticle(state, id) {
  const article = state.articles.find(item => item.id === id)
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  if (article.archivedAt) throw conflict('归档稿件不能绑定图片，请先恢复。')
  return article
}

function activeBag(prepState, bagId) {
  const bag = (prepState?.bags ?? []).find(item => item.id === bagId)
  if (!bag) throw Object.assign(new Error('这个选题袋不存在。'), { status: 404 })
  if (bag.archivedAt || bag.articleId) throw conflict('这个选题袋已归档或已成稿，不能绑定图片。')
  return bag
}

async function assetBytes(deps, assetId) {
  const asset = findAsset(await libraryStoreFor(deps.store).read(), assetId)
  return { asset, buffer: await readLibraryFile(deps.store.root, asset.id, asset.format) }
}

/** 生图前预检预绑定目标，避免目标无效时先消耗付费生图额度。 */
export async function preflightBindTarget(deps, bindTo, guards = {}) {
  if (!bindTo) return
  const { target, articleId, blockId, bagId } = bindTo
  if (target === 'cover') {
    activeArticle(await deps.store.read(), articleId)
    if (guards.isCoverBusy?.(articleId)) throw conflict('请等当前封面生成结束后再绑定。')
    return
  }
  if (target === 'inline') {
    const article = activeArticle(await deps.store.read(), articleId)
    if (guards.isDiagramBusy?.(articleId)) throw conflict('请等当前插图任务结束后再绑定。')
    const anchor = article.blocks.find(block => block.id === blockId)
    if (!anchor) throw conflict('这个段落已经不在了，请重新选择。')
    if (inlineAnchorOccupied(article, { id: '' }, anchor.id)) throw conflict('这个段落已有插图候选，一个段落只保留一条。')
    return
  }
  if (target === 'bag') {
    if (!deps.prepStore) throw Object.assign(new Error('备稿存储不可用。'), { status: 500 })
    activeBag(await deps.prepStore.read(), bagId)
    return
  }
  throw Object.assign(new Error('绑定目标无效。'), { status: 400 })
}

export async function bindCover(deps, { assetId, articleId, select = false, crop = null }, { isCoverBusy }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  activeArticle(await deps.store.read(), articleId)
  if (isCoverBusy(articleId)) throw conflict('请等当前封面生成结束后再绑定。')
  let coverBuffer = buffer
  if (crop && (typeof crop.offsetX === 'number' || typeof crop.offsetY === 'number')) {
    const { cropCover } = await import('../dist/image-crop.mjs')
    coverBuffer = cropCover(buffer, asset.format, { offsetX: crop.offsetX ?? 0.5, offsetY: crop.offsetY ?? 0.5 })
  }
  const imageId = await saveCover(deps.store.root, coverBuffer, asset.format)
  try {
    await deps.store.update(state => {
      const article = activeArticle(state, articleId)
      const now = new Date().toISOString()
      const run = {
        id: randomUUID(), title: article.title, style: 'library', styleName: '图库', resolution: null, count: 1,
        format: asset.format, model: asset.model, provider: asset.provider, prompt: asset.prompt, referenceImage: null,
        createdAt: now, images: [{ id: imageId }], errors: [], status: 'succeeded', libraryChainKey: asset.chainKey,
      }
      article.coverRuns = [...coverRuns(article), run]
      if (select) {
        const { title, prompt, style, styleName, model, createdAt, resolution, count, format, provider } = run
        article.cover = { id: imageId, title, prompt, style, styleName, model, createdAt, resolution, count, format, provider }
      }
      touch(article)
    })
  } catch (err) {
    await removeCovers(deps.store.root, [{ id: imageId, format: asset.format }]).catch(() => {})
    throw err
  }
  await readCover(deps.store.root, imageId, asset.format)
  return { target: 'cover', articleId, imageId }
}

export async function bindInline(deps, { assetId, articleId, blockId }, { isDiagramBusy }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  if (isDiagramBusy(articleId)) throw conflict('请等当前插图任务结束后再绑定。')
  // 落盘前先预检文章、段落与占用状态，避免失败时产生孤儿文件。
  const previewArticle = activeArticle(await deps.store.read(), articleId)
  const previewAnchor = previewArticle.blocks.find(block => block.id === blockId)
  if (!previewAnchor) throw conflict('这个段落已经不在了，请重新选择。')
  if (inlineAnchorOccupied(previewArticle, { id: '' }, previewAnchor.id)) throw conflict('这个段落已有插图候选，一个段落只保留一条。')
  const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
  const inlineId = await saveInlineImage(deps.store.root, normalizeImageFormat(buffer, 'png'))
  const diagramId = randomUUID()
  try {
    await deps.store.update(state => {
      const article = activeArticle(state, articleId)
      const anchor = article.blocks.find(block => block.id === blockId)
      if (!anchor) throw conflict('这个段落已经不在了，请重新选择。')
      const draft = { id: diagramId }
      if (inlineAnchorOccupied(article, draft, anchor.id)) throw conflict('这个段落已有插图候选，一个段落只保留一条。')
      const now = new Date().toISOString()
      article.inlineDiagrams = [...(article.inlineDiagrams ?? []), {
        id: diagramId, anchorId: anchor.id, sourceHash: sourceHash(anchor.text), kind: 'concept',
        title: (asset.prompt || '图库插图').replace(/[\r\n]+/g, ' ').slice(0, 30), reason: '从图库绑定', brief: asset.prompt,
        status: 'generated', manual: true, source: 'library', libraryAssetId: asset.id,
        createdAt: now, error: null, style: null, provider: asset.provider, model: asset.model,
        assetId: inlineId, format: 'png', generatedAt: now,
      }]
      article.inlineMessage = { error: false, text: '已从图库绑定一张插图，确认位置后点击「插入」写进正文。', at: now }
      touch(article)
    })
  } catch (err) {
    await removeInlineImages(deps.store.root, [{ assetId: inlineId, format: 'png' }]).catch(() => {})
    throw err
  }
  return { target: 'inline', articleId, blockId, diagramId }
}

export async function bindBag(deps, { assetId, bagId }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  activeBag(await deps.prepStore.read(), bagId)
  let bytes = buffer
  if (bytes.length > PREP_LIMITS.maxAssetBytes) {
    const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
    bytes = normalizeImageFormat(buffer, 'jpeg')
  }
  const saved = await savePrepAsset(deps.store.root, bytes, `library-${asset.id.slice(0, 8)}`)
  try {
    await deps.prepStore.update(state => {
      activeBag(state, bagId)
      addNote(state, {
        text: asset.prompt ? `图库：${asset.prompt.slice(0, 80)}` : '',
        bagId,
        image: { assetId: saved.assetId, ext: saved.ext, mimeType: saved.mimeType, bytes: saved.bytes, name: saved.name },
      })
    })
  } catch (err) {
    await rm(join(deps.store.root, 'prep-assets', `${saved.assetId}.${saved.ext}`), { force: true }).catch(() => {})
    throw err
  }
  return { target: 'bag', bagId }
}

export async function bindAsset(deps, body, guards) {
  const binder = { cover: bindCover, inline: bindInline, bag: bindBag }[body.target]
  if (!binder) throw Object.assign(new Error('绑定目标无效。'), { status: 400 })
  const result = await binder(deps, body, guards)
  await libraryStoreFor(deps.store).update(state => addBinding(state, body.assetId, {
    target: body.target,
    articleId: result.articleId ?? null,
    blockId: result.blockId ?? null,
    bagId: result.bagId ?? null,
    ...(result.imageId ? { imageId: result.imageId } : {}),
    ...(result.diagramId ? { diagramId: result.diagramId } : {}),
    at: new Date().toISOString(),
  }))
  return result
}

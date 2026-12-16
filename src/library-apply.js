// src/library-apply.js
// 「用到文章」：把版本链上的某一版替换进链根所在的文章位置。替换前保证原图有 snapshot，版本链不断。
import { snapshot, touch } from './article.js'
import { imageHost, uploadInlineImage, uploadLocalImage } from './image-host.js'
import { recordInlineDiagramVersion, removeInlineImages, saveInlineImage } from './inline-assets.js'
import { addAssetRecord, addBinding, findAsset, libraryStoreFor, readLibraryFile, saveLibraryFile } from './image-library.js'
import { bindCover } from './library-bind.js'
import { bodySource, readRefImage } from './library-refs.js'
import { replaceImageSources } from './markdown-images.js'
import { readSettings } from './settings.js'

const conflict = message => Object.assign(new Error(message), { status: 409 })

export function parseChainRoot(chainKey) {
  const [kind, articleId, a, b] = String(chainKey).split(':')
  if (kind === 'cover') return { kind, articleId, imageId: a }
  if (kind === 'inline') return { kind, articleId, diagramId: a }
  if (kind === 'body') return { kind, articleId, blockId: a, index: Number(b) }
  return null
}

async function ensureSnapshot(deps, root) {
  const libraryStore = libraryStoreFor(deps.store)
  const chainKey = `${root.kind}:${root.articleId}:${root.kind === 'inline' ? root.diagramId : `${root.blockId}:${root.index}`}`
  if ((await libraryStore.read()).assets.some(item => item.origin === 'snapshot' && item.chainKey === chainKey)) return
  const [state, library] = await Promise.all([deps.store.read(), libraryStore.read()])
  const buffer = await readRefImage({ root: deps.store.root, articles: state.articles, library, fetchImpl: deps.fetchImpl }, root)
  const file = await saveLibraryFile(deps.store.root, buffer)
  await libraryStore.update(next => addAssetRecord(next, { file, origin: 'snapshot', parentRef: root }))
}

async function requireCloudinary(root) {
  const host = imageHost(await readSettings(root))
  if (!host) throw Object.assign(new Error('替换正文里的图片需要先在设置中配置图床。'), { status: 400 })
  return host
}

export async function applyAsset(deps, { assetId }, guards) {
  const libraryStore = libraryStoreFor(deps.store)
  const asset = findAsset(await libraryStore.read(), assetId)
  const root = parseChainRoot(asset.chainKey)
  if (!root) throw Object.assign(new Error('这张素材还没有绑定到文章，请先绑定。'), { status: 400 })
  let appliedMeta = {}
  if (root.kind === 'cover') {
    const res = await bindCover(deps, { assetId, articleId: root.articleId, select: true }, guards)
    appliedMeta = { appliedImageId: res.imageId }
  } else if (root.kind === 'inline') {
    appliedMeta = await applyInline(deps, asset, root, guards)
  } else {
    appliedMeta = await applyBody(deps, asset, root)
  }
  await libraryStore.update(state => addBinding(state, assetId, {
    target: 'apply', articleId: root.articleId, ...appliedMeta, at: new Date().toISOString(),
  }))
}

async function applyInline(deps, asset, root, guards) {
  if (guards.isDiagramBusy(root.articleId)) throw conflict('请等当前插图任务结束后再替换。')
  await ensureSnapshot(deps, root)
  const state = await deps.store.read()
  const article = state.articles.find(item => item.id === root.articleId && !item.archivedAt)
  const diagram = article?.inlineDiagrams?.find(item => item.id === root.diagramId)
  if (!diagram) throw conflict('这条插图已经不在了。')
  const expectedAssetId = diagram.assetId ?? null
  const expectedPublicUrl = diagram.publicUrl ?? null
  const block = diagram.publicUrl ? article.blocks.find(item => item.id === diagram.insertedBlockId && item.text.includes(diagram.publicUrl)) : null
  const expectedText = block?.text ?? null
  const cloudinary = block ? await requireCloudinary(deps.store.root) : null
  const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
  const png = normalizeImageFormat(await readLibraryFile(deps.store.root, asset.id, asset.format), 'png')
  const newAssetId = await saveInlineImage(deps.store.root, png)
  let evicted = []
  try {
    const newUrl = block ? await uploadInlineImage(png, cloudinary, { articleId: article.id, assetId: newAssetId }, deps.fetchImpl) : null
    evicted = await deps.store.update(next => {
      const current = next.articles.find(item => item.id === root.articleId)
      const target = current?.inlineDiagrams?.find(item => item.id === root.diagramId)
      if (!target) throw conflict('这条插图已经不在了。')
      if ((target.assetId ?? null) !== expectedAssetId || (target.publicUrl ?? null) !== expectedPublicUrl) {
        throw conflict('插图在替换期间已被其他操作更新，请刷新后再试。')
      }
      if (block) {
        const live = current.blocks.find(item => item.id === block.id)
        if (live?.text !== expectedText) throw conflict('段落在替换期间被改动，请刷新后再试。')
        snapshot(current, '图库替换插图')
        live.text = replaceImageSources(live.text, new Map([[target.publicUrl, newUrl]]))
      }
      const now = new Date().toISOString()
      const overflow = recordInlineDiagramVersion(
        target,
        { assetId: newAssetId, format: 'png', generatedAt: now, ...(newUrl ? { publicUrl: newUrl } : {}) },
        current.inlineDiagrams,
      )
      target.publicUrl = block ? newUrl : null
      touch(current)
      return overflow
    })
    if (evicted.length) await removeInlineImages(deps.store.root, evicted).catch(() => {})
    return { appliedAssetId: newAssetId, appliedUrl: newUrl }
  } catch (err) {
    await removeInlineImages(deps.store.root, [{ assetId: newAssetId, format: 'png' }]).catch(() => {})
    throw err
  }
}

async function applyBody(deps, asset, root) {
  const cloudinary = await requireCloudinary(deps.store.root)
  await ensureSnapshot(deps, root)
  const state = await deps.store.read()
  const article = state.articles.find(item => item.id === root.articleId && !item.archivedAt)
  if (!article) throw conflict('图片所属文章不存在或已归档。')
  const { block, src } = bodySource(article, root.blockId, root.index)
  const expectedText = block.text
  const newUrl = await uploadLocalImage(await readLibraryFile(deps.store.root, asset.id, asset.format), cloudinary, deps.fetchImpl, { articleId: article.id })
  await deps.store.update(next => {
    const current = next.articles.find(item => item.id === root.articleId)
    const live = current?.blocks.find(item => item.id === root.blockId)
    if (live?.text !== expectedText) throw conflict('段落在替换期间被改动，请刷新后再试。')
    snapshot(current, '图库替换正文图片')
    live.text = replaceImageSources(live.text, new Map([[src, newUrl]]))
    touch(current)
  })
  return { appliedUrl: newUrl }
}

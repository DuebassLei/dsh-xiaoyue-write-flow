// src/library-routes.js
// /dsh-xiaoyue-write-flow/library/* 接口。host.js 在 route() 开头分流到这里，避免继续膨胀 host.js。
import { blockKind } from './article.js'
import { buildLibraryView, refKey } from './library-aggregate.js'
import { addAssetRecord, assertAssetId, findAsset, LIBRARY_LIMITS, LIBRARY_MIME, libraryStoreFor, readLibraryFile, removeAssetRecord, removeLibraryFile, saveLibraryFile, setAssetAnnotations } from './image-library.js'
import { applyAsset } from './library-apply.js'
import { bindAsset, preflightBindTarget } from './library-bind.js'
import { dismissLibraryJob, getLibraryJobMask, listLibraryJobs as jobsOf, startLibraryEdit, startLibraryGeneration, validateGenerateInput } from './library-jobs.js'
import { readRefImageOrRaw } from './library-refs.js'

export function isLibraryPath(path) {
  return path === 'library' || path.startsWith('library/')
}

export async function libraryView(deps) {
  const [state, library, prep] = await Promise.all([
    deps.store.read(),
    libraryStoreFor(deps.store).read(),
    deps.prepStore ? deps.prepStore.read() : Promise.resolve({ bags: [] }),
  ])
  const view = buildLibraryView({
    articles: state.articles,
    assets: library.assets,
    jobs: listLibraryJobs(deps.store),
    problems: deps.store.failedArticleIds?.size ?? 0,
  })
  view.bags = (prep.bags ?? [])
    .filter(bag => !bag.archivedAt && !bag.articleId)
    .map(bag => ({ id: bag.id, title: bag.title, type: bag.type }))
  return view
}

export function listLibraryJobs(store) {
  return jobsOf(store)
}

function parseParentParam(raw) {
  if (!raw) return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw Object.assign(new Error('父图引用无效。'), { status: 400 })
  }
  refKey(parsed)
  return parsed
}

function parseAnnotationsParam(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('not array')
    return parsed
  } catch {
    throw Object.assign(new Error('标注数据无效。'), { status: 400 })
  }
}

async function handleLibrary(deps, req, res, path, url, helpers) {
  const { store } = deps
  if (req.method === 'GET') {
    if (path === 'library') return helpers.json(res, 200, await libraryView(deps))
    if (path === 'library/blocks') {
      const state = await store.read()
      const article = state.articles.find(item => item.id === url.searchParams.get('id') && !item.archivedAt)
      if (!article) return helpers.json(res, 404, { error: '文章不存在' })
      const taken = new Set((article.inlineDiagrams ?? []).filter(item => item.status !== 'ignored').map(item => item.anchorId))
      return helpers.json(res, 200, {
        blocks: article.blocks.map(block => ({
          id: block.id,
          kind: blockKind(block.text),
          excerpt: block.text.replace(/\s+/g, ' ').slice(0, 60),
          taken: taken.has(block.id),
        })),
      })
    }
    if (path === 'library/job-mask') {
      return helpers.json(res, 200, { mask: getLibraryJobMask(store, url.searchParams.get('id')) })
    }
    if (path === 'library/file') {
      const id = String(url.searchParams.get('id') ?? '').toLowerCase()
      assertAssetId(id)
      const asset = findAsset(await libraryStoreFor(store).read(), id)
      const buffer = await readLibraryFile(store.root, asset.id, asset.format)
      res.setHeader('content-type', LIBRARY_MIME[asset.format])
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      if (url.searchParams.has('download')) {
        res.setHeader('content-disposition', `attachment; filename="library-${asset.id.slice(0, 8)}.${asset.format === 'jpeg' ? 'jpg' : 'png'}"`)
      }
      return res.end(buffer)
    }
    return helpers.json(res, 404, { error: '没有这个接口' })
  }
  if (req.method !== 'POST') return helpers.json(res, 405, { error: '不支持的请求方法' })
  if (path === 'library/upload') {
    const buffer = await helpers.readBuffer(req, LIBRARY_LIMITS.maxBytes)
    const origin = url.searchParams.get('origin') ?? 'upload'
    if (!['upload', 'refine', 'snapshot'].includes(origin)) return helpers.json(res, 400, { error: '素材来源无效。' })
    const parentRef = parseParentParam(url.searchParams.get('parent'))
    const annotations = parseAnnotationsParam(url.searchParams.get('annotations'))
    const title = url.searchParams.get('title') ?? ''
    const libraryStore = libraryStoreFor(store)
    if (origin === 'snapshot') {
      if (!parentRef || parentRef.kind === 'asset') return helpers.json(res, 400, { error: '快照缺少有效的原图引用。' })
      const chainKey = refKey(parentRef)
      const existing = (await libraryStore.read()).assets.find(item => item.origin === 'snapshot' && item.chainKey === chainKey)
      if (existing) return helpers.json(res, 200, { ...(await libraryView(deps)), uploadedAssetId: existing.id })
    }
    const file = await saveLibraryFile(store.root, buffer)
    const record = await libraryStore.update(state => addAssetRecord(state, { file, origin, title, parentRef, annotations }))
    return helpers.json(res, 200, { ...(await libraryView(deps)), uploadedAssetId: record.id })
  }
  const body = await helpers.readJson(req, path === 'library/edit' ? 10_000_000 : undefined)
  switch (path) {
    case 'library/import': {
      refKey(body.ref)
      const libraryStore = libraryStoreFor(store)
      if (body.ref.kind === 'asset') {
        findAsset(await libraryStore.read(), body.ref.assetId)
        return helpers.json(res, 200, { assetId: body.ref.assetId, library: await libraryView(deps) })
      }
      const chainKey = refKey(body.ref)
      const existing = (await libraryStore.read()).assets.find(item => item.origin === 'snapshot' && item.chainKey === chainKey)
      if (existing) return helpers.json(res, 200, { assetId: existing.id, library: await libraryView(deps) })
      const [state, library] = await Promise.all([store.read(), libraryStore.read()])
      const fetched = await readRefImageOrRaw({ root: store.root, articles: state.articles, library, fetchImpl: deps.fetchImpl }, body.ref)
      if (!fetched.format && fetched.mimeType) {
        return helpers.json(res, 200, {
          needsTranscode: true,
          mimeType: fetched.mimeType,
          dataUrl: `data:${fetched.mimeType};base64,${fetched.buffer.toString('base64')}`,
        })
      }
      const file = await saveLibraryFile(store.root, fetched.buffer)
      const record = await libraryStore.update(next => addAssetRecord(next, { file, origin: 'snapshot', parentRef: body.ref }))
      return helpers.json(res, 200, { assetId: record.id, library: await libraryView(deps) })
    }
    case 'library/generate': {
      const input = await validateGenerateInput(deps, body)
      if (input.bindTo) await preflightBindTarget(deps, input.bindTo, helpers.guards)
      const bindAfter = input.bindTo
        ? record => bindAsset(deps, { ...input.bindTo, assetId: record.id }, helpers.guards)
        : null
      await startLibraryGeneration(deps, input, { bindAfter })
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/edit': {
      const job = await startLibraryEdit(deps, body)
      return helpers.json(res, 200, { ...(await libraryView(deps)), jobId: job.id })
    }
    case 'library/dismiss-job': {
      dismissLibraryJob(store, body.jobId)
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/bind': {
      await bindAsset(deps, body, helpers.guards)
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/annotate': {
      await libraryStoreFor(store).update(state => setAssetAnnotations(state, body.assetId, {
        annotations: body.annotations,
        baseAssetId: body.baseAssetId ?? null,
      }))
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/apply': {
      await applyAsset(deps, body, helpers.guards)
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/delete': {
      const removed = await libraryStoreFor(store).update(state => removeAssetRecord(state, body.assetId))
      await removeLibraryFile(store.root, removed.id, removed.format)
      return helpers.json(res, 200, await libraryView(deps))
    }
    default:
      return helpers.json(res, 404, { error: '没有这个接口' })
  }
}

export async function routeLibrary(deps, req, res, path, url, helpers) {
  try {
    return await handleLibrary(deps, req, res, path, url, helpers)
  } catch (err) {
    if (res.headersSent) return res.end()
    return helpers.json(res, err.status || 500, { error: err.message, ...(err.code ? { code: err.code } : {}) })
  }
}

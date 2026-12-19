// src/prep-routes.js
// /dsh-xiaoyue-write-flow/prep/* 接口。host.js 在 route() 里分流到这里。
import { MAX_BRIEF_FILE_BYTES, readBriefFile } from './brief-file.js'
import { PREP_LIMITS, addBag, addNote, batchNotes, clusterFreeNotes, deleteBag, deleteNotes, deriveLinkedArticleStatus, extractBriefFromRaw, formatBriefMarkdown, promoteBag, readPrepAsset, reconcilePrep, resetDeletedBagLink, savePrepAsset, transferPromotedArticleImages, updateBag, updateNote } from './prep.js'
import { buildRadar } from './topic-radar.js'
import { imageHost, uploadLocalImage } from './image-host.js'
import { newId, snapshot, splitMarkdown, touch } from './article.js'
import { readSettings } from './settings.js'
import { cleanupUnreferencedPrepAssets } from './asset-cleanup.js'
import { normalizeAutoGenerate, startAutoGenerate } from './auto-jobs.js'
import { mustActive, mustFind, notBusy } from './guards.js'
import { json, readBuffer } from './http-utils.js'
import { prepView } from './prep-view.js'

export function isPrepPath(path) {
  return path.startsWith('prep/')
}

export async function routePrep(deps, req, res, path, url, helpers) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const { snap, prepStore, readBody } = helpers
  const get = req.method === 'GET'
  const patch = req.method === 'PATCH'

  if (path === 'prep/brief-file') {
    if (Number(req.headers['content-length']) > MAX_BRIEF_FILE_BYTES) {
      return json(res, 413, { error: '文件不能超过 10 MB。' })
    }
    const buffer = await readBuffer(req, MAX_BRIEF_FILE_BYTES)
    return json(res, 200, await readBriefFile(buffer, url.searchParams.get('name') ?? ''))
  }
  if (path === 'prep/assets') {
    let image
    try {
      image = await readBuffer(req, PREP_LIMITS.maxAssetBytes)
    } catch (err) {
      if (err.status === 413) return json(res, 400, { error: '本地图片不能超过 10 MB。' })
      throw err
    }
    const name = url.searchParams.get('name') ?? ''
    const asset = await savePrepAsset(store.root, image, name)
    return json(res, 200, {
      ...asset,
      url: `dsh-xiaoyue-write-flow/prep/assets?${new URLSearchParams({ id: asset.assetId, ext: asset.ext })}`,
    })
  }

  const body = await readBody()
  switch (path) {
    case 'prep/radar': {
      const items = Array.isArray(body.items) ? body.items.filter(item => item && typeof item.title === 'string').slice(0, 30) : []
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      const reportArticles = (insights?.tendency?.articles ?? []).map(row => ({ title: row.title, publishedAt: row.publishedAt, reads: row.reads ?? null }))
      return json(res, 200, { radar: buildRadar({ items, articles: state.articles, reportArticles }) })
    }
    case 'prep/notes': {
      let image = body.image ?? null
      if (!image && body.imageAssetId) {
        const assetId = String(body.imageAssetId).trim().toLowerCase()
        const candidates = body.ext ? [String(body.ext).trim().toLowerCase()] : ['png', 'jpg', 'gif', 'webp']
        let resolved = null
        for (const ext of candidates) {
          try {
            const { buffer, mimeType } = await readPrepAsset(store.root, assetId, ext)
            resolved = { assetId, ext, mimeType, bytes: buffer.length, ...(body.name ? { name: body.name } : {}) }
            break
          } catch (err) {
            if (err.status !== 404) throw err
          }
        }
        if (!resolved) throw Object.assign(new Error('备稿图片不存在。'), { status: 404 })
        image = resolved
      }
      const note = await prepStore.update(state => addNote(state, {
        text: body.text,
        bagId: body.bagId,
        image,
        pinned: body.pinned,
        included: body.included,
      }))
      return json(res, 200, { note, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/update': {
      const noteId = body.id ?? body.noteId
      const patch = {}
      for (const key of ['text', 'bagId', 'pinned', 'included']) {
        if (Object.hasOwn(body, key)) patch[key] = body[key]
      }
      const note = await prepStore.update(state => updateNote(state, noteId, patch))
      return json(res, 200, { note, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/delete': {
      const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : [])
      const { deleted, deletedIds } = await prepStore.update(state => deleteNotes(state, ids))
      const candidateImages = deleted.map(n => n.image).filter(Boolean)
      await cleanupUnreferencedPrepAssets(store, prepStore, candidateImages)
      return json(res, 200, { deletedIds, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/batch': {
      const result = await prepStore.update(state => batchNotes(state, {
        action: body.action,
        noteIds: body.noteIds,
        bagId: body.bagId,
        title: body.title,
        type: body.type,
        targetDate: body.targetDate,
        brief: body.brief,
        onlyFree: body.onlyFree,
        onlyLoose: body.onlyLoose,
      }))
      return json(res, 200, { ...result, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/insert-to-article': {
      const articleId = body.articleId ?? body.id
      const noteId = body.noteId
      if (!noteId) throw Object.assign(new Error('请指定要插入的纸条。'), { status: 400 })
      const [articleState, prepState] = await Promise.all([store.read(), prepStore.read()])
      const article = mustFind(articleState, articleId)
      mustActive(article, '归档稿件不能插入素材，请先恢复。')
      notBusy(pipeline, article.id)
      const note = (prepState.notes ?? []).find(n => n.id === noteId)
      if (!note) throw Object.assign(new Error('纸条不存在。'), { status: 404 })

      let insertedText = ''
      let fallback = false
      let uploadedUrl = null

      if (note.kind === 'image' && note.image) {
        const caption = String(note.text || note.image.name || '截图').replace(/[\r\n]+/g, ' ').trim()
        const safeAlt = caption.replace(/([\\[\]])/g, '\\$1')
        const settings = await readSettings(store.root)
        const host = imageHost(settings)
        if (host) {
          if (note.image.cloudinaryUrl) {
            uploadedUrl = note.image.cloudinaryUrl
          } else {
            const { buffer } = await readPrepAsset(store.root, note.image.assetId, note.image.ext)
            uploadedUrl = await uploadLocalImage(buffer, host, deps.fetchImpl, { articleId: article.id })
            await prepStore.update(state => {
              const target = state.notes.find(n => n.id === note.id)
              if (target?.image) {
                target.image.cloudinaryUrl = uploadedUrl
                target.updatedAt = new Date().toISOString()
              }
            })
          }
          insertedText = `![${safeAlt}](${uploadedUrl})`
        } else {
          fallback = true
          insertedText = `[截图：${caption}]`
        }
      } else {
        insertedText = String(note.text ?? '').replace(/\r\n?/g, '\n').trim()
        if (!insertedText) throw Object.assign(new Error('纸条内容为空，无法插入。'), { status: 400 })
      }

      const insertedBlockIds = await store.update(state => {
        const target = mustFind(state, article.id)
        mustActive(target, '归档稿件不能插入素材，请先恢复。')
        notBusy(pipeline, target.id)
        snapshot(target, '插入备稿素材')
        const pieces = splitMarkdown(insertedText, { bodyOnly: true }).blocks
        const newBlocks = (pieces.length ? pieces : [insertedText]).map(text => ({ id: newId(), text, check: null }))
        target.blocks.push(...newBlocks)
        touch(target)
        return newBlocks.map(b => b.id)
      })

      const stateSnap = await snap()
      return json(res, 200, {
        ...stateSnap,
        fallback,
        insertedText,
        insertedBlockIds,
        ...(uploadedUrl ? { url: uploadedUrl } : {}),
        ...(fallback ? { warnings: ['未配置图床，已插入截图占位'] } : {}),
      })
    }
    case 'prep/bags': {
      const bag = await prepStore.update(state => addBag(state, {
        title: body.title,
        type: body.type,
        targetDate: body.targetDate,
        brief: body.brief,
      }))
      return json(res, 200, { bag, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/update': {
      const bagId = body.id ?? body.bagId
      const patch = {}
      for (const key of ['title', 'type', 'targetDate', 'brief', 'archived']) {
        if (Object.hasOwn(body, key)) patch[key] = body[key]
      }
      const bag = await prepStore.update(state => updateBag(state, bagId, patch))
      return json(res, 200, { bag, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/delete': {
      const bagId = body.id ?? body.bagId
      const result = await prepStore.update(state => deleteBag(state, bagId, { keepNotes: body.keepNotes !== false }))
      if (result.deletedNotes?.length) {
        const candidateImages = result.deletedNotes.map(n => n.image).filter(Boolean)
        await cleanupUnreferencedPrepAssets(store, prepStore, candidateImages)
      }
      return json(res, 200, {
        deletedBagId: result.bag.id,
        releasedNoteIds: result.releasedNoteIds,
        deletedNoteIds: result.deletedNotes.map(n => n.id),
        ...(await prepView(prepStore, store)),
      })
    }
    case 'prep/bags/reset-link': {
      const bagId = body.id ?? body.bagId
      const [prepState, articleState] = await Promise.all([prepStore.read(), store.read()])
      if (store.problems.length) {
        throw Object.assign(new Error('部分稿件读取异常，暂不允许重置关联。'), { status: 409 })
      }
      const bag = (prepState.bags ?? []).find(b => b.id === bagId)
      if (!bag) throw Object.assign(new Error('选题袋不存在。'), { status: 404 })
      const { status } = deriveLinkedArticleStatus(bag, articleState.articles)
      if (status === 'active' || status === 'archived') {
        throw Object.assign(new Error('关联稿件仍然存在，无法重置关联。'), { status: 409 })
      }
      const updated = await prepStore.update(state => resetDeletedBagLink(state, bagId))
      return json(res, 200, { bag: updated, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/promote': {
      if (!store.problems.length && !prepStore.problems.length) {
        await reconcilePrep(prepStore, store)
      }
      const bagId = body.bagId ?? (body.noteIds ? undefined : body.id)
      const autoIntent = await normalizeAutoGenerate(store.root, body.auto)
      const promoted = await promoteBag({
        prepStore,
        store,
        bagId,
        noteIds: body.noteIds,
        title: body.title,
        mode: body.mode,
        markdown: body.markdown,
        operationId: body.operationId,
        scheduleTime: body.scheduleTime,
        preserveCurrentId: Boolean(selection),
        autoGenerate: autoIntent,
      })
      selection?.set(promoted.articleId)

      let imageTransfer = null
      let warnings = []
      const article = (await store.read()).articles.find(a => a.id === promoted.articleId)

      if (promoted.mode === 'import') {
        const settings = await readSettings(store.root)
        imageTransfer = await transferPromotedArticleImages({
          store,
          prepStore,
          articleId: promoted.articleId,
          feishuUrls: promoted.feishuUrls,
          prepAssetRefs: promoted.prepAssetRefs,
          settings,
          fetchImpl: deps.fetchImpl,
        })
        warnings = imageTransfer.warnings ?? []
        if (article && !article.titles.length && body.titles !== false && !pipeline.job(promoted.articleId)) {
          pipeline.titles?.(promoted.articleId)
        }
      } else if (promoted.mode === 'ai') {
        if (body.skipPipeline !== true && article && article.blocks.length === 0 && !pipeline.job(promoted.articleId)) {
          pipeline.draft?.(promoted.articleId, { draftPlaceholders: body.draftPlaceholders === true, screenshotPlaceholders: body.screenshotPlaceholders === true })
        }
      }
      if (promoted.created && article?.autoGenerate) startAutoGenerate(deps, promoted.articleId)

      const [stateSnap, prepSnap] = await Promise.all([
        snap(),
        prepView(prepStore, store),
      ])
      return json(res, 200, {
        ...stateSnap,
        prep: prepSnap,
        articleId: promoted.articleId,
        bagId: promoted.bagId,
        created: promoted.created,
        mode: promoted.mode,
        scheduledFor: promoted.scheduledFor,
        imageTransfer,
        warnings,
      })
    }
    case 'prep/bags/brief-markdown': {
      const bagId = body.id ?? body.bagId
      const prepState = await prepStore.read()
      const bag = (prepState.bags ?? []).find(b => b.id === bagId)
      if (!bag) throw Object.assign(new Error('选题袋不存在。'), { status: 404 })
      const bagNotes = (prepState.notes ?? []).filter(n => n.bagId === bag.id)
      return json(res, 200, {
        bagId: bag.id,
        markdown: formatBriefMarkdown(bag, bagNotes, { root: store.root }),
      })
    }
    case 'prep/ai/extract-brief': {
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const brief = await extractBriefFromRaw(ctx, body.rawText, { signal: controller.signal })
        return json(res, 200, brief)
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'prep/ai/cluster-notes': {
      const prepState = await prepStore.read()
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const clusters = await clusterFreeNotes(ctx, prepState.notes, { signal: controller.signal })
        return json(res, 200, { clusters })
      } finally {
        res.off?.('close', onClose)
      }
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

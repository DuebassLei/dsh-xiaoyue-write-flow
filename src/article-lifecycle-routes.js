// /dsh-xiaoyue-write-flow/articles/*、schedule/*、assets/*、images/retry 接口。
import { activeCoverJob, activeDiagramJob, activeImageJob, activeXhsJob } from './active-jobs.js'
import { modelInfo } from './ai.js'
import { cleanImportedMarkdown, clearSchedule, correctPublishedAt, createArticle, markPublished, setSchedule, touch, unpublish } from './article.js'
import { articlePrepAssetRefs, coverAssetEntries, flushPendingAssetCleanup, mergePendingAssets, pendingAssetKey } from './asset-cleanup.js'
import { normalizeAutoGenerate, startAutoGenerate } from './auto-jobs.js'
import { DEFAULT_BANNER } from './banner.js'
import { duplicateArticle } from './duplicate-article.js'
import { assertCanReimport, importConflict, mustActive, mustArchived, mustFind, mustPastPublication, notBusy, scheduleTime } from './guards.js'
import { json } from './http-utils.js'
import { startImageImport } from './image-jobs.js'
import { inlineDiagramAssetEntries } from './inline-assets.js'
import { buildInsights } from './insights.js'
import { hasDeriveJob } from './job-stores.js'
import { normalizeEndMark, normalizeImageFrame } from './layout.js'
import { feishuImageUrls } from './markdown-images.js'
import { applyMarkdownReimport, planMarkdownReimport } from './markdown-reimport.js'
import { forgetDeletedBagLink, resolveSponsoredBrief } from './prep.js'
import { normalizeReviewTopic } from './review-growth/references.js'
import { isDraftJobRunning, isNewspicJobRunning } from './wechat-jobs.js'
import { ensureArticleNewspicDetached } from './newspic-migrate.js'

export async function routeArticleLifecycle(deps, req, res, path, url, helpers, body) {
  const { ownerId = null, pipeline, selection = null, store } = deps
  const { ok, prepStore, snap } = helpers
  switch (path) {
    case 'articles/reimport/preview': {
      const article = mustFind(await store.read(), body.id)
      assertCanReimport(deps, article)
      const plan = planMarkdownReimport(article, body.markdown, { updateTitle: body.updateTitle === true })
      return json(res, 200, {
        token: plan.token, currentTitle: article.title, incomingTitle: plan.incomingTitle, finalTitle: plan.finalTitle,
        changed: plan.changed, bodyChanged: plan.bodyChanged, kept: plan.kept, removed: plan.removed, added: plan.added,
        removedMedia: plan.removedMedia, transfers: plan.bodyChanged ? feishuImageUrls(plan.entries).length : 0,
        bannerReview: Boolean(article.banners?.[article.bannerStyle ?? DEFAULT_BANNER]),
      })
    }
    case 'articles/reimport': {
      const result = await store.update(state => {
        const article = mustFind(state, body.id)
        assertCanReimport(deps, article)
        const plan = planMarkdownReimport(article, body.markdown, { updateTitle: body.updateTitle === true })
        if (plan.token !== body.token) throw importConflict('稿件或导入选项已变化，请重新预检。')
        if (plan.removedMedia.length && body.acknowledgeRemovedMedia !== true) {
          throw importConflict('请先确认将移出的图片和动画卡。')
        }
        if (!plan.changed) throw importConflict('与当前稿件一致，无需覆盖。')
        const applied = applyMarkdownReimport(article, plan)
        if (applied.urls.length) {
          article.imageImport = { error: '图片转存中断，可以重试。', remaining: applied.urls.length }
        }
        article.notice = { text: '已覆盖正文，可在改稿对比查看，或用顶部撤销恢复。', at: new Date().toISOString() }
        return applied
      })
      startImageImport(deps, result.article, result.urls)
      return ok()
    }
    case 'articles/duplicate': {
      let cleanup = null
      let rollback = null
      const prepState = await prepStore.read()
      try {
        await store.update(async state => {
          const source = mustFind(state, body.id, selection)
          notBusy(pipeline, source.id)
          if (activeCoverJob(store, source.id, ownerId) || activeImageJob(store, source.id, ownerId) || activeDiagramJob(store, source.id, ownerId)) {
            throw Object.assign(new Error('请等封面生成、图片转存或插图任务完成后再创建副本。'), { status: 409 })
          }
          const latestBrief = resolveSponsoredBrief(source, prepState)
          const duplicated = await duplicateArticle(store.root, source, { sponsoredSnapshot: latestBrief, existingTitles: state.articles.map(article => article.title) })
          const prevCurrentId = state.currentId
          cleanup = duplicated.cleanup
          rollback = () => {
            const index = state.articles.indexOf(duplicated.article)
            if (index !== -1) state.articles.splice(index, 1)
            if (!selection) state.currentId = prevCurrentId
          }
          state.articles.push(duplicated.article)
          if (selection) {
            selection.set(duplicated.article.id)
            if (!state.currentId) state.currentId = duplicated.article.id
          } else {
            state.currentId = duplicated.article.id
          }
        })
      } catch (err) {
        rollback?.()
        await cleanup?.()
        throw err
      }
      return ok()
    }
    case 'articles/review-topic': {
      const nextTopic = normalizeReviewTopic(body.reviewTopic)
      let targetId = ''
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        mustActive(article, '归档稿件不能修改题材标签，请先恢复。')
        article.reviewTopic = nextTopic
        targetId = article.id
        touch(article)
      })
      if (targetId && nextTopic) {
        await deps.insightsStore.update(async ins => {
          const articles = (await store.read()).articles
          const view = buildInsights(ins, articles)
          for (const d of view.details) {
            if (d.draftId === targetId && !String(d.topic ?? '').trim()) {
              const raw = (ins.details ?? []).find(item => item.key === d.key)
              if (raw && !String(raw.topic ?? '').trim()) raw.topic = nextTopic
            }
          }
        })
      }
      return ok()
    }
    case 'articles/new': {
      const hasBody = typeof body.markdown === 'string' && body.markdown.trim()
      if (!hasBody && !String(body.topic ?? '').trim() && !String(body.material ?? '').trim()) throw Object.assign(new Error('写一句选题，或者贴入已有的文章。'), { status: 400 })
      // 从选题写需要模型生成正文；没有可用模型时直接拒绝，避免先建稿件再失败留下空壳。
      if (!hasBody && !modelInfo(deps.ctx)) throw Object.assign(new Error('还没有可用的模型，请先在 DeepSeek Harness 里配置好模型。'), { status: 400 })
      const markdown = hasBody ? cleanImportedMarkdown(body.markdown) : body.markdown
      const reviewTopic = normalizeReviewTopic(body.reviewTopic)
      const attemptNote = String(body.attemptNote ?? '').trim().slice(0, 400)
      const attemptId = typeof body.attemptId === 'string' && body.attemptId.trim() ? body.attemptId.trim() : ''
      const article = createArticle({ topic: body.topic, reviewTopic, material: body.material, markdown })
      const autoIntent = await normalizeAutoGenerate(store.root, body.auto)
      if (autoIntent) article.autoGenerate = autoIntent
      const urls = hasBody ? feishuImageUrls(article.blocks) : []
      if (urls.length) article.imageImport = { error: '图片转存中断，可以重试。', remaining: urls.length }
      let claimedAttemptRollback = null
      if (attemptId) {
        if (!deps.insightsStore) {
          throw Object.assign(new Error('找不到要带入的写作尝试，请刷新后重试。'), { status: 404 })
        }
        await deps.insightsStore.update(ins => {
          const exp = (ins.experiments ?? []).find(e => e.id === attemptId)
          if (!exp) {
            throw Object.assign(new Error('找不到要带入的写作尝试，可能已被删除，请刷新后重试。'), { status: 404 })
          }
          if (exp.draftId) {
            throw Object.assign(new Error('这条写作尝试已关联其他稿件，请刷新后重新选择。'), { status: 409 })
          }
          if (exp.result) {
            throw Object.assign(new Error('这条写作尝试已有结论，不能再关联到新稿。'), { status: 409 })
          }
          if (exp.adoption === 'skipped') {
            throw Object.assign(new Error('这条写作尝试已标记为本次没试，不能直接带入新稿。'), { status: 409 })
          }
          claimedAttemptRollback = {
            id: exp.id,
            draftId: exp.draftId ?? null,
            action: exp.action,
            revision: exp.revision ?? 0,
            hadPrimary: Boolean(ins.primaryAttemptByDraft && Object.hasOwn(ins.primaryAttemptByDraft, article.id)),
            prevPrimary: ins.primaryAttemptByDraft?.[article.id],
          }
          exp.draftId = article.id
          if (attemptNote && attemptNote.length <= 300) exp.action = attemptNote
          exp.revision = (exp.revision ?? 0) + 1
          const primaries = ins.primaryAttemptByDraft ??= {}
          primaries[article.id] = exp.id
        })
      }
      try {
        await store.update(state => {
          if (state.lastLayoutPreferences) article.layoutPreferences = { ...state.lastLayoutPreferences }
          if (state.lastEndMark) article.endMark = normalizeEndMark(state.lastEndMark, 'horizon')
          if (state.lastImageFrame) article.imageFrame = normalizeImageFrame(state.lastImageFrame, 'window')
          state.articles.push(article)
          if (selection) {
            selection.set(article.id)
            if (!state.currentId) state.currentId = article.id
          } else {
            state.currentId = article.id
          }
        })
      } catch (err) {
        if (claimedAttemptRollback && deps.insightsStore) {
          await deps.insightsStore.update(ins => {
            const exp = (ins.experiments ?? []).find(e => e.id === claimedAttemptRollback.id)
            if (exp && exp.draftId === article.id) {
              exp.draftId = claimedAttemptRollback.draftId
              exp.action = claimedAttemptRollback.action
              exp.revision = claimedAttemptRollback.revision
            }
            if (ins.primaryAttemptByDraft && ins.primaryAttemptByDraft[article.id] === claimedAttemptRollback.id) {
              if (claimedAttemptRollback.hadPrimary) ins.primaryAttemptByDraft[article.id] = claimedAttemptRollback.prevPrimary
              else delete ins.primaryAttemptByDraft[article.id]
            }
          }).catch(() => {})
        }
        throw err
      }
      startImageImport(deps, article, urls)
      if (!hasBody) pipeline.draft(article.id, { attemptNote, draftPlaceholders: body.draftPlaceholders === true, screenshotPlaceholders: body.screenshotPlaceholders === true })
      else if (!article.titles.length && body.titles !== false) pipeline.titles(article.id, { attemptNote })
      if (autoIntent) startAutoGenerate(deps, article.id)
      return ok()
    }
    case 'articles/redraft': {
      const article = mustFind(await store.read(), body.id)
      mustActive(article, '归档稿件不能重新开写，请先恢复。')
      if (article.publishedAt) throw importConflict('已发布稿件不能重新开写。')
      notBusy(pipeline, article.id)
      if (article.blocks.length) throw importConflict('这篇已经有正文了，不用重新开写。')
      const topic = body.topic !== undefined ? String(body.topic ?? '') : String(article.topic ?? '')
      const material = body.material !== undefined ? String(body.material ?? '') : String(article.material ?? '')
      if (!topic.trim() && !material.trim()) throw Object.assign(new Error('写一句选题，或者贴入已有的素材。'), { status: 400 })
      if (!modelInfo(deps.ctx)) throw Object.assign(new Error('还没有可用的模型，请先在 DeepSeek Harness 里配置好模型。'), { status: 400 })
      const reviewTopic = body.reviewTopic !== undefined ? normalizeReviewTopic(body.reviewTopic) : article.reviewTopic
      const autoIntent = await normalizeAutoGenerate(store.root, body.auto)
      await store.update(state => {
        const target = mustFind(state, article.id)
        if (body.topic !== undefined) target.topic = topic
        if (body.material !== undefined) target.material = material
        if (body.reviewTopic !== undefined) target.reviewTopic = reviewTopic
        target.autoGenerate = autoIntent
        touch(target)
      })
      pipeline.draft(article.id, { draftPlaceholders: body.draftPlaceholders === true, screenshotPlaceholders: body.screenshotPlaceholders === true })
      if (autoIntent) startAutoGenerate(deps, article.id)
      return ok()
    }
    case 'images/retry': {
      const article = mustFind(await store.read(), body.id)
      const urls = feishuImageUrls(article.blocks)
      if (urls.length) startImageImport(deps, article, urls)
      else await store.update(() => { article.imageImport = null })
      return ok()
    }
    case 'articles/view': {
      if (body.view !== 'paper' && body.view !== 'layout') {
        return json(res, 400, { error: '请选择有效的稿件页面。' })
      }
      await store.update(state => { mustFind(state, body.id).lastView = body.view })
      return ok()
    }
    case 'schedule/set': {
      const at = scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能排期，请先恢复。')
        if (article.publishedAt) throw Object.assign(new Error('这篇已标记发布，不能改期。'), { status: 409 })
        setSchedule(article, at)
      })
      return ok()
    }
    case 'schedule/clear': {
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能取消排期，请先恢复。')
        if (article.publishedAt) throw Object.assign(new Error('这篇已标记发布，不能取消排期。'), { status: 409 })
        clearSchedule(article)
      })
      return ok()
    }
    case 'articles/publish': {
      const at = body.at == null ? new Date().toISOString() : scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能标记发布，请先恢复。')
        mustPastPublication(at)
        markPublished(article, at, new Date().toISOString())
      })
      return ok()
    }
    case 'articles/correct-publish': {
      const at = scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能更正发表时间，请先恢复。')
        if (!article.publishedAt) throw Object.assign(new Error('这篇还没有发布记录。'), { status: 409 })
        mustPastPublication(at)
        correctPublishedAt(article, at)
      })
      return ok()
    }
    case 'articles/unpublish': {
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能撤销发布标记，请先恢复。')
        unpublish(article)
      })
      return ok()
    }
    case 'articles/archive':
    case 'articles/restore': {
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        if (path === 'articles/restore') {
          delete article.archivedAt
          return
        }
        notBusy(pipeline, article.id)
        if (
          activeCoverJob(store, article.id, ownerId)
          || activeImageJob(store, article.id, ownerId)
          || activeDiagramJob(store, article.id, ownerId)
          || activeXhsJob(store, article.id, ownerId)
          || isDraftJobRunning(store, article.id, ownerId)
          || isNewspicJobRunning(store, article.id, ownerId)
          || hasDeriveJob(store, article.id)
        ) {
          throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再归档。'), { status: 409 })
        }
        article.archivedAt ??= new Date().toISOString()
        selection?.clearIf(article.id)
        if (state.currentId === article.id) state.currentId = null
      })
      return ok()
    }
    case 'articles/select':
      if (selection) {
        const state = await store.read()
        const article = mustFind(state, body.id, selection)
        if (article.archivedAt) throw Object.assign(new Error('请先恢复这篇稿件。'), { status: 409 })
        selection.set(article.id)
      } else {
        await store.update(state => {
          const article = mustFind(state, body.id)
          if (article.archivedAt) throw Object.assign(new Error('请先恢复这篇稿件。'), { status: 409 })
          state.currentId = article.id
        })
      }
      return ok()
    case 'articles/delete': {
      let deletedArticleId = null
      await ensureArticleNewspicDetached({ root: store.root, newspicStore: deps.newspicStore, article: mustFind(await store.read(), body.id, selection) }).catch(() => {})
      const queued = await store.update(state => {
        const article = mustFind(state, body.id, selection)
        mustArchived(article, '未归档稿件不能直接删除，请先归档后再删除。')
        notBusy(pipeline, article.id)
        if (
          activeCoverJob(store, article.id, ownerId)
          || activeImageJob(store, article.id, ownerId)
          || activeDiagramJob(store, article.id, ownerId)
          || activeXhsJob(store, article.id, ownerId)
          || isDraftJobRunning(store, article.id, ownerId)
          || isNewspicJobRunning(store, article.id, ownerId)
          || hasDeriveJob(store, article.id)
        ) {
          throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再删除这篇文章。'), { status: 409 })
        }
        deletedArticleId = article.id
        const remaining = state.articles.filter(a => a.id !== article.id)
        state.articles = remaining
        selection?.clearIf(article.id)
        if (state.currentId === article.id) state.currentId = remaining.findLast(a => !a.archivedAt)?.id ?? null
        const remainingDiagramIds = new Set(
          remaining.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams).map(item => item.assetId)),
        )
        const remainingCoverKeys = new Set(
          remaining.flatMap(a => coverAssetEntries(a).map(item => `${item.id}.${item.format}`)),
        )
        const additions = mergePendingAssets([], [
          ...inlineDiagramAssetEntries(article.inlineDiagrams)
            .filter(item => !remainingDiagramIds.has(item.assetId))
            .map(item => ({ kind: 'inline-image', assetId: item.assetId, format: item.format ?? 'png' })),
          ...coverAssetEntries(article)
            .filter(item => !remainingCoverKeys.has(`${item.id}.${item.format}`))
            .map(item => ({ kind: 'cover', id: item.id, format: item.format })),
          ...articlePrepAssetRefs(article)
            .map(item => ({ kind: 'prep-asset', assetId: item.assetId, ext: item.ext })),
        ])
        if (additions.length) {
          state.pendingAssetCleanup = mergePendingAssets(state.pendingAssetCleanup, additions)
        }
        return additions
      })
      if (!prepStore.problems.length) {
        await prepStore.update(prepState => forgetDeletedBagLink(prepState, deletedArticleId))
      }
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const queuedKeys = new Set(queued.map(pendingAssetKey))
      const failedCount = flush.remaining.filter(item => queuedKeys.has(pendingAssetKey(item))).length
      const snapshot = await snap()
      const assetCleanup = { ok: failedCount === 0, failedCount, pendingCount: flush.remaining.length }
      const deleteWarning = failedCount > 0
        ? (flush.blockedByStorageProblems
          ? `稿件已删除，但工作区存在异常备份或损坏记录，已暂停清理 ${failedCount} 个附件文件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，已记录以便稍后重试。`
          : `稿件已删除，但有 ${failedCount} 个附件文件未能清理，已记录以便稍后重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        assetCleanup,
        ...(deleteWarning ? { warnings: [deleteWarning] } : {}),
      })
    }
    case 'articles/delete-batch': {
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).filter(id => typeof id === 'string' && id))]
      if (!ids.length) throw Object.assign(new Error('请选择要删除的归档稿件。'), { status: 400 })
      const queued = await store.update(state => {
        const articles = ids.map(id => mustFind(state, id, selection))
        for (const article of articles) {
          mustArchived(article, '未归档稿件不能直接删除，请先归档后再删除。')
          notBusy(pipeline, article.id)
          if (
            activeCoverJob(store, article.id, ownerId)
            || activeImageJob(store, article.id, ownerId)
            || activeDiagramJob(store, article.id, ownerId)
            || activeXhsJob(store, article.id, ownerId)
            || isDraftJobRunning(store, article.id, ownerId)
            || isNewspicJobRunning(store, article.id, ownerId)
            || hasDeriveJob(store, article.id)
          ) {
            throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再删除这篇文章。'), { status: 409 })
          }
        }
        const removing = new Set(ids)
        const remaining = state.articles.filter(a => !removing.has(a.id))
        state.articles = remaining
        for (const article of articles) selection?.clearIf(article.id)
        if (state.currentId && removing.has(state.currentId)) state.currentId = remaining.findLast(a => !a.archivedAt)?.id ?? null
        const remainingDiagramIds = new Set(
          remaining.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams).map(item => item.assetId)),
        )
        const remainingCoverKeys = new Set(
          remaining.flatMap(a => coverAssetEntries(a).map(item => `${item.id}.${item.format}`)),
        )
        const additions = mergePendingAssets([], [
          ...articles.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams))
            .filter(item => !remainingDiagramIds.has(item.assetId))
            .map(item => ({ kind: 'inline-image', assetId: item.assetId, format: item.format ?? 'png' })),
          ...articles.flatMap(a => coverAssetEntries(a))
            .filter(item => !remainingCoverKeys.has(`${item.id}.${item.format}`))
            .map(item => ({ kind: 'cover', id: item.id, format: item.format })),
          ...articles.flatMap(a => articlePrepAssetRefs(a))
            .map(item => ({ kind: 'prep-asset', assetId: item.assetId, ext: item.ext })),
        ])
        if (additions.length) {
          state.pendingAssetCleanup = mergePendingAssets(state.pendingAssetCleanup, additions)
        }
        return { additions, deletedIds: articles.map(a => a.id) }
      })
      if (!prepStore.problems.length) {
        await prepStore.update(prepState => {
          for (const id of queued.deletedIds) forgetDeletedBagLink(prepState, id)
        })
      }
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const queuedKeys = new Set(queued.additions.map(pendingAssetKey))
      const failedCount = flush.remaining.filter(item => queuedKeys.has(pendingAssetKey(item))).length
      const snapshot = await snap()
      const assetCleanup = { ok: failedCount === 0, failedCount, pendingCount: flush.remaining.length }
      const deleteWarning = failedCount > 0
        ? (flush.blockedByStorageProblems
          ? `稿件已删除，但工作区存在异常备份或损坏记录，已暂停清理 ${failedCount} 个附件文件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，已记录以便稍后重试。`
          : `稿件已删除，但有 ${failedCount} 个附件文件未能清理，已记录以便稍后重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        deletedIds: queued.deletedIds,
        assetCleanup,
        ...(deleteWarning ? { warnings: [deleteWarning] } : {}),
      })
    }
    case 'assets/cleanup': {
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const snapshot = await snap()
      const remainingCount = flush.remaining.length
      const cleanupWarning = remainingCount > 0
        ? (flush.blockedByStorageProblems
          ? `工作区存在异常备份或损坏记录，已暂停清理 ${remainingCount} 个残留附件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，请先处理异常文件后再重试。`
          : `仍有 ${remainingCount} 个残留附件未能清理，请检查目录权限后再重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        assetCleanup: { ok: remainingCount === 0, remainingCount, pendingCount: remainingCount },
        ...(cleanupWarning ? { warnings: [cleanupWarning] } : {}),
      })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

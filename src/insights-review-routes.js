// /dsh-xiaoyue-write-flow/insights/* 复盘、明细与匹配接口。
import { readPublicArticle, reviewArticle, reviewLessons } from './article-review.js'
import { HOOK_IDS } from './article.js'
import { json } from './http-utils.js'
import { applyDraftTopicBackfills, insightsView, syncDetailDraftTopics } from './insights-view.js'
import { buildInsights } from './insights.js'
import { normalizeReviewTopic } from './review-growth/references.js'

export async function routeInsightsReview(deps, req, res, path, url, helpers, body) {
  const { store } = deps
  switch (path) {
    case 'insights/review-lessons':
      return json(res, 200, await reviewLessons(deps, body))
    case 'insights/review-link':
      return json(res, 200, await readPublicArticle(body.link, deps.fetchImpl))
    case 'insights/article-review':
      return json(res, 200, await reviewArticle(deps, body))
    case 'insights/detail-topic': {
      let matchedDraftId = null
      let nextTopic = ''
      await deps.insightsStore.update(async state => {
        const detail = (state.details ?? []).find(item => item.key === body.key)
        if (!detail) throw Object.assign(new Error('没有这份单篇明细'), { status: 404 })
        nextTopic = normalizeReviewTopic(body.topic)
        detail.topic = nextTopic
        if (nextTopic) {
          const articles = (await store.read()).articles
          const view = buildInsights(state, articles)
          matchedDraftId = view.details.find(d => d.key === detail.key)?.draftId ?? null
        }
      })
      if (matchedDraftId && nextTopic) {
        await store.update(state => {
          const draft = state.articles.find(a => a.id === matchedDraftId)
          if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = nextTopic
        })
      }
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/detail-match': {
      let topicBackfills = null
      await deps.insightsStore.update(async state => {
        const detail = (state.details ?? []).find(item => item.key === body.key)
        if (!detail) throw Object.assign(new Error('没有这份单篇明细'), { status: 404 })
        if (body.articleKey === 'auto') delete detail.articleKey
        else if (body.articleKey == null || state.tendency?.articles.some(row => row.key === body.articleKey)) detail.articleKey = body.articleKey
        else throw Object.assign(new Error('没有这篇数据趋势文章'), { status: 404 })
        topicBackfills = await syncDetailDraftTopics(store, state, new Set([detail.key]))
      })
      await applyDraftTopicBackfills(store, topicBackfills)
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/match': {
      const key = String(body.key ?? '')
      let syncedDraftId = null
      let detailTopic = ''
      await deps.insightsStore.update(async state => {
        if (!state.tendency?.articles.some(a => a.key === key)) throw Object.assign(new Error('没有这篇导出文章'), { status: 404 })
        if (body.articleId === 'auto') delete state.matches[key]
        else if (body.articleId == null) state.matches[key] = null
        else {
          const articles = (await store.read()).articles
          const draft = articles.find(a => a.id === body.articleId)
          if (!draft) throw Object.assign(new Error('没有这篇稿件'), { status: 404 })
          state.matches[key] = body.articleId
          syncedDraftId = draft.id
          const view = buildInsights(state, articles)
          for (const d of view.details) {
            if (d.articleKey !== key) continue
            const raw = (state.details ?? []).find(item => item.key === d.key)
            if (raw && !String(raw.topic ?? '').trim() && String(draft.reviewTopic ?? '').trim()) {
              raw.topic = normalizeReviewTopic(draft.reviewTopic)
            } else if (raw && String(raw.topic ?? '').trim() && !String(draft.reviewTopic ?? '').trim()) {
              detailTopic = normalizeReviewTopic(raw.topic)
            }
          }
        }
      })
      if (syncedDraftId && detailTopic) {
        await store.update(state => {
          const draft = state.articles.find(a => a.id === syncedDraftId)
          if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = detailTopic
        })
      }
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/hook': {
      const key = String(body.key ?? '')
      const hook = body.hook == null ? null : String(body.hook)
      if (hook != null && !HOOK_IDS.includes(hook)) return json(res, 400, { error: '没有这种钩子类型' })
      await deps.insightsStore.update(state => {
        if (!state.tendency?.articles.some(a => a.key === key)) throw Object.assign(new Error('没有这篇导出文章'), { status: 404 })
        if (hook == null) delete state.hooks[key]
        else state.hooks[key] = hook
      })
      return json(res, 200, await insightsView(deps, body.range))
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

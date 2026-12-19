// /dsh-xiaoyue-write-flow/insights/* 接口入口。host.js 在 route() 里分流到这里。
import { MAX_IMPORT, json, readBuffer } from './http-utils.js'
import { applyDraftTopicBackfills, insightsView, syncDetailDraftTopics } from './insights-view.js'
import { importData } from './insights.js'
import { routeInsightsReview } from './insights-review-routes.js'
import { routeInsightsGrowth } from './insights-growth-routes.js'
import { routeInsightsRules } from './insights-rules-routes.js'

const REVIEW_PATHS = new Set(['insights/review-lessons', 'insights/review-link', 'insights/article-review', 'insights/detail-topic', 'insights/detail-match', 'insights/match', 'insights/hook'])
const GROWTH_PATHS = new Set(['insights/growth-candidates', 'insights/group-propose', 'insights/growth', 'insights/experiment'])
const RULES_PATHS = new Set(['insights/rule-preview', 'insights/rule-apply', 'insights/principle-skill-preview', 'insights/principle-skill-apply', 'insights/principle-skill-withdraw'])

export function isInsightsPath(path) {
  return path.startsWith('insights/')
}

export async function routeInsights(deps, req, res, path, url, helpers) {
  const { store } = deps
  if (path === 'insights/import') {
    const fileName = String(url.searchParams.get('name') ?? '导出.xls').slice(0, 200)
    const parsed = importData(await readBuffer(req, MAX_IMPORT), fileName)
    let topicBackfills = null
    await deps.insightsStore.update(async state => {
      if (parsed.kind !== 'detail') {
        state[parsed.kind] = parsed
        if (parsed.kind === 'tendency' && (state.details ?? []).length) {
          topicBackfills = await syncDetailDraftTopics(store, state)
        }
        return
      }
      const existing = (state.details ?? []).find(detail => detail.key === parsed.key)
      if (existing?.articleKey !== undefined) parsed.articleKey = existing.articleKey
      if (existing?.topic) parsed.topic = existing.topic
      state.details = [...(state.details ?? []).filter(detail => detail.key !== parsed.key), parsed]
      topicBackfills = await syncDetailDraftTopics(store, state, new Set([parsed.key]))
    })
    await applyDraftTopicBackfills(store, topicBackfills)
    return json(res, 200, await insightsView(deps, url.searchParams.get('range')))
  }

  const { readBody } = helpers
  const body = await readBody()
  if (REVIEW_PATHS.has(path)) return routeInsightsReview(deps, req, res, path, url, helpers, body)
  if (GROWTH_PATHS.has(path)) return routeInsightsGrowth(deps, req, res, path, url, helpers, body)
  if (RULES_PATHS.has(path)) return routeInsightsRules(deps, req, res, path, url, helpers, body)
  return json(res, 404, { error: '没有这个接口' })
}

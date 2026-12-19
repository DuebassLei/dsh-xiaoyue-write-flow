import { join } from 'node:path'
import { buildInsights } from './insights.js'
import { ensureMigratedLessons } from './article-review.js'
import { normalizeReviewTopic } from './review-growth/references.js'
import { readAppliedPrinciplesMap } from './writing-style.js'

export async function syncDetailDraftTopics(store, state, targetDetailKeys = null) {
  const articles = (await store.read()).articles
  const view = buildInsights(state, articles)
  const draftBackfills = new Map()
  for (const d of view.details) {
    if (targetDetailKeys && !targetDetailKeys.has(d.key)) continue
    if (!d.draftId) continue
    const draft = articles.find(a => a.id === d.draftId)
    const raw = (state.details ?? []).find(item => item.key === d.key)
    if (!draft || !raw) continue
    const detailTopic = normalizeReviewTopic(raw.topic)
    const draftTopic = normalizeReviewTopic(draft.reviewTopic)
    if (!detailTopic && draftTopic) raw.topic = draftTopic
    else if (detailTopic && !draftTopic) draftBackfills.set(draft.id, detailTopic)
  }
  return draftBackfills
}

export async function applyDraftTopicBackfills(store, backfills) {
  if (!backfills?.size) return
  await store.update(state => {
    for (const [draftId, topic] of backfills.entries()) {
      const draft = state.articles.find(a => a.id === draftId)
      if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = topic
    }
  })
}

export async function insightsView(deps, range = 'all') {
  await ensureMigratedLessons(deps)
  const [insights, state, appliedPrincipleSkills] = await Promise.all([
    deps.insightsStore.read(),
    deps.store.read(),
    readAppliedPrinciplesMap(join(deps.store.root, 'skills')),
  ])
  return {
    ...buildInsights(insights, state.articles, ['7', '30', 'all'].includes(range) ? range : 'all'),
    appliedPrincipleSkills,
    supportsManagedSkills: deps.supportsManagedSkills !== false,
  }
}

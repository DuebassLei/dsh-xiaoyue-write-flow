// 写作尝试统一进度状态机：今日台与复盘页共用，零 Node 依赖。
import { resolveExperimentPair, SNAPSHOT_METRICS, WEEK7_METRICS } from './comparison.js'

export const PROGRESS_LABELS = {
  judged: '已判断',
  skipped: '本次没试',
  unlinked: '待关联',
  'missing-draft': '关联稿已删除，请重新关联',
  confirm: '待确认',
  waiting: '待发表',
  missing: '待补数据',
  ready: '可以对照',
}

export function progressCode(x, published, comparable, { draftMissing = false } = {}) {
  if (!x) return 'unlinked'
  if (x.result) return 'judged'
  if (x.adoption === 'skipped') return 'skipped'
  if (!x.draftId) return 'unlinked'
  if (draftMissing) return 'missing-draft'
  if (x.adoption !== 'used') return 'confirm'
  if (!published) return 'waiting'
  return comparable ? 'ready' : 'missing'
}

export function evaluateExperimentProgress({
  experiment = null,
  draftId = experiment?.draftId ?? '',
  source = null,
  details = [],
  drafts = null,
  resultLabels = null,
} = {}) {
  const pair = resolveExperimentPair({ experiment, draftId, source, details, drafts })
  const effectiveDraftId = experiment ? (experiment.draftId ?? '') : (draftId || '')
  const draftMissing = Boolean(effectiveDraftId && Array.isArray(drafts) && !pair.savedDraft && !pair.targetDetail)
  const published = Boolean(
    pair.savedDraft?.publishedAt
    || pair.savedDraft?.matchedKey
    || pair.targetDetail?.publishedAt,
  )
  const metric = experiment?.primaryMetric ?? null
  let comparable = false
  if (pair.ambiguousTargets.length === 0) {
    if (!metric) comparable = Boolean(pair.sourceWindow && pair.next)
    else if (WEEK7_METRICS.includes(metric)) comparable = Boolean(pair.sourceWindow && pair.next && pair.comparisons[metric]?.delta != null)
    else if (SNAPSHOT_METRICS.includes(metric)) comparable = Boolean(pair.source && pair.targetDetail && pair.comparisons[metric]?.delta != null)
  }
  const code = progressCode(experiment, published, comparable, { draftMissing })
  const status = code === 'judged'
    ? (resultLabels?.[experiment?.result] ?? PROGRESS_LABELS.judged)
    : pair.ambiguousTargets.length && (code === 'missing' || code === 'ready')
      ? '多篇候选待手选'
      : PROGRESS_LABELS[code]
  return {
    ...pair,
    code,
    published,
    comparable,
    draftMissing,
    status,
  }
}

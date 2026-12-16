// 统一首七天窗口对照、单篇明细快照导出日龄核验、缺日/冲突校验与来源/目标稿配对（零 Node 依赖，前后端共用）。
import { articleWindow, diagnoseArticle } from '../../client/article-score.js'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86400000
export const SNAPSHOT_METRICS = ['completion', 'openRate', 'duration']
export const WEEK7_METRICS = ['reads7', 'shareRate']

function parseIsoDayUtc(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null
  const ms = Date.parse(`${value}T00:00:00Z`)
  if (!Number.isFinite(ms)) return null
  if (new Date(ms).toISOString().slice(0, 10) !== value) return null
  return ms
}

export function detailExportAgeDays(detail) {
  if (!detail || typeof detail !== 'object') return null
  const pubMs = parseIsoDayUtc(detail.publishedAt)
  const toMs = parseIsoDayUtc(detail.window?.to)
  if (pubMs == null || toMs == null) return null
  const diff = Math.round((toMs - pubMs) / DAY_MS)
  return Number.isInteger(diff) && diff >= 0 ? diff : null
}

export function detailSnapshotMetric(detail, metric) {
  if (!detail || typeof detail !== 'object' || !SNAPSHOT_METRICS.includes(metric)) {
    return { value: null, definition: metric ?? null, ageDays: null }
  }
  const diag = diagnoseArticle({
    metrics: Array.isArray(detail.metrics) ? detail.metrics : [],
    conversion: Array.isArray(detail.conversion) ? detail.conversion : [],
    daily: Array.isArray(detail.daily) ? detail.daily : [],
  })
  const raw = diag[metric]
  const value = Number.isFinite(raw) && raw >= 0 ? raw : null
  return { value, definition: metric, ageDays: detailExportAgeDays(detail) }
}

export function snapshotDifference(a, b) {
  if (![a, b].every(x => x?.definition && Number.isFinite(x.value))) {
    return {
      before: Number.isFinite(a?.value) ? a.value : null,
      after: Number.isFinite(b?.value) ? b.value : null,
      delta: null,
      basis: 'snapshot',
      sourceAgeDays: Number.isInteger(a?.ageDays) ? a.ageDays : null,
      targetAgeDays: Number.isInteger(b?.ageDays) ? b.ageDays : null,
      reason: '缺少指标快照',
    }
  }
  if (a.definition !== b.definition) {
    return {
      before: a.value,
      after: b.value,
      delta: null,
      basis: 'snapshot',
      sourceAgeDays: Number.isInteger(a.ageDays) ? a.ageDays : null,
      targetAgeDays: Number.isInteger(b.ageDays) ? b.ageDays : null,
      reason: '指标口径不一致',
    }
  }
  if (![a.ageDays, b.ageDays].every(n => Number.isInteger(n) && n >= 0)) {
    return {
      before: a.value,
      after: b.value,
      delta: null,
      basis: 'snapshot',
      sourceAgeDays: Number.isInteger(a.ageDays) ? a.ageDays : null,
      targetAgeDays: Number.isInteger(b.ageDays) ? b.ageDays : null,
      reason: '缺少发表日或导出日龄',
    }
  }
  if (a.ageDays < 7 || b.ageDays < 7) {
    return {
      before: a.value,
      after: b.value,
      delta: null,
      basis: 'snapshot',
      sourceAgeDays: a.ageDays,
      targetAgeDays: b.ageDays,
      reason: '明细未满发表后 7 天，暂不算差值',
    }
  }
  if (Math.abs(a.ageDays - b.ageDays) > 3) {
    return {
      before: a.value,
      after: b.value,
      delta: null,
      basis: 'snapshot',
      sourceAgeDays: a.ageDays,
      targetAgeDays: b.ageDays,
      reason: '导出时机相差较大，不计算差值',
    }
  }
  return {
    before: a.value,
    after: b.value,
    delta: b.value - a.value,
    basis: 'snapshot',
    sourceAgeDays: a.ageDays,
    targetAgeDays: b.ageDays,
    reason: null,
  }
}

export function compareSnapshot(a, b, metric) {
  const res = snapshotDifference(detailSnapshotMetric(a, metric), detailSnapshotMetric(b, metric))
  return { metric, ...res }
}

export function calendarDates(publishedAt, days = 7) {
  if (typeof publishedAt !== 'string' || !ISO_DATE.test(publishedAt)) return null
  const start = new Date(`${publishedAt}T00:00:00Z`)
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== publishedAt) return null
  return Array.from({ length: days }, (_, index) => {
    const d = new Date(start.getTime())
    d.setUTCDate(d.getUTCDate() + index)
    return d.toISOString().slice(0, 10)
  })
}

export function inspectWeekWindow(detail, days = 7) {
  if (!detail || typeof detail !== 'object') {
    return { valid: false, dates: [], missingDates: [], missingShareDates: [], conflictDates: [], window: null, reason: '缺少单篇明细' }
  }
  const dates = calendarDates(detail.publishedAt, days)
  if (!dates) {
    return { valid: false, dates: [], missingDates: [], missingShareDates: [], conflictDates: [], window: null, reason: '缺少有效发表日期' }
  }
  if (!Array.isArray(detail.daily)) {
    return { valid: false, dates, missingDates: [...dates], missingShareDates: [...dates], conflictDates: [], window: null, reason: '缺少逐日阅读明细' }
  }
  const byDate = new Map()
  const conflictSet = new Set()
  for (const row of detail.daily) {
    if (!row || row.channel !== '全部' || typeof row.date !== 'string') continue
    if (!byDate.has(row.date)) {
      byDate.set(row.date, row)
    } else {
      const prev = byDate.get(row.date)
      if (prev.reads !== row.reads || prev.shares !== row.shares) conflictSet.add(row.date)
    }
  }
  const conflictDates = dates.filter(d => conflictSet.has(d))
  const missingDates = dates.filter(d => {
    const row = byDate.get(d)
    return !row || row.reads == null || !Number.isFinite(row.reads)
  })
  const missingShareDates = dates.filter(d => {
    const row = byDate.get(d)
    return !row || row.shares == null || !Number.isFinite(row.shares)
  })
  if (conflictDates.length) {
    return { valid: false, dates, missingDates, missingShareDates, conflictDates, window: null, reason: `存在重复冲突日期：${conflictDates.join('、')}` }
  }
  if (missingDates.length) {
    return { valid: false, dates, missingDates, missingShareDates, conflictDates, window: null, reason: `缺少日期：${missingDates.join('、')}` }
  }
  const win = articleWindow(detail, days)
  return { valid: Boolean(win), dates, missingDates, missingShareDates, conflictDates, window: win, reason: win ? null : '首周数据不完整' }
}

export function missingWeekDates(source, target, days = 7) {
  const left = inspectWeekWindow(source, days)
  const right = inspectWeekWindow(target, days)
  const parts = []
  if (left.conflictDates.length) parts.push(`原稿存在冲突日期（${left.conflictDates.join('、')}）`)
  else if (!left.valid) parts.push(left.missingDates.length ? `原稿缺 ${left.missingDates.join('、')}` : `原稿${left.reason}`)
  if (right.conflictDates.length) parts.push(`新稿存在冲突日期（${right.conflictDates.join('、')}）`)
  else if (!right.valid) parts.push(right.missingDates.length ? `新稿缺 ${right.missingDates.join('、')}` : `新稿${right.reason}`)
  return {
    sourceMissing: left.missingDates,
    targetMissing: right.missingDates,
    sourceConflicts: left.conflictDates,
    targetConflicts: right.conflictDates,
    reason: parts.length ? parts.join('；') : null,
  }
}

export function compareWeek(a, b, metric) {
  const key = metric === 'reads7' ? 'reads' : metric === 'shareRate' ? 'shareRate' : null
  const leftInfo = inspectWeekWindow(a, 7)
  const rightInfo = inspectWeekWindow(b, 7)
  const left = leftInfo.window
  const right = rightInfo.window
  const before = key ? left?.[key] ?? null : null
  const after = key ? right?.[key] ?? null : null
  let reason = null
  if (!key) reason = '统计时段待核对'
  else if (leftInfo.conflictDates.length) reason = '原稿首周存在重复冲突日期'
  else if (rightInfo.conflictDates.length) reason = '新稿首周存在重复冲突日期'
  else if (!left) reason = '原稿缺首周数据'
  else if (!right) reason = '新稿缺首周数据'
  else if (before == null || after == null) reason = '分享数据缺失或阅读为零'
  return {
    metric,
    basis: 'week7',
    before,
    after,
    delta: reason ? null : after - before,
    reason,
    sourceMissing: leftInfo.missingDates,
    targetMissing: rightInfo.missingDates,
    sourceConflicts: leftInfo.conflictDates,
    targetConflicts: rightInfo.conflictDates,
  }
}

export function resolveExperimentPair({ experiment = null, draftId = experiment?.draftId ?? '', source = null, details = [], drafts = null } = {}) {
  const allDetails = Array.isArray(details) ? details : []
  const hasDraftCatalog = Array.isArray(drafts)
  const allDrafts = hasDraftCatalog ? drafts : []
  const resolvedDraftId = draftId || ''
  const savedDraft = resolvedDraftId && hasDraftCatalog ? (allDrafts.find(d => d?.id === resolvedDraftId) ?? null) : null

  let resolvedSource = source ?? null
  if (!resolvedSource && experiment?.sourceKey) {
    resolvedSource = allDetails.find(d => d?.key === experiment.sourceKey) ?? null
  }
  if (!resolvedSource && experiment?.sourceArticleKey) {
    resolvedSource = allDetails
      .filter(d => d?.articleKey === experiment.sourceArticleKey)
      .sort((a, b) => String(b.importedAt ?? '').localeCompare(String(a.importedAt ?? '')))[0] ?? null
  }

  const sourceCheck = resolvedSource ? inspectWeekWindow(resolvedSource, 7) : null
  const sourceWindow = sourceCheck?.window ?? null

  const allowTargetMatch = Boolean(resolvedDraftId) && (Boolean(savedDraft) || !hasDraftCatalog)
  const candidateRows = allowTargetMatch
    ? allDetails.filter(d => (
      d
      && d.draftId === resolvedDraftId
      && d.key !== resolvedSource?.key
      && (!resolvedSource?.articleKey || d.articleKey !== resolvedSource.articleKey)
      && (!resolvedSource?.draftId || d.draftId !== resolvedSource.draftId)
      && (!resolvedSource?.publishedAt || !d.publishedAt || d.publishedAt >= resolvedSource.publishedAt)
    ))
    : []

  // 按已发表文章标识去重，同一篇只取最新导入的一份；若同一草稿对应多篇不同发表记录则报歧义要求手选
  const byArticle = new Map()
  for (const row of [...candidateRows].sort((a, b) => String(b.importedAt ?? '').localeCompare(String(a.importedAt ?? '')))) {
    const groupKey = row.articleKey || row.key
    if (!byArticle.has(groupKey)) byArticle.set(groupKey, row)
  }
  const distinctTargets = [...byArticle.values()]
  const ambiguousTargets = distinctTargets.length > 1 ? distinctTargets : []
  const targetDetail = ambiguousTargets.length === 0 ? (distinctTargets[0] ?? null) : null
  const targetCheck = targetDetail ? inspectWeekWindow(targetDetail, 7) : null
  const next = targetDetail && targetCheck?.window ? { detail: targetDetail, score: targetCheck.window } : null

  const comparisons = {
    reads7: compareWeek(resolvedSource, targetDetail, 'reads7'),
    shareRate: compareWeek(resolvedSource, targetDetail, 'shareRate'),
    completion: compareSnapshot(resolvedSource, targetDetail, 'completion'),
    openRate: compareSnapshot(resolvedSource, targetDetail, 'openRate'),
    duration: compareSnapshot(resolvedSource, targetDetail, 'duration'),
  }

  return {
    savedDraft,
    source: resolvedSource,
    sourceCheck,
    sourceWindow,
    sourceAgeDays: detailExportAgeDays(resolvedSource),
    targetDetail,
    targetCheck,
    targetAgeDays: detailExportAgeDays(targetDetail),
    next,
    ambiguousTargets,
    comparisons,
  }
}

export function formatMetricDelta(metric, delta) {
  if (delta == null || !Number.isFinite(delta)) return '—'
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  if (metric === 'shareRate' || metric === 'completion' || metric === 'openRate') {
    const pp = Math.abs(Number((delta * 100).toFixed(2)))
    return `${sign}${pp.toFixed(2)} 个百分点`
  }
  if (metric === 'duration') {
    return `${sign}${Math.abs(Math.round(delta)).toLocaleString('zh-CN')} 秒`
  }
  return `${sign}${Math.abs(Math.round(delta)).toLocaleString('zh-CN')}`
}

// 写作尝试判断快照与过时校验：纯函数，零 Node 依赖，前后端共用。

export const DECISION_RESULTS = ['repeat', 'observe', 'stop']

export function decisionSnapshot(x, pair, result, reason, extra = {}) {
  if (
    !x
    || x.adoption !== 'used'
    || !DECISION_RESULTS.includes(result)
    || typeof reason !== 'string'
    || reason.length > 500
  ) {
    throw new TypeError('请检查本次判断')
  }
  const measured = Boolean(x.primaryMetric) && Number.isFinite(pair?.delta)
  return structuredClone({
    ...extra,
    experimentId: x.id,
    methodId: x.methodId ?? null,
    action: x.action,
    actual: x.actual || x.action,
    primaryMetric: x.primaryMetric ?? null,
    result,
    reason: reason.trim(),
    basis: measured ? 'data' : 'self',
    pair: measured ? pair : null,
  })
}

const sameNum = (a, b) => {
  if (a == null && b == null) return true
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return Math.abs(a - b) < 1e-9
}

const sameDates = (a, b) => {
  if (!Array.isArray(a) && !Array.isArray(b)) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  return a.every((v, i) => v === b[i])
}

const sameWindow = (a, b) => {
  if (!a && !b) return true
  if (!a || !b) return false
  return sameNum(a.reads, b.reads)
    && sameNum(a.shares, b.shares)
    && sameNum(a.shareRate, b.shareRate)
    && sameDates(a.dates, b.dates)
}

export function evidenceSignature({ primaryMetric = null, pair = null, sourceWindow = null, targetWindow = null } = {}) {
  const normNum = n => (Number.isFinite(n) ? Number(n.toFixed(6)) : null)
  const normWin = w => (w ? {
    reads: normNum(w.reads),
    shares: normNum(w.shares),
    shareRate: normNum(w.shareRate),
    dates: Array.isArray(w.dates) ? w.dates : [],
  } : null)
  return JSON.stringify({
    primaryMetric: primaryMetric ?? null,
    pair: pair && Number.isFinite(pair.delta) ? {
      basis: pair.basis ?? 'week7',
      before: normNum(pair.before),
      after: normNum(pair.after),
      delta: normNum(pair.delta),
      sourceAgeDays: Number.isInteger(pair.sourceAgeDays) ? pair.sourceAgeDays : null,
      targetAgeDays: Number.isInteger(pair.targetAgeDays) ? pair.targetAgeDays : null,
    } : null,
    sourceWindow: normWin(sourceWindow),
    targetWindow: normWin(targetWindow),
  })
}

/**
 * 重导后仅依据窗口与数值变化判断是否过时；单纯 importedAt 变化不标过时。
 */
export function isDecisionStale(decision, { currentPair = null, sourceWindow = null, targetWindow = null } = {}) {
  if (!decision || typeof decision !== 'object') return false
  if (decision.basis === 'data' && decision.pair) {
    if (!currentPair || !Number.isFinite(currentPair.delta)) return true
    if (!sameNum(decision.pair.before, currentPair.before)) return true
    if (!sameNum(decision.pair.after, currentPair.after)) return true
    if (!sameNum(decision.pair.delta, currentPair.delta)) return true
    if (decision.pair.basis === 'snapshot') {
      if ((decision.pair.sourceAgeDays ?? null) !== (currentPair.sourceAgeDays ?? null)) return true
      if ((decision.pair.targetAgeDays ?? null) !== (currentPair.targetAgeDays ?? null)) return true
    }
  }
  if (decision.sourceWindow && !sameWindow(decision.sourceWindow, sourceWindow)) return true
  if (decision.targetWindow && !sameWindow(decision.targetWindow, targetWindow)) return true
  return false
}

export function retryPlan(x) {
  if (!x || typeof x !== 'object' || !x.id) throw new TypeError('缺少要再试的写作尝试')
  return {
    methodId: x.methodId ?? x.id,
    previousExperimentId: x.id,
    action: x.action ?? '',
    primaryMetric: x.primaryMetric ?? null,
    part: x.part ?? '',
    draftId: null,
    adoption: 'pending',
    actual: '',
    result: null,
  }
}

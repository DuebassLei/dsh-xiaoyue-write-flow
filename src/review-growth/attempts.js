// 写作尝试纯模型：主指标校验、初始采用态、采用与未试转换（零 Node 依赖，前后端共用）。

export const PRIMARY_METRICS = ['reads7', 'shareRate', 'completion', 'openRate', 'duration']
export const PRIMARY_METRIC_LABELS = {
  reads7: '首 7 天阅读',
  shareRate: '分享比例',
  completion: '完读率',
  openRate: '打开率',
  duration: '平均停留',
}
export const REVIEW_PARTS = ['选题', '标题', '开头', '正文', '结尾']

export function normalizePrimaryMetric(metric) {
  if (metric == null || metric === '') return null
  if (PRIMARY_METRICS.includes(metric)) return metric
  throw new TypeError('无效观察指标')
}

export function newAttemptFields(methodId, primaryMetric = null) {
  if (typeof methodId !== 'string' || !methodId.trim()) {
    throw new TypeError('无效写法或观察指标')
  }
  const cleanMetric = normalizePrimaryMetric(primaryMetric)
  return { methodId: methodId.trim(), primaryMetric: cleanMetric, adoption: 'pending', actual: '', revision: 1 }
}

export function recordUse(row, adoption, actual = '') {
  if (!row?.draftId || !['pending', 'used', 'skipped'].includes(adoption)
      || typeof actual !== 'string' || actual.trim().length > 300) {
    throw new TypeError('采用信息有误')
  }
  return {
    ...row,
    adoption,
    actual: adoption === 'used' ? actual.trim() : '',
    revision: (row.revision ?? 0) + 1,
  }
}

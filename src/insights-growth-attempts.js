// /dsh-xiaoyue-write-flow/insights/growth 的尝试、采用记录与判断操作。
import { ensureMigratedLessons } from './article-review.js'
import { json } from './http-utils.js'
import { insightsView } from './insights-view.js'
import { buildInsights, enrichRows } from './insights.js'
import { recordUse } from './review-growth/attempts.js'
import { resolveExperimentPair } from './review-growth/comparison.js'
import { decisionSnapshot, evidenceSignature } from './review-growth/decisions.js'
import { REFERENCE_STATES, referenceKey } from './review-growth/references.js'
import { randomUUID } from 'node:crypto'

export async function handleGrowthAttempts({ deps, store, res, body, op, payload, BAD_KEY }) {
  if (op === 'reference.set') {
    const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
    const lessonId = typeof payload.lessonId === 'string' ? payload.lessonId.trim() : ''
    const nextState = payload.state
    if (!draftId || !lessonId || BAD_KEY.has(draftId) || BAD_KEY.has(lessonId) || !REFERENCE_STATES.includes(nextState)) {
      throw Object.assign(new Error('无效的引用参数'), { status: 400 })
    }
    const expectedRevision = payload.expectedRevision
    if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
      throw Object.assign(new Error('无效的版本号'), { status: 400 })
    }
    await ensureMigratedLessons(deps)
    await deps.insightsStore.update(async state => {
      const articles = (await store.read()).articles
      const draft = articles.find(a => a.id === draftId)
      if (!draft) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
      if (draft.publishedAt || draft.archivedAt) {
        throw Object.assign(new Error('只能为未发表且未归档的稿件设置参考'), { status: 400 })
      }
      const boundIds = new Set(enrichRows(state, articles).map(r => r.articleId).filter(Boolean))
      if (boundIds.has(draftId)) {
        throw Object.assign(new Error('该稿件已关联发表文章，请选择未发表的新稿'), { status: 400 })
      }
      if (!state.lessons || !Object.hasOwn(state.lessons, lessonId)) {
        throw Object.assign(new Error('找不到对应的收藏经验'), { status: 404 })
      }
      const key = referenceKey(draftId, lessonId)
      const refs = state.draftReferences ??= {}
      const existing = Object.hasOwn(refs, key) ? refs[key] : null
      const curRev = existing?.revision ?? 0
      if (expectedRevision !== undefined && expectedRevision !== curRev) {
        throw Object.assign(new Error('该引用已被其他操作更新，请刷新后重试'), { status: 409 })
      }
      if (nextState === 'removed') {
        delete refs[key]
        return
      }
      if (existing && existing.state === nextState && expectedRevision === undefined) return
      refs[key] = { draftId, lessonId, state: nextState, revision: curRev + 1 }
    })
    return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'attempt.use') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  const adoption = payload.adoption
  const actual = payload.actual === undefined ? '' : payload.actual
  const expectedRevision = payload.expectedRevision
  if (!id || !['pending', 'used', 'skipped'].includes(adoption) || typeof actual !== 'string' || actual.trim().length > 300) {
    throw Object.assign(new Error('采用信息有误'), { status: 400 })
  }
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(state => {
    const items = state.experiments ?? []
    const idx = items.findIndex(e => e.id === id)
    if (idx === -1) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
    const exp = items[idx]
    if (!exp.draftId) throw Object.assign(new Error('请先为这条尝试关联目标稿件'), { status: 400 })
    if (payload.draftId && payload.draftId !== exp.draftId) {
      throw Object.assign(new Error('目标稿件不匹配'), { status: 400 })
    }
    if (exp.result) {
      throw Object.assign(new Error('这条尝试已有判断，请先重新打开后再修改采用记录'), { status: 409 })
    }
    const curRev = exp.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    items[idx] = recordUse(exp, adoption, actual)
    state.experiments = items
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'attempt.setPrimary') {
  const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
  const attemptId = typeof payload.attemptId === 'string' ? payload.attemptId.trim() : ''
  if (!draftId || !attemptId || BAD_KEY.has(draftId) || BAD_KEY.has(attemptId)) {
    throw Object.assign(new Error('无效的主尝试参数'), { status: 400 })
  }
  await deps.insightsStore.update(async state => {
    const articles = (await store.read()).articles
    if (!articles.some(a => a.id === draftId)) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
    const exp = (state.experiments ?? []).find(e => e.id === attemptId)
    if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
    if (exp.draftId !== draftId) throw Object.assign(new Error('该尝试不属于当前稿件'), { status: 400 })
    const primaries = state.primaryAttemptByDraft ??= {}
    primaries[draftId] = attemptId
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'decision.save') {
  const FORBIDDEN_NUM_KEYS = ['pair', 'before', 'after', 'delta', 'sourceWindow', 'targetWindow', 'reads', 'shares', 'shareRate']
  if (FORBIDDEN_NUM_KEYS.some(k => Object.hasOwn(payload, k))) {
    throw Object.assign(new Error('不允许客户端直接提交对照数值，请由服务端重新计算'), { status: 400 })
  }
  const experimentId = typeof payload.experimentId === 'string' ? payload.experimentId.trim() : ''
  const result = payload.result
  const reason = payload.reason === undefined ? '' : payload.reason
  const basisMode = payload.basis === undefined ? 'auto' : payload.basis
  const expectedRevision = payload.expectedRevision
  const previousId = payload.previousId === undefined ? undefined : (payload.previousId || null)
  const requestId = typeof payload.requestId === 'string' && payload.requestId.trim() ? payload.requestId.trim().slice(0, 80) : null
  const expectedPrimaryMetric = payload.expectedPrimaryMetric === undefined ? undefined : (payload.expectedPrimaryMetric || null)
  const expectedSignature = typeof payload.expectedEvidenceSignature === 'string' ? payload.expectedEvidenceSignature : null
  const expectedSourceVersion = payload.expectedSourceVersion === undefined ? undefined : (payload.expectedSourceVersion || null)
  const expectedTargetVersion = payload.expectedTargetVersion === undefined ? undefined : (payload.expectedTargetVersion || null)
  const otherChanges = Array.isArray(payload.otherChanges)
    ? payload.otherChanges.map(v => String(v ?? '').trim().slice(0, 60)).filter(Boolean).slice(0, 8)
    : []
  if (!experimentId || !['repeat', 'observe', 'stop'].includes(result) || typeof reason !== 'string' || reason.length > 500 || !['auto', 'data', 'self'].includes(basisMode)) {
    throw Object.assign(new Error('请检查本次判断参数'), { status: 400 })
  }
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(async state => {
    const decisions = state.reviewDecisions ??= {}
    if (requestId) {
      const dup = Object.values(decisions).find(d => d?.requestId === requestId)
      if (dup) {
        const same = dup.experimentId === experimentId
          && dup.result === result
          && dup.reason === reason.trim()
          && (basisMode === 'auto' || dup.basis === basisMode)
        if (!same) throw Object.assign(new Error('重复提交了不同内容的判断，请刷新后重试'), { status: 409 })
        return
      }
    }
    const items = state.experiments ?? []
    const exp = items.find(e => e.id === experimentId)
    if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
    if (exp.adoption !== 'used') {
      throw Object.assign(new Error('请先确认「我已采用」后再保存判断'), { status: 400 })
    }
    const curRev = exp.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    if (previousId !== undefined && previousId !== (exp.activeDecisionId ?? null)) {
      throw Object.assign(new Error('当前生效判断已变化，请刷新后再保存'), { status: 409 })
    }
    if (expectedPrimaryMetric !== undefined && expectedPrimaryMetric !== (exp.primaryMetric ?? null)) {
      throw Object.assign(new Error('主要观察指标已被修改，请刷新后核对再保存'), { status: 409 })
    }
    const articles = (await store.read()).articles
    const view = buildInsights(state, articles)
    const pairInfo = resolveExperimentPair({
      experiment: exp,
      details: view.details,
      drafts: view.drafts,
    })
    const curSourceVer = pairInfo.source?.importedAt ?? null
    const curTargetVer = pairInfo.targetDetail?.importedAt ?? null
    if (expectedSourceVersion !== undefined && expectedSourceVersion !== curSourceVer) {
      throw Object.assign(new Error('原稿明细已更新，请核对最新数字后再保存判断'), { status: 409 })
    }
    if (expectedTargetVersion !== undefined && expectedTargetVersion !== curTargetVer) {
      throw Object.assign(new Error('新稿明细已更新，请核对最新数字后再保存判断'), { status: 409 })
    }
    const metric = exp.primaryMetric ?? null
    const liveCmp = metric && Object.hasOwn(pairInfo.comparisons, metric) ? pairInfo.comparisons[metric] : null
    const livePair = basisMode === 'self'
      ? null
      : (liveCmp && Number.isFinite(liveCmp.delta)
        ? {
          metric,
          basis: liveCmp.basis,
          before: liveCmp.before,
          after: liveCmp.after,
          delta: liveCmp.delta,
          ...(liveCmp.basis === 'snapshot' ? { sourceAgeDays: liveCmp.sourceAgeDays, targetAgeDays: liveCmp.targetAgeDays } : {}),
        }
        : null)
    if (basisMode === 'data' && !livePair) {
      throw Object.assign(new Error('当前主指标尚不可比，可改选作者自评或补齐数据'), { status: 409 })
    }
    const sourceWindow = pairInfo.sourceWindow
      ? { ...pairInfo.sourceWindow, dates: pairInfo.sourceCheck?.dates ?? [] }
      : null
    const targetWindow = pairInfo.next?.score
      ? { ...pairInfo.next.score, dates: pairInfo.targetCheck?.dates ?? [] }
      : null
    if (expectedSignature !== null) {
      const liveSig = evidenceSignature({ primaryMetric: metric, pair: livePair, sourceWindow, targetWindow })
      if (liveSig !== expectedSignature) {
        throw Object.assign(new Error('对照数字已发生变化，请核对最新数据后再保存判断'), { status: 409 })
      }
    }
    const decisionId = randomUUID()
    const snapshot = decisionSnapshot(exp, livePair, result, reason, {
      id: decisionId,
      ...(requestId ? { requestId } : {}),
      sourceKey: pairInfo.source?.key ?? exp.sourceKey ?? null,
      sourceArticleKey: pairInfo.source?.articleKey ?? exp.sourceArticleKey ?? null,
      targetKey: pairInfo.targetDetail?.key ?? null,
      targetArticleKey: pairInfo.targetDetail?.articleKey ?? null,
      draftId: exp.draftId ?? null,
      topic: pairInfo.targetDetail?.topic || pairInfo.savedDraft?.reviewTopic || pairInfo.source?.topic || '',
      sourceWindow,
      targetWindow,
      otherChanges,
      decidedAt: new Date().toISOString(),
      previousId: exp.activeDecisionId ?? null,
    })
    decisions[decisionId] = snapshot
    exp.result = result
    exp.activeDecisionId = decisionId
    exp.revision = curRev + 1
    delete exp.decisionConflict
    delete exp.conflictingDecisionIds
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'decision.reopen') {
  const experimentId = typeof payload.experimentId === 'string' ? payload.experimentId.trim() : ''
  const expectedRevision = payload.expectedRevision
  if (!experimentId) throw Object.assign(new Error('缺少尝试标识'), { status: 400 })
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(state => {
    const exp = (state.experiments ?? []).find(e => e.id === experimentId)
    if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
    const curRev = exp.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    exp.result = null
    exp.activeDecisionId = null
    exp.revision = curRev + 1
    delete exp.decisionConflict
    delete exp.conflictingDecisionIds
  })
  return json(res, 200, await insightsView(deps, body.range))
}
}

// /dsh-xiaoyue-write-flow/insights/growth 的原则操作。
import { json } from './http-utils.js'
import { insightsView } from './insights-view.js'
import { dismissalKey, normalizePrincipleInput } from './review-growth/principles.js'
import { readAppliedPrinciplesMap } from './writing-style.js'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

export async function handleGrowthPrinciples({ deps, store, res, body, op, payload, BAD_KEY }) {
  if (op === 'principle.save') {
    const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : ''
    if (id && BAD_KEY.has(id)) throw Object.assign(new Error('无效的准则标识'), { status: 400 })
    const expectedRevision = payload.expectedRevision
    if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
      throw Object.assign(new Error('无效的版本号'), { status: 400 })
    }
    let clean
    try {
      clean = normalizePrincipleInput({
        name: payload.name,
        scope: payload.scope,
        action: payload.action,
        exception: payload.exception ?? '',
        evidenceIds: payload.evidenceIds ?? [],
      })
    } catch (err) {
      throw Object.assign(new Error(err.message), { status: 400 })
    }
    await deps.insightsStore.update(state => {
      const dict = state.writingPrinciples ??= {}
      const existing = id ? (Object.hasOwn(dict, id) ? dict[id] : null) : null
      if (id && !existing) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
      const curRev = existing?.revision ?? 0
      if (expectedRevision !== undefined && expectedRevision !== curRev) {
        throw Object.assign(new Error('这条准则已被其他操作更新，请刷新后重试'), { status: 409 })
      }
      const evDict = state.reviewEvidence ?? {}
      const finalEvidenceIds = payload.evidenceIds !== undefined
        ? clean.evidenceIds
        : (Array.isArray(existing?.evidenceIds) ? existing.evidenceIds : [])
      for (const evId of finalEvidenceIds) {
        if (!Object.hasOwn(evDict, evId)) {
          throw Object.assign(new Error('引用的证据不存在或已被删除'), { status: 404 })
        }
      }
      const nextId = existing?.id ?? `pri_${randomUUID().slice(0, 12)}`
      const nowIso = new Date().toISOString()
      dict[nextId] = {
        ...(existing ?? {}),
        id: nextId,
        name: clean.name,
        scope: clean.scope,
        action: clean.action,
        exception: clean.exception,
        evidenceIds: finalEvidenceIds,
        origin: existing?.origin ?? (finalEvidenceIds.length ? 'evidence' : 'manual'),
        enabled: existing ? Boolean(existing.enabled) : false,
        needsReview: existing ? Boolean(existing.needsReview) : false,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        revision: curRev + 1,
      }
    })
    return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'principle.toggle') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  const enabled = Boolean(payload.enabled)
  const confirmReview = payload.confirmReview === true
  const expectedRevision = payload.expectedRevision
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(state => {
    const dict = state.writingPrinciples ?? {}
    if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
    const cur = dict[id]
    const curRev = cur.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条准则已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    const evDict = state.reviewEvidence ?? {}
    const hasMissing = Array.isArray(cur.evidenceIds) && cur.evidenceIds.some(evId => !Object.hasOwn(evDict, evId))
    const needsReview = Boolean(cur.needsReview || hasMissing)
    if (enabled && needsReview && !confirmReview) {
      throw Object.assign(new Error('该准则关联的来源证据已缺失，请人工复核确认后再恢复启用'), { status: 409 })
    }
    dict[id] = {
      ...cur,
      enabled,
      ...(confirmReview ? { needsReview: false, missingSource: hasMissing } : {}),
      updatedAt: new Date().toISOString(),
      revision: curRev + 1,
    }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'principle.delete') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
  const appliedMap = await readAppliedPrinciplesMap(join(store.root, 'skills'))
  const appliedTargets = ['writer', 'headline']
    .filter(t => (appliedMap[t] ?? []).includes(id))
    .map(t => `${t}.md`)
  if (appliedTargets.length) {
    throw Object.assign(
      new Error(`该准则已写入 ${appliedTargets.join('、')}，请先从对应技能文件撤回后再删除。`),
      { status: 409, code: 'PRINCIPLE_IN_SKILL' },
    )
  }
  await deps.insightsStore.update(state => {
    if (state.writingPrinciples && Object.hasOwn(state.writingPrinciples, id)) {
      delete state.writingPrinciples[id]
    }
    if (state.principleDismissals && typeof state.principleDismissals === 'object') {
      for (const [k, row] of Object.entries(state.principleDismissals)) {
        if (row?.principleId === id) delete state.principleDismissals[k]
      }
    }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'principle.dismiss') {
  const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
  const principleId = typeof payload.principleId === 'string' ? payload.principleId.trim() : ''
  const dismissed = payload.dismissed !== false
  if (!draftId || !principleId || BAD_KEY.has(draftId) || BAD_KEY.has(principleId)) {
    throw Object.assign(new Error('无效的隐藏参数'), { status: 400 })
  }
  await deps.insightsStore.update(async state => {
    const articles = (await store.read()).articles
    if (!articles.some(a => a.id === draftId)) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
    if (!state.writingPrinciples || !Object.hasOwn(state.writingPrinciples, principleId)) {
      throw Object.assign(new Error('找不到这条准则'), { status: 404 })
    }
    const key = dismissalKey(draftId, principleId)
    const dismissals = state.principleDismissals ??= {}
    if (!dismissed) {
      delete dismissals[key]
      return
    }
    const curRev = dismissals[key]?.revision ?? 0
    dismissals[key] = { draftId, principleId, dismissedAt: new Date().toISOString(), revision: curRev + 1 }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'principle.markUsed') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
  await deps.insightsStore.update(state => {
    const dict = state.writingPrinciples ?? {}
    if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
    dict[id] = { ...dict[id], lastUsedAt: new Date().toISOString() }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
}

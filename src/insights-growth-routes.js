// /dsh-xiaoyue-write-flow/insights/* 成长实验接口。
import { listGrowthCandidates, proposeEvidenceGroups } from './article-review.js'
import { json } from './http-utils.js'
import { insightsView } from './insights-view.js'
import { EXPERIMENT_RESULTS } from './insights.js'
import { REVIEW_PARTS, newAttemptFields, normalizePrimaryMetric } from './review-growth/attempts.js'

import { randomUUID } from 'node:crypto'

import { handleGrowthAttempts } from './insights-growth-attempts.js'
import { handleGrowthEvidence } from './insights-growth-evidence.js'
import { handleGrowthPrinciples } from './insights-growth-principles.js'

const ATTEMPT_OPS = new Set(['reference.set', 'attempt.use', 'attempt.setPrimary', 'decision.save', 'decision.reopen'])
const EVIDENCE_OPS = new Set(['evidence.keep', 'evidence.update', 'evidence.undo', 'evidence.delete'])
const PRINCIPLE_OPS = new Set(['principle.save', 'principle.toggle', 'principle.delete', 'principle.dismiss', 'principle.markUsed'])

export async function routeInsightsGrowth(deps, req, res, path, url, helpers, body) {
  const { store } = deps
  switch (path) {
    case 'insights/growth-candidates':
      return json(res, 200, await listGrowthCandidates(deps, { preferredVersions: body?.preferredVersions }))
    case 'insights/group-propose': {
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        return json(res, 200, await proposeEvidenceGroups({ ...deps, signal: controller.signal }, body))
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'insights/growth': {
      const op = typeof body?.op === 'string' ? body.op : ''
      const payload = body?.payload && typeof body.payload === 'object' && !Array.isArray(body.payload) ? body.payload : null
      if (!payload) throw Object.assign(new Error('缺少操作参数'), { status: 400 })
      const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype'])
      const context = { deps, store, res, body, op, payload, BAD_KEY }
      if (ATTEMPT_OPS.has(op)) return handleGrowthAttempts(context)
      if (EVIDENCE_OPS.has(op)) return handleGrowthEvidence(context)
      if (PRINCIPLE_OPS.has(op)) return handleGrowthPrinciples(context)
      throw Object.assign(new Error(`不支持的复盘成长操作：${op}`), { status: 400 })
    }
    case 'insights/experiment':
      await deps.insightsStore.update(async state => {
        const items = state.experiments ?? []
        const existing = body.id ? items.find(item => item.id === body.id) : null
        if (body.id && !existing) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
        const sourceArticleKey = existing ? existing.sourceArticleKey : body.sourceArticleKey
        let lessonId = existing?.lessonId
        if (!existing && body.lessonId) {
          const lid = typeof body.lessonId === 'string' ? body.lessonId.trim() : ''
          if (!state.lessons || !Object.hasOwn(state.lessons, lid)) {
            throw Object.assign(new Error('找不到对应的收藏经验'), { status: 404 })
          }
          lessonId = lid
        }
        const linkedLesson = lessonId && state.lessons?.[lessonId] ? state.lessons[lessonId] : null
        const resolvedArticleKey = sourceArticleKey || linkedLesson?.key || null
        const article = resolvedArticleKey && state.tendency?.articles.find(a => a.key === resolvedArticleKey)
        const sourceKey = existing ? existing.sourceKey : resolvedArticleKey ? null : body.sourceKey
        const source = (state.details ?? []).find(detail => detail.key === sourceKey)
        const action = typeof body.action === 'string' ? body.action.trim() : ''
        if ((!source && !article && !existing?.sourceArticleKey && !linkedLesson) || !action || action.length > 300) {
          throw Object.assign(new Error('请选择来源文章，并填写 300 字以内的改法'), { status: 400 })
        }
        const draftId = body.draftId || null
        if (draftId && !(await store.read()).articles.some(draft => draft.id === draftId)) {
          throw Object.assign(new Error('找不到关联稿件'), { status: 404 })
        }
        let primaryMetric = existing?.primaryMetric ?? null
        if (body.primaryMetric !== undefined) {
          try { primaryMetric = normalizePrimaryMetric(body.primaryMetric) }
          catch (err) { throw Object.assign(new Error(err.message), { status: 400 }) }
        }
        let part = existing?.part ?? ''
        if (body.part !== undefined) {
          const cleanPart = typeof body.part === 'string' ? body.part.trim() : ''
          if (cleanPart && !REVIEW_PARTS.includes(cleanPart)) throw Object.assign(new Error('无效的写作环节'), { status: 400 })
          part = cleanPart
        }
        const requestId = !existing && typeof body.requestId === 'string' && body.requestId.trim() ? body.requestId.trim().slice(0, 80) : null
        if (!existing && requestId) {
          const dup = items.find(row => row.requestId === requestId)
          if (dup) {
            const same = dup.action === action
              && (dup.draftId ?? null) === draftId
              && (dup.sourceKey ?? null) === (sourceKey ?? null)
              && (dup.sourceArticleKey ?? null) === (resolvedArticleKey ?? null)
              && (dup.primaryMetric ?? null) === (primaryMetric ?? null)
              && (dup.part ?? '') === part
              && (dup.lessonId ?? null) === (lessonId ?? null)
            if (!same) throw Object.assign(new Error('重复提交了不同内容的写作尝试，请刷新后重试'), { status: 409 })
            return
          }
        }
        const draftChanged = Boolean(existing && (existing.draftId ?? null) !== draftId)
        const hasActiveDecision = Boolean(existing?.activeDecisionId)
        const requestedResult = body.result === undefined ? (existing?.result ?? null) : (body.result ?? null)
        if (hasActiveDecision) {
          const actionChanged = existing.action !== action
          const metricChanged = (existing.primaryMetric ?? null) !== primaryMetric
          const partChanged = (existing.part ?? '') !== part
          const resultChanged = requestedResult !== (existing.result ?? null)
          if (draftChanged || actionChanged || metricChanged || partChanged || resultChanged) {
            throw Object.assign(new Error('这条尝试已有生效判断，请先点击「重新打开判断」后再修改计划、关联稿件或结论'), { status: 409 })
          }
        }
        const result = hasActiveDecision
          ? existing.result
          : (existing && !draftChanged && existing.action === action ? requestedResult : null)
        if (result != null && !Object.hasOwn(EXPERIMENT_RESULTS, result)) {
          throw Object.assign(new Error('请选一个有效结论'), { status: 400 })
        }
        // 新实验不得绕过采用校验直接通过旧保存路径写结论
        if (result != null && existing && Object.hasOwn(existing, 'adoption') && existing.adoption !== 'used' && result !== existing.result) {
          throw Object.assign(new Error('请先确认「我已采用」后再保存判断'), { status: 400 })
        }
        let methodId = existing?.methodId
        let previousExperimentId = existing?.previousExperimentId
        if (!existing && body.previousExperimentId) {
          const prevId = String(body.previousExperimentId).trim()
          const byPrev = items.find(row => row.id === prevId)
          if (!byPrev) throw Object.assign(new Error('找不到要沿用的原写作尝试'), { status: 404 })
          if (!byPrev.methodId) byPrev.methodId = byPrev.id
          methodId = byPrev.methodId
          previousExperimentId = byPrev.id
        }
        if (!methodId) {
          const byLesson = lessonId ? items.find(row => row.lessonId === lessonId && row.methodId) : null
          methodId = byLesson?.methodId ?? randomUUID()
        }
        const nowIso = new Date().toISOString()
        const baseFields = existing
          ? {
            ...existing,
            updatedAt: nowIso,
            revision: (existing.revision ?? 0) + 1,
            ...(draftChanged ? { adoption: 'pending', actual: '', activeDecisionId: null } : {}),
          }
          : { ...newAttemptFields(methodId, primaryMetric), createdAt: nowIso, updatedAt: nowIso }
        const item = {
          ...baseFields,
          id: existing?.id ?? randomUUID(),
          sourceKey: sourceKey ?? null,
          action,
          draftId,
          result,
          methodId,
          primaryMetric,
          ...(part ? { part } : {}),
          ...(lessonId ? { lessonId } : {}),
          ...(requestId ? { requestId } : {}),
          ...(previousExperimentId ? { previousExperimentId } : {}),
          ...(resolvedArticleKey ? { sourceArticleKey: resolvedArticleKey, sourceTitle: article?.title ?? linkedLesson?.title ?? existing?.sourceTitle } : {}),
        }
        if (!part) delete item.part
        state.experiments = existing ? items.map(row => row.id === item.id ? item : row) : [item, ...items]
        const primaries = state.primaryAttemptByDraft ??= {}
        if (draftChanged && existing.draftId && primaries[existing.draftId] === existing.id) {
          delete primaries[existing.draftId]
        }
        if (draftId) {
          if (body.setPrimary === true || !primaries[draftId]) {
            primaries[draftId] = item.id
          }
        }
      })
      return json(res, 200, await insightsView(deps, body.range))
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

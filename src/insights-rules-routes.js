// /dsh-xiaoyue-write-flow/insights/* 规则与原则技能接口。
import { json } from './http-utils.js'
import { applyRule, previewRule } from './insights.js'
import { renderPrincipleBlock } from './review-growth/principles.js'
import { applyPrincipleSkill, previewPrincipleSkill, readAppliedPrinciplesMap, withdrawPrincipleSkill } from './writing-style.js'
import { join } from 'node:path'

export async function routeInsightsRules(deps, req, res, path, url, helpers, body) {
  const { store } = deps
  switch (path) {
    case 'insights/rule-preview': {
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      return json(res, 200, await previewRule(insights, state.articles, String(body.ruleId ?? ''), join(store.root, 'skills'), body.range))
    }
    case 'insights/rule-apply': {
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      try {
        const result = await applyRule(
          insights,
          state.articles,
          String(body.ruleId ?? ''),
          join(store.root, 'skills'),
          body.range,
          { expectedHash: body.expectedHash, confirmed: body.confirmed },
        )
        return json(res, 200, result)
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, { error: err.message, code: err.code || 'SKILL_HASH_CONFLICT', preview: err.preview })
        }
        throw err
      }
    }
    case 'insights/principle-skill-preview': {
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      const mode = body?.mode === 'withdraw' ? 'withdraw' : 'apply'
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      const principle = Object.hasOwn(dict, principleId) ? dict[principleId] : null
      if (mode === 'apply' && !principle) return json(res, 404, { error: '找不到这条个人准则' })
      if (deps.supportsManagedSkills === false) {
        return json(res, 200, {
          managedSupported: false,
          mode,
          principleId,
          target,
          copyText: principle ? renderPrincipleBlock(principle) : '',
          reason: '当前端不支持直接托管写入本地技能文件，请复制准则文本手动贴入，或继续使用稿面侧栏提醒。',
        })
      }
      const preview = await previewPrincipleSkill(join(store.root, 'skills'), principle ?? { id: principleId }, { target, mode })
      return json(res, 200, { managedSupported: true, ...preview })
    }
    case 'insights/principle-skill-apply': {
      if (deps.supportsManagedSkills === false) {
        return json(res, 400, { error: '当前端不支持托管写入本地技能文件，请复制准则文本或使用稿面提醒。' })
      }
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      const expectedRevision = body?.expectedRevision
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
        return json(res, 400, { error: '缺少或无效的准则版本号，请重新预览差异后再确认。' })
      }
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      if (!Object.hasOwn(dict, principleId)) return json(res, 404, { error: '找不到这条个人准则' })
      const principle = dict[principleId]
      try {
        const result = await applyPrincipleSkill(join(store.root, 'skills'), principle, {
          target,
          expectedHash: body?.expectedHash,
          expectedRevision,
          confirmed: body?.confirmed === true,
        })
        return json(res, 200, {
          ...result,
          appliedPrincipleSkills: await readAppliedPrinciplesMap(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, {
            error: err.message,
            code: err.code || 'SKILL_HASH_CONFLICT',
            preview: { managedSupported: true, ...err.preview },
          })
        }
        throw err
      }
    }
    case 'insights/principle-skill-withdraw': {
      if (deps.supportsManagedSkills === false) {
        return json(res, 400, { error: '当前端不支持托管写入本地技能文件。' })
      }
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      const principle = Object.hasOwn(dict, principleId) ? dict[principleId] : { id: principleId }
      try {
        const result = await withdrawPrincipleSkill(join(store.root, 'skills'), principle, {
          target,
          expectedHash: body?.expectedHash,
          confirmed: body?.confirmed === true,
        })
        return json(res, 200, {
          ...result,
          appliedPrincipleSkills: await readAppliedPrinciplesMap(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, { error: err.message, code: err.code || 'SKILL_HASH_CONFLICT', preview: err.preview })
        }
        throw err
      }
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

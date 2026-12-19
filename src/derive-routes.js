// src/derive-routes.js
// /dsh-xiaoyue-write-flow/derive/* 接口。host.js 在 route() 里分流到这里。
import { DERIVE_LIMITS, DERIVE_PLATFORMS, validateXhsPrompt } from './derive-shared.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { compilePersonalTemplateSnapshot } from './xhs-template-compile.js'
import { deleteDerivative, deleteXhsRun, generateDerivative, redesignXhsCard, selectXhsRun, updateDerivative } from './derive.js'

import { resolveTemplateForGeneration, touchPersonalTemplateLastUsed } from './xhs-personal-templates.js'
import { activeXhsJob } from './active-jobs.js'
import { mustFind } from './guards.js'
import { json } from './http-utils.js'
import { deriveJobSet, xhsJobMap } from './job-stores.js'
import { isNewspicJobRunning } from './wechat-jobs.js'

export function isDerivePath(path) {
  return path.startsWith('derive/')
}

export async function routeDerive(deps, req, res, path, url, helpers) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const { ok, readBody } = helpers

  const body = await readBody()
  switch (path) {
    case 'derive/generate': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (article.archivedAt) return json(res, 409, { error: '归档稿件不能派生，请先恢复。' })
      if (!DERIVE_PLATFORMS.includes(body.platform)) {
        return json(res, 400, { error: `不支持的派生平台：${body.platform}（可选：${DERIVE_PLATFORMS.join('、')}）。` })
      }
      if (body.platform !== 'xhs' && article.derivatives?.[body.platform]?.editedAt && body.confirmOverwrite !== true) {
        return json(res, 409, { error: '这份派生稿你手动改过，重新生成会覆盖。', code: 'edited' })
      }
      let designPrompt = ''
      let requestedMode = null
      let frozenTemplateSnapshot = null
      if (body.platform === 'xhs') {
        try {
          designPrompt = validateXhsPrompt(typeof body.designPrompt === 'string' ? body.designPrompt : '', {
            maxChars: DERIVE_LIMITS.xhs.designPrompt,
            label: '整套设计提示词',
            status: 400,
          })
        } catch (err) {
          return json(res, err.status || 400, { error: err.message, ...(err.code ? { code: err.code } : {}) })
        }
        const rawMode = typeof body.mode === 'string' ? body.mode.trim() : ''
        const templateId = typeof body.templateId === 'string' ? body.templateId.trim() : ''
        if (rawMode === 'personal' || templateId) {
          if (!templateId) {
            return json(res, 400, { error: '个人模板模式需要提供有效的 templateId。', code: 'invalid_template_id' })
          }
          requestedMode = 'personal'
          try {
            const resolvedTemplate = await resolveTemplateForGeneration(store.root, {
              templateId,
              templateRevision: body.templateRevision ?? null,
            })
            frozenTemplateSnapshot = compilePersonalTemplateSnapshot(resolvedTemplate)
          } catch (err) {
            return json(res, err.status || 400, {
              error: err.message,
              ...(err.code ? { code: err.code } : {}),
              ...(err.currentRevision != null ? { currentRevision: err.currentRevision } : {}),
              ...(err.template ? { template: err.template } : {}),
            })
          }
        } else if (rawMode === 'auto' || rawMode === 'kit') {
          requestedMode = rawMode
        }
      }
      const jobs = deriveJobSet(store)
      const lockKey = `${article.id}:${body.platform}`
      if (jobs.has(lockKey)) return json(res, 409, { error: '这个平台的派生正在生成，请稍候。' })
      // 确认真正开跑后才记最近使用，避免被拒的重复请求也刷新 lastUsedAt
      if (frozenTemplateSnapshot?.id) {
        await touchPersonalTemplateLastUsed(store.root, frozenTemplateSnapshot.id).catch(() => {})
      }
      const deriveScope = body.platform === 'xhs' ? 'xhs' : `derive_${body.platform}`
      const deriveLabel = body.platform === 'xhs' ? '小红书图文生成' : '一稿多发生成'
      const leaseHandle = store?.root
        ? acquireJobLeaseSync(store.root, article.id, deriveScope, { ownerId, host: hostLabel, label: deriveLabel, kind: deriveScope })
        : null

      if (body.platform === 'xhs' && body.async === true) {
        jobs.add(lockKey)
        const progressMap = xhsJobMap(store)
        const initialProgress = {
          stage: 'planning',
          totalCards: 0,
          completedCards: [],
          activeCardIndex: 0,
          message: '正在策划整套小红书笔记文案与每页版式蓝图…',
        }
        progressMap.set(article.id, initialProgress)
        const releaseAsyncXhs = () => {
          progressMap.delete(article.id)
          jobs.delete(lockKey)
          leaseHandle?.release()
        }
        try {
          await store.update(s => {
            const target = s.articles.find(a => a.id === article.id)
            if (target) {
              target.xhsError = null
              delete target.xhsCollabJob
            }
          })
        } catch (err) {
          releaseAsyncXhs()
          throw err
        }
        const run = async () => {
          try {
            await generateDerivative(ctx, store, {
              id: article.id,
              platform: 'xhs',
              variant: body.variant,
              target: typeof body.target === 'string' ? body.target : 'toutiao',
              mode: requestedMode,
              templateSnapshot: frozenTemplateSnapshot,
              designPrompt,
              referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
              confirmOverwrite: body.confirmOverwrite === true,
              progressive: true,
              onProgress: progress => {
                progressMap.set(article.id, progress)
              },
            })
            await store.update(s => {
              const target = s.articles.find(a => a.id === article.id)
              if (target) {
              target.xhsError = null
              delete target.xhsCollabJob
            }
            })
          } catch (err) {
            await store.update(s => {
              const target = s.articles.find(a => a.id === article.id)
              if (target) target.xhsError = err.message || '小红书图文生成失败，请重试。'
            }).catch(() => {})
          } finally {
            releaseAsyncXhs()
          }
        }
        void run()
        return ok()
      }

      jobs.add(lockKey)
      try {
        await generateDerivative(ctx, store, {
          id: article.id,
          platform: body.platform,
          variant: body.variant,
          mode: requestedMode,
          templateSnapshot: frozenTemplateSnapshot,
          designPrompt,
          referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
          confirmOverwrite: body.confirmOverwrite === true,
        })
      } catch (err) {
        if (err.code) return json(res, err.status || 409, { error: err.message, code: err.code })
        throw err
      } finally {
        jobs.delete(lockKey)
        leaseHandle?.release()
      }
      return ok()
    }
    case 'derive/redesign-card': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      const cardIndex = Number(body.cardIndex)
      if (!Number.isInteger(cardIndex) || cardIndex < 0) {
        return json(res, 400, { error: '无效的卡片页码。' })
      }
      let cardPrompt = ''
      try {
        cardPrompt = validateXhsPrompt(typeof body.cardPrompt === 'string' ? body.cardPrompt : '', {
          maxChars: DERIVE_LIMITS.xhs.cardPrompt,
          label: '单页重绘提示词',
          status: 400,
        })
      } catch (err) {
        return json(res, err.status || 400, { error: err.message, ...(err.code ? { code: err.code } : {}) })
      }
      const jobs = deriveJobSet(store)
      const lockKey = `${article.id}:xhs`
      if (jobs.has(lockKey)) return json(res, 409, { error: '小红书卡片正在生成或重设计，请稍候。' })
      const leaseHandle = store?.root
        ? acquireJobLeaseSync(store.root, article.id, 'xhs', { ownerId, host: hostLabel, label: '小红书卡片重设计', kind: 'xhs' })
        : null
      jobs.add(lockKey)
      try {
        await redesignXhsCard(ctx, store, {
          repairOnly: body.repairOnly === true,
          styleReferenceIndex: Number.isInteger(body.styleReferenceIndex) ? body.styleReferenceIndex : null,
          runId: typeof body.runId === 'string' ? body.runId : '',
          id: article.id,
          cardIndex,
          cardPrompt,
          referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
          baseCardHash: typeof body.baseCardHash === 'string' ? body.baseCardHash : '',
        })
      } catch (err) {
        if (err.code) return json(res, err.status || 409, { error: err.message, code: err.code })
        throw err
      } finally {
        jobs.delete(lockKey)
        leaseHandle?.release()
      }
      return ok()
    }
    case 'derive/update': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      await updateDerivative(store, { id: article.id, platform: body.platform, payload: body.payload, runId: body.runId })
      return ok()
    }
    case 'derive/delete': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      if (body.platform === 'xhs' && (deriveJobSet(store).has(`${article.id}:xhs`) || activeXhsJob(store, article.id, ownerId) || isNewspicJobRunning(store, article.id, ownerId))) {
        return json(res, 409, { error: '图卡正在生成、重设计或推送贴图，请稍候。' })
      }
      await deleteDerivative(store, { id: article.id, platform: body.platform })
      return ok()
    }
    case 'derive/xhs/select': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (deriveJobSet(store).has(`${article.id}:xhs`)) {
        return json(res, 409, { error: '小红书卡片正在生成或重设计，请稍候。' })
      }
      await selectXhsRun(store, { id: article.id, runId: body.runId })
      return ok()
    }
    case 'derive/xhs/delete-run': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (deriveJobSet(store).has(`${article.id}:xhs`) || isNewspicJobRunning(store, article.id, ownerId)) {
        return json(res, 409, { error: '图卡正在生成、重设计或推送贴图，请稍候。' })
      }
      await deleteXhsRun(store, { id: article.id, runId: body.runId })
      return ok()
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

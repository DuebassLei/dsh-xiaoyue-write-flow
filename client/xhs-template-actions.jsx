import React from 'react'
import { createPortal } from 'react-dom'
import { resolveMode } from '../src/xhs-style-kits.js'
import {
  buildCapturedTemplatePreviews,
  freezeXhsTemplateCapture,
  measureFrozenXhsDeck,
} from './xhs-template-capture.js'

function nextConfirmOperationId() {
  if (globalThis.crypto?.randomUUID) return `op_${globalThis.crypto.randomUUID()}`
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function isCollectibleXhsRun(runPayload) {
  if (!runPayload || typeof runPayload !== 'object') return false
  const cards = Array.isArray(runPayload.cards) ? runPayload.cards : []
  if (!cards.length) return false
  const mode = resolveMode(runPayload)
  return mode === 'auto' || mode === 'personal'
}

export async function runTemplateCollectFlow({
  frozen,
  measured = null,
  liveMount = null,
  collectFn,
  onSourceConflict = 'check',
  operationId = '',
  built = null,
} = {}) {
  if (!frozen) throw new Error('缺少已冻结的收藏版本')
  const activeOpId = operationId || frozen.operationId || nextConfirmOperationId()

  let prepared = built
  if (!prepared) {
    const measuredDeck = measured || await measureFrozenXhsDeck(frozen, { liveMount })
    const styleResult = measuredDeck?.layoutSelection?.styleResult
    if (styleResult && !styleResult.canCollect) {
      return {
        status: 'blocked',
        error: styleResult.blockingReason || '请先完成一张可用内页',
        styleResult,
      }
    }
    prepared = buildCapturedTemplatePreviews(frozen, measuredDeck)
  }

  const res = await collectFn({
    operationId: activeOpId,
    onSourceConflict,
    source: {
      articleId: frozen.articleId,
      runId: frozen.runId,
    },
    extraction: prepared.extraction,
    spec: prepared.spec,
    previews: prepared.previews,
  })

  if (res?.conflict === 'source_modified' || res?.outcome === 'source_modified') {
    return {
      status: 'conflict',
      conflict: 'source_modified',
      frozen,
      built: prepared,
      existing: Array.isArray(res.existing) ? res.existing : [],
    }
  }
  if (res?.created === true || res?.outcome === 'created') {
    return {
      status: 'saved',
      id: res.id || res.template?.id || '',
      template: res.template || null,
      canUndo: true,
      possibleDuplicates: res.possibleDuplicates || [],
    }
  }
  return {
    status: 'deduplicated',
    id: res?.id || res?.template?.id || '',
    template: res?.template || null,
    canUndo: false,
  }
}

export function XhsTemplateCollectButton({
  articleId,
  run,
  runOrder = 1,
  xhsRuns = [],
  activeRecord = null,
  deriveDrafts = null,
  styleSource = null,
  palette = null,
  liveMount = null,
  captureState = null,
  onCaptureState,
  onNotice,
  collectFn,
  freezeCapture = null,
  modelLabel = '',
  compact = false,
  disabled = false,
}) {
  const [scopeOpen, setScopeOpen] = React.useState(false)
  const [scopePos, setScopePos] = React.useState(null)
  const scopeTriggerRef = React.useRef(null)
  const scopePopRef = React.useRef(null)
  const payload = deriveDrafts?.[`${articleId}:xhs:${run?.id}`]?.payload ?? run?.payload ?? null
  const collectible = Boolean(run?.id && isCollectibleXhsRun(payload))

  const updateScopePos = React.useCallback(() => {
    const trigger = scopeTriggerRef.current
    if (!trigger || typeof window === 'undefined') return
    const rect = trigger.getBoundingClientRect()
    const popWidth = 288
    const margin = 12
    const left = Math.max(margin, Math.min(rect.right - popWidth, window.innerWidth - popWidth - margin))
    const top = Math.min(rect.bottom + 8, window.innerHeight - 160)
    setScopePos({ top: Math.max(margin, Math.round(top)), left: Math.round(left) })
  }, [])

  React.useEffect(() => {
    if (!scopeOpen) return undefined
    updateScopePos()
    const onPointerDown = event => {
      const target = event.target
      if (scopeTriggerRef.current?.contains(target) || scopePopRef.current?.contains(target)) return
      setScopeOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape') setScopeOpen(false)
    }
    const onReposition = () => updateScopePos()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [scopeOpen, updateScopePos])

  if (!collectible) return null

  const slotKey = `${articleId}:${run.id}`
  const inFlight = Boolean(captureState?.inFlight)
  const isSaved = captureState?.status === 'saved' || captureState?.status === 'deduplicated'
  const runTitle = `第 ${runOrder} 套 · ${run.styleLabel || '自由发挥'}`

  const handleClick = async event => {
    event?.stopPropagation?.()
    if (disabled || inFlight) return
    let frozen
    try {
      frozen = typeof freezeCapture === 'function'
        ? freezeCapture()
        : freezeXhsTemplateCapture({
          articleId,
          runId: run.id,
          xhsRuns,
          activeRecord,
          deriveDrafts,
          styleSource,
          palette,
        })
    } catch (err) {
      onNotice?.({
        type: 'error',
        articleId,
        runId: run.id,
        message: err?.message || '找不到要收藏的版本',
      })
      return
    }

    onCaptureState?.(slotKey, {
      articleId: frozen.articleId,
      runId: frozen.runId,
      operationId: frozen.operationId,
      epoch: frozen.epoch,
      inFlight: true,
      status: 'capturing',
    })

    try {
      const outcome = await runTemplateCollectFlow({
        frozen,
        liveMount,
        collectFn,
        onSourceConflict: 'check',
      })
      if (outcome.status === 'blocked') {
        onCaptureState?.(slotKey, {
          articleId: frozen.articleId,
          runId: frozen.runId,
          operationId: frozen.operationId,
          inFlight: false,
          status: 'blocked',
          error: outcome.error,
        })
        onNotice?.({
          type: 'blocked',
          articleId: frozen.articleId,
          runId: frozen.runId,
          message: outcome.error || '请先完成一张可用内页',
        })
        return
      }
      if (outcome.status === 'conflict') {
        onCaptureState?.(slotKey, {
          articleId: frozen.articleId,
          runId: frozen.runId,
          operationId: frozen.operationId,
          inFlight: false,
          status: 'conflict',
        })
        onNotice?.({
          type: 'conflict',
          articleId: frozen.articleId,
          runId: frozen.runId,
          runOrder,
          frozen: outcome.frozen,
          built: outcome.built,
          existing: outcome.existing,
          message: `第 ${runOrder} 套画面已较上次收藏变化，是否另存为新模板？`,
        })
        return
      }
      onCaptureState?.(slotKey, {
        articleId: frozen.articleId,
        runId: frozen.runId,
        operationId: frozen.operationId,
        inFlight: false,
        status: outcome.status,
        templateId: outcome.id,
      })
      onNotice?.({
        type: outcome.status,
        articleId: frozen.articleId,
        runId: frozen.runId,
        templateId: outcome.id,
        template: outcome.template,
        canUndo: outcome.canUndo === true,
        message: outcome.canUndo
          ? '已收藏到我的模板 · 本地可用'
          : '已收藏到我的模板',
      })
    } catch {
      onCaptureState?.(slotKey, {
        articleId: frozen.articleId,
        runId: frozen.runId,
        operationId: frozen.operationId,
        inFlight: false,
        status: 'error',
      })
      onNotice?.({
        type: 'error',
        articleId: frozen.articleId,
        runId: frozen.runId,
        message: '未能保存模板，请检查存储空间后重试',
      })
    }
  }

  return (
    <span className={`ws-xpt-collect-wrap ${compact ? 'is-compact' : ''}`}>
      <button
        type="button"
        className={`ws-xe-btn ws-xpt-collect-btn ${isSaved ? 'is-saved' : ''} ${compact ? 'is-compact' : ''}`}
        data-collect-run={run.id}
        disabled={disabled || inFlight}
        title={`${runTitle} · 先存到本地，再用当前 AI 提炼风格`}
        aria-label={`收藏${runTitle}为我的模板`}
        onClick={handleClick}
      >
        <span className="ws-xpt-star" aria-hidden="true">{isSaved ? '★' : '☆'}</span>
        <span>{inFlight ? '正在收藏…' : compact ? '收藏模板' : '收藏为我的模板'}</span>
      </button>
      {!compact ? (
        <button
          ref={scopeTriggerRef}
          type="button"
          className="ws-xpt-scope-trigger"
          aria-expanded={scopeOpen}
          aria-label="查看模板收藏发送范围与模型说明"
          title="先存到本地，再用当前 AI 提炼风格"
          onClick={e => {
            e.stopPropagation()
            setScopeOpen(v => !v)
          }}
        >
          ?
        </button>
      ) : null}
      {scopeOpen && typeof document !== 'undefined' ? createPortal(
        <div
          ref={scopePopRef}
          className="ws-xpt-scope-pop"
          role="note"
          style={scopePos ? { top: `${scopePos.top}px`, left: `${scopePos.left}px` } : { visibility: 'hidden' }}
        >
          <strong>先存到本地，再用当前 AI 提炼风格</strong>
          <p>当前模型：{modelLabel || '本地基础版（未配置直连模型）'}</p>
          <p>发送范围：仅脱敏后的配色、构图、样张与装饰轮廓，不含文章原文、提示词与真实截图。</p>
          <p>后台增强会触发一次额外模型调用；离线或跳过时本地基础版仍可直接复用。</p>
        </div>,
        scopeTriggerRef.current?.closest?.('.ws-root') || document.body,
      ) : null}
    </span>
  )
}

export function XhsTemplateCollectBanner({
  notice,
  onCaptureState,
  onDismiss,
  onView,
  onUndo,
  collectFn,
  onNotice,
}) {
  const [busyAction, setBusyAction] = React.useState(false)
  if (!notice) return null

  const handleSaveAsNew = async () => {
    if (busyAction || !notice.frozen || !collectFn) return
    setBusyAction(true)
    try {
      const outcome = await runTemplateCollectFlow({
        frozen: notice.frozen,
        built: notice.built,
        collectFn,
        onSourceConflict: 'create',
        operationId: nextConfirmOperationId(),
      })
      if (outcome.id) {
        // 另存成功后星标离开 conflict 状态
        onCaptureState?.(`${notice.frozen.articleId}:${notice.frozen.runId}`, {
          articleId: notice.frozen.articleId,
          runId: notice.frozen.runId,
          inFlight: false,
          status: outcome.status,
          templateId: outcome.id,
        })
      }
      onNotice?.({
        type: outcome.status,
        articleId: notice.frozen.articleId,
        runId: notice.frozen.runId,
        templateId: outcome.id,
        template: outcome.template,
        canUndo: outcome.canUndo === true,
        message: '已另存为新模板',
      })
    } catch {
      onNotice?.({
        type: 'error',
        articleId: notice.articleId,
        runId: notice.runId,
        message: '未能保存模板，请检查存储空间后重试',
      })
    } finally {
      setBusyAction(false)
    }
  }

  const handleUndo = async () => {
    if (busyAction || !notice.canUndo || !notice.templateId) return
    setBusyAction(true)
    try {
      await onUndo?.({
        id: notice.templateId,
        expectedRevision: notice.template?.revision ?? 1,
        articleId: notice.articleId,
        runId: notice.runId,
      })
      onDismiss?.()
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <div
      className={`ws-xpt-banner is-${notice.type || 'info'}`}
      role={notice.type === 'error' || notice.type === 'blocked' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span className="ws-xpt-banner-msg">{notice.message}</span>
      <span className="ws-xpt-banner-actions">
        {(notice.type === 'saved' || notice.type === 'deduplicated') && notice.templateId ? (
          <button
            type="button"
            className="ws-xe-btn is-outline"
            disabled={busyAction}
            onClick={() => onView?.(notice.templateId)}
          >
            查看
          </button>
        ) : null}
        {notice.type === 'saved' && notice.canUndo === true && notice.templateId ? (
          <button
            type="button"
            className="ws-xe-btn is-muted"
            disabled={busyAction}
            onClick={handleUndo}
          >
            撤销
          </button>
        ) : null}
        {notice.type === 'conflict' ? (
          <>
            <button
              type="button"
              className="ws-xe-btn is-primary"
              disabled={busyAction}
              onClick={handleSaveAsNew}
            >
              {busyAction ? '保存中…' : '另存新版'}
            </button>
            <button
              type="button"
              className="ws-xe-btn is-muted"
              disabled={busyAction}
              onClick={() => onDismiss?.()}
            >
              保留原模板
            </button>
          </>
        ) : null}
        <button
          type="button"
          className="ws-xpt-banner-close"
          aria-label="关闭提示"
          onClick={() => onDismiss?.()}
        >
          ×
        </button>
      </span>
    </div>
  )
}

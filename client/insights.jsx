// 复盘页：导入公众号后台导出 → 概况 / 每日阅读 / 本期文章（就地诊断）/ 写作尝试 / 整体规律 / 底部折叠。
// 只渲染导出里真有的指标；单篇阅读是导出窗口内的合计。显示名都由数据层算好，这里不引服务端模块。
import React from 'react'
import { PRIMARY_METRIC_LABELS, PRIMARY_METRICS } from '../src/review-growth/attempts.js'
import { formatMetricDelta, missingWeekDates } from '../src/review-growth/comparison.js'
import { retryPlan } from '../src/review-growth/decisions.js'
import { compareArticle, diagnoseArticle } from './article-score.js'
import { applyInsightRule, closeInsightRule, importInsights, loadInsights, matchInsightDetail, mutateGrowth, previewInsightRule, saveInsightExperiment, setInsightDetailTopic, setState, useStudio } from './state.js'
import { AnimatedNumber, SlidingTabs, scrollBehavior, useDialogClose } from './motion.jsx'
import { EXPERIMENT_RESULTS, STAGE_ACTIONS, articleVerdicts, buildGaps, experimentProgress, overviewLine, scoreFeedback } from './review-model.js'
import { ArticleList } from './review-articles.jsx'
import { GapsPanel } from './review-gaps.jsx'
import { DailyReads, SourceBar } from './review-trend.jsx'
import { Experiments, Patterns } from './review-patterns.jsx'
import { EditorialColophon, EditorialMasthead, ProofBar } from './editorial-chrome.jsx'

export { EXPERIMENT_RESULTS }

const ICONS = {
  upload: 'M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5l3.2 3.2L13 5',
}
function Icon({ name, size = 16 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>
}

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')
const formatShare = value => new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(value)
const shortDate = d => (d ? d.slice(5).replace('-', '/') : '')
const stamp = iso => (iso ? new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

// ---------- 图表（手写 SVG，不引图表库） ----------

const PLOT = { w: 720, h: 200, l: 46, r: 12, t: 14, b: 30 }
const plotW = PLOT.w - PLOT.l - PLOT.r
const plotH = PLOT.h - PLOT.t - PLOT.b
const yOf = (value, max) => PLOT.t + plotH * (1 - (max ? value / max : 0))

function Grid({ max }) {
  return [0, 0.5, 1].map(f => {
    const y = yOf(max * f, max)
    return <g key={f}>
      <line x1={PLOT.l} x2={PLOT.w - PLOT.r} y1={y} y2={y} className="ws-ins-grid" />
      <text x={PLOT.l - 6} y={y + 3} textAnchor="end" className="ws-ins-axis">{fmt(Math.round(max * f))}</text>
    </g>
  })
}

function DailyTrend({ daily, label = '每日阅读趋势' }) {
  const [activeIndex, setActiveIndex] = React.useState(null)
  const [keyboard, setKeyboard] = React.useState(false)
  if (!daily.length) return <p className="ws-muted ws-small">这个范围里没有每日数据。</p>
  const hasShares = daily.some(d => d.shares != null)
  const max = Math.max(1, ...daily.map(d => Math.max(d.reads ?? 0, hasShares ? d.shares ?? 0 : 0)))
  const n = daily.length
  const xOf = i => PLOT.l + plotW * (n > 1 ? i / (n - 1) : 0.5)
  const line = field => daily.map((d, i) => `${xOf(i)},${yOf(d[field] ?? 0, max)}`).join(' ')
  const area = `${PLOT.l},${PLOT.t + plotH} ${line('reads')} ${xOf(n - 1)},${PLOT.t + plotH}`
  const ticks = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i)
  const active = activeIndex == null ? null : daily[activeIndex]
  const fields = active ? [
    ['阅读人数', active.reads], ['分享人数', active.shares], ['收藏人数', active.favorites],
    ['跳转阅读原文人数', active.readOriginal], ['发表篇数', active.published],
  ].filter(([, value]) => value != null) : []
  const topChannels = Object.entries(active?.channels ?? {})
    .filter(([name, value]) => name !== '全部' && value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
  const activeX = active ? xOf(activeIndex) : null
  return (
    <div>
      <div className="ws-ins-trend-interactive" role="group" tabIndex={0} aria-label={`${label}，用左右方向键查看每日数据`}
        onBlur={() => { setActiveIndex(null); setKeyboard(false) }}
        onPointerLeave={() => { if (!keyboard) setActiveIndex(null) }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setActiveIndex(null); return }
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          setKeyboard(true)
          setActiveIndex(index => {
            if (event.key === 'Home') return 0
            if (event.key === 'End') return n - 1
            if (index == null) return event.key === 'ArrowLeft' ? n - 1 : 0
            return Math.max(0, Math.min(n - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)))
          })
        }}>
      <svg viewBox={`0 0 ${PLOT.w} ${PLOT.h}`} className="ws-ins-svg" aria-hidden="true">
        <Grid max={max} />
        <polygon points={area} className="ws-ins-area" />
        <polyline points={line('reads')} className="ws-ins-line" />
        {hasShares ? <polyline points={line('shares')} className="ws-ins-line is-dash" /> : null}
        {daily.map((d, i) => d.reads == null ? null : <circle key={d.date} cx={xOf(i)} cy={yOf(d.reads, max)} r="2.6" className="ws-ins-dot" />)}
        {ticks.map(i => <text key={i} x={xOf(i)} y={PLOT.h - 8} textAnchor="middle" className="ws-ins-axis">{shortDate(daily[i].date)}</text>)}
        {active ? <g className="ws-ins-trend-crosshair">
          <line x1={activeX} x2={activeX} y1={PLOT.t} y2={PLOT.t + plotH} />
          {active.reads != null ? <circle cx={activeX} cy={yOf(active.reads, max)} r="5" /> : null}
        </g> : null}
        {daily.map((day, i) => {
          const left = i === 0 ? PLOT.l : (xOf(i - 1) + xOf(i)) / 2
          const right = i === n - 1 ? PLOT.w - PLOT.r : (xOf(i) + xOf(i + 1)) / 2
          const selectDay = () => { setKeyboard(false); setActiveIndex(i) }
          return <rect key={day.date} x={left} y={PLOT.t} width={right - left} height={plotH} fill="transparent"
            onPointerEnter={selectDay} onClick={selectDay} />
        })}
      </svg>
      {active ? <div className="ws-ins-trend-tooltip" role="status" aria-live={keyboard ? 'polite' : 'off'}
        style={{ '--trend-x': `${activeX / PLOT.w * 100}%` }}>
        <strong>{active.date}</strong>
        <dl>{fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{fmt(value)}</dd></div>)}</dl>
        {topChannels.length ? <div className="ws-ins-trend-sources">
          <strong>当日主要阅读来源</strong>
          <dl>{topChannels.map(([name, reads]) => <div key={name}><dt>{name}</dt><dd>{fmt(reads)}</dd></div>)}</dl>
        </div> : null}
      </div> : null}
      </div>
      <div className="ws-ins-legend">
        <span><i className="ws-ins-key" />阅读</span>
        {hasShares ? <span><i className="ws-ins-key is-dash" />分享</span> : null}
      </div>
    </div>
  )
}

// ---------- 规则预览 ----------

function RuleDialog({ preview, pending }) {
  const modal = React.useRef(null)
  const headingId = React.useId()
  const { closing, requestClose } = useDialogClose(closeInsightRule)
  React.useEffect(() => {
    const dialog = modal.current
    dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])
  return (
    <dialog ref={modal} className={`ws-dialog ws-ins-rule-dialog${closing ? ' is-closing' : ''}`} aria-labelledby={headingId}
      onCancel={e => { e.preventDefault(); requestClose() }}
      onClick={e => { if (e.target === e.currentTarget) requestClose() }}>
      <div className="ws-dialog-head">
        <div>
          <h2 id={headingId} className="ws-dialog-title">写进 {preview.skill}.md</h2>
          <p className="ws-muted ws-small">{preview.isCopy ? '会在覆盖目录新建一份副本，内置 skill 不动。' : '会改你覆盖目录里的这份 skill。'}{preview.replaces ? '替换已有的「数据复盘规则」一节。' : '在末尾新增「数据复盘规则」一节。'}</p>
        </div>
        <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}><Icon name="close" /></button>
      </div>
      <code className="ws-ins-rule-path">{preview.path}{preview.baseHash ? ` · #${String(preview.baseHash).slice(0, 10)}` : ''}</code>
      {preview.conflictMessage ? <p className="ws-muted ws-small" role="alert">{preview.conflictMessage}</p> : null}
      <pre className="ws-ins-rule-pre">{preview.section}</pre>
      <div className="ws-dialog-foot">
        <button type="button" className="ws-review-btn" onClick={requestClose}>取消</button>
        <button type="button" className="ws-review-btn is-primary" disabled={pending === 'insights/rule-apply'} onClick={() => applyInsightRule(preview.ruleId)}>
          {pending === 'insights/rule-apply' ? '写入中…' : '确认写入'}
        </button>
      </div>
    </dialog>
  )
}

// ---------- 主视图 ----------

const RANGES = [['7', '近 7 天'], ['30', '近 30 天'], ['all', '全部']]

const OTHER_CHANGE_OPTIONS = ['题材不同', '推送位置不同', '篇幅变化', '同时改了标题']

function ExperimentCard({ experiment, source, details, drafts, experiments = [], primaryAttemptByDraft = {}, reviewDecisions = {}, pending, onSaved, reveal, initialAction, initialMetric = null }) {
  const [action, setAction] = React.useState(experiment ? experiment.action ?? '' : initialAction ?? '')
  const [draftId, setDraftId] = React.useState(experiment?.draftId ?? '')
  const [primaryMetric, setPrimaryMetric] = React.useState(experiment ? (experiment.primaryMetric ?? '') : (initialMetric ?? ''))
  const existingPrimaryId = draftId ? primaryAttemptByDraft[draftId] : null
  const existingPrimary = existingPrimaryId && existingPrimaryId !== experiment?.id
    ? experiments.find(item => item.id === existingPrimaryId)
    : null
  const sameDraftExistingPrimary = Boolean(experiment && draftId && draftId === (experiment.draftId ?? '') && existingPrimary)
  const [setPrimary, setSetPrimary] = React.useState(!sameDraftExistingPrimary)
  const [saved, setSaved] = React.useState(false)
  const [editingActual, setEditingActual] = React.useState(false)
  const [actualText, setActualText] = React.useState(experiment?.actual ?? '')
  const [decResult, setDecResult] = React.useState('repeat')
  const [decReason, setDecReason] = React.useState('')
  const [decBasis, setDecBasis] = React.useState('auto')
  const [otherChanges, setOtherChanges] = React.useState([])
  const [showLiveOnStale, setShowLiveOnStale] = React.useState(false)
  const [retryDraft, setRetryDraft] = React.useState(null)
  const [retryBaseline, setRetryBaseline] = React.useState('original')
  const [retryTargetId, setRetryTargetId] = React.useState('')
  const [retryAction, setRetryAction] = React.useState('')
  const requestIdRef = React.useRef(!experiment ? `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}` : null)
  const decReqIdRef = React.useRef(`dec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`)
  const retryReqIdRef = React.useRef(null)
  const cardRef = React.useRef(null)
  const actionRef = React.useRef(null)
  React.useEffect(() => {
    setSetPrimary(!sameDraftExistingPrimary)
  }, [experiment?.id, experiment?.draftId, draftId, existingPrimaryId, sameDraftExistingPrimary])
  React.useEffect(() => {
    if (!editingActual) setActualText(experiment?.actual ?? '')
  }, [experiment?.id, experiment?.actual, editingActual])
  React.useEffect(() => {
    if (experiment && !reveal) return
    const frame = requestAnimationFrame(() => {
      cardRef.current?.scrollIntoView({ block: 'nearest' })
      if (!experiment) actionRef.current?.focus({ preventScroll: true })
      else cardRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [experiment?.id, reveal])
  const progress = experimentProgress({ experiment, draftId, source, details, drafts })
  const { savedDraft, sourceWindow, next, status, targetDetail, ambiguousTargets, comparisons, comparable } = progress
  const activeDecision = experiment?.activeDecisionId ? reviewDecisions[experiment.activeDecisionId] ?? null : null
  const clean = action.trim()
  const primaryChanged = Boolean(sameDraftExistingPrimary && setPrimary)
  const dirty = clean !== experiment?.action
    || draftId !== (experiment?.draftId ?? '')
    || (primaryMetric || null) !== (experiment?.primaryMetric ?? null)
    || primaryChanged
  const save = async result => {
    const nextResult = result !== undefined ? result : (experiment?.result ?? null)
    if (await saveInsightExperiment({
      id: experiment?.id,
      requestId: !experiment ? requestIdRef.current : undefined,
      sourceKey: source?.key,
      sourceArticleKey: source?.sourceArticleKey,
      action: clean,
      draftId: draftId || null,
      primaryMetric: primaryMetric || null,
      setPrimary: existingPrimary ? setPrimary : undefined,
      result: nextResult,
    })) {
      setSaved(true)
      onSaved?.()
    }
  }
  const submitAdoption = async (nextAdoption, nextActual = '') => {
    const ok = await mutateGrowth('attempt.use', {
      id: experiment.id,
      draftId: experiment.draftId,
      adoption: nextAdoption,
      actual: nextActual,
      expectedRevision: experiment.revision ?? 0,
    })
    if (ok) setEditingActual(false)
  }
  const toggleOtherChange = label => setOtherChanges(prev => (
    prev.includes(label) ? prev.filter(item => item !== label) : [...prev, label]
  ))
  const submitDecision = async event => {
    event.preventDefault()
    const effectiveBasis = decBasis === 'self' || !comparable || !experiment?.primaryMetric ? 'self' : 'data'
    const ok = await mutateGrowth('decision.save', {
      experimentId: experiment.id,
      result: decResult,
      reason: decReason,
      basis: effectiveBasis,
      otherChanges,
      expectedRevision: experiment.revision ?? 0,
      previousId: experiment.activeDecisionId ?? null,
      requestId: decReqIdRef.current,
      expectedPrimaryMetric: experiment.primaryMetric ?? null,
      expectedSourceVersion: progress.source?.importedAt ?? null,
      expectedTargetVersion: targetDetail?.importedAt ?? null,
    })
    if (ok) {
      setDecReason('')
      setOtherChanges([])
      setShowLiveOnStale(false)
      decReqIdRef.current = `dec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    }
  }
  const reopenDecision = async () => {
    await mutateGrowth('decision.reopen', {
      experimentId: experiment.id,
      expectedRevision: experiment.revision ?? 0,
    })
  }
  const openRetry = () => {
    const plan = retryPlan(experiment)
    setRetryDraft(plan)
    setRetryAction(plan.action)
    setRetryBaseline('original')
    setRetryTargetId('')
    retryReqIdRef.current = `retry_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  }
  const submitRetry = async event => {
    event.preventDefault()
    if (!retryDraft || !retryAction.trim() || !retryTargetId) return
    const usePrevTarget = retryBaseline === 'previousTarget' && next?.detail
    const ok = await saveInsightExperiment({
      requestId: retryReqIdRef.current ?? undefined,
      previousExperimentId: retryDraft.previousExperimentId,
      sourceKey: usePrevTarget ? next.detail.key : (progress.source?.key ?? experiment.sourceKey ?? undefined),
      sourceArticleKey: usePrevTarget ? undefined : (experiment.sourceArticleKey ?? undefined),
      part: retryDraft.part || undefined,
      action: retryAction.trim(),
      primaryMetric: retryDraft.primaryMetric ?? null,
      draftId: retryTargetId,
    })
    if (ok) {
      setRetryDraft(null)
      retryReqIdRef.current = null
    }
  }
  const ratio = value => value == null ? '—' : `${(value * 100).toFixed(2)}%`
  const formatSnapVal = (id, val) => {
    if (val == null || !Number.isFinite(val)) return '—'
    if (id === 'duration') return `${fmt(Math.round(val))} 秒`
    return ratio(val)
  }
  const snapshotRows = ['completion', 'openRate', 'duration']
    .map(id => {
      const cmp = comparisons?.[id]
      if (!cmp || (cmp.before == null && cmp.after == null)) return null
      const isPrimary = experiment?.primaryMetric === id
      const frozenMatch = activeDecision?.stale && !showLiveOnStale && activeDecision.pair?.basis === 'snapshot' && activeDecision.pair?.metric === id
        ? activeDecision.pair
        : null
      const before = frozenMatch ? frozenMatch.before : cmp.before
      const after = frozenMatch ? frozenMatch.after : cmp.after
      const delta = frozenMatch ? frozenMatch.delta : cmp.delta
      const srcAge = frozenMatch ? frozenMatch.sourceAgeDays : cmp.sourceAgeDays
      const tgtAge = frozenMatch ? frozenMatch.targetAgeDays : cmp.targetAgeDays
      const ageLabel = Number.isInteger(srcAge) || Number.isInteger(tgtAge)
        ? `原稿第 ${srcAge ?? '?'} 天快照 vs 新稿第 ${tgtAge ?? '?'} 天快照`
        : '单篇明细快照'
      return {
        id,
        label: `${PRIMARY_METRIC_LABELS[id]}${isPrimary ? ' · 主要' : ' · 快照'}`,
        before: formatSnapVal(id, before),
        after: formatSnapVal(id, after),
        delta: delta != null ? `${formatMetricDelta(id, delta)}（参考）` : (cmp.reason || '暂不算差值'),
        ageLabel,
        isPrimary,
      }
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
  const missInfo = missingWeekDates(progress.source, targetDetail)
  const retryDraftOptions = drafts.filter(d => d && !d.publishedAt && !d.archived && !d.matchedKey && d.id !== experiment?.draftId && d.id !== source?.draftId)
  const displaySourceWin = activeDecision?.stale && !showLiveOnStale && activeDecision.sourceWindow
    ? activeDecision.sourceWindow
    : sourceWindow
  const displayTargetWin = activeDecision?.stale && !showLiveOnStale && activeDecision.targetWindow
    ? activeDecision.targetWindow
    : next?.score ?? null
  const comparisonRows = displaySourceWin && displayTargetWin
    ? [
      {
        id: 'reads7',
        label: `首七天阅读${experiment?.primaryMetric === 'reads7' ? ' · 主要' : ' · 背景'}`,
        before: fmt(displaySourceWin.reads),
        after: fmt(displayTargetWin.reads),
        delta: formatMetricDelta('reads7', displayTargetWin.reads - displaySourceWin.reads),
        isPrimary: experiment?.primaryMetric === 'reads7',
      },
      {
        id: 'shareRate',
        label: `分享比例${experiment?.primaryMetric === 'shareRate' ? ' · 主要' : ' · 辅助'}`,
        before: ratio(displaySourceWin.shareRate),
        after: ratio(displayTargetWin.shareRate),
        delta: displaySourceWin.shareRate == null || displayTargetWin.shareRate == null
          ? '—'
          : formatMetricDelta('shareRate', displayTargetWin.shareRate - displaySourceWin.shareRate),
        isPrimary: experiment?.primaryMetric === 'shareRate',
      },
    ].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
    : []
  return <div className="ws-ins-experiment" ref={cardRef} tabIndex={-1}>
    {experiment ? <div className="ws-ins-block-head"><strong>已记录的尝试</strong><span className="ws-ins-highlight-label">{status}</span></div>
      : <p className="ws-muted ws-small">先记下一个具体改法。关联新稿并补齐两篇的单篇明细后，可对比首周阅读与分享。</p>}
    <form onSubmit={event => { event.preventDefault(); void save(experiment?.result ?? null) }}>
      <label>下一篇试什么 <textarea ref={actionRef} rows={2} maxLength={300} required value={action} disabled={Boolean(experiment?.activeDecisionId)}
        placeholder="例如：同类实测的首屏先放结果截图，把背景放到后面" onChange={event => setAction(event.target.value)} /></label>
      <label>主要观察指标 <select value={primaryMetric} disabled={Boolean(experiment?.activeDecisionId)} onChange={event => setPrimaryMetric(event.target.value)}>
        <option value="">暂不指定</option>
        {PRIMARY_METRICS.map(id => <option key={id} value={id}>{PRIMARY_METRIC_LABELS[id]}</option>)}
      </select></label>
      <label>关联下一篇稿件 <select value={draftId} disabled={Boolean(experiment?.activeDecisionId)} onChange={event => setDraftId(event.target.value)}>
        <option value="">稍后关联</option>
        {draftId && !savedDraft ? <option value={draftId} disabled>稿件已不可用</option> : null}
        {drafts.filter(draft => draft.id !== source?.draftId).map(draft => <option key={draft.id} value={draft.id}>{draft.title}</option>)}
      </select></label>
      {experiment?.activeDecisionId ? (
        <p className="ws-muted ws-small">这条尝试已有生效判断；如需修改改法、指标或关联稿件，请先点下方「重新打开判断」。</p>
      ) : null}
      {existingPrimary ? (
        <fieldset className="ws-ins-primary-choice">
          <legend className="ws-muted ws-small">这篇稿已有重点尝试「{existingPrimary.action.slice(0, 32)}{existingPrimary.action.length > 32 ? '…' : ''}」</legend>
          <label><input type="radio" name={`pri-${experiment?.id ?? 'new'}`} checked={!setPrimary} onChange={() => setSetPrimary(false)} /> 保留原计划为主，本条并存</label>
          <label><input type="radio" name={`pri-${experiment?.id ?? 'new'}`} checked={setPrimary} onChange={() => setSetPrimary(true)} /> 改为本次重点（原计划保留）</label>
        </fieldset>
      ) : null}
      <div className="ws-review-diag-actions">
        <button className="ws-review-btn" type="submit" disabled={Boolean(pending) || !clean || !dirty || Boolean(draftId && !savedDraft)}>{experiment ? '保存修改' : '保存这条尝试'}</button>
        {sameDraftExistingPrimary ? (
          <button
            type="button"
            className="ws-link"
            disabled={Boolean(pending)}
            onClick={() => void mutateGrowth('attempt.setPrimary', { draftId: experiment.draftId, attemptId: experiment.id })}
          >
            直接设为本篇重点
          </button>
        ) : null}
      </div>
    </form>
    {saved && !dirty ? <p className="ws-muted ws-small" role="status">已保存到复盘首页的「写作尝试」。</p> : null}
    {experiment && experiment.draftId && !experiment.result && !dirty ? (
      <div className="ws-ins-adoption-wrap">
        <div className="ws-ins-adoption-row">
          <span className="ws-muted ws-small">
            采用状态：{experiment.adoption === 'used' ? `已采用${experiment.actual ? `（${experiment.actual}）` : ''}` : experiment.adoption === 'skipped' ? '本次没试' : '尚未确认'}
          </span>
          <div className="ws-review-diag-actions">
            {experiment.adoption !== 'used' ? <>
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => void submitAdoption('used', experiment.actual ?? '')}>我已采用</button>
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => { if (!editingActual) setActualText(experiment.actual ?? ''); setEditingActual(v => !v) }}>实际有变</button>
            </> : (
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => { if (!editingActual) setActualText(experiment.actual ?? ''); setEditingActual(v => !v) }}>改实际做法</button>
            )}
            {experiment.adoption !== 'skipped' ? (
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => void submitAdoption('skipped', '')}>本次没试</button>
            ) : null}
            {experiment.adoption === 'used' || experiment.adoption === 'skipped' ? (
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => void submitAdoption('pending', '')}>撤销</button>
            ) : null}
          </div>
        </div>
        {editingActual ? (
          <form className="ws-ctx-actual-form" onSubmit={e => { e.preventDefault(); void submitAdoption('used', actualText) }}>
            <input
              type="text"
              maxLength={300}
              value={actualText}
              disabled={Boolean(pending)}
              placeholder="写一句本篇实际怎么改的（可选）"
              onChange={e => setActualText(e.target.value)}
            />
            <button type="submit" className="ws-link" disabled={Boolean(pending)}>确认采用</button>
            <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => setEditingActual(false)}>取消</button>
          </form>
        ) : null}
      </div>
    ) : null}
    {experiment && !dirty ? <>
      <div className="ws-ins-decision-box">
        <div className="ws-ins-plan-summary">
          <p className="ws-small"><strong>计划改法：</strong>{experiment.action}</p>
          {experiment.adoption === 'used' ? (
            <p className="ws-small"><strong>实际改动：</strong>{experiment.actual || '按原计划执行'}</p>
          ) : null}
          {experiment.primaryMetric ? (
            <p className="ws-muted ws-small">主观察指标：{PRIMARY_METRIC_LABELS[experiment.primaryMetric] ?? experiment.primaryMetric}</p>
          ) : null}
        </div>
        {comparisonRows.length || snapshotRows.length ? <>
          {comparisonRows.length ? <>
            <p className="ws-muted ws-small">
              <strong>首七天同口径</strong>：两篇均按发表日及其后 6 个自然日比较。分享比例为分享日累计 ÷ 阅读日累计。单篇变化仅作对照参考，不直接等同于因果。
            </p>
            <table className="ws-ins-compare-table">
              <thead><tr><th scope="col">指标（首七天同口径）</th><th scope="col">原稿</th><th scope="col">新稿</th><th scope="col">变化</th></tr></thead>
              <tbody>
                {comparisonRows.map(row => (
                  <tr key={row.id} className={row.isPrimary ? 'is-primary' : ''}>
                    <th scope="row">{row.label}</th>
                    <td data-label="原稿">{row.before}</td>
                    <td data-label="新稿">{row.after}</td>
                    <td data-label="变化">{row.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </> : null}
          {snapshotRows.length ? <>
            <p className="ws-muted ws-small">
              <strong>单篇明细快照</strong>（非首七天切分，{snapshotRows[0].ageLabel}；两篇均满 7 天且日龄相差 ≤ 3 天才显示参考差值）：
            </p>
            <table className="ws-ins-compare-table">
              <thead><tr><th scope="col">指标（单篇快照）</th><th scope="col">原稿</th><th scope="col">新稿</th><th scope="col">变化 / 口径说明</th></tr></thead>
              <tbody>
                {snapshotRows.map(row => (
                  <tr key={row.id} className={row.isPrimary ? 'is-primary' : ''}>
                    <th scope="row">{row.label}</th>
                    <td data-label="原稿">{row.before}</td>
                    <td data-label="新稿">{row.after}</td>
                    <td data-label="变化">{row.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </> : null}
        </> : (
          <p className="ws-muted ws-small">
            {!savedDraft
              ? (experiment.draftId ? '原关联稿已删除，请重新关联。' : '等待关联下一篇稿件。')
              : ambiguousTargets.length
                ? `同一稿件匹配到 ${ambiguousTargets.length} 份不同发表明细，请先在单篇明细中确认唯一关联。`
                : (missInfo.reason ? `暂不能做首七天同口径对照：${missInfo.reason}。` : '等待新稿发表并补齐首七天单篇明细。')}
          </p>
        )}

        {experiment.decisionConflict ? (
          <p className="ws-muted ws-small" role="alert">检测到双端分别保存了不同判断，请先点击「重新打开判断」确认最终采用哪一条。</p>
        ) : null}

        {experiment.result ? (
          <div className="ws-ins-decision-frozen">
            <div className="ws-ins-block-head">
              <strong>作者判断：{EXPERIMENT_RESULTS[experiment.result] ?? experiment.result}</strong>
              <span className="ws-muted ws-small">{activeDecision?.basis === 'data' ? '依据首七天同口径数据' : '作者自评'}</span>
            </div>
            {activeDecision?.reason ? <p className="ws-small">{activeDecision.reason}</p> : null}
            {activeDecision?.otherChanges?.length ? (
              <p className="ws-muted ws-small">其他同时变化：{activeDecision.otherChanges.join('、')}</p>
            ) : null}
            {activeDecision?.stale ? (
              <div className="ws-review-diag-actions">
                <span className="ws-muted ws-small">数据已更新，当前显示{showLiveOnStale ? '最新数据' : '判断时冻结快照'}</span>
                <button type="button" className="ws-link" onClick={() => setShowLiveOnStale(v => !v)}>
                  {showLiveOnStale ? '切回判断时快照' : '查看最新数值'}
                </button>
              </div>
            ) : null}
            <div className="ws-review-diag-actions">
              <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => void reopenDecision()}>重新打开判断</button>
              {experiment.result === 'repeat' && !retryDraft ? (
                <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={openRetry}>再试一次</button>
              ) : null}
            </div>
            {retryDraft ? (
              <form className="ws-ins-retry-draft" onSubmit={submitRetry}>
                <strong>发起下一次尝试（确认后才保存）</strong>
                <label>沿用的改法
                  <textarea rows={2} maxLength={300} required value={retryAction} onChange={e => setRetryAction(e.target.value)} />
                </label>
                <fieldset className="ws-ins-primary-choice">
                  <legend className="ws-muted ws-small">选择对照基线（必选）</legend>
                  <label><input type="radio" name={`retry-base-${experiment.id}`} checked={retryBaseline === 'original'} onChange={() => setRetryBaseline('original')} /> 沿用原始基线稿</label>
                  {next?.detail ? (
                    <label><input type="radio" name={`retry-base-${experiment.id}`} checked={retryBaseline === 'previousTarget'} onChange={() => setRetryBaseline('previousTarget')} /> 以上一篇新稿《{next.detail.title}》为新基线</label>
                  ) : null}
                </fieldset>
                <label>选择新的目标稿件（必选）
                  <select required value={retryTargetId} onChange={e => setRetryTargetId(e.target.value)}>
                    <option value="">请选择一篇未发表新稿…</option>
                    {retryDraftOptions.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                  </select>
                </label>
                <div className="ws-review-diag-actions">
                  <button type="submit" className="ws-review-btn" disabled={Boolean(pending) || !retryAction.trim() || !retryTargetId}>确认发起再试</button>
                  <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => { setRetryDraft(null); retryReqIdRef.current = null }}>取消</button>
                </div>
              </form>
            ) : null}
          </div>
        ) : experiment.adoption === 'used' ? (
          <form className="ws-ins-decision-form" onSubmit={submitDecision}>
            <div className="ws-ins-block-head">
              <strong>记录本次判断</strong>
              <span className="ws-muted ws-small">
                {comparable && experiment.primaryMetric ? '支持首七天数据冻结或作者自评' : '当前仅保存为作者自评，不伪造数据差值'}
              </span>
            </div>
            <div className="ws-review-diag-actions" role="radiogroup" aria-label="判断结论">
              {Object.entries(EXPERIMENT_RESULTS).map(([id, label]) => (
                <label key={id} className="ws-small">
                  <input type="radio" name={`dec-${experiment.id}`} checked={decResult === id} onChange={() => setDecResult(id)} /> {label}
                </label>
              ))}
            </div>
            <div className="ws-ins-other-changes">
              <span className="ws-muted ws-small">其他同时变动（可选）：</span>
              {OTHER_CHANGE_OPTIONS.map(opt => (
                <label key={opt} className="ws-small">
                  <input type="checkbox" checked={otherChanges.includes(opt)} onChange={() => toggleOtherChange(opt)} /> {opt}
                </label>
              ))}
            </div>
            {comparable && experiment.primaryMetric ? (
              <label className="ws-small">
                <input type="checkbox" checked={decBasis === 'self'} onChange={e => setDecBasis(e.target.checked ? 'self' : 'auto')} /> 仅记录作者自评（不绑定当前数值）
              </label>
            ) : null}
            <label>判断理由（可选，最多 500 字）
              <textarea rows={2} maxLength={500} value={decReason} disabled={Boolean(pending)}
                placeholder="例如：虽然阅读高了，但同时改了标题，下一篇单独再试一次" onChange={e => setDecReason(e.target.value)} />
            </label>
            <button type="submit" className="ws-review-btn" disabled={Boolean(pending)}>保存判断</button>
          </form>
        ) : null}
      </div>
    </> : null}
  </div>
}

function Scorecard({ detail, details, drafts, experiments, primaryAttemptByDraft = {}, reviewDecisions = {}, pending, initialPeer, initialExperiment }) {
  const [days, setDays] = React.useState(7)
  const [topic, setTopic] = React.useState(detail.topic ?? '')
  const [peerKey, setPeerKey] = React.useState(initialPeer ?? '')
  const [recording, setRecording] = React.useState(false)
  const [justSaved, setJustSaved] = React.useState(false)
  const savedExperiments = experiments.filter(item => item.sourceKey === detail.key)
  const { current, peers, readsMedian, shareMedian, shareCount } = compareArticle(detail, details, days)
  const peer = peers.find(row => row.item.key === peerKey)
  const percent = value => value == null ? '—' : `${(value * 100).toFixed(2)}%`
  const readsSign = readsMedian == null || current?.reads == null ? 0 : Math.sign(current.reads - readsMedian)
  const shareSign = shareMedian == null || current?.shareRate == null ? 0 : Math.sign(current.shareRate - shareMedian)
  const feedback = scoreFeedback(readsSign, shareSign)
  const column = (item, score) => <>
    <strong>{item.title}</strong>
    <p>阅读日累计 {fmt(score.reads)} · 分享比例 {percent(score.shareRate)}</p>
    {item.draftContext ? <p className="ws-muted ws-small">{[item.draftContext.hook, item.draftContext.banner, item.draftContext.skin].filter(Boolean).join(' · ')}</p> : null}
    {item.draftContext?.opening ? <blockquote>{item.draftContext.opening}</blockquote> : <p className="ws-muted ws-small">关联稿件后可查看开头。</p>}
  </>
  return <div className="ws-ins-score">
    <form onSubmit={event => { event.preventDefault(); void setInsightDetailTopic(detail.key, topic) }}>
      <label>题材 <input value={topic} maxLength={40} placeholder="例如：微信聊天记录实测" onChange={event => setTopic(event.target.value)} /></label>
      <button type="submit" className="ws-review-btn" disabled={Boolean(pending) || topic.trim() === (detail.topic ?? '')}>保存题材</button>
    </form>
    <p className="ws-muted ws-small">给同类文章填同一个题材。首日按发表当天计算，7 天含发表当天。阅读日累计可能重复计入跨天读者。</p>
    <SlidingTabs activeKey={days} className="ws-tabs" role="group" aria-label="发表后观察窗">
      {[[1, '发表首日'], [7, '发表后 7 天']].map(([value, label]) =>
        <button type="button" key={value} aria-pressed={days === value} className={days === value ? 'is-on' : ''} onClick={() => setDays(value)}>{label}</button>)}
    </SlidingTabs>
    {!current ? <p className="ws-muted">{detail.publishedAt ? '这份明细缺少观察窗内完整的「全部」渠道阅读数据。' : '请先关联趋势卡片，获取发表日期。'}</p> : <>
      <table>
        <thead><tr><th scope="col">指标</th><th scope="col">本篇</th><th scope="col">同类中位数</th></tr></thead>
        <tbody>
          <tr><th scope="row">阅读日累计</th><td>{fmt(current.reads)}</td><td>{readsMedian == null ? '—' : fmt(readsMedian)}</td></tr>
          <tr><th scope="row">分享日累计 ÷ 阅读日累计</th><td>{percent(current.shareRate)}</td><td>{percent(shareMedian)}</td></tr>
        </tbody>
      </table>
      <p className="ws-muted ws-small">同类有效样本 {peers.length} 篇（分享比例 {shareCount} 篇），每项至少 3 篇才显示中位数。</p>
      {readsMedian != null ? <p className="ws-ins-score-feedback"><strong>下一篇可以试</strong> {feedback}</p> : null}
      {peers.length ? <label>对照同类文章 <select value={peerKey} onChange={event => setPeerKey(event.target.value)}>
        <option value="">选择一篇</option>
        {peers.map(row => <option key={row.item.key} value={row.item.key}>{row.item.title} · {fmt(row.score.reads)} 阅读日累计</option>)}
      </select></label> : null}
      {peer ? <><p className="ws-muted ws-small">开头和写法标签来自当前稿件记录。</p>
        <div className="ws-ins-score-compare"><div>{column(detail, current)}</div><div>{column(peer.item, peer.score)}</div></div></> : null}
    </>}
    <button type="button" className="ws-review-btn ws-ins-record-experiment" aria-expanded={recording} onClick={() => setRecording(!recording)}>
      {recording ? '收起记录表单' : '记录下次尝试'}
    </button>
    {recording ? <ExperimentCard source={detail} details={details} drafts={drafts} experiments={experiments} primaryAttemptByDraft={primaryAttemptByDraft} reviewDecisions={reviewDecisions} pending={pending} onSaved={() => {
      setRecording(false)
      setJustSaved(true)
    }} /> : null}
    {justSaved ? <p className="ws-muted ws-small" role="status">已记录。下次可从复盘首页「写作尝试」打开。</p> : null}
    {savedExperiments.map((experiment, index) => (
      <ExperimentCard key={experiment.id} experiment={experiment} source={detail} details={details} drafts={drafts} experiments={experiments} primaryAttemptByDraft={primaryAttemptByDraft} reviewDecisions={reviewDecisions} pending={pending}
        reveal={justSaved ? index === 0 : initialExperiment === experiment.id} />
    ))}
  </div>
}

function ArticleDiagnosis({ detail }) {
  const data = diagnoseArticle(detail)
  const stages = [
    {
      title: '触达与打开', source: '单篇明细 · 阅读转化',
      metrics: [
        ['公众号消息打开比例', data.openRate == null ? null : formatShare(data.openRate)],
        ['公众号消息阅读人数', data.opened], ['送达人数', data.delivered],
      ],
      note: data.openRate == null ? '有效的送达人数和消息阅读人数齐全时可计算打开比例。' : '计算口径为公众号消息阅读人数 ÷ 送达人数。',
      action: data.openRate == null ? null : STAGE_ACTIONS.open,
    },
    {
      title: '读下去', source: '单篇明细 · 数据概况',
      metrics: [['完读率', data.completion == null ? null : formatShare(data.completion)],
        ['平均停留时长', data.duration == null ? null : `${fmt(data.duration)} 秒`]],
      action: STAGE_ACTIONS.read,
    },
    {
      title: '分享与关注', source: '单篇明细 · 数据概况',
      metrics: [['阅读人数', data.reads], ['分享人数', data.shares], ['新增关注人数', data.follows]],
      action: STAGE_ACTIONS.share,
    },
  ]
  return <div className="ws-ins-diagnosis">
    <p className="ws-muted ws-small">以下指标按单篇导出表各区块的汇总口径展示。表内未单独标明汇总日期。</p>
    {stages.map(stage => {
      const available = stage.metrics.filter(([, value]) => value != null)
      return <section key={stage.title}>
        <div className="ws-ins-block-head"><h3>{stage.title}</h3><span className="ws-muted ws-small">{stage.source}</span></div>
        {available.length ? <dl className="ws-ins-detail-metrics">{available.map(([name, value]) =>
          <div key={name}><dt>{name}</dt><dd>{typeof value === 'number' ? fmt(value) : value}</dd></div>)}</dl>
          : <p className="ws-muted ws-small">这份明细缺少该环节的数据。</p>}
        {stage.note ? <p className="ws-muted ws-small">{stage.note}</p> : null}
        {stage.title === '触达与打开' && data.topChannel && detail.window ? <p className="ws-muted ws-small">
          趋势明细 {detail.window.from} 至 {detail.window.to}，阅读日累计最多的渠道是「{data.topChannel[0]}」（{fmt(data.topChannel[1])}）。
        </p> : null}
        {available.length && stage.action ? <p className="ws-ins-diagnosis-action">{stage.action}</p> : null}
      </section>
    })}
  </div>
}

function DetailDialog({ detail, details, drafts, experiments, primaryAttemptByDraft = {}, reviewDecisions = {}, targets, pending, initialSection, initialPeer, initialExperiment, onClose }) {
  const modal = React.useRef(null)
  const heading = React.useId()
  const [channel, setChannel] = React.useState(null)
  const [section, setSection] = React.useState(initialSection === 'score' ? 'score' : 'overview')
  const [audienceIndex, setAudienceIndex] = React.useState(0)
  const [showLink, setShowLink] = React.useState(initialSection === 'link')
  const sections = [
    ['overview', '概况'],
    ['score', '成绩单'],
    ['diagnosis', '诊断'],
    ...(detail.window ? [['trend', '阅读趋势']] : []),
    ...(detail.conversion.length ? [['conversion', '阅读转化']] : []),
    ...(detail.audience.length ? [['audience', '受众分布']] : []),
  ]
  const audience = detail.audience[audienceIndex]
  const channels = [...new Set(detail.daily.map(row => row.channel))]
  const selected = channel ?? (channels.includes('全部') ? '全部' : channels[0])
  const { closing, requestClose } = useDialogClose(onClose)
  React.useEffect(() => {
    const dialog = modal.current
    dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])
  const metrics = items => <dl className="ws-ins-detail-metrics">{items.map(({ label, value }) =>
    <div key={label}><dt>{label}</dt><dd>{label === '完读率' ? (value * 100).toFixed(2) + '%' : fmt(value)}</dd></div>)}</dl>
  return <dialog ref={modal} className={`ws-dialog ws-ins-rule-dialog ws-ins-detail${closing ? ' is-closing' : ''}`} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); requestClose() }}
    onClick={event => { if (event.target === event.currentTarget) requestClose() }}>
    <div className="ws-dialog-head">
      <h2 className="ws-dialog-title" id={heading}>{detail.title}</h2>
      <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}><Icon name="close" /></button>
    </div>
    <div className="ws-ins-detail-meta">
      <span className="ws-muted ws-small" title={detail.fileName}>{detail.window ? `趋势日期 ${detail.window.from} 至 ${detail.window.to}` : '单篇明细'}</span>
      {targets.length ? <button type="button" className="ws-link" aria-expanded={showLink} onClick={() => setShowLink(!showLink)}>{detail.articleKey ? '已关联趋势卡片' : '关联趋势卡片'}</button> : null}
    </div>
    {showLink ? <label className="ws-ins-detail-link-field">关联后可从趋势卡片打开这份报告。
      <select aria-label="对应趋势卡片" disabled={Boolean(pending)} value={detail.manual ? detail.articleKey ?? '' : 'auto'}
      onChange={event => matchInsightDetail(detail.key, event.target.value || null)}>
      <option value="auto">{detail.articleKey && !detail.manual ? '自动匹配 · 已匹配' : '按标题自动匹配'}</option>
      <option value="">单独查看</option>
      {targets.map(row => <option value={row.key} key={row.key}>{row.publishedAt} · {row.title}</option>)}
    </select></label> : null}
    <SlidingTabs activeKey={section} className="ws-tabs ws-ins-detail-tabs" role="group" aria-label="明细栏目">
      {sections.map(([id, label]) => <button type="button" key={id} className={section === id ? 'is-on' : ''} aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>)}
    </SlidingTabs>
    <div className="ws-ins-detail-body ws-view-enter" key={section}>
    {section === 'overview' ? metrics(detail.metrics) : null}
    {section === 'diagnosis' ? <ArticleDiagnosis detail={detail} /> : null}
    {section === 'score' ? <Scorecard detail={detail} details={details} drafts={drafts} experiments={experiments} primaryAttemptByDraft={primaryAttemptByDraft} reviewDecisions={reviewDecisions} pending={pending} initialPeer={initialPeer} initialExperiment={initialExperiment} /> : null}
    {section === 'trend' ? <>
      <div className="ws-ins-block-head"><h3>每日阅读与分享</h3><label>渠道 <select value={selected} onChange={event => setChannel(event.target.value)}>
        {channels.map(name => <option key={name}>{name}</option>)}</select></label></div>
      <DailyTrend key={selected} label="单篇每日阅读与分享趋势" daily={detail.daily.filter(row => row.channel === selected)} />
    </> : null}
    {section === 'conversion' ? metrics(detail.conversion) : null}
    {section === 'audience' && audience ? <>
      <label>受众维度 <select value={audienceIndex} onChange={event => setAudienceIndex(Number(event.target.value))}>
        {detail.audience.map((table, i) => <option value={i} key={table.name}>{table.name}</option>)}
      </select></label>
      <table><thead><tr>{audience.headings.map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead>
        <tbody>{audience.rows.map((row, i) => <tr key={i}>{audience.headings.map((_, j) => <td key={j}>{row[j]}</td>)}</tr>)}</tbody>
      </table>
    </> : null}
    </div>
  </dialog>
}

export function InsightsView() {
  const insights = useStudio(s => s.insights)
  const insightsError = useStudio(s => s.insightsError)
  const loadingRange = useStudio(s => s.insightsLoading)
  const failedRange = useStudio(s => s.insightsFailedRange)
  const rangeLabel = id => RANGES.find(([key]) => key === id)?.[1] ?? '全部'
  const range = useStudio(s => s.insightsRange)
  const pending = useStudio(s => s.pending)
  const preview = useStudio(s => s.insightsRulePreview)
  const [sort, setSort] = React.useState('reads')
  const [filter, setFilter] = React.useState(null)
  const [status, setStatus] = React.useState('all')
  const [openKey, setOpenKey] = React.useState(null)
  const [detailView, setDetailView] = React.useState(null)
  const [focusedExperimentId, setFocusedExperimentId] = React.useState(null)
  const returnViewRef = React.useRef(null)
  const openDetail = (key, section, peer, experiment) => {
    returnViewRef.current = {
      range,
      openKey,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      focusEl: typeof document !== 'undefined' ? document.activeElement : null,
    }
    setDetailView({ key, section, peer, experiment })
  }
  const closeDetail = () => {
    setDetailView(null)
    const saved = returnViewRef.current
    returnViewRef.current = null
    if (!saved) return
    setOpenKey(saved.openKey)
    requestAnimationFrame(() => {
      if (typeof window !== 'undefined' && Number.isFinite(saved.scrollY)) {
        window.scrollTo({ top: saved.scrollY, behavior: 'auto' })
      }
      if (saved.focusEl && typeof saved.focusEl.focus === 'function' && saved.focusEl.isConnected) {
        saved.focusEl.focus({ preventScroll: true })
      }
    })
  }
  const fileRef = React.useRef(null)
  React.useEffect(() => { loadInsights() }, [])
  // 今日台留下的一次性信标：等复盘数据到位后再打开明细；若来源明细缺失，则展开列表里对应的尝试。
  const insightsOpen = useStudio(s => s.insightsOpen)
  React.useEffect(() => {
    if (!insightsOpen || !insights) return
    const hasDetail = insightsOpen.key && (insights.details ?? []).some(d => d.key === insightsOpen.key)
    if (hasDetail) {
      openDetail(insightsOpen.key, insightsOpen.section, null, insightsOpen.experiment)
    } else if (insightsOpen.experiment) {
      setFocusedExperimentId(insightsOpen.experiment)
      requestAnimationFrame(() => {
        document.getElementById(`ws-review-exp-${insightsOpen.experiment}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' })
      })
    }
    setState({ insightsOpen: null })
  }, [insightsOpen, insights])
  const verdicts = React.useMemo(() => insights?.articles ? articleVerdicts(insights.articles, insights.details ?? []) : new Map(), [insights])

  const showArticles = (status, group = null) => {
    setStatus(status)
    setFilter(group)
    setOpenKey(null)
    requestAnimationFrame(() => document.getElementById('ws-review-articles-title')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }))
  }
  const pick = (dimension, id) => showArticles('all', filter?.dimension === dimension && filter.id === id ? null : { dimension, id })
  const onFile = e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) importInsights(file) }
  const chooseFile = () => fileRef.current?.click()
  const importing = pending === 'insights/import'

  const data = useStudio(s => s.data)
  const headMeta = insights?.tendency
    ? `${insights.tendency.window.from} — ${insights.tendency.window.to} · 阅读统计导入于 ${stamp(insights.tendency.importedAt)}`
    : insights?.details?.length
      ? `已导入 ${insights.details.length} 份单篇明细`
      : null
  const head = (
    <EditorialMasthead
      title="复盘"
      meta={headMeta}
      drag
      actions={(
        <div className="ws-review-tools">
          {insights?.tendency ? <SlidingTabs activeKey={range} className="ws-tabs ws-review-tabs" role="group" aria-label="文章发表范围">
            {RANGES.map(([id, label]) => <button type="button" key={id} className={range === id ? 'is-on' : ''} aria-pressed={range === id}
              onClick={() => { setStatus('all'); setFilter(null); setOpenKey(null); loadInsights(id) }}>{label}</button>)}
          </SlidingTabs> : null}
          <button type="button" className="ws-review-btn" disabled={importing} onClick={chooseFile}>
            <Icon name="upload" size={15} />{importing ? '导入中…' : '导入后台数据'}
          </button>
          <input ref={fileRef} type="file" accept=".xls" hidden onChange={onFile} />
        </div>
      )}
    />
  )
  const shell = children => (
    <main className="ws-review">
      <div className="ws-review-shell">
        {head}
        {insights && loadingRange ? <p className="ws-review-status" role="status">正在读取「{rangeLabel(loadingRange)}」的数据…</p> : null}
        {insights && insightsError ? <div className="ws-banner is-error" role="status">
          <span>「{rangeLabel(failedRange)}」读取失败，仍显示「{rangeLabel(range)}」的上次结果。{insightsError}</span>
          <button type="button" className="ws-review-btn" onClick={() => loadInsights(failedRange)}>重试</button>
        </div> : null}
        {children}
        <EditorialColophon name={data?.colophonName} />
      </div>
    </main>
  )

  if (!insights && !insightsError) return shell(<p className="ws-review-status"><span className="ws-shimmer">正在读取复盘数据…</span></p>)
  if (!insights) return shell(<p className="ws-review-status">读取失败：{insightsError}<button type="button" className="ws-review-btn" onClick={() => loadInsights(failedRange)}>重试</button></p>)
  if (!insights.hasData) {
    return shell(<section className="ws-review-onboard">
      <h1>先导入一份后台导出</h1>
      <p>在公众号后台导出「数据趋势」「用户增长」或某篇文章的「数据明细」，再选择对应的 .xls 文件。</p>
      <button type="button" className="ws-review-btn is-primary" disabled={importing} onClick={chooseFile}>
        <Icon name="upload" size={15} />{importing ? '导入中…' : '导入数据'}
      </button>
    </section>)
  }

  const { cards, tendency, growth } = insights
  const details = insights.details ?? []
  const experiments = insights.experiments ?? []
  const selectedDetail = details.find(detail => detail.key === detailView?.key)
  const filterGroup = filter ? insights.compare[filter.dimension].find(g => g.id === filter.id) : null
  let rows = insights.articles
  if (filter) rows = rows.filter(r => (filter.dimension === 'skin' ? (r.skin ? `${r.skin.style}/${r.skin.theme}` : null) : r[filter.dimension]) === filter.id)
  rows = [...rows].sort(sort === 'reads' ? (a, b) => b.reads - a.reads : (a, b) => a.publishedAt.localeCompare(b.publishedAt) || b.reads - a.reads)
  const gaps = buildGaps({ rows: insights.articles, details, unmatched: insights.unmatched, range: insights.articleRange })
  const accountFiles = [['账号统计', tendency], ['用户增长', growth]].filter(([, file]) => file)
  const overview = overviewLine({ count: cards.withReads, avgReads: cards.avgReads, range, verdicts, hasTendency: Boolean(tendency) })

  const numCards = [
    ['已发篇数', cards.published],
    ['总阅读', cards.reads],
    ['分享', cards.shares],
    ['收藏', cards.favorites],
    ...(growth ? [['净增关注', cards.netFollows], ['期末累计关注', cards.totalFollows]] : []),
  ].filter(([, value]) => value != null)

  const lowCount = [...verdicts.values()].filter(v => v.kind === 'low').length
  const ruleCount = insights.rulesInsufficient ? 0 : (insights.rules?.length ?? 0)
  const missingDetailCount = gaps.filter(g => g.type === 'detail-missing').length
  const otherGapCount = gaps.length - missingDetailCount
  const hasReviewProof = lowCount > 0 || ruleCount > 0 || missingDetailCount > 0 || otherGapCount > 0
  const scrollTo = id => document.getElementById(id)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
  const proofAction = missingDetailCount > 0
    ? <button type="button" className="ws-ed-ulink" onClick={chooseFile}>补齐数据</button>
    : otherGapCount > 0
      ? <button type="button" className="ws-ed-ulink" onClick={() => scrollTo('ws-review-gaps')}>去补资料</button>
      : ruleCount > 0
        ? <button type="button" className="ws-ed-ulink" onClick={() => scrollTo('ws-review-patterns-title')}>去确认规矩</button>
        : lowCount > 0
          ? <button type="button" className="ws-ed-ulink" onClick={() => showArticles('low')}>查看偏低文章</button>
          : null

  return shell(<>
    {hasReviewProof ? (
      <ProofBar
        label="本期提要"
        items={(
          <>
            {lowCount > 0 ? <span className="ws-ed-proof-item is-warn"><b>{lowCount}</b> 篇阅读偏低</span> : null}
            {ruleCount > 0 ? <span className="ws-ed-proof-item is-warn"><b>{ruleCount}</b> 条规矩待你确认</span> : null}
            {missingDetailCount > 0 ? <span className="ws-ed-proof-item"><b>{missingDetailCount}</b> 篇待补齐明细</span> : null}
            {otherGapCount > 0 ? <span className="ws-ed-proof-item"><b>{otherGapCount}</b> 项资料待补</span> : null}
          </>
        )}
        action={proofAction}
      />
    ) : null}
    <section className="ws-review-summary" aria-label="本期概况">
      <h1 className="ws-review-headline">{overview.first}{overview.second ? <span>{overview.second}</span> : null}</h1>
      {tendency && numCards.length ? <dl className="ws-review-nums">
        {numCards.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><AnimatedNumber value={Number(value)} format={fmt} /></dd></div>)}
      </dl> : null}
    </section>
    <div className="ws-review-main">
      <div className="ws-review-body" data-trend={Boolean(tendency)}>
        {tendency ? <div className="ws-review-trend-wrap">
          <DailyReads daily={insights.daily} articles={insights.detailTargets} window={tendency.window} onImport={chooseFile} />
          <SourceBar daily={insights.daily} />
        </div> : null}
        <GapsPanel gaps={gaps} drafts={insights.drafts} pending={pending} onImport={chooseFile} onOpenDetail={openDetail} />
      </div>
      {tendency ? <ArticleList status={status} onStatus={value => { setStatus(value); setOpenKey(null) }} rows={rows} verdicts={verdicts} drafts={insights.drafts} sort={sort} onSort={setSort}
        filterGroup={filterGroup} onClearFilter={() => setFilter(null)} openKey={openKey} onToggle={setOpenKey}
        onOpenDetail={key => openDetail(key)} onImport={chooseFile}
        renderExperiment={({ detail, initialAction, initialMetric, onDone }) => <ExperimentCard source={detail} initialAction={initialAction} initialMetric={initialMetric}
          details={details} drafts={insights.drafts} experiments={experiments} primaryAttemptByDraft={insights.primaryAttemptByDraft ?? {}} pending={pending} onSaved={onDone} />} /> : null}

      <Experiments experiments={experiments} details={details} drafts={insights.drafts} onOpen={openDetail} focusedExperimentId={focusedExperimentId}
        renderPending={item => <ExperimentCard experiment={item} source={{ draftId: insights.articles.find(a => a.key === item.sourceArticleKey)?.articleId }} details={details} drafts={insights.drafts} experiments={experiments} primaryAttemptByDraft={insights.primaryAttemptByDraft ?? {}} reviewDecisions={insights.reviewDecisions ?? {}} pending={pending} />} />
      {tendency ? <Patterns insights={insights} filter={filter} onPick={pick} onPreviewRule={previewInsightRule} onOpenArticle={key => { setOpenKey(key); document.getElementById('ws-review-articles-title')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }) }} pending={pending} /> : null}
      <div className="ws-review-folds">
        {growth ? <details className="ws-review-fold">
          <summary>用户增长 <span aria-hidden="true">›</span></summary>
          <div className="ws-review-fold-table"><table><thead><tr><th scope="col">日期</th><th scope="col">新关注</th><th scope="col">取消关注</th><th scope="col">净增</th></tr></thead>
            <tbody>{insights.growthDaily.map(day => <tr key={day.date}><td>{day.date}</td><td>{fmt(day.newFollows)}</td><td>{fmt(day.unfollows)}</td><td>{fmt(day.net)}</td></tr>)}</tbody>
          </table></div>
        </details> : null}
        <details className="ws-review-fold" open={!tendency && details.length > 0}>
          <summary>已导入的数据 <small>账号统计 {tendency ? 1 : 0} 份 · 单篇明细 {details.length} 份</small> <span aria-hidden="true">›</span></summary>
          <ul className="ws-review-lines">
            {accountFiles.map(([label, file]) => <li key={label}><div className="ws-review-line">
              <span className="ws-review-line-copy"><b title={file.fileName}>{label} · {file.fileName}</b><small>{file.window.from} 至 {file.window.to} · 导入于 {stamp(file.importedAt)}</small></span>
            </div></li>)}
            {details.map(detail => <li key={detail.key}><button type="button" className="ws-review-line ws-calm-row" onClick={() => openDetail(detail.key)}>
              <span className="ws-review-line-copy"><b title={detail.fileName}>{detail.title}</b>
                <small>{[detail.fileName, detail.window ? `${detail.window.from} 至 ${detail.window.to}` : null, `导入于 ${stamp(detail.importedAt)}`].filter(Boolean).join(' · ')}</small></span>
              <span className="ws-review-line-end">{detail.articleKey ? '打开' : '待匹配'}</span>
            </button></li>)}
          </ul>
        </details>
      </div>
    </div>

    {selectedDetail ? <DetailDialog key={selectedDetail.key} detail={selectedDetail} details={details} drafts={insights.drafts} experiments={experiments} primaryAttemptByDraft={insights.primaryAttemptByDraft ?? {}} reviewDecisions={insights.reviewDecisions ?? {}} targets={insights.detailTargets} pending={pending} initialSection={detailView.section} initialPeer={detailView.peer} initialExperiment={detailView.experiment} onClose={closeDetail} /> : null}
    {preview ? <RuleDialog preview={preview} pending={pending} /> : null}
  </>)
}

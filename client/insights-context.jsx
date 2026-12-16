// 稿面侧栏「本篇带着什么」卡片：把复盘里关联本篇的尝试、收藏原句、题材标签、以前的结论和同题材开头摆在改稿旁边。
import React from 'react'
import { PRIMARY_METRIC_LABELS, PRIMARY_METRICS } from '../src/review-growth/attempts.js'
import { buildDraftContext } from './insights-context-model.js'
import { EXPERIMENT_RESULTS } from './insights.jsx'
import { act, getState, loadInsights, mutateGrowth, saveInsightExperiment, setState, useStudio } from './state.js'
import { todayJump } from './today-model.js'

const PICK_PARTS = ['全部', '选题', '标题', '开头', '正文', '结尾', '通用']

export function InsightsContextCard({ article }) {
  const insights = useStudio(s => s.insights)
  const pending = useStudio(s => s.pending)
  const [showAllRefs, setShowAllRefs] = React.useState(false)
  const [showPicker, setShowPicker] = React.useState(false)
  const [partFilter, setPartFilter] = React.useState('全部')
  const [topicInput, setTopicInput] = React.useState(article.reviewTopic ?? '')
  const [promotingId, setPromotingId] = React.useState(null)
  const [promoteAction, setPromoteAction] = React.useState('')
  const [promoteMetric, setPromoteMetric] = React.useState('')
  const [promotePrimary, setPromotePrimary] = React.useState(true)
  const promoteReqIdRef = React.useRef(null)
  React.useEffect(() => {
    setTopicInput(article.reviewTopic ?? '')
    setPromotingId(null)
    promoteReqIdRef.current = null
  }, [article.id, article.reviewTopic])
  // 复盘数据读不到就不出卡片，不提示加载或错误。
  React.useEffect(() => { if (!getState().insights) void loadInsights() }, [])
  const context = React.useMemo(
    () => (article.publishedAt ? null : buildDraftContext({ draftId: article.id, insights, draftTopic: article.reviewTopic })),
    [article.publishedAt, article.id, article.reviewTopic, insights],
  )
  if (!context) return null
  const { attempts, attemptMetaById = {}, primaryAttemptId = null, pinnedReferences, suggestedReferences = [], principles = [], pickableLessons, lessons, opening } = context
  const existingPrimaryAttempt = primaryAttemptId ? attempts.find(item => item.id === primaryAttemptId) : null
  const topicOptions = insights?.topicOptions ?? []
  const topicDirty = topicInput.trim() !== (article.reviewTopic ?? '')
  const seed = ({ action, quote = '', principleId = null }) => setState({
    chatOpen: true,
    chatDraftSeed: { kind: 'review-growth', draftId: article.id, action, quote, ...(principleId ? { principleId } : {}), at: Date.now() },
  })
  const jump = item => setState(todayJump({ type: 'insights-detail', key: item.sourceKey, experimentId: item.id }))
  const from = item => item.sourceTitle ? <span className="ws-muted ws-small">来自《{item.sourceTitle}》</span> : null
  const visibleRefs = showAllRefs ? pinnedReferences : pinnedReferences.slice(0, 2)
  const filteredPickable = partFilter === '全部' ? pickableLessons : pickableLessons.filter(item => item.part === partFilter)
  const saveTopic = async event => {
    event.preventDefault()
    if (!topicDirty) return
    await act('articles/review-topic', { id: article.id, reviewTopic: topicInput.trim() })
  }
  const startPromote = ref => {
    if (promotingId === ref.id) {
      setPromotingId(null)
      promoteReqIdRef.current = null
      return
    }
    setPromotingId(ref.id)
    setPromoteAction(ref.text)
    setPromoteMetric('')
    setPromotePrimary(true)
    promoteReqIdRef.current = `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  }
  const submitPromote = async (event, ref) => {
    event.preventDefault()
    const clean = promoteAction.trim()
    if (!clean) return
    const ok = await saveInsightExperiment({
      requestId: promoteReqIdRef.current ?? undefined,
      sourceArticleKey: ref.key || undefined,
      lessonId: ref.id,
      part: ref.part && ref.part !== '通用' ? ref.part : '',
      action: clean,
      draftId: article.id,
      primaryMetric: promoteMetric || null,
      setPrimary: existingPrimaryAttempt ? promotePrimary : true,
    })
    if (ok) {
      setPromotingId(null)
      promoteReqIdRef.current = null
    }
  }

  return <section className="ws-ctx-card" aria-label="本篇带着什么">
    <div className="ws-ctx-head">
      <h2 className="ws-pane-title">本篇带着什么</h2>
      <span className="ws-muted ws-small">来自复盘的写作尝试和收藏原句</span>
    </div>

    <form className="ws-ctx-topic" onSubmit={saveTopic}>
      <label>
        <span>题材标签</span>
        <input
          type="text"
          maxLength={40}
          list={`ws-ctx-topics-${article.id}`}
          value={topicInput}
          placeholder="如：工具实测 / 教程"
          onChange={e => setTopicInput(e.target.value)}
        />
        <datalist id={`ws-ctx-topics-${article.id}`}>
          {topicOptions.map(t => <option key={t} value={t} />)}
        </datalist>
      </label>
      {topicDirty ? <button type="submit" className="ws-link" disabled={Boolean(pending)}>保存</button> : null}
    </form>

    {attempts.length ? <div className="ws-ctx-group">
      <h3>本篇想试</h3>
      <ul>
        {attempts.map(item => (
          <AttemptItem
            key={item.id}
            item={item}
            meta={attemptMetaById[item.id] ?? { adoption: 'pending', actual: '', revision: 0 }}
            multiple={attempts.length > 1}
            draftId={article.id}
            busy={pending === 'insights/growth'}
            from={from(item)}
            onSeed={() => seed({ action: item.action })}
            onJump={() => jump(item)}
          />
        ))}
      </ul>
    </div> : null}

    {principles.length ? <div className="ws-ctx-group">
      <h3>个人写作准则（{article.reviewTopic}）</h3>
      {attempts.length ? (
        <p className="ws-muted ws-small">优先级：当前指令 &gt; 本篇想试 &gt; 个人准则；如冲突请按本篇需要自选，不会自动修改技能或正文。</p>
      ) : null}
      <ul className="ws-ctx-ref-list">
        {principles.map(p => (
          <li key={p.id} className="ws-ctx-ref-item">
            <div className="ws-ctx-ref-head">
              <span className="ws-ctx-part">{p.origin === 'manual' ? '自己定的' : p.scope}</span>
              <p className="ws-ctx-action"><strong>{p.name}</strong>：{p.action}</p>
            </div>
            {p.exception ? <p className="ws-muted ws-small">例外：{p.exception}</p> : null}
            {p.lastUsedAt ? <span className="ws-muted ws-small">上次使用：{new Date(p.lastUsedAt).toLocaleDateString('zh-CN')}</span> : null}
            <div className="ws-ctx-actions">
              <button
                type="button"
                className="ws-link"
                onClick={() => seed({
                  action: p.exception ? `${p.action}（例外：${p.exception}）` : p.action,
                  principleId: p.id,
                })}
              >
                改稿时带上
              </button>
              <button
                type="button"
                className="ws-link"
                disabled={pending === 'insights/growth'}
                onClick={() => void mutateGrowth('principle.dismiss', { draftId: article.id, principleId: p.id, dismissed: true })}
              >
                本篇隐藏
              </button>
              <button
                type="button"
                className="ws-link"
                disabled={pending === 'insights/growth'}
                onClick={() => void mutateGrowth('principle.toggle', { id: p.id, enabled: false, expectedRevision: p.revision ?? 0 })}
              >
                暂停这条准则
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div> : null}

    {pinnedReferences.length || pickableLessons.length ? <div className="ws-ctx-group">
      <div className="ws-ctx-subhead">
        <h3>参考原句</h3>
        {pickableLessons.length ? (
          <button type="button" className="ws-link" aria-expanded={showPicker} onClick={() => setShowPicker(v => !v)}>
            {showPicker ? '收起收藏' : '从收藏挑一句'}
          </button>
        ) : null}
      </div>
      {visibleRefs.length ? (
        <ul className="ws-ctx-ref-list">
          {visibleRefs.map(ref => (
            <li key={ref.id} className="ws-ctx-ref-item">
              <div className="ws-ctx-ref-head">
                <span className="ws-ctx-part">{ref.part}</span>
                <p className="ws-ctx-action">{ref.text}</p>
              </div>
              {ref.quote ? <blockquote className="ws-ctx-quote">{ref.quote}</blockquote> : null}
              {ref.title ? <span className="ws-muted ws-small">来自《{ref.title}》</span> : null}
              <div className="ws-ctx-actions">
                <button type="button" className="ws-link" onClick={() => seed({ action: ref.text, quote: ref.quote })}>改稿时带上</button>
                <button type="button" className="ws-link" disabled={Boolean(pending)} aria-expanded={promotingId === ref.id}
                  onClick={() => startPromote(ref)}>{promotingId === ref.id ? '收起设尝试' : '设为本篇尝试'}</button>
                <button type="button" className="ws-link" disabled={pending === 'insights/growth'}
                  onClick={() => void mutateGrowth('reference.set', { draftId: article.id, lessonId: ref.id, state: 'removed' })}>移除</button>
                <button type="button" className="ws-link" disabled={pending === 'insights/growth'}
                  onClick={() => void mutateGrowth('reference.set', { draftId: article.id, lessonId: ref.id, state: 'hidden' })}>本篇隐藏</button>
              </div>
              {promotingId === ref.id ? (
                <form className="ws-ctx-promote-form" onSubmit={e => void submitPromote(e, ref)}>
                  <textarea
                    rows={2}
                    maxLength={300}
                    required
                    disabled={Boolean(pending)}
                    value={promoteAction}
                    placeholder="写一句本篇要试的具体改法"
                    onChange={e => setPromoteAction(e.target.value)}
                  />
                  <select
                    aria-label="主要观察指标"
                    disabled={Boolean(pending)}
                    value={promoteMetric}
                    onChange={e => setPromoteMetric(e.target.value)}
                  >
                    <option value="">主要观察指标（可选）</option>
                    {PRIMARY_METRICS.map(id => <option key={id} value={id}>{PRIMARY_METRIC_LABELS[id]}</option>)}
                  </select>
                  {existingPrimaryAttempt ? (
                    <fieldset className="ws-ins-primary-choice">
                      <legend className="ws-muted ws-small">本篇已有重点尝试「{existingPrimaryAttempt.action.slice(0, 24)}{existingPrimaryAttempt.action.length > 24 ? '…' : ''}」</legend>
                      <label><input type="radio" name={`ctx-pri-${ref.id}`} checked={!promotePrimary} onChange={() => setPromotePrimary(false)} /> 保留原计划为主，本条并存</label>
                      <label><input type="radio" name={`ctx-pri-${ref.id}`} checked={promotePrimary} onChange={() => setPromotePrimary(true)} /> 改为本次重点（原计划保留）</label>
                    </fieldset>
                  ) : null}
                  <div className="ws-ctx-actions">
                    <button type="submit" className="ws-link" disabled={Boolean(pending) || !promoteAction.trim()}>确认设为尝试</button>
                    <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => { setPromotingId(null); promoteReqIdRef.current = null }}>取消</button>
                  </div>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {pinnedReferences.length > 2 ? (
        <button type="button" className="ws-link" aria-expanded={showAllRefs} onClick={() => setShowAllRefs(v => !v)}>
          {showAllRefs ? '收起其余参考' : `展开其余 ${pinnedReferences.length - 2} 条参考`}
        </button>
      ) : null}
      {showPicker ? (
        <div className="ws-ctx-picker">
          <div className="ws-ctx-part-tabs" role="group" aria-label="按环节筛选收藏">
            {PICK_PARTS.map(p => (
              <button key={p} type="button" aria-pressed={partFilter === p} onClick={() => setPartFilter(p)}>{p}</button>
            ))}
          </div>
          {filteredPickable.length ? (
            <ul className="ws-ctx-pick-list">
              {filteredPickable.map(item => (
                <li key={item.id}>
                  <div>
                    <span className="ws-ctx-part">{item.part}</span>
                    <span>{item.text}</span>
                    {item.quote ? <small className="ws-muted">「{item.quote}」</small> : null}
                  </div>
                  <button
                    type="button"
                    className="ws-link"
                    disabled={pending === 'insights/growth' || item.pinned}
                    onClick={() => void mutateGrowth('reference.set', { draftId: article.id, lessonId: item.id, state: 'pinned' })}
                  >
                    {item.pinned ? '已带入' : '带入本篇'}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="ws-muted ws-small">这个环节还没有收藏。</p>}
        </div>
      ) : null}
    </div> : null}

    {suggestedReferences.length || lessons.length || opening ? <details className="ws-ctx-more">
      <summary>更多参考（相关收藏、过往结论与同题材开头）</summary>
      {suggestedReferences.length ? (
        <ul className="ws-ctx-ref-list" aria-label="同环节相关参考">
          {suggestedReferences.map(ref => (
            <li key={ref.id} className="ws-ctx-ref-item">
              <div className="ws-ctx-ref-head">
                <span className="ws-ctx-part">{ref.part || '通用'}</span>
                <p className="ws-ctx-action">{ref.text}</p>
              </div>
              {ref.quote ? <blockquote className="ws-ctx-quote">{ref.quote}</blockquote> : null}
              {ref.title ? <span className="ws-muted ws-small">来自《{ref.title}》{ref.topic ? ` · ${ref.topic}` : ''}</span> : null}
              <div className="ws-ctx-actions">
                <button type="button" className="ws-link" disabled={pending === 'insights/growth'}
                  onClick={() => void mutateGrowth('reference.set', { draftId: article.id, lessonId: ref.id, state: 'pinned' })}>带入本篇</button>
                <button type="button" className="ws-link" onClick={() => seed({ action: ref.text, quote: ref.quote })}>改稿时带上</button>
                <button type="button" className="ws-link" disabled={pending === 'insights/growth'}
                  onClick={() => void mutateGrowth('reference.set', { draftId: article.id, lessonId: ref.id, state: 'hidden' })}>本篇隐藏</button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="ws-pp-ctx-grid">
        {lessons.map(item => <React.Fragment key={item.id}>
          <span className="ws-pp-ctx-label">{EXPERIMENT_RESULTS[item.result]}</span>
          <div className="ws-pp-ctx-body">
            <p className="ws-ctx-action">{item.action}</p>
            {from(item)}
          </div>
        </React.Fragment>)}
        {opening ? <>
          <span className="ws-pp-ctx-label">读得最好</span>
          <div className="ws-pp-ctx-body">
            <p className="ws-ctx-action">《{opening.title}》</p>
            <span className="ws-muted ws-small">同题材 · 发表后 7 天阅读 {opening.reads.toLocaleString('zh-CN')}</span>
            <blockquote className="ws-pp-clamp">{opening.text}</blockquote>
          </div>
        </> : null}
      </div>
    </details> : null}
  </section>
}

// 「这篇要试」一条：正文最多 3 行，超出时才出现展开/收起；支持明确确认采用/实际有变/本次没试/撤销。
function AttemptItem({ item, meta, multiple, draftId, busy, from, onSeed, onJump }) {
  const [open, setOpen] = React.useState(false)
  const [overflowing, setOverflowing] = React.useState(false)
  const [editingActual, setEditingActual] = React.useState(false)
  const [actualText, setActualText] = React.useState(meta?.actual ?? '')
  const ref = React.useRef(null)
  React.useEffect(() => {
    if (!editingActual) setActualText(meta?.actual ?? '')
  }, [meta?.actual, item.id, editingActual])
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => { if (!open) setOverflowing(el.scrollHeight > el.clientHeight + 1) }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [item.action, open])
  const adoption = meta?.adoption ?? 'pending'
  const submitUse = async (nextAdoption, nextActual = '') => {
    const ok = await mutateGrowth('attempt.use', {
      id: item.id,
      draftId,
      adoption: nextAdoption,
      actual: nextActual,
      expectedRevision: meta?.revision ?? 0,
    })
    if (ok) setEditingActual(false)
  }
  return <li>
    <p ref={ref} className={`ws-ctx-action${open ? '' : ' ws-pp-clamp'}`}>
      {multiple && meta?.isPrimary ? <span className="ws-ctx-primary-badge">本篇重点</span> : null}
      {item.action}
    </p>
    {from}
    {adoption === 'used' ? (
      <p className="ws-ctx-adopted" role="status">
        <strong>已采用</strong>
        {meta?.actual ? <span> · {meta.actual}</span> : null}
      </p>
    ) : null}
    {editingActual ? (
      <form className="ws-ctx-actual-form" onSubmit={e => { e.preventDefault(); void submitUse('used', actualText) }}>
        <input
          type="text"
          maxLength={300}
          value={actualText}
          disabled={busy}
          placeholder="写一句本篇实际怎么改的（可选）"
          onChange={e => setActualText(e.target.value)}
        />
        <button type="submit" className="ws-link" disabled={busy}>确认采用</button>
        <button type="button" className="ws-link" disabled={busy} onClick={() => setEditingActual(false)}>取消</button>
      </form>
    ) : null}
    <div className="ws-ctx-actions">
      {overflowing || open ? <button type="button" className="ws-link" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? '收起' : '展开'}</button> : null}
      <button type="button" className="ws-link" onClick={onSeed}>改稿时带上</button>
      {adoption !== 'used' ? <>
        <button type="button" className="ws-link" disabled={busy} onClick={() => void submitUse('used', '')}>我已采用</button>
        <button type="button" className="ws-link" disabled={busy} onClick={() => { if (!editingActual) setActualText(meta?.actual ?? ''); setEditingActual(v => !v) }}>实际有变</button>
        <button type="button" className="ws-link" disabled={busy} onClick={() => void submitUse('skipped', '')}>本次没试</button>
      </> : <>
        <button type="button" className="ws-link" disabled={busy} onClick={() => { if (!editingActual) setActualText(meta?.actual ?? ''); setEditingActual(v => !v) }}>改实际做法</button>
        <button type="button" className="ws-link" disabled={busy} onClick={() => void submitUse('pending', '')}>撤销</button>
      </>}
      {multiple && !meta?.isPrimary ? (
        <button type="button" className="ws-link" disabled={busy} onClick={() => void mutateGrowth('attempt.setPrimary', { draftId, attemptId: item.id })}>设为重点</button>
      ) : null}
      {item.sourceKey && <button type="button" className="ws-link" onClick={onJump}>看原稿复盘</button>}
    </div>
  </li>
}

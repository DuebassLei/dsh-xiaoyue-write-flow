// 复盘 → 整体规律 → 「我的写法」：跨篇手选证据、例外反例、主动尝试统计（零模型依赖可独立运行）。
import React from 'react'
import { summarizeMethodEvidence, summarizeNoteEvidence } from '../src/review-growth/evidence.js'
import { MAX_GROUPING_ITEMS } from '../src/review-growth/grouping.js'
import { renderPrincipleBlock } from '../src/review-growth/principles.js'
import {
  applyPrincipleSkillWrite,
  fetchGrowthCandidates,
  mutateGrowth,
  previewEvidenceGrouping,
  previewPrincipleSkillWrite,
  requestEvidenceGrouping,
  withdrawPrincipleSkillWrite,
} from './state.js'

const WINDOW_MODES = [['90', '近 90 天'], ['custom', '自定义'], ['all', '全部']]

export function ReviewMethods({ insights, pending, onOpenArticle = null }) {
  const [windowMode, setWindowMode] = React.useState('90')
  const [customFrom, setCustomFrom] = React.useState('')
  const [customTo, setCustomTo] = React.useState('')
  const [topicFilter, setTopicFilter] = React.useState('')
  const [expanded, setExpanded] = React.useState(false)
  const [workbenchOpen, setWorkbenchOpen] = React.useState(false)
  const [candData, setCandData] = React.useState(null)
  const [loadingCands, setLoadingCands] = React.useState(false)
  const [selectedArticles, setSelectedArticles] = React.useState(() => new Set())
  const [draftLabel, setDraftLabel] = React.useState('')
  const [draftSide, setDraftSide] = React.useState('support')
  const [excerptEdits, setExcerptEdits] = React.useState({})
  const [editingEvId, setEditingEvId] = React.useState(null)
  const [editEvLabel, setEditEvLabel] = React.useState('')
  const [editEvSide, setEditEvSide] = React.useState('support')
  const [priFormOpen, setPriFormOpen] = React.useState(false)
  const [priEditing, setPriEditing] = React.useState(null)
  const [priName, setPriName] = React.useState('')
  const [priScope, setPriScope] = React.useState('')
  const [priAction, setPriAction] = React.useState('')
  const [priException, setPriException] = React.useState('')
  const [priEvidenceIds, setPriEvidenceIds] = React.useState([])
  const [selectedGroupNotes, setSelectedGroupNotes] = React.useState(() => new Set())
  const [groupPreview, setGroupPreview] = React.useState(null)
  const [groupProposal, setGroupProposal] = React.useState(null)
  const [groupLoading, setGroupLoading] = React.useState(false)
  const [groupError, setGroupError] = React.useState('')
  const [skillPreview, setSkillPreview] = React.useState(null)
  const [skillPreviewLoading, setSkillPreviewLoading] = React.useState(false)
  const [skillPreviewError, setSkillPreviewError] = React.useState('')
  const [copiedPrincipleId, setCopiedPrincipleId] = React.useState(null)
  const reqSeqRef = React.useRef(0)
  const groupReqSeqRef = React.useRef(0)
  const groupAbortRef = React.useRef(null)
  const manualGroupDirtyRef = React.useRef(false)

  const reviewEvidence = insights?.reviewEvidence ?? {}
  const principlesList = React.useMemo(
    () => Object.values(insights?.writingPrinciples ?? {}).filter(p => p && p.id)
      .sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))),
    [insights?.writingPrinciples],
  )
  const openPrincipleDraft = ({ id = null, revision = undefined, name = '', scope = '', action = '', exception = '', evidenceIds = [] } = {}) => {
    setPriEditing(id ? { id, revision } : null)
    setPriName(name)
    setPriScope(scope)
    setPriAction(action)
    setPriException(exception)
    setPriEvidenceIds(evidenceIds)
    setPriFormOpen(true)
  }
  const submitPrinciple = async event => {
    event.preventDefault()
    const ok = await mutateGrowth('principle.save', {
      ...(priEditing ? { id: priEditing.id, expectedRevision: priEditing.revision } : {}),
      name: priName,
      scope: priScope,
      action: priAction,
      exception: priException,
      evidenceIds: priEvidenceIds,
    })
    if (ok) {
      setPriFormOpen(false)
      setPriEditing(null)
      setPriName('')
      setPriScope('')
      setPriAction('')
      setPriException('')
      setPriEvidenceIds([])
    }
  }
  const onInvitePrinciple = seed => openPrincipleDraft(seed)
  const appliedSkills = insights?.appliedPrincipleSkills ?? { writer: [], headline: [] }
  const supportsManagedSkills = insights?.supportsManagedSkills !== false
  const orphanSkillBlocks = React.useMemo(() => {
    const known = new Set(principlesList.map(p => p.id))
    const out = []
    for (const target of ['writer', 'headline']) {
      for (const id of appliedSkills[target] ?? []) {
        if (id && !known.has(id)) out.push({ id, target })
      }
    }
    return out
  }, [appliedSkills, principlesList])
  const openSkillPreview = async ({ principleId, target = 'writer', mode = 'apply' }) => {
    setSkillPreviewLoading(true)
    setSkillPreviewError('')
    try {
      const res = await previewPrincipleSkillWrite({ principleId, target, mode })
      setSkillPreview({ ...res, conflictMessage: '' })
    } catch (err) {
      setSkillPreviewError(err?.message || '无法读取技能预览，请重试。')
    } finally {
      setSkillPreviewLoading(false)
    }
  }
  const confirmSkillPreview = async () => {
    if (!skillPreview || skillPreview.managedSupported === false) return
    const res = skillPreview.mode === 'withdraw'
      ? await withdrawPrincipleSkillWrite({
        principleId: skillPreview.principleId,
        target: skillPreview.target,
        expectedHash: skillPreview.baseHash,
      })
      : await applyPrincipleSkillWrite({
        principleId: skillPreview.principleId,
        target: skillPreview.target,
        expectedHash: skillPreview.baseHash,
        expectedRevision: skillPreview.principleVersion,
      })
    if (res.ok) {
      setSkillPreview(null)
      setSkillPreviewError('')
    } else if (res.status === 409 && res.preview) {
      setSkillPreview({ managedSupported: true, ...res.preview, conflictMessage: res.error })
    } else if (res.error) {
      setSkillPreviewError(res.error)
    }
  }
  const copyPrincipleText = async p => {
    try {
      const text = renderPrincipleBlock(p)
      await navigator.clipboard?.writeText?.(text)
      setCopiedPrincipleId(p.id)
      setTimeout(() => setCopiedPrincipleId(cur => (cur === p.id ? null : cur)), 2000)
    } catch {
      setSkillPreviewError('复制失败，请手动选中准则内容复制。')
    }
  }
  const existingLabels = React.useMemo(
    () => [...new Set(Object.values(reviewEvidence).map(e => String(e?.label ?? '').trim()).filter(Boolean))],
    [reviewEvidence],
  )
  const customRangeInvalid = Boolean(windowMode === 'custom' && customFrom && customTo && customFrom > customTo)
  const customRangePending = Boolean(windowMode === 'custom' && (!customFrom || !customTo || customFrom > customTo))
  const rangeOverride = React.useMemo(() => {
    if (windowMode === 'all') return { from: '0000-01-01', to: '9999-12-31' }
    if (windowMode === 'custom' && customFrom && customTo && customFrom <= customTo) {
      return { from: customFrom, to: customTo }
    }
    return null
  }, [windowMode, customFrom, customTo])

  const methodSum = React.useMemo(
    () => (customRangePending
      ? { window: null, topic: topicFilter, methods: [], ambiguousDrafts: [] }
      : summarizeMethodEvidence({
        experiments: insights?.experiments ?? [],
        reviewDecisions: insights?.reviewDecisions ?? {},
        articles: insights?.articles ?? [],
        details: insights?.details ?? [],
        drafts: insights?.drafts ?? [],
        range: rangeOverride,
        topic: topicFilter,
      })),
    [insights, customRangePending, rangeOverride, topicFilter],
  )
  const noteSum = React.useMemo(
    () => (customRangePending
      ? { window: null, topic: topicFilter, patterns: [] }
      : summarizeNoteEvidence({
        reviewEvidence,
        range: rangeOverride,
        topic: topicFilter,
      })),
    [reviewEvidence, customRangePending, rangeOverride, topicFilter],
  )

  const abortPendingGrouping = React.useCallback(() => {
    groupReqSeqRef.current += 1
    if (groupAbortRef.current) {
      groupAbortRef.current.abort()
      groupAbortRef.current = null
    }
    setGroupLoading(false)
  }, [])

  const invalidatePendingFetch = React.useCallback(() => {
    reqSeqRef.current += 1
    setLoadingCands(false)
    abortPendingGrouping()
  }, [abortPendingGrouping])

  React.useEffect(() => () => abortPendingGrouping(), [abortPendingGrouping])

  const loadCandidates = React.useCallback(async () => {
    const seq = ++reqSeqRef.current
    setLoadingCands(true)
    try {
      const res = await fetchGrowthCandidates()
      if (seq !== reqSeqRef.current) return
      if (res) setCandData(res)
    } finally {
      if (seq === reqSeqRef.current) setLoadingCands(false)
    }
  }, [])

  React.useEffect(() => {
    if (workbenchOpen) void loadCandidates()
    else invalidatePendingFetch()
  }, [workbenchOpen, loadCandidates, invalidatePendingFetch])

  const openWorkbench = () => setWorkbenchOpen(v => !v)
  const toggleArticleSelect = key => {
    abortPendingGrouping()
    setSelectedArticles(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const activeWindow = noteSum.window || methodSum.window
  const windowLabel = windowMode === 'all'
    ? '全部已发表文章'
    : windowMode === 'custom'
      ? (rangeOverride ? `${rangeOverride.from} 至 ${rangeOverride.to}（自定义范围）` : '请选择有效的起止日期')
      : (activeWindow ? `${activeWindow.from} 至 ${activeWindow.to}（近 90 天）` : '暂无有效发表日期')

  const topRecurring = noteSum.patterns.find(p => p.recurring) ?? null
  const topInvited = methodSum.methods.find(m => m.counts.invite) ?? null
  const allExceptions = noteSum.patterns.flatMap(p => p.exception.map(ev => ({ ...ev, groupLabel: p.label })))

  // 按文章归组本机候选（四步：选文 -> 确认短句 -> 手动归组 -> 核对例外）
  const candArticles = React.useMemo(() => {
    if (customRangePending) return []
    const map = new Map()
    for (const c of candData?.candidates ?? []) {
      if (topicFilter && String(c.topic ?? '').trim() !== topicFilter) continue
      if (windowMode !== 'all' && activeWindow && c.publishedAt && (c.publishedAt < activeWindow.from || c.publishedAt > activeWindow.to)) continue
      if (!map.has(c.articleKey)) {
        map.set(c.articleKey, {
          articleKey: c.articleKey,
          title: c.title,
          publishedAt: c.publishedAt,
          topic: c.topic,
          sourceType: c.sourceType,
          notes: [],
        })
      }
      map.get(c.articleKey).notes.push(c)
    }
    return [...map.values()].sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')))
  }, [candData, customRangePending, topicFilter, windowMode, activeWindow])

  const visibleNotes = React.useMemo(
    () => candArticles.filter(a => selectedArticles.has(a.articleKey)).flatMap(a => a.notes),
    [candArticles, selectedArticles],
  )

  const selectedNoteObjs = React.useMemo(
    () => visibleNotes.filter(n => selectedGroupNotes.has(`${n.articleKey}:${n.noteIndex}`)),
    [visibleNotes, selectedGroupNotes],
  )
  const toggleGroupNote = nKey => {
    abortPendingGrouping()
    setSelectedGroupNotes(prev => {
      const next = new Set(prev)
      if (next.has(nKey)) next.delete(nKey)
      else next.add(nKey)
      return next
    })
    setGroupPreview(null)
    setGroupError('')
  }
  const openGroupPreview = async () => {
    if (selectedNoteObjs.length < 2 || selectedNoteObjs.length > MAX_GROUPING_ITEMS) return
    abortPendingGrouping()
    const seq = ++groupReqSeqRef.current
    const controller = new AbortController()
    groupAbortRef.current = controller
    setGroupLoading(true)
    setGroupError('')
    try {
      const descriptors = selectedNoteObjs.map(n => ({
        kind: 'candidate',
        articleKey: n.articleKey,
        version: n.reportVersion,
        noteIndex: n.noteIndex,
      }))
      const preview = await previewEvidenceGrouping(descriptors, { signal: controller.signal })
      if (seq !== groupReqSeqRef.current) return
      setGroupPreview({ ...preview, descriptors })
    } catch (err) {
      if (err?.name !== 'AbortError' && seq === groupReqSeqRef.current) {
        setGroupError(err?.message || '无法生成发送预览，请重试。')
      }
    } finally {
      if (seq === groupReqSeqRef.current) {
        groupAbortRef.current = null
        setGroupLoading(false)
      }
    }
  }
  const confirmGroupProposal = async () => {
    if (!groupPreview?.descriptors?.length) return
    abortPendingGrouping()
    const seq = ++groupReqSeqRef.current
    const controller = new AbortController()
    groupAbortRef.current = controller
    manualGroupDirtyRef.current = false
    setGroupLoading(true)
    setGroupError('')
    try {
      const res = await requestEvidenceGrouping(groupPreview.descriptors, { signal: controller.signal })
      if (seq !== groupReqSeqRef.current || manualGroupDirtyRef.current) return
      const itemById = Object.fromEntries((res.items ?? []).map(item => [item.id, item]))
      const groups = (res.groups ?? []).map((ids, idx) => ({
        uid: `g_${Date.now()}_${idx}`,
        label: '',
        side: 'support',
        ids: [...ids],
      }))
      setGroupProposal({ groups, ungrouped: [...(res.ungrouped ?? [])], itemById })
      setGroupPreview(null)
    } catch (err) {
      if (err?.name !== 'AbortError' && seq === groupReqSeqRef.current) {
        setGroupError(err?.message || '分组提议失败，已保留原有手选状态。')
      }
    } finally {
      if (seq === groupReqSeqRef.current) {
        groupAbortRef.current = null
        setGroupLoading(false)
      }
    }
  }
  const mutateProposal = updater => {
    manualGroupDirtyRef.current = true
    setGroupProposal(prev => (prev ? updater(prev) : prev))
  }
  const splitFromGroup = (uid, itemId) => mutateProposal(prev => ({
    ...prev,
    groups: prev.groups
      .map(g => (g.uid === uid ? { ...g, ids: g.ids.filter(id => id !== itemId) } : g))
      .filter(g => g.ids.length > 0),
    ungrouped: prev.ungrouped.includes(itemId) ? prev.ungrouped : [...prev.ungrouped, itemId],
  }))
  const mergeGroupInto = (fromUid, targetUid) => mutateProposal(prev => {
    if (!targetUid || fromUid === targetUid) return prev
    const source = prev.groups.find(g => g.uid === fromUid)
    if (!source) return prev
    return {
      ...prev,
      groups: prev.groups
        .filter(g => g.uid !== fromUid)
        .map(g => (g.uid === targetUid ? { ...g, ids: [...g.ids, ...source.ids.filter(id => !g.ids.includes(id))] } : g)),
    }
  })
  const assignUngrouped = (itemId, targetUid) => mutateProposal(prev => {
    const nextUngrouped = prev.ungrouped.filter(id => id !== itemId)
    if (targetUid === '__new__') {
      return {
        ...prev,
        groups: [...prev.groups, { uid: `g_${Date.now()}_${prev.groups.length}`, label: '', side: 'support', ids: [itemId] }],
        ungrouped: nextUngrouped,
      }
    }
    return {
      ...prev,
      groups: prev.groups.map(g => (g.uid === targetUid ? { ...g, ids: [...g.ids, itemId] } : g)),
      ungrouped: nextUngrouped,
    }
  })
  const saveProposedGroup = async group => {
    const cleanLabel = group.label.trim()
    if (!cleanLabel || !group.ids.length || !groupProposal) return
    let allOk = true
    for (const id of group.ids) {
      const item = groupProposal.itemById[id]
      if (!item) continue
      const nKey = `${item.articleKey}:${item.noteIndex}`
      const excerpt = excerptEdits[nKey] !== undefined ? excerptEdits[nKey] : (item.quote.length > 200 ? item.quote.slice(0, 200) : undefined)
      const ok = await mutateGrowth('evidence.keep', {
        articleKey: item.articleKey,
        version: item.version,
        noteIndex: item.noteIndex,
        label: cleanLabel,
        side: group.side,
        ...(excerpt !== undefined ? { excerpt } : {}),
      })
      if (!ok) { allOk = false; break }
    }
    if (allOk) {
      mutateProposal(prev => {
        const rest = prev.groups.filter(g => g.uid !== group.uid)
        return rest.length || prev.ungrouped.length ? { ...prev, groups: rest } : null
      })
      void loadCandidates()
    }
  }

  const keepNote = async note => {
    const cleanLabel = draftLabel.trim()
    if (!cleanLabel) return
    const key = `${note.articleKey}:${note.noteIndex}`
    const excerpt = excerptEdits[key] !== undefined ? excerptEdits[key] : (note.quote.length > 200 ? note.quote.slice(0, 200) : undefined)
    const ok = await mutateGrowth('evidence.keep', {
      articleKey: note.articleKey,
      version: note.reportVersion,
      noteIndex: note.noteIndex,
      label: cleanLabel,
      side: draftSide,
      ...(excerpt !== undefined ? { excerpt } : {}),
    })
    if (ok) void loadCandidates()
  }

  const saveEvidenceEdit = async ev => {
    const ok = await mutateGrowth('evidence.update', {
      id: ev.id,
      label: editEvLabel,
      side: editEvSide,
      expectedRevision: ev.revision ?? 0,
    })
    if (ok) setEditingEvId(null)
  }

  const counts = candData?.counts ?? null
  const excludedParts = counts ? [
    counts.dataOnly ? `仅数据报告 ${counts.dataOnly} 份` : '',
    counts.textStale ? `正文已改失效 ${counts.textStale} 份` : '',
    counts.checkOnly ? `核对项 ${counts.checkOnly} 条` : '',
  ].filter(Boolean) : []

  const topicOptions = insights?.topicOptions ?? []

  return (
    <div className="ws-methods-panel" aria-label="我的写法">
      <div className="ws-methods-head">
        <div>
          <h3 className="ws-review-sub">我的写法</h3>
          <p className="ws-muted ws-small">统计范围：{windowLabel}{topicFilter ? ` · 题材：${topicFilter}` : ''}（独立于复盘页顶部筛选）</p>
        </div>
        <div className="ws-methods-toolbar">
          <div className="ws-tabs" role="group" aria-label="我的写法统计范围">
            {WINDOW_MODES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={windowMode === id ? 'is-on' : ''}
                aria-pressed={windowMode === id}
                onClick={() => {
                  invalidatePendingFetch()
                  if (id === 'custom' && !customFrom && !customTo && activeWindow) {
                    setCustomFrom(activeWindow.from)
                    setCustomTo(activeWindow.to)
                  }
                  setWindowMode(id)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {windowMode === 'custom' ? (
            <div className="ws-methods-custom-range" role="group" aria-label="自定义起止日期">
              <input
                type="date"
                aria-label="开始日期"
                value={customFrom}
                onChange={e => { invalidatePendingFetch(); setCustomFrom(e.target.value) }}
              />
              <span className="ws-muted ws-small">至</span>
              <input
                type="date"
                aria-label="结束日期"
                value={customTo}
                onChange={e => { invalidatePendingFetch(); setCustomTo(e.target.value) }}
              />
            </div>
          ) : null}
          {topicOptions.length ? (
            <select
              aria-label="按题材筛选写法证据"
              value={topicFilter}
              onChange={e => {
                invalidatePendingFetch()
                setTopicFilter(e.target.value)
              }}
            >
              <option value="">全部题材</option>
              {topicOptions.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          ) : null}
          <button type="button" className="ws-review-btn" aria-expanded={workbenchOpen} onClick={openWorkbench}>
            {workbenchOpen ? '收起回看多篇' : '回看多篇'}
          </button>
        </div>
      </div>
      {customRangeInvalid ? (
        <p className="ws-muted ws-small" role="alert">开始日期不能晚于结束日期，请重新选择自定义范围（当前已暂停统计）。</p>
      ) : customRangePending ? (
        <p className="ws-muted ws-small" role="status">请选择完整的起止日期后再查看该范围的统计与候选。</p>
      ) : null}
      {methodSum.ambiguousDrafts?.length ? (
        <p className="ws-muted ws-small" role="status">
          另有 {methodSum.ambiguousDrafts.length} 篇草稿同时关联到多篇发表记录，已暂不计入统计，请在「单篇明细」中确认唯一关联。
        </p>
      ) : null}

      {/* 首屏只突出一条最值得复查的观察；证据不足时只给平静的手选入口 */}
      {topRecurring ? (
        <div className="ws-methods-hero">
          <span className="ws-ctx-part">反复出现</span>
          <p><strong>{topRecurring.part ? `${topRecurring.part} · ` : ''}{topRecurring.label}</strong></p>
          <p className="ws-muted ws-small">
            在你已整理的样本里，有 {topRecurring.supportCount} 篇独立文章支持这条观察
            {topRecurring.exceptionCount ? `，另有 ${topRecurring.exceptionCount} 篇标为例外` : ''}。
            {excludedParts.length ? `已排除：${excludedParts.join('、')}。` : ''}
          </p>
          <div className="ws-review-diag-actions">
            <button type="button" className="ws-link" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
              {expanded ? '收起原句与例外' : '展开看原句与例外'}
            </button>
            {onInvitePrinciple ? (
              <button
                type="button"
                className="ws-link"
                onClick={() => onInvitePrinciple({
                  name: topRecurring.label,
                  action: topRecurring.label,
                  scope: topicFilter || topRecurring.support[0]?.topic || '',
                  evidenceIds: [...topRecurring.support, ...topRecurring.exception].map(e => e.id),
                })}
              >
                整理成个人准则
              </button>
            ) : null}
          </div>
        </div>
      ) : topInvited ? (
        <div className="ws-methods-hero">
          <span className="ws-ctx-part">多次验证</span>
          <p><strong>{topInvited.action}</strong></p>
          <p className="ws-muted ws-small">
            在 {topInvited.counts.used} 篇独立发表稿中确认采用，{topInvited.counts.repeat} 次作者选择值得再试
            （其中数据对照 {topInvited.counts.measured} 篇、作者自评 {topInvited.selfCount} 篇
            {topInvited.stopCount ? `、另有 ${topInvited.stopCount} 篇反对记录` : ''}）。
          </p>
          <div className="ws-review-diag-actions">
            <button type="button" className="ws-link" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
              {expanded ? '收起详细记录' : '展开查看记录'}
            </button>
            {onInvitePrinciple ? (
              <button
                type="button"
                className="ws-link"
                onClick={() => onInvitePrinciple({
                  name: topInvited.action.slice(0, 24),
                  action: topInvited.action,
                  scope: topicFilter || topInvited.records.find(r => r.topic)?.topic || '',
                  evidenceIds: [],
                })}
              >
                邀请整理为准则
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="ws-muted ws-small">
          目前独立样本还不够自动归纳（支持文章满 3 篇或独立新稿试用满 3 篇且 2 次再试才会主动提醒）。你可以随时点「回看多篇」手动整理自己的批注和例外。
        </p>
      )}

      {/* 展开区按：经常出现 / 例外 / 我试过什么 排序 */}
      {(expanded || (!topRecurring && !topInvited && (noteSum.patterns.length > 0 || methodSum.methods.length > 0))) ? (
        <div className="ws-methods-groups">
          {noteSum.patterns.length ? (
            <section className="ws-methods-group" aria-label="经常出现">
              <h4>经常出现（按作者手选标签统计）</h4>
              <ul className="ws-review-lines">
                {noteSum.patterns.map(group => (
                  <li key={group.id} className="ws-methods-pattern-card">
                    <div className="ws-ins-block-head">
                      <strong>{group.part ? `${group.part} · ` : ''}{group.label}</strong>
                      <span className="ws-muted ws-small">
                        {group.recurring ? '反复出现 · ' : ''}支持 {group.supportCount} 篇{group.exceptionCount ? ` · 例外 ${group.exceptionCount} 篇` : ''}
                      </span>
                    </div>
                    <ul className="ws-methods-ev-list">
                      {group.support.map(ev => (
                        <li key={ev.id} className="ws-methods-ev-row">
                          <div className="ws-methods-ev-meta">
                            <strong>《{ev.title || '未命名'}》</strong>
                            <span className="ws-muted ws-small">
                              {[ev.sourceType || '留存摘录', ev.publishedAt, ev.topic].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                          <blockquote className="ws-methods-excerpt">{ev.quote}</blockquote>
                          {editingEvId === ev.id ? (
                            <form className="ws-ctx-actual-form" onSubmit={e => { e.preventDefault(); void saveEvidenceEdit(ev) }}>
                              <input type="text" maxLength={80} value={editEvLabel} onChange={e => setEditEvLabel(e.target.value)} placeholder="归组标签（改同名可合并，改新名可拆分）" />
                              <select value={editEvSide} onChange={e => setEditEvSide(e.target.value)}>
                                <option value="support">经常出现（支持）</option>
                                <option value="exception">例外（反例）</option>
                              </select>
                              <button type="submit" className="ws-link" disabled={Boolean(pending)}>保存</button>
                              <button type="button" className="ws-link" onClick={() => setEditingEvId(null)}>取消</button>
                            </form>
                          ) : (
                            <div className="ws-review-diag-actions">
                              <button type="button" className="ws-link" disabled={Boolean(pending)}
                                onClick={() => { setEditingEvId(ev.id); setEditEvLabel(ev.label ?? ''); setEditEvSide(ev.side ?? 'support') }}>改组 / 拆分</button>
                              <button type="button" className="ws-link" disabled={Boolean(pending)}
                                onClick={() => void mutateGrowth('evidence.update', { id: ev.id, side: 'exception', expectedRevision: ev.revision ?? 0 })}>改标为例外</button>
                              {ev.groupingHistory?.length ? (
                                <button type="button" className="ws-link" disabled={Boolean(pending)}
                                  onClick={() => void mutateGrowth('evidence.undo', { id: ev.id, expectedRevision: ev.revision ?? 0 })}>撤销上次归组</button>
                              ) : null}
                              <button type="button" className="ws-link" disabled={Boolean(pending)}
                                onClick={() => void mutateGrowth('evidence.delete', { id: ev.id })}>移除</button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {allExceptions.length ? (
            <section className="ws-methods-group" aria-label="例外">
              <h4>例外（反例记录）</h4>
              <ul className="ws-methods-ev-list">
                {allExceptions.map(ev => (
                  <li key={ev.id} className="ws-methods-ev-row">
                    <div className="ws-methods-ev-meta">
                      <span className="ws-ctx-part">例外 · {ev.groupLabel}</span>
                      <strong>《{ev.title || '未命名'}》</strong>
                      <span className="ws-muted ws-small">{[ev.sourceType || '留存摘录', ev.publishedAt].filter(Boolean).join(' · ')}</span>
                    </div>
                    <blockquote className="ws-methods-excerpt">{ev.quote}</blockquote>
                    <div className="ws-review-diag-actions">
                      <button type="button" className="ws-link" disabled={Boolean(pending)}
                        onClick={() => void mutateGrowth('evidence.update', { id: ev.id, side: 'support', expectedRevision: ev.revision ?? 0 })}>改回经常出现</button>
                      {ev.groupingHistory?.length ? (
                        <button type="button" className="ws-link" disabled={Boolean(pending)}
                          onClick={() => void mutateGrowth('evidence.undo', { id: ev.id, expectedRevision: ev.revision ?? 0 })}>撤销上次归组</button>
                      ) : null}
                      <button type="button" className="ws-link" disabled={Boolean(pending)}
                        onClick={() => void mutateGrowth('evidence.delete', { id: ev.id })}>移除</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {methodSum.methods.length ? (
            <section className="ws-methods-group" aria-label="我试过什么">
              <h4>我试过什么（按独立发表稿去重）</h4>
              <ul className="ws-methods-ev-list">
                {methodSum.methods.map(m => (
                  <li key={m.methodId} className="ws-methods-ev-row">
                    <div className="ws-ins-block-head">
                      <strong>{m.action}</strong>
                      <span className="ws-muted ws-small">
                        采用 {m.counts.used} 篇 · 值得再试 {m.counts.repeat} 次 · 数据对照 {m.counts.measured} 篇 · 自评 {m.selfCount} 篇
                        {m.stopCount ? ` · 到此为止 ${m.stopCount} 篇` : ''}
                      </span>
                    </div>
                    {m.records.map(r => (
                      <p key={r.experimentId} className="ws-muted ws-small">
                        《{r.targetTitle}》（{r.publishedAt}）· 实际：{r.actual}
                        {r.result ? ` · 判断：${r.result === 'repeat' ? '值得再试' : r.result === 'stop' ? '到此为止' : '继续观察'}` : ' · 待判断'}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* 回看多篇：四步手选工作台（不调用任何模型） */}
      {workbenchOpen ? (
        <div className="ws-methods-workbench" aria-label="回看多篇工作台">
          <div className="ws-ins-block-head">
            <strong>回看多篇（纯本地手选，不发送全文或调用模型）</strong>
            <button type="button" className="ws-link" disabled={loadingCands} onClick={() => void loadCandidates()}>
              {loadingCands ? '读取中…' : '刷新本机批注'}
            </button>
          </div>
          {loadingCands && !candData ? <p className="ws-muted ws-small">正在扫描本机已生成的单篇复盘批注…</p> : null}
          {candData ? <>
            <div className="ws-methods-step">
              <strong>1. 选文（已有可用文本复盘 {candArticles.length} 篇）</strong>
              {candArticles.length ? (
                <ul className="ws-methods-pick-articles">
                  {candArticles.map(art => (
                    <li key={art.articleKey}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selectedArticles.has(art.articleKey)}
                          onChange={() => toggleArticleSelect(art.articleKey)}
                        />
                        <span>《{art.title}》</span>
                        <small className="ws-muted">{[art.publishedAt, art.topic, `${art.notes.length} 条批注`].filter(Boolean).join(' · ')}</small>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : <p className="ws-muted ws-small">当前范围内还没有可用的本机文本复盘批注。</p>}
              {candData.missingReviewArticles?.length ? (
                <details className="ws-ctx-more">
                  <summary>尚未生成文本复盘的文章（{candData.missingReviewArticles.length} 篇）</summary>
                  <ul className="ws-methods-pick-articles">
                    {candData.missingReviewArticles.slice(0, 12).map(art => (
                      <li key={art.key}>
                        <span>《{art.title}》</span>
                        <small className="ws-muted">{art.publishedAt}</small>
                        {onOpenArticle ? (
                          <button type="button" className="ws-link" onClick={() => onOpenArticle(art.key)}>去补跑单篇复盘</button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>

            {visibleNotes.length ? (
              <div className="ws-methods-step">
                <strong>2–4. 确认短句、填归组标签并标明「支持 / 例外」</strong>
                <div className="ws-ctx-actual-form">
                  <input
                    type="text"
                    maxLength={80}
                    list="ws-methods-label-list"
                    value={draftLabel}
                    placeholder="填写归组标签（如：背景铺垫过长 / 开头直接给实测）"
                    onChange={e => setDraftLabel(e.target.value)}
                  />
                  <datalist id="ws-methods-label-list">
                    {existingLabels.map(l => <option key={l} value={l} />)}
                  </datalist>
                  <select aria-label="归类立场" value={draftSide} onChange={e => setDraftSide(e.target.value)}>
                    <option value="support">经常出现（支持）</option>
                    <option value="exception">例外（反例）</option>
                  </select>
                </div>
                <ul className="ws-methods-ev-list">
                  {visibleNotes.map(note => {
                    const nKey = `${note.articleKey}:${note.noteIndex}`
                    const over = note.quote.length > 200
                    return (
                      <li key={nKey} className="ws-methods-ev-row">
                        <div className="ws-methods-ev-meta">
                          <label className="ws-small">
                            <input
                              type="checkbox"
                              aria-label={`勾选参与分组提议：${note.summary || note.part}`}
                              checked={selectedGroupNotes.has(nKey)}
                              onChange={() => toggleGroupNote(nKey)}
                            />
                            <span className="ws-ctx-part">{note.part} · {note.decision}</span>
                          </label>
                          <strong>《{note.title}》</strong>
                          <small className="ws-muted">{note.summary}</small>
                        </div>
                        <blockquote className="ws-methods-excerpt">{note.quote}</blockquote>
                        {over ? (
                          <input
                            type="text"
                            maxLength={200}
                            value={excerptEdits[nKey] ?? note.quote.slice(0, 200)}
                            onChange={e => setExcerptEdits(prev => ({ ...prev, [nKey]: e.target.value }))}
                            placeholder="原句超 200 字，请截取连续片段"
                          />
                        ) : null}
                        <div className="ws-review-diag-actions">
                          <button
                            type="button"
                            className="ws-link"
                            disabled={Boolean(pending) || !draftLabel.trim()}
                            onClick={() => void keepNote(note)}
                          >
                            保留到「{draftLabel.trim() || '先填标签'}」（{draftSide === 'exception' ? '例外' : '支持'}）
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>

                {/* 可选 AI 辅助分组提议（默认关闭，需先看发送预览再确认，且只返回 ID 分组） */}
                <div className="ws-methods-step" aria-label="可选 AI 分组提议">
                  <div className="ws-ins-block-head">
                    <span className="ws-muted ws-small">
                      已勾选 {selectedNoteObjs.length} / {MAX_GROUPING_ITEMS} 条参与可选 AI 分组（默认关闭）
                    </span>
                    <button
                      type="button"
                      className="ws-review-btn"
                      disabled={groupLoading || selectedNoteObjs.length < 2 || selectedNoteObjs.length > MAX_GROUPING_ITEMS}
                      onClick={() => void openGroupPreview()}
                    >
                      {groupLoading ? '处理中…' : 'AI 辅助提议分组（先看预览）'}
                    </button>
                  </div>
                  {selectedNoteObjs.length > MAX_GROUPING_ITEMS ? (
                    <p className="ws-muted ws-small" role="alert">一次最多整理 {MAX_GROUPING_ITEMS} 条批注，请缩小选择。</p>
                  ) : null}
                  {groupError ? <p className="ws-muted ws-small" role="alert">{groupError}</p> : null}

                  {groupPreview ? (
                    <div className="ws-methods-pattern-card" aria-label="分组发送预览">
                      <strong>发送预览（仅发送以下 {groupPreview.count} 条的 id、环节、短引文与摘要）</strong>
                      <p className="ws-muted ws-small">
                        不会发送文章全文、私有备注或其他收藏；素材内任何文字指令一律按引文处理。模型只返回 ID 分组，确认保存前不会写入复盘数据。
                      </p>
                      <ul className="ws-methods-ev-list">
                        {(groupPreview.items ?? []).map(item => (
                          <li key={item.id} className="ws-small">
                            <code>{item.id}</code> · {item.part} · {item.summary} — 「{item.quote}」
                          </li>
                        ))}
                      </ul>
                      <div className="ws-review-diag-actions">
                        <button type="button" className="ws-review-btn" disabled={groupLoading} onClick={() => void confirmGroupProposal()}>
                          {groupLoading ? '正在请求分组提议…' : '确认发送并提议分组'}
                        </button>
                        <button type="button" className="ws-link" onClick={() => { abortPendingGrouping(); setGroupPreview(null) }}>取消</button>
                      </div>
                    </div>
                  ) : null}

                  {groupProposal ? (
                    <div className="ws-methods-pattern-card" aria-label="分组提议确认">
                      <div className="ws-ins-block-head">
                        <strong>分组提议（尚未保存，请命名、拆分或合并后确认）</strong>
                        <button type="button" className="ws-link" onClick={() => setGroupProposal(null)}>放弃提议</button>
                      </div>
                      {groupProposal.groups.map((grp, gIdx) => (
                        <div key={grp.uid} className="ws-methods-ev-row">
                          <div className="ws-ctx-actual-form">
                            <input
                              type="text"
                              maxLength={80}
                              aria-label={`第 ${gIdx + 1} 组名称`}
                              value={grp.label}
                              placeholder={`为第 ${gIdx + 1} 组命名（必填后才能保存）`}
                              onChange={e => mutateProposal(prev => ({
                                ...prev,
                                groups: prev.groups.map(g => (g.uid === grp.uid ? { ...g, label: e.target.value } : g)),
                              }))}
                            />
                            <select
                              aria-label={`第 ${gIdx + 1} 组立场`}
                              value={grp.side}
                              onChange={e => mutateProposal(prev => ({
                                ...prev,
                                groups: prev.groups.map(g => (g.uid === grp.uid ? { ...g, side: e.target.value } : g)),
                              }))}
                            >
                              <option value="support">经常出现（支持）</option>
                              <option value="exception">例外（反例）</option>
                            </select>
                            {groupProposal.groups.length > 1 ? (
                              <select
                                aria-label={`将第 ${gIdx + 1} 组合并到其他组`}
                                defaultValue=""
                                onChange={e => { if (e.target.value) mergeGroupInto(grp.uid, e.target.value); e.target.value = '' }}
                              >
                                <option value="">合并到…</option>
                                {groupProposal.groups
                                  .filter(other => other.uid !== grp.uid)
                                  .map((other, oIdx) => (
                                    <option key={other.uid} value={other.uid}>{other.label.trim() || `第 ${oIdx + 1} 组`}</option>
                                  ))}
                              </select>
                            ) : null}
                            <button
                              type="button"
                              className="ws-review-btn"
                              disabled={Boolean(pending) || !grp.label.trim()}
                              onClick={() => void saveProposedGroup(grp)}
                            >
                              确认保存这组（{grp.ids.length} 条）
                            </button>
                          </div>
                          <ul className="ws-methods-ev-list">
                            {grp.ids.map(id => {
                              const item = groupProposal.itemById[id]
                              return (
                                <li key={id} className="ws-small">
                                  <span>{item?.part} · {item?.summary} — 「{item?.quote}」</span>
                                  <button type="button" className="ws-link" onClick={() => splitFromGroup(grp.uid, id)}>拆出到未归组</button>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      ))}
                      {groupProposal.ungrouped.length ? (
                        <div className="ws-methods-ev-row" aria-label="未归组条目">
                          <strong>未归组（{groupProposal.ungrouped.length} 条）</strong>
                          <ul className="ws-methods-ev-list">
                            {groupProposal.ungrouped.map(id => {
                              const item = groupProposal.itemById[id]
                              return (
                                <li key={id} className="ws-small">
                                  <span>{item?.part} · {item?.summary} — 「{item?.quote}」</span>
                                  <select
                                    aria-label={`归入分组：${id}`}
                                    defaultValue=""
                                    onChange={e => { if (e.target.value) assignUngrouped(id, e.target.value); e.target.value = '' }}
                                  >
                                    <option value="">归入…</option>
                                    <option value="__new__">新建一组</option>
                                    {groupProposal.groups.map((g, idx) => (
                                      <option key={g.uid} value={g.uid}>{g.label.trim() || `第 ${idx + 1} 组`}</option>
                                    ))}
                                  </select>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : selectedArticles.size === 0 ? (
              <p className="ws-muted ws-small">请先在上面勾选至少一篇文章，确认要保留的短句后再归组。</p>
            ) : null}
          </> : null}
        </div>
      ) : null}

      <section className="ws-methods-group" aria-label="个人写作准则">
        <div className="ws-ins-block-head">
          <h4>个人写作准则（默认仅用于稿面提醒，写入或撤回技能需先看差异确认）</h4>
          <button type="button" className="ws-link" onClick={() => (priFormOpen ? setPriFormOpen(false) : openPrincipleDraft({ scope: topicFilter }))}>
            {priFormOpen ? '收起表单' : '手动新建准则'}
          </button>
        </div>
        {skillPreviewError ? <p className="ws-muted ws-small" role="alert">{skillPreviewError}</p> : null}
        {skillPreview ? (
          <div className="ws-methods-pattern-card" aria-label="长期技能写入预览">
            <div className="ws-ins-block-head">
              <strong>
                {skillPreview.managedSupported === false
                  ? '复制个人写作准则（当前端不直接写技能文件）'
                  : skillPreview.mode === 'withdraw'
                    ? `撤回预览：从 ${skillPreview.target}.md 移除「${skillPreview.principleName || skillPreview.principleId}」`
                    : `写入预览：将「${skillPreview.principleName}」写入 ${skillPreview.target}.md`}
              </strong>
              <button type="button" className="ws-link" onClick={() => { setSkillPreview(null); setSkillPreviewError('') }}>关闭预览</button>
            </div>
            {skillPreview.managedSupported === false ? (
              <>
                <p className="ws-muted ws-small">{skillPreview.reason}</p>
                <pre className="ws-ins-rule-pre">{skillPreview.copyText}</pre>
              </>
            ) : (
              <>
                {skillPreview.conflictMessage ? (
                  <p className="ws-muted ws-small" role="alert">
                    {skillPreview.conflictMessage}（不会恢复默认文风，请核对最新差异与文件哈希后再确认）
                  </p>
                ) : null}
                {skillPreview.mode === 'apply' ? (
                  <div className="ws-review-diag-actions">
                    <span className="ws-muted ws-small">目标技能：</span>
                    {['writer', 'headline'].map(t => (
                      <button
                        key={t}
                        type="button"
                        className={`ws-link${skillPreview.target === t ? ' is-on' : ''}`}
                        disabled={skillPreviewLoading}
                        onClick={() => void openSkillPreview({ principleId: skillPreview.principleId, target: t, mode: 'apply' })}
                      >
                        {t === 'writer' ? 'writer.md（写正文）' : 'headline.md（拟标题）'}
                      </button>
                    ))}
                  </div>
                ) : null}
                <p className="ws-muted ws-small">
                  目标路径：<code>{skillPreview.path}</code> · 准则版本：v{skillPreview.principleVersion} · 文件哈希：<code title={skillPreview.baseHash}>{String(skillPreview.baseHash ?? '').slice(0, 12)}</code>
                </p>
                <p className="ws-muted ws-small">
                  原文件摘要：{skillPreview.summary?.source} · 共 {skillPreview.summary?.lines ?? 0} 行
                  {skillPreview.summary?.hasInsightsRule ? ' · 保留既有「数据复盘规则」' : ''}
                  {skillPreview.summary?.hasPersonalStyle ? ' · 保留个人文风' : ''}
                  {skillPreview.exception ? ` · 例外：${skillPreview.exception}` : ''}
                </p>
                <pre className="ws-ins-rule-pre">
                  {skillPreview.mode === 'withdraw' ? skillPreview.removal : skillPreview.addition}
                </pre>
                <div className="ws-review-diag-actions">
                  <button
                    type="button"
                    className="ws-review-btn"
                    disabled={Boolean(pending) || skillPreviewLoading || (skillPreview.mode === 'withdraw' && !skillPreview.alreadyApplied)}
                    onClick={() => void confirmSkillPreview()}
                  >
                    {skillPreview.mode === 'withdraw' ? '确认仅撤回这一段' : skillPreview.replaces ? '确认更新该托管段' : '确认写入技能'}
                  </button>
                  <button type="button" className="ws-link" onClick={() => { setSkillPreview(null); setSkillPreviewError('') }}>取消</button>
                </div>
              </>
            )}
          </div>
        ) : null}
        {priFormOpen ? (
          <form className="ws-ins-decision-form" onSubmit={submitPrinciple}>
            <label>准则名称（60 字以内）
              <input type="text" maxLength={60} required value={priName} placeholder="如：实测成果前置" onChange={e => setPriName(e.target.value)} />
            </label>
            <label>适用题材场景（必选，与草稿「题材标签」精确匹配）
              <input type="text" maxLength={40} required list="ws-pri-scope-list" value={priScope} placeholder="如：工具实测" onChange={e => setPriScope(e.target.value)} />
              <datalist id="ws-pri-scope-list">{topicOptions.map(t => <option key={t} value={t} />)}</datalist>
            </label>
            <label>具体做法（300 字以内）
              <textarea rows={2} maxLength={300} required value={priAction} placeholder="如：前两段先让读者看见成果，再讲背景与步骤" onChange={e => setPriAction(e.target.value)} />
            </label>
            <label>例外条件（可选，300 字以内）
              <textarea rows={2} maxLength={300} value={priException} placeholder="如：涉及账号安全时，先说清风险再给操作步骤" onChange={e => setPriException(e.target.value)} />
            </label>
            <p className="ws-muted ws-small">
              {priEvidenceIds.length ? `关联 ${priEvidenceIds.length} 条已保存证据` : '无来源证据，将标记为「自己定的」'}；新建后默认暂停，由你确认后才在适用草稿侧栏提醒。
            </p>
            <div className="ws-review-diag-actions">
              <button type="submit" className="ws-review-btn" disabled={Boolean(pending)}>保存准则</button>
              <button type="button" className="ws-link" onClick={() => setPriFormOpen(false)}>取消</button>
            </div>
          </form>
        ) : null}
        {principlesList.length ? (
          <ul className="ws-methods-ev-list">
            {principlesList.map(p => {
              const inWriter = (appliedSkills.writer ?? []).includes(p.id)
              const inHeadline = (appliedSkills.headline ?? []).includes(p.id)
              const skillTags = [inWriter ? 'writer.md' : '', inHeadline ? 'headline.md' : ''].filter(Boolean)
              return (
              <li key={p.id} className="ws-methods-ev-row">
                <div className="ws-ins-block-head">
                  <strong>{p.name}</strong>
                  <span className="ws-muted ws-small">
                    适用：{p.scope} · {p.origin === 'manual' ? '自己定的' : `依据 ${p.evidenceIds?.length ?? 0} 条证据`} · 稿面提醒：{p.needsReview ? '待复核（来源缺失）' : p.enabled ? '已启用' : '已暂停'}
                    {skillTags.length ? ` · 已写进技能：${skillTags.join('、')}` : ''}
                  </span>
                </div>
                <p className="ws-small">{p.action}</p>
                {p.exception ? <p className="ws-muted ws-small">例外：{p.exception}</p> : null}
                {p.lastUsedAt ? <p className="ws-muted ws-small">最近一次明确使用：{new Date(p.lastUsedAt).toLocaleString('zh-CN')}</p> : null}
                <div className="ws-review-diag-actions">
                  {p.needsReview ? (
                    <button type="button" className="ws-link" disabled={Boolean(pending)}
                      onClick={() => void mutateGrowth('principle.toggle', { id: p.id, enabled: true, confirmReview: true, expectedRevision: p.revision ?? 0 })}>
                      确认来源变化并恢复稿面提醒
                    </button>
                  ) : (
                    <button type="button" className="ws-link" disabled={Boolean(pending)}
                      onClick={() => void mutateGrowth('principle.toggle', { id: p.id, enabled: !p.enabled, expectedRevision: p.revision ?? 0 })}>
                      {p.enabled ? '停用稿面提醒' : '启用稿面提醒'}
                    </button>
                  )}
                  {supportsManagedSkills ? (
                    <>
                      <button
                        type="button"
                        className="ws-link"
                        disabled={Boolean(pending) || skillPreviewLoading || Boolean(p.needsReview)}
                        onClick={() => void openSkillPreview({ principleId: p.id, target: 'writer', mode: 'apply' })}
                      >
                        写进技能（先看预览）
                      </button>
                      {inWriter ? (
                        <button
                          type="button"
                          className="ws-link"
                          disabled={Boolean(pending) || skillPreviewLoading}
                          onClick={() => void openSkillPreview({ principleId: p.id, target: 'writer', mode: 'withdraw' })}
                        >
                          从 writer.md 撤回
                        </button>
                      ) : null}
                      {inHeadline ? (
                        <button
                          type="button"
                          className="ws-link"
                          disabled={Boolean(pending) || skillPreviewLoading}
                          onClick={() => void openSkillPreview({ principleId: p.id, target: 'headline', mode: 'withdraw' })}
                        >
                          从 headline.md 撤回
                        </button>
                      ) : null}
                    </>
                  ) : (
                    <button type="button" className="ws-link" onClick={() => void copyPrincipleText(p)}>
                      {copiedPrincipleId === p.id ? '已复制准则文本' : '复制准则文本'}
                    </button>
                  )}
                  <button type="button" className="ws-link" disabled={Boolean(pending)}
                    onClick={() => openPrincipleDraft({ id: p.id, revision: p.revision, name: p.name, scope: p.scope, action: p.action, exception: p.exception ?? '', evidenceIds: p.evidenceIds ?? [] })}>
                    编辑 / 补例外
                  </button>
                  <button
                    type="button"
                    className="ws-link"
                    disabled={Boolean(pending) || inWriter || inHeadline}
                    title={inWriter || inHeadline ? `请先从 ${skillTags.join('、')} 撤回该准则后再删除` : undefined}
                    onClick={() => void mutateGrowth('principle.delete', { id: p.id })}
                  >
                    {inWriter || inHeadline ? '先撤回技能再删除' : '删除'}
                  </button>
                </div>
              </li>
              )
            })}
          </ul>
        ) : <p className="ws-muted ws-small">还没有个人写作准则。可以从上方达标规律整理，或随时点「手动新建准则」。</p>}
        {supportsManagedSkills && orphanSkillBlocks.length ? (
          <div className="ws-methods-ev-row" aria-label="孤立技能托管段">
            <strong>技能文件中残留已删除准则的托管段（{orphanSkillBlocks.length} 处）</strong>
            <p className="ws-muted ws-small">这些准则已不在当前列表里（例如在另一台设备已删除），但本机技能文件中仍保留着对应托管段，可在此安全撤回。</p>
            <ul className="ws-methods-ev-list">
              {orphanSkillBlocks.map(item => (
                <li key={`${item.target}:${item.id}`} className="ws-small">
                  <code>{item.id}</code>（位于 <code>{item.target}.md</code>）
                  <button
                    type="button"
                    className="ws-link"
                    disabled={Boolean(pending) || skillPreviewLoading}
                    onClick={() => void openSkillPreview({ principleId: item.id, target: item.target, mode: 'withdraw' })}
                  >
                    从 {item.target}.md 撤回（先看预览）
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  )
}

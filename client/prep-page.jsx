import React from 'react'
import { usePresence } from './motion.jsx'
import { bagDue, bagSnippet, bagTimetable, isEditableTarget, prepDateline, prepShortDate, summarizePrep } from './prep-model.js'
import { EditorialColophon, EditorialMasthead, ProofBar } from './editorial-chrome.jsx'
import { confirmAction, loadPrep, prepAct, refresh, setState, toast, uploadPrepAsset, useStudio } from './state.js'
import { PrepIcon, pendingPromotion, savePendingPromotion, submitPromotion, validateImageFile, openArticleInPaper, useFilePreview, ImageLightbox } from './prep-shared.jsx'
import { CreateBagDialog, ClusterNotesDialog } from './prep-dialogs.jsx'
import { BagDrawer } from './prep-drawer.jsx'
import { HotTopicsDrawer } from './prep-hot.jsx'
import { CaptureBox, NotesSection, NoteRow, BatchDock } from './prep-notes.jsx'

function deriveNoteTitle(notes) {
  const first = notes?.[0]
  if (!first) return ''
  const raw = (first.text || first.image?.name || '').replace(/\s+/g, ' ').trim()
  return raw.slice(0, 24)
}

export function PrepView({ data }) {
  const prep = useStudio(s => s.prep)
  const activeBagId = useStudio(s => s.activeBagId)
  const prepLocateNoteId = useStudio(s => s.prepLocateNoteId)
  const quickCaptureOpen = useStudio(s => s.quickCaptureOpen)
  const pending = useStudio(s => s.pending)

  const [query, setQuery] = React.useState('')
  const [noteFilter, setNoteFilter] = React.useState('all')
  // 切到其他模块也保留尚未投递的速记和图片，仅在当前工作区会话内有效。
  const captureText = useStudio(s => s.captureText ?? '')
  const captureFile = useStudio(s => s.captureFile ?? null)
  const setCaptureText = captureText => setState({ captureText })
  const setCaptureFile = captureFile => setState({ captureFile })
  const [captureDragOver, setCaptureDragOver] = React.useState(false)
  const captureTargetBagId = useStudio(s => s.captureTargetBagId ?? null)
  const setCaptureTargetBagId = captureTargetBagId => setState({ captureTargetBagId })
  const capturing = useStudio(s => Boolean(s.capturing))

  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [hotOpen, setHotOpen] = React.useState(false)
  const closeHot = React.useCallback(() => setHotOpen(false), [])
  const [settledExpanded, setSettledExpanded] = React.useState(false)
  const [locatedNoteId, setLocatedNoteId] = React.useState(null)
  const [selectedIds, setSelectedIds] = React.useState(() => new Set())
  const [draggingNoteId, setDraggingNoteId] = React.useState(null)
  const [dropBagId, setDropBagId] = React.useState(null)

  const [createBagModal, setCreateBagModal] = React.useState(null) // null | { initialTitle, noteIds }
  const [clusterOpen, setClusterOpen] = React.useState(false)
  const [batchAssignOpen, setBatchAssignOpen] = React.useState(false)
  const [directPromote, setDirectPromote] = React.useState(null) // null | { title, busyMode }
  const [lightbox, setLightbox] = React.useState(null) // null | { src, alt }

  const captureInputRef = React.useRef(null)
  const searchInputRef = React.useRef(null)
  const capturePreviewUrl = useFilePreview(captureFile)

  const retryPromotion = useStudio(s => s.pendingPromotion === undefined ? pendingPromotion : s.pendingPromotion)
  const retryBusy = useStudio(s => Boolean(s.promotionInFlight))
  const dialog = useStudio(s => s.dialog)
  const hasModel = Boolean(data?.model)

  // Initial load + refresh on window focus so CLI-added notes/bags show up automatically
  React.useEffect(() => {
    const syncPrep = () => {
      void loadPrep()
      void refresh()
    }
    syncPrep()
    window.addEventListener('focus', syncPrep)
    return () => window.removeEventListener('focus', syncPrep)
  }, [])

  const summary = React.useMemo(
    () => summarizePrep(prep, { query, noteFilter }),
    [prep, query, noteFilter],
  )

  const fullSummary = React.useMemo(
    () => (prep ? summarizePrep(prep) : null),
    [prep],
  )

  // Also resolve activeBag from unfiltered prep so search never hides the open drawer
  const activeBag = React.useMemo(() => {
    if (!activeBagId || !fullSummary) return null
    return [...fullSummary.activeBags, ...fullSummary.promotedBags, ...fullSummary.archivedBags].find(b => b.id === activeBagId) ?? null
  }, [activeBagId, fullSummary])

  const unfilteredActiveBags = fullSummary?.activeBags ?? []

  // Reset capture target if the targeted bag is no longer active
  React.useEffect(() => {
    if (captureTargetBagId && !unfilteredActiveBags.some(b => b.id === captureTargetBagId)) {
      setCaptureTargetBagId(null)
    }
  }, [captureTargetBagId, unfilteredActiveBags])

  React.useEffect(() => {
    if (!locatedNoteId) return undefined
    const timer = setTimeout(() => setLocatedNoteId(null), 1800)
    return () => clearTimeout(timer)
  }, [locatedNoteId])

  // 从今日台点击自由纸条跳转过来时：清除筛选/搜索、自动展开「更早的纸条」、滚动并高亮目标纸条
  React.useEffect(() => {
    if (!prepLocateNoteId || !prep || !fullSummary) return undefined
    const target = (prep.notes ?? []).find(n => n?.id === prepLocateNoteId)
    if (!target) {
      setState({ prepLocateNoteId: null })
      return undefined
    }
    if (target.bagId) {
      setState({ activeBagId: target.bagId, prepLocateNoteId: null })
      return undefined
    }
    if (query) {
      setQuery('')
      return undefined
    }
    if (noteFilter !== 'all') {
      setNoteFilter('all')
      return undefined
    }
    const inCollapsedSettled = fullSummary.collapseSettled
      && !settledExpanded
      && fullSummary.settledFreeNotes.some(n => n.id === prepLocateNoteId)
    if (inCollapsedSettled) {
      setSettledExpanded(true)
      return undefined
    }
    const raf = window.requestAnimationFrame(() => {
      const el = document.getElementById(`ws-prep-note-${prepLocateNoteId}`)
      if (el) {
        const reduced = typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
        el.focus({ preventScroll: true })
        setLocatedNoteId(prepLocateNoteId)
      }
      setState({ prepLocateNoteId: null })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [prepLocateNoteId, prep, fullSummary, query, noteFilter, settledExpanded])

  // Prune selected note IDs that are no longer free notes
  React.useEffect(() => {
    if (!selectedIds.size) return
    const freeSet = new Set((prep?.notes ?? []).filter(n => n && !n.bagId).map(n => n.id))
    let changed = false
    const next = new Set()
    for (const id of selectedIds) {
      if (freeSet.has(id)) next.add(id)
      else changed = true
    }
    if (changed) {
      setSelectedIds(next)
      if (next.size === 0) {
        setDirectPromote(null)
        setBatchAssignOpen(false)
      }
    }
  }, [prep?.notes, selectedIds])

  // N 聚焦速记，避开弹窗和正在输入的区域。
  React.useEffect(() => {
    const onKeyDown = event => {
      if (dialog || quickCaptureOpen || activeBagId || hotOpen || createBagModal || clusterOpen || lightbox) return
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      if (isEditableTarget(event.target)) return
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault()
        captureInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dialog, quickCaptureOpen, activeBagId, hotOpen, createBagModal, clusterOpen, lightbox])

  const pickCaptureImage = file => {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    setCaptureFile(file)
  }

  const submitCapture = async () => {
    if (capturing) return
    const trimmed = captureText.trim()
    if (!trimmed && !captureFile) return
    setState({ capturing: true })
    try {
      let image = null
      if (captureFile) {
        try {
          const uploaded = await uploadPrepAsset(captureFile)
          if (!uploaded) return
          image = {
            assetId: uploaded.assetId,
            ext: uploaded.ext,
            mimeType: uploaded.mimeType,
            bytes: uploaded.bytes,
            ...(uploaded.name ? { name: uploaded.name } : {}),
          }
        } catch (err) {
          toast(err?.message || '图片上传失败', true)
          return
        }
      }
      const res = await prepAct('prep/notes', {
        text: trimmed,
        bagId: captureTargetBagId || null,
        ...(image ? { image } : {}),
      })
      if (res?.note) {
        setState(s => ({
          captureText: s.captureText === captureText ? '' : s.captureText,
          captureFile: s.captureFile === captureFile ? null : s.captureFile,
        }))
        if (captureTargetBagId) {
          const targetBag = unfilteredActiveBags.find(b => b.id === captureTargetBagId)
          toast(`已投递至「${targetBag?.title || '选题袋'}」`)
        }
      }
    } finally {
      setState({ capturing: false })
    }
  }

  const toggleSelect = id => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      if (next.size === 0) {
        setDirectPromote(null)
        setBatchAssignOpen(false)
      }
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
    setDirectPromote(null)
    setBatchAssignOpen(false)
  }

  const selectedNoteObjects = React.useMemo(() => {
    if (!selectedIds.size) return []
    return (prep?.notes ?? []).filter(n => n && !n.bagId && selectedIds.has(n.id))
  }, [selectedIds, prep?.notes])

  const assignNoteToBag = async (noteId, bag) => {
    const res = await prepAct('prep/notes/update', { id: noteId, bagId: bag.id })
    if (res?.note) toast(`已归入「${bag.title}」`)
  }

  const handleBatchAssign = async bag => {
    const ids = [...selectedIds]
    if (!ids.length) return
    const res = await prepAct('prep/notes/batch', {
      action: 'assign',
      noteIds: ids,
      bagId: bag.id,
      onlyFree: true,
    })
    if (res) {
      toast(`已将 ${res.movedIds?.length ?? ids.length} 条纸条归入「${bag.title}」`)
      clearSelection()
    }
  }

  const handleBatchDelete = async () => {
    const ids = [...selectedIds]
    if (!ids.length) return
    const res = await prepAct('prep/notes/delete', { ids })
    if (res) {
      toast(`已删除 ${res.deletedIds?.length ?? ids.length} 条纸条`)
      clearSelection()
    }
  }

  const handleDeleteBag = async bag => {
    if (!bag || pending) return
    const hasNotes = bag.noteCount > 0
    const message = `确认删除「${bag.title}」？${hasNotes ? '袋内想法默认退回自由纸条。' : ''}`
    if (!await confirmAction(message, { title: '删除选题袋', confirmText: '删除', danger: true })) return
    const res = await prepAct('prep/bags/delete', { id: bag.id, keepNotes: true })
    if (res?.deletedBagId) {
      toast(res.releasedNoteIds?.length
        ? `已删除选题袋，${res.releasedNoteIds.length} 条想法已退回自由纸条`
        : '已删除选题袋')
      if (activeBagId === bag.id) setState({ activeBagId: null })
    }
  }

  const openDirectPromoteConfirm = () => {
    setBatchAssignOpen(false)
    setDirectPromote(prev => prev
      ? null
      : { title: deriveNoteTitle(selectedNoteObjects), busyMode: '' })
  }

  const runDirectPromote = async mode => {
    if (!directPromote || directPromote.busyMode) return
    const ids = [...selectedIds]
    if (!ids.length) return
    setDirectPromote(prev => (prev ? { ...prev, busyMode: mode } : prev))
    try {
      const res = await submitPromotion({
        noteIds: ids,
        title: directPromote.title.trim() || deriveNoteTitle(selectedNoteObjects) || '未命名选题',
        mode,
        ...(mode === 'ai' && directPromote.draftPlaceholders ? { draftPlaceholders: true } : {}),
        ...(mode === 'ai' && directPromote.screenshotPlaceholders ? { screenshotPlaceholders: true } : {}),
      })
      if (res?.articleId) {
        clearSelection()
        if (!res.warnings?.length) toast(mode === 'ai' ? '已合袋并放上稿面，正在带料起草' : '已合袋并开空白稿面')
      } else {
        setDirectPromote(prev => (prev ? { ...prev, busyMode: '' } : prev))
      }
    } catch {
      setDirectPromote(prev => (prev ? { ...prev, busyMode: '' } : prev))
    }
  }

  const targetBag = captureTargetBagId
    ? unfilteredActiveBags.find(b => b.id === captureTargetBagId) ?? null
    : null

  const historyCount = summary.promotedBags.length + summary.archivedBags.length
  const showHistory = historyOpen || (summary.hasQuery && historyCount > 0 && summary.activeBags.length === 0)
  const batchBar = usePresence(selectedIds.size > 0)

  if (!prep) {
    return (
      <main className="ws-page ws-prep">
        <div className="ws-center"><span className="ws-shimmer">正在打开备稿桌…</span></div>
      </main>
    )
  }

  const now = Date.now()
  const activeBags = fullSummary?.activeBags ?? []
  const urgentSponsored = activeBags.find(bag => {
    if (bag.type !== 'sponsored') return false
    const d = bagDue(bag.targetDate, now)
    return d.tone === 'bad' || bagSnippet(bag).bad
  }) ?? null
  let overdueCount = 0
  let dueTodayCount = 0
  let dueSoonCount = 0
  for (const bag of activeBags) {
    const d = bagDue(bag.targetDate, now)
    if (d.primary === '已过期') overdueCount += 1
    else if (d.primary === '今天交') dueTodayCount += 1
    else if (d.tone === 'strong') dueSoonCount += 1
  }
  const timetable = bagTimetable(summary.activeBags, now)
  const freeNotesCount = fullSummary?.counts?.freeNotes ?? 0
  const hasProofItems = Boolean(urgentSponsored || overdueCount > 0 || dueTodayCount > 0 || dueSoonCount > 0 || freeNotesCount > 0)
  const historyLabel = [
    summary.promotedBags.length ? `已成稿 ${summary.promotedBags.length}` : '',
    summary.archivedBags.length ? `已归档 ${summary.archivedBags.length}` : '',
  ].filter(Boolean).join(' · ')

  return (
    <main className="ws-page ws-prep">
      <div className="ws-prep-shell">
        <EditorialMasthead
          title="备稿"
          meta={prepDateline(now)}
          drag
          actions={(
            <div className="ws-prep-tools">
              <label className="ws-prep-search">
                <PrepIcon name="search" size={14} />
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label="搜索选题、甲方、纸条"
                  placeholder="搜纸条和选题袋"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    setQuery('')
                    event.currentTarget.blur()
                  }}
                />
              </label>
              <button
                type="button"
                className="ws-prep-btn is-primary"
                onClick={() => setHotOpen(true)}
              >
                <PrepIcon name="flame" size={14} />热点选题
              </button>
              <button
                type="button"
                className="ws-prep-btn is-primary"
                onClick={() => setCreateBagModal({ initialTitle: '', noteIds: null })}
              >
                <PrepIcon name="plus" size={14} />新选题袋
              </button>
            </div>
          )}
        />

        {hasProofItems ? (
          <ProofBar
            label="备稿提示"
            items={(
              <>
                {urgentSponsored ? (
                  <button
                    type="button"
                    className="ws-ed-proof-item is-warn"
                    onClick={() => setState({ activeBagId: urgentSponsored.id })}
                  >
                    {urgentSponsored.title}（{bagDue(urgentSponsored.targetDate, now).primary === '没定日子' ? '要点卡待补' : bagDue(urgentSponsored.targetDate, now).primary}）
                  </button>
                ) : null}
                {overdueCount > 0 ? (
                  <span className="ws-ed-proof-item is-warn"><b>{overdueCount}</b> 袋已过期</span>
                ) : null}
                {dueTodayCount > 0 ? (
                  <span className="ws-ed-proof-item is-warn"><b>{dueTodayCount}</b> 袋今日交</span>
                ) : null}
                {dueSoonCount > 0 ? (
                  <span className="ws-ed-proof-item is-warn"><b>{dueSoonCount}</b> 袋 3 天内交</span>
                ) : null}
                {freeNotesCount > 0 ? (
                  <span className="ws-ed-proof-item"><b>{freeNotesCount}</b> 张纸条还没归袋</span>
                ) : null}
              </>
            )}
            action={freeNotesCount >= 5 && hasModel ? (
              <button type="button" className="ws-ed-ulink" onClick={() => setClusterOpen(true)}>先整理纸条</button>
            ) : null}
          />
        ) : null}

        {prep.error ? (
          <p className="ws-prep-notice is-bad" role="alert">
            <span>读取备稿数据失败：{prep.error}</span>
            <button type="button" className="ws-prep-text-btn" onClick={() => void loadPrep()}>重试</button>
          </p>
        ) : null}

        {retryPromotion ? (
          <p className="ws-prep-notice" role="status">
            <span>上一次建稿结果尚未确认。</span>
            <button
              type="button"
              className="ws-prep-text-btn"
              disabled={retryBusy}
              onClick={() => void submitPromotion()}
            >{retryBusy ? '正在确认…' : '重试建稿'}</button>
            <button
              type="button"
              className="ws-prep-text-btn"
              disabled={retryBusy}
              onClick={() => savePendingPromotion(null)}
            >关闭提示</button>
          </p>
        ) : null}

        <div className="ws-prep-body">
          <div className="ws-prep-capture-area">
            <CaptureBox
              inputRef={captureInputRef}
              text={captureText}
              onTextChange={setCaptureText}
              file={captureFile}
              previewUrl={capturePreviewUrl}
              onPickImage={pickCaptureImage}
              onClearImage={() => setCaptureFile(null)}
              dragOver={captureDragOver}
              onDragOverChange={setCaptureDragOver}
              bags={unfilteredActiveBags}
              targetBag={targetBag}
              onTargetChange={setCaptureTargetBagId}
              capturing={capturing}
              onSubmit={() => void submitCapture()}
            />
          </div>

          <section className="ws-prep-bags" aria-label="选题袋">
            <div className="ws-prep-head">
              <h2>选题袋 <span>{summary.activeBags.length}</span></h2>
              {draggingNoteId ? <span className="ws-prep-head-hint">拖到某一袋上松手</span> : null}
            </div>

            {summary.activeBags.length > 0 ? (
              <ul className="ws-prep-bag-list">
                {timetable.rows.map((row, index) => {
                  const { bag, clock } = row
                  const isSponsored = bag.type === 'sponsored'
                  const snippet = bagSnippet(bag)
                  const isDropTarget = dropBagId === bag.id
                  const partner = String(bag.brief?.partner ?? '').trim()
                  const mustCount = bag.brief?.mustInclude?.length ?? 0
                  const tabooCount = bag.brief?.taboo?.length ?? 0
                  const limits = isSponsored
                    ? [mustCount ? `必带 ${mustCount}` : '', tabooCount ? `红线 ${tabooCount}` : ''].filter(Boolean).join(' · ')
                    : ''
                  const dateText = clock ? `${clock.month}${Number(clock.day)}日 ${clock.weekday}` : '没定日子'
                  return (
                    <React.Fragment key={bag.id}>
                      {index === timetable.todayIndex ? (
                        <li className="ws-prep-tt-today" aria-hidden="true">
                          <span>今天</span>
                          <i />
                        </li>
                      ) : null}
                      <li className={row.showDate ? 'is-new-date' : 'is-same-date'}>
                        <button
                          type="button"
                          className={`ws-prep-bag is-${row.tone}${isSponsored ? ' is-sponsored' : ''}${isDropTarget ? ' is-drop' : ''}`}
                          onClick={() => setState({ activeBagId: bag.id })}
                          onDragOver={e => {
                            if (!draggingNoteId && !e.dataTransfer.types.includes('application/x-ws-prep-note')) return
                            e.preventDefault()
                            e.dataTransfer.dropEffect = 'move'
                            if (dropBagId !== bag.id) setDropBagId(bag.id)
                          }}
                          onDragLeave={e => {
                            if (!e.currentTarget.contains(e.relatedTarget) && dropBagId === bag.id) {
                              setDropBagId(null)
                            }
                          }}
                          onDrop={e => {
                            if (!draggingNoteId && !e.dataTransfer.types.includes('application/x-ws-prep-note')) return
                            e.preventDefault()
                            const noteId = e.dataTransfer.getData('application/x-ws-prep-note') || draggingNoteId
                            setDropBagId(null)
                            setDraggingNoteId(null)
                            if (noteId) void assignNoteToBag(noteId, bag)
                          }}
                        >
                          <span className="ws-prep-bag-when">
                            {row.showDate ? (
                              clock ? (
                                <>
                                  <b aria-hidden="true">{clock.day}</b>
                                  <small aria-hidden="true">{row.showMonth ? `${clock.month} ` : ''}{clock.weekday}</small>
                                </>
                              ) : <b className="is-none" aria-hidden="true">未定</b>
                            ) : null}
                            <span className="ws-sr-only">{dateText}</span>
                          </span>
                          <span className="ws-prep-bag-main">
                            {isSponsored ? (
                              <span className="ws-prep-bag-kicker">
                                <i className="ws-prep-seal" aria-hidden="true">商</i>
                                <span>{partner ? <><span className="ws-sr-only">商单 </span>{partner}</> : '商单'}</span>
                                {limits ? <em>{limits}</em> : null}
                              </span>
                            ) : null}
                            <span className="ws-prep-bag-name">{bag.title}</span>
                            {isSponsored || bag.noteCount > 0 ? (
                              <span className={`ws-prep-bag-line${snippet.bad ? ' is-bad' : ''}`}>{snippet.text}</span>
                            ) : null}
                          </span>
                          <span className="ws-prep-bag-side">
                            {isDropTarget ? (
                              <span className="ws-prep-bag-drop">松手放进这袋</span>
                            ) : (
                              <>
                                {row.label ? <span className="ws-prep-bag-left">{row.label}</span> : null}
                                <span className={`ws-prep-bag-count${bag.noteCount ? '' : ' is-empty'}`}>
                                  {bag.noteCount ? `料 ${bag.noteCount}` : '空袋'}
                                </span>
                                <span
                                  role="button"
                                  tabIndex={0}
                                  className="ws-prep-bag-delete"
                                  aria-label={`删除选题袋「${bag.title}」`}
                                  onClick={event => {
                                    event.stopPropagation()
                                    void handleDeleteBag(bag)
                                  }}
                                  onKeyDown={event => {
                                    if (event.key !== 'Enter' && event.key !== ' ') return
                                    event.preventDefault()
                                    event.stopPropagation()
                                    void handleDeleteBag(bag)
                                  }}
                                >
                                  <PrepIcon name="trash" size={13} />
                                  <span>删除</span>
                                </span>
                              </>
                            )}
                          </span>
                        </button>
                      </li>
                    </React.Fragment>
                  )
                })}
              </ul>
            ) : (
              <p className="ws-prep-empty">
                {summary.hasQuery
                  ? '没有匹配的袋子。'
                  : '还没有选题袋。点「新选题袋」，或在右边选几张纸条合成一袋。'}
              </p>
            )}

            {historyCount > 0 ? (
              <button
                type="button"
                className="ws-prep-past-toggle ws-prep-archive-toggle"
                aria-expanded={showHistory}
                onClick={() => setHistoryOpen(v => !v)}
              >
                <span className="ws-prep-archive-label">存档</span>
                <span className="ws-prep-archive-text">{historyLabel}</span>
                <PrepIcon name="down" size={12} />
              </button>
            ) : null}

            {showHistory && historyCount > 0 ? (
              <div className="ws-prep-past ws-view-enter">
                {summary.promotedBags.length > 0 ? (
                  <div className="ws-prep-past-group">
                    <h3>已成稿</h3>
                    <ul className="ws-prep-past-list">
                      {summary.promotedBags.map(bag => (
                        <li key={bag.id} className="ws-prep-past-row">
                          <button type="button" className="ws-prep-past-open" onClick={() => setState({ activeBagId: bag.id })}>
                            <span className="ws-prep-past-when">{prepShortDate(bag.promotedAt || bag.updatedAt)}</span>
                            <b>{bag.title}</b>
                            {bag.linkedArticleStatus === 'archived' || bag.linkedArticleStatus === 'deleted' ? (
                              <small className={bag.linkedArticleStatus === 'deleted' ? 'is-bad' : ''}>
                                {bag.linkedArticleStatus === 'archived' ? '稿件已归档' : '原稿已删除'}
                              </small>
                            ) : null}
                            <small>{bag.noteCount} 条料</small>
                          </button>
                          {bag.linkedArticleStatus === 'active' ? (
                            <button
                              type="button"
                              className="ws-prep-past-act"
                              disabled={Boolean(pending)}
                              onClick={() => void openArticleInPaper(bag.articleId)}
                            >打开稿面</button>
                          ) : bag.linkedArticleStatus === 'archived' ? (
                            <button
                              type="button"
                              className="ws-prep-past-act"
                              disabled={Boolean(pending)}
                              onClick={() => void openArticleInPaper(bag.articleId, { restore: true })}
                            >恢复并打开</button>
                          ) : (
                            <button
                              type="button"
                              className="ws-prep-past-act"
                              onClick={() => setState({ activeBagId: bag.id })}
                            >查看处理</button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {summary.archivedBags.length > 0 ? (
                  <div className="ws-prep-past-group">
                    <h3>已归档</h3>
                    <ul className="ws-prep-past-list">
                      {summary.archivedBags.map(bag => (
                        <li key={bag.id} className="ws-prep-past-row">
                          <button type="button" className="ws-prep-past-open" onClick={() => setState({ activeBagId: bag.id })}>
                            <span className="ws-prep-past-when">{prepShortDate(bag.archivedAt || bag.updatedAt)}</span>
                            <b>{bag.title}</b>
                            <small>{bag.noteCount} 条料</small>
                          </button>
                          <button
                            type="button"
                            className="ws-prep-past-act"
                            disabled={Boolean(pending)}
                            onClick={async () => {
                              const res = await prepAct('prep/bags/update', { id: bag.id, archived: false })
                              if (res?.bag) toast('已恢复选题袋')
                            }}
                          >恢复</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <div className="ws-prep-notes-area">
            <NotesSection
              summary={summary}
              noteFilter={noteFilter}
              onFilterChange={setNoteFilter}
              selectedCount={selectedIds.size}
              onClearSelection={clearSelection}
              settledExpanded={settledExpanded}
              onToggleSettled={() => setSettledExpanded(v => !v)}
              hasModel={hasModel}
              onCluster={() => setClusterOpen(true)}
              renderNote={note => (
                <NoteRow
                  key={note.id}
                  note={note}
                  selected={selectedIds.has(note.id)}
                  located={locatedNoteId === note.id}
                  selectionMode={selectedIds.size > 0}
                  activeBags={unfilteredActiveBags}
                  onToggleSelect={toggleSelect}
                  onDragStartNote={setDraggingNoteId}
                  onDragEndNote={() => { setDraggingNoteId(null); setDropBagId(null) }}
                  onAssignToBag={assignNoteToBag}
                  onCreateBagFromNote={n => setCreateBagModal({ initialTitle: deriveNoteTitle([n]), noteIds: [n.id] })}
                  onPreviewImage={setLightbox}
                />
              )}
            />
          </div>
        </div>
        <EditorialColophon name={data?.colophonName} />
      </div>

      {batchBar.mounted ? (
        <BatchDock
          closing={batchBar.closing}
          selectedCount={selectedIds.size}
          bags={unfilteredActiveBags}
          assignOpen={batchAssignOpen}
          onToggleAssign={() => {
            setDirectPromote(null)
            setBatchAssignOpen(v => !v)
          }}
          onCloseAssign={() => setBatchAssignOpen(false)}
          onAssign={bag => void handleBatchAssign(bag)}
          promote={directPromote}
          onPromoteTitleChange={title => setDirectPromote(prev => (prev ? { ...prev, title } : prev))}
          onPromotePlaceholdersChange={draftPlaceholders => setDirectPromote(prev => (prev ? { ...prev, draftPlaceholders } : prev))}
          onPromoteScreenshotsChange={screenshotPlaceholders => setDirectPromote(prev => (prev ? { ...prev, screenshotPlaceholders } : prev))}
          onClosePromote={() => setDirectPromote(null)}
          onRunPromote={mode => void runDirectPromote(mode)}
          onTogglePromote={openDirectPromoteConfirm}
          hasModel={hasModel}
          deleteDisabled={Boolean(pending)}
          onCreateBag={() => {
            setDirectPromote(null)
            setBatchAssignOpen(false)
            setCreateBagModal({
              initialTitle: deriveNoteTitle(selectedNoteObjects),
              noteIds: [...selectedIds],
            })
          }}
          onDelete={() => void handleBatchDelete()}
          onClear={clearSelection}
        />
      ) : null}

      {/* 右侧滑出剪报袋抽屉 */}
      <BagDrawer
        bag={activeBag}
        hasModel={hasModel}
        onClose={() => setState({ activeBagId: null })}
        onPreviewImage={setLightbox}
      />

      {/* 热点选题抽屉：从各平台热榜挑题，存纸条或建选题袋 */}
      <HotTopicsDrawer open={hotOpen} onClose={closeHot} />

      {/* 新建选题袋弹窗 */}
      {createBagModal ? (
        <CreateBagDialog
          initialTitle={createBagModal.initialTitle}
          noteIds={createBagModal.noteIds}
          onCreated={bag => {
            if (createBagModal.noteIds) clearSelection()
            setState({ activeBagId: bag.id })
          }}
          onClose={() => setCreateBagModal(null)}
        />
      ) : null}

      {/* AI 聚拢选题建议弹窗 */}
      {clusterOpen ? (
        <ClusterNotesDialog
          notes={prep.notes}
          onCreated={bagId => {
            if (bagId) setState({ activeBagId: bagId })
          }}
          onClose={() => setClusterOpen(false)}
        />
      ) : null}

      {/* 截图放大灯箱 */}
      {lightbox ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </main>
  )
}

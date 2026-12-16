// 稿面原稿关联弹窗：校样目录式编排，支持智能推荐、实时检索、关键词高亮与完整键盘操作。
import React from 'react'
import { useDialogClose } from './motion.jsx'
import { formatChars, highlightParts, parseDraftTitle, rankDraftsForRow, rankTargetDrafts } from './draft-picker-model.js'

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')

function Highlight({ text, query }) {
  return highlightParts(text, query).map((part, i) =>
    part.hit ? <mark key={i} className="ws-dp-mark">{part.text}</mark> : <React.Fragment key={i}>{part.text}</React.Fragment>
  )
}

function DraftOption({ item, index, active, query, busy, purpose, onHover, onPick }) {
  const charsLabel = formatChars(item.chars)
  const meta = [charsLabel, item.dateLabel].filter(Boolean).join(' · ')
  const badge = item.isCurrent
    ? { text: purpose === 'target' ? '已带入本篇' : '当前关联', tone: 'accent' }
    : item.reason
      ? { text: item.reason, tone: 'rec' }
      : item.boundElsewhere
        ? { text: '已关联他篇', tone: 'muted' }
        : item.archived
          ? { text: '已归档', tone: 'muted' }
          : null

  return (
    <li role="presentation">
      <button
        type="button"
        role="option"
        id={`ws-dp-opt-${index}`}
        aria-selected={active}
        disabled={busy}
        className={`ws-dp-row${active ? ' is-active' : ''}${item.isCurrent ? ' is-current' : ''}${item.boundElsewhere || item.archived ? ' is-dim' : ''}`}
        onMouseEnter={() => onHover(index)}
        onClick={() => onPick(item.id)}
      >
        <div className="ws-dp-row-top">
          <span className="ws-dp-row-title">
            <Highlight text={item.display} query={query} />
            {item.copies > 0 ? <em className="ws-dp-copy-tag">{item.copies > 1 ? `副本 ×${item.copies}` : '副本'}</em> : null}
          </span>
          {badge ? <span className={`ws-dp-tag is-${badge.tone}`}>{badge.text}</span> : null}
        </div>
        <div className="ws-dp-row-sub">
          <span className="ws-dp-excerpt">
            {item.excerpt ? <Highlight text={item.excerpt} query={query} /> : (item.chars === 0 ? '暂无正文内容' : '—')}
          </span>
          {meta ? <span className="ws-dp-meta">{meta}</span> : null}
        </div>
      </button>
    </li>
  )
}

export function DraftPickerDialog({
  purpose = 'source',
  row = null,
  lesson = null,
  sourceId = null,
  pinnedDraftIds = null,
  drafts,
  busy = false,
  onSelect,
  onUnlink,
  onAutoMatch,
  onClose,
}) {
  const modal = React.useRef(null)
  const inputRef = React.useRef(null)
  const listRef = React.useRef(null)
  const returnFocusRef = React.useRef(typeof document !== 'undefined' ? document.activeElement : null)
  const headingId = React.useId()
  const [query, setQuery] = React.useState('')
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [saving, setSaving] = React.useState(false)
  const handleClose = React.useCallback(() => {
    onClose?.()
    const opener = returnFocusRef.current
    if (opener && typeof opener.focus === 'function') {
      requestAnimationFrame(() => opener.focus({ preventScroll: true }))
    }
  }, [onClose])
  const { closing, requestClose } = useDialogClose(handleClose)
  const locked = busy || saving
  const isTarget = purpose === 'target'

  const ranked = React.useMemo(
    () => (isTarget
      ? rankTargetDrafts(drafts, { sourceId: sourceId ?? row?.articleId ?? null, pinnedDraftIds, query })
      : rankDraftsForRow(drafts, row, query)),
    [isTarget, drafts, sourceId, row, pinnedDraftIds, query],
  )
  const { recommended, others, all } = ranked

  React.useEffect(() => {
    const dialog = modal.current
    if (!dialog) return undefined
    dialog.showModal()
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => {
      cancelAnimationFrame(frame)
      if (dialog.open) dialog.close()
    }
  }, [])

  React.useEffect(() => {
    setActiveIndex(0)
  }, [query, row?.key])

  React.useEffect(() => {
    if (!all.length) return
    const el = listRef.current?.querySelector(`#ws-dp-opt-${activeIndex}`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, all.length])

  const pick = async articleId => {
    if (locked) return
    if (!isTarget && articleId && articleId === row?.articleId) {
      requestClose()
      return
    }
    setSaving(true)
    try {
      await onSelect(articleId)
      requestClose()
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = event => {
    if (!all.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(i => (i + 1) % all.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(i => (i - 1 + all.length) % all.length)
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      const target = all[activeIndex]
      if (target) {
        event.preventDefault()
        void pick(target.id)
      }
    }
  }

  const targetTitle = isTarget
    ? (lesson?.text || '选择要带入参考的新稿')
    : parseDraftTitle(row?.title).display
  const targetMeta = isTarget
    ? [lesson?.part || null, lesson?.title ? `来自《${parseDraftTitle(lesson.title).display}》` : null].filter(Boolean).join(' · ')
    : [
      row?.publishedAt ? `发表于 ${row.publishedAt}` : null,
      typeof row?.reads === 'number' ? `统计期阅读 ${fmt(row.reads)}` : null,
    ].filter(Boolean).join(' · ')

  const indexOf = id => all.findIndex(item => item.id === id)

  return (
    <dialog
      ref={modal}
      className={`ws-dialog ws-dp-dialog${closing ? ' is-closing' : ''}`}
      aria-labelledby={headingId}
      onCancel={event => { event.preventDefault(); requestClose() }}
      onClick={event => { if (event.target === event.currentTarget) requestClose() }}
      onKeyDown={handleKeyDown}
    >
      <header className="ws-dp-head">
        <div className="ws-dp-target">
          <div className="ws-dp-eyebrow">
            <span>{isTarget ? '带到新稿 · 参考原句' : '关联稿面原稿'}</span>
            {!isTarget && row?.matched ? <span className="ws-dp-eyebrow-pill">已关联</span> : null}
          </div>
          <h2 id={headingId} className="ws-dp-title" title={targetTitle}>{targetTitle}</h2>
          {isTarget && lesson?.quote ? <blockquote className="ws-dp-lesson-quote">{lesson.quote}</blockquote> : null}
          {targetMeta ? <p className="ws-dp-target-meta">{targetMeta}</p> : null}
        </div>
        <button type="button" className="ws-icon-btn ws-dp-close" aria-label="关闭" onClick={requestClose}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </header>

      <div className="ws-dp-search">
        <svg className="ws-dp-search-ico" aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="7.2" cy="7.2" r="4.8" /><path d="m11 11 3 3" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          value={query}
          aria-label="搜索稿件标题或正文片段"
          aria-controls="ws-dp-listbox"
          aria-activedescendant={all.length ? `ws-dp-opt-${activeIndex}` : undefined}
          placeholder={isTarget ? '搜索未发表的新稿标题或正文片段…' : '搜索稿件标题、正文关键词或日期…'}
          onChange={e => setQuery(e.target.value)}
        />
        {query ? (
          <button type="button" className="ws-dp-clear" aria-label="清空搜索" onClick={() => { setQuery(''); inputRef.current?.focus() }}>
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
          </button>
        ) : null}
        <span className="ws-dp-count">{query.trim() ? `命中 ${all.length} 篇` : `共 ${all.length} 篇`}</span>
      </div>

      <div className="ws-dp-body" ref={listRef}>
        {all.length === 0 ? (
          <div className="ws-dp-empty">
            <p>{query.trim() ? `没有找到包含「${query.trim()}」的稿件` : (isTarget ? '还没有未发表的新稿可选，去稿面新建一篇再来带入' : '稿面里还没有可关联的稿件')}</p>
            {query.trim() ? <button type="button" className="ws-ed-ulink" onClick={() => { setQuery(''); inputRef.current?.focus() }}>清空搜索</button> : null}
          </div>
        ) : (
          <div id="ws-dp-listbox" role="listbox" aria-label="可选稿件列表">
            {recommended.length > 0 ? (
              <section className="ws-dp-group" aria-label="最像这篇">
                <div className="ws-dp-group-head">
                  <span>最像这篇</span>
                  <small>按标题与日期自动排序</small>
                </div>
                <ul className="ws-dp-list">
                  {recommended.map(item => {
                    const idx = indexOf(item.id)
                    return <DraftOption key={item.id} item={item} index={idx} active={idx === activeIndex} query={query} busy={locked} purpose={purpose} onHover={setActiveIndex} onPick={pick} />
                  })}
                </ul>
              </section>
            ) : null}
            {others.length > 0 ? (
              <section className="ws-dp-group" aria-label={recommended.length ? '全部稿件' : '稿件列表'}>
                {recommended.length > 0 ? (
                  <div className="ws-dp-group-head">
                    <span>其他稿件</span>
                    <small>{others.length} 篇 · 按最近编辑排序</small>
                  </div>
                ) : null}
                <ul className="ws-dp-list">
                  {others.map(item => {
                    const idx = indexOf(item.id)
                    return <DraftOption key={item.id} item={item} index={idx} active={idx === activeIndex} query={query} busy={locked} purpose={purpose} onHover={setActiveIndex} onPick={pick} />
                  })}
                </ul>
              </section>
            ) : null}
          </div>
        )}
      </div>

      <footer className="ws-dp-foot">
        <div className="ws-dp-foot-left">
          {!isTarget && row?.matched && onUnlink ? (
            <button type="button" className="ws-dp-foot-link is-danger" disabled={locked} onClick={async () => {
              setSaving(true)
              try { await onUnlink(); requestClose() } finally { setSaving(false) }
            }}>解除关联</button>
          ) : !isTarget && onAutoMatch ? (
            <button type="button" className="ws-dp-foot-link" disabled={locked} onClick={async () => {
              setSaving(true)
              try { await onAutoMatch(); requestClose() } finally { setSaving(false) }
            }}>重新自动匹配</button>
          ) : null}
          <span className="ws-dp-foot-note">{isTarget ? '仅作为新稿参考原句，不改动原稿关联' : '仅对照正文复盘，不改动原稿'}</span>
        </div>
        <div className="ws-dp-keys" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>⏎</kbd> {isTarget ? '带入' : '关联'}</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </footer>
    </dialog>
  )
}

export function DraftPickerTrigger({ matched, draftTitle, disabled, compact = false, onClick }) {
  const clean = draftTitle ? parseDraftTitle(draftTitle).display : ''
  return (
    <button
      type="button"
      className={`ws-dp-trigger${matched ? ' is-matched' : ''}${compact ? ' is-compact' : ''}`}
      disabled={disabled}
      onClick={onClick}
      title={matched ? `当前关联：《${clean}》，点击更换` : '从稿面选择对应原稿'}
    >
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6.5 9.5 9.5 6.5M5.3 11.7l-1 1a2.6 2.6 0 1 1-3.7-3.7l2.1-2.1a2.6 2.6 0 0 1 3.7 0M10.7 4.3l1-1a2.6 2.6 0 1 1 3.7 3.7l-2.1 2.1a2.6 2.6 0 0 1-3.7 0" />
      </svg>
      <span>{matched ? '更换原稿' : '关联已有稿件'}</span>
    </button>
  )
}

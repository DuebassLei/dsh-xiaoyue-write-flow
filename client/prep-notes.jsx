import React from 'react'
import { SlidingTabs, usePresence } from './motion.jsx'
import { prepAct, toast } from './state.js'
import { bagTimetable, noteDisplayText } from './prep-model.js'
import { PrepIcon, prepAssetUrl, formatRelativeTime, extractImageFromTransfer } from './prep-shared.jsx'

const NOTE_FILTER_TABS = [
  ['all', '全部'],
  ['link', '链接'],
  ['image', '截图'],
]

const bagLabel = bag => (bag.type === 'sponsored' ? `商单 · ${bag.title}` : bag.title)

// 投递单：代替原生 <select>，和交稿时刻表同一套语言（日期、商印、倒计时）。
// 宿主只提供 react，没有 react-dom，所以弹层不走 portal，就地绝对定位，空间不够时向上翻。
export function BagTargetPicker({ bags, targetBag, onChange, disabled, lead = '放进', onPicked }) {
  const [open, setOpen] = React.useState(false)
  const [activeKey, setActiveKey] = React.useState(null) // null = 纸条，其余为袋子 id
  const [openNow, setOpenNow] = React.useState(() => Date.now())
  const [pos, setPos] = React.useState(null)
  const presence = usePresence(open)
  const wrapRef = React.useRef(null)
  const btnRef = React.useRef(null)
  const popRef = React.useRef(null)
  const listId = React.useId()
  // 倒计时按打开那一刻的时间算；跨午夜后重开弹层会拿到新值
  const rows = React.useMemo(() => bagTimetable(bags, openNow).rows, [bags, openNow])
  const count = rows.length + 1
  const indexOf = id => (id === null ? 0 : Math.max(0, rows.findIndex(row => row.bag.id === id) + 1))
  const selectedIndex = indexOf(targetBag?.id ?? null)
  // 弹层开着时袋子可能被删掉或换序，活动项按 id 找，找不到就落回「纸条」
  const activeIndex = indexOf(activeKey)

  const place = React.useCallback(() => {
    const btn = btnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(360, vw - 24)
    const wanted = Math.min(372, 104 + rows.length * 42)
    const below = vh - rect.bottom - 16
    const above = rect.top - 16
    const up = below < wanted && above > below
    const shift = Math.min(0, vw - 12 - (rect.left - 10 + width))
    setPos({
      left: -10 + shift,
      width,
      maxHeight: Math.max(150, Math.min(372, up ? above : below)),
      up,
    })
  }, [rows.length])

  const close = React.useCallback(returnFocus => {
    setOpen(false)
    if (returnFocus) btnRef.current?.focus({ preventScroll: true })
  }, [])

  const show = () => {
    if (disabled) return
    setOpenNow(Date.now())
    place()
    setActiveKey(targetBag?.id ?? null)
    setOpen(true)
  }

  const pick = index => {
    const row = index > 0 ? rows[index - 1] : null
    if (index > 0 && !row) return
    onChange(row ? row.bag.id : null)
    setOpen(false)
    if (onPicked) onPicked()
    else btnRef.current?.focus({ preventScroll: true })
  }

  React.useEffect(() => {
    if (!open) return undefined
    const dismiss = event => {
      if (wrapRef.current?.contains(event.target)) return
      close(false)
    }
    const reflow = () => place()
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('resize', reflow)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('resize', reflow)
    }
  }, [open, close, place])

  // 弹层比 open 晚一拍挂载（usePresence），挂上之后再把焦点交给它
  const popMounted = open && presence.mounted && Boolean(pos)
  React.useEffect(() => {
    if (popMounted) popRef.current?.focus({ preventScroll: true })
  }, [popMounted])

  React.useEffect(() => {
    if (!popMounted) return
    popRef.current?.querySelector(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [popMounted, activeIndex])

  React.useEffect(() => {
    if (disabled && open) close(false)
  }, [disabled, open, close])

  const onListKeyDown = event => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    const keyAt = index => (index === 0 ? null : rows[index - 1]?.bag.id ?? null)
    const move = next => { event.preventDefault(); setActiveKey(keyAt((next + count) % count)) }
    switch (event.key) {
      case 'ArrowDown': move(activeIndex + 1); break
      case 'ArrowUp': move(activeIndex - 1); break
      case 'Home': move(0); break
      case 'End': move(count - 1); break
      case 'Enter':
      case ' ':
        event.preventDefault()
        pick(activeIndex)
        break
      case 'Escape':
      case 'Tab':
        event.preventDefault()
        close(true)
        break
      default:
    }
  }

  const optionId = index => `${listId}-o${index}`
  const isSponsoredTarget = targetBag?.type === 'sponsored'

  return (
    <span ref={wrapRef} className="ws-prep-target-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`ws-prep-cap-target ws-prep-target${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${lead}：${targetBag ? bagLabel(targetBag) : '纸条'}`}
        disabled={disabled}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={event => {
          if (open) {
            onListKeyDown(event)
            return
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            show()
          }
        }}
      >
        <span className="ws-prep-target-lead" aria-hidden="true">{lead}</span>
        <span className="ws-prep-target-value" aria-hidden="true">
          {isSponsoredTarget ? <i className="ws-prep-seal">商</i> : null}
          <b>{targetBag ? targetBag.title : '纸条'}</b>
        </span>
        <PrepIcon name="down" size={12} />
      </button>
      {presence.mounted && pos ? (
        <div
          ref={popRef}
          id={listId}
          className={`ws-prep-target-pop${pos.up ? ' is-up' : ''}${presence.closing ? ' is-closing' : ''}`}
          style={{ left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
          role="listbox"
          tabIndex={-1}
          aria-label={`${lead}哪里`}
          aria-activedescendant={optionId(activeIndex)}
          onKeyDown={onListKeyDown}
        >
          <div className="ws-prep-target-head" aria-hidden="true">
            <span>{lead}</span>
            <small>↑↓ 挑 · ⏎ 定</small>
          </div>
          <div
            id={optionId(0)}
            data-index={0}
            role="option"
            aria-selected={selectedIndex === 0}
            className={`ws-prep-target-opt is-loose${activeIndex === 0 ? ' is-active' : ''}${selectedIndex === 0 ? ' is-selected' : ''}`}
            onPointerMove={() => activeIndex !== 0 && setActiveKey(null)}
            onClick={() => pick(0)}
          >
            <span className="ws-prep-target-when" aria-hidden="true">—</span>
            <span className="ws-prep-target-name">
              <b>纸条</b>
              <small>先散放着，回头再归袋</small>
            </span>
          </div>
          {rows.length ? (
            <>
              <div className="ws-prep-target-sep" aria-hidden="true"><span>选题袋</span><i /></div>
              {rows.map((row, i) => {
                const index = i + 1
                const { bag, clock } = row
                return (
                  <div
                    key={bag.id}
                    id={optionId(index)}
                    data-index={index}
                    role="option"
                    aria-selected={selectedIndex === index}
                    className={`ws-prep-target-opt is-${row.tone}${activeIndex === index ? ' is-active' : ''}${selectedIndex === index ? ' is-selected' : ''}`}
                    onPointerMove={() => activeIndex !== index && setActiveKey(bag.id)}
                    onClick={() => pick(index)}
                  >
                    <span className="ws-prep-target-when" aria-hidden="true">{clock ? clock.day : '未定'}</span>
                    <span className="ws-prep-target-name">
                      {bag.type === 'sponsored' ? <><i className="ws-prep-seal" aria-hidden="true">商</i><span className="ws-sr-only">商单 </span></> : null}
                      <b>{bag.title}</b>
                    </span>
                    {row.label ? <span className="ws-prep-target-left">{row.label}</span> : null}
                  </div>
                )
              })}
            </>
          ) : (
            <p className="ws-prep-target-empty">还没有在攒料的选题袋。</p>
          )}
        </div>
      ) : null}
    </span>
  )
}

export function CaptureBox({
  inputRef,
  text,
  onTextChange,
  file,
  previewUrl,
  onPickImage,
  onClearImage,
  dragOver,
  onDragOverChange,
  bags,
  targetBag,
  onTargetChange,
  capturing,
  onSubmit,
}) {
  const fileRef = React.useRef(null)
  const empty = !text.trim() && !file
  return (
    <section
      className={`ws-prep-cap${dragOver ? ' is-drag-over' : ''}`}
      aria-label="随手速记"
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        onDragOverChange(true)
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) onDragOverChange(false)
      }}
      onDrop={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        onDragOverChange(false)
        const dropped = extractImageFromTransfer(e.dataTransfer)
        if (dropped) onPickImage(dropped)
      }}
    >
      <textarea
        ref={inputRef}
        className="ws-prep-cap-input"
        rows={2}
        value={text}
        maxLength={4000}
        disabled={capturing}
        aria-label="记一张纸条"
        placeholder={targetBag ? `记进「${targetBag.title}」` : '记一句灵感、贴个链接或截图'}
        onChange={e => onTextChange(e.target.value)}
        onPaste={e => {
          const pasted = extractImageFromTransfer(e.clipboardData)
          if (pasted) {
            e.preventDefault()
            onPickImage(pasted)
          }
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />

      {file && previewUrl ? (
        <div className="ws-prep-cap-img">
          <img src={previewUrl} alt="待上传截图预览" />
          <span>{file.name || '剪贴板截图'}</span>
          <button type="button" className="ws-prep-icon-btn" aria-label="移除截图" onClick={onClearImage}>
            <PrepIcon name="close" size={13} />
          </button>
        </div>
      ) : null}

      <div className="ws-prep-cap-foot">
        <button
          type="button"
          className="ws-prep-icon-btn is-lg"
          title="附一张截图（PNG / JPEG / GIF / WebP，10 MB 以内）"
          aria-label="添加截图"
          disabled={capturing}
          onClick={() => fileRef.current?.click()}
        >
          <PrepIcon name="image" size={16} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
          hidden
          onChange={e => {
            const picked = e.target.files?.[0]
            if (picked) onPickImage(picked)
            e.target.value = ''
          }}
        />
        <BagTargetPicker
          bags={bags}
          targetBag={targetBag}
          disabled={capturing}
          onChange={onTargetChange}
          onPicked={() => inputRef.current?.focus({ preventScroll: true })}
        />

        <span className="ws-prep-cap-hint" aria-hidden="true">⇧⏎ 换行</span>
        <button
          type="button"
          className="ws-prep-cap-submit"
          disabled={capturing || empty}
          onClick={onSubmit}
        >
          {capturing ? '记录中…' : targetBag ? '投递' : '记下'}
          {capturing ? null : <kbd aria-hidden="true">⏎</kbd>}
        </button>
      </div>
    </section>
  )
}

export function NotesSection({
  summary,
  noteFilter,
  onFilterChange,
  selectedCount,
  onClearSelection,
  settledExpanded,
  onToggleSettled,
  hasModel,
  onCluster,
  renderNote,
}) {
  const { freshFreeNotes: fresh, settledFreeNotes: settled } = summary
  const freeCount = summary.counts.freeNotes
  return (
    <section className="ws-prep-notes" aria-label="纸条">
      <div className="ws-prep-head ws-prep-list-head">
        <h2>纸条 <span>{freeCount}</span></h2>
        <div className="ws-prep-list-tools">
          {selectedCount > 0 ? (
            <button type="button" className="ws-prep-text-btn" onClick={onClearSelection}>取消已选（{selectedCount}）</button>
          ) : null}
          <SlidingTabs activeKey={noteFilter} className="ws-tabs ws-prep-seg" role="group" aria-label="纸条筛选">
            {NOTE_FILTER_TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={noteFilter === id ? 'is-on' : ''}
                aria-pressed={noteFilter === id}
                onClick={() => onFilterChange(id)}
              >{label}</button>
            ))}
          </SlidingTabs>
        </div>
      </div>

      {fresh.length === 0 && settled.length === 0 ? (
        <p className="ws-prep-empty">
          {summary.hasQuery || noteFilter !== 'all'
            ? '没有符合条件的纸条。'
            : '还没有纸条。想到什么，在上面记一句就行。'}
        </p>
      ) : (
        <>
          {fresh.length > 0 ? (
            <ul className="ws-prep-note-list">{fresh.map(renderNote)}</ul>
          ) : null}
          {settled.length > 0 ? (
            <>
              {summary.collapseSettled ? (
                <button
                  type="button"
                  className="ws-prep-past-toggle"
                  aria-expanded={settledExpanded}
                  onClick={onToggleSettled}
                >
                  更早的纸条（{settled.length}）
                  <PrepIcon name="down" size={12} />
                </button>
              ) : (
                <h3 className="ws-prep-note-group">更早的纸条（{settled.length}）</h3>
              )}
              {!summary.collapseSettled || settledExpanded ? (
                <ul className="ws-prep-note-list">{settled.map(renderNote)}</ul>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {freeCount >= 5 ? (
        <button
          type="button"
          className="ws-prep-cluster-btn"
          disabled={!hasModel}
          title={hasModel
            ? '从当前自由纸条中按需提炼 1～3 组可写选题角度'
            : '未配置可用模型，请先在 DeepSeek Harness 配置模型'}
          onClick={onCluster}
        >
          <PrepIcon name="spark" size={14} />从纸条里理出可写角度
        </button>
      ) : null}
    </section>
  )
}

export function NoteRow({
  note,
  selected,
  located = false,
  selectionMode,
  activeBags,
  onToggleSelect,
  onDragStartNote,
  onDragEndNote,
  onAssignToBag,
  onCreateBagFromNote,
  onPreviewImage,
}) {
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [editText, setEditText] = React.useState(note.text ?? '')
  const menuRef = React.useRef(null)

  React.useEffect(() => {
    if (!menuOpen) return undefined
    const dismiss = event => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [menuOpen])

  const saveEdit = async () => {
    const trimmed = editText.trim()
    if (!trimmed && !note.image) {
      toast('纸条内容不能为空', true)
      return
    }
    if (trimmed !== note.text) {
      await prepAct('prep/notes/update', { id: note.id, text: trimmed })
    }
    setEditing(false)
  }

  const time = formatRelativeTime(note.updatedAt || note.createdAt)
  const imageAlt = note.text || note.image?.name || '截图'

  return (
    <li
      id={`ws-prep-note-${note.id}`}
      tabIndex={-1}
      className={`ws-prep-note${selected ? ' is-selected' : ''}${located ? ' is-located' : ''}${selectionMode ? ' is-selecting' : ''}${menuOpen ? ' is-menu-open' : ''}`}
      draggable={!editing}
      onDragStart={e => {
        if (editing) { e.preventDefault(); return }
        e.dataTransfer.setData('application/x-ws-prep-note', note.id)
        e.dataTransfer.setData('text/plain', note.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragStartNote(note.id)
      }}
      onDragEnd={onDragEndNote}
      onClick={e => {
        if (editing || e.target.closest('button, a, input, textarea, label, .ws-prep-menu')) return
        if (selectionMode || e.metaKey || e.ctrlKey || e.shiftKey) {
          onToggleSelect(note.id)
        }
      }}
    >
      <label className="ws-prep-note-check">
        <input
          type="checkbox"
          aria-label="选择这条纸条"
          checked={selected}
          onChange={() => onToggleSelect(note.id)}
        />
      </label>

      <div className="ws-prep-note-main">
        {note.kind === 'image' && note.image ? (
          <button
            type="button"
            className="ws-prep-note-thumb"
            aria-label="放大截图"
            onClick={() => onPreviewImage?.({ src: prepAssetUrl(note.image), alt: imageAlt })}
          >
            <img src={prepAssetUrl(note.image)} alt={imageAlt} loading="lazy" />
          </button>
        ) : null}

        {editing ? (
          <div className="ws-prep-note-edit">
            <textarea
              rows={3}
              maxLength={4000}
              value={editText}
              autoFocus
              aria-label="编辑纸条"
              onChange={e => setEditText(e.target.value)}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) }
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void saveEdit()
                }
              }}
            />
            <div className="ws-prep-note-edit-foot">
              <button type="button" className="ws-prep-small-btn" onClick={() => setEditing(false)}>取消</button>
              <button type="button" className="ws-prep-small-btn is-primary" onClick={() => void saveEdit()}>保存</button>
            </div>
          </div>
        ) : note.text ? (
          <p className="ws-prep-note-text">{noteDisplayText(note)}</p>
        ) : note.image?.name ? (
          <p className="ws-prep-note-text is-muted">{note.image.name}</p>
        ) : null}

        <div className="ws-prep-note-bottom">
          {note.kind === 'link' && note.link ? (
            <span className="ws-prep-note-meta">
              <a href={note.link.url} target="_blank" rel="noopener noreferrer">
                <PrepIcon name="link" size={12} /><span>{note.link.host}</span>
              </a>
              <span> · {time}</span>
            </span>
          ) : (
            <span className="ws-prep-note-meta">{time}</span>
          )}
          {editing ? null : (
            <span className="ws-prep-note-acts">
              <span className="ws-prep-menu-wrap" ref={menuRef}>
                <button
                  type="button"
                  className="ws-prep-small-btn"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(v => !v)}
                >放进袋子</button>
                {menuOpen ? (
                  <div className="ws-prep-menu" role="menu">
                    {activeBags.length ? activeBags.map(bag => (
                      <button
                        key={bag.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          void onAssignToBag(note.id, bag)
                        }}
                      >{bagLabel(bag)}</button>
                    )) : <p className="ws-prep-menu-empty">还没有活跃选题袋</p>}
                    <button
                      type="button"
                      role="menuitem"
                      className="is-new"
                      onClick={() => {
                        setMenuOpen(false)
                        onCreateBagFromNote(note)
                      }}
                    >+ 新建选题袋并放入</button>
                  </div>
                ) : null}
              </span>
              <button
                type="button"
                className="ws-prep-icon-btn"
                title="编辑"
                aria-label="编辑纸条"
                onClick={() => {
                  setEditText(note.text ?? '')
                  setEditing(true)
                }}
              >
                <PrepIcon name="edit" size={14} />
              </button>
              <button
                type="button"
                className="ws-prep-icon-btn"
                title="删除"
                aria-label="删除纸条"
                onClick={() => void prepAct('prep/notes/delete', { ids: [note.id] })}
              >
                <PrepIcon name="trash" size={14} />
              </button>
            </span>
          )}
        </div>
      </div>
    </li>
  )
}

export function BatchDock({
  closing,
  selectedCount,
  bags,
  assignOpen,
  onToggleAssign,
  onCloseAssign,
  onAssign,
  promote,
  onPromoteTitleChange,
  onPromotePlaceholdersChange,
  onPromoteScreenshotsChange,
  onClosePromote,
  onRunPromote,
  onTogglePromote,
  hasModel,
  deleteDisabled,
  onCreateBag,
  onDelete,
  onClear,
}) {
  const busy = Boolean(promote?.busyMode)
  return (
    <div className={`ws-prep-dock${closing ? ' is-closing' : ''}`}>
      {promote ? (
        <div className="ws-prep-dock-pop" role="region" aria-label="直接放上稿面确认">
          <div className="ws-prep-dock-pop-head">
            <label className="ws-prep-dock-field">
              <span>选题方向</span>
              <input
                value={promote.title}
                maxLength={120}
                autoFocus
                disabled={busy}
                placeholder="填一句方向…"
                onChange={e => onPromoteTitleChange(e.target.value)}
              />
            </label>
            <button type="button" className="ws-prep-icon-btn" aria-label="收起确认条" disabled={busy} onClick={onClosePromote}>
              <PrepIcon name="close" size={14} />
            </button>
          </div>
          <p className="ws-prep-dock-note">将自动合袋收拢已选 {selectedCount} 条纸条并挂接至稿面</p>
          <label className="ws-prep-write-check">
            <input type="checkbox" disabled={busy || !hasModel} checked={Boolean(promote.draftPlaceholders)} onChange={e => onPromotePlaceholdersChange(e.target.checked)} />
            <span>事实缺失处标记待补内容（仅 AI 起草）</span>
          </label>
          <label className="ws-prep-write-check">
            <input type="checkbox" disabled={busy || !hasModel} checked={Boolean(promote.screenshotPlaceholders)} onChange={e => onPromoteScreenshotsChange(e.target.checked)} />
            <span>标记建议截图的位置（仅 AI 起草）</span>
          </label>
          <div className="ws-prep-dock-pop-actions">
            <button type="button" className="ws-prep-btn" disabled={busy} onClick={() => onRunPromote('blank')}>
              {promote.busyMode === 'blank' ? '正在创建…' : '空白稿面（挂原纸条）'}
            </button>
            <button
              type="button"
              className="ws-prep-btn is-primary"
              disabled={!hasModel || busy}
              title={hasModel ? '由 AI 带这几条纸条起草初稿' : '未配置可用模型，请改用「空白稿面」'}
              onClick={() => onRunPromote('ai')}
            >
              <PrepIcon name="spark" size={13} />
              {promote.busyMode === 'ai' ? '正在起草…' : 'AI 带料起草'}
            </button>
          </div>
        </div>
      ) : null}

      {assignOpen ? (
        <div className="ws-prep-dock-pop" role="menu" aria-label="选择目标袋子">
          <div className="ws-prep-dock-pop-head">
            <span>归入哪个选题袋？</span>
            <button type="button" className="ws-prep-icon-btn" aria-label="关闭" onClick={onCloseAssign}>
              <PrepIcon name="close" size={13} />
            </button>
          </div>
          {bags.length > 0 ? (
            <div className="ws-prep-dock-list">
              {bags.map(bag => (
                <button key={bag.id} type="button" role="menuitem" onClick={() => onAssign(bag)}>
                  <span>{bagLabel(bag)}</span>
                  <small>{bag.noteCount} 条</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="ws-prep-dock-note">还没有活跃选题袋，可以直接点「合成新选题袋」。</p>
          )}
        </div>
      ) : null}

      <div className="ws-prep-dock-bar" role="toolbar" aria-label="批量操作">
        <span className="ws-prep-dock-count">已选 <b>{selectedCount}</b> 条</span>
        <button type="button" className="ws-prep-dock-btn" onClick={onCreateBag}>合成新选题袋</button>
        <button type="button" className={`ws-prep-dock-btn${assignOpen ? ' is-on' : ''}`} aria-expanded={assignOpen} onClick={onToggleAssign}>归入已有袋子</button>
        <button type="button" className={`ws-prep-dock-btn${promote ? ' is-on' : ''}`} aria-expanded={Boolean(promote)} onClick={onTogglePromote}>直接放上稿面写</button>
        <button type="button" className="ws-prep-dock-btn is-bad" disabled={deleteDisabled} onClick={onDelete}>删除</button>
        <button type="button" className="ws-prep-dock-btn is-close" aria-label="取消选择" onClick={onClear}>
          <PrepIcon name="close" size={14} />
        </button>
      </div>
    </div>
  )
}

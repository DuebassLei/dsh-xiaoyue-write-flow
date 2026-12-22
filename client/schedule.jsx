// 排期页：左边周清单，右边待排坞，拖拽即排期。公众号发布是手动的，这里只管排哪天、够不够格发、发完标记。
import React from 'react'
import { act, fetchMonthStats, openColophonSlip, openPrepBag, prepAct, setState, toast, useAllTimeReads, useStudio, workScheduleAct } from './state.js'
import { isWorkEntry } from './schedule-entry.js'
import { primeCraftAudio } from './sound-craft.js'
import { addDays, atOn, dayKey, mondayOf, parseDay } from '../src/schedule-time.js'
import { cleanDisplayTitle } from '../src/article.js'
import { AnimatedNumber, scrollBehavior, useDialogClose, useDirection, usePresence } from './motion.jsx'
import { WeekList } from './schedule-week.jsx'
import { MonthGrid, MonthSummary } from './schedule-month.jsx'
import { buildWeek, firstOpenDay, overdueElsewhere, safeDayKey } from './schedule-week-model.js'
import { addMonths, buildMonth, monthKeyFromDate } from './schedule-month-model.js'
import { Dock } from './schedule-dock.jsx'
import { dateLabel, Icon, inputTime, openDraft, pad, pubSlot, timeLabel, weekdayName } from './schedule-shared.jsx'
import { EditorialColophon, EditorialMasthead, ProofBar } from './editorial-chrome.jsx'

const SLOTS = [
  { id: 'morning', label: '早 8 点', hour: 8 },
  { id: 'noon', label: '午 12 点', hour: 12 },
  { id: 'evening', label: '晚 8 点', hour: 20 },
  { id: 'custom', label: '自定义', hour: null },
]
const zoneLabel = date => {
  const offset = -date.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const minutes = Math.abs(offset)
  return `${Intl.DateTimeFormat().resolvedOptions().timeZone}（UTC${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}）`
}
const slotOf = iso => { const d = new Date(iso); return SLOTS.find(s => s.hour === d.getHours() && d.getMinutes() === 0) ?? SLOTS[3] }
function PlaceholderDateDialog({ placeholder, onClose, onSave }) {
  const [day, setDay] = React.useState(placeholder.targetDate || dayKey(new Date()))
  const pending = useStudio(s => s.pending)
  let preview = null
  try {
    const parsed = parseDay(day)
    preview = `${parsed.getMonth() + 1} 月 ${parsed.getDate()} 日 ${weekdayName(parsed)}`
  } catch {}
  const submit = async event => {
    event.preventDefault()
    if (!day || !preview) return toast('请选择有效的目标日期', true)
    if (await onSave(placeholder, day)) onClose()
  }
  return (
    <ScheduleModal label="修改占位日期" onClose={onClose} onSubmit={submit} returnFocusId={placeholder.id}>
      {requestClose => <>
        <div className="ws-sched-picker-head">
          <h2>占位改期</h2>
          <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}><Icon name="close" /></button>
        </div>
        <p className="ws-sched-picker-title">{placeholder.title}</p>
        <label className="ws-sched-field">目标日期
          <input type="date" value={day} min="2000-01-01" max="2100-12-31" required data-autofocus onChange={e => setDay(e.target.value)} />
        </label>
        {preview ? <p className="ws-sched-selection">新占位日期：{preview}（升格成稿后自动排到当日 20:00）</p> : null}
        <div className="ws-sched-picker-actions">
          <button type="button" className="ws-btn" onClick={requestClose}>取消</button>
          <button type="submit" className="ws-btn is-primary" disabled={!day || !preview || Boolean(pending)}>保存日期</button>
        </div>
      </>}
    </ScheduleModal>
  )
}

function ScheduleModal({ label, onClose, onSubmit, returnFocusId, children }) {
  const modal = React.useRef(null)
  const returnFocusRef = React.useRef(returnFocusId)
  returnFocusRef.current = returnFocusId
  const { closing, requestClose } = useDialogClose(onClose)
  React.useEffect(() => {
    const previous = document.activeElement
    const dialog = modal.current
    dialog.showModal()
    dialog.querySelector('[data-autofocus]')?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      else (document.getElementById(`ws-sched-entry-${returnFocusRef.current}`) ?? document.querySelector('.ws-sched-notice button'))?.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={modal} className={`ws-dialog ws-sched-picker${closing ? ' is-closing' : ''}`} aria-label={label}
    onCancel={event => { event.preventDefault(); requestClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
    }}>
    <form onSubmit={onSubmit}>{typeof children === 'function' ? children(requestClose) : children}</form>
  </dialog>
}

function DraftSelect({ dock, id, onChange }) {
  const listId = React.useId()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [active, setActive] = React.useState(0)
  const rootRef = React.useRef(null)
  const listRef = React.useRef(null)
  const chosen = dock.find(a => a.id === id)
  const normalized = query.trim().toLocaleLowerCase()
  const results = dock.filter(a => !normalized || a.title.toLocaleLowerCase().includes(normalized))
  const resultKey = results.map(a => a.id).join('\u0001')
  React.useEffect(() => { setActive(0) }, [query, resultKey])
  React.useEffect(() => {
    if (!open) return
    const onDown = event => { if (!rootRef.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
  React.useEffect(() => {
    if (open) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active, resultKey])
  const pick = draft => { onChange(draft.id); setQuery(''); setOpen(false) }
  const { mounted: listMounted, closing: listClosing } = usePresence(open)
  const onKeyDown = event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      if (!open) setOpen(true)
      if (event.key === 'Home') setActive(0)
      else if (event.key === 'End') setActive(Math.max(0, results.length - 1))
      else setActive(index => Math.min(Math.max(0, results.length - 1), Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1))))
    } else if (event.key === 'Enter') {
      if (open && results[active]) { event.preventDefault(); pick(results[active]) }
      else if (!open) { event.preventDefault(); setOpen(true) }
    } else if (event.key === 'Tab') setOpen(false)
  }
  return (
    <div className="ws-sched-choose" ref={rootRef}>
      <input className="ws-sched-choose-input" role="combobox" aria-label="搜索并选择待排稿件" aria-autocomplete="list"
        aria-expanded={open} aria-controls={listId} aria-activedescendant={open && results[active] ? `${listId}-${results[active].id}` : undefined}
        value={open ? query : chosen?.title ?? ''} placeholder={dock.length ? '输入标题搜索' : '没有待排稿件'} disabled={!dock.length} data-autofocus
        onFocus={() => { setQuery(''); setOpen(true) }} onClick={() => { if (!open) { setQuery(''); setOpen(true) } }}
        onChange={event => { onChange(''); setQuery(event.target.value); setOpen(true) }} onKeyDown={onKeyDown} />
      <Icon name="chevron" size={14} />
      {listMounted ? (
        <ul className={`ws-sched-choose-list${listClosing ? ' is-closing' : ''}`} id={listId} role="listbox" aria-label="稿件搜索结果" ref={listRef}>
          {results.map((draft, index) => (
            <li key={draft.id} id={`${listId}-${draft.id}`} role="option" aria-selected={draft.id === id} data-active={index === active}
              className={`ws-sched-choose-opt ${draft.id === id ? 'is-on' : ''}`} title={draft.title}
              onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => pick(draft)}>
              <span className="ws-sched-choose-mark">{draft.id === id ? <Icon name="check" size={13} /> : null}</span>
              <span className="ws-sched-choose-text">{draft.title}</span>
            </li>
          ))}
          {!results.length ? <li className="ws-sched-choose-empty">没有匹配的待排稿件</li> : null}
        </ul>
      ) : null}
    </div>
  )
}

function SchedulePicker({ data, picker, onClose, onSave, onSaved }) {
  const dock = data.articles.filter(a => !a.archivedAt && !a.publishedAt && !a.scheduledFor)
  const [id, setId] = React.useState(picker.id ?? dock[0]?.id ?? '')
  const [day, setDay] = React.useState(picker.day)
  const [selectionMessage, setSelectionMessage] = React.useState('')
  const chosen = data.articles.find(a => a.id === id) ?? (data.newspicSchedules ?? []).find(a => a.id === id)
  const dockKey = dock.map(a => a.id).join('\u0001')
  React.useEffect(() => {
    if (picker.id && (!chosen || chosen.archivedAt || chosen.publishedAt)) {
      setSelectionMessage('这篇稿件已归档或已发，不能继续改期。')
    } else if (!picker.id && id && !dock.some(a => a.id === id)) {
      setId('')
      setSelectionMessage('所选稿件已归档或已排期，请重新选择。')
    }
  }, [id, picker.id, chosen, dockKey, dock])
  const existing = chosen?.scheduledFor ? new Date(chosen.scheduledFor) : null
  const [slot, setSlot] = React.useState(existing ? slotOf(chosen.scheduledFor).id : 'evening')
  const [time, setTime] = React.useState(existing ? timeLabel(chosen.scheduledFor) : '20:00')
  const pending = useStudio(s => s.pending)
  let previewAt = null
  try {
    const hour = slot === 'custom' ? Number(time.split(':')[0]) : SLOTS.find(s => s.id === slot).hour
    const minute = slot === 'custom' ? Number(time.split(':')[1]) : 0
    previewAt = atOn(day, hour, minute)
  } catch {}
  const collision = previewAt && data.articles.some(a => a.id !== id && !a.archivedAt && !a.publishedAt && a.scheduledFor === previewAt)
  const submit = async event => {
    event.preventDefault()
    if (!id || !day || selectionMessage) return
    const hour = slot === 'custom' ? Number(time.split(':')[0]) : SLOTS.find(s => s.id === slot).hour
    const minute = slot === 'custom' ? Number(time.split(':')[1]) : 0
    let at
    try {
      at = atOn(day, hour, minute)
    } catch {
      return toast('请填写有效的本地时间，并避开夏令时切换时不存在的时刻', true)
    }
    if (await onSave(id, at)) {
      onSaved(id, at)
      onClose()
    }
  }
  return (
    <ScheduleModal label="安排发布时间" onClose={onClose} onSubmit={submit} returnFocusId={id}>
      {requestClose => <>
      <div className="ws-sched-picker-head">
        <h2>{chosen?.scheduledFor ? '改期' : '排一篇'}</h2>
        <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}><Icon name="close" /></button>
      </div>
      {picker.id ? <p className="ws-sched-picker-title">{chosen?.title}</p> : (
        <div className="ws-sched-field">选稿件
          <DraftSelect dock={dock} id={id} onChange={value => { setId(value); if (value) setSelectionMessage('') }} />
        </div>
      )}
      {selectionMessage ? <p className="ws-warn ws-small" role="alert">{selectionMessage}</p> : null}
      <label className="ws-sched-field">日期
        <input type="date" value={day} min="2000-01-01" max="2100-12-31" required data-autofocus={picker.id ? true : undefined} onChange={e => setDay(e.target.value)} />
      </label>
      <div className="ws-sched-slots" role="radiogroup" aria-label="时段">
        {SLOTS.map(s => <button key={s.id} type="button" role="radio" aria-checked={slot === s.id} className={slot === s.id ? 'is-on' : ''} onClick={() => setSlot(s.id)}>{s.label}</button>)}
      </div>
      {slot === 'custom' ? <label className="ws-sched-field">时间<input type="time" value={time} required onChange={e => setTime(e.target.value)} /></label> : null}
      {previewAt ? <p className="ws-sched-selection">已选时段：{dateLabel(previewAt)} {weekdayName(new Date(previewAt))} {timeLabel(previewAt)}</p> : null}
      {collision ? <p className="ws-warn ws-small">此时段已有安排，仍可继续排入。</p> : null}
      <div className="ws-sched-picker-actions">
        <button type="button" className="ws-btn" onClick={requestClose}>取消</button>
        <button type="submit" className="ws-btn is-primary" disabled={!id || !day || Boolean(pending) || Boolean(selectionMessage)}>排上日历</button>
      </div>
      </>}
    </ScheduleModal>
  )
}

function PublishDialog({ draft, now, onClose, onSave }) {
  const correcting = Boolean(draft.publishedAt)
  const legacy = correcting && !draft.publishMarkedAt
  const [value, setValue] = React.useState(() => inputTime(new Date(correcting ? draft.publishedAt : now)))
  const pending = useStudio(s => s.pending)
  const submit = async event => {
    event.preventDefault()
    primeCraftAudio()
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value)
    if (!match) return toast('请填写实际发表时间', true)
    let at
    try {
      at = atOn(match[1], Number(match[2]), Number(match[3]))
    } catch {
      return toast('请填写有效的本地发表时间', true)
    }
    if (new Date(at).getTime() > Date.now()) return toast('实际发表时间不能晚于现在', true)
    if (await onSave(draft, at)) onClose()
  }
  return (
    <ScheduleModal label={correcting ? '更正发表时间' : '标记已发'} onClose={onClose} onSubmit={submit} returnFocusId={draft.id}>
      {requestClose => <>
      <div className="ws-sched-picker-head">
        <h2>{correcting ? '更正发表时间' : '标记已发'}</h2>
        <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}><Icon name="close" /></button>
      </div>
      <p className="ws-sched-picker-title">{draft.title}</p>
      <label className="ws-sched-field">实际发表时间
        <input type="datetime-local" value={value} max={inputTime(new Date(now))} required data-autofocus onChange={e => setValue(e.target.value)} />
      </label>
      <p className="ws-muted ws-small">{legacy ? '旧记录只能确认标记时间，请填写这篇稿件的真实发表时间。' : '可补记过去的时间；这里记录的是实际发表时间，不是点击标记的时间。'}</p>
      <div className="ws-sched-picker-actions">
        <button type="button" className="ws-btn" onClick={requestClose}>取消</button>
        <button type="submit" className="ws-btn is-primary" disabled={Boolean(pending)}>{correcting ? '保存更正' : '记录已发'}</button>
      </div>
      </>}
    </ScheduleModal>
  )
}

export function ScheduleView({ data }) {
  const [now, setNow] = React.useState(() => Date.now())
  const [view, setView] = React.useState('week')
  const [weekKey, setWeekKey] = React.useState(() => dayKey(mondayOf(new Date())))
  const [monthKey, setMonthKey] = React.useState(() => monthKeyFromDate(new Date()))
  React.useEffect(() => {
    if (view === 'month') return
    setMonthKey(monthKeyFromDate(parseDay(weekKey)))
  }, [view, weekKey])
  const [picker, setPicker] = React.useState(null)
  const [placeholderPicker, setPlaceholderPicker] = React.useState(null)
  const [publishDraft, setPublishDraft] = React.useState(null)
  const [overDay, setOverDay] = React.useState(null)
  const [dockOver, setDockOver] = React.useState(false)
  const [draggingId, setDraggingId] = React.useState(null)
  const [dockExpanded, setDockExpanded] = React.useState(false)
  const [dockQuery, setDockQuery] = React.useState('')
  const [dockFilter, setDockFilter] = React.useState('all')
  const [touch] = React.useState(() => window.matchMedia('(pointer: coarse)').matches)
  const [scheduleNotice, setScheduleNotice] = React.useState(null)
  const [locateId, setLocateId] = React.useState(null)
  const [pulseId, setPulseId] = React.useState(null)
  const [flipDir, setFlipDir] = React.useState(0)
  const [monthStats, setMonthStats] = React.useState(null)
  const flipTimer = React.useRef(null)
  const periodKey = view === 'week' ? weekKey : monthKey
  const periodDir = useDirection(periodKey)
  const periodSlideClass = periodDir > 0 ? 'ws-slide-next' : periodDir < 0 ? 'ws-slide-prev' : ''
  const cardLocks = React.useRef(new Set())
  const pending = useStudio(s => s.pending)
  const scheduleLocateId = useStudio(s => s.scheduleLocateId)
  const reads = useAllTimeReads()
  React.useEffect(() => {
    const update = () => setNow(Date.now())
    const visible = () => { if (document.visibilityState === 'visible') update() }
    const timer = setInterval(update, 30000)
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [])
  React.useEffect(() => {
    if (view !== 'month') return
    let live = true
    fetchMonthStats(monthKey).then(next => { if (live) setMonthStats(next) }, () => { if (live) setMonthStats(null) })
    return () => { live = false }
  }, [view, monthKey, data.articles])
  React.useEffect(() => {
    if (!locateId) return
    const card = document.getElementById(`ws-sched-entry-${locateId}`)
    if (!card) return
    card.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
    card.focus({ preventScroll: true })
    setPulseId(locateId)
    setLocateId(null)
  }, [locateId, weekKey, data.articles])
  React.useEffect(() => {
    if (!pulseId) return undefined
    const timer = setTimeout(() => setPulseId(null), 950)
    return () => clearTimeout(timer)
  }, [pulseId])
  const today = new Date(now)
  const todayKey = dayKey(today)
  const currentWeekKey = dayKey(mondayOf(today))
  const monday = parseDay(weekKey)
  const sunday = addDays(monday, 6)
  const active = data.articles.filter(a => !a.archivedAt)
  const dock = active.filter(a => !a.scheduledFor && !a.publishedAt)
  const scheduled = active.filter(a => a.scheduledFor && !a.publishedAt)
  const placeholders = Array.isArray(data.prepPlaceholders) ? data.prepPlaceholders : []
  const newspicSchedules = Array.isArray(data.newspicSchedules) ? data.newspicSchedules : []
  const calendarItems = [...data.articles, ...newspicSchedules]
  const workEntries = newspicSchedules.filter(s => !s.archivedAt)
  const findEntry = id => active.find(a => a.id === id) ?? workEntries.find(s => s.id === id)
  const week = buildWeek({ articles: calendarItems, placeholders, weekKey, now })
  const month = buildMonth({ articles: calendarItems, placeholders, monthKey, now })
  // 提示文案说的是「之前的周」：看过去的周时别处的过点稿可能在之后，就不提示。
  const elsewhere = week.isPast ? null : overdueElsewhere({ articles: calendarItems, placeholders, weekKey, now })
  const relation = week.isCurrent ? '本周' : weekKey === dayKey(addDays(parseDay(currentWeekKey), 7)) ? '下周' : weekKey === dayKey(addDays(parseDay(currentWeekKey), -7)) ? '上周' : null
  const weekWord = week.isCurrent ? '这周' : relation === '下周' ? '下周' : '那周'
  const { counts } = week
  const withCardLock = async (id, action) => {
    if (cardLocks.current.has(id)) return false
    cardLocks.current.add(id)
    try { return await action() } finally { cardLocks.current.delete(id) }
  }
  const saveSchedule = (id, at) => withCardLock(id, () => {
    const work = workEntries.find(s => s.id === id)
    return work ? workScheduleAct('reschedule', work, { at }) : act('schedule/set', { id, at })
  })
  const savePlaceholderDate = (placeholder, newDay) => withCardLock(placeholder.id, async () => {
    const res = await prepAct('prep/bags/update', { id: placeholder.id, targetDate: newDay })
    if (!res?.bag) return false
    const parsed = parseDay(newDay)
    const targetWeek = dayKey(mondayOf(parsed))
    const text = `占位已改期到 ${parsed.getMonth() + 1} 月 ${parsed.getDate()} 日 ${weekdayName(parsed)}`
    if (targetWeek === weekKey) { setScheduleNotice(null); toast(text) }
    else setScheduleNotice({ text, targetWeek })
    return true
  })
  const clearPlaceholderDate = placeholder => withCardLock(placeholder.id, async () => {
    const res = await prepAct('prep/bags/update', { id: placeholder.id, targetDate: null })
    if (res?.bag) toast('已取消排期占位')
    return Boolean(res?.bag)
  })
  const notifySchedule = (id, at) => {
    const collision = scheduled.some(a => a.id !== id && a.scheduledFor === at)
    const text = `已排到 ${dateLabel(at)} ${weekdayName(new Date(at))} ${timeLabel(at)}${collision ? '；此时段已有安排，仍已保留' : ''}`
    const targetWeek = dayKey(mondayOf(new Date(at)))
    if (targetWeek === weekKey) { setScheduleNotice(null); toast(text) }
    else setScheduleNotice({ text, targetWeek })
  }
  const locate = draft => {
    setScheduleNotice(null)
    setWeekKey(dayKey(mondayOf(new Date(pubSlot(draft)))))
    setLocateId(draft.id)
  }
  // 今日台等外部入口留下的一次性信标：切到那一周并定位卡片，随后清空。
  React.useEffect(() => {
    if (!scheduleLocateId) return
    const draft = data.articles.find(a => a.id === scheduleLocateId && !a.archivedAt)
    if (draft) {
      if (Number.isFinite(Date.parse(pubSlot(draft)))) locate(draft)
      else setPicker({ id: draft.id, day: firstOpenDay(week, todayKey) })
    }
    setState({ scheduleLocateId: null })
  }, [scheduleLocateId])
  const savePublication = (draft, at) => withCardLock(draft.id, async () => {
    if (isWorkEntry(draft)) {
      if (!await workScheduleAct('publish', draft, { at })) return false
      toast('已记录发表时间')
      return true
    }
    const isFirstPublish = !draft.publishedAt
    const path = isFirstPublish ? 'articles/publish' : 'articles/correct-publish'
    if (!await act(path, { id: draft.id, at })) return false
    toast('已记录发表时间')
    if (isFirstPublish) openColophonSlip({ articleId: draft.id, mode: 'published', stampedAt: at })
    return true
  })
  const dragStart = (e, draft) => {
    e.dataTransfer.setData('text/plain', draft.id)
    e.dataTransfer.effectAllowed = 'move'
    setDraggingId(draft.id)
  }
  const stopFlip = () => { clearTimeout(flipTimer.current); flipTimer.current = null; setFlipDir(0) }
  const dragEnd = () => { stopFlip(); setOverDay(null); setDockOver(false); setDraggingId(null) }
  // 拖到箭头上停 500ms 翻一周，继续停每 700ms 再翻一周；离开箭头、松手或拖拽结束就停。
  const startFlip = dir => {
    if (flipDir === dir) return
    clearTimeout(flipTimer.current)
    setFlipDir(dir)
    const tick = delay => {
      flipTimer.current = setTimeout(() => { setWeekKey(key => dayKey(addDays(parseDay(key), 7 * dir))); tick(700) }, delay)
    }
    tick(500)
  }
  const flipZone = dir => draggingId ? {
    onDragEnter: () => startFlip(dir),
    onDragOver: event => { event.preventDefault(); startFlip(dir) },
    onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) stopFlip() },
    onDrop: event => { event.preventDefault(); dragEnd() },
  } : {}
  React.useEffect(() => () => clearTimeout(flipTimer.current), [])
  // 翻周后被拖的那行可能已卸载，它的 dragend 不一定还会触发，所以在 document 上兜底清理。
  React.useEffect(() => {
    if (draggingId == null) return undefined
    document.addEventListener('dragend', dragEnd)
    document.addEventListener('drop', dragEnd)
    // 被拖的行卸载后，Esc 或在非落点松手时 dragend 到不了 document。原生拖拽进行中浏览器不发指针事件，
    // 所以见过 dragover（拖拽已在进行）之后的第一次 pointermove / pointerdown，就说明拖拽已经结束。
    let live = false
    const seen = () => { live = true }
    const ended = () => { if (live) dragEnd() }
    const escape = event => { if (event.key === 'Escape') dragEnd() }
    document.addEventListener('dragover', seen, true)
    document.addEventListener('pointermove', ended)
    document.addEventListener('pointerdown', ended)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('dragend', dragEnd)
      document.removeEventListener('drop', dragEnd)
      document.removeEventListener('dragover', seen, true)
      document.removeEventListener('pointermove', ended)
      document.removeEventListener('pointerdown', ended)
      document.removeEventListener('keydown', escape)
    }
  }, [draggingId])
  const draggingDraft = draggingId ? findEntry(draggingId) : null
  const dropTime = draggingDraft?.scheduledFor ? timeLabel(draggingDraft.scheduledFor) : '20:00'
  const dragOrigin = draggingDraft?.scheduledFor ? safeDayKey(draggingDraft.scheduledFor) : null
  const dropOnDay = async (id, key) => {
    dragEnd()
    const draft = findEntry(id)
    if (!draft || draft.publishedAt || pending) return
    if (draft.scheduledFor && dayKey(new Date(draft.scheduledFor)) === key) return
    const old = draft.scheduledFor ? new Date(draft.scheduledFor) : null
    let at
    try {
      at = atOn(key, old ? old.getHours() : 20, old ? old.getMinutes() : 0)
    } catch {
      return toast('这个本地时刻不存在，请通过「改期」另选时间', true)
    }
    if (await saveSchedule(id, at)) notifySchedule(id, at)
  }
  const dropOnDock = async id => {
    dragEnd()
    const draft = findEntry(id)
    if (!draft?.scheduledFor || pending) return
    const cleared = await withCardLock(id, () => isWorkEntry(draft) ? workScheduleAct('unschedule', draft) : act('schedule/clear', { id }))
    if (cleared) toast(isWorkEntry(draft) ? '已取消排期' : '已移回待排')
  }
  const [overExpanded, setOverExpanded] = React.useState(false)
  const unschedule = draft => withCardLock(draft.id, async () => {
    if (isWorkEntry(draft)) { if (await workScheduleAct('unschedule', draft)) toast('已取消排期'); return }
    if (await act('schedule/clear', { id: draft.id })) toast('已取消排期，回到待排')
  })
  const unpublishDraft = draft => withCardLock(draft.id, async () => { if (await act('articles/unpublish', { id: draft.id })) toast('已撤销发布标记') })
  const pickFor = draft => setPicker({ id: draft.id, day: draft.scheduledFor ? dayKey(new Date(draft.scheduledFor)) : todayKey })
  const publish = draft => setPublishDraft(draft)
  const upcoming = scheduled
    .filter(a => Number.isFinite(Date.parse(a.scheduledFor)) && Date.parse(a.scheduledFor) >= now)
    .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))
  const nextDraft = upcoming[0] ?? null
  const nextDiffMin = nextDraft ? Math.max(1, Math.round((Date.parse(nextDraft.scheduledFor) - now) / 60000)) : 0
  const nextClock = nextDraft
    ? (nextDiffMin < 1440
      ? { a: pad(Math.floor(nextDiffMin / 60)), aUnit: '时', b: pad(nextDiffMin % 60), bUnit: '分' }
      : { a: String(Math.floor(nextDiffMin / 1440)), aUnit: '天', b: pad(Math.floor((nextDiffMin % 1440) / 60)), bUnit: '时' })
    : null
  const todayUpcomingCount = upcoming.filter(a => safeDayKey(a.scheduledFor) === todayKey).length
  const weekOverdue = week.days.flatMap(d => d.entries).filter(e => e.overdue).map(e => e.draft)
  const shownOverdue = overExpanded ? weekOverdue : weekOverdue.slice(0, 3)
  const hasProof = view === 'week' && (counts.overdue > 0 || todayUpcomingCount > 0 || counts.emptyAhead > 0)
  const monthDate = parseDay(monthKey)
  const rangeMeta = view === 'week'
    ? `${monday.getMonth() + 1} 月 ${monday.getDate()} 日 – ${sunday.getMonth() + 1} 月 ${sunday.getDate()} 日${relation ? ` · ${relation}` : ''} · ${zoneLabel(today)}`
    : `${monthDate.getFullYear()} 年 ${monthDate.getMonth() + 1} 月 · ${zoneLabel(today)}`
  return (
    <main className="ws-sched">
      <div className="ws-sched-shell">
        <EditorialMasthead
          title="排期"
          meta={rangeMeta}
          drag
          actions={(
            <>
            <span className="ws-sched-view-switch" role="group" aria-label="排期视图"><button type="button" className={view === 'week' ? 'is-active' : ''} onClick={() => setView('week')}>周</button><button type="button" className={view === 'month' ? 'is-active' : ''} onClick={() => setView('month')}>月</button></span>
            <nav className="ws-sched-weeknav" aria-label={view === 'week' ? '切换周' : '切换月'}>
              <button type="button" className={`ws-sched-navbtn${flipDir < 0 ? ' is-drag-hover' : ''}`} aria-label={view === 'week' ? '上一周' : '上个月'} onClick={() => view === 'week' ? setWeekKey(dayKey(addDays(monday, -7))) : setMonthKey(addMonths(monthKey, -1))} {...flipZone(-1)}><Icon name="chevronLeft" /></button>
              <button type="button" className="ws-sched-navbtn is-label" onClick={() => view === 'week' ? setWeekKey(currentWeekKey) : setMonthKey(monthKeyFromDate(new Date()))}>{view === 'week' ? (week.isCurrent ? '本周' : '回到本周') : (monthKey === monthKeyFromDate(new Date()) ? '本月' : '回到本月')}</button>
              <button type="button" className={`ws-sched-navbtn${flipDir > 0 ? ' is-drag-hover' : ''}`} aria-label={view === 'week' ? '下一周' : '下个月'} onClick={() => view === 'week' ? setWeekKey(dayKey(addDays(monday, 7))) : setMonthKey(addMonths(monthKey, 1))} {...flipZone(1)}><Icon name="chevronRight" /></button>
              {flipDir ? <span className={`ws-sched-flip-hint${flipDir > 0 ? ' is-next' : ''}`} role="status">{flipDir > 0 ? `停一下翻到下${view === 'week' ? '周' : '个月'}` : `停一下翻到上${view === 'week' ? '周' : '个月'}`}</span> : null}
            </nav>
            </>
          )}
        />
        {hasProof ? (
          <ProofBar
            label="发版提醒"
            items={(
              <>
                {counts.overdue > 0 ? <span className="ws-ed-proof-item is-warn"><b>{counts.overdue}</b> 篇过了发出时间，等你确认</span> : null}
                {todayUpcomingCount > 0 ? <span className="ws-ed-proof-item"><b>{todayUpcomingCount}</b> 篇今日发</span> : null}
                {counts.emptyAhead > 0 ? <span className="ws-ed-proof-item"><b>{counts.emptyAhead}</b> 天空版</span> : null}
              </>
            )}
            action={weekOverdue.length > 0 ? (
              <button type="button" className="ws-ed-ulink" onClick={() => document.getElementById('ws-sched-overdue-sec')?.scrollIntoView({ behavior: scrollBehavior() })}>逐条确认</button>
            ) : null}
          />
        ) : null}
        {nextDraft && nextClock ? (
          <section className="ws-sched-next" aria-label="下一篇待发">
            <div className="ws-sched-next-copy">
              <div className="ws-sched-next-kicker">
                <span className="ws-sched-seal">下一篇</span>
                <span>{safeDayKey(nextDraft.scheduledFor) === todayKey ? '今天' : dateLabel(nextDraft.scheduledFor)} {timeLabel(nextDraft.scheduledFor)} · {weekdayName(new Date(nextDraft.scheduledFor))}</span>
              </div>
              <h2><button type="button" className="ws-sched-next-title" onClick={() => openDraft(nextDraft)}>{cleanDisplayTitle(nextDraft.title)}</button></h2>
              <div className="ws-sched-next-meta">
                <span>{nextDraft.readiness.done >= nextDraft.readiness.total ? '成稿已就绪' : `还差 ${nextDraft.readiness.total - nextDraft.readiness.done} 道工序`}</span>
                <span>{(nextDraft.chars ?? 0).toLocaleString('zh-CN')} 字</span>
                <span>{nextDraft.coverId ? '封面已定' : '封面待定'}</span>
              </div>
            </div>
            <div className="ws-sched-clock" aria-label={`距离推送 ${nextClock.a}${nextClock.aUnit}${nextClock.b}${nextClock.bUnit}`}>
              <div className="ws-sched-clock-num">{nextClock.a}<small>{nextClock.aUnit}</small>{nextClock.b}<small>{nextClock.bUnit}</small></div>
              <div className="ws-sched-clock-cap">距离推送</div>
            </div>
          </section>
        ) : (
          <section className="ws-sched-summary" aria-label={view === 'week' ? '周概况' : '月概况'}>
            <h1 className="ws-sched-headline">{view === 'month'
              ? <>{monthDate.getMonth() + 1} 月排了 <AnimatedNumber value={month.counts.scheduled} /> 篇，已发 <AnimatedNumber value={month.counts.published} /> 篇{month.counts.overdue ? <>，还有 <AnimatedNumber value={month.counts.overdue} /> 篇没确认。</> : '。'}</>
              : week.isPast
                ? <>{weekWord}发了 <AnimatedNumber value={counts.published} /> 篇{counts.overdue ? <>，还有 <AnimatedNumber value={counts.overdue} /> 篇没确认。</> : '。'}</>
                : <>{weekWord}排了 <AnimatedNumber value={counts.scheduled} /> 篇，已发 <AnimatedNumber value={counts.published} /> 篇，<br />
                  <span>{counts.emptyAhead ? <>还有 <AnimatedNumber value={counts.emptyAhead} /> 天空着。</> : '每天都排上了。'}</span></>}
            </h1>
            {elsewhere ? <p className="ws-sched-elsewhere">另有 {elsewhere.count} 篇过点稿在之前的周 · <button type="button" onClick={() => { setScheduleNotice(null); setWeekKey(elsewhere.targetWeekKey); setLocateId(elsewhere.firstId) }}>去看看</button></p> : null}
          </section>
        )}
        <div className="ws-sched-body">
          <section className="ws-sched-main" aria-label="周日程">
            {scheduleNotice ? <div className="ws-sched-notice" role="status">{scheduleNotice.text}<button type="button" className="ws-link" onClick={() => { setWeekKey(scheduleNotice.targetWeek); setScheduleNotice(null) }}>查看当周</button></div> : null}
            <div key={periodKey} className={periodSlideClass}>
              {view === 'week' ? <WeekList week={week} now={now} reads={reads} draggingId={draggingId} overDay={overDay} dropTime={dropTime}
                onDayDragOver={key => setOverDay(key === dragOrigin ? null : key)} onDayDragLeave={key => setOverDay(current => current === key ? null : current)}
                onDayDrop={(key, id) => dropOnDay(id, key)} onPickDay={key => setPicker({ id: null, day: key })}
                onPublish={publish} onCorrect={publish} onUnpublish={unpublishDraft} onPick={pickFor} onUnschedule={unschedule}
                onOpenPlaceholder={openPrepBag} onReschedulePlaceholder={setPlaceholderPicker} onClearPlaceholder={clearPlaceholderDate}
                onDragStart={dragStart} onDragEnd={dragEnd} locateId={locateId} pulseId={pulseId} pending={pending} touch={touch} /> : <MonthGrid month={month} now={now} draggingId={draggingId} overDay={overDay} dropTime={dropTime}
                onDayDragOver={key => setOverDay(key === dragOrigin ? null : key)} onDayDragLeave={key => setOverDay(current => current === key ? null : key)}
                onDayDrop={(key, id) => dropOnDay(id, key)} onPickDay={key => setPicker({ id: null, day: key })}
                onPublish={publish} onCorrect={publish} onUnpublish={unpublishDraft} onPick={pickFor} onUnschedule={unschedule}
                onOpenPlaceholder={openPrepBag} onReschedulePlaceholder={setPlaceholderPicker} onClearPlaceholder={clearPlaceholderDate}
                onDragStart={dragStart} onDragEnd={dragEnd} locateId={locateId} pulseId={pulseId} pending={pending} touch={touch} />}
            </div>
            {view === 'month' ? <MonthSummary stats={monthStats} monthLabel={`${monthDate.getFullYear()} 年 ${monthDate.getMonth() + 1} 月`} /> : null}
            {weekOverdue.length > 0 || elsewhere ? (
              <section id="ws-sched-overdue-sec" className="ws-sched-over-sec" aria-label="过点待确认">
                <div className="ws-sched-over-head">
                  <h3>过点待确认 <em>{weekOverdue.length}</em></h3>
                  <span>发了就标记，没发就改期</span>
                  {elsewhere ? (
                    <button type="button" className="ws-ed-ulink ws-sched-over-else" onClick={() => { setScheduleNotice(null); setWeekKey(elsewhere.targetWeekKey); setLocateId(elsewhere.firstId) }}>
                      上周还有 {elsewhere.count} 篇 →
                    </button>
                  ) : null}
                </div>
                {shownOverdue.length > 0 ? (
                  <ul className="ws-sched-over-list">
                    {shownOverdue.map(draft => (
                      <li key={draft.id} className="ws-sched-over-row">
                        <span className="ws-sched-over-when">{dateLabel(draft.scheduledFor)} {timeLabel(draft.scheduledFor)}</span>
                        <button type="button" className="ws-sched-over-title" onClick={() => openDraft(draft)}>{cleanDisplayTitle(draft.title)}</button>
                        <span className="ws-sched-over-acts">
                          <button type="button" className="ws-sched-act is-primary" onClick={() => publish(draft)}>标记已发</button>
                          <button type="button" className="ws-sched-act" onClick={() => pickFor(draft)}>改期</button>
                          <button type="button" className="ws-sched-act is-quiet" onClick={() => unschedule(draft)}>取消</button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {weekOverdue.length > 3 ? (
                  <button type="button" className="ws-sched-over-fold" onClick={() => setOverExpanded(v => !v)}>
                    {overExpanded ? '收起过点条目 ↑' : `其余 ${weekOverdue.length - 3} 篇 · 展开 ↓`}
                  </button>
                ) : null}
              </section>
            ) : null}
          </section>
          <Dock dock={dock} readyCount={dock.filter(a => a.readiness.done === a.readiness.total).length}
            query={dockQuery} setQuery={setDockQuery} filter={dockFilter} setFilter={setDockFilter}
            expanded={dockExpanded} setExpanded={setDockExpanded} draggingId={draggingId} over={dockOver}
            onDragOver={() => setDockOver(true)} onDragLeave={() => setDockOver(false)} onDrop={dropOnDock}
            onPick={draft => setPicker({ id: draft.id, day: firstOpenDay(week, todayKey) })}
            onDragStart={dragStart} onDragEnd={dragEnd} touch={touch} hasDrafts={active.length > 0} hasScheduled={scheduled.length > 0} />
        </div>
        <EditorialColophon name={data?.colophonName} />
      </div>
      {picker ? <SchedulePicker data={data} picker={picker} onClose={() => setPicker(null)} onSave={saveSchedule} onSaved={notifySchedule} /> : null}
      {placeholderPicker ? <PlaceholderDateDialog placeholder={placeholderPicker} onClose={() => setPlaceholderPicker(null)} onSave={savePlaceholderDate} /> : null}
      {publishDraft ? <PublishDialog draft={publishDraft} now={now} onClose={() => setPublishDraft(null)} onSave={savePublication} /> : null}
    </main>
  )
}

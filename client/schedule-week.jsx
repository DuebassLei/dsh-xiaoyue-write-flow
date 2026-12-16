// 排期页的周清单：一周七行，每行一天，条目是行式列表（与稿面首页同一套安静的行样式）。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { countdown, pubSlot, safeDayKey } from './schedule-week-model.js'
import { coverUrl, dateLabel, Icon, openDraft, ReadinessRing, timeLabel, weekdayName } from './schedule-shared.jsx'

// 点了菜单里的任一项、点菜单外、按 Esc、Tab 移出菜单，都收起菜单。窄屏时整行操作都收进一个常显的「更多」（ws-sched-row-narrow），宽屏时它隐藏。
function CardMenu({ className = '', label = '更多', children }) {
  const ref = React.useRef(null)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!open) return
    const dismiss = event => { if (ref.current && !ref.current.contains(event.target)) ref.current.open = false }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  return (
    <details ref={ref} className={`ws-sched-card-menu ${className}`}
      onToggle={event => setOpen(event.currentTarget.open)}
      onClick={event => { if (event.target.closest('button, a')) event.currentTarget.open = false }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return
        event.stopPropagation()
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary')?.focus()
      }}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}>
      <summary aria-label="更多操作">{label}</summary>
      <div>{children}</div>
    </details>
  )
}

function Row({ id, className = '', pulseId, draggable, onDragStart, onDragEnd, time, title, muted, onOpen, status, actions, more }) {
  const displayTitle = cleanDisplayTitle(title)
  return (
    <li id={`ws-sched-entry-${id}`} tabIndex={-1}
      className={`ws-sched-row ws-calm-row ${className}${pulseId === id ? ' is-locate-pulse' : ''}`}
      draggable={draggable || undefined} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <span className="ws-sched-row-time">{time}</span>
      <button type="button" className={`ws-sched-row-title${muted ? ' is-muted' : ''}`} title={displayTitle} onClick={onOpen}>{displayTitle}</button>
      <span className="ws-sched-row-status">{status}</span>
      <span className="ws-sched-row-actions">{actions}<CardMenu>{more}</CardMenu></span>
      <CardMenu className="ws-sched-row-narrow" label="···">{actions}{more}</CardMenu>
    </li>
  )
}

function EntryRow({ entry, day, now, reads, draggingId, pulseId, onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onDragStart, onDragEnd }) {
  const { draft, kind, overdue } = entry
  if (kind === 'published') {
    const planned = draft.scheduledFor
    const actual = draft.publishedAt
    const crossDay = safeDayKey(planned) && safeDayKey(actual) && safeDayKey(planned) !== safeDayKey(actual)
    const count = reads?.get(draft.id)
    return (
      <Row id={draft.id} className="is-published" pulseId={pulseId} time={timeLabel(pubSlot(draft))}
        title={draft.title} muted onOpen={() => openDraft(draft)}
        status={<>
          <Icon name="check" size={14} />
          已发{Number.isFinite(count) ? ` · ${count.toLocaleString('zh-CN')} 阅读` : ''}{crossDay ? ` · 实际 ${dateLabel(actual)} ${timeLabel(actual)}` : ''}
        </>}
        actions={<>
          <button type="button" className="ws-sched-act" onClick={() => onCorrect(draft)}>改发表时间</button>
        </>}
        more={<button type="button" className="ws-sched-act" onClick={() => onUnpublish(draft)}>撤销标记</button>} />
    )
  }
  const drag = { draggable: true, onDragStart: event => onDragStart(event, draft), onDragEnd }
  const dragging = draggingId === draft.id ? ' is-dragging' : ''
  if (overdue) {
    return (
      <Row id={draft.id} className={`is-overdue${dragging}`} pulseId={pulseId} {...drag}
        time={timeLabel(draft.scheduledFor)} title={draft.title} onOpen={() => openDraft(draft)}
        status={<><span className="ws-sched-dot" aria-hidden="true" />已过点，待确认</>}
        actions={<>
          <button type="button" className="ws-sched-act is-primary" onClick={() => onPublish(draft)}>标记已发</button>
          <button type="button" className="ws-sched-act" onClick={() => onPick(draft)}>改期</button>
        </>}
        more={<button type="button" className="ws-sched-act" onClick={() => onUnschedule(draft)}>取消排期</button>} />
    )
  }
  const missing = draft.readiness.total - draft.readiness.done
  const text = day.isToday ? countdown(draft.scheduledFor, now) : missing ? `还差 ${missing} 项` : ''
  const readyToday = day.isToday && missing === 0
  return (
    <Row id={draft.id} className={`is-scheduled${day.isToday ? ' is-today' : ''}${readyToday ? ' is-ready' : ''}${dragging}`} pulseId={pulseId} {...drag}
      time={timeLabel(draft.scheduledFor)} title={draft.title} onOpen={() => openDraft(draft)}
      status={readyToday
        ? <span className="ws-sched-ready-ok"><Icon name="check" size={13} /> 已就绪{text ? ` · ${text}` : ''}</span>
        : <><ReadinessRing readiness={draft.readiness} size={16} />{text}</>}
      actions={<>
        <button type="button" className="ws-sched-act" onClick={() => openDraft(draft, 'layout')}>去排版复制</button>
        <button type="button" className="ws-sched-act" onClick={() => onPublish(draft)}>标记已发</button>
        <button type="button" className="ws-sched-act" onClick={() => onPick(draft)}>改期</button>
      </>}
      more={<>
        {draft.coverId ? <a className="ws-sched-act" href={`${coverUrl(draft)}&download=1`} download>下载封面</a> : null}
        <button type="button" className="ws-sched-act" onClick={() => onUnschedule(draft)}>取消排期</button>
      </>} />
  )
}

function PlaceholderRow({ placeholder, day, pulseId, pending, onOpen, onReschedule, onClear }) {
  const sponsored = placeholder.type === 'sponsored'
  const parts = [sponsored ? '商单占位 · 还没开写' : '选题占位 · 还没开写']
  if (sponsored && placeholder.partner) parts.push(placeholder.partner)
  if (Number.isFinite(placeholder.noteCount)) parts.push(`已攒 ${placeholder.noteCount} 条想法`)
  return (
    <Row id={placeholder.id} className="is-placeholder" pulseId={pulseId}
      time={<><span className="ws-sched-hollow" aria-hidden="true" /><span className="ws-sched-ph-tag">{sponsored ? '商单占位' : '占位'}</span></>}
      title={placeholder.title} onOpen={() => onOpen(placeholder.id)}
      status={parts.join(' · ')}
      actions={<>
        <button type="button" className="ws-sched-act" onClick={() => onOpen(placeholder.id)}>打开备料</button>
        <button type="button" className="ws-sched-act" disabled={Boolean(pending)} onClick={() => onReschedule(placeholder)}>改日期</button>
      </>}
      more={<button type="button" className="ws-sched-act" disabled={Boolean(pending)} onClick={() => onClear(placeholder)}>{day.isPast ? '取消占位' : '移除占位'}</button>} />
  )
}

const DAY_FOLD = 3

function DayRow({ day, over, dropTime, touch, locateId, pulseId, items, onDragOver, onDragLeave, onDrop, onPickDay }) {
  const [expanded, setExpanded] = React.useState(false)
  const hint = `松手排到${weekdayName(day.date)} ${dropTime}`
  const targetId = locateId || pulseId
  const targetHidden = Boolean(targetId && items.slice(DAY_FOLD).some(item => item.id === targetId))
  React.useEffect(() => {
    if (targetHidden) setExpanded(true)
  }, [targetHidden])
  const isOpen = expanded || targetHidden
  const hasOverflow = items.length > DAY_FOLD
  const shown = hasOverflow && !isOpen ? items.slice(0, DAY_FOLD) : items
  return (
    <div className={`ws-sched-day${day.isToday ? ' is-today' : ''}${day.isPast ? ' is-past' : ''}${over ? ' is-over' : ''}`}
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; onDragOver(day.key) }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) onDragLeave(day.key) }}
      onDrop={event => { event.preventDefault(); onDrop(day.key, event.dataTransfer.getData('text/plain')) }}>
      <div className="ws-sched-day-label">
        <span className="ws-sched-day-wd">{weekdayName(day.date)}{day.isToday ? <span className="ws-sched-today-pill">今天</span> : null}</span>
        <span className="ws-sched-day-date">
          <span className="ws-sched-day-classic-date">{day.date.getMonth() + 1}/{day.date.getDate()}</span>
          <b className="ws-sched-day-ed-num">{day.date.getDate()}</b>
        </span>
        <span className="ws-sched-day-ed-wd">{day.isToday ? '今天' : weekdayName(day.date)}</span>
      </div>
      {day.empty ? (
        <button type="button" className="ws-sched-empty ws-calm-row" onClick={() => onPickDay(day.key)}>
          <span className="ws-sched-empty-classic">
            {over ? hint : day.isPast || touch ? '空着 · 点这里选一篇' : '空着 · 把待排稿拖过来，或点这里选一篇'}
            <Icon name="plus" size={14} />
          </span>
          <span className="ws-sched-empty-ed">
            <span>{over ? '松手排期' : '空版'}</span>
            <em>{over ? dropTime : '＋ 排一篇'}</em>
          </span>
        </button>
      ) : (
        <div className="ws-sched-day-items">
          <ul className="ws-sched-day-list">{shown.map(item => item.node)}</ul>
          {hasOverflow ? (
            <button type="button" className="ws-sched-day-more" aria-expanded={isOpen} onClick={() => setExpanded(v => !v)}>
              {isOpen ? '收起 ↑' : `另有 ${items.length - DAY_FOLD} 条 · 展开 ↓`}
            </button>
          ) : null}
        </div>
      )}
      {over && !day.empty ? <span className="ws-sched-drop-hint">{hint}</span> : null}
    </div>
  )
}

export function WeekList({
  week, now, reads, draggingId, overDay, dropTime, onDayDragOver, onDayDragLeave, onDayDrop, onPickDay,
  onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onOpenPlaceholder, onReschedulePlaceholder, onClearPlaceholder,
  onDragStart, onDragEnd, locateId, pulseId, pending, touch,
}) {
  return (
    <div className="ws-sched-weeklist">
      {week.days.map(day => {
        const items = [
          ...day.entries.map(entry => ({
            id: entry.draft.id,
            node: (
              <EntryRow key={entry.draft.id} entry={entry} day={day} now={now} reads={reads} draggingId={draggingId} pulseId={pulseId}
                onPublish={onPublish} onCorrect={onCorrect} onUnpublish={onUnpublish} onPick={onPick} onUnschedule={onUnschedule}
                onDragStart={onDragStart} onDragEnd={onDragEnd} />
            ),
          })),
          ...day.placeholders.map(placeholder => ({
            id: placeholder.id,
            node: (
              <PlaceholderRow key={placeholder.id} placeholder={placeholder} day={day} pulseId={pulseId} pending={pending}
                onOpen={onOpenPlaceholder} onReschedule={onReschedulePlaceholder} onClear={onClearPlaceholder} />
            ),
          })),
        ]
        return (
          <DayRow key={day.key} day={day} over={overDay === day.key} dropTime={dropTime} touch={touch} locateId={locateId} pulseId={pulseId} items={items}
            onDragOver={onDayDragOver} onDragLeave={onDayDragLeave} onDrop={onDayDrop} onPickDay={onPickDay} />
        )
      })}
    </div>
  )
}

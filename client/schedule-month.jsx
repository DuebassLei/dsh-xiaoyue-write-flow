import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { countdown, pubSlot } from './schedule-week-model.js'
import { Icon, openDraft, ReadinessRing, timeLabel, weekdayName } from './schedule-shared.jsx'

const DAY_FOLD = 3

const num = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : '—'

function WeekBars({ weeks, published }) {
  const peak = Math.max(1, ...weeks.map(week => Math.max(week.scheduled, week.published)))
  return (
    <div className="ws-sched-month-trend" role="img" aria-label={`本月按周产出：${weeks.map(week => `第 ${week.index} 周排 ${week.scheduled} 篇、已发 ${week.published} 篇`).join('；')}`}>
      {weeks.map(week => (
        <div className="ws-sched-month-trend-week" key={week.index}>
          <div className="ws-sched-month-trend-bars">
            <span className="ws-sched-month-trend-bar is-scheduled" style={{ height: `${Math.round(week.scheduled / peak * 100)}%` }} title={`第 ${week.index} 周排期 ${week.scheduled} 篇`} />
            <span className="ws-sched-month-trend-bar is-published" style={{ height: `${Math.round(week.published / peak * 100)}%` }} title={`第 ${week.index} 周已发 ${week.published} 篇`} />
          </div>
          <span className="ws-sched-month-trend-label">{week.index}</span>
        </div>
      ))}
      {published ? null : <span className="ws-sched-month-trend-empty">本月还没有已发的稿子</span>}
    </div>
  )
}

/** 月产出概览：排期侧的数字本地就能算，阅读和涨粉要看有没有导入过公众号报告，没导过就明说没有。 */
export function MonthSummary({ stats, monthLabel }) {
  if (!stats) return null
  const { counts, weeks } = stats
  return (
    <section className="ws-sched-month-summary" aria-label={`${monthLabel}产出概览`}>
      <header className="ws-sched-month-summary-head">
        <h2>{monthLabel}产出</h2>
        <p>排了 {counts.scheduled} 篇，已发 {counts.published} 篇{counts.overdue ? `，还有 ${counts.overdue} 篇没确认` : ''}，空着 {counts.emptyDays} 天。</p>
      </header>
      <WeekBars weeks={weeks} published={counts.published} />
      <dl className="ws-sched-month-summary-metrics">
        <div><dt>阅读</dt><dd>{stats.reads ? `${num(stats.reads.total)} · 篇均 ${num(stats.reads.avg)}` : '未导入报告'}</dd></div>
        <div><dt>净增关注</dt><dd>{stats.growth ? `+${num(stats.growth.net)}` : '未导入报告'}</dd></div>
        <div><dt>已发篇数</dt><dd>{num(stats.articles.length || counts.published)}</dd></div>
      </dl>
      {stats.reads ? null : <p className="ws-sched-month-summary-hint">导入公众号数据报告后，这里能看到本月的阅读和涨粉。</p>}
    </section>
  )
}

function MonthEntry({ entry, day, now, draggingId, pulseId, onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onDragStart, onDragEnd }) {
  const { draft, kind, overdue } = entry
  const dragging = draggingId === draft.id
  const published = kind === 'published'
  const missing = draft.readiness ? draft.readiness.total - draft.readiness.done : 0
  const status = published
    ? <><Icon name="check" size={12} /> 已发</>
    : overdue
      ? <><span className="ws-sched-dot" aria-hidden="true" /> 已过点</>
      : day.isToday && missing === 0
        ? <><Icon name="check" size={12} /> 已就绪</>
        : <>{draft.readiness ? <ReadinessRing readiness={draft.readiness} size={14} /> : null}{day.isToday ? countdown(draft.scheduledFor, now) : missing ? `还差 ${missing} 项` : ''}</>
  const actions = published
    ? <><button type="button" onClick={() => onCorrect(draft)}>改发表时间</button><button type="button" onClick={() => onUnpublish(draft)}>撤销标记</button></>
    : <><button type="button" className={overdue ? 'is-primary' : ''} onClick={() => onPublish(draft)}>标记已发</button><button type="button" onClick={() => onPick(draft)}>改期</button><button type="button" onClick={() => onUnschedule(draft)}>取消排期</button></>
  return (
    <li id={`ws-sched-entry-${draft.id}`} className={`ws-sched-month-entry ${published ? 'is-published' : overdue ? 'is-overdue' : 'is-scheduled'}${dragging ? ' is-dragging' : ''}${pulseId === draft.id ? ' is-locate-pulse' : ''}`} draggable={!published || undefined}
      onDragStart={published ? undefined : event => onDragStart(event, draft)} onDragEnd={onDragEnd}>
      <button type="button" className="ws-sched-month-title" title={cleanDisplayTitle(draft.title)} onClick={() => openDraft(draft)}>{cleanDisplayTitle(draft.title)}</button>
      <span className="ws-sched-month-meta"><span>{timeLabel(published ? pubSlot(draft) : draft.scheduledFor)}</span><span>{status}</span></span>
      <span className="ws-sched-month-actions">{actions}</span>
    </li>
  )
}

function Placeholder({ placeholder, day, pending, onOpen, onReschedule, onClear, pulseId }) {
  return (
    <li className={`ws-sched-month-entry is-placeholder${pulseId === placeholder.id ? ' is-locate-pulse' : ''}`}>
      <button type="button" className="ws-sched-month-title" onClick={() => onOpen(placeholder.id)}>{cleanDisplayTitle(placeholder.title)}</button>
      <span className="ws-sched-month-meta"><span className="ws-sched-ph-tag">{placeholder.type === 'sponsored' ? '商单占位' : '占位'}</span><span>还没开写</span></span>
      <span className="ws-sched-month-actions"><button type="button" onClick={() => onReschedule(placeholder)} disabled={Boolean(pending)}>改期</button><button type="button" onClick={() => onClear(placeholder)} disabled={Boolean(pending)}>{day.isPast ? '取消占位' : '移除占位'}</button></span>
    </li>
  )
}

function MonthDay({ day, now, draggingId, over, dropTime, locateId, pulseId, pending, touch, onDragOver, onDragLeave, onDrop, onPickDay, ...handlers }) {
  const [expanded, setExpanded] = React.useState(false)
  const items = [...day.entries.map(entry => ({ id: entry.draft.id, node: <MonthEntry key={entry.draft.id} entry={entry} day={day} now={now} draggingId={draggingId} pulseId={pulseId} {...handlers} /> })), ...day.placeholders.map(placeholder => ({ id: placeholder.id, node: <Placeholder key={placeholder.id} placeholder={placeholder} day={day} pending={pending} pulseId={pulseId} onOpen={handlers.onOpenPlaceholder} onReschedule={handlers.onReschedulePlaceholder} onClear={handlers.onClearPlaceholder} /> }))]
  const targetId = locateId || pulseId
  const hiddenTarget = targetId && items.slice(DAY_FOLD).some(item => item.id === targetId)
  React.useEffect(() => { if (hiddenTarget) setExpanded(true) }, [hiddenTarget])
  const shown = expanded ? items : items.slice(0, DAY_FOLD)
  const hint = `松手排到${weekdayName(day.date)}${dropTime ? ` ${dropTime}` : ''}`
  return (
    <div className={`ws-sched-month-day${day.inMonth ? '' : ' is-outside'}${day.isToday ? ' is-today' : ''}${day.isPast ? ' is-past' : ''}${over ? ' is-over' : ''}`}
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; onDragOver(day.key) }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) onDragLeave(day.key) }}
      onDrop={event => { event.preventDefault(); onDrop(day.key, event.dataTransfer.getData('text/plain')) }}>
      <button type="button" className="ws-sched-month-day-head" onClick={() => onPickDay(day.key)}><b>{day.date.getDate()}</b><span>{day.isToday ? '今天' : weekdayName(day.date)}</span></button>
      {items.length ? <ul className="ws-sched-month-list">{shown.map(item => item.node)}</ul> : <button type="button" className="ws-sched-month-empty" onClick={() => onPickDay(day.key)}>{over ? hint : touch ? '空着 · 点这里选一篇' : '空着 · 拖稿或点这里选一篇'} <Icon name="plus" size={12} /></button>}
      {items.length > DAY_FOLD ? <button type="button" className="ws-sched-month-more" onClick={() => setExpanded(value => !value)}>{expanded ? '收起 ↑' : `另有 ${items.length - DAY_FOLD} 篇`}</button> : null}
      {over && items.length ? <span className="ws-sched-drop-hint">{hint}</span> : null}
    </div>
  )
}

export function MonthGrid({ month, now, draggingId, overDay, dropTime, onDayDragOver, onDayDragLeave, onDayDrop, onPickDay, onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onOpenPlaceholder, onReschedulePlaceholder, onClearPlaceholder, onDragStart, onDragEnd, locateId, pulseId, pending, touch }) {
  const handlers = { onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onDragStart, onDragEnd, onOpenPlaceholder, onReschedulePlaceholder, onClearPlaceholder }
  return <div className="ws-sched-month-grid"><div className="ws-sched-month-weekdays">{['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(name => <span key={name}>{name}</span>)}</div>{month.weeks.map((week, index) => <div className="ws-sched-month-week" key={index}>{week.map(day => <MonthDay key={day.key} day={day} now={now} draggingId={draggingId} over={overDay === day.key} dropTime={dropTime} locateId={locateId} pulseId={pulseId} pending={pending} touch={touch} onDragOver={onDayDragOver} onDragLeave={onDayDragLeave} onDrop={onDayDrop} onPickDay={onPickDay} {...handlers} />)}</div>)}</div>
}

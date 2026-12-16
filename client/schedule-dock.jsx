// 排期页右侧的待排坞：就绪的排前面，默认只露 5 篇；行可拖到周清单，也可点「排到…」。
import React from 'react'
import { setState } from './state.js'
import { AnimatedNumber, SlidingTabs } from './motion.jsx'
import { sortDock } from './schedule-week-model.js'
import { cleanDisplayTitle } from '../src/article.js'
import { draftDotStates } from './draft-home-model.js'
import { Icon, openDraft } from './schedule-shared.jsx'

const FOLD = 5
const isReady = draft => draft.readiness.done === draft.readiness.total

function DockRow({ draft, dragging, onPick, onDragStart, onDragEnd }) {
  const ready = isReady(draft)
  const missing = draft.readiness.items.filter(item => !item.done).map(item => item.label)
  const dots = draftDotStates(draft)
  const displayTitle = cleanDisplayTitle(draft.title)
  return (
    <li className={`ws-sched-dock-row ws-calm-row${dragging ? ' is-dragging' : ''}`} draggable
      onDragStart={event => onDragStart(event, draft)} onDragEnd={onDragEnd}>
      <span className="ws-home-dots" aria-label={`发车进度 ${draft.readiness.done}/${draft.readiness.total}`}>
        {dots.map((tone, i) => <i key={i} data-state={tone} />)}
      </span>
      <span className="ws-sched-dock-copy">
        <button type="button" className="ws-sched-dock-title" title={displayTitle} onClick={() => openDraft(draft)}>{displayTitle}</button>
        <span className="ws-sched-dock-meta" title={ready ? undefined : `还差：${missing.join('、')}`}>
          {ready ? `已就绪 · ${draft.chars.toLocaleString('zh-CN')} 字` : `还差 ${draft.readiness.total - draft.readiness.done} 项`}
        </span>
      </span>
      <button type="button" className="ws-sched-act ws-sched-dock-pick" onClick={() => onPick(draft)}>排到…</button>
    </li>
  )
}

export function Dock({
  dock, readyCount, query, setQuery, filter, setFilter, expanded, setExpanded, draggingId, over,
  onDragOver, onDragLeave, onDrop, onPick, onDragStart, onDragEnd, touch, hasDrafts, hasScheduled,
}) {
  const [showAll, setShowAll] = React.useState(false)
  const normalized = query.trim().toLocaleLowerCase()
  const matches = sortDock(dock.filter(a => (filter === 'all' || isReady(a)) && (!normalized || a.title.toLocaleLowerCase().includes(normalized))))
  const folded = !normalized && !showAll && matches.length > FOLD
  const shown = folded ? matches.slice(0, FOLD) : matches
  return (
    <aside className={`ws-sched-dock${expanded ? ' is-expanded' : ''}${over ? ' is-over' : ''}${touch ? ' is-touch' : ''}`} aria-label="待排稿件"
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; onDragOver() }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) onDragLeave() }}
      onDrop={event => { event.preventDefault(); onDrop(event.dataTransfer.getData('text/plain')) }}>
      <div className="ws-sched-dock-head">
        <h2>待排 <span><AnimatedNumber value={dock.length} /></span></h2>
        <span>就绪 {readyCount}</span>
      </div>
      <button type="button" className="ws-sched-dock-toggle ws-calm-row" aria-expanded={expanded} aria-controls="ws-sched-dock-content" onClick={() => setExpanded(value => !value)}>
        待排 {dock.length} 篇 · 就绪 {readyCount}<span aria-hidden="true">›</span>
      </button>
      <div className="ws-sched-dock-collapse">
        <div className="ws-sched-dock-content" id="ws-sched-dock-content">
          {dock.length ? <div className="ws-sched-dock-tools">
            <label className="ws-sched-dock-search">
              <Icon name="search" size={14} />
              <input type="search" aria-label="搜索待排稿件" placeholder="搜索待排" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <SlidingTabs activeKey={filter} className="ws-sched-dock-filters" role="group" aria-label="待排就绪筛选">
              <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'is-on' : ''} onClick={() => setFilter('all')}>全部</button>
              <button type="button" aria-pressed={filter === 'ready'} className={filter === 'ready' ? 'is-on' : ''} onClick={() => setFilter('ready')}>就绪</button>
            </SlidingTabs>
          </div> : null}
          {shown.length ? <ul className="ws-sched-dock-list">
            {shown.map(draft => <DockRow key={draft.id} draft={draft} dragging={draggingId === draft.id} onPick={onPick} onDragStart={onDragStart} onDragEnd={onDragEnd} />)}
          </ul> : null}
          {folded ? <button type="button" className="ws-sched-dock-more" onClick={() => setShowAll(true)}>再看 {matches.length - FOLD} 篇</button> : null}
          {dock.length && !matches.length ? <div className="ws-sched-dock-empty"><p>没有匹配的待排稿件。</p><button type="button" className="ws-link" onClick={() => { setQuery(''); setFilter('all') }}>清空搜索与筛选</button></div> : null}
          {!dock.length ? <div className="ws-sched-dock-empty">
            <p>{!hasDrafts ? '还没有稿件，先写一篇再来排期。' : hasScheduled ? '没有待排稿件，可从日历改期或取消。' : '当前没有待排稿件。'}</p>
            {!hasDrafts ? <button type="button" className="ws-link" onClick={() => setState({ module: 'paper', paperHome: true })}>去写第一篇</button> : null}
          </div> : null}
          <p className="ws-sched-dock-hint">{touch ? '就绪的排在前面。' : '就绪的排在前面。拖到某天默认排到 20:00；已排的稿件改期保留原时分；把日程里的稿件拖回这里就是取消排期。'}</p>
        </div>
      </div>
    </aside>
  )
}

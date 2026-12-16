// 稿面首页内联的今日校样、时段人情味文案、旧纸条翻牌与跨模块待办入口。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { dayKey } from '../src/schedule-time.js'
import { playPaperFlip } from './sound-craft.js'
import { act, getState, loadInsights, loadPrep, openPrepBag, setState, useStudio } from './state.js'
import {
  buildArchiveSlips,
  buildTodayDeskVoice,
  pickDailySlipIndex,
  proofMetric,
  summarizeTodayProof,
  todayHeadline,
  todayJump,
} from './today-model.js'

const ARCHIVE_FOLD_KEY = 'dsh-xiaoyue-write-flow:archive-slip-fold:v1'

function isSlipFoldedToday(todayKey) {
  try {
    return localStorage.getItem(ARCHIVE_FOLD_KEY) === todayKey
  } catch {
    return false
  }
}

function setSlipFoldedToday(todayKey, folded) {
  try {
    if (folded) localStorage.setItem(ARCHIVE_FOLD_KEY, todayKey)
    else localStorage.removeItem(ARCHIVE_FOLD_KEY)
  } catch {
    // 忽略存储受限
  }
}

const GROUP_META = {
  overdue: { label: '过点待确认', caption: '按原定发出时间排列，已发布的可补记，未发的可改期', action: '去确认', icon: 'M10 5v5l3 2 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0' },
  today: { label: '今日待发', caption: '按今天的发出时间排列', action: '看排期', icon: 'M3 4h14v13H3zM3 8h14M7 2v4m6-4v4' },
  review: { label: '质检标红', caption: '标红段落多的稿件排在前面', action: '去质检', icon: 'M4 17V3c4-3 8 3 13 0v9c-5 3-9-3-13 0' },
  'bag-due': { label: '备稿临期', caption: '已过期或 3 天内到期的选题袋', action: '看备稿', icon: 'M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v9H2zM3 9h14' },
  ready: { label: '待排期', caption: '成稿已就绪，可以安排发出时间', action: '去排期', icon: 'M3 10l5 5 9-10' },
  'needs-data': { label: '待导明细', caption: '发布已满 7 天，可补充单篇明细', action: '去复盘', icon: 'M3 3v14h14M7 13V9m4 4V4m4 9V7' },
  experiment: { label: '待写结论', caption: '对照数据已齐，可写复盘结论', action: '写结论', icon: 'M3 17l1-5L14 2l4 4L8 16zM12 4l4 4' },
}

function ProofIcon({ kind }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
    <path d={GROUP_META[kind].icon} />
  </svg>
}

function ProofItem({ item, run, pending, now, copy = false }) {
  const [showCopies, setShowCopies] = React.useState(false)
  const title = cleanDisplayTitle(item.title) || '未命名'
  const meta = GROUP_META[item.kind]
  const metric = proofMetric(item, now)
  return (
    <li>
      <div className="ws-proof-row">
        <button type="button" className="ws-proof-entry" disabled={Boolean(pending)} onClick={() => void run(item)} title={title}>
          <span className="ws-proof-metric">{metric}</span>
          <span className="ws-proof-title">{copy ? <small>副本</small> : item.sponsored ? <small>商单</small> : null}{title}{item.variant ? <span className="ws-proof-variant">{item.variant}</span> : null}</span>
          <span className="ws-proof-action">{meta.action}<span aria-hidden="true">→</span></span>
        </button>
        {item.copyCount > 0 ? (
          <button className="ws-proof-toggle" type="button" aria-expanded={showCopies}
            aria-label={`${showCopies ? '收起' : '展开'}《${title}》的 ${item.copyCount} 份副本`}
            onClick={() => setShowCopies(value => !value)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <rect x="5" y="5" width="9" height="9" rx="2" /><path d="M11 3V2H2v9h1" />
            </svg>
            {item.copyCount} 份副本<i aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {showCopies && item.copies?.length ? <ul className="ws-proof-copies">
        {item.copies.map(entry => <ProofItem key={entry.id} item={entry} run={run} pending={pending} now={now} copy />)}
      </ul> : null}
    </li>
  )
}

/** 每分钟（以及切回页面时）刷新一次的当前时间，卸载时清掉计时器。 */
export function useMinuteNow() {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const update = () => setNow(Date.now())
    const visible = () => { if (document.visibilityState === 'visible') update() }
    const timer = setInterval(update, 60000)
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [])
  return now
}

const pad2 = value => String(value).padStart(2, '0')

function ArchiveSlipCard({ slips, todayKey, now, pending, onAction }) {
  const [folded, setFolded] = React.useState(() => isSlipFoldedToday(todayKey))
  const [offset, setOffset] = React.useState(0)

  React.useEffect(() => {
    setFolded(isSlipFoldedToday(todayKey))
  }, [todayKey])

  if (!slips.length) return null

  const baseIdx = pickDailySlipIndex(slips.length, now)
  const index = (baseIdx + offset) % slips.length
  const slip = slips[index]
  const many = slips.length > 1

  const flip = () => {
    playPaperFlip()
    setOffset(n => (n + 1) % slips.length)
  }

  const toggleFold = nextFolded => {
    setFolded(nextFolded)
    setSlipFoldedToday(todayKey, nextFolded)
    if (!nextFolded) playPaperFlip()
  }

  if (folded) {
    return (
      <div className="ws-slip-desk is-folded">
        <button type="button" className="ws-slip-restore" onClick={() => toggleFold(false)}>
          <span className="ws-slip-restore-stack" aria-hidden="true" />
          翻一张旧纸条
          {many ? <em>{slips.length}</em> : null}
        </button>
      </div>
    )
  }

  return (
    <section className="ws-slip-desk" aria-label="旧纸条翻牌">
      <div className={`ws-slip-stack${many ? ' is-many' : ''}`}>
        <article className={`ws-slip-paper is-${slip.kind}`}>
          <header className="ws-slip-head">
            <span className="ws-slip-kind">{slip.badge}</span>
            {slip.date ? <time className="ws-slip-date">{slip.date}</time> : null}
            {many ? (
              <span className="ws-slip-folio" aria-label={`第 ${index + 1} 张，共 ${slips.length} 张`}>
                {pad2(index + 1)}<i>/</i>{pad2(slips.length)}
              </span>
            ) : null}
          </header>
          <blockquote className="ws-slip-quote">
            {/* 叠在同一格，按当前宽度下最长的摘录撑高纸面。 */}
            {slips.map((item, i) => (
              <p key={item.id} aria-hidden={i !== index}>「{item.text}」</p>
            ))}
          </blockquote>
          <footer className="ws-slip-source">{slip.sourceTitle}</footer>
        </article>
      </div>
      <div className="ws-slip-ops">
        {many ? (
          <button type="button" className="ws-slip-op is-flip" onClick={flip}>
            <span aria-hidden="true">↻</span>翻一张
          </button>
        ) : null}
        <button type="button" className="ws-slip-op is-go" disabled={Boolean(pending)} onClick={() => onAction(slip.action)}>
          {slip.actionLabel}
        </button>
        <button type="button" className="ws-slip-op is-quiet" onClick={() => toggleFold(true)}>
          今日收起
        </button>
      </div>
    </section>
  )
}

export function TodayStrip({ data, now }) {
  const insights = useStudio(s => s.insights)
  const prep = useStudio(s => s.prep)
  const pending = useStudio(s => s.pending)
  const [open, setOpen] = React.useState(null)
  const drawerId = React.useId()
  const todayKey = dayKey(new Date(now))

  // 复盘与备稿数据静默加载：读不到就少对应条目，不打扰稿面。
  React.useEffect(() => {
    if (!getState().insights) void loadInsights()
    if (!getState().prep) void loadPrep()
  }, [])

  const { buckets, groups, total } = React.useMemo(
    () => summarizeTodayProof({ articles: data.articles, placeholders: data.prepPlaceholders, insights, now }),
    [data.articles, data.prepPlaceholders, insights, now],
  )
  const headline = todayHeadline({ items: groups[0]?.items, total, buckets })
  const voice = React.useMemo(
    () => buildTodayDeskVoice({ articles: data.articles, prep, total, now }),
    [data.articles, prep, total, now],
  )
  const archiveSlips = React.useMemo(
    () => buildArchiveSlips({ prep, articles: data.articles, now }),
    [prep, data.articles, now],
  )

  const run = async ({ action }) => {
    if (pending) return
    const patch = todayJump(action)
    if (patch) return setState(patch)
    if (action.type === 'bag') return openPrepBag(action.bagId)
    if (action.type === 'new-from-note') {
      const seedText = String(action.text ?? '').trim()
      const topicGuess = seedText.split(/[。！？\n]/)[0].slice(0, 32).trim()
      setState({
        dialog: 'new',
        newDialogDraft: { tab: 'write', topic: topicGuess, material: seedText, markdown: '' },
      })
      return
    }
    if (action.type === 'open-article') {
      const id = action.draftId
      if (id !== data.current?.id && !await act('articles/select', { id })) return
      setState({ module: 'paper', paperHome: false, view: 'paper', editing: null })
      return
    }
    if (action.type !== 'quality') return
    const id = action.draftId
    if (id !== data.current?.id && !await act('articles/select', { id })) return
    setState({ module: 'paper', paperHome: false, view: 'paper', editing: null, sideTabSeed: { articleId: id, tab: 'quality' } })
  }

  const visible = open === 'all' ? groups : groups.filter(group => group.id === open)
  const expanded = visible.length > 0
  const opener = React.useRef(null)
  const drawer = React.useRef(null)
  const toggle = (id, event) => {
    opener.current = event.currentTarget
    setOpen(value => value === id ? null : id)
  }
  const collapse = () => {
    setOpen(null)
    opener.current?.focus({ preventScroll: true })
    opener.current?.scrollIntoView({ block: 'nearest' })
  }
  React.useLayoutEffect(() => {
    if (!expanded || !drawer.current) return
    drawer.current.scrollTop = 0
    const panel = drawer.current
    const parent = panel.closest('.ws-draft-home')
    if (!parent) return
    // 首次展开只滚到能看到标题和前两行，保留分类按钮的位置。
    const overflow = panel.getBoundingClientRect().top + Math.min(178, panel.offsetHeight) - parent.getBoundingClientRect().bottom
    if (overflow > 0) parent.scrollTop += overflow + 12
  }, [open, expanded])

  const lead = total > 0 ? (headline?.lead ?? '') : voice.headlineLead
  const rest = total > 0 ? (headline?.rest ?? '') : voice.headlineRest

  return (
    <section className={`ws-today-band${archiveSlips.length ? ' has-slip' : ''}`} aria-label="今日台" onKeyDown={event => {
      if (expanded && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault()
        collapse()
      }
    }}>
      <div className="ws-today-hero">
        <div className="ws-today-voice">
          <span className="ws-today-kicker">{voice.periodLabel}</span>
          <h2 className="ws-today-headline">
            {lead}
            {rest ? <span>{rest}</span> : null}
          </h2>
          {voice.line ? <p className="ws-today-whisper">{voice.line}</p> : null}

          {total > 0 ? (
            <div className="ws-today-ledger">
              {buckets.map(bucket => (
                <button
                  key={bucket.id}
                  type="button"
                  className={`ws-ledger-item is-${bucket.tone}`}
                  aria-controls={drawerId}
                  aria-expanded={open === bucket.id}
                  onClick={event => toggle(bucket.id, event)}
                >
                  <ProofIcon kind={bucket.id} />
                  <span>{GROUP_META[bucket.id].label}</span>
                  <b>{bucket.count}</b>
                </button>
              ))}
              <button
                type="button"
                className="ws-proof-all"
                aria-controls={drawerId}
                aria-expanded={open === 'all'}
                onClick={event => toggle('all', event)}
              >
                <span>{open === 'all' ? '收起清单' : `全部 ${total} 项`}</span>
                <span className="ws-proof-all-arrow" aria-hidden="true">↓</span>
              </button>
            </div>
          ) : voice.whisper ? (
            <p className="ws-today-tally">{voice.whisper}</p>
          ) : null}
        </div>

        <ArchiveSlipCard
          slips={archiveSlips}
          todayKey={todayKey}
          now={now}
          pending={pending}
          onAction={action => void run({ action })}
        />
      </div>

      <div className="ws-proof-drawer" hidden={!expanded} id={drawerId} ref={drawer} role="region" aria-label="待办清单">
        {visible.map(group => {
          const meta = GROUP_META[group.id]
          const count = group.items.reduce((sum, item) => sum + 1 + (item.copyCount || 0), 0)
          return (
            <section key={group.id} className="ws-proof-group" data-kind={group.id}>
              <header className="ws-proof-group-head">
                <span className="ws-proof-mark"><ProofIcon kind={group.id} /></span>
                <h3>{group.label}</h3>
                <span className="ws-proof-count">{count} {group.id === 'bag-due' ? '份' : group.id === 'experiment' ? '项' : '篇'}</span>
                <p>{meta.caption}</p>
                <button type="button" aria-label="收起待办清单" className="ws-proof-close" onClick={collapse}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
                </button>
              </header>
              <ul className="ws-proof-list">
                {group.items.map(item => <ProofItem key={item.id} item={item} run={run} pending={pending} now={now} />)}
              </ul>
            </section>
          )
        })}
      </div>

    </section>
  )
}

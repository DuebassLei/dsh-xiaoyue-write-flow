// 复盘页「每日阅读」：账号每日阅读折线 + 发文日标记 + 悬停卡片，下面是流量来源占比条。
import React from 'react'
import { dayNote, trendSeries } from './review-model.js'

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')
const shortDate = d => (d ? d.slice(5).replace('-', '/') : '')
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const weekday = d => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()] ?? ''
const H = 220, PAD = { l: 46, r: 14, t: 16, b: 30 }

// 1/2/5 × 10^k 里不小于 x 的最小值，刻度落在整数上。
function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x))
  return ([1, 2, 5, 10].find(m => m * p >= x) ?? 10) * p
}

function useWidth(ref, fallback) {
  const [w, setW] = React.useState(fallback)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

function Chart({ series, showShares, window }) {
  const { points, markers } = series
  const wrap = React.useRef(null)
  const w = useWidth(wrap, 720)
  const [active, setActive] = React.useState(null)
  const [touch, setTouch] = React.useState(false)
  const n = points.length
  const top = Math.max(1, series.max, ...(showShares ? points.map(p => p.shares ?? 0) : []))
  const step = Math.max(1, niceStep(top / 3))
  const yMax = Math.ceil(top / step) * step
  const plotW = w - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b
  const xOf = i => PAD.l + plotW * (n > 1 ? i / (n - 1) : 0.5)
  const yOf = v => PAD.t + plotH * (1 - v / yMax)
  const path = field => points.map((p, i) => p[field] == null ? null : `${xOf(i)},${yOf(p[field])}`).filter(Boolean).join(' ')
  const index = new Map(points.map((p, i) => [p.date, i]))
  const marks = markers.filter(m => index.has(m.date))

  // X 轴：首尾日期优先，再放发文日；挤在一起的就不写。
  const labels = []
  for (const i of [0, n - 1, ...marks.map(m => index.get(m.date))]) {
    if (labels.some(j => Math.abs(xOf(j) - xOf(i)) < 52)) continue
    labels.push(i)
  }

  const peak = points.reduce((a, b) => (b.reads > a.reads ? b : a), points[0])
  const from = window?.from ?? points[0].date, to = window?.to ?? points[n - 1].date
  const summary = `${from} 至 ${to} 每日阅读，最高 ${shortDate(peak.date)} 的 ${fmt(peak.reads)}${marks.length ? `；发文日 ${marks.map(m => shortDate(m.date)).join('、')}` : ''}`

  const day = active == null ? null : points[active]
  const note = day ? dayNote(day.date, markers) : ''
  const cardText = day ? [`${shortDate(day.date)} · ${weekday(day.date)}`, `${fmt(day.reads)} 阅读`, note].filter(Boolean) : []

  // 触屏点按定位后，点图外收起。
  React.useEffect(() => {
    if (!touch || active == null) return
    const off = e => { if (!wrap.current?.contains(e.target)) { setActive(null); setTouch(false) } }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [touch, active])

  const nearest = e => {
    const box = wrap.current.getBoundingClientRect()
    const x = (e.clientX - box.left) * (w / box.width)
    return n > 1 ? Math.max(0, Math.min(n - 1, Math.round((x - PAD.l) / plotW * (n - 1)))) : 0
  }
  const onKeyDown = e => {
    if (e.key === 'Escape') { setActive(null); return }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    setActive(i => {
      if (e.key === 'Home') return 0
      if (e.key === 'End') return n - 1
      if (i == null) return e.key === 'ArrowLeft' ? n - 1 : 0
      return Math.max(0, Math.min(n - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)))
    })
  }

  const ax = day ? xOf(active) : 0, ay = day ? yOf(day.reads) : 0
  const below = ay < 84
  return (
    <div ref={wrap} className="ws-review-trend-plot" tabIndex={0} role="group"
      aria-label="每日阅读，用左右方向键逐日查看"
      onKeyDown={onKeyDown} onBlur={() => { if (!touch) setActive(null) }}
      onPointerMove={e => { if (e.pointerType === 'mouse') setActive(nearest(e)) }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setActive(null) }}
      onPointerDown={e => { if (e.pointerType !== 'mouse') { setTouch(true); setActive(nearest(e)) } }}>
      <svg role="img" aria-label={summary} width={w} height={H} viewBox={`0 0 ${w} ${H}`}>
        {Array.from({ length: Math.round(yMax / step) + 1 }, (_, k) => k * step).map(v => <g key={v}>
          <line x1={PAD.l} x2={w - PAD.r} y1={yOf(v)} y2={yOf(v)} className="ws-review-trend-grid" />
          <text x={PAD.l - 8} y={yOf(v) + 4} textAnchor="end" className="ws-review-trend-axis">{fmt(v)}</text>
        </g>)}
        {marks.map(m => <line key={m.date} x1={xOf(index.get(m.date))} x2={xOf(index.get(m.date))} y1={PAD.t} y2={PAD.t + plotH} className="ws-review-trend-mark" />)}
        {showShares ? <polyline points={path('shares')} className="ws-review-trend-shares" /> : null}
        <polyline points={path('reads')} className="ws-review-trend-line" />
        {marks.map(m => { const i = index.get(m.date); return <circle key={m.date} cx={xOf(i)} cy={yOf(points[i].reads)} r="3.5" className="ws-review-trend-dot" /> })}
        {labels.map(i => <text key={i} x={xOf(i)} y={H - 8} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} className="ws-review-trend-axis">{shortDate(points[i].date)}</text>)}
        {day ? <g className="ws-review-trend-focus">
          <line x1={ax} x2={ax} y1={PAD.t} y2={PAD.t + plotH} />
          <circle cx={ax} cy={ay} r="5" />
        </g> : null}
      </svg>
      {day ? <div className={`ws-review-trend-card${below ? ' is-below' : ''}`} aria-hidden="true"
        style={{ left: Math.max(120, Math.min(w - 120, ax)), top: ay }}>
        <span>{cardText[0]}</span><b>{cardText[1]}</b>{note ? <small>{note}</small> : null}
      </div> : null}
      <span className="ws-sr" aria-live="polite">{cardText.join('，')}</span>
    </div>
  )
}

export function DailyReads({ daily, articles, window, onImport }) {
  const series = React.useMemo(() => trendSeries(daily, articles), [daily, articles])
  const [showShares, setShowShares] = React.useState(false)
  const hasShares = series.points.some(p => p.shares != null)
  if (!series.points.length) {
    return <section className="ws-review-trend is-empty" aria-label="每日阅读">
      <p>这个范围没有每日数据</p>
      {onImport ? <button type="button" className="ws-review-trend-import" onClick={onImport}>导入数据</button> : null}
    </section>
  }
  return (
    <section className="ws-review-trend" aria-labelledby="ws-review-trend-title">
      <div className="ws-review-head">
        <h2 id="ws-review-trend-title">每日阅读</h2>
        <div className="ws-review-trend-legend">
          <span><i className="is-line" />账号阅读</span>
          <span><i className="is-mark" />发文日</span>
          {hasShares ? <button type="button" className="ws-review-trend-toggle" aria-pressed={showShares} onClick={() => setShowShares(v => !v)}>
            <i className="is-shares" />显示分享
          </button> : null}
        </div>
      </div>
      <Chart series={series} showShares={showShares && hasShares} window={window} />
    </section>
  )
}

// 各渠道阅读日累计，按占比从高到低，不到 3% 的并成「其他」。
export function SourceBar({ daily }) {
  const counts = new Map()
  for (const day of daily ?? []) {
    for (const [name, reads] of Object.entries(day.channels ?? {})) {
      if (name !== '全部' && Number.isFinite(reads)) counts.set(name, (counts.get(name) ?? 0) + reads)
    }
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  if (!total) return null
  const sorted = [...counts].sort((a, b) => b[1] - a[1])
  const parts = sorted.filter(([, v]) => v / total >= 0.03)
  const rest = sorted.filter(([, v]) => v / total < 0.03).reduce((a, [, v]) => a + v, 0)
  const other = parts.find(([name]) => name === '其他')
  if (other) other[1] += rest
  else if (rest) parts.push(['其他', rest])
  const pct = v => `${Math.round(v / total * 100)}%`
  const shade = i => Math.max(0.16, 0.86 - i * 0.16)
  return (
    <div className="ws-review-source" role="group" aria-label="流量来源">
      <div className="ws-review-source-bar" aria-hidden="true">
        {parts.map(([name, v], i) => <i key={name} style={{ flexGrow: v, '--o': shade(i) }} />)}
      </div>
      <ul className="ws-review-source-keys">
        {parts.map(([name, v], i) => <li key={name}><i style={{ '--o': shade(i) }} aria-hidden="true" />{name}<b>{pct(v)}</b></li>)}
      </ul>
    </div>
  )
}

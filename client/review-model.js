import { evaluateExperimentProgress } from '../src/review-growth/progress.js'
import { articleWindow, diagnoseArticle, median } from './article-score.js'

export const LOW = -0.3, HIGH = 0.1, STUCK = -0.2, MIN_POOL = 3
export const STAGE_LABELS = { open: '打开', read: '读下去', share: '分享' }
export const STAGE_ACTIONS = {
  open: '下一篇同题材稿可以只改标题的具体承诺，再观察公众号消息打开比例。',
  read: '回看首屏在哪一段交付标题承诺的结果。下一篇可以把结果提前，再结合篇幅看完读与停留。',
  share: '先选一个目标验证。想提高分享，可以试一张可转发的步骤图。想增加关注，可以在文末说清系列下一篇会解决什么问题。',
}

export function scoreFeedback(readsSign, shareSign) {
  if (readsSign > 0 && shareSign > 0) return '阅读和分享比例均高于同类中位数。可以从这篇的读者需求出发，试写一篇续篇。'
  if (readsSign < 0 && shareSign > 0) return '阅读低于同类中位数，分享比例高于中位数。下一篇可保留核心内容，试一个更具体的标题切口。'
  if (readsSign > 0 && shareSign < 0) return '阅读高于同类中位数，分享比例偏低。对照开头兑现标题承诺的速度，以及正文有没有读者愿意转给别人的结果。'
  if (readsSign < 0 && shareSign < 0) return '阅读和分享比例都低于同类中位数。先和一篇表现较好的同类稿比选题切口，再决定是否继续写这个题。'
  return '对照同类稿的标题和开头，挑一个差异留到下一篇验证。'
}

const fmt = n => n.toLocaleString('zh-CN')
const round4 = n => Math.round(n * 1e4) / 1e4

function pickLatest(details, needDaily) {
  const latest = new Map()
  for (const d of details) {
    if (!d?.articleKey || typeof d.importedAt !== 'string' || (needDaily && !Array.isArray(d.daily))) continue
    const prev = latest.get(d.articleKey)
    if (!prev || d.importedAt > prev.importedAt) latest.set(d.articleKey, d)
  }
  return latest
}

export const latestDetails = details => pickLatest(details, true)

export function safeWindow(detail) {
  const day = detail?.publishedAt
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(detail.daily)) return null
  const parsed = new Date(day + 'T00:00:00Z')
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return null
  return articleWindow(detail, 7)
}

function stageValues(detail) {
  const diag = diagnoseArticle({ ...detail, metrics: detail.metrics ?? [], conversion: detail.conversion ?? [] })
  const share = Number.isFinite(diag.shares) && Number.isFinite(diag.reads) && diag.reads > 0 ? diag.shares / diag.reads : null
  return { open: diag.openRate, read: diag.completion, share }
}

const delta = (value, mid) => value == null || mid == null || mid === 0 ? null : round4((value - mid) / mid)

export function articleVerdicts(rows, details) {
  const latest = pickLatest(details, false)
  const out = new Map()
  for (const row of rows) {
    const d = latest.get(row.key) ?? null
    const base = { detail: d, reads7: null, median: null, delta: null, sameTopic: false, stages: [], stuck: null, stuckState: null }
    const win = d && safeWindow(d)
    if (!d) { out.set(row.key, { kind: 'none', ...base }); continue }
    if (!win) { out.set(row.key, { kind: 'partial', ...base }); continue }
    const peers = [...latest.values()].filter(p => p.articleKey !== d.articleKey)
      .map(p => ({ p, win: safeWindow(p) })).filter(x => x.win)
    const same = d.topic ? peers.filter(x => x.p.topic === d.topic) : []
    const sameTopic = same.length >= MIN_POOL
    const used = sameTopic ? same : peers
    const stages = ['open', 'read', 'share'].map(id => {
      const value = stageValues(d)[id]
      const values = used.map(x => stageValues(x.p)[id]).filter(v => v != null)
      const mid = values.length >= MIN_POOL ? median(values) : null
      return { id, value, median: mid, delta: delta(value, mid) }
    })
    const v = { kind: 'unjudged', ...base, reads7: win.reads, sameTopic, stages }
    if (used.length >= MIN_POOL) {
      v.median = median(used.map(x => x.win.reads))
      v.delta = delta(win.reads, v.median)
      v.kind = v.delta == null ? 'unjudged' : v.delta <= LOW ? 'low' : v.delta > HIGH ? 'high' : 'near'
    }
    if (v.kind === 'low') {
      const worst = stages.filter(s => s.delta != null).sort((a, b) => a.delta - b.delta)[0]
      if (!worst) v.stuckState = 'thin'
      else if (worst.delta <= STUCK) { v.stuck = worst.id; v.stuckState = 'stuck' }
      else v.stuckState = 'even'
    }
    out.set(row.key, v)
  }
  return out
}

export function verdictLabel(v) {
  const pct = Math.round(v.delta * 100)
  switch (v.kind) {
    case 'none': return { text: '缺明细', bad: false }
    case 'partial': return { text: '明细不满 7 天', bad: false }
    case 'high': return { text: `高于${v.sameTopic ? '同题材' : ''}中位 +${pct}%`, bad: false }
    case 'near': return { text: v.sameTopic ? '接近同题材中位' : '接近中位', bad: false }
    case 'low':
      if (v.stuckState === 'stuck') return { text: `卡在${STAGE_LABELS[v.stuck]}`, bad: true }
      return { text: v.stuckState === 'thin' ? '偏低 · 明细不够比较' : '偏低 · 各环节接近平时', bad: true }
    default: return { text: '', bad: false }
  }
}

export function overviewLine({ count, avgReads, range, verdicts, hasTendency }) {
  if (!hasTendency) return { first: '', second: '导入账号统计后，可以看到这期整体和每篇对比。' }
  if (!count) return { first: '这个范围里没有发文。', second: '' }
  const first = `${range === 'all' ? '一共发了' : '这期发了'} ${count} 篇，平均阅读 ${fmt(avgReads)}。`
  const list = verdicts instanceof Map ? [...verdicts.values()] : [...verdicts]
  const lows = list.filter(v => v.kind === 'low')
  if (lows.length) {
    const stuck = new Set(lows.map(v => v.stuck))
    const where = stuck.size === 1 && lows[0].stuck ? `，${lows.length > 1 ? '都' : ''}卡在${STAGE_LABELS[lows[0].stuck]}` : ''
    return { first, second: `有 ${lows.length} 篇明显偏低${where}。` }
  }
  const judged = list.filter(v => v.kind === 'near' || v.kind === 'high').length
  return { first, second: judged ? `判断过的 ${judged} 篇里，没有明显掉队的。` : '导入更多单篇明细后，才能看出哪篇偏低。' }
}

export function buildGaps({ rows, details, unmatched, range }) {
  const linked = new Set(details.map(d => d.articleKey).filter(Boolean))
  const inRange = d => !range || typeof d.publishedAt !== 'string' || (d.publishedAt >= range.from && d.publishedAt <= range.to)
  const gaps = []
  for (const row of rows.filter(r => !linked.has(r.key)).sort((a, b) => (b.reads ?? 0) - (a.reads ?? 0))) gaps.push({ type: 'detail-missing', row })
  for (const detail of details.filter(d => !d.articleKey && !d.manual)) gaps.push({ type: 'detail-unlinked', detail })
  for (const row of unmatched) gaps.push({ type: 'unmatched', row })
  const topic = details.filter(d => d.articleKey && !d.topic && inRange(d))
  if (topic.length) gaps.push({ type: 'topic', items: topic })
  const hook = rows.filter(r => !r.hook)
  if (hook.length) gaps.push({ type: 'hook', items: hook })
  return gaps
}

// 每日阅读图：只收阅读是有限数的日子；发文日取落在图首尾日期之间的，同日合并。
export function trendSeries(daily, articles) {
  const points = (daily ?? []).filter(d => typeof d?.date === 'string' && Number.isFinite(d.reads))
    .map(d => ({ date: d.date, reads: d.reads, shares: Number.isFinite(d.shares) ? d.shares : null }))
    .sort((a, b) => a.date.localeCompare(b.date))
  if (!points.length) return { points, max: 0, markers: [] }
  const from = points[0].date, to = points.at(-1).date
  const byDay = new Map()
  for (const a of articles ?? []) {
    const day = a?.publishedAt
    if (typeof day !== 'string' || day < from || day > to) continue
    if (!byDay.has(day)) byDay.set(day, [])
    if (!byDay.get(day).includes(a.title)) byDay.get(day).push(a.title)
  }
  const markers = [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, titles]) => ({ date, titles }))
  return { points, max: Math.max(...points.map(p => p.reads)), markers }
}

const prevDay = date => {
  const d = new Date(date + 'T00:00:00Z')
  if (Number.isNaN(d.getTime())) return null
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
const titled = titles => titles.map(t => `《${t}》`).join('、')

export function dayNote(date, markers) {
  const on = markers.find(m => m.date === date)
  if (on) return `发了${titled(on.titles)}`
  const prev = prevDay(date)
  const before = prev && markers.find(m => m.date === prev)
  return before ? `前一天发了${titled(before.titles)}` : ''
}

// 整体规律样本不够时的三列进度：各写法维度有记录的篇数。
const PATTERNS = [['hook', '标题套路', '已标'], ['banner', '开头横幅', '有记录'], ['skin', '正文皮肤', '有记录']]
export function patternProgress(rows) {
  return PATTERNS.map(([id, label, unit]) => ({ id, label, unit, done: rows.filter(r => r[id] != null && r[id] !== '').length, total: rows.length }))
}

export const EXPERIMENT_RESULTS = { repeat: '值得再试', observe: '继续观察', stop: '到此为止' }

// 写作尝试的进度：成绩单里的卡片、首页列表和今日台共用同一状态机。draftId 默认取尝试已存的稿件，表单里改了就传当前值。
export function experimentProgress({ experiment, draftId = experiment?.draftId ?? '', source, details, drafts }) {
  return evaluateExperimentProgress({ experiment, draftId, source, details, drafts, resultLabels: EXPERIMENT_RESULTS })
}

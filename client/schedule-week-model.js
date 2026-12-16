import { addDays, dayKey, isOverdue, mondayOf, parseDay } from '../src/schedule-time.js'

export function safeDayKey(iso) {
  if (!iso) return null
  try { return dayKey(new Date(iso)) } catch { return null }
}

// 稿件落在哪个时刻：排期时间无效时退回发表时间（client/schedule-shared.jsx 转出同一个函数）
export const pubSlot = draft => safeDayKey(draft.scheduledFor) ? draft.scheduledFor : draft.publishedAt

export function countdown(at, now) {
  const diff = new Date(at).getTime() - now
  if (diff <= 0) return '现在'
  if (diff < 3600000) return `还有 ${Math.max(1, Math.round(diff / 60000))} 分钟`
  if (diff < 86400000) return `还有 ${Math.floor(diff / 3600000)} 小时 ${Math.floor(diff % 3600000 / 60000)} 分`
  return `还有 ${Math.floor(diff / 86400000)} 天 ${Math.floor(diff % 86400000 / 3600000)} 小时`
}

const byTimeThenId = (a, b) => new Date(pubSlot(a)) - new Date(pubSlot(b)) || a.id.localeCompare(b.id)
const weekKeyOf = key => dayKey(mondayOf(parseDay(key)))

export function buildWeek({ articles, placeholders, weekKey, now }) {
  const todayKey = dayKey(new Date(now))
  const currentWeekKey = weekKeyOf(todayKey)
  const isPast = weekKey < currentWeekKey
  const isCurrent = weekKey === currentWeekKey
  const active = (articles ?? []).filter(a => !a.archivedAt)
  const keyed = active.map(a => ({ a, key: safeDayKey(pubSlot(a)) })).filter(x => x.key)
  const monday = parseDay(weekKey)
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i)
    const key = dayKey(date)
    const entries = keyed.filter(x => x.key === key).map(x => x.a).sort(byTimeThenId).map(draft => {
      const kind = draft.publishedAt ? 'published' : 'scheduled'
      return { kind, draft, overdue: kind === 'scheduled' && isOverdue(draft.scheduledFor, now) }
    })
    const dayPlaceholders = (placeholders ?? []).filter(p => p.targetDate === key)
    const empty = !entries.length && !dayPlaceholders.length
    const countsAhead = isPast ? false : isCurrent ? key >= todayKey : true
    return { key, date, isToday: key === todayKey, isPast: key < todayKey, entries, placeholders: dayPlaceholders, empty, countsAhead }
  })
  const all = days.flatMap(d => d.entries)
  return {
    days,
    counts: {
      scheduled: all.filter(e => e.kind === 'scheduled').length,
      published: all.filter(e => e.kind === 'published').length,
      overdue: all.filter(e => e.overdue).length,
      emptyAhead: days.filter(d => d.empty && d.countsAhead).length,
    },
    isPast,
    isCurrent,
  }
}

export function overdueElsewhere({ articles, placeholders, weekKey, now }) {
  const todayKey = dayKey(new Date(now))
  const items = []
  for (const a of articles ?? []) {
    if (a.archivedAt || a.publishedAt || !a.scheduledFor) continue
    const key = safeDayKey(a.scheduledFor)
    if (key && isOverdue(a.scheduledFor, now)) items.push({ id: a.id, time: new Date(a.scheduledFor).getTime(), week: weekKeyOf(key) })
  }
  for (const p of placeholders ?? []) {
    if (!p.targetDate || p.targetDate >= todayKey) continue
    try { items.push({ id: p.id, time: parseDay(p.targetDate).getTime(), week: weekKeyOf(p.targetDate) }) } catch { /* 无效日期跳过 */ }
  }
  const other = items.filter(i => i.week !== weekKey)
  if (!other.length) return null
  const targetWeekKey = other.reduce((best, i) => i.time > best.time ? i : best).week
  const first = other.filter(i => i.week === targetWeekKey).reduce((best, i) => i.time < best.time ? i : best)
  return { count: other.length, targetWeekKey, firstId: first.id }
}

export function firstOpenDay(week, todayKey) {
  return week.days.find(d => d.empty && d.countsAhead)?.key ?? todayKey
}

export function sortDock(dock) {
  const ready = a => a.readiness.done === a.readiness.total
  return [...dock.filter(ready), ...dock.filter(a => !ready(a))]
}

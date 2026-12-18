import { addDays, dayKey, isOverdue, parseDay } from '../src/schedule-time.js'
import { pubSlot, safeDayKey } from './schedule-week-model.js'

const monthKeyOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`

export function safeMonthKey(value) {
  const match = /^(\d{4})-(\d{2})-01$/.exec(String(value))
  if (!match) return monthKeyOf(new Date())
  const date = parseDay(value)
  return monthKeyOf(date)
}

export function addMonths(monthKey, amount) {
  const date = parseDay(safeMonthKey(monthKey))
  date.setMonth(date.getMonth() + amount, 1)
  return monthKeyOf(date)
}

export function monthKeyFromDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? monthKeyOf(new Date()) : monthKeyOf(date)
}

const byTimeThenId = (a, b) => new Date(pubSlot(a)) - new Date(pubSlot(b)) || a.id.localeCompare(b.id)

export function buildMonth({ articles, placeholders, monthKey, now }) {
  const normalized = safeMonthKey(monthKey)
  const first = parseDay(normalized)
  const today = new Date(now)
  const todayKey = dayKey(today)
  const firstWeekday = (first.getDay() + 6) % 7
  const gridStart = addDays(first, -firstWeekday)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0)
  const gridLength = firstWeekday + last.getDate() > 35 ? 42 : 35
  const active = (articles ?? []).filter(article => !article.archivedAt)
  const keyed = active.map(article => ({ article, key: safeDayKey(pubSlot(article)) })).filter(item => item.key)
  const days = Array.from({ length: gridLength }, (_, index) => {
    const date = addDays(gridStart, index)
    const key = dayKey(date)
    const entries = keyed.filter(item => item.key === key).map(item => item.article).sort(byTimeThenId).map(article => ({
      draft: article,
      kind: article.publishedAt ? 'published' : 'scheduled',
      overdue: !article.publishedAt && isOverdue(article.scheduledFor, now),
    }))
    const dayPlaceholders = (placeholders ?? []).filter(item => item.targetDate === key)
    return {
      key,
      date,
      inMonth: date.getMonth() === first.getMonth(),
      isToday: key === todayKey,
      isPast: key < todayKey,
      entries,
      placeholders: dayPlaceholders,
      counts: { total: entries.length + dayPlaceholders.length, scheduled: entries.filter(item => item.kind === 'scheduled').length, published: entries.filter(item => item.kind === 'published').length, overdue: entries.filter(item => item.overdue).length },
    }
  })
  const all = days.flatMap(day => day.entries)
  return {
    monthKey: normalized,
    year: first.getFullYear(),
    month: first.getMonth() + 1,
    weeks: Array.from({ length: gridLength / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7)),
    counts: {
      scheduled: all.filter(entry => entry.kind === 'scheduled').length,
      published: all.filter(entry => entry.kind === 'published').length,
      overdue: all.filter(entry => entry.overdue).length,
    },
  }
}

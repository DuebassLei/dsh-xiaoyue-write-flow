// 月度产出概览：把排期日历的「排了多少、发了多少」和公众号导出报告的「读了多少、涨了多少粉」拼到同一个月上。
// 阅读数据来自导入的报告，没导过就一律给 null，前端据此显示「导入报告后可看」，不编造数字。
import { parseDay } from './schedule-time.js'

const monthKeyOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

const isoDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export function safeMonthKey(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value ?? '').trim())
  if (match) return `${match[1]}-${match[2]}`
  return monthKeyOf(new Date())
}

export function addMonthKeys(monthKey, amount) {
  const [year, month] = safeMonthKey(monthKey).split('-').map(Number)
  const date = new Date(year, month - 1 + amount, 1)
  return monthKeyOf(date)
}

const dayKeyOf = value => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : isoDate(date)
}

const inMonth = (date, monthKey) => Boolean(date) && date.slice(0, 7) === monthKey

/** 按周分桶：以当月第一个周一所在的那一周为第一桶，跨月边界的日子也归进它所属的那一周。 */
function weekBuckets(monthKey, count) {
  const first = parseDay(`${monthKey}-01`)
  const mondayOffset = (first.getDay() + 6) % 7
  const anchor = new Date(first)
  anchor.setDate(anchor.getDate() - mondayOffset)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(anchor)
    date.setDate(date.getDate() + index * 7)
    return {
      index: index + 1,
      from: isoDate(date),
      to: isoDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 6)),
      scheduled: 0,
      published: 0,
    }
  })
}

/**
 * 月度概览。articles 是本地稿件（含排期和发布标记），insights 是复盘状态（公众号导出报告）。
 * 阅读与涨粉按月份窗口过滤后求和；报告里命中不到当月数据时给 null。
 */
export function buildMonthStats({ articles, insights, monthKey, now = Date.now() }) {
  const key = safeMonthKey(monthKey)
  const monthStart = `${key}-01`
  const [year, month] = key.split('-').map(Number)
  const monthEnd = isoDate(new Date(year, month, 0))
  const today = isoDate(new Date(now))
  const active = (articles ?? []).filter(article => !article.archivedAt)
  const inMonthDates = date => inMonth(date, key)

  const scheduled = active.filter(article => article.scheduledFor && inMonthDates(dayKeyOf(article.scheduledFor)))
  const published = active.filter(article => article.publishedAt && inMonthDates(dayKeyOf(article.publishedAt)))
  const overdue = scheduled.filter(article => {
    const at = new Date(article.scheduledFor)
    return !article.publishedAt && !Number.isNaN(at.getTime()) && at.getTime() < now
  })
  const emptyDays = (() => {
    const total = new Date(year, month, 0).getDate()
    const used = new Set()
    for (const article of active) {
      for (const value of [article.scheduledFor, article.publishedAt]) {
        const date = dayKeyOf(value)
        if (inMonthDates(date)) used.add(date.slice(8, 10))
      }
    }
    return total - used.size
  })()

  const buckets = weekBuckets(key, new Date(year, month, 0).getDate() <= 29 ? 5 : 6)
  for (const article of scheduled) {
    const bucket = buckets.find(item => item.from <= dayKeyOf(article.scheduledFor) && item.to >= dayKeyOf(article.scheduledFor))
    if (bucket) bucket.scheduled += 1
  }
  for (const article of published) {
    const bucket = buckets.find(item => item.from <= dayKeyOf(article.publishedAt) && item.to >= dayKeyOf(article.publishedAt))
    if (bucket) bucket.published += 1
  }

  const tendency = insights?.tendency ?? null
  const growth = insights?.growth ?? null
  const reportArticles = (tendency?.articles ?? []).filter(row => inMonthDates(row.publishedAt))
  const growthDaily = (growth?.daily ?? []).filter(row => inMonthDates(row.date))
  const readsTotal = reportArticles.length ? reportArticles.reduce((sum, row) => sum + (row.reads ?? 0), 0) : null
  const readsAvailable = reportArticles.length > 0
  const netFollows = growth?.daily?.length ? growthDaily.reduce((sum, row) => sum + (row.net ?? 0), 0) : null

  return {
    monthKey: key,
    year,
    month,
    hasReport: Boolean(readsAvailable || growth?.daily?.length),
    reportWindow: tendency?.window ?? null,
    counts: {
      scheduled: scheduled.length,
      published: published.length,
      overdue: overdue.length,
      emptyDays: Math.max(0, emptyDays),
    },
    weeks: buckets.map(bucket => ({ index: bucket.index, from: bucket.from, to: bucket.to, scheduled: bucket.scheduled, published: bucket.published })),
    reads: readsAvailable
      ? { total: readsTotal, count: reportArticles.length, avg: reportArticles.length ? Math.round(readsTotal / reportArticles.length) : 0 }
      : null,
    growth: growth?.daily?.length ? { net: netFollows, days: growthDaily.length } : null,
    articles: reportArticles.map(row => ({ title: row.title, publishedAt: row.publishedAt, reads: row.reads ?? null })).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt)),
  }
}

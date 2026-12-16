// Compare complete calendar-day windows anchored to the recorded publication date.
export function articleWindow(detail, days) {
  if (!detail.publishedAt) return null
  const daily = new Map()
  const conflictDates = new Set()
  for (const row of detail.daily) {
    if (row.channel !== '全部') continue
    const prev = daily.get(row.date)
    if (prev && (prev.reads !== row.reads || prev.shares !== row.shares)) conflictDates.add(row.date)
    else daily.set(row.date, row)
  }
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date(detail.publishedAt + 'T00:00:00Z')
    date.setUTCDate(date.getUTCDate() + index)
    return date.toISOString().slice(0, 10)
  })
  if (dates.some(date => conflictDates.has(date))) return null
  const rows = dates.map(date => daily.get(date))
  if (rows.some(row => row?.reads == null)) return null
  const reads = rows.reduce((sum, row) => sum + row.reads, 0)
  const shares = rows.every(row => row.shares != null) ? rows.reduce((sum, row) => sum + row.shares, 0) : null
  return { reads, shares, shareRate: shares != null && reads > 0 ? shares / reads : null }
}

export function median(values) {
  const sorted = values.filter(value => value != null).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function diagnoseArticle(detail) {
  const metrics = new Map(detail.metrics.map(({ label, value }) => [
    String(label).normalize('NFKC').replace(/\s/g, '').replace(/\([^)]*\)$/, ''), value,
  ]))
  const conversion = new Map(detail.conversion.map(({ label, value }) => [String(label).trim(), value]))
  const delivered = conversion.get('送达人数')
  const opened = conversion.get('公众号消息阅读人数')
  const openRate = Number.isFinite(delivered) && Number.isFinite(opened) && delivered > 0 && opened >= 0 && opened <= delivered ? opened / delivered : null
  const completion = metrics.get('完读率')
  const channels = new Map()
  for (const row of detail.daily) {
    if (row.channel === '全部' || !Number.isFinite(row.reads) || row.reads <= 0) continue
    channels.set(row.channel, (channels.get(row.channel) ?? 0) + row.reads)
  }
  return {
    delivered, opened, openRate,
    completion: Number.isFinite(completion) && completion >= 0 && completion <= 1 ? completion : null,
    duration: metrics.get('平均停留时长'),
    reads: metrics.get('阅读'),
    shares: metrics.get('分享'),
    follows: metrics.get('新增关注'),
    topChannel: [...channels].sort((a, b) => b[1] - a[1])[0],
  }
}

export function compareArticle(detail, details, days) {
  const current = articleWindow(detail, days)
  const seen = new Set([detail.articleKey])
  const peers = []
  if (detail.topic) {
    const recent = [...details].sort((a, b) => b.importedAt.localeCompare(a.importedAt))
    for (const item of recent) {
      if (item.topic !== detail.topic || seen.has(item.articleKey)) continue
      const score = articleWindow(item, days)
      if (!score) continue
      seen.add(item.articleKey)
      peers.push({ item, score })
    }
  }
  const shareRates = peers.map(row => row.score.shareRate).filter(value => value != null)
  return {
    current, peers, shareCount: shareRates.length,
    readsMedian: peers.length >= 3 ? median(peers.map(row => row.score.reads)) : null,
    shareMedian: shareRates.length >= 3 ? median(shareRates) : null,
  }
}

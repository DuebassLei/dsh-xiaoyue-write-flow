// 稿件与收藏经验的轻量引用：纯函数，零 Node 依赖，前后端共用。

export const REFERENCE_STATES = ['pinned', 'hidden', 'removed']

export function referenceKey(draftId, lessonId) {
  if (![draftId, lessonId].every(x => typeof x === 'string' && x.trim())) {
    throw new TypeError('缺少稿件或收藏')
  }
  return JSON.stringify([draftId, lessonId])
}

export function targetDrafts(rows, sourceId = null) {
  return (Array.isArray(rows) ? rows : [])
    .filter(d => d?.id && d.id !== sourceId && !d.publishedAt && !d.archived && !d.matchedKey)
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id))
}

export function normalizeReviewTopic(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 40)
}

export function seedText(current, incoming, choice) {
  if (choice !== 'append') return current
  return current ? `${current}\n\n${incoming}` : incoming
}

export function composeReviewSeed({ action = '', quote = '', includeQuote = true, prefix = '按复盘里记下的改法调整本篇：' } = {}) {
  const cleanAction = String(action ?? '').trim()
  const cleanQuote = includeQuote ? String(quote ?? '').trim() : ''
  const head = cleanAction ? `${prefix}${cleanAction}` : ''
  if (!cleanQuote) return head
  const refLine = `参考写法原句：「${cleanQuote}」（仅参考表达方式，沿用本篇真实事实和口吻，不得搬用原句里的数字或案例）`
  return head ? `${head}\n${refLine}` : refLine
}

export function suggestLessons(rows, part, topic = '', excluded = new Set()) {
  const cleanPart = typeof part === 'string' ? part.trim() : ''
  if (!cleanPart || cleanPart === '通用') return []
  const cleanTopic = normalizeReviewTopic(topic)
  const blocked = excluded instanceof Set ? excluded : new Set(excluded ?? [])
  const match = x => Number(Boolean(cleanTopic) && normalizeReviewTopic(x?.topic) === cleanTopic)
  const sorted = (Array.isArray(rows) ? rows : [])
    .filter(x => x && typeof x === 'object' && x.id && x.part === cleanPart && !blocked.has(x.id))
    .sort((a, b) => (
      match(b) - match(a)
      || String(b.savedAt ?? '').localeCompare(String(a.savedAt ?? ''))
      || String(a.id).localeCompare(String(b.id))
    ))
  const seen = new Set()
  const out = []
  for (const item of sorted) {
    const dedupeKey = JSON.stringify([String(item.key ?? ''), String(item.quote || item.text || '').trim()])
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    out.push(item)
    if (out.length >= 2) break
  }
  return out
}

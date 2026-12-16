// 稿面原稿关联选择器纯模型：标题去转义与副本折叠、相似度与日期智能排序、关键词高亮分片。
import { cleanDisplayTitle } from '../src/article.js'
import { targetDrafts } from '../src/review-growth/references.js'

const COPY_SUFFIX_RE = /(?:\s*[（(]副本(?:\s*\d+)?[)）])+$/u
const SINGLE_COPY_RE = /[（(]副本(?:\s*\d+)?[)）]/gu
const NORM_RE = /[\s\p{P}\p{S}]+/gu

export function parseDraftTitle(rawTitle) {
  const cleaned = cleanDisplayTitle(String(rawTitle ?? '')).replace(/\s+/g, ' ').trim() || '未命名文章'
  const match = COPY_SUFFIX_RE.exec(cleaned)
  if (!match) return { display: cleaned, copies: 0 }
  const display = cleaned.slice(0, match.index).trim() || cleaned
  const copies = match[0].match(SINGLE_COPY_RE)?.length ?? 1
  return { display, copies }
}

function compact(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(NORM_RE, '')
}

function bigrams(text) {
  const out = new Set()
  if (text.length < 2) {
    if (text) out.add(text)
    return out
  }
  for (let i = 0; i < text.length - 1; i++) out.add(text.slice(i, i + 2))
  return out
}

function titleSimilarity(a, b) {
  const ca = compact(a)
  const cb = compact(b)
  if (!ca || !cb) return { score: 0, exact: false }
  if (ca === cb) return { score: 1, exact: true }
  if (ca.length >= 4 && cb.length >= 4 && (ca.includes(cb) || cb.includes(ca))) {
    const ratio = Math.min(ca.length, cb.length) / Math.max(ca.length, cb.length)
    return { score: 0.65 + ratio * 0.3, exact: false }
  }
  const sa = bigrams(ca)
  const sb = bigrams(cb)
  let shared = 0
  for (const g of sa) if (sb.has(g)) shared++
  return { score: (2 * shared) / (sa.size + sb.size), exact: false }
}

function dayDiff(isoA, isoB) {
  const a = String(isoA ?? '').slice(0, 10)
  const b = String(isoB ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null
  const diff = Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z'))
  return Number.isFinite(diff) ? Math.round(diff / 86400000) : null
}

function dateValue(draft) {
  return String(draft?.publishedAt || draft?.updatedAt || '')
}

export function formatShortDate(iso) {
  const s = String(iso ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''
  return `${s.slice(5, 7)}/${s.slice(8, 10)}`
}

export function formatChars(chars) {
  if (typeof chars !== 'number' || !Number.isFinite(chars)) return ''
  if (chars <= 0) return '空稿'
  return `${chars.toLocaleString('zh-CN')} 字`
}

export function highlightParts(text, query) {
  const source = String(text ?? '')
  const terms = String(query ?? '').trim().split(/\s+/).filter(Boolean)
  if (!source || !terms.length) return [{ text: source, hit: false }]
  const escaped = [...new Set(terms)].sort((a, b) => b.length - a.length)
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = []
  let last = 0
  for (const m of source.matchAll(re)) {
    if (m.index > last) parts.push({ text: source.slice(last, m.index), hit: false })
    parts.push({ text: m[0], hit: true })
    last = m.index + m[0].length
  }
  if (last < source.length) parts.push({ text: source.slice(last), hit: false })
  return parts.length ? parts : [{ text: source, hit: false }]
}

export function rankDraftsForRow(drafts, row, query = '') {
  const targetTitle = parseDraftTitle(row?.title).display
  const terms = String(query ?? '').normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
  const list = (drafts ?? []).map(draft => {
    const { display, copies } = parseDraftTitle(draft.title)
    const excerpt = String(draft.excerpt ?? '').trim()
    const isCurrent = Boolean(row?.articleId && draft.id === row.articleId)
    const boundElsewhere = Boolean(draft.matchedKey && draft.matchedKey !== row?.key)
    const chars = typeof draft.chars === 'number' ? draft.chars : null
    const { score: sim, exact } = titleSimilarity(targetTitle, display)
    const diff = dayDiff(draft.publishedAt || draft.updatedAt, row?.publishedAt)

    let score = sim * 100
    let reason = exact ? '同名稿件' : sim >= 0.34 ? '标题相近' : ''
    if (diff != null && diff <= 3) {
      score += 22
      if (!reason) reason = '日期相近'
    } else if (diff != null && diff <= 14) {
      score += 9
    }
    if (chars === 0) score -= 24
    if (copies > 0) score -= Math.min(18, 6 + copies)
    if (boundElsewhere) score -= 18
    if (draft.archived) score -= 14

    return {
      draft,
      id: draft.id,
      display,
      copies,
      excerpt,
      chars,
      dateLabel: formatShortDate(draft.publishedAt || draft.updatedAt),
      sortDate: dateValue(draft),
      isCurrent,
      boundElsewhere,
      archived: Boolean(draft.archived),
      score,
      sim,
      reason,
    }
  })

  if (terms.length) {
    const filtered = list.filter(item => {
      const hay = `${item.display} ${item.excerpt} ${item.sortDate}`.normalize('NFKC').toLowerCase()
      return terms.every(term => hay.includes(term))
    }).sort((a, b) =>
      (b.isCurrent - a.isCurrent)
      || (b.score - a.score)
      || b.sortDate.localeCompare(a.sortDate)
      || a.display.localeCompare(b.display, 'zh-CN')
    )
    return { recommended: [], others: filtered, all: filtered }
  }

  const recommended = list
    .filter(item => !item.isCurrent && !item.archived && (item.sim >= 0.34 || item.score >= 22))
    .sort((a, b) => (b.score - a.score) || b.sortDate.localeCompare(a.sortDate))
    .slice(0, 3)
  const recIds = new Set(recommended.map(item => item.id))
  const others = list
    .filter(item => !recIds.has(item.id))
    .sort((a, b) =>
      (b.isCurrent - a.isCurrent)
      || (a.archived - b.archived)
      || (a.boundElsewhere - b.boundElsewhere)
      || b.sortDate.localeCompare(a.sortDate)
      || a.display.localeCompare(b.display, 'zh-CN')
    )
  return { recommended, others, all: [...recommended, ...others] }
}

export function rankTargetDrafts(drafts, { sourceId = null, pinnedDraftIds = null, query = '' } = {}) {
  const pinnedSet = pinnedDraftIds instanceof Set ? pinnedDraftIds : new Set(pinnedDraftIds ?? [])
  const terms = String(query ?? '').normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
  const eligible = targetDrafts(drafts, sourceId).map(draft => {
    const { display, copies } = parseDraftTitle(draft.title)
    const excerpt = String(draft.excerpt ?? '').trim()
    const chars = typeof draft.chars === 'number' ? draft.chars : null
    const isPinned = pinnedSet.has(draft.id)
    return {
      draft,
      id: draft.id,
      display,
      copies,
      excerpt,
      chars,
      dateLabel: formatShortDate(draft.updatedAt),
      sortDate: dateValue(draft),
      isCurrent: isPinned,
      boundElsewhere: false,
      archived: false,
      score: 0,
      sim: 0,
      reason: isPinned ? '已带入本篇' : '',
    }
  })
  const filtered = terms.length
    ? eligible.filter(item => {
      const hay = `${item.display} ${item.excerpt} ${item.sortDate}`.normalize('NFKC').toLowerCase()
      return terms.every(term => hay.includes(term))
    })
    : eligible
  return { recommended: [], others: filtered, all: filtered }
}

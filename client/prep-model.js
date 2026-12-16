// 备稿模块的纯函数汇总、倒计时与快捷键判定（零外部依赖，便于单测）。
import { dayKey, parseDay } from '../src/schedule-time.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SETTLED_AFTER_MS = 30 * DAY_MS
const SETTLED_COLLAPSE_THRESHOLD = 12
const MAX_CAPSULES = 4

function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
}

function parseQueryTerms(query) {
  return normalizeText(query).trim().split(/\s+/).filter(Boolean)
}

function compareDesc(a, b) {
  return String(b ?? '').localeCompare(String(a ?? ''))
}

function sortBagNotes(notes) {
  return [...notes].sort((a, b) => {
    const pinDiff = Number(Boolean(b?.pinned)) - Number(Boolean(a?.pinned))
    if (pinDiff !== 0) return pinDiff
    return compareDesc(a?.createdAt, b?.createdAt)
  })
}

function sortActiveBags(bags) {
  return [...bags].sort((a, b) => {
    const aDate = formatDueCountdown(a?.targetDate).label ? String(a.targetDate) : ''
    const bDate = formatDueCountdown(b?.targetDate).label ? String(b.targetDate) : ''
    if (aDate !== bDate) {
      if (!aDate) return 1
      if (!bDate) return -1
      return aDate.localeCompare(bDate)
    }

    const aSponsored = a?.type === 'sponsored' ? 1 : 0
    const bSponsored = b?.type === 'sponsored' ? 1 : 0
    if (aSponsored !== bSponsored) return bSponsored - aSponsored

    const updatedCmp = compareDesc(a?.updatedAt, b?.updatedAt)
    if (updatedCmp !== 0) return updatedCmp
    return compareDesc(a?.createdAt, b?.createdAt)
  })
}

function bagMatchesTerms(bag, bagNotes, terms) {
  if (!terms.length) return true
  const brief = bag?.brief ?? {}
  const haystack = normalizeText([
    bag?.title,
    brief.partner,
    brief.sellingPoints,
    ...(Array.isArray(brief.mustInclude) ? brief.mustInclude : []),
    ...(Array.isArray(brief.taboo) ? brief.taboo : []),
    ...bagNotes.map(n => n?.text),
    ...bagNotes.map(n => n?.link?.url),
    ...bagNotes.map(n => n?.link?.host),
    ...bagNotes.map(n => n?.image?.name),
  ].filter(Boolean).join(' '))
  return terms.every(term => haystack.includes(term))
}

function noteMatchesTerms(note, terms) {
  if (!terms.length) return true
  const haystack = normalizeText([
    note?.text,
    note?.link?.url,
    note?.link?.host,
    note?.image?.name,
  ].filter(Boolean).join(' '))
  return terms.every(term => haystack.includes(term))
}

/**
 * 汇总备稿页所需的袋子分组、定向投递胶囊、自由纸条（活跃/沉淀）与计数。
 * @param {{ bags?: Array<object>, notes?: Array<object> } | null | undefined} prep
 * @param {{ query?: string, noteFilter?: 'all' | 'link' | 'image' | 'text', now?: number | Date }} [options]
 */
export function summarizePrep(prep, { query = '', noteFilter = 'all', now = Date.now() } = {}) {
  const bags = Array.isArray(prep?.bags) ? prep.bags : []
  const notes = Array.isArray(prep?.notes) ? prep.notes : []
  const nowMs = now instanceof Date ? now.getTime() : Number(now)
  const terms = parseQueryTerms(query)
  const hasQuery = terms.length > 0

  const notesByBag = new Map()
  const rawFreeNotes = []
  for (const note of notes) {
    if (!note) continue
    if (note.bagId) {
      let list = notesByBag.get(note.bagId)
      if (!list) {
        list = []
        notesByBag.set(note.bagId, list)
      }
      list.push(note)
    } else {
      rawFreeNotes.push(note)
    }
  }

  const enrichBag = bag => {
    const bagNotes = sortBagNotes(notesByBag.get(bag.id) ?? [])
    return {
      ...bag,
      notes: bagNotes,
      noteCount: bagNotes.length,
      includedCount: bagNotes.filter(n => n.included !== false).length,
    }
  }

  const allActiveBags = sortActiveBags(bags.filter(b => b && !b.archivedAt && !b.articleId).map(enrichBag))
  const allPromotedBags = bags
    .filter(b => b && !b.archivedAt && Boolean(b.articleId))
    .map(enrichBag)
    .sort((a, b) => compareDesc(a.promotedAt || a.updatedAt, b.promotedAt || b.updatedAt))
  const allArchivedBags = bags
    .filter(b => b && Boolean(b.archivedAt))
    .map(enrichBag)
    .sort((a, b) => compareDesc(a.archivedAt || a.updatedAt, b.archivedAt || b.updatedAt))

  const capsules = allActiveBags.slice(0, MAX_CAPSULES)

  const counts = {
    sponsored: allActiveBags.filter(b => b.type === 'sponsored').length,
    topics: allActiveBags.filter(b => b.type !== 'sponsored').length,
    activeBags: allActiveBags.length,
    promotedBags: allPromotedBags.length,
    archivedBags: allArchivedBags.length,
    freeNotes: rawFreeNotes.length,
    totalNotes: notes.length,
  }

  const activeBags = hasQuery
    ? allActiveBags.filter(b => bagMatchesTerms(b, b.notes, terms))
    : allActiveBags
  const promotedBags = hasQuery
    ? allPromotedBags.filter(b => bagMatchesTerms(b, b.notes, terms))
    : allPromotedBags
  const archivedBags = hasQuery
    ? allArchivedBags.filter(b => bagMatchesTerms(b, b.notes, terms))
    : allArchivedBags

  const filteredFreeNotes = [...rawFreeNotes]
    .sort((a, b) => compareDesc(a.updatedAt || a.createdAt, b.updatedAt || b.createdAt))
    .filter(note => {
      if (noteFilter && noteFilter !== 'all' && note.kind !== noteFilter) return false
      return noteMatchesTerms(note, terms)
    })

  const freshFreeNotes = []
  const settledFreeNotes = []
  for (const note of filteredFreeNotes) {
    const ts = Date.parse(note.updatedAt || note.createdAt || '')
    const isSettled = Number.isFinite(ts) && Number.isFinite(nowMs) && (nowMs - ts) > SETTLED_AFTER_MS
    if (isSettled) settledFreeNotes.push(note)
    else freshFreeNotes.push(note)
  }

  return {
    counts,
    activeBags,
    promotedBags,
    archivedBags,
    capsules,
    freshFreeNotes,
    settledFreeNotes,
    collapseSettled: !hasQuery && settledFreeNotes.length > SETTLED_COLLAPSE_THRESHOLD,
    hasQuery,
  }
}

/**
 * 格式化选题/商单袋的目标日倒计时。
 * @param {string | null | undefined} targetDate 'YYYY-MM-DD'
 * @param {number | Date} [now]
 * @returns {{ label: string, urgent: boolean, overdue: boolean }}
 */
export function formatDueCountdown(targetDate, now = Date.now()) {
  if (!targetDate) return { label: '', urgent: false, overdue: false }
  let target
  let today
  try {
    target = parseDay(targetDate)
    const nowDate = now instanceof Date ? now : new Date(now)
    today = parseDay(dayKey(nowDate))
  } catch {
    return { label: '', urgent: false, overdue: false }
  }
  const diffDays = Math.round((target.getTime() - today.getTime()) / DAY_MS)
  if (diffDays < 0) return { label: '已过目标日', urgent: true, overdue: true }
  if (diffDays === 0) return { label: '今天到期', urgent: true, overdue: false }
  return {
    label: `剩 ${diffDays} 天`,
    urgent: diffDays <= 3,
    overdue: false,
  }
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export { formatMastheadDate as prepDateline } from './ui-skin.js'

/**
 * 袋子交稿日的展示信息。
 * @returns {{ primary: string, date: string, tone: 'bad'|'strong'|'normal'|'muted' }}
 */
export function bagDue(targetDate, now = Date.now()) {
  const none = { primary: '没定日子', date: '', tone: 'muted' }
  if (!formatDueCountdown(targetDate, now).label) return none
  const target = parseDay(targetDate)
  const nowDate = now instanceof Date ? now : new Date(now)
  const diff = Math.round((target.getTime() - parseDay(dayKey(nowDate)).getTime()) / DAY_MS)
  const date = `${String(target.getMonth() + 1).padStart(2, '0')}/${String(target.getDate()).padStart(2, '0')} ${WEEKDAYS[target.getDay()]}`
  if (diff < 0) return { primary: '已过期', date, tone: 'bad' }
  if (diff === 0) return { primary: '今天交', date, tone: 'bad' }
  return { primary: `剩 ${diff} 天`, date, tone: diff <= 3 ? 'strong' : 'normal' }
}

function bagClock(targetDate, now) {
  if (!formatDueCountdown(targetDate, now).label) return null
  const target = parseDay(targetDate)
  const nowDate = now instanceof Date ? now : new Date(now)
  return {
    key: String(targetDate),
    day: String(target.getDate()).padStart(2, '0'),
    month: `${target.getMonth() + 1}月`,
    weekday: WEEKDAYS[target.getDay()],
    diff: Math.round((target.getTime() - parseDay(dayKey(nowDate)).getTime()) / DAY_MS),
  }
}

/**
 * 交稿时刻表：把已按交稿日排好的活跃袋子排成行。
 * 同一天只在第一行写日期，月份只在换月时写；逾期与未逾期之间插一条「今天」分隔线。
 * @returns {{ rows: Array<{ bag: object, clock: object | null, label: string, tone: 'bad'|'strong'|'normal'|'muted', showDate: boolean, showMonth: boolean }>, todayIndex: number }}
 */
export function bagTimetable(bags, now = Date.now()) {
  const list = Array.isArray(bags) ? bags : []
  let prevKey = null
  let lastMonth = ''
  const rows = list.map(bag => {
    const clock = bagClock(bag?.targetDate, now)
    const key = clock ? clock.key : '-'
    const showDate = key !== prevKey
    prevKey = key
    const showMonth = Boolean(clock && showDate && clock.month !== lastMonth)
    if (clock && showDate) lastMonth = clock.month
    if (!clock) return { bag, clock, label: '', tone: 'muted', showDate, showMonth }
    const { diff } = clock
    if (diff < 0) return { bag, clock, label: `逾期 ${-diff} 天`, tone: 'bad', showDate, showMonth }
    if (diff === 0) return { bag, clock, label: '今天交', tone: 'bad', showDate, showMonth }
    return { bag, clock, label: `剩 ${diff} 天`, tone: diff <= 3 ? 'strong' : 'normal', showDate, showMonth }
  })
  const firstOpen = rows.findIndex(row => !row.clock || row.clock.diff >= 0)
  return { rows, todayIndex: firstOpen > 0 ? firstOpen : -1 }
}

/** ISO 时间转 '12/06'，坏值返回空串。 */
export function prepShortDate(iso) {
  const ts = Date.parse(String(iso ?? ''))
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

/** 要点卡四项都空才算空。 */
export function briefEmpty(brief) {
  const text = v => String(v ?? '').trim()
  const list = v => Array.isArray(v) && v.length > 0
  return !text(brief?.partner) && !text(brief?.sellingPoints) && !list(brief?.mustInclude) && !list(brief?.taboo)
}

// 截图文件名多是 library-0de5339e、Screenshot 2026-… 这类机器名，展示时换成人话。
function imageNoteLabel(name) {
  const base = String(name ?? '').trim().replace(/\.[a-z0-9]{2,5}$/i, '')
  if (!base) return '一张截图'
  if (/(^|[-_ ])[0-9a-f]{6,}$/i.test(base) || /^(image|img|screenshot|screen shot|截屏|屏幕截图|剪贴板)/i.test(base)) return '一张截图'
  return `截图 · ${base}`
}

/** 袋子卡片上的一句摘要；bag 是 summarizePrep 输出的活跃袋（notes 已排序）。 */
export function bagSnippet(bag) {
  if (bag?.type === 'sponsored') {
    if (briefEmpty(bag.brief)) return { text: '要点卡还空着：合作方、卖点、必带信息都没填', bad: true }
    const points = String(bag.brief?.sellingPoints ?? '').trim()
    return { text: points || '还没写卖点', bad: false }
  }
  const first = Array.isArray(bag?.notes) ? bag.notes[0] : null
  if (!first) return { text: '还没有料，点开加一条，或把右边的纸条拖进来。', bad: false }
  const text = String(first.text || first.link?.url || '').trim()
  if (first.kind === 'image' && !text) return { text: imageNoteLabel(first.image?.name), bad: false }
  return { text: text || '（空纸条）', bad: false }
}

/**
 * 备稿页顶部两行概况。
 * @param {ReturnType<typeof summarizePrep>} summary 不带 query 的汇总
 */
export function prepOverview(summary, now = Date.now()) {
  const bags = summary?.activeBags ?? []
  const noteCount = summary?.counts?.freeNotes ?? 0
  const notesClause = noteCount > 0 ? `${noteCount} 张纸条还没归袋` : ''
  const short = t => (t.length > 16 ? `${t.slice(0, 16)}…` : t)

  const groups = { overdue: [], today: [], soon: [] }
  for (const bag of bags) {
    const { primary } = bagDue(bag.targetDate, now)
    if (primary === '已过期') groups.overdue.push({ bag })
    else if (primary === '今天交') groups.today.push({ bag })
    else if (/^剩 [123] 天$/.test(primary)) groups.soon.push({ bag, days: primary.match(/\d+/)[0] })
  }
  const line = kind => {
    const list = groups[kind]
    const name = short(list[0].bag.title || '')
    if (list.length > 1 && kind !== 'soon') {
      return `${name}等 ${list.length} 袋${kind === 'overdue' ? '已经过了交稿日' : '今天交'}。`
    }
    if (kind === 'overdue') return `${name}已经过了交稿日。`
    if (kind === 'soon') return `${name}还剩 ${list[0].days} 天交。`
    const emptyCard = list[0].bag.type === 'sponsored' && briefEmpty(list[0].bag.brief)
    return `${name}今天交${emptyCard ? '，要点卡还空着' : ''}。`
  }

  const kinds = ['overdue', 'today', 'soon'].filter(k => groups[k].length > 0)
  if (kinds.length) {
    const pairsToday = kinds[0] === 'overdue' && groups.today.length > 0
    const named = (kinds[0] === 'soon' ? 1 : groups[kinds[0]].length) + (pairsToday ? groups.today.length : 0)
    const rest = bags.length - named
    const tail = [rest > 0 ? `另有 ${rest} 袋在攒料` : '', notesClause].filter(Boolean).join('，')
    return {
      first: line(kinds[0]),
      second: (pairsToday ? line('today') : '') + (tail ? `${tail}。` : ''),
    }
  }
  if (bags.length) return { first: `有 ${bags.length} 袋在攒料。`, second: notesClause ? `${notesClause}。` : '' }
  if (noteCount) return { first: `${notesClause}。`, second: '' }
  return { first: '备稿桌还是空的。', second: '记一句灵感，或新建一个选题。' }
}

/**
 * 判定全站速记快捷键：
 * - macOS: ⌘J 或 Alt+Shift+J
 * - Windows / Linux: Alt+Shift+J（永不响应 Ctrl+J，避开浏览器下载页）
 */
export function isQuickCaptureShortcut(event, platform) {
  if (!event || event.isComposing) return false
  const key = String(event.key ?? '').toLowerCase()
  const isJ = key === 'j' || event.code === 'KeyJ'
  if (!isJ) return false
  if (event.ctrlKey) return false

  if (event.altKey && event.shiftKey && !event.metaKey) return true

  const rawPlatform = platform !== undefined
    ? platform
    : (typeof navigator !== 'undefined'
      ? (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '')
      : '')
  const isMac = /mac|iphone|ipad|ipod|darwin/i.test(String(rawPlatform))
  if (isMac && event.metaKey && !event.altKey && !event.shiftKey) return true

  return false
}

/** 焦点守卫：判定事件目标是否位于可编辑元素内。 */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false
  if (target.nodeType === 3) return isEditableTarget(target.parentElement)
  const tag = String(target.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable === true) return true
  const ce = typeof target.getAttribute === 'function'
    ? target.getAttribute('contenteditable')
    : target.contentEditable
  if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true
  if (typeof target.closest === 'function') {
    if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) {
      return true
    }
  }
  return false
}

// 链接纸条的正文去掉原链接（底行已显示 host）；只剩链接时仍显示链接。仅用于展示。
export function noteDisplayText(note) {
  const text = note?.text ?? ''
  const url = note?.kind === 'link' ? note.link?.url : ''
  if (!url || !text.includes(url)) return text
  return text.split(url).join(' ').replace(/[ \t]{2,}/g, ' ').trim() || url
}

const SELLING_BULLET_RE = /^(?:[-*•·▪▸]|(?:\d{1,2}[.、)）])|[一二三四五六七八九十]+[、.])[ \t]*/
const SELLING_HEADING_RE = /^([^\n：:]{1,24})[：:]\s*([\s\S]+)$/

/**
 * 将 AI 提炼出的核心卖点纯文本拆分为结构化展示条（仅用于预览排版，不改写原始落盘文本）。
 * @param {string} raw
 * @returns {Array<{ heading: string, body: string }>}
 */
export function parseSellingPointBlocks(raw) {
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []

  let chunks = normalized.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
  if (chunks.length === 1 && chunks[0].includes('\n')) {
    chunks = chunks[0].split(/\n+/).map(s => s.trim()).filter(Boolean)
  }

  return chunks.map(chunk => {
    const stripped = chunk.replace(SELLING_BULLET_RE, '').trim() || chunk
    const match = SELLING_HEADING_RE.exec(stripped)
    if (match) {
      const heading = match[1].trim()
      const body = match[2].trim()
      const looksLikeUrl = /^(?:https?|ftp|mailto)$/i.test(heading) || body.startsWith('//')
      const hasSentenceBreak = /[。！？；，,]/.test(heading)
      if (heading && body && !looksLikeUrl && !hasSentenceBreak) {
        return { heading, body }
      }
    }
    return { heading: '', body: stripped }
  })
}

/**
 * 汇总甲方提炼结果的各块计数，用于核对弹层眉栏摘要。
 * @param {{ sellingPoints?: string, mustInclude?: string[], taboo?: string[] } | null | undefined} preview
 */
export function summarizeExtractedBrief(preview) {
  const points = parseSellingPointBlocks(preview?.sellingPoints)
  const mustInclude = Array.isArray(preview?.mustInclude) ? preview.mustInclude.filter(Boolean) : []
  const taboo = Array.isArray(preview?.taboo) ? preview.taboo.filter(Boolean) : []
  const parts = []
  if (points.length) parts.push(`${points.length} 条卖点`)
  if (mustInclude.length) parts.push(`${mustInclude.length} 项必带`)
  if (taboo.length) parts.push(`${taboo.length} 条红线`)
  return {
    points,
    mustInclude,
    taboo,
    parts,
  }
}

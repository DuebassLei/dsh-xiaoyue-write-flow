// 稿面首页「今日台」的纯函数模型：把排期、质检、备稿、复盘四处的待办收成一个有序列表。
import { formatMastheadDate } from './ui-skin.js'
import { dayKey } from '../src/schedule-time.js'
import { evaluateExperimentProgress } from '../src/review-growth/progress.js'
import { draftFamilyKey, isDraftReady } from './draft-home-model.js'

export const TODAY_LIMIT = 6

/** 把不需要先发请求的动作转成 setState 补丁；bag、quality 由组件另行处理，返回 null。 */
export function todayJump(action) {
  if (action?.type === 'schedule') return { module: 'schedule', scheduleLocateId: action.draftId ?? null }
  if (action?.type === 'prep-note') return { module: 'prep', activeBagId: null, prepLocateNoteId: action.noteId ?? null }
  if (action?.type === 'insights') return { module: 'insights', insightsOpen: null }
  if (action?.type === 'insights-detail') {
    return { module: 'insights', insightsOpen: { key: action.key, section: 'score', experiment: action.experimentId ?? null } }
  }
  return null
}

const DAY_MS = 86400000
const BAG_WINDOW_DAYS = 3
const DATA_MIN_DAYS = 7
const DATA_MAX_DAYS = 30
const pad = value => String(value).padStart(2, '0')
const time = value => (value ? Date.parse(value) : Number.NaN)

/** 'YYYY-MM-DD' 的本地零点；格式不对或日期不存在时返回 NaN。 */
function localDay(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''))
  if (!match) return Number.NaN
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return dayKey(date) === match[0] ? date.getTime() : Number.NaN
}

function bagNote(days, sponsored) {
  const text = days < 0 ? `目标日已过 ${-days} 天` : days === 0 ? '目标日就是今天' : `还有 ${days} 天到目标日`
  return sponsored ? `商单 · ${text}` : text
}

/**
 * 汇总今日台条目。优先级：过点 → 今日要发 → 备稿临期 → 标红 → 就绪未排期 → 待导数据 → 尝试待结论。
 * 复盘视图为空或缺字段时，只是没有后两类。
 * @param {{ articles?: Array<object>, placeholders?: Array<object>, insights?: object | null, now?: number }} input
 * @returns {Array<{ id: string, kind: string, label: string, title: string, note: string, time?: string, action: object }>}
 */
function collectToday({ articles, placeholders, insights = null, now = Date.now() } = {}, { individualReady = false } = {}) {
  const active = (Array.isArray(articles) ? articles : []).filter(draft => draft && !draft.archivedAt)
  const open = active.filter(draft => !draft.publishedAt)
  const todayKey = dayKey(new Date(now))
  const todayStart = localDay(todayKey)
  const all = []

  const scheduled = open
    .map(draft => ({ draft, at: time(draft.scheduledFor) }))
    .filter(row => Number.isFinite(row.at))
    .sort((a, b) => a.at - b.at)
  for (const { draft, at } of scheduled) {
    if (at >= now) continue
    all.push({ id: `overdue:${draft.id}`, kind: 'overdue', label: '过点待确认', title: draft.title, scheduledFor: draft.scheduledFor, note: '已过点，等你确认是否发出', action: { type: 'schedule', draftId: draft.id } })
  }
  for (const { draft, at } of scheduled) {
    const date = new Date(at)
    if (at < now || dayKey(date) !== todayKey) continue
    all.push({ id: `today:${draft.id}`, kind: 'today', label: '今日要发', title: draft.title, time: `${pad(date.getHours())}:${pad(date.getMinutes())}`, note: `今天 ${pad(date.getHours())}:${pad(date.getMinutes())} 发`, action: { type: 'schedule', draftId: draft.id } })
  }

  const bags = (Array.isArray(placeholders) ? placeholders : [])
    .map(bag => ({ bag, days: Math.round((localDay(bag?.targetDate) - todayStart) / DAY_MS) }))
    .filter(row => Number.isFinite(row.days) && row.days <= BAG_WINDOW_DAYS)
    .sort((a, b) => a.days - b.days)
  for (const { bag, days } of bags) {
    all.push({ id: `bag-due:${bag.id}`, kind: 'bag-due', label: '备稿临期', title: bag.title, days, sponsored: bag.type === 'sponsored', note: bagNote(days, bag.type === 'sponsored'), action: { type: 'bag', bagId: bag.id } })
  }

  const flagged = open.filter(draft => (draft.review ?? 0) > 0).sort((a, b) => b.review - a.review)
  for (const draft of flagged) {
    all.push({ id: `review:${draft.id}`, kind: 'review', label: '标红待处理', title: draft.title, flagged: draft.review, scheduledFor: draft.scheduledFor, updatedAt: draft.updatedAt, note: `${draft.review} 段标红待处理`, action: { type: 'quality', draftId: draft.id } })
  }

  const ready = open.filter(draft => !draft.scheduledFor && isDraftReady(draft))
  if (individualReady) {
    for (const draft of ready) {
      all.push({ id: `ready:${draft.id}`, kind: 'ready', label: '就绪未排期', title: draft.title, note: '还没排期', action: { type: 'schedule', draftId: draft.id } })
    }
  } else if (ready.length) {
    all.push({ id: 'ready', kind: 'ready', label: '就绪未排期', title: ready.length === 1 ? ready[0].title : `${ready.length} 篇已就绪`, note: '还没排期', action: { type: 'schedule' } })
  }

  const rows = Array.isArray(insights?.articles) ? insights.articles : []
  const details = Array.isArray(insights?.details) ? insights.details : []
  const experiments = Array.isArray(insights?.experiments) ? insights.experiments : []

  // 只催趋势表里认得的稿件：标题没对上时用户无从补齐，宁可漏报。
  const known = new Set(rows.map(row => row?.articleId).filter(Boolean))
  const detailed = new Set(details.map(item => item?.draftId).filter(Boolean))
  const stale = active
    .map(draft => ({ draft, at: time(draft.publishedAt) }))
    .filter(({ draft, at }) => Number.isFinite(at) && now - at >= DATA_MIN_DAYS * DAY_MS && now - at <= DATA_MAX_DAYS * DAY_MS
      && known.has(draft.id) && !detailed.has(draft.id))
    .sort((a, b) => a.at - b.at)
  for (const { draft } of stale) {
    all.push({ id: `needs-data:${draft.id}`, kind: 'needs-data', label: '待导数据', title: draft.title, publishedAt: draft.publishedAt, note: '发布满 7 天，还没导入单篇明细', action: { type: 'insights' } })
  }

  // 与复盘页共用同一进度状态机：仅 code === 'ready'（已采用 + 已发表 + 口径可比 + 未下结论）才进入今日台。
  const draftCatalog = Array.isArray(insights?.drafts)
    ? insights.drafts
    : active.length ? active : null
  for (const item of experiments) {
    if (!item || typeof item !== 'object') continue
    const progress = evaluateExperimentProgress({ experiment: item, details, drafts: draftCatalog })
    if (progress.code !== 'ready') continue
    const sourceKey = progress.source?.key ?? null
    all.push({
      id: `experiment:${item.id}`,
      kind: 'experiment',
      label: '尝试待结论',
      title: item.action,
      note: '新稿数据齐了，可以下结论',
      action: { type: 'insights-detail', key: sourceKey, experimentId: item.id },
    })
  }

  return all
}

export function buildToday(input) {
  const all = collectToday(input)
  return { items: all.slice(0, TODAY_LIMIT), total: all.length }
}

/** 左栏只放决定处理顺序的信息。过点稿保留原排期，包括同名的每一份。 */
export function proofMetric(item, now) {
  if (item.kind === 'review') return `${item.flagged} 段标红`
  if (item.kind === 'bag-due') {
    if (item.days < 0) return `已过 ${-item.days} 天`
    return item.days === 0 ? '今天到期' : `还剩 ${item.days} 天`
  }
  if (item.kind === 'today') return `今天 ${item.time}`
  if (item.kind === 'overdue' || item.kind === 'needs-data') {
    const date = new Date(item.scheduledFor ?? item.publishedAt)
    const year = date.getFullYear() === new Date(now).getFullYear() ? '' : `${date.getFullYear()}/`
    const day = `${year}${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
    return item.kind === 'overdue' ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : `${day} 发布`
  }
  return item.kind === 'ready' ? '已就绪' : '数据已齐'
}

function distinguishReviews(entries, now) {
  const byTitle = new Map()
  for (const entry of entries) {
    const key = draftFamilyKey(entry.title)
    if (!byTitle.has(key)) byTitle.set(key, [])
    byTitle.get(key).push(entry)
  }
  for (const versions of byTitle.values()) {
    if (versions.length < 2) continue
    const labels = versions.map(item => {
      const scheduled = Number.isFinite(time(item.scheduledFor))
      const value = scheduled ? item.scheduledFor : item.updatedAt
      if (!Number.isFinite(time(value))) return ''
      const date = new Date(value)
      const year = date.getFullYear() === new Date(now).getFullYear() ? '' : `${date.getFullYear()}/`
      return `${scheduled ? '排期' : '修改'} ${year}${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    })
    const unique = new Set(labels).size === versions.length
    versions.forEach((entry, index) => {
      entry.variant = unique && labels[index] ? labels[index] : [labels[index], `同名稿 ${index + 1}`].filter(Boolean).join(' · ')
    })
  }
}

const PROOF_BUCKETS = [
  ['overdue', 'warn', '篇过了发出时间，等你确认'],
  ['today', 'calm', '篇今天要发'],
  ['review', 'warn', '篇标红待处理'],
  ['bag-due', 'warn', '份备稿临期'],
  ['ready', 'calm', '篇就绪未排期'],
  ['needs-data', 'calm', '篇待导数据'],
  ['experiment', 'calm', '项尝试待结论'],
]

export function summarizeTodayProof(input) {
  const all = collectToday(input, { individualReady: true })
  const groups = []
  const buckets = []
  for (const [id, tone, text] of PROOF_BUCKETS) {
    const entries = all.filter(item => item.kind === id)
    if (!entries.length) continue
    if (id === 'review') distinguishReviews(entries, input?.now ?? Date.now())
    const families = new Map()
    const items = []
    for (const entry of entries) {
      const name = id === 'overdue' ? draftFamilyKey(entry.title) : ''
      const family = families.get(name)
      if (family) {
        family.copies.push(entry)
        family.copyCount += 1
      } else if (name) {
        const item = { ...entry, copies: [], copyCount: 0 }
        families.set(name, item)
        items.push(item)
      } else {
        items.push(entry)
      }
    }
    groups.push({ id, label: entries[0].label, items })
    buckets.push({ id, tone, count: entries.length, text })
  }
  return { total: all.length, buckets: buckets.slice(0, 3), groups }
}

/** 首页大字那句话，分两半；rest 可能为空字符串。 */
export function todayHeadline({ items = [], total = 0, buckets = [] } = {}) {
  const first = items[0]
  const overdue = buckets.find(bucket => bucket.id === 'overdue')?.count ?? 0
  if (overdue > 1) return {
    lead: `有 ${overdue} 篇已过发出时间，`,
    rest: total > overdue ? `另有 ${total - overdue} 件事待处理。` : '请确认是否已发出。',
  }
  const rest = total > 1 ? `还有 ${total - 1} 件事等你处理。` : '其余都已就绪。'
  if (first?.kind === 'overdue') return { lead: '有一篇已经过了发出时间，', rest }
  if (first?.kind === 'today') return { lead: `今天 ${first.time} 有一篇要发，`, rest }
  if (total > 0) return { lead: `有 ${total} 件事等你处理。`, rest: '' }
  return { lead: '今天没有要赶的事。', rest: '' }
}

/** 条目前小圆点的样式。 */
export function todayTone(kind) {
  if (kind === 'overdue' || kind === 'today') return 'ink'
  if (kind === 'review' || kind === 'bag-due') return 'bad'
  return 'hollow'
}

const SLIP_LIMIT = 16

function formatSlipDate(value) {
  const d = new Date(value ?? '')
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`
}

function cleanSlipText(raw, maxLen = 116) {
  const text = String(raw ?? '')
    .replace(/^#+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/。+$/, '')
  if (text.length <= maxLen) return text
  return `${text.slice(0, maxLen - 1).trimEnd().replace(/[，、；：。]+$/, '')}…`
}

function resolveDeskPeriod(date) {
  const h = date.getHours()
  if (h >= 5 && h < 9) return { id: 'dawn', label: '清晨案头', short: '清晨', greet: '早安。' }
  if (h >= 9 && h < 12) return { id: 'morning', label: '上午案头', short: '上午', greet: '上午好。' }
  if (h >= 12 && h < 18) return { id: 'afternoon', label: '午后案头', short: '午后', greet: '午后好。' }
  if (h >= 18 && h < 22) return { id: 'evening', label: '晚间案头', short: '晚间', greet: '晚上好。' }
  return { id: 'late', label: '夜灯案头', short: '深夜', greet: '夜深了。' }
}

/** 稿面刊头日期线：12 月 9 日 · 星期三 · 清晨 08:15。 */
export function formatDeskDateline(now = Date.now()) {
  const d = new Date(now)
  const period = resolveDeskPeriod(d)
  return `${formatMastheadDate(d)} · ${period.short} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 今日台时段与空窗期人情味文案（纯本地计算，克制不煽情）。
 */
export function buildTodayDeskVoice({ articles = [], prep = null, total = 0, now = Date.now() } = {}) {
  const date = new Date(now)
  const period = resolveDeskPeriod(date)
  const day = date.getDay()
  const isWeekend = day === 0 || day === 6
  const year = date.getFullYear()

  const published = (Array.isArray(articles) ? articles : [])
    .filter(item => item && !item.archivedAt && item.publishedAt && Number.isFinite(Date.parse(item.publishedAt)))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))

  const publishedThisYear = published.filter(item => new Date(item.publishedAt).getFullYear() === year).length
  const latestPub = published[0] ?? null
  const latestPubAt = latestPub ? Date.parse(latestPub.publishedAt) : Number.NaN
  const rawLatestTitle = latestPub?.title ? String(latestPub.title).trim() : ''
  const latestTitle = rawLatestTitle.length > 32
    ? `${rawLatestTitle.slice(0, 31).trimEnd().replace(/[，、；：。！？,.;:]+$/, '')}…`
    : rawLatestTitle
  const daysSinceLastPublish = Number.isFinite(latestPubAt) && now >= latestPubAt
    ? Math.floor((now - latestPubAt) / DAY_MS)
    : null

  const notes = Array.isArray(prep?.notes) ? prep.notes : []
  const freeNotesCount = notes.filter(note => note && !note.bagId && String(note.text ?? '').trim()).length

  const endOfWeek = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + (day === 0 ? 0 : 7 - day),
    23, 59, 59, 999,
  ).getTime()
  const upcomingThisWeek = (Array.isArray(articles) ? articles : [])
    .filter(item => item && !item.archivedAt && !item.publishedAt && item.scheduledFor)
    .map(item => Date.parse(item.scheduledFor))
    .filter(at => Number.isFinite(at) && at > now && at <= endOfWeek)
    .length

  let headlineLead = '今天没有要赶的事。'
  let headlineRest = ''
  let line = ''

  if (total === 0) {
    if (period.id === 'late') {
      headlineLead = '夜深了，'
      headlineRest = '桌面上的稿子已经替你收好。'
      line = '夜深了，未保存的段落都已本机暂存，卡住的那一段留给明早的自己看。'
    } else if (daysSinceLastPublish !== null && daysSinceLastPublish <= 2) {
      headlineLead = '今天没有要赶的事。'
      line = latestTitle
        ? `刚发完《${latestTitle}》，歇两天再动笔也没关系。`
        : '刚发完上一篇，歇两天再动笔也没关系。'
    } else if (isWeekend) {
      headlineLead = upcomingThisWeek > 0 ? '今天没有要赶的事。' : '周末没有排期。'
      line = freeNotesCount > 0
        ? `备稿箱里还躺着 ${freeNotesCount} 张纸条，如果今天忽然手痒，随时翻一张出来写。`
        : '周末稿面清净，只写自己想留下的那句就好。'
    } else if (period.id === 'dawn') {
      line = '早安。今日无须赶稿，适合泡杯茶读几段，或翻翻旧纸条。'
    } else if (period.id === 'morning') {
      line = '上午好。案头没有要赶的排期，按自己的节奏慢慢写就好。'
    } else if (period.id === 'afternoon') {
      line = '午后好。手头没有要赶的稿，翻两张旧纸条看看也不错。'
    } else {
      line = '今日校样已清，晚间没有要赶的事，安心歇着。'
    }
  } else if (period.id === 'late') {
    line = '夜深了，未保存的段落都已本机暂存，不必赶着今晚全部收完。'
  } else if (daysSinceLastPublish !== null && daysSinceLastPublish <= 2) {
    line = latestTitle
      ? `${period.greet}刚发完《${latestTitle}》，余下的按自己的节奏来就好。`
      : `${period.greet}刚发完新稿，余下的按自己的节奏来就好。`
  } else if (isWeekend) {
    line = `${period.greet}周末案头不赶急，挑最顺手的一件先动笔就好。`
  } else if (period.id === 'dawn') {
    line = '早安。趁清晨头脑清醒，先把最要紧的一两件理顺。'
  } else if (period.id === 'morning') {
    line = '上午好。案头有几件待办，挑顺手的一篇先推进就好。'
  } else if (period.id === 'afternoon') {
    line = '午后好。不用一口气全清完，先处理最紧要的那一篇。'
  } else {
    line = '晚上好。收尾一件是一件事，余下的留给明天也来得及。'
  }

  let whisper = ''
  if (total === 0) {
    if (publishedThisYear > 0 && freeNotesCount > 0) {
      whisper = `今年已落印 ${publishedThisYear} 篇 · 备稿箱攒着 ${freeNotesCount} 张纸条`
    } else if (freeNotesCount > 0) {
      whisper = `备稿箱里攒着 ${freeNotesCount} 张自由纸条`
    } else if (publishedThisYear > 0) {
      whisper = `今年已落印 ${publishedThisYear} 篇`
    } else if (upcomingThisWeek > 0) {
      whisper = `今天没有待办 · 本周还有 ${upcomingThisWeek} 篇排期`
    } else {
      whisper = '今天没有待办'
    }
  }

  return {
    periodId: period.id,
    periodLabel: period.label,
    periodShort: period.short,
    isWeekend,
    daysSinceLastPublish,
    freeNotesCount,
    publishedThisYear,
    headlineLead,
    headlineRest,
    line,
    whisper,
  }
}

/**
 * 收集「旧纸条翻牌 / 往期一句」候选卡片：交错混合备稿纸条与已发文章摘句。
 */
export function buildArchiveSlips({ prep = null, articles = [], now = Date.now() } = {}) {
  const bagsById = new Map(
    (Array.isArray(prep?.bags) ? prep.bags : [])
      .filter(bag => bag?.id)
      .map(bag => [bag.id, bag.title || '未命名选题袋']),
  )
  const rawNotes = (Array.isArray(prep?.notes) ? prep.notes : [])
    .filter(note => note && String(note.text ?? '').trim().length >= 10)
    .sort((a, b) => {
      const aAt = Date.parse(a.updatedAt || a.createdAt || '') || 0
      const bAt = Date.parse(b.updatedAt || b.createdAt || '') || 0
      const aOld = !a.bagId && now - aAt >= DAY_MS ? 0 : 1
      const bOld = !b.bagId && now - bAt >= DAY_MS ? 0 : 1
      if (aOld !== bOld) return aOld - bOld
      return bAt - aAt
    })
    .slice(0, SLIP_LIMIT)
    .map(note => {
      const bagTitle = note.bagId ? bagsById.get(note.bagId) : null
      return {
        id: `note:${note.id}`,
        kind: 'note',
        badge: '旧纸条',
        date: formatSlipDate(note.updatedAt || note.createdAt),
        text: cleanSlipText(note.text),
        rawText: String(note.text ?? '').trim(),
        sourceTitle: bagTitle ? `选自备稿袋 · ${bagTitle}` : '自由备稿纸条',
        action: note.bagId
          ? { type: 'bag', bagId: note.bagId }
          : { type: 'prep-note', noteId: note.id },
        actionLabel: note.bagId ? '打开备稿袋 →' : '打开备稿 →',
      }
    })

  const rawArticles = (Array.isArray(articles) ? articles : [])
    .filter(draft => draft && !draft.archivedAt && draft.publishedAt && String(draft.excerpt ?? '').trim().length >= 14)
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .slice(0, SLIP_LIMIT)
    .map(draft => ({
      id: `article:${draft.id}`,
      kind: 'article',
      badge: '往期一句',
      date: formatSlipDate(draft.publishedAt),
      text: cleanSlipText(draft.excerpt),
      sourceTitle: `《${String(draft.title || '未命名文章').trim()}》`,
      action: { type: 'open-article', draftId: draft.id },
      actionLabel: '重读这篇 →',
    }))

  const mixed = []
  const max = Math.max(rawNotes.length, rawArticles.length)
  for (let i = 0; i < max && mixed.length < SLIP_LIMIT; i += 1) {
    if (i < rawNotes.length) mixed.push(rawNotes[i])
    if (mixed.length < SLIP_LIMIT && i < rawArticles.length) mixed.push(rawArticles[i])
  }
  return mixed
}

/** 按自然日生成稳定的起始索引，每天打开看到不同的一张旧纸条。 */
export function pickDailySlipIndex(count, now = Date.now()) {
  if (!count || count <= 1) return 0
  const key = dayKey(new Date(now))
  let hash = 0
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  return hash % count
}

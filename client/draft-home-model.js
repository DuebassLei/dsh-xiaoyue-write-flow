// 稿面首页的纯函数汇总与筛选模型（零外部依赖，便于单测）。
import { cleanDisplayTitle } from '../src/article.js'

/** 按公众号阅读速度（约 420 字/分钟）估算阅读时长，至少 1 分钟。 */
export function readMinutes(chars) {
  return Math.max(1, Math.round((Number(chars) || 0) / 420))
}

/** 成稿四项（正文、标题、封面、排版）全部完成即视为就绪。 */
export function isDraftReady(draft) {
  const r = draft?.readiness
  return Boolean(r && r.total > 0 && r.done >= r.total)
}

/** 仅已归档的稿件允许永久删除；未归档稿件严禁直接删除。 */
export function canDeleteDraft(draft) {
  return Boolean(draft?.archivedAt)
}

/** 还没写正文、也没归档或发布的稿件，可以带着原选题和素材让 AI 重新开写。 */
export function canRedraftDraft(draft) {
  return Boolean(draft && !draft.archivedAt && !draft.publishedAt && !draft.chars && !draft.writing)
}

export const HOME_TABS = [['active', '进行中'], ['published', '已发布'], ['archived', '已归档']]

const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
const pad = value => String(value).padStart(2, '0')
const parseTime = value => (value ? Date.parse(value) : Number.NaN)
const clock = date => `${pad(date.getHours())}:${pad(date.getMinutes())}`

export const READINESS_GLYPHS = { body: '文', title: '题', quality: '检', cover: '封', layout: '版', banner: '幅' }
const HERO_STEPS = [
  ['body', '正文', '继续写正文 →', { type: 'paper', view: 'paper' }],
  ['title', '标题', '去定标题 →', { type: 'paper', view: 'paper', sideTab: 'article' }],
  ['cover', '封面', '去生成封面 →', { type: 'paper', view: 'paper', sideTab: 'images' }],
  ['layout', '排版', '去预览排版 →', { type: 'paper', view: 'layout' }],
]

function readinessStates(draft) {
  const items = draft?.readiness?.items ?? []
  let foundNext = false
  return HERO_STEPS.map(([id], index) => {
    const done = items.length
      ? items.some(item => item.id === id && item.done)
      : index < (draft?.readiness?.done ?? 0)
    if (done) return 'done'
    if (foundNext) return 'pending'
    foundNext = true
    return 'next'
  })
}

export function draftDotStates(draft) {
  return readinessStates(draft)
}

export function resolveHeroPlan(draft) {
  const states = readinessStates(draft)
  const steps = HERO_STEPS.map(([id, label, , target], index) => ({
    id, glyph: READINESS_GLYPHS[id], label, target, state: states[index],
  }))
  const doneCount = states.filter(state => state === 'done').length
  const totalCount = steps.length
  const next = HERO_STEPS[states.indexOf('next')]
  const preview = { label: '打开排版预览', target: { type: 'paper', view: 'layout' } }
  const primary = next
    ? { label: next[2], target: next[3] }
    : Number.isFinite(parseTime(draft?.scheduledFor))
      ? { ...preview, label: '预览成稿 →' }
      : { label: '去排期发车 →', target: { type: 'schedule', draftId: draft?.id } }
  const secondary = primary.target.view === 'layout'
    ? { label: '回稿面改稿', target: { type: 'paper', view: 'paper' } }
    : preview
  const note = next ? `还差 ${totalCount - doneCount} 道工序就能排期` : '排版已预览，成稿就绪'
  const qualityTitle = draft?.review ? '质检提醒' : draft?.checked ? '已质检' : '尚未质检'
  const qualityDesc = draft?.review ? `${draft.review} 段待复核，点击查看`
    : draft?.checked ? '暂无待复核段落，点击查看记录' : '点击打开质检面板（可选）'
  const quality = {
    id: 'quality', glyph: READINESS_GLYPHS.quality, label: '质检',
    target: { type: 'paper', view: 'paper', sideTab: 'quality' },
    title: qualityTitle, desc: qualityDesc, hint: `${qualityTitle} · ${qualityDesc}`,
    state: draft?.review ? 'review' : draft?.checked ? 'checked' : 'optional',
  }
  const banner = {
    id: 'banner', glyph: READINESS_GLYPHS.banner, label: '横幅', target: preview.target,
    state: draft?.bannerStatus === 'ready' || draft?.bannerStatus === 'off' ? draft.bannerStatus : 'optional',
    hint: draft?.bannerStatus === 'off' ? '已选择不使用横幅' : draft?.bannerStatus === 'ready' ? '横幅已生成' : '横幅选填，留空也可排期',
  }
  return { steps, quality, banner, doneCount, totalCount, primary, secondary, note }
}

/** 复盘数据趋势里每篇稿件的阅读数；同一篇对上多行时取最大值。 */
export function readsByDraft(insights) {
  const reads = new Map()
  const rows = Array.isArray(insights?.articles) ? insights.articles : []
  for (const row of rows) {
    if (!row?.articleId || !Number.isFinite(row.reads)) continue
    reads.set(row.articleId, Math.max(reads.get(row.articleId) ?? row.reads, row.reads))
  }
  return reads
}

/**
 * 首页阅读数只看全时段：共享状态里正好是 all 范围的复盘数据就直接用（'store'），
 * 否则首页自己另取一份 all 范围（'fetch'），不改复盘页选中的时间范围。
 */
export function homeInsightsSource(insights, insightsRange) {
  return insights && insightsRange === 'all' ? 'store' : 'fetch'
}

/** 「在写」里近多少天动过的稿件算近期，其余收进「更早的草稿」。 */
export const RECENT_DRAFT_DAYS = 7
const DAY = 86400000
// 与 src/duplicate-article.js 的 COPY_SUFFIX 同一规则
const COPY_SUFFIX = /\s*[（(]\s*副本(?:\s*\d+)?\s*[）)]\s*$/
const UNTITLED = new Set(['未命名', '未命名文章', '未命名稿件', '无标题'])

/** 同名归拢的 key：NFKC、折叠空白、剥掉末尾副本标记后转小写；没起名的稿件返回 ''，不参与归拢。 */
export function draftFamilyKey(title) {
  let out = cleanDisplayTitle(title).normalize('NFKC').trim().replace(/\s+/g, ' ')
  while (COPY_SUFFIX.test(out)) out = out.replace(COPY_SUFFIX, '')
  return UNTITLED.has(out) ? '' : out.toLowerCase()
}

/** 按 key 归拢（簇的位置取成员第一次出现的位置），簇内按 updatedAt 新到旧，最新一篇做主行。 */
function groupFamilies(drafts, now) {
  const clusters = []
  const byKey = new Map()
  for (const draft of drafts) {
    const key = draftFamilyKey(draft.title)
    if (!key) { clusters.push({ key, members: [draft] }); continue }
    if (!byKey.has(key)) { byKey.set(key, { key, members: [] }); clusters.push(byKey.get(key)) }
    byKey.get(key).members.push(draft)
  }
  const time = draft => { const t = parseTime(draft.updatedAt); return Number.isFinite(t) ? t : -Infinity }
  return clusters.map(({ key, members }) => {
    const [main, ...rest] = [...members].sort((a, b) => time(b) - time(a)).map(draft => ({ draft, status: draftStatus(draft, now) }))
    return { ...main, familyKey: key, copies: rest, at: time(main.draft) }
  })
}

/** 目录状态按过点、就绪和正文进度依次取值。 */
export function draftStatus(draft, now = Date.now()) {
  const at = parseTime(draft?.scheduledFor)
  if (at < now) return { tone: 'bad', text: '过点，待确认' }
  if (isDraftReady(draft)) return { tone: 'ready', text: '已就绪' }
  return { tone: 'none', text: draft?.chars > 0 ? `${draft.chars.toLocaleString('zh-CN')} 字` : '在写' }
}

export function scheduledLabel(value, now) {
  const at = parseTime(value)
  if (!Number.isFinite(at)) return ''
  const date = new Date(at)
  return date.toDateString() === new Date(now).toDateString()
    ? clock(date)
    : `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${clock(date)}`
}

/** 「继续写」卡片里圆环旁的第二行字。 */
export function readinessHint(draft) {
  if (isDraftReady(draft)) return '可以排期了'
  const missing = (Array.isArray(draft?.readiness?.items) ? draft.readiness.items : []).filter(item => !item.done).map(item => item.label)
  return missing.length ? `还差${missing.join('、')}` : ''
}

function monthOf(value, now) {
  const at = parseTime(value)
  if (!Number.isFinite(at)) return { id: 'unknown', label: '日期不明', at: Number.NaN, date: '' }
  const date = new Date(at)
  const year = date.getFullYear()
  const name = MONTHS[date.getMonth()]
  return {
    id: `${year}-${pad(date.getMonth() + 1)}`,
    label: year === new Date(now).getFullYear() ? name : `${year} 年 ${name}`,
    at,
    date: `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`,
  }
}

/**
 * 稿面首页的页签计数、「继续写」稿件，以及当前页签（进行中/已发布/已归档）搜索后的列表。
 * @param {Array<object>} articles
 * @param {{ currentId?: string|null, tab?: 'active'|'published'|'archived', query?: string, reads?: Map<string, number>, now?: number }} [options]
 */
export function buildDraftHome(articles = [], { currentId = null, tab = 'active', query = '', reads = new Map(), now = Date.now() } = {}) {
  const list = (Array.isArray(articles) ? articles : []).filter(Boolean)
  const active = list.filter(item => !item.archivedAt && !item.publishedAt)
  const published = list.filter(item => !item.archivedAt && item.publishedAt)
  const archivedAll = list
    .filter(item => item.archivedAt)
    .sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))

  const terms = String(query ?? '').normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hasQuery = terms.length > 0
  const match = hasQuery
    ? item => {
      const title = String(item.title ?? '').normalize('NFKC').toLowerCase()
      const display = cleanDisplayTitle(item.title).normalize('NFKC').toLowerCase()
      return terms.every(term => title.includes(term) || display.includes(term))
    }
    : () => true

  const groups = []
  const months = []
  let archived = []

  if (tab === 'active') {
    const rows = active.filter(match).map(draft => ({ draft, at: parseTime(draft.scheduledFor) }))
    const toRow = ({ draft }) => ({ draft, status: draftStatus(draft, now), copies: [] })
    const upcoming = rows.filter(row => row.at >= now).sort((a, b) => a.at - b.at)
    const overdue = rows.filter(row => row.at < now).sort((a, b) => b.at - a.at)
    const scheduled = [...upcoming, ...overdue].map(toRow)
    const families = groupFamilies(rows.filter(row => !Number.isFinite(row.at)).map(row => row.draft), now)
    // 主行近 7 天动过的留在上面；其余收进默认折叠的「更早的草稿」
    const since = now - RECENT_DRAFT_DAYS * DAY
    const isRecent = row => row.at >= since
    const writing = families.filter(isRecent).map(({ at, ...row }) => row)
    const older = families.filter(row => !isRecent(row)).map(({ at, ...row }) => row)
    const draftCount = list => list.reduce((sum, row) => sum + 1 + row.copies.length, 0)
    if (scheduled.length) groups.push({ id: 'scheduled', label: '已排期', rows: scheduled, draftCount: scheduled.length, upcomingCount: upcoming.length, overdueCount: overdue.length })
    if (writing.length) groups.push({ id: 'writing', label: '在写', rows: writing, draftCount: draftCount(writing) })
    if (older.length) {
      groups.push({ id: 'older', label: '更早的草稿', rows: older, draftCount: draftCount(older), collapsible: true, defaultOpen: !scheduled.length && !writing.length })
    }
  } else if (tab === 'published') {
    const max = Math.max(0, ...published.map(item => reads.get(item.id) ?? 0))
    const byMonth = new Map()
    for (const draft of published.filter(match)) {
      const month = monthOf(draft.publishedAt, now)
      const count = reads.get(draft.id)
      const value = Number.isFinite(count) ? count : null
      const row = { draft, at: month.at, date: month.date, reads: value, ratio: value !== null && max > 0 ? value / max : null, top: false }
      if (!byMonth.has(month.id)) byMonth.set(month.id, { id: month.id, label: month.label, rows: [] })
      byMonth.get(month.id).rows.push(row)
    }
    const ordered = [...byMonth.values()].sort((a, b) => (a.id === 'unknown') - (b.id === 'unknown') || b.id.localeCompare(a.id))
    for (const month of ordered) {
      month.rows.sort((a, b) => (b.at || 0) - (a.at || 0))
      const known = month.rows.filter(row => row.reads !== null)
      const peak = Math.max(0, ...known.map(row => row.reads))
      for (const row of month.rows) row.top = row.reads !== null && row.reads > 0 && row.reads === peak
      const total = known.reduce((sum, row) => sum + row.reads, 0)
      const readsText = !known.length ? '' : `${total.toLocaleString('en-US')} 阅读${known.length < month.rows.length ? `（${known.length} 篇有数据）` : ''}`
      months.push({
        id: month.id,
        label: month.label,
        count: month.rows.length,
        readsText,
        rows: month.rows.map(({ at, ...row }) => row),
      })
    }
  } else if (tab === 'archived') {
    archived = archivedAll.filter(match)
  }

  const empty = tab === 'active' ? !groups.length : tab === 'published' ? !months.length : !archived.length
  const featured = active.find(item => item.id === currentId) ?? active[0] ?? null

  return {
    counts: { active: active.length, published: published.length, archived: archivedAll.length },
    featured,
    hasQuery,
    empty,
    groups,
    months,
    archived,
  }
}

/** 保持原有排期排序，按处理方式分段，避免在每一行重复过点警告。 */
export function shelfSections(groups) {
  return groups.flatMap(group => {
    if (group.id !== 'scheduled') return [group]
    return [
      { id: 'scheduled', label: '已排期', rows: group.rows.slice(0, group.upcomingCount), draftCount: group.upcomingCount },
      { id: 'overdue', label: '过点待确认', rows: group.rows.slice(group.upcomingCount), draftCount: group.overdueCount },
    ].filter(section => section.draftCount)
  })
}

export function shelfStep(draft) {
  const plan = resolveHeroPlan(draft)
  const next = plan.steps.find(step => step.state === 'next')
  const labels = { body: '待写正文', title: '待定标题', cover: '待配封面', layout: '待确认排版' }
  const label = next ? labels[next.id] : '已就绪'
  const hint = plan.primary.label.replace(/\s*→$/, '')
  return { ...plan, label, target: plan.primary.target, hint }
}

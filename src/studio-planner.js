// src/studio-planner.js
// 画室规划：系列套图大纲、漫画分镜规划与 CSV 导入解析。
// 文本模型只负责「把主题拆成分镜/大纲」；失败或输出非法时回退本地占位，不阻塞建 job。
import { callModel, extractJson } from './ai.js'
import {
  findColorEntry, findLayoutEntry, findStyleEntry, findToneEntry,
} from './studio-catalog.js'
import {
  MAX_STUDIO_ITEMS, STUDIO_OUTLINE_MAX, studioTrim,
} from './studio-options.js'

export const STUDIO_PLAN_LAYOUT_MODES = ['ai', 'fixed', 'none']
export const STUDIO_PLAN_INPUT_MAX = 4000
export const STUDIO_PLAN_CSV_MAX = 256 * 1024
export const STUDIO_CARD_TITLE_MAX = 60
export const STUDIO_CARD_THEME_MAX = 300
export const STUDIO_CARD_TEXT_MAX = 600
export const STUDIO_COMIC_THEME_MAX = 300
export const STUDIO_COMIC_TEXT_MAX = 400
export const STUDIO_COMIC_OUTLINE_MAX = 800

const LAYOUT_FORMAT_RE = /^(?:SC|IG|SB|IP|EC|LG)-\d{3}$/

const planError = (message, status = 400) => Object.assign(new Error(message), { status })
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** 压缩为单行文本（空白折叠）。 */
function compact(value, max = 0) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return max > 0 ? studioTrim(text, max) : text
}

/** 按字符（码点）截断，超长时末尾加省略号，结果长度不超过 max。 */
export function compressSeriesOutline(input, max = STUDIO_OUTLINE_MAX) {
  const limit = Number.isInteger(max) && max > 0 ? max : STUDIO_OUTLINE_MAX
  const text = compact(input)
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  if (limit <= 1) return chars.slice(0, limit).join('')
  return `${chars.slice(0, limit - 1).join('')}…`
}

/** 由母题与分镜卡片生成系列一致性总纲（≤420 字）。 */
export function buildSeriesOutline({ topic = '', cards = [], max = STUDIO_OUTLINE_MAX } = {}) {
  const head = compact(topic)
  const parts = []
  for (const [index, card] of (Array.isArray(cards) ? cards : []).entries()) {
    const title = compact(card?.title, STUDIO_CARD_TITLE_MAX)
    const theme = compact(card?.theme, STUDIO_CARD_THEME_MAX)
    const label = title && title !== `第 ${index + 1} 张` ? title : ''
    const body = theme || title
    if (!body) continue
    parts.push(`${index + 1}. ${label ? `${label}：` : ''}${body}`)
  }
  const source = [head ? `母题：${head}` : '', parts.join('；')].filter(Boolean).join('；')
  return compressSeriesOutline(source, max)
}

function parseCount(value, min, max, label) {
  const n = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw planError(`${label}需为 ${min}–${max} 之间的整数。`)
  }
  return n
}

export function resolveLayoutMode(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!raw) return 'ai'
  if (!STUDIO_PLAN_LAYOUT_MODES.includes(raw)) throw planError('图型策略只能是 ai、fixed 或 none。')
  return raw
}

function catalogReady(catalog) {
  return Boolean(catalog && Array.isArray(catalog.layouts) && catalog.layouts.length > 0)
}

/** 归一化单个图型编号：none/auto/合法资源包编号；空字符串返回 ''。 */
function normalizeLayoutId(catalog, raw, { allowEmpty = true, label = '图型编号' } = {}) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) {
    if (allowEmpty) return ''
    throw planError(`请指定${label}。`)
  }
  const lower = text.toLowerCase()
  if (lower === 'none' || lower === 'auto') return lower
  const id = text.toUpperCase()
  if (!LAYOUT_FORMAT_RE.test(id)) throw planError(`未知的${label}：${text}`)
  if (catalogReady(catalog)) {
    if (!findLayoutEntry(catalog, id)) throw planError(`未知的${label}：${text}`)
  }
  return id
}

function recipeFallbackLayout(recipe) {
  const raw = typeof recipe?.layout === 'string' ? recipe.layout.trim() : ''
  if (!raw) return 'none'
  const lower = raw.toLowerCase()
  if (lower === 'none' || lower === 'auto') return 'none'
  const id = raw.toUpperCase()
  return LAYOUT_FORMAT_RE.test(id) ? id : 'none'
}

function validAiLayout(catalog, raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  const lower = text.toLowerCase()
  if (lower === 'none') return 'none'
  if (lower === 'auto') return ''
  const id = text.toUpperCase()
  if (!LAYOUT_FORMAT_RE.test(id)) return ''
  if (catalogReady(catalog) && !findLayoutEntry(catalog, id)) return ''
  return id
}

function layoutPromptList(catalog) {
  const layouts = Array.isArray(catalog?.layouts) ? catalog.layouts : []
  return layouts.slice(0, 120).map(item => `${item.id}=${item.name || item.id}`).join('；')
}

/** 漫图只列出资源包里的 SB-* 分镜图型。 */
function comicLayoutPromptList(catalog) {
  const layouts = Array.isArray(catalog?.layouts) ? catalog.layouts : []
  const sb = layouts.filter(item => typeof item?.id === 'string' && /^SB-\d{3}$/.test(item.id))
  return sb.slice(0, 120).map(item => `${item.id}=${item.name || item.id}`).join('；')
}

function validComicAiLayout(catalog, raw) {
  const candidate = validAiLayout(catalog, raw)
  return candidate.startsWith('SB-') ? candidate : ''
}

/** 只保留资源包内合法编号的 AI 推荐（不覆盖用户手选，也不写提示词正文）。 */
function sanitizeRecommendation(raw, catalog) {
  if (!isObject(raw) || !catalog?.ready) return null
  const result = {}
  const pick = (key, finder) => {
    const value = raw[key]
    if (typeof value !== 'string' || !value.trim()) return ''
    const entry = finder(catalog, value.trim())
    return entry?.id ?? ''
  }
  const style = pick('style', findStyleEntry)
  const style2 = pick('style2', findStyleEntry)
  const layout = raw.layout ? validAiLayout(catalog, raw.layout) : ''
  const color = pick('color', findColorEntry)
  const tone = pick('tone', findToneEntry)
  if (style) result.style = style
  if (style2 && style2 !== style) result.style2 = style2
  if (layout && layout !== 'none') result.layout = layout
  if (color) result.color = color
  if (tone) result.tone = tone
  return Object.keys(result).length ? result : null
}

async function invokeTextModel(runtime, request) {
  if (typeof runtime?.callModelFn === 'function') return runtime.callModelFn(request)
  if (!runtime?.ctx) throw planError('当前没有可用模型', 503)
  return callModel(runtime.ctx, request)
}

function placeholderSeriesCard(topic, index) {
  const n = index + 1
  const head = compact(topic, 60)
  return {
    title: `第 ${n} 张`,
    theme: head ? `${head}（第 ${n} 张）` : `第 ${n} 张`,
    text: '',
    layout: '',
  }
}

function normalizeSeriesCard(raw, index, { topic, layoutMode, fixedLayout, baseLayout, catalog }) {
  const n = index + 1
  if (typeof raw === 'string') raw = { theme: raw }
  const src = isObject(raw) ? raw : {}
  let title = studioTrim(compact(src.title), STUDIO_CARD_TITLE_MAX)
  let theme = studioTrim(compact(src.theme ?? src.topic ?? src.scene ?? src.desc ?? src.description), STUDIO_CARD_THEME_MAX)
  const text = studioTrim(compact(src.text ?? src.copy ?? src.caption ?? src.subtitle), STUDIO_CARD_TEXT_MAX)
  if (!theme && title) theme = title
  if (!theme) {
    const fallback = placeholderSeriesCard(topic, index)
    theme = studioTrim(fallback.theme, STUDIO_CARD_THEME_MAX)
    if (!title) title = fallback.title
  }
  if (!title) title = studioTrim(theme, STUDIO_CARD_TITLE_MAX) || `第 ${n} 张`
  let layout = ''
  if (layoutMode === 'none') layout = 'none'
  else if (layoutMode === 'fixed') layout = fixedLayout
  else layout = validAiLayout(catalog, src.layout) || baseLayout
  return { title, theme, text, layout }
}

function buildSeriesPrompt({ topic, count, layoutMode, fixedLayout, layoutRequirement, recipe, catalog }) {
  const lines = [
    `请把下面的系列套图母题拆分为恰好 ${count} 张的分镜规划。`,
    `母题：${topic}`,
    layoutMode === 'none'
      ? '本套不使用图型，所有条目的 layout 一律填 "none"。'
      : layoutMode === 'fixed'
        ? `本套图型固定为 ${fixedLayout === 'none' ? '不指定图型（none）' : fixedLayout}，所有条目的 layout 一律填 "${fixedLayout}"。`
        : `每张的 layout 优先从以下资源包图型编号中选择（也可填 "none"）：${layoutPromptList(catalog) || 'none'}`,
    `每张的字段：title（≤${STUDIO_CARD_TITLE_MAX} 字短标题）、theme（≤120 字画面主题，说明看得见的画面与动作）、text（≤120 字画面文字/文案，纯图可留空）、layout（图型编号或 none）。`,
    '整组主题要有递进、互补，避免重复同一画面。',
  ]
  if (recipe?.ratio) lines.push(`整套比例：${recipe.ratio}。`)
  if (recipe?.mode === 'pure-image') lines.push('生成模式为纯图，text 可留空。')
  if (layoutRequirement) lines.push(`图型要求：${layoutRequirement}`)
  lines.push('只输出 JSON 数组，不要输出任何解释。格式示例：[{"title":"...","theme":"...","text":"...","layout":"none"}]')
  return lines.join('\n')
}

/**
 * 系列套图规划。
 * @param {{topic:string,count:number,layoutMode?:string,fixedLayout?:string,layoutRequirement?:string,recipe?:object,catalog?:object}} options
 * @param {{ctx?:object,callModelFn?:Function}} runtime
 */
export async function planSeries(options = {}, runtime = {}) {
  const topic = studioTrim(typeof options.topic === 'string' ? options.topic : '', STUDIO_PLAN_INPUT_MAX)
  if (!topic) throw planError('请填写整套系列图的母题。')
  const count = parseCount(options.count, 1, MAX_STUDIO_ITEMS, '系列图张数')
  const layoutMode = resolveLayoutMode(options.layoutMode)
  const catalog = options.catalog ?? null
  const recipe = isObject(options.recipe) ? options.recipe : {}
  const layoutRequirement = studioTrim(options.layoutRequirement, 600)

  let fixedLayout = ''
  if (layoutMode === 'fixed') {
    fixedLayout = normalizeLayoutId(catalog, options.fixedLayout, { allowEmpty: false, label: '固定图型编号' })
  }
  const baseLayout = layoutMode === 'fixed' ? fixedLayout : recipeFallbackLayout(recipe)

  const fallbackCards = () => Array.from({ length: count }, (_, index) => {
    const card = placeholderSeriesCard(topic, index)
    const layout = layoutMode === 'none' ? 'none' : layoutMode === 'fixed' ? fixedLayout : baseLayout
    return { ...card, layout }
  })

  let parsed = null
  let modelText = ''
  try {
    modelText = await invokeTextModel(runtime, {
      task: 'studio-plan',
      system: '你是系列套图的规划助手。严格按要求只输出 JSON 数组，不要输出解释或多余文字。',
      user: buildSeriesPrompt({ topic, count, layoutMode, fixedLayout, layoutRequirement, recipe, catalog }),
      maxTokens: Math.min(8000, 600 + count * 320),
    })
    parsed = extractJson(modelText)
  } catch {
    parsed = null
  }

  let rawCards = null
  let recommended = null
  if (Array.isArray(parsed)) {
    rawCards = parsed
  } else if (isObject(parsed)) {
    const list = parsed.cards ?? parsed.items ?? parsed.pages ?? parsed.data
    if (Array.isArray(list)) rawCards = list
    recommended = sanitizeRecommendation(parsed.recommended ?? parsed.recommend, catalog)
  }

  if (!rawCards || !rawCards.length) {
    const cards = fallbackCards()
    return {
      mode: 'series',
      source: 'fallback',
      count,
      cards,
      seriesOutline: buildSeriesOutline({ topic, cards }),
    }
  }

  const cards = []
  for (let index = 0; index < count; index += 1) {
    if (index < rawCards.length) {
      cards.push(normalizeSeriesCard(rawCards[index], index, {
        topic, layoutMode, fixedLayout, baseLayout, catalog,
      }))
    } else {
      const card = placeholderSeriesCard(topic, index)
      const layout = layoutMode === 'none' ? 'none' : layoutMode === 'fixed' ? fixedLayout : baseLayout
      cards.push({ ...card, layout })
    }
  }
  const result = {
    mode: 'series',
    source: 'ai',
    count,
    cards,
    seriesOutline: buildSeriesOutline({ topic, cards }),
  }
  if (recommended) result.recommended = recommended
  return result
}

// ---------------------------------------------------------------------------
// CSV 解析
// ---------------------------------------------------------------------------

function detectDelimiter(firstLine) {
  let tabs = 0
  let commas = 0
  let inQuotes = false
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i]
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') { i += 1; continue }
      inQuotes = !inQuotes
    } else if (!inQuotes) {
      if (ch === '\t') tabs += 1
      else if (ch === ',') commas += 1
    }
  }
  return tabs > commas ? '\t' : ','
}

function parseCsvRows(text, delimiter) {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1 } else { inQuotes = false }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') { inQuotes = true; continue }
    if (ch === delimiter) { row.push(cell); cell = ''; continue }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1
      row.push(cell); cell = ''
      rows.push(row); row = []
      continue
    }
    if (ch === '\n') {
      row.push(cell); cell = ''
      rows.push(row); row = []
      continue
    }
    cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.map(cells => cells.map(cellValue => String(cellValue ?? '').trim()))
}

const HEADER_ALIASES = {
  theme: ['主题', '母题', '画面主题', '画面', 'scene', 'theme', 'topic', 'subject'],
  title: ['标题', '题目', 'title', 'name', 'heading'],
  text: ['文案', '文字', '画面文字', '副标题', 'copy', 'text', 'caption', 'subtitle'],
  layout: ['图型', '版式', '排版', '版式图型', '图型编号', 'layout'],
}

function matchHeader(cell) {
  const key = String(cell ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!key) return ''
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some(alias => alias.toLowerCase() === key)) return field
  }
  return ''
}

function validateCsvLayout(raw, { catalog, line }) {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const lower = text.toLowerCase()
  if (lower === 'none' || lower === 'auto') return lower
  const id = text.toUpperCase()
  if (!LAYOUT_FORMAT_RE.test(id)) throw planError(`CSV 第 ${line} 行图型编号不正确：${text}`)
  if (catalogReady(catalog) && !findLayoutEntry(catalog, id)) {
    throw planError(`CSV 第 ${line} 行图型编号不存在：${text}`)
  }
  return id
}

/**
 * 解析系列套图 CSV：首行可为表头（主题/标题/文案/图型），无表头按 主题,文案,图型 列序。
 * 行数超过 max 时整体拒绝，不静默截断。不调用模型。
 */
export function parseStudioCsv(csv, { catalog = null, max = MAX_STUDIO_ITEMS } = {}) {
  if (typeof csv !== 'string') throw planError('CSV 内容不能为空。')
  let text = csv.replace(/^\uFEFF/, '')
  if (Buffer.byteLength(text, 'utf8') > STUDIO_PLAN_CSV_MAX) throw planError('CSV 内容过大，请精简后再导入。')
  text = text.replace(/\r\n?/g, '\n')
  if (!text.trim()) throw planError('CSV 内容不能为空。')
  const firstLine = text.split('\n')[0] ?? ''
  const delimiter = detectDelimiter(firstLine)
  const rawRows = parseCsvRows(text, delimiter).filter(cells => cells.some(cellValue => cellValue !== ''))
  if (!rawRows.length) throw planError('CSV 内容不能为空。')

  let columns = null
  let dataRows = rawRows
  const headerFields = rawRows[0].map(matchHeader)
  if (headerFields.some(Boolean)) {
    const map = {}
    headerFields.forEach((field, index) => { if (field && map[field] === undefined) map[field] = index })
    if (map.theme === undefined && map.title === undefined) {
      throw planError('CSV 表头需包含「主题」列。')
    }
    columns = map
    dataRows = rawRows.slice(1)
  }
  if (!dataRows.length) throw planError('CSV 中没有可用的行。')
  if (dataRows.length > max) {
    throw planError(`系列图最多 ${max} 张（当前 CSV 有 ${dataRows.length} 行），请删减后再导入。`)
  }
  const headerOffset = columns ? 1 : 0
  const cards = []
  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i]
    const line = i + 1 + headerOffset
    const read = (field, fallbackIndex) => {
      const index = columns ? columns[field] : undefined
      if (index !== undefined) return row[index] ?? ''
      if (!columns && fallbackIndex !== undefined) return row[fallbackIndex] ?? ''
      return ''
    }
    const rawTheme = read('theme', 0)
    const rawTitle = read('title')
    let theme = studioTrim(compact(rawTheme), 800)
    let title = studioTrim(compact(rawTitle || ''), STUDIO_CARD_TITLE_MAX)
    if (!theme && title) theme = studioTrim(title, 800)
    if (!theme) throw planError(`CSV 第 ${line} 行缺少主题。`)
    const textValue = studioTrim(read('text', 1), 1600)
    const layout = validateCsvLayout(read('layout', 2), { catalog, line })
    if (!title) title = studioTrim(theme, STUDIO_CARD_TITLE_MAX) || `第 ${line} 张`
    cards.push({ title, theme, text: textValue, layout })
  }
  return { cards }
}

// ---------------------------------------------------------------------------
// 漫图规划（P3 细化；接口与回退在此提供）
// ---------------------------------------------------------------------------

function placeholderComicPage(source, index, layout) {
  const n = index + 1
  return {
    title: `第 ${n} 页`,
    theme: `第 ${n} 页`,
    text: '',
    layout,
  }
}

function comicFallbackLayout(recipe) {
  const raw = typeof recipe?.layout === 'string' ? recipe.layout.trim() : ''
  if (!raw || raw.toLowerCase() === 'none') return 'SB-002'
  const lower = raw.toLowerCase()
  if (lower === 'auto') return 'SB-002'
  const id = raw.toUpperCase()
  return LAYOUT_FORMAT_RE.test(id) && id.startsWith('SB-') ? id : 'SB-002'
}

function normalizeComicPage(raw, index, { source, layoutMode, fixedLayout, baseLayout, catalog }) {
  const n = index + 1
  if (typeof raw === 'string') raw = { theme: raw }
  const src = isObject(raw) ? raw : {}
  let title = studioTrim(compact(src.title), STUDIO_CARD_TITLE_MAX) || `第 ${n} 页`
  let theme = studioTrim(compact(src.theme ?? src.scene ?? src.topic ?? src.desc), STUDIO_COMIC_THEME_MAX)
  if (!theme) theme = studioTrim(placeholderComicPage(source, index, baseLayout).theme, STUDIO_COMIC_THEME_MAX)
  const text = studioTrim(compact(src.text ?? src.copy ?? src.caption), STUDIO_COMIC_TEXT_MAX)
  let layout = ''
  if (layoutMode === 'none') layout = fixedLayout && fixedLayout !== 'none' ? fixedLayout : 'SB-002'
  else if (layoutMode === 'fixed') layout = fixedLayout
  else {
    const candidate = validComicAiLayout(catalog, src.layout)
    layout = candidate || baseLayout
  }
  const page = { title, theme, text, layout }
  const narration = studioTrim(compact(src.narration), STUDIO_COMIC_TEXT_MAX)
  const dialogue = studioTrim(compact(src.dialogue), STUDIO_COMIC_TEXT_MAX)
  if (narration) page.narration = narration
  if (dialogue) page.dialogue = dialogue
  return page
}

/**
 * 漫图分镜规划：页数 2–12，输出 { outline, pages }。
 */
export async function planComic(options = {}, runtime = {}) {
  const source = studioTrim(typeof (options.source ?? options.topic) === 'string' ? (options.source ?? options.topic) : '', 8000)
  if (!source) throw planError('请提供故事梗概或原文。')
  const count = parseCount(options.count ?? options.pages, 2, MAX_STUDIO_ITEMS, '漫图页数')
  const layoutMode = resolveLayoutMode(options.layoutMode)
  const catalog = options.catalog ?? null
  const recipe = isObject(options.recipe) ? options.recipe : {}
  const baseLayout = layoutMode === 'fixed'
    ? normalizeLayoutId(catalog, options.fixedLayout, { allowEmpty: false, label: '固定图型编号' })
    : comicFallbackLayout(recipe)
  let fixedLayout = ''
  if (layoutMode === 'fixed') fixedLayout = baseLayout

  const fallbackPages = () => Array.from({ length: count }, (_, index) => placeholderComicPage(source, index, baseLayout))
  const outlineFallback = () => compressSeriesOutline(source, STUDIO_OUTLINE_MAX)

  let parsed = null
  try {
    const lines = [
      `请把下面的故事素材规划为恰好 ${count} 页的漫画分镜。`,
      `故事素材：${source}`,
      layoutMode === 'fixed'
        ? `本套图型固定为 ${fixedLayout}，所有页面的 layout 一律填 "${fixedLayout}"。`
        : `每页的 layout 从以下漫画分镜图型编号中选择：${comicLayoutPromptList(catalog) || 'SB-002'}`,
      '每页 theme 必须是看得见的动作与画面（不要抽象概括）；text 为页内文字（旁白/对话/标题），长度受限；title 为短标题。',
      '请保持故事连贯，并给出整组 outline 总纲。',
      '只输出 JSON 对象：{"outline":"...","pages":[{"title":"...","theme":"...","text":"...","layout":"SB-002"}]}',
    ]
    if (Array.isArray(options.characterNotes) && options.characterNotes.length) {
      lines.push(`角色设定：${options.characterNotes.join('；')}`)
    }
    const rawText = await invokeTextModel(runtime, {
      task: 'studio-comic-plan',
      system: '你是漫画分镜规划助手。严格按要求只输出 JSON，不要输出解释或多余文字。',
      user: lines.join('\n'),
      maxTokens: Math.min(8000, 800 + count * 360),
    })
    parsed = extractJson(rawText)
  } catch {
    parsed = null
  }

  let rawPages = null
  if (Array.isArray(parsed)) rawPages = parsed
  else if (isObject(parsed) && Array.isArray(parsed.pages)) rawPages = parsed.pages
  const outlineRaw = isObject(parsed) && typeof parsed.outline === 'string' ? parsed.outline : ''

  if (!rawPages || !rawPages.length) {
    return {
      mode: 'comic',
      source: 'fallback',
      count,
      outline: compressSeriesOutline(outlineRaw || outlineFallback(), STUDIO_OUTLINE_MAX),
      pages: fallbackPages(),
    }
  }
  const pages = []
  for (let index = 0; index < count; index += 1) {
    if (index < rawPages.length) {
      pages.push(normalizeComicPage(rawPages[index], index, {
        source, layoutMode, fixedLayout, baseLayout, catalog,
      }))
    } else {
      pages.push(placeholderComicPage(source, index, baseLayout))
    }
  }
  return {
    mode: 'comic',
    source: 'ai',
    count,
    outline: compressSeriesOutline(outlineRaw || outlineFallback(), STUDIO_OUTLINE_MAX),
    pages,
  }
}

/**
 * 漫图单页重规划：带上一页/下一页画面摘要（各 ≤120 字）、角色设定与整组总纲，
 * 只替换第 pageIndex 页的分镜。失败或输出非法时回退该页占位。
 */
export async function replanComicPage(options = {}, runtime = {}) {
  const rawSource = options.source ?? options.topic
  const source = studioTrim(typeof rawSource === 'string' ? rawSource : '', 8000)
  if (!source) throw planError('请提供故事梗概或原文。')
  const rawPages = Array.isArray(options.pages) ? options.pages : null
  const pageIndex = options.pageIndex
  if (!Number.isInteger(pageIndex) || pageIndex < 0) throw planError('页码不正确。')
  if (rawPages && rawPages.length && pageIndex >= rawPages.length) throw planError('页码不正确。')
  if (!rawPages && pageIndex >= MAX_STUDIO_ITEMS) throw planError('页码不正确。')
  const total = rawPages && rawPages.length ? rawPages.length : Math.max(pageIndex + 1, 2)
  const layoutMode = resolveLayoutMode(options.layoutMode)
  const catalog = options.catalog ?? null
  const recipe = isObject(options.recipe) ? options.recipe : {}
  const baseLayout = layoutMode === 'fixed'
    ? normalizeLayoutId(catalog, options.fixedLayout, { allowEmpty: false, label: '固定图型编号' })
    : comicFallbackLayout(recipe)
  const fixedLayout = layoutMode === 'fixed' ? baseLayout : ''
  const pageAt = (i) => (rawPages && rawPages[i] && typeof rawPages[i] === 'object' ? rawPages[i] : {})
  const prevTheme = studioTrim(compact(pageAt(pageIndex - 1).theme ?? options.prevTheme), 120)
  const nextTheme = studioTrim(compact(pageAt(pageIndex + 1).theme ?? options.nextTheme), 120)
  const currentTheme = studioTrim(compact(pageAt(pageIndex).theme ?? options.currentTheme), STUDIO_COMIC_THEME_MAX)
  const outline = studioTrim(compact(options.outline ?? options.seriesOutline), STUDIO_OUTLINE_MAX)
  const fallbackPage = () => placeholderComicPage(source, pageIndex, baseLayout)

  let parsed = null
  try {
    const lines = [
      `请只重新规划下面这套 ${total} 页漫画分镜中的第 ${pageIndex + 1} 页。`,
      `故事素材：${source}`,
    ]
    if (outline) lines.push(`全组总纲：${outline}`)
    if (prevTheme) lines.push(`上一页画面（本页需自然承接）：${prevTheme}`)
    if (currentTheme) lines.push(`本页原画面：${currentTheme}`)
    if (nextTheme) lines.push(`下一页画面（本页需做好铺垫）：${nextTheme}`)
    lines.push(
      layoutMode === 'fixed'
        ? `本页图型固定为 ${fixedLayout}，layout 一律填 "${fixedLayout}"。`
        : `本页的 layout 从以下漫画分镜图型编号中选择：${comicLayoutPromptList(catalog) || 'SB-002'}`,
      'theme 必须是看得见的动作与画面（不要抽象概括）；text 为页内文字（旁白/对话/标题），长度受限；title 为短标题。',
      '只输出 JSON 对象：{"title":"...","theme":"...","text":"...","layout":"SB-002"}',
    )
    if (Array.isArray(options.characterNotes) && options.characterNotes.length) {
      lines.push(`角色设定：${options.characterNotes.join('；')}`)
    }
    const rawText = await invokeTextModel(runtime, {
      task: 'studio-comic-plan-page',
      system: '你是漫画分镜规划助手。严格按要求只输出 JSON，不要输出解释或多余文字。',
      user: lines.join('\n'),
      maxTokens: 1400,
    })
    parsed = extractJson(rawText)
  } catch {
    parsed = null
  }

  let candidate = null
  if (Array.isArray(parsed)) candidate = parsed[0] ?? null
  else if (isObject(parsed) && Array.isArray(parsed.pages)) candidate = parsed.pages[0] ?? null
  else if (isObject(parsed)) candidate = parsed
  const hasContent = typeof candidate === 'string'
    ? Boolean(compact(candidate))
    : isObject(candidate) && Boolean(compact(candidate.theme ?? candidate.scene ?? candidate.topic ?? candidate.desc ?? candidate.title ?? candidate.text ?? candidate.copy ?? candidate.caption))
  if (!hasContent) {
    return { mode: 'comic', source: 'fallback', pageIndex, total, page: fallbackPage() }
  }
  const page = normalizeComicPage(candidate, pageIndex, {
    source, layoutMode, fixedLayout, baseLayout, catalog,
  })
  return { mode: 'comic', source: 'ai', pageIndex, total, page }
}

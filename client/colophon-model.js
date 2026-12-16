// 完稿落印与出刊小票纯函数模型：计算篇幅、打磨稿次、历时、今年序次与落印记录。
import { cleanDisplayTitle } from '../src/article.js'
import { formatColophon } from './ui-skin.js'

const DRAFT_PUSHED_KEY = 'dsh-xiaoyue-write-flow:colophon-draft-pushed:v1'
const MAX_TRACKED_PUSHES = 240

export const SEAL_PRESETS = {
  draft: {
    id: 'draft',
    top: '付',
    bottom: '梓',
    kindLabel: '付梓校样单',
    defaultSubline: '已推送至微信公众号草稿箱，静候校定发出。',
    footerNote: '原稿留档 · 随时可回溯',
  },
  published: {
    id: 'published',
    top: '已',
    bottom: '刊',
    kindLabel: '出刊印记单',
    defaultSubline: '这篇稿件已正式刊出，留存一张纸本压印。',
    footerNote: '已刊留档 · 纸本压印',
  },
}

export const PAPER_STOCKS = [
  { id: 'xuan', label: '宣纸白', swatch: '#fbf9f4' },
  { id: 'kraft', label: '玉扣黄', swatch: '#efe5d2' },
  { id: 'darkroom', label: '暗房黑', swatch: '#1d1b18' },
]

export const SLIP_LAYOUTS = [
  { id: 'slip', label: '长票 · 校样单' },
  { id: 'exlibris', label: '横笺 · 藏书票' },
]

const pad2 = value => String(value).padStart(2, '0')
const pad3 = value => String(Math.max(1, value)).padStart(3, '0')

function readPushedMap(storage) {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return {}
  try {
    const parsed = JSON.parse(store.getItem(DRAFT_PUSHED_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writePushedMap(map, storage) {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return
  try {
    const entries = Object.entries(map).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, MAX_TRACKED_PUSHES)
    store.setItem(DRAFT_PUSHED_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // 存储空间不足或受限时静默降级
  }
}

/** 这篇稿件之前是否已经推送过公众号草稿箱。 */
export function hasEverPushedDraft(articleId, storage) {
  if (!articleId) return false
  const map = readPushedMap(storage)
  return Boolean(map[articleId])
}

/**
 * 记录一次成功推送草稿箱；返回 true 表示「这是该篇首次推送」（适合自动落印）。
 */
export function markDraftPushed(articleId, { now = Date.now(), storage } = {}) {
  if (!articleId) return false
  const map = readPushedMap(storage)
  const isFirst = !map[articleId]
  map[articleId] = now
  writePushedMap(map, storage)
  return isFirst
}

/** 计算从建稿到落印的历时，给出克制自然的中文表达。 */
export function formatWritingSpan(createdAt, endAt) {
  const start = Date.parse(createdAt ?? '')
  const end = typeof endAt === 'number' ? endAt : Date.parse(endAt ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return { value: '当日', unit: '成稿' }
  }
  const diffMs = end - start
  const mins = Math.round(diffMs / 60000)
  if (mins < 5) return { value: '当日', unit: '成稿' }
  if (mins < 60) return { value: String(mins), unit: '分钟' }
  const hours = Math.round(diffMs / 3600000)
  if (hours < 24) return { value: String(hours), unit: '小时' }
  const days = Math.max(1, Math.round(diffMs / 86400000))
  return { value: String(days), unit: '天' }
}

/**
 * 计算某篇稿件在指定年份内的序次（今年第 N 篇）。
 * - 统计当年全部已发布稿件（含已归档），归档不应抹除既有发表序次；
 * - 若目标稿件已发布，按当年所有已发布稿件的时间顺序排位；
 * - 若目标稿件尚未发布（付梓态），排在当年已发布篇数之后（即 publishedInYear + 1）。
 */
export function computeYearlySequence(articles, targetArticle, referenceTime = Date.now()) {
  const refDate = new Date(referenceTime)
  const year = Number.isNaN(refDate.getTime()) ? new Date().getFullYear() : refDate.getFullYear()
  const list = Array.isArray(articles) ? articles : []
  const publishedInYear = list
    .filter(item => {
      if (!item || !item.publishedAt) return false
      const d = new Date(item.publishedAt)
      return !Number.isNaN(d.getTime()) && d.getFullYear() === year
    })
    .sort((a, b) => {
      const diff = Date.parse(a.publishedAt) - Date.parse(b.publishedAt)
      return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id))
    })

  if (targetArticle?.id) {
    const idx = publishedInYear.findIndex(item => item.id === targetArticle.id)
    if (idx >= 0) return idx + 1
  }
  return publishedInYear.length + 1
}

export function formatStampedAt(timestamp) {
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function formatShortSlipDate(timestamp) {
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`
}

const NO_LINE_START = new Set(Array.from('，。！？；：、》」】）〉〕〗』”’.,!?;:)]}%…—～·'))
const NO_LINE_END = new Set(Array.from('《「【（〈〔〖『“‘(['))
const TRAILING_WEAK_PUNCT = /[，、；：—\-·\s]+$/

function tokenizeEditorialText(text) {
  const tokens = []
  const raw = String(text || '').replace(/\s+/g, ' ').trim()
  let i = 0
  while (i < raw.length) {
    const ch = raw[i]
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1
      while (j < raw.length && /[A-Za-z0-9._+-]/.test(raw[j])) j += 1
      // 型号中的版本号与名称同行，例如 Step 5、GPT 5.2。
      if (/[A-Za-z]/.test(ch) && raw[j] === ' ' && /[0-9]/.test(raw[j + 1])) {
        j += 2
        while (j < raw.length && /[A-Za-z0-9._+-]/.test(raw[j])) j += 1
      }
      tokens.push(raw.slice(i, j))
      i = j
    } else {
      tokens.push(ch)
      i += 1
    }
  }
  return tokens
}

/**
 * 面向中文书刊的 Canvas 断行算法：
 * - 遵守基本避头尾（行首不出现逗号/句号/右括号等，行尾不留左引号/书名号）；
 * - 英文/数字词组尽量整词换行；
 * - 末行截断时自动清掉省略号前的弱标点（避免出现「实测，…」）。
 */
export function wrapEditorialLines(text, measureWidth, maxWidth, maxLines = 2) {
  const tokens = tokenizeEditorialText(text)
  if (!tokens.length || maxLines <= 0) return []
  const lines = []
  let curTokens = []

  const truncateTail = rawTail => {
    const clean = String(rawTail || '').trimStart()
    if (measureWidth(clean) <= maxWidth) return clean
    const chars = Array.from(clean)
    while (chars.length > 1) {
      chars.pop()
      const candidate = chars.join('').replace(TRAILING_WEAK_PUNCT, '')
      if (measureWidth(`${candidate}…`) <= maxWidth) {
        return `${candidate}…`
      }
    }
    return `${chars[0] || ''}…`
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!curTokens.length && token === ' ') continue
    const curText = curTokens.join('')
    const nextText = curText + token

    if (measureWidth(nextText) <= maxWidth) {
      curTokens.push(token)
      continue
    }

    // 最后一行直接截断并收尾
    if (lines.length === maxLines - 1) {
      lines.push(truncateTail(curText + tokens.slice(i).join('')))
      return lines
    }

    // 禁行首标点：优先极轻度悬挂，否则将前一个字/词带到下一行（追い出し）
    if (NO_LINE_START.has(token) && curTokens.length > 0) {
      if (measureWidth(nextText) <= maxWidth * 1.045) {
        curTokens.push(token)
        lines.push(curTokens.join('').trimEnd())
        curTokens = []
        continue
      }
      if (curTokens.length > 1) {
        const carried = [curTokens.pop()]
        while (curTokens.length > 1 && NO_LINE_END.has(curTokens[curTokens.length - 1])) {
          carried.unshift(curTokens.pop())
        }
        lines.push(curTokens.join('').trimEnd())
        curTokens = []
        tokens.splice(i, 1, ...carried, token)
        i -= 1
        continue
      }
    }

    // 禁行尾标点：左引号、左书名号等带到下一行开头
    const carried = []
    while (curTokens.length > 1 && NO_LINE_END.has(curTokens[curTokens.length - 1])) {
      carried.unshift(curTokens.pop())
    }

    if (curTokens.length > 0) {
      lines.push(curTokens.join('').trimEnd())
      curTokens = []
      const nextQueue = token === ' ' ? carried : [...carried, token]
      if (nextQueue.length) {
        tokens.splice(i, 1, ...nextQueue)
        i -= 1
      }
    } else {
      // 单个超长英文词兜底按字符切分，并将剩余尾串重新入队参与测量与末行截断
      const chars = Array.from(token)
      let head = ''
      let splitAt = 0
      while (splitAt < chars.length && measureWidth(head + chars[splitAt]) <= maxWidth) {
        head += chars[splitAt]
        splitAt += 1
      }
      if (!head) {
        head = chars[0]
        splitAt = 1
      }
      lines.push(head)
      const tail = chars.slice(splitAt).join('')
      if (tail) {
        tokens.splice(i, 1, tail)
        i -= 1
      }
    }
  }

  if (curTokens.length > 0) {
    const rem = curTokens.join('').trimEnd()
    lines.push(measureWidth(rem) <= maxWidth ? rem : truncateTail(rem))
  }
  return lines.slice(0, maxLines)
}

// 先保证标题完整，再在相同行数内收窄行宽，让末行不只剩几个字。
export function fitSlipTitle(title, measure, width, wide) {
  const maxLines = wide ? 3 : 4
  for (let size = wide ? 29 : 33; size >= 22; size--) {
    const wrap = (limit, count) => wrapEditorialLines(title, str => measure(str, size), limit, count)
    let lines = wrap(width, maxLines + 1)
    if (lines.length > maxLines || lines.some(line => measure(line, size) > width * 1.01)) {
      if (size > 22) continue
      lines = wrap(width, maxLines)
    }
    if (lines.length > 1 && !lines.at(-1).endsWith('…')) {
      const count = lines.length
      for (let limit = width - 6; limit > width / 2; limit -= 6) {
        const candidate = wrap(limit, count + 1)
        if (candidate.length !== count) break
        if (candidate.every(line => measure(line, size) <= width)) lines = candidate
      }
    }
    return { lines, size }
  }
}

function extractCleanExcerpt(meta, article) {
  const fromMeta = String(meta?.excerpt || '').replace(/\s+/g, ' ').trim()
  if (fromMeta) return fromMeta
  if (Array.isArray(article?.blocks)) {
    for (const block of article.blocks) {
      if (!block || (block.type && block.type !== 'p' && block.type !== 'paragraph' && block.type !== 'quote')) continue
      const text = String(block.text || '').replace(/\s+/g, ' ').trim()
      if (text.length >= 12) return text
    }
  }
  return ''
}

/**
 * 组装出刊小票的完整展示数据。全部来自本地稿件与设置，零网络/AI 开销。
 */
export function buildColophonSlipData({
  article = null,
  meta = null,
  articles = [],
  colophonName = '',
  mode = 'draft',
  styleName = '',
  paletteName = '',
  stampedAt = null,
  now = Date.now(),
} = {}) {
  const resolvedMode = mode === 'published' ? 'published' : 'draft'
  const seal = SEAL_PRESETS[resolvedMode]
  const source = meta || article || {}
  const articleId = source.id || article?.id || ''
  const rawTitle = cleanDisplayTitle(article?.title || meta?.title || source.topic || '') || '未命名文章'
  const chars = typeof meta?.chars === 'number'
    ? meta.chars
    : Array.isArray(article?.blocks)
      ? article.blocks.reduce((sum, b) => sum + String(b?.text || '').replace(/\s+/g, '').length, 0)
      : 0
  const revisionCount = typeof meta?.revisionCount === 'number'
    ? meta.revisionCount
    : 0
  const draftRounds = Math.max(1, revisionCount + 1)

  const refTime = stampedAt
    ? Date.parse(stampedAt)
    : (resolvedMode === 'published' && source.publishedAt ? Date.parse(source.publishedAt) : now)
  const effectiveTime = Number.isFinite(refTime) ? refTime : now

  const span = formatWritingSpan(meta?.createdAt || article?.createdAt, effectiveTime)
  const sequence = computeYearlySequence(articles, { id: articleId, publishedAt: source.publishedAt }, effectiveTime)
  const issueNo = `NO. ${pad3(sequence)}`
  const excerpt = extractCleanExcerpt(meta, article)

  let subline = excerpt || seal.defaultSubline
  if (resolvedMode === 'draft' && (styleName || paletteName)) {
    const spec = [styleName, paletteName].filter(Boolean).join(' · ')
    subline = `已入公众号草稿箱  /  ${spec}`
  }

  return {
    articleId,
    mode: resolvedMode,
    seal,
    kindLabel: seal.kindLabel,
    issueNo,
    shortDate: formatShortSlipDate(effectiveTime),
    stampedAtLabel: `${formatStampedAt(effectiveTime)} 落印`,
    title: rawTitle,
    excerpt,
    subline,
    coverId: meta?.coverId || article?.cover?.id || null,
    chars,
    draftRounds,
    span,
    sequence,
    colophon: formatColophon(colophonName),
    footerNote: seal.footerNote,
    timestamp: effectiveTime,
  }
}

/** 供剪贴板不支持图片写入时降级复制的纯文本印记摘要。 */
export function formatColophonPlainText(slip) {
  if (!slip) return ''
  return [
    `【${slip.kindLabel} · ${slip.issueNo}】`,
    `《${slip.title}》`,
    `${slip.chars.toLocaleString('zh-CN')} 字 · 打磨 ${slip.draftRounds} 稿 · 历时 ${slip.span.value}${slip.span.unit} · 今年第 ${slip.sequence} 篇`,
    `${slip.colophon} · ${slip.stampedAtLabel}`,
  ].join('\n')
}

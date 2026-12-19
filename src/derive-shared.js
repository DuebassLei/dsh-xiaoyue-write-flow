import { contentFingerprint } from './content-fingerprint.js'
import { normalizePersonalTemplateSnapshot } from './xhs-template-shared.js'
import { normalizeVisualMatch } from './xhs-visual-match.js'
export const DERIVE_PLATFORMS = ['thread', 'xhs', 'article']
export const THREAD_VARIANTS = ['jike', 'x']
export const ARTICLE_TARGETS = ['toutiao', 'baijiahao']
export const MARKDOWN_TARGETS = ['zhihu', 'juejin', 'blog']
export const XHS_CARD_KINDS = ['cover', 'compare', 'steps', 'metrics', 'grid', 'list', 'quote', 'end']
export const XHS_DECK_STYLES = ['tech', 'editorial', 'bold']
export const XHS_STYLE_PRESETS = ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme']

export const DERIVE_LIMITS = {
  thread: {
    minPosts: 3,
    maxPosts: 15,
    x: { maxWeighted: 270 }, // X 预留 "12/15 " 编号空间
    jike: { maxChars: 500 },
  },
  article: {
    title: 30,
    summary: [40, 120],
    tags: [2, 5],
    tagChars: 12,
    body: [600, 6000],
    designPrompt: 6000,
  },
  xhs: {
    title: 20,
    body: [100, 1000],
    tags: [3, 10],
    tagChars: 15,
    cards: [5, 8],
    heading: 16,
    badge: 20,
    accent: 24,
    callout: 48,
    cardTags: [0, 4],
    cardTagChars: 12,
    cardHtml: 16000,
    pageCss: 4000,
    customCss: 4000,
    totalDeckMarkup: 120000,
    designPrompt: 6000,
    cardPrompt: 3000,
    referenceImages: 10,
    referenceImagesPerCard: 2,
    sharedReferenceImages: 1,
    maxRuns: 12,
    maxCompareRuns: 4,
    personalTemplateSpecBytes: 65536,
    personalTemplateSnapshotBytes: 16384,
    cover: { lines: [0, 2], lineChars: 28 },
    compare: { lines: [2, 6], lineChars: 34 },
    steps: { lines: [3, 4], lineChars: 30 },
    metrics: { lines: [2, 4], lineChars: 32 },
    grid: { lines: [2, 4], lineChars: 36 },
    list: { lines: [2, 5], lineChars: 28 },
    quote: { lines: [1, 3], lineChars: 48 },
    end: { lines: [0, 5], lineChars: 36 },
  },
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/
const CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g
const CARD_KINDS = new Set(XHS_CARD_KINDS)
const HEADING_REQUIRED_KINDS = new Set(['cover', 'compare', 'steps', 'metrics', 'grid', 'list'])
const fail = (message, status = 502, extra = {}) => Object.assign(new Error(message), { status }, extra)

const ALLOWED_HTML_TAGS = new Set([
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'main', 'footer', 'section', 'article', 'aside', 'figure', 'figcaption', 'time',
  'strong', 'b', 'em', 'i', 'u', 's', 'mark', 'small', 'sub', 'sup',
  'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'hr', 'br',
  'img', 'svg', 'defs', 'pattern', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'stop', 'use', 'symbol',
  'g', 'text', 'tspan', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
])

const SVG_CANONICAL_TAGS = {
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
}

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

const ALLOWED_HTML_ATTRS = new Set([
  'id', 'class', 'style', 'src', 'alt', 'title', 'width', 'height',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode',
  'text-anchor', 'dominant-baseline', 'alignment-baseline', 'dx', 'dy',
  'colspan', 'rowspan', 'viewbox', 'preserveaspectratio',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'clip-path', 'clip-rule', 'mask', 'href', 'xlink:href',
  'patternunits', 'patterncontentunits', 'patterntransform',
  'gradientunits', 'gradienttransform', 'spreadmethod', 'clippathunits', 'maskunits',
  'offset', 'stop-color', 'stop-opacity',
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'opacity', 'transform',
])

const SVG_CANONICAL_ATTRS = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  patternunits: 'patternUnits',
  patterncontentunits: 'patternContentUnits',
  patterntransform: 'patternTransform',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  clippathunits: 'clipPathUnits',
  maskunits: 'maskUnits',
}

const SAFE_SVG_ID_RE = /^[a-zA-Z_][a-zA-Z0-9_:-]{0,63}$/
const SAFE_SVG_LOCAL_URL_RE = /^url\(\s*['"]?#[a-zA-Z_][a-zA-Z0-9_:-]{0,63}['"]?\s*\)$/i
const DANGEROUS_STYLE_URL_RE = /url\s*\(\s*(?!['"]?#[a-zA-Z_][a-zA-Z0-9_:-]{0,63}['"]?\s*\))/i

const SVG_STRICT_ATTR_PATTERNS = {
  viewbox: /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){3}\s*$/,
  preserveaspectratio: /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/,
  width: /^(?:auto|(?:\d+\.?\d*|\.\d+)(?:px|%)?)$/i,
  height: /^(?:auto|(?:\d+\.?\d*|\.\d+)(?:px|%)?)$/i,
  r: /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  rx: /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  ry: /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  fr: /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  'stroke-width': /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  x: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  y: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  x1: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  y1: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  x2: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  y2: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  cx: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  cy: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  fx: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  fy: /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  'stroke-dashoffset': /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/,
  opacity: /^(?:\d+\.?\d*|\.\d+)%?$/,
  'fill-opacity': /^(?:\d+\.?\d*|\.\d+)%?$/,
  'stroke-opacity': /^(?:\d+\.?\d*|\.\d+)%?$/,
  'stop-opacity': /^(?:\d+\.?\d*|\.\d+)%?$/,
  offset: /^(?:\d+\.?\d*|\.\d+)%?$/,
  'stroke-miterlimit': /^(?:\d+\.?\d*|\.\d+)$/,
  'stroke-dasharray': /^(?:none|(?:\d+\.?\d*|\.\d+)(?:px|%)?(?:[\s,]+(?:\d+\.?\d*|\.\d+)(?:px|%)?)*)$/,
  'stroke-linecap': /^(?:butt|round|square)$/,
  'stroke-linejoin': /^(?:miter|round|bevel|miter-clip|arcs)$/,
  'fill-rule': /^(?:nonzero|evenodd)$/,
  'clip-rule': /^(?:nonzero|evenodd)$/,
  patternunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  patterncontentunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  gradientunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  clippathunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  maskunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  spreadmethod: /^(?:pad|reflect|repeat)$/,
  points: /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){3,}\s*$/,
  d: /^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/,
  transform: /^\s*(?:(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){0,5}\s*\)\s*)+$/,
  patterntransform: /^\s*(?:(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){0,5}\s*\)\s*)+$/,
  gradienttransform: /^\s*(?:(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){0,5}\s*\)\s*)+$/,
}

const ALLOWED_SEMANTIC_COLORS = new Set([
  '#15803D', '#16A34A', '#E5F7ED', '#E6F7EE', '#27C93F', '#DCFCE7',
  '#E11D48', '#FFF1F0', '#FF5F56', '#FEE2E2', '#C83E31',
  '#FFBD2E', '#FACC15', '#FFF09E', '#FFF3B0', '#FFF3A1', '#FEF9C3',
])

const DATA_IMAGE_URI_RE = /data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+/gi

export function htmlMarkupLength(text) {
  if (typeof text !== 'string' || !text) return 0
  // 本地上传的 base64 截图体积大但不属于 HTML 标签预算，按 64 字符占位计入结构预算
  return text.replace(DATA_IMAGE_URI_RE, 'data:image/local;base64,placeholder').length
}

export function sanitizeReferenceImages(list, { maxCount = 3, maxChars = 650_000 } = {}) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    if (out.length >= maxCount) break
    const raw = typeof item === 'string' ? item.trim() : typeof item?.dataUrl === 'string' ? item.dataUrl.trim() : ''
    if (!raw || raw.length > maxChars) continue
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw)
    if (!match) continue
    const mediaType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
    out.push(`data:${mediaType};base64,${match[2]}`)
  }
  return out
}

export function normalizeXhsReferencePlan(rawPlan, { cards = [], referenceImageIds = [] } = {}) {
  if (!rawPlan || typeof rawPlan !== 'object') return null
  const uploadedIds = Array.isArray(referenceImageIds) && referenceImageIds.length
    ? new Set(referenceImageIds)
    : null
  const images = []
  const roles = new Map()
  for (const item of Array.isArray(rawPlan.images) ? rawPlan.images : []) {
    const id = typeof item?.id === 'string' ? item.id : ''
    const role = item?.role
    if (!/^ref-(?:[1-9]|10)$/.test(id) || !['cover', 'content', 'style'].includes(role)) continue
    if (uploadedIds && !uploadedIds.has(id)) continue
    if (roles.has(id)) continue
    const reason = typeof item.reason === 'string'
      ? item.reason.replace(/[\r\n]+/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 120)
      : ''
    images.push({ id, role, reason })
    roles.set(id, role)
  }
  if (!images.length) return null

  const sharedImageIds = []
  for (const id of Array.isArray(rawPlan.sharedImageIds) ? rawPlan.sharedImageIds : []) {
    if (roles.get(id) !== 'style' || sharedImageIds.includes(id)) continue
    if (sharedImageIds.length >= DERIVE_LIMITS.xhs.sharedReferenceImages) break
    sharedImageIds.push(id)
  }

  const pagesByNumber = new Map()
  for (const item of Array.isArray(rawPlan.pages) ? rawPlan.pages : []) {
    const page = item?.page
    if (!Number.isInteger(page) || page < 1 || page > cards.length) continue
    for (const id of Array.isArray(item.imageIds) ? item.imageIds : []) {
      const role = roles.get(id)
      if (!role || (role === 'cover' && page !== 1) || (role === 'content' && page === 1)) continue
      const entry = pagesByNumber.get(page) ?? { page, imageIds: [] }
      if (entry.imageIds.includes(id)) continue
      if (entry.imageIds.length >= DERIVE_LIMITS.xhs.referenceImagesPerCard) continue
      entry.imageIds.push(id)
      pagesByNumber.set(page, entry)
    }
  }
  const pages = [...pagesByNumber.values()].filter(item => item.imageIds.length).sort((a, b) => a.page - b.page)
  return { images, sharedImageIds, pages }
}

export function selectXhsReferenceImages(referenceImages, referencePlan, cardIndex) {
  if (!Array.isArray(referenceImages) || !referencePlan) return []
  const page = referencePlan.pages?.find(item => item.page === cardIndex + 1)
  const ids = [...(referencePlan.sharedImageIds ?? []), ...(page?.imageIds ?? [])]
  const seen = new Set()
  const selected = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    const match = /^ref-(?:[1-9]|10)$/.exec(id)
    if (!match) continue
    const index = Number(id.slice(4)) - 1
    const item = referenceImages[index]
    const dataUrl = typeof item === 'string' ? item : item?.dataUrl
    if (typeof dataUrl !== 'string' || !dataUrl) continue
    selected.push({ id, dataUrl })
  }
  return selected
}

export function parseDataImageUri(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl ?? '').trim())
  if (!match) return null
  const mediaType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
  return { mediaType, data: match[2] }
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function sanitizeCardImageUrl(url) {
  if (typeof url !== 'string') return ''
  const s = url.trim()
  if (!s) return ''
  if (
    s.startsWith('https://') ||
    /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(s) ||
    s.startsWith('dsh-xiaoyue-write-flow/') ||
    s.startsWith('blob:') ||
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(s)
  ) {
    return s
  }
  return ''
}

const CSS_STRUCTURAL_CODEPOINTS = new Set([0x3b, 0x7b, 0x7d, 0x3c, 0x3e])

export function decodeCssEscapes(input) {
  if (typeof input !== 'string' || !input.includes('\\')) return String(input ?? '')
  return input
    .replace(/\\\r?\n/g, '')
    .replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|\\([^\r\n\f0-9a-fA-F])/g, (_, hex, ch) => {
      if (ch !== undefined) {
        return /[;{}<>]/.test(ch) ? '\ufffd' : ch
      }
      const cp = Number.parseInt(hex, 16)
      if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) || CSS_STRUCTURAL_CODEPOINTS.has(cp)) {
        return '\ufffd'
      }
      return String.fromCodePoint(cp)
    })
}

export function sanitizeInlineStyle(rawStyle) {
  if (typeof rawStyle !== 'string' || !rawStyle.trim()) return ''
  const dangerous = /(?:image-set\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:|@import|<\/style|<script|data:text\/html)/i
  const parts = rawStyle.split(';')
  const kept = []
  for (const part of parts) {
    const idx = part.indexOf(':')
    if (idx === -1) continue
    const prop = decodeCssEscapes(part.slice(0, idx)).trim()
    let val = decodeCssEscapes(part.slice(idx + 1)).trim()
    if (!prop || !val) continue
    if (/[\ufffd;{}<>]/.test(prop) || /[\ufffd;{}<>]/.test(val)) continue
    if (!/^(?:--[a-z0-9-]+|[a-z-]+)$/i.test(prop)) continue
    if (dangerous.test(prop) || dangerous.test(val) || DANGEROUS_STYLE_URL_RE.test(val)) continue
    if (prop.toLowerCase() === 'position' && /^fixed\b/i.test(val)) {
      val = val.replace(/^fixed\b/i, 'absolute')
    }
    kept.push(`${prop}:${val}`)
  }
  return kept.join(';')
}

export function splitTopLevelCommas(input) {
  const str = String(input ?? '')
  const out = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (quote) {
      if (ch === '\\') i += 1
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(' || ch === '[') {
      depth += 1
    } else if (ch === ')' || ch === ']') {
      if (depth > 0) depth -= 1
    } else if (ch === ',' && depth === 0) {
      out.push(str.slice(start, i))
      start = i + 1
    }
  }
  out.push(str.slice(start))
  return out
}

export function sanitizeXhsCss(rawCss, { scope = '.xhs-artboard', maxChars = DERIVE_LIMITS.xhs.customCss } = {}) {
  if (typeof rawCss !== 'string' || !rawCss.trim()) return ''
  let s = decodeCssEscapes(
    rawCss
      .replace(/\u0000/g, '')
      .replace(/<\/?style\b[^>]*>/gi, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/<!--[\s\S]*?-->/g, ''),
  )
    // 剥离带语句的 at-rules（@import / @charset / @namespace）
    .replace(/@(?:import|charset|namespace)\b[^;]*;?/gi, '')
    // 剥离带块的危险/外部 at-rules（@font-face / @keyframes / @media / @supports 等）
    .replace(/@[a-z-]+\b[^{;]*\{(?:[^{}]*|\{[^{}]*\})*\}/gi, '')

  const rules = []
  let totalLen = 0
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g
  let match
  while ((match = ruleRe.exec(s)) !== null) {
    const rawSelectors = match[1].trim()
    const rawBody = match[2].trim()
    if (!rawSelectors || !rawBody) continue
    if (rawSelectors.startsWith('@')) continue
    const cleanDecls = sanitizeInlineStyle(rawBody)
    if (!cleanDecls) continue

    const scopedList = []
    for (const part of splitTopLevelCommas(rawSelectors)) {
      const sel = part.trim()
      if (!sel || sel.includes('<')) continue
      if (/^(?:html|body|:root|:host)$/i.test(sel)) {
        scopedList.push(scope)
      } else if (sel === '*') {
        scopedList.push(`${scope} *`)
      } else if (/^(?:html|body|:root|:host)\s+/i.test(sel)) {
        scopedList.push(`${scope} ${sel.replace(/^(?:html|body|:root|:host)\s+/i, '')}`)
      } else if (sel.startsWith(scope)) {
        scopedList.push(sel)
      } else {
        scopedList.push(`${scope} ${sel}`)
      }
    }
    if (!scopedList.length) continue
    const ruleText = `${scopedList.join(', ')} { ${cleanDecls.replace(/;/g, '; ')}; }`
    if (totalLen + ruleText.length + 1 > maxChars) break
    rules.push(ruleText)
    totalLen += ruleText.length + 1
  }
  return rules.join('\n').trim()
}

// SVG groups can contain raw strings after an older sanitizer stripped text tags.
// Only text/tspan paint glyphs. Keep real HTML copy and standalone image cards.
export function missingXhsSvgCopy(html) {
  if (!/<svg\b/i.test(html) || /<img\b/i.test(html)) return false
  const outside = html.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, svg =>
    [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)].map(m => m[1]).join(''))
  return !outside.replace(/<[^>]*>|&nbsp;|&#160;|\s/gi, '')
}

export function sanitizeXhsCardHtml(rawHtml) {
  if (typeof rawHtml !== 'string') return ''
  let s = rawHtml.replace(/\u0000/g, '').trim()
  if (!s) return ''
  s = s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|xhs[-_]page[-_]style|xhs[-_]style|iframe|object|embed|form|frameset|applet|base|meta|link|foreignobject|noscript|template)\b[\s\S]*?>[\s\S]*?<\/\1>/gi, '')
    // 若模型被截断导致 <style>/<xhs-page-style> 未闭合，连同其后未闭合样式块一并剥离
    .replace(/<(style|xhs[-_]page[-_]style|xhs[-_]style)\b[^>]*>[\s\S]*$/gi, '')
    .replace(/<(script|style|xhs[-_]page[-_]style|xhs[-_]style|iframe|object|embed|form|frameset|applet|base|meta|link|foreignobject|noscript|template|input|button|textarea|select)\b[^>]*\/?>/gi, '')
    .trim()

  // 防御兜底：若 HTML 开头意外残留了未包裹在标签内的裸 CSS 规则（如 ".xhs-artboard .p2-duel { display:grid; }"），在第一个 HTML 标签前剥离
  const firstTagIdx = s.indexOf('<')
  if (firstTagIdx > 0) {
    const leadingText = s.slice(0, firstTagIdx)
    if (/(?:^|\s)[.#a-zA-Z_-][^{}<>]*\{[^{}<>]*:[^{}<>]*\}/.test(leadingText)) {
      const cleanedPrefix = leadingText.replace(/[.#@a-zA-Z0-9_:*[\]="',>+~\-\s()]+\{[^{}]*\}/g, '').trim()
      s = `${cleanedPrefix ? `${cleanedPrefix}\n` : ''}${s.slice(firstTagIdx)}`
    }
  }

  // 严格标签与属性白名单重写
  s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*?)?(\/?)>/g, (full, slash, tagName, rawAttrs = '', selfClose = '') => {
    const lowerTag = tagName.toLowerCase()
    if (!ALLOWED_HTML_TAGS.has(lowerTag)) return ''
    const emitTag = SVG_CANONICAL_TAGS[lowerTag] || lowerTag
    if (slash) return `</${emitTag}>`

    const cleanAttrs = []
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    let m
    while ((m = attrRe.exec(rawAttrs)) !== null) {
      const attrName = m[1]
      const lowerAttr = attrName.toLowerCase()
      const val = m[2] ?? m[3] ?? m[4] ?? ''
      if (lowerAttr.startsWith('on')) continue
      const allowed = ALLOWED_HTML_ATTRS.has(lowerAttr) || /^data-(?:xhs|img)-[a-z0-9-]+$/i.test(lowerAttr)
      if (!allowed) continue

      if (lowerAttr === 'src') {
        if (lowerTag !== 'img') continue
        const safeUrl = sanitizeCardImageUrl(val)
        if (!safeUrl) continue
        cleanAttrs.push(`src="${safeUrl.replace(/"/g, '&quot;')}"`)
      } else if (lowerAttr === 'href' || lowerAttr === 'xlink:href') {
        if (lowerTag !== 'use') continue
        const trimmed = String(val).trim()
        if (!/^#[a-zA-Z_][a-zA-Z0-9_:-]{0,63}$/.test(trimmed)) continue
        cleanAttrs.push(`href="${trimmed}"`)
      } else if (lowerAttr === 'id') {
        const trimmed = String(val).trim()
        if (!SAFE_SVG_ID_RE.test(trimmed)) continue
        cleanAttrs.push(`id="${trimmed}"`)
      } else if (lowerAttr === 'clip-path' || lowerAttr === 'mask') {
        const trimmed = String(val).trim()
        if (!trimmed || DANGEROUS_STYLE_URL_RE.test(trimmed) || /(?:javascript\s*:|data\s*:|https?:|\/\/)/i.test(trimmed)) continue
        cleanAttrs.push(`${lowerAttr}="${trimmed.replace(/[<>"]/g, '')}"`)
      } else if ((lowerAttr === 'fill' || lowerAttr === 'stroke') && /url\s*\(/i.test(val)) {
        const trimmed = String(val).trim()
        if (!SAFE_SVG_LOCAL_URL_RE.test(trimmed)) continue
        cleanAttrs.push(`${lowerAttr}="${trimmed.replace(/[<>"]/g, '')}"`)
      } else if (lowerAttr === 'style') {
        const safeStyle = sanitizeInlineStyle(val)
        if (!safeStyle) continue
        cleanAttrs.push(`style="${safeStyle.replace(/"/g, '&quot;')}"`)
      } else {
        const safeVal = String(val).replace(/[<>"]/g, '').replace(CONTROL_CHARS_GLOBAL, '').trim()
        if (Object.hasOwn(SVG_STRICT_ATTR_PATTERNS, lowerAttr) && !SVG_STRICT_ATTR_PATTERNS[lowerAttr].test(safeVal)) {
          continue
        }
        const emitName = SVG_CANONICAL_ATTRS[lowerAttr] || lowerAttr
        cleanAttrs.push(`${emitName}="${safeVal}"`)
      }
    }
    const attrText = cleanAttrs.length ? ` ${cleanAttrs.join(' ')}` : ''
    const closing = selfClose || VOID_HTML_TAGS.has(lowerTag) ? ' /' : ''
    return `<${emitTag}${attrText}${closing}>`
  })

  if (htmlMarkupLength(s) > DERIVE_LIMITS.xhs.cardHtml) {
    // 若非 base64 的 HTML 标签文本仍超过预算，仅在不含 data:image 截断风险时按上限裁剪
    const placeholders = []
    const masked = s.replace(DATA_IMAGE_URI_RE, uri => {
      const token = `__XHS_DATA_URI_${placeholders.length}__`
      placeholders.push(uri)
      return token
    })
    let trimmed = masked.slice(0, DERIVE_LIMITS.xhs.cardHtml)
    const lastClose = trimmed.lastIndexOf('>')
    if (lastClose > DERIVE_LIMITS.xhs.cardHtml * 0.5) {
      trimmed = trimmed.slice(0, lastClose + 1)
    }
    s = trimmed.replace(/__XHS_DATA_URI_(\d+)__/g, (_, idx) => placeholders[Number(idx)] ?? '')
  }

  return s.trim()
}

function canonicalHex6(value) {
  if (typeof value !== 'string') return ''
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(value.trim())
  if (!m) return ''
  const raw = m[1].toUpperCase()
  if (raw.length === 3) return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
  return `#${raw.slice(0, 6)}`
}

function collectAllowedPaletteHexes(options) {
  if (!options) return null
  const set = new Set()
  const add = val => {
    const hex = canonicalHex6(val)
    if (hex) set.add(hex)
  }
  if (Array.isArray(options) || options instanceof Set) {
    for (const item of options) add(item)
  } else if (typeof options === 'object') {
    for (const item of options.allowedColors ?? []) add(item)
    if (options.palette && typeof options.palette === 'object') {
      for (const val of Object.values(options.palette)) add(val)
    }
    if (options.tweaks && typeof options.tweaks === 'object') {
      for (const key of ['accent', 'accent2', 'surface', 'cardBg', 'ink']) add(options.tweaks[key])
    }
  }
  return set.size ? set : null
}

export function findHardcodedBrandColors(text, options = null) {
  if (typeof text !== 'string' || !text) return []
  const cleaned = text.replace(DATA_IMAGE_URI_RE, '').replace(/\bsrc\s*=\s*"[^"]*"/gi, '')
  const extraAllowed = collectAllowedPaletteHexes(options)
  const found = new Set()
  const re = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g
  let m
  while ((m = re.exec(cleaned)) !== null) {
    let hex = m[1].toUpperCase()
    if (hex.length === 3) hex = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    const full = `#${hex}`
    if (ALLOWED_SEMANTIC_COLORS.has(full) || extraAllowed?.has(full)) continue
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    // 中性灰黑/暖纸白（色差 ≤ 18）允许直接写死
    if (Math.max(r, g, b) - Math.min(r, g, b) <= 18) continue
    found.add(full)
  }
  return [...found]
}

export function computeDomTopologySignature(html) {
  if (typeof html !== 'string' || !html.trim()) return ''
  const s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DATA_IMAGE_URI_RE, '')

  const landmarks = new Set()
  const scroll = /class="cd-main ss-page ss-([a-z]+)\b/.exec(s)
  if (scroll) landmarks.add('shanshui-' + scroll[1])
  if (/<table\b/i.test(s)) landmarks.add('table')
  if (/<img\b|data-xhs-slot="image"/i.test(s)) landmarks.add('media')
  if (/<(?:ul|ol)\b/i.test(s)) landmarks.add('list')
  if (/<blockquote\b/i.test(s)) landmarks.add('quote')
  if (/<(?:pre|code)\b/i.test(s)) landmarks.add('code')
  const gridMatch = /grid-template-columns\s*:\s*repeat\(\s*(\d+)/i.exec(s) || /--cols\s*:\s*(\d+)/i.exec(s)
  if (gridMatch) landmarks.add(`grid${gridMatch[1]}`)
  else if (/display\s*:\s*grid/i.test(s)) landmarks.add('grid')

  const STRUCT_TAGS = new Set(['div', 'table', 'tr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'img', 'h1', 'h2', 'h3', 'p', 'svg'])
  const root = { tag: 'root', children: [] }
  const stack = [root]
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)[^>]*?(\/?)>/g
  let m
  while ((m = tagRe.exec(s)) !== null) {
    const isClose = Boolean(m[1])
    const tag = m[2].toLowerCase()
    const isSelf = Boolean(m[3]) || VOID_HTML_TAGS.has(tag)
    if (!STRUCT_TAGS.has(tag)) continue
    if (isClose) {
      if (stack.length > 1 && stack[stack.length - 1].tag === tag) {
        stack.pop()
      }
      continue
    }
    const node = { tag, children: [] }
    if (stack.length <= 5) {
      stack[stack.length - 1].children.push(node)
    }
    if (!isSelf && stack.length <= 5) {
      stack.push(node)
    }
  }

  function serializeNode(node, depth = 0) {
    if (depth >= 4 || !node.children.length) return node.tag
    const collapsed = []
    for (const child of node.children) {
      const sig = serializeNode(child, depth + 1)
      const prev = collapsed[collapsed.length - 1]
      if (prev && prev.sig === sig) {
        prev.count += 1
      } else {
        collapsed.push({ sig, count: 1 })
      }
    }
    const inner = collapsed.map(item => (item.count > 1 ? `${item.sig}+` : item.sig)).join(',')
    return `${node.tag}(${inner})`
  }

  const lm = [...landmarks].sort().join('|')
  return `${lm ? `[${lm}]` : ''}${serializeNode(root, 0)}`
}

export function cardContentVersion(card) {
  const payload = JSON.stringify({
    kind: card?.kind ?? '',
    heading: card?.heading ?? '',
    badge: card?.badge ?? '',
    accent: card?.accent ?? '',
    callout: card?.callout ?? '',
    lines: Array.isArray(card?.lines) ? card.lines : [],
    tags: Array.isArray(card?.tags) ? card.tags : [],
    imageUrl: card?.imageUrl ?? '',
    html: card?.html ?? '',
    pageCss: card?.pageCss ?? '',
    ...(card?.visualMatch ? { visualMatch:normalizeVisualMatch(card.visualMatch) } : {}),
  })
  return contentFingerprint(payload)
}

function parseTagAttributes(rawAttrs) {
  const attrs = {}
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  let m
  while ((m = re.exec(String(rawAttrs || ''))) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return attrs
}

function extractFallbackHeadingAndLinesFromHtml(html) {
  const headingMatch = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(html)
  const heading = headingMatch ? stripHtmlToText(headingMatch[1]).slice(0, 16) : stripHtmlToText(html).slice(0, 14)
  const lines = []
  const blockRe = /<(?:p|li|td|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|li|td|blockquote)>/gi
  let m
  while ((m = blockRe.exec(html)) !== null && lines.length < 4) {
    const txt = stripHtmlToText(m[1]).slice(0, 48)
    if (txt && txt !== heading && !lines.includes(txt)) lines.push(txt)
  }
  return { heading, lines }
}

function nextNonSpaceIndex(str, fromIndex) {
  let i = fromIndex
  while (i < str.length && /[\s\r\n\t]/.test(str[i])) i += 1
  return i
}

function isLikelyClosingQuote(str, quoteIndex, containerStack, expectingKey) {
  const nextIdx = nextNonSpaceIndex(str, quoteIndex + 1)
  if (nextIdx >= str.length) return true
  const nextCh = str[nextIdx]

  const topContainer = containerStack[containerStack.length - 1]
  if (topContainer === '{' && expectingKey) {
    return nextCh === ':'
  }

  if (nextCh === '}' || nextCh === ']') return true
  if (nextCh !== ',') return false

  const afterCommaIdx = nextNonSpaceIndex(str, nextIdx + 1)
  if (afterCommaIdx >= str.length) return true
  const afterCommaCh = str[afterCommaIdx]

  if (topContainer === '{') {
    return afterCommaCh === '"' || afterCommaCh === '}'
  }
  if (topContainer === '[') {
    return /["{\[\-0-9tfn\]]/.test(afterCommaCh)
  }
  return true
}

export function repairLooseJson(raw) {
  const s = String(raw ?? '').trim()
  let out = ''
  let inString = false
  let escaped = false
  const containerStack = []
  let expectingKey = false

  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) {
        out += ch
        escaped = false
      } else if (ch === '\\') {
        const next = s[i + 1]
        const validEscape = next !== undefined && (
          '"\\/bfnrt'.includes(next)
          || (next === 'u' && /^[0-9a-fA-F]{4}/.test(s.slice(i + 2, i + 6)))
        )
        if (validEscape) {
          out += ch
          escaped = true
        } else {
          out += '\\\\'
        }
      } else if (ch === '"') {
        if (isLikelyClosingQuote(s, i, containerStack, expectingKey)) {
          out += '"'
          inString = false
        } else {
          out += '\\"'
        }
      } else if (ch === '\n') {
        out += '\\n'
      } else if (ch === '\r') {
        // 忽略裸 \r
      } else if (ch === '\t') {
        out += '\\t'
      } else if (ch.charCodeAt(0) < 0x20) {
        out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
      } else {
        out += ch
      }
    } else {
      if (ch === '"') {
        inString = true
        out += ch
      } else if (ch === '{') {
        containerStack.push('{')
        expectingKey = true
        out += ch
      } else if (ch === '[') {
        containerStack.push('[')
        expectingKey = false
        out += ch
      } else if (ch === '}' || ch === ']') {
        containerStack.pop()
        expectingKey = false
        out += ch
      } else if (ch === ':') {
        expectingKey = false
        out += ch
      } else if (ch === ',') {
        const top = containerStack[containerStack.length - 1]
        expectingKey = top === '{'
        out += ch
      } else {
        out += ch
      }
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1')
}

export function extractBalancedJsonSlice(raw) {
  const s = String(raw ?? '')
  const start = s.search(/[{[]/)
  if (start === -1) return ''
  const openChar = s[start]
  const closeChar = openChar === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  const containerStack = []
  let expectingKey = false

  for (let i = start; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        if (isLikelyClosingQuote(s, i, containerStack, expectingKey)) {
          inString = false
        }
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      containerStack.push('{')
      expectingKey = true
      if (openChar === '{') depth += 1
    } else if (ch === '[') {
      containerStack.push('[')
      expectingKey = false
      if (openChar === '[') depth += 1
    } else if (ch === '}') {
      containerStack.pop()
      expectingKey = false
      if (openChar === '{') {
        depth -= 1
        if (depth === 0) return s.slice(start, i + 1)
      }
    } else if (ch === ']') {
      containerStack.pop()
      expectingKey = false
      if (openChar === '[') {
        depth -= 1
        if (depth === 0) return s.slice(start, i + 1)
      }
    } else if (ch === ':') {
      expectingKey = false
    } else if (ch === ',') {
      const top = containerStack[containerStack.length - 1]
      expectingKey = top === '{'
    }
  }
  const lastEnd = s.lastIndexOf(closeChar)
  return lastEnd > start ? s.slice(start, lastEnd + 1) : ''
}

function parseLooseJsonBlock(raw) {
  const s = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  if (!s) return null
  const balanced = extractBalancedJsonSlice(s)
  const candidates = [balanced, s].filter(Boolean)
  for (const cand of candidates) {
    try {
      return JSON.parse(cand)
    } catch {
      try {
        return JSON.parse(repairLooseJson(cand))
      } catch {
        // 尝试下一个候选
      }
    }
  }
  return null
}

export function parseSingleXhsCardMarkup(rawText) {
  const source = String(rawText ?? '').replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim()
  const cardMatch = /<xhs[-_]card\b([^>]*)>([\s\S]*?)<\/xhs[-_]card>/i.exec(source)
  if (!cardMatch) return null
  const cssBlocks = []
  for (const m of source.matchAll(/<xhs[-_]page[-_]style\b[^>]*>([\s\S]*?)<\/xhs[-_]page[-_]style>/gi)) {
    if (m[1]?.trim()) cssBlocks.push(m[1].trim())
  }
  const attrs = parseTagAttributes(cardMatch[1])
  const html = cardMatch[2].trim()
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (m[1]?.trim()) cssBlocks.push(m[1].trim())
  }
  const derived = extractFallbackHeadingAndLinesFromHtml(html)
  const card = {
    kind: attrs.kind || 'list',
    heading: (attrs.heading || derived.heading || '').trim(),
    lines: attrs.lines
      ? attrs.lines.split(/\s*;;\s*/).map(s => s.trim()).filter(Boolean)
      : derived.lines,
    source: attrs.source ? attrs.source.split(/[\s,，]+/).map(s => s.trim()).filter(Boolean) : [],
    html,
  }
  if (attrs.badge) card.badge = attrs.badge.trim()
  if (attrs.accent) card.accent = attrs.accent.trim()
  if (attrs.callout) card.callout = attrs.callout.trim()
  if (attrs.tags) card.tags = attrs.tags.split(/[\s,，、|｜]+/).map(s => s.trim()).filter(Boolean)
  if (attrs.image || attrs.imageurl) card.imageUrl = (attrs.image || attrs.imageurl).trim()
  if (attrs.layoutarchetype || attrs.archetype) card.layoutArchetype = (attrs.layoutarchetype || attrs.archetype).trim()
  if (cssBlocks.length) card.pageCss = cssBlocks.join('\n')
  return card
}

export function parseXhsDeckMarkup(rawText) {
  const source = String(rawText ?? '').replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim()
  if (!/<xhs[-_](?:meta|card|style)\b/i.test(source)) return null

  const metaMatch = /<xhs[-_]meta\b[^>]*>([\s\S]*?)(?:<\/xhs[-_]meta>|(?=<xhs[-_](?:style|card|page[-_]style)\b)|$)/i.exec(source)
  const meta = metaMatch ? parseLooseJsonBlock(metaMatch[1]) : null
  const styleMatch = /<xhs[-_]style\b[^>]*>([\s\S]*?)(?:<\/xhs[-_]style>|(?=<xhs[-_](?:meta|card|page[-_]style)\b)|$)/i.exec(source)
  const customCss = styleMatch ? styleMatch[1].trim() : ''

  const pageCssMap = new Map()
  const pageStyleRe = /<xhs[-_]page[-_]style\b([^>]*)>([\s\S]*?)<\/xhs[-_]page[-_]style>/gi
  let psMatch
  while ((psMatch = pageStyleRe.exec(source)) !== null) {
    const attrs = parseTagAttributes(psMatch[1])
    const pageNo = Number(attrs.page || attrs.index)
    if (Number.isInteger(pageNo) && pageNo >= 1) {
      pageCssMap.set(pageNo, psMatch[2].trim())
    }
  }

  const cards = []
  const cardRe = /<xhs[-_]card\b([^>]*)>([\s\S]*?)<\/xhs[-_]card>/gi
  let cMatch
  while ((cMatch = cardRe.exec(source)) !== null) {
    const attrs = parseTagAttributes(cMatch[1])
    const html = cMatch[2].trim()
    const pageNo = Number(attrs.page || attrs.index) || (cards.length + 1)
    const derived = extractFallbackHeadingAndLinesFromHtml(html)
    const card = {
      kind: attrs.kind || (cards.length === 0 ? 'cover' : 'list'),
      heading: (attrs.heading || derived.heading || '').trim(),
      lines: attrs.lines
        ? attrs.lines.split(/\s*;;\s*/).map(s => s.trim()).filter(Boolean)
        : derived.lines,
      source: attrs.source ? attrs.source.split(/[\s,，]+/).map(s => s.trim()).filter(Boolean) : [],
      html,
    }
    if (attrs.badge) card.badge = attrs.badge.trim()
    if (attrs.accent) card.accent = attrs.accent.trim()
    if (attrs.callout) card.callout = attrs.callout.trim()
    if (attrs.tags) card.tags = attrs.tags.split(/[\s,，、|｜]+/).map(s => s.trim()).filter(Boolean)
    if (attrs.image || attrs.imageurl) card.imageUrl = (attrs.image || attrs.imageurl).trim()
    if (attrs.layoutarchetype || attrs.archetype) card.layoutArchetype = (attrs.layoutarchetype || attrs.archetype).trim()
    const pCss = pageCssMap.get(pageNo)
    if (pCss) card.pageCss = pCss
    cards.push(card)
  }

  if (!meta && !cards.length) return null
  const base = meta && typeof meta === 'object' ? { ...meta } : {}
  if (cards.length) base.cards = cards
  if (customCss) base.customCss = customCss
  return base
}

// A folio is a standalone label matching this page and the actual deck size.
// Preserve ratios, dates, and the same digits in the author's body copy.
export function xhsFactText(html, page, count) {
  if (!html) return ''
  const clean = html.replace(/(^|>|\n|[·|｜])([ \t]*)(\d{1,2})\s*[/／]\s*(\d{1,2})(?=[ \t]*(?:<|\n|$))/g,
    (match, prefix, space, n, total) => Number(n) === page && Number(total) === count ? prefix + space : match)
  return stripHtmlToText(clean)
}

export function stripHtmlToText(html) {
  if (typeof html !== 'string' || !html) return ''
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const LEGACY_PRESET_MAP = {
  manual: 'editorial',
  notebook: 'editorial',
  chalkboard: 'emerald',
}

export function normalizeXhsTweaks(rawTweaks) {
  if (!rawTweaks || typeof rawTweaks !== 'object') return null
  const out = {}
  if (typeof rawTweaks.preset === 'string') {
    const mapped = LEGACY_PRESET_MAP[rawTweaks.preset] || rawTweaks.preset
    if (XHS_STYLE_PRESETS.includes(mapped)) {
      out.preset = mapped
    }
  }
  for (const key of ['accent', 'accent2', 'surface', 'cardBg', 'ink']) {
    if (typeof rawTweaks[key] === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(rawTweaks[key].trim())) {
      out[key] = rawTweaks[key].trim()
    }
  }
  if (typeof rawTweaks.endMood === 'string' && ['light', 'tint', 'split', 'dark'].includes(rawTweaks.endMood)) {
    out.endMood = rawTweaks.endMood
  }
  if (rawTweaks.smartLayout === false) out.smartLayout = false
  if (typeof rawTweaks.scale === 'number' && Number.isFinite(rawTweaks.scale)) {
    out.scale = Math.min(1.35, Math.max(0.75, Number(rawTweaks.scale.toFixed(2))))
  }
  if (typeof rawTweaks.density === 'number' && Number.isFinite(rawTweaks.density)) {
    out.density = Math.min(1.35, Math.max(0.75, Number(rawTweaks.density.toFixed(2))))
  }
  if (typeof rawTweaks.radius === 'number' && Number.isFinite(rawTweaks.radius)) {
    out.radius = Math.min(40, Math.max(0, Math.round(rawTweaks.radius)))
  }
  if (typeof rawTweaks.font === 'string' && ['noto', 'pingfang', 'serif', 'mono'].includes(rawTweaks.font)) {
    out.font = rawTweaks.font
  }
  if (typeof rawTweaks.decor === 'string' && ['auto', 'silk-dots', 'editorial-frame', 'orbital-arc', 'swiss-grid', 'ink-wash', 'blueprint-tech', 'none'].includes(rawTweaks.decor)) {
    out.decor = rawTweaks.decor
  }
  if (typeof rawTweaks.decorScope === 'string' && ['smart', 'cover', 'all', 'none'].includes(rawTweaks.decorScope)) {
    out.decorScope = rawTweaks.decorScope
  }
  return Object.keys(out).length ? out : null
}

export function normalizeCardImageFraming(raw) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  if (typeof raw.fit === 'string' && ['cover', 'contain', 'fill'].includes(raw.fit)) {
    out.fit = raw.fit
  }
  if (typeof raw.posX === 'number' && Number.isFinite(raw.posX)) {
    out.posX = Math.max(0, Math.min(100, Math.round(raw.posX)))
  }
  if (typeof raw.posY === 'number' && Number.isFinite(raw.posY)) {
    out.posY = Math.max(0, Math.min(100, Math.round(raw.posY)))
  }
  if (typeof raw.zoom === 'number' && Number.isFinite(raw.zoom)) {
    out.zoom = Math.max(50, Math.min(250, Math.round(raw.zoom)))
  }
  if (typeof raw.panX === 'number' && Number.isFinite(raw.panX)) {
    out.panX = Math.max(-400, Math.min(400, Math.round(raw.panX)))
  }
  if (typeof raw.panY === 'number' && Number.isFinite(raw.panY)) {
    out.panY = Math.max(-400, Math.min(400, Math.round(raw.panY)))
  }
  return Object.keys(out).length ? out : null
}

export function charCount(text) {
  return [...String(text ?? '')].length
}

export function sanitizeXhsPrompt(raw) {
  if (raw == null) return ''
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS_GLOBAL, '')
    .trim()
}

export function validateXhsPrompt(raw, {
  maxChars = DERIVE_LIMITS.xhs.designPrompt,
  label = '整套设计提示词',
  status = 400,
} = {}) {
  const text = sanitizeXhsPrompt(raw)
  const length = charCount(text)
  if (length > maxChars) {
    const over = length - maxChars
    throw fail(
      `${label}超出 ${maxChars} 字上限（当前 ${length} 字，多出 ${over} 字），未自动截断，请精简后再试。`,
      status,
      { code: 'prompt_too_long', limit: maxChars, length, over },
    )
  }
  return text
}

export function measureXhsPromptPaste({
  currentValue = '',
  pastedText = '',
  selectionStart = null,
  selectionEnd = null,
  limit = DERIVE_LIMITS.xhs.designPrompt,
} = {}) {
  const base = String(currentValue ?? '').replace(/\r\n?/g, '\n')
  const clip = String(pastedText ?? '').replace(/\r\n?/g, '\n')
  const start = Number.isInteger(selectionStart) ? Math.max(0, Math.min(base.length, selectionStart)) : base.length
  const end = Number.isInteger(selectionEnd) ? Math.max(start, Math.min(base.length, selectionEnd)) : start
  const nextValue = `${base.slice(0, start)}${clip}${base.slice(end)}`
  const count = charCount(nextValue)
  const over = Math.max(0, count - limit)
  return { nextValue, count, limit, over, exceeded: over > 0 }
}

function isSingleWeightCodePoint(cp) {
  return (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
}

export function weightedLength(text) {
  const input = String(text ?? '')
  const urlPattern = /https?:\/\/\S+/g
  let total = 0
  let cursor = 0
  for (const match of input.matchAll(urlPattern)) {
    const segment = input.slice(cursor, match.index)
    for (const ch of segment) total += isSingleWeightCodePoint(ch.codePointAt(0)) ? 1 : 2
    total += 23
    cursor = match.index + match[0].length
  }
  for (const ch of input.slice(cursor)) total += isSingleWeightCodePoint(ch.codePointAt(0)) ? 1 : 2
  return total
}

export function numberTokens(text) {
  return (String(text ?? '').match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []).map(token => token.replace(/,/g, ''))
}

export function unsupportedFacts(text, sourceText) {
  const sourceSet = new Set(numberTokens(sourceText))
  const seen = new Set()
  const out = []
  for (const token of numberTokens(text)) {
    if (/^(?:[1-9]|10)$/.test(token)) continue
    if (!sourceSet.has(token) && !seen.has(token)) {
      seen.add(token)
      out.push(token)
    }
  }
  return out
}

function cleanBigrams(text) {
  return [...String(text ?? '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()]
}

export function sourceOverlap(text, sourceText) {
  const chars = cleanBigrams(text)
  if (chars.length < 2) return 1
  const srcChars = cleanBigrams(sourceText)
  if (srcChars.length < 2) return 0
  const srcSet = new Set()
  for (let i = 0; i < srcChars.length - 1; i++) srcSet.add(srcChars[i] + srcChars[i + 1])
  let hits = 0
  for (let i = 0; i < chars.length - 1; i++) {
    if (srcSet.has(chars[i] + chars[i + 1])) hits += 1
  }
  return hits / (chars.length - 1)
}

function filterSourceIds(rawSource, validIds) {
  if (!Array.isArray(rawSource) || !validIds.size) return []
  const out = []
  const seen = new Set()
  for (const id of rawSource) {
    if (typeof id === 'string' && validIds.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

function stripThreadPrefix(text) {
  return text.replace(/^\s*(?:[（(\[]\s*\d+\s*\/\s*\d+\s*[）)\]][:：\s]*|\d+\s*\/\s*\d+(?:[:：]\s*|\s+))/, '')
}

export function normalizeThread(raw, { variant = 'jike', blockIds = [], sourceText = '', status = 502 } = {}) {
  if (!THREAD_VARIANTS.includes(variant)) {
    throw fail(`不支持的串推平台：${variant}（可选：${THREAD_VARIANTS.join('、')}）。`, 400)
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.posts)) {
    throw fail('串推格式无效，必须包含 posts 数组。', status)
  }
  const { minPosts, maxPosts, x, jike } = DERIVE_LIMITS.thread
  if (raw.posts.length < minPosts) {
    throw fail(`串推至少需要 ${minPosts} 条（当前 ${raw.posts.length} 条）。`, status)
  }
  if (raw.posts.length > maxPosts) {
    throw fail(`串推最多 ${maxPosts} 条（当前 ${raw.posts.length} 条）。`, status)
  }

  const validIds = new Set(blockIds)
  const posts = []
  const warnings = []
  const errors = []

  raw.posts.forEach((item, index) => {
    const no = index + 1
    if (!item || typeof item !== 'object' || typeof item.text !== 'string') {
      errors.push(`第 ${no} 条串推缺少文本内容`)
      return
    }
    if (CONTROL_CHARS.test(item.text)) {
      errors.push(`第 ${no} 条串推包含不允许的控制字符`)
      return
    }
    const text = stripThreadPrefix(item.text.replace(/\r\n/g, '\n')).trim()
    if (!text) {
      errors.push(`第 ${no} 条串推内容为空`)
      return
    }
    if (variant === 'x') {
      const len = weightedLength(text)
      if (len > x.maxWeighted) {
        errors.push(`第 ${no} 条串推超出 X 加权字数上限 ${x.maxWeighted}（当前 ${len}）`)
        return
      }
    } else {
      const len = charCount(text)
      if (len > jike.maxChars) {
        errors.push(`第 ${no} 条串推超出即刻字数上限 ${jike.maxChars}（当前 ${len}）`)
        return
      }
    }

    const source = filterSourceIds(item.source, validIds)
    posts.push({ text, source })

    if (sourceText) {
      const badFacts = unsupportedFacts(text, sourceText)
      if (badFacts.length) {
        warnings.push(`第 ${no} 条出现原文没有的数字：${badFacts.join('、')}`)
      }
    }
    if (validIds.size > 0 && index > 0 && index < raw.posts.length - 1 && source.length === 0) {
      warnings.push(`第 ${no} 条没有标注来源段落`)
    }
  })

  if (errors.length) {
    throw fail(`${errors.join('；')}。`, status, { issues: errors })
  }

  return { variant, posts, warnings }
}

/** 资讯平台（头条号 / 百家号）派生稿：短标题 + 摘要 + 正文 + 话题标签，正文保留 Markdown 结构。 */
export function normalizeArticleDerive(raw, { target = 'toutiao', blockIds = [], sourceText = '', status = 502 } = {}) {
  if (!ARTICLE_TARGETS.includes(target)) {
    throw fail(`不支持的资讯平台：${target}（可选：${ARTICLE_TARGETS.join('、')}）。`, 400)
  }
  if (!raw || typeof raw !== 'object') {
    throw fail('派生稿格式无效，必须是 JSON 对象。', status)
  }
  const limits = DERIVE_LIMITS.article
  const warnings = []
  const errors = []

  const cleanText = (value, label, { max, min = 0 }) => {
    if (typeof value !== 'string' || CONTROL_CHARS.test(value)) {
      errors.push(`${label}格式无效`)
      return null
    }
    const text = value.replace(/\r\n/g, '\n').trim()
    if (!text) {
      errors.push(`${label}内容为空`)
      return null
    }
    if (charCount(text) > max) {
      errors.push(`${label}超出 ${max} 字上限（当前 ${charCount(text)}）`)
      return null
    }
    if (min > 0 && charCount(text) < min) {
      warnings.push(`${label}只有 ${charCount(text)} 字，偏短`)
    }
    return text
  }

  const title = cleanText(raw.title, '标题', { max: limits.title })
  const summary = cleanText(raw.summary, '摘要', { max: limits.summary[1], min: limits.summary[0] })
  const body = cleanText(raw.body, '正文', { max: limits.body[1], min: limits.body[0] })

  const tags = []
  if (Array.isArray(raw.tags)) {
    raw.tags.forEach((item, index) => {
      const no = index + 1
      if (typeof item !== 'string' || CONTROL_CHARS.test(item)) return
      const tag = item.replace(/^#+/, '').trim()
      if (!tag) return
      if (charCount(tag) > limits.tagChars) {
        errors.push(`第 ${no} 个话题标签超出 ${limits.tagChars} 字上限`)
        return
      }
      if (tags.length < limits.tags[1] && !tags.includes(tag)) tags.push(tag)
    })
    if (tags.length < limits.tags[0]) warnings.push(`话题标签只有 ${tags.length} 个，建议 ${limits.tags[0]}–${limits.tags[1]} 个`)
  } else {
    warnings.push('缺少话题标签')
  }

  if (errors.length) throw fail(`${errors.join('；')}。`, status, { issues: errors })
  if (sourceText && body) {
    const badFacts = unsupportedFacts(body, sourceText)
    if (badFacts.length) warnings.push(`正文出现原文没有的数字：${badFacts.join('、')}`)
  }

  const validIds = new Set(blockIds)
  const source = filterSourceIds(raw.source, validIds)
  return { target, title, summary, body, tags, source, warnings }
}

export function enforceXhsDarkSurfaceContrast(html, css) {
  const source = String(css || '').trim()
  const additions = []
  const seen = new Set()
  const addContrastRule = selectorText => {
    for (const part of String(selectorText || '').split(',')) {
      const selector = part.trim()
      if (!selector || seen.has(selector)) continue
      seen.add(selector)
      const rule = `${selector}, ${selector} * { color: #FFFFFF !important; }`
      if (!source.includes(rule)) additions.push(rule)
    }
  }

  if (/background(?:-color)?\s*:\s*var\(--xhs-dark\)/i.test(String(html || ''))) {
    addContrastRule('.xhs-artboard [style*="var(--xhs-dark)"]')
  }
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/background(?:-color)?\s*:\s*var\(--xhs-dark\)/i.test(match[2])) {
      addContrastRule(match[1])
    }
  }
  return [source, ...additions].filter(Boolean).join('\n')
}

export function normalizeXhs(raw, {
  blockIds = [],
  sourceText = '',
  status = 502,
  strictCardLength = true,
  referenceImageIds = [],
  mode = null,
  trustedTemplateSnapshot = null,
  allowArchivedSnapshot = false,
} = {}) {
  if (!raw || typeof raw !== 'object') {
    throw fail('小红书格式无效，必须是 JSON 对象。', status)
  }
  const limits = DERIVE_LIMITS.xhs

  // mode 只取宿主传入值，绝不采信模型输出里的 raw.mode
  const explicitMode = ['auto', 'kit', 'personal'].includes(mode) ? mode : null

  let verifiedSnapshot = null
  if (explicitMode !== 'kit') {
    const candidateSnap = trustedTemplateSnapshot ?? (allowArchivedSnapshot ? raw.templateSnapshot : null)
    if (candidateSnap) {
      verifiedSnapshot = normalizePersonalTemplateSnapshot(candidateSnap)
    }
  }
  const allowedPaletteColors = verifiedSnapshot
    ? Object.values({
      ...(verifiedSnapshot.spec?.palette || {}),
      ...(verifiedSnapshot.spec?.tweaks || {}),
    }).filter(v => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v))
    : []

  if (typeof raw.title !== 'string') throw fail('小红书缺少标题（title）。', status)
  if (typeof raw.body !== 'string') throw fail('小红书缺少正文（body）。', status)
  if (!Array.isArray(raw.tags)) throw fail('小红书标签（tags）必须是字符串数组。', status)
  if (!Array.isArray(raw.cards)) throw fail('小红书卡片（cards）必须是数组。', status)
  if (raw.cards.length < limits.cards[0] || raw.cards.length > limits.cards[1]) {
    throw fail(`小红书卡片需为 ${limits.cards[0]}–${limits.cards[1]} 页（当前 ${raw.cards.length} 页）。`, status)
  }

  const errors = []
  const warnings = []

  let title = ''
  if (CONTROL_CHARS.test(raw.title)) {
    errors.push('小红书标题包含不允许的控制字符')
  } else {
    title = raw.title.replace(/#/g, '').replace(/[\r\n]+/g, ' ').trim()
    const titleLen = charCount(title)
    if (titleLen < 1 || titleLen > limits.title) {
      errors.push(`小红书标题需为 1–${limits.title} 字（当前 ${titleLen} 字）`)
    }
  }

  let body = ''
  if (CONTROL_CHARS.test(raw.body)) {
    errors.push('小红书正文包含不允许的控制字符')
  } else {
    body = raw.body.replace(/\r\n/g, '\n').trim()
    const bodyLen = charCount(body)
    const hardBodyMax = limits.body[1] * 2
    if (bodyLen > hardBodyMax) {
      errors.push(`小红书正文超出 ${hardBodyMax} 字硬上限（当前 ${bodyLen} 字）`)
    } else if (bodyLen > limits.body[1]) {
      if (strictCardLength) {
        errors.push(`小红书正文超出 ${limits.body[1]} 字上限（当前 ${bodyLen} 字）`)
      } else {
        warnings.push(`正文偏长（${bodyLen} 字，建议 ${limits.body[0]}–${limits.body[1]} 字），可在右侧「笔记文案」中精简`)
      }
    } else if (bodyLen < 20) {
      errors.push(`小红书正文过短，至少需要 20 字（当前 ${bodyLen} 字）`)
    } else if (bodyLen < limits.body[0]) {
      if (strictCardLength) {
        errors.push(`小红书正文需为 ${limits.body[0]}–${limits.body[1]} 字（当前 ${bodyLen} 字）`)
      } else {
        warnings.push(`正文偏短（${bodyLen} 字，建议 ${limits.body[0]}–${limits.body[1]} 字）`)
      }
    }
  }

  const tags = []
  const seenTags = new Set()
  raw.tags.forEach((rawTag, index) => {
    if (typeof rawTag !== 'string') {
      errors.push(`第 ${index + 1} 个标签必须是文本`)
      return
    }
    if (CONTROL_CHARS.test(rawTag)) {
      errors.push(`第 ${index + 1} 个标签包含不允许的控制字符`)
      return
    }
    const tag = rawTag.replace(/[#\s]+/g, '')
    if (!tag) return
    if (charCount(tag) > limits.tagChars) {
      errors.push(`标签「${tag}」超出 ${limits.tagChars} 字上限（当前 ${charCount(tag)} 字）`)
      return
    }
    if (!seenTags.has(tag)) {
      seenTags.add(tag)
      tags.push(tag)
    }
  })
  if (tags.length < limits.tags[0] || tags.length > limits.tags[1]) {
    errors.push(`小红书标签需为 ${limits.tags[0]}–${limits.tags[1]} 个（当前 ${tags.length} 个）`)
  }

  const validIds = new Set(blockIds)
  const cards = []

  if (sourceText && title && body) {
    const bodyFacts = unsupportedFacts(`${title}\n${body}`, sourceText)
    if (bodyFacts.length) {
      warnings.push(`标题或正文出现原文没有的数字：${bodyFacts.join('、')}`)
    }
  }

  raw.cards.forEach((item, index) => {
    const page = index + 1
    if (!item || typeof item !== 'object') {
      errors.push(`第 ${page} 页卡片格式无效`)
      return
    }
    const kind = item.kind
    if (!CARD_KINDS.has(kind)) {
      errors.push(`第 ${page} 页卡片类型无效：${String(kind)}`)
      return
    }
    if (index === 0 && kind !== 'cover') {
      errors.push('第 1 页卡片类型必须是 cover')
    }
    if (index > 0 && kind === 'cover') {
      errors.push(`第 ${page} 页不能使用 cover，封面只能放在第 1 页`)
    }
    if (kind === 'end' && index !== raw.cards.length - 1) {
      errors.push(`第 ${page} 页不能使用 end，尾页卡只能放在最后 1 页`)
    }

    let heading = ''
    if (item.heading != null && typeof item.heading !== 'string') {
      errors.push(`第 ${page} 页卡片标题必须是文本`)
    } else if (typeof item.heading === 'string' && CONTROL_CHARS.test(item.heading)) {
      errors.push(`第 ${page} 页卡片标题包含不允许的控制字符`)
    } else {
      heading = String(item.heading ?? '').replace(/[\r\n]+/g, ' ').trim()
      const headLen = charCount(heading)
      const hardHeadMax = limits.heading * 2
      if (headLen > hardHeadMax) {
        errors.push(`第 ${page} 页卡片标题超出 ${hardHeadMax} 字硬上限（当前 ${headLen} 字）`)
      } else if (headLen > limits.heading) {
        if (strictCardLength) {
          errors.push(`第 ${page} 页卡片标题超出 ${limits.heading} 字上限（当前 ${headLen} 字）`)
        } else {
          warnings.push(`第 ${page} 页卡片标题偏长（${headLen} 字，建议 ≤ ${limits.heading} 字），可在右侧精简`)
        }
      }
      if (HEADING_REQUIRED_KINDS.has(kind) && !heading) {
        errors.push(`第 ${page} 页（${kind}）必须填写卡片标题`)
      }
    }

    const badge = cleanOptionalCardField({ value: item.badge, page, label: '角标', softLimit: limits.badge, strictCardLength, errors, warnings })
    const accent = cleanOptionalCardField({ value: item.accent, page, label: '强调副题', softLimit: limits.accent, strictCardLength, errors, warnings })
    const callout = cleanOptionalCardField({ value: item.callout, page, label: '底部提示', softLimit: limits.callout, strictCardLength, errors, warnings })

    const cardTags = []
    if (item.tags != null) {
      if (!Array.isArray(item.tags)) {
        errors.push(`第 ${page} 页卡片标签（tags）必须是数组`)
      } else {
        const seenCardTags = new Set()
        for (const rawTag of item.tags) {
          if (typeof rawTag !== 'string') {
            errors.push(`第 ${page} 页卡片标签必须是文本`)
            break
          }
          if (CONTROL_CHARS.test(rawTag)) {
            errors.push(`第 ${page} 页卡片标签包含不允许的控制字符`)
            break
          }
          const tag = rawTag.replace(/[#\s]+/g, '')
          if (!tag || seenCardTags.has(tag)) continue
          seenCardTags.add(tag)
          const tagLen = charCount(tag)
          if (tagLen > limits.cardTagChars * 2) {
            errors.push(`第 ${page} 页卡片标签「${tag}」超出 ${limits.cardTagChars * 2} 字硬上限`)
            continue
          }
          if (tagLen > limits.cardTagChars) {
            if (strictCardLength) {
              errors.push(`第 ${page} 页卡片标签「${tag}」超出 ${limits.cardTagChars} 字上限`)
            } else {
              warnings.push(`第 ${page} 页卡片标签「${tag}」偏长（建议 ≤ ${limits.cardTagChars} 字）`)
            }
          }
          if (cardTags.length < limits.cardTags[1]) cardTags.push(tag)
        }
      }
    }

    const imageUrl = sanitizeCardImageUrl(item.imageUrl)
    const imageFraming = normalizeCardImageFraming(item.imageFraming)
    const html = sanitizeXhsCardHtml(item.html)
    const pageCss = enforceXhsDarkSurfaceContrast(html, sanitizeXhsCss(item.pageCss, { maxChars: limits.pageCss }))
    const layoutArchetype = typeof item.layoutArchetype === 'string'
      ? item.layoutArchetype.replace(/[^a-z0-9_-]/gi, '').slice(0, 32)
      : ''

    if (!heading && html && HEADING_REQUIRED_KINDS.has(kind)) {
      const derived = extractFallbackHeadingAndLinesFromHtml(html)
      if (derived.heading) heading = derived.heading
    }

    const lines = []
    if (item.lines != null && !Array.isArray(item.lines)) {
      errors.push(`第 ${page} 页卡片条目（lines）必须是字符串数组`)
    } else {
      let lineTypeOk = true
      for (const rawLine of item.lines ?? []) {
        if (typeof rawLine !== 'string') {
          errors.push(`第 ${page} 页卡片条目必须全部是文本`)
          lineTypeOk = false
          break
        }
        if (CONTROL_CHARS.test(rawLine)) {
          errors.push(`第 ${page} 页卡片条目包含不允许的控制字符`)
          lineTypeOk = false
          break
        }
        const cleaned = rawLine.replace(/[\r\n]+/g, ' ').trim()
        if (cleaned) lines.push(cleaned)
      }
      if (lineTypeOk) {
        if (kind === 'end' && !heading && lines.length === 0 && !html) {
          errors.push(`第 ${page} 页（end）不能是空白尾页，请填写标题或至少一行内容`)
        }
        const spec = limits[kind]
        if (!html && (lines.length < spec.lines[0] || lines.length > spec.lines[1])) {
          errors.push(`第 ${page} 页（${kind}）正文行数需为 ${spec.lines[0]}–${spec.lines[1]} 行（当前 ${lines.length} 行）`)
        }
        const hardLineMax = Math.max(spec.lineChars * 2, 60)
        lines.forEach((line, lineIdx) => {
          const len = charCount(line)
          if (len > hardLineMax) {
            errors.push(`第 ${page} 页第 ${lineIdx + 1} 行超出 ${hardLineMax} 字硬上限（当前 ${len} 字）`)
          } else if (len > spec.lineChars) {
            if (strictCardLength) {
              errors.push(`第 ${page} 页第 ${lineIdx + 1} 行超出 ${spec.lineChars} 字上限（当前 ${len} 字）`)
            } else {
              warnings.push(`第 ${page} 页第 ${lineIdx + 1} 行偏长（${len} 字，建议 ≤ ${spec.lineChars} 字），可在右侧精简`)
            }
          }
        })
      }
    }

    const source = filterSourceIds(item.source, validIds)
    const card = { kind, heading, lines, source }
    if (badge) card.badge = badge
    if (accent) card.accent = accent
    if (callout) card.callout = callout
    if (cardTags.length) card.tags = cardTags
    if (imageUrl) card.imageUrl = imageUrl
    if (imageFraming) card.imageFraming = imageFraming
    if (layoutArchetype) card.layoutArchetype = layoutArchetype
    if (html) card.html = html
    if (pageCss) card.pageCss = pageCss
    const match = html && !['cover','quote','end'].includes(kind) && normalizeVisualMatch(item.visualMatch)
    if (match) card.visualMatch = match
    cards.push(card)

    if (html || pageCss) {
      const hardcoded = findHardcodedBrandColors(`${html}\n${pageCss}`, { allowedColors: allowedPaletteColors })
      if (hardcoded.length) {
        warnings.push(`第 ${page} 页包含硬编码主色（${hardcoded.slice(0, 3).join('、')}），切换配色主题时可能不联动`)
      }
    }

    if (sourceText) {
      const htmlText = xhsFactText(html, page, raw.cards.length)
      if (kind === 'quote') {
        let quoteBody = lines.join(' ')
        if (html) {
          const bqMatch = /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/i.exec(html)
          quoteBody = bqMatch
            ? stripHtmlToText(bqMatch[1])
            : htmlText
              .replace(heading, '')
              .replace(badge, '')
              .replace(/\b0?\d+\s*\/\s*0?\d+\b/g, '')
              .trim()
        }
        if (quoteBody && sourceOverlap(quoteBody, sourceText) < 0.6) {
          warnings.push(`第 ${page} 页金句偏离原文较多`)
        }
      }
      const cardFacts = unsupportedFacts(`${heading}\n${accent}\n${callout}\n${lines.join('\n')}\n${htmlText}`, sourceText)
      if (cardFacts.length) {
        warnings.push(`第 ${page} 页卡片出现原文没有的数字：${cardFacts.join('、')}`)
      }
    }
  })

  const designPrompt = typeof raw.designPrompt === 'string'
    ? sanitizeXhsPrompt(raw.designPrompt)
    : ''
  if (designPrompt) {
    const promptLen = charCount(designPrompt)
    if (promptLen > limits.designPrompt) {
      errors.push(`整套设计提示词超出 ${limits.designPrompt} 字上限（当前 ${promptLen} 字，多出 ${promptLen - limits.designPrompt} 字）`)
    }
  }

  if (errors.length) {
    throw fail(`${errors.join('；')}。`, status, { issues: errors })
  }

  const customCss = enforceXhsDarkSurfaceContrast('', sanitizeXhsCss(raw.customCss, { maxChars: limits.customCss }))

  // 整套卡片 HTML + CSS 总量预算检查
  const totalMarkup = htmlMarkupLength(customCss) + cards.reduce(
    (sum, c) => sum + htmlMarkupLength(c.html || '') + htmlMarkupLength(c.pageCss || ''),
    0,
  )
  if (totalMarkup > limits.totalDeckMarkup) {
    warnings.push(`整套卡片 HTML/CSS 总量偏大（${totalMarkup} 字符，建议 ≤ ${limits.totalDeckMarkup} 字符）`)
  }

  // 中间页 DOM 拓扑重复检查（有自定义 HTML 时按 DOM 骨架查重，否则按卡型查重）
  const middleCards = cards.map((c, idx) => ({ card: c, page: idx + 1 })).filter(x => x.card.kind !== 'cover' && x.card.kind !== 'end')
  const middleWithHtml = middleCards.filter(x => Boolean(x.card.html))
  const allSameAlpineKind = middleWithHtml.length > 0 && middleWithHtml.every(({ card }) =>
    card.kind === middleWithHtml[0].card.kind && /\bap-layout\b/.test(card.html))
  const isPersonalVerified = Boolean(verifiedSnapshot)
  if (middleWithHtml.length >= 2) {
    let hasAdjDup = false
    for (let i = 1; i < middleWithHtml.length; i++) {
      const previous = middleWithHtml[i - 1].card
      const current = middleWithHtml[i].card
      if (previous.kind === current.kind && [previous, current].every(card => /\bap-layout\b/.test(card.html))) continue
      const prevSig = computeDomTopologySignature(previous.html)
      const currSig = computeDomTopologySignature(current.html)
      if (prevSig === currSig) {
        if (exemptTemplateRepeat({
          personal: isPersonalVerified,
          intentional: isIntentionalTemplateRepeat({ card: current, prevCard: previous, templateSnapshot: verifiedSnapshot, sig: currSig }),
        })) continue
        hasAdjDup = true
        warnings.push(`第 ${middleWithHtml[i - 1].page} 页与第 ${middleWithHtml[i].page} 页排版结构雷同，可点「重设计此页」换一种版式`)
      }
    }
    if (!hasAdjDup && !allSameAlpineKind && middleWithHtml.length >= 3) {
      const uniqueSigs = new Set(middleWithHtml.map(x => computeDomTopologySignature(x.card.html)))
      if (uniqueSigs.size < 2) {
        const allExempt = isPersonalVerified && middleWithHtml.every((x, idx) => exemptTemplateRepeat({
          personal: true,
          intentional: isIntentionalTemplateRepeat({
            card: x.card,
            prevCard: middleWithHtml[idx === 0 ? 1 : idx - 1].card,
            templateSnapshot: verifiedSnapshot,
            sig: computeDomTopologySignature(x.card.html),
          }),
        }))
        if (!allExempt) {
          warnings.push('中间页排版拓扑较为单一，可对单页点击「重设计此页」增加层次')
        }
      }
    }
  } else {
    const middleKinds = middleCards.map(x => x.card.kind)
    if (middleKinds.length >= 3 && new Set(middleKinds).size === 1) {
      const allExempt = isPersonalVerified && middleCards.every((x, idx) => exemptTemplateRepeat({
        personal: true,
        intentional: isIntentionalTemplateRepeat({
          card: x.card,
          prevCard: middleCards[idx === 0 ? 1 : idx - 1].card,
          templateSnapshot: verifiedSnapshot,
        }),
      }))
      if (!allExempt) {
        warnings.push('卡片版式较为单一，可在右侧切换不同卡型')
      }
    }
  }

  const deckStyle = XHS_DECK_STYLES.includes(raw.deckStyle) ? raw.deckStyle : 'tech'
  const tweaks = normalizeXhsTweaks(raw.tweaks)
  const out = { deckStyle, title, body, tags, cards, warnings }
  const resolvedMode = explicitMode || (verifiedSnapshot ? 'personal' : null)
  if (resolvedMode) out.mode = resolvedMode
  if (verifiedSnapshot) out.templateSnapshot = verifiedSnapshot
  if (verifiedSnapshot && Array.isArray(raw.templateOverrides)) {
    const cleanOverrides = [...new Set(raw.templateOverrides.filter(k => typeof k === 'string' && /^[a-z0-9_]{1,24}$/i.test(k)))]
    if (cleanOverrides.length) out.templateOverrides = cleanOverrides
  }
  if (tweaks) out.tweaks = tweaks
  if (customCss) out.customCss = customCss
  if (designPrompt) out.designPrompt = designPrompt
  if (raw.artDirection && typeof raw.artDirection === 'object') {
    const cleanField = (val, maxLen) => (
      typeof val === 'string'
        ? val.replace(CONTROL_CHARS, '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen)
        : ''
    )
    const genre = cleanField(raw.artDirection.genre, 48)
    const visualLanguage = cleanField(raw.artDirection.visualLanguage, 160)
    const continuity = cleanField(raw.artDirection.continuity, 240)
    const rhythm = cleanField(raw.artDirection.rhythm, 160)
    const endMood = ['light', 'tint', 'split', 'dark'].includes(raw.artDirection.endMood)
      ? raw.artDirection.endMood
      : ''
    if (genre || visualLanguage || continuity || rhythm || endMood) {
      out.artDirection = {
        ...(genre ? { genre } : {}),
        ...(visualLanguage ? { visualLanguage } : {}),
        ...(continuity ? { continuity } : {}),
        ...(rhythm ? { rhythm } : {}),
        ...(endMood ? { endMood } : {}),
      }
    }
  }
  const referencePlan = normalizeXhsReferencePlan(raw.referencePlan, {
    cards: raw.cards,
    referenceImageIds,
  })
  if (referencePlan) out.referencePlan = referencePlan
  return out
}

function resolveVerifiedTemplateSnapshot(templateSnapshot) {
  if (!templateSnapshot || typeof templateSnapshot !== 'object') return null
  try {
    return normalizePersonalTemplateSnapshot(templateSnapshot)
  } catch {
    return null
  }
}

function templateRoleForCardKind(kind) {
  if (kind === 'cover' || kind === 'quote' || kind === 'end') return kind
  return 'interior'
}

export function exemptTemplateRepeat(pair) {
  return Boolean(pair?.personal && pair?.intentional)
}

export function decideTemplateRepeatRepair({ personal, adjacent, sameTopology, sameFocus, alternatives = [] } = {}) {
  if (!personal) return 'legacy'
  return adjacent && sameTopology && sameFocus === true
    ? (Array.isArray(alternatives) && alternatives.length ? alternatives[0] : null)
    : null
}

export function isIntentionalTemplateRepeat({ card = null, prevCard = null, templateSnapshot = null, sig = '' } = {}) {
  const verified = resolveVerifiedTemplateSnapshot(templateSnapshot)
  if (!verified?.spec) return false
  const spec = verified.spec
  const role = card ? templateRoleForCardKind(card.kind) : 'interior'
  const effectiveSig = typeof sig === 'string' && sig.trim()
    ? sig.trim()
    : (card?.html ? computeDomTopologySignature(card.html) : '')

  if (effectiveSig) {
    const exemplars = Array.isArray(spec.exemplars) ? spec.exemplars : []
    for (const ex of exemplars) {
      if (!ex || (ex.role && ex.role !== role)) continue
      if (ex.topology && ex.topology === effectiveSig) return true
      if (ex.skeletonHtml && computeDomTopologySignature(ex.skeletonHtml) === effectiveSig) return true
    }
    const layouts = Array.isArray(spec.layouts) ? spec.layouts : []
    for (const layout of layouts) {
      if (!layout || (layout.role && layout.role !== role)) continue
      if (layout.topology && layout.topology === effectiveSig) return true
    }
  }

  if (card && prevCard) {
    const prevRole = templateRoleForCardKind(prevCard.kind)
    const pattern = typeof card.layoutArchetype === 'string' ? card.layoutArchetype.trim() : ''
    const prevPattern = typeof prevCard.layoutArchetype === 'string' ? prevCard.layoutArchetype.trim() : ''
    if (role === prevRole && pattern && pattern === prevPattern) {
      const layouts = Array.isArray(spec.layouts) ? spec.layouts : []
      if (layouts.some(layout => layout && layout.role === role && layout.pattern === pattern)) {
        return true
      }
    }
  }

  return false
}

function cleanOptionalCardField({ value, page, label, softLimit, strictCardLength, errors, warnings }) {
  if (value == null) return ''
  if (typeof value !== 'string') {
    errors.push(`第 ${page} 页${label}必须是文本`)
    return ''
  }
  if (CONTROL_CHARS.test(value)) {
    errors.push(`第 ${page} 页${label}包含不允许的控制字符`)
    return ''
  }
  const cleaned = value.replace(/[\r\n]+/g, ' ').trim()
  if (!cleaned) return ''
  const len = charCount(cleaned)
  const hardLimit = softLimit * 2
  if (len > hardLimit) {
    errors.push(`第 ${page} 页${label}超出 ${hardLimit} 字硬上限（当前 ${len} 字）`)
  } else if (len > softLimit) {
    if (strictCardLength) {
      errors.push(`第 ${page} 页${label}超出 ${softLimit} 字上限（当前 ${len} 字）`)
    } else {
      warnings.push(`第 ${page} 页${label}偏长（${len} 字，建议 ≤ ${softLimit} 字），可在右侧精简`)
    }
  }
  return cleaned
}

export function threadClipboardText(posts, { numbered = true } = {}) {
  const list = Array.isArray(posts) ? posts : []
  const total = list.length
  return list
    .map((post, index) => (numbered ? `${index + 1}/${total} ${post.text}` : post.text))
    .join('\n\n')
}

export function xhsClipboardText({ title = '', body = '', tags = [] } = {}) {
  const tagLine = Array.isArray(tags) && tags.length
    ? tags.map(tag => (String(tag).startsWith('#') ? String(tag) : `#${tag}`)).join(' ')
    : ''
  return [String(title).trim(), String(body).trim(), tagLine].filter(Boolean).join('\n\n')
}

const MAX_WECHAT_NEWSPIC_TOPICS = 10

function escapeWechatTopicHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function defaultWechatTopicId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`
}

export function normalizeWechatNewspicTags(tags = []) {
  if (!Array.isArray(tags)) return []
  const seen = new Set()
  const clean = []
  for (const raw of tags) {
    for (const token of String(raw ?? '').split(/[\s,，、#]+/)) {
      const tag = token.trim()
      if (!tag || seen.has(tag)) continue
      seen.add(tag)
      clean.push(tag)
      if (clean.length >= MAX_WECHAT_NEWSPIC_TOPICS) return clean
    }
  }
  return clean
}

export function xhsNewspicContent({
  body = '',
  tags = [],
  fallbackTitle = '',
  createTopicId = defaultWechatTopicId,
} = {}) {
  const idFn = typeof createTopicId === 'function' ? createTopicId : defaultWechatTopicId
  const cleanTags = normalizeWechatNewspicTags(tags)
  const tagLine = cleanTags.length
    ? cleanTags
      .map(tag => `<a class="wx_topic_link" topic-id="${idFn()}" style="color: #576B95 !important;" data-topic="1" data-recommend="">#${escapeWechatTopicHtml(tag)}</a>`)
      .join(' ')
    : ''
  const joined = [String(body ?? '').trim(), tagLine].filter(Boolean).join('\n\n')
  if (joined) return joined
  return String(fallbackTitle ?? '').trim()
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function sha256HexUtf8(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''))
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + temp1) >>> 0
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, '0')).join('')
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`
  }
  const keys = Object.keys(value).sort()
  const parts = []
  for (const key of keys) {
    const item = value[key]
    if (item === undefined) continue
    parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`)
  }
  return `{${parts.join(',')}}`
}

/**
 * 计算单张贴图卡片的跨端逻辑指纹（仅依赖影响该张卡视觉渲染的源数据，不含文章标题/正文/话题标签）。
 * 浏览器与 Node CLI 共用此函数，用于增量更新时跳过未改动卡片的重绘与重传。
 */
export function computeNewspicCardKey({
  card = null,
  index = 0,
  total = 1,
  palette = null,
  author = '',
  deckStyle = 'tech',
  tweaks = null,
  customCss = '',
  designPrompt = '',
  artDirection = null,
} = {}) {
  const payload = {
    v: 1,
    card: card && typeof card === 'object' ? card : null,
    index: Number.isInteger(index) ? index : Number(index) || 0,
    total: Number.isInteger(total) ? total : Number(total) || 1,
    palette: palette && typeof palette === 'object' ? palette : null,
    author: String(author ?? ''),
    deckStyle: String(deckStyle ?? 'tech'),
    tweaks: tweaks && typeof tweaks === 'object' ? tweaks : null,
    customCss: String(customCss ?? ''),
    designPrompt: String(designPrompt ?? ''),
    artDirection: artDirection && typeof artDirection === 'object' ? artDirection : null,
  }
  return `card:sha256:${sha256HexUtf8(canonicalJson(payload))}`
}

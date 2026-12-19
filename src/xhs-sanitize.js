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

// 小红书卡片 HTML/CSS 清洗、tweaks 规范化与长度工具。被 derive-shared 与 xhs-template-shared 共用。

export const CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g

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

export const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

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

export const ALLOWED_SEMANTIC_COLORS = new Set([
  '#15803D', '#16A34A', '#E5F7ED', '#E6F7EE', '#27C93F', '#DCFCE7',
  '#E11D48', '#FFF1F0', '#FF5F56', '#FEE2E2', '#C83E31',
  '#FFBD2E', '#FACC15', '#FFF09E', '#FFF3B0', '#FFF3A1', '#FEF9C3',
])

export const DATA_IMAGE_URI_RE = /data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+/gi

export function htmlMarkupLength(text) {
  if (typeof text !== 'string' || !text) return 0
  // 本地上传的 base64 截图体积大但不属于 HTML 标签预算，按 64 字符占位计入结构预算
  return text.replace(DATA_IMAGE_URI_RE, 'data:image/local;base64,placeholder').length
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

export function charCount(text) {
  return [...String(text ?? '')].length
}

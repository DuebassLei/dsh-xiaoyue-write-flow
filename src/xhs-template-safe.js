import { charCount, decodeCssEscapes, sanitizeXhsCss, splitTopLevelCommas } from './derive-shared.js'
import { XHS_PERSONAL_TEMPLATE_LIMITS } from './xhs-template-shared.js'

export const TEMPLATE_TEXT_SLOTS = new Set(['heading', 'badge', 'folio', 'item', 'caption', 'action'])

export function placeholder(role) {
  return '{{' + (TEMPLATE_TEXT_SLOTS.has(role) ? role : 'item') + '}}'
}

export const DENIED_TEMPLATE_TAGS = new Set([
  'text',
  'tspan',
  'image',
  'foreignobject',
  'a',
  'script',
  'style',
  'xhs-style',
  'xhs-page-style',
  'metadata',
  'title',
  'desc',
  'use',
  'iframe',
  'object',
  'embed',
  'form',
  'frameset',
  'applet',
  'base',
  'meta',
  'link',
  'noscript',
  'template',
  'input',
  'button',
  'textarea',
  'select',
  'audio',
  'video',
  'canvas',
])

const ALLOWED_TEMPLATE_HTML_TAGS = new Set([
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'main', 'footer', 'section', 'article', 'aside', 'figure', 'figcaption',
  'strong', 'b', 'em', 'i', 'u', 'mark', 'small',
  'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'hr', 'br',
])

const ALLOWED_TEMPLATE_SVG_TAGS = new Set([
  'svg', 'defs', 'pattern', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'stop',
  'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
])

const ALLOWED_SELECTOR_TAGS = new Set([
  ...ALLOWED_TEMPLATE_HTML_TAGS,
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
])

const SVG_CANONICAL_TAGS = Object.freeze({
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
})

const SVG_DEFS_ENTRY_TAGS = new Set(['lineargradient', 'radialgradient', 'pattern', 'clippath', 'mask'])
const SVG_SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])
const VOID_TAGS = new Set(['br', 'hr', 'img', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'stop'])

export const BUILTIN_SAFE_CLASSES = new Set([
  'xhs-artboard',
  'cd-header', 'cd-main', 'cd-footer', 'cd-title', 'cd-title-xl', 'cd-sub',
  'cd-callout', 'cd-callout-line', 'cd-eyebrow', 'cd-eyebrow-row', 'cd-eyebrow-sub',
  'cd-accent-pill', 'cd-status-pill', 'cd-slot', 'cd-slot-title', 'cd-col-grid',
  'cd-metrics-grid', 'cd-table-card', 'cd-hl', 'cd-ribbon',
  'spread-head', 'spread-main', 'spread-foot', 'spread-title', 'spread-lead',
  'spread-rows', 'spread-row', 'spread-pairs', 'spread-image', 'spread-value', 'spread-note',
  'is-opening', 'is-dense', 'is-free', 'is-free-art', 'is-free-letter', 'is-free-original',
])

const ALLOWED_CSS_PROPS = new Set([
  'display', 'flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'grid-template-columns', 'grid-template-rows', 'grid-auto-rows', 'grid-auto-flow', 'grid-column', 'grid-row',
  'align-items', 'align-self', 'align-content', 'justify-content', 'justify-items', 'justify-self',
  'place-items', 'place-content', 'gap', 'row-gap', 'column-gap',
  'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height', 'aspect-ratio',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index',
  'overflow', 'overflow-x', 'overflow-y', 'box-sizing',
  'background', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-width', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-style', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-radius', 'border-collapse', 'border-spacing', 'outline', 'outline-offset', 'box-shadow',
  'color', 'opacity', 'font-size', 'font-weight', 'font-style', 'font-family',
  'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration',
  'writing-mode', 'white-space', 'word-break', 'overflow-wrap',
  'transform', 'transform-origin', 'clip-path', 'object-fit', 'object-position',
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
])

export const ALLOWED_CSS_CUSTOM_VARS = new Set([
  '--xhs-accent', '--xhs-accent-2', '--xhs-tint', '--xhs-accent-line',
  '--xhs-bg', '--xhs-card', '--xhs-muted-bg', '--xhs-dark',
  '--xhs-ink', '--xhs-ink2', '--xhs-ink3', '--xhs-line',
  '--xhs-radius', '--xhs-scale', '--xhs-density', '--xhs-font', '--xhs-mono',
])

const SAFE_CSS_FUNCTIONS = new Set([
  'var', 'rgb', 'rgba', 'hsl', 'hsla', 'color-mix',
  'calc', 'min', 'max', 'clamp', 'minmax', 'repeat', 'fit-content',
  'linear-gradient', 'radial-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'conic-gradient',
  'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley', 'rotate', 'skew', 'skewx', 'skewy', 'matrix',
  'polygon', 'circle', 'ellipse', 'inset',
])

const SAFE_CSS_VALUE_KEYWORDS = new Set([
  'auto', 'none', 'normal', 'inherit', 'initial', 'unset', 'currentcolor', 'transparent',
  'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid',
  'table', 'table-row', 'table-cell', 'contents', 'flow-root', 'list-item',
  'row', 'row-reverse', 'column', 'column-reverse', 'wrap', 'nowrap', 'wrap-reverse', 'dense',
  'start', 'end', 'flex-start', 'flex-end', 'center', 'stretch', 'baseline', 'first', 'last',
  'space-between', 'space-around', 'space-evenly', 'self-start', 'self-end', 'safe', 'unsafe',
  'relative', 'absolute', 'static', 'sticky',
  'hidden', 'visible', 'clip', 'scroll', 'border-box', 'content-box',
  'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset',
  'thin', 'medium', 'thick',
  'collapse', 'separate', 'no-repeat', 'repeat', 'repeat-x', 'repeat-y', 'space', 'round',
  'cover', 'contain', 'fill', 'scale-down',
  'left', 'right', 'top', 'bottom', 'justify',
  'uppercase', 'lowercase', 'capitalize', 'underline', 'line-through', 'overline',
  'bold', 'bolder', 'lighter', 'italic', 'oblique',
  'horizontal-tb', 'vertical-rl', 'vertical-lr',
  'pre', 'pre-wrap', 'pre-line', 'break-spaces', 'break-all', 'keep-all', 'break-word', 'anywhere',
  'min-content', 'max-content', 'auto-fill', 'auto-fit', 'span',
  'butt', 'square', 'miter', 'bevel', 'miter-clip', 'arcs', 'nonzero', 'evenodd',
  'in', 'srgb', 'oklab', 'oklch', 'to', 'at', 'from', 'closest-side', 'closest-corner', 'farthest-side', 'farthest-corner',
  'black', 'white', 'gray', 'grey', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'brown',
  'cyan', 'teal', 'navy', 'olive', 'maroon', 'silver', 'gold', 'coral', 'salmon', 'ivory', 'beige',
  'khaki', 'linen', 'wheat', 'tan', 'crimson', 'indigo', 'violet',
])

const SAFE_CANONICAL_FONTS = new Map([
  ['serif', 'serif'],
  ['sans-serif', 'sans-serif'],
  ['monospace', 'monospace'],
  ['system-ui', 'system-ui'],
  ['-apple-system', '-apple-system'],
  ['georgia', 'Georgia'],
  ['songti sc', '"Songti SC"'],
  ['stsong', '"STSong"'],
  ['noto serif sc', '"Noto Serif SC"'],
  ['noto sans sc', '"Noto Sans SC"'],
  ['pingfang sc', '"PingFang SC"'],
  ['hiragino sans gb', '"Hiragino Sans GB"'],
  ['microsoft yahei', '"Microsoft YaHei"'],
  ['jetbrains mono', '"JetBrains Mono"'],
])

const SVG_ATTR_CANONICAL = Object.freeze({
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
})

const SVG_NON_NEGATIVE_LEN_ATTRS = new Set(['width', 'height', 'r', 'rx', 'ry', 'fr', 'stroke-width'])
const SVG_SIGNED_LEN_ATTRS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'fx', 'fy', 'stroke-dashoffset'])
const SVG_RATIO_ATTRS = new Set(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'offset', 'stroke-miterlimit'])
const SVG_UNITS_ATTRS = new Set(['patternunits', 'patterncontentunits', 'gradientunits', 'clippathunits', 'maskunits'])
const SVG_TRANSFORM_ATTRS = new Set(['transform', 'gradienttransform', 'patterntransform'])
const SVG_ENUM_VALUES = Object.freeze({
  'stroke-linecap': new Set(['butt', 'round', 'square']),
  'stroke-linejoin': new Set(['miter', 'round', 'bevel', 'miter-clip', 'arcs']),
  'fill-rule': new Set(['nonzero', 'evenodd']),
  'clip-rule': new Set(['nonzero', 'evenodd']),
  spreadmethod: new Set(['pad', 'reflect', 'repeat']),
})

const SAFE_STATIC_PAINT_VALUE_RE = /^(?:none|currentColor|transparent|#[0-9a-fA-F]{3,8}|rgba?\(\s*\d+(?:\.\d+)?%?(?:\s*,\s*\d+(?:\.\d+)?%?){2}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i

function normalizeSafeSvgPaintValue(val) {
  if (/^var\s*\(/i.test(val)) {
    const m = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*(#[0-9a-fA-F]{3,8})\s*)?\)$/i.exec(val)
    if (!m) return null
    const varName = m[1].toLowerCase()
    if (!ALLOWED_CSS_CUSTOM_VARS.has(varName)) return null
    return m[2] ? `var(${varName}, ${m[2]})` : `var(${varName})`
  }
  return SAFE_STATIC_PAINT_VALUE_RE.test(val) ? val : null
}
const SVG_TRANSFORM_GRAMMAR_RE = /^\s*(?:(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){0,5}\s*\)\s*){1,8}$/
const SVG_PRESERVE_ASPECT_RE = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/
const SVG_NON_NEGATIVE_LEN_RE = /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/
const SVG_SIGNED_LEN_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/
const SVG_RATIO_RE = /^(?:\d+\.?\d*|\.\d+)%?$/
const SVG_DASHARRAY_RE = /^(?:none|(?:\d+\.?\d*|\.\d+)(?:px|%)?(?:[\s,]+(?:\d+\.?\d*|\.\d+)(?:px|%)?)*)$/
const FOLIO_HINT_RE = /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/

export function createClassRenumberer() {
  const map = new Map()
  let counter = 0
  return {
    map,
    mapToken(rawToken) {
      const token = String(rawToken || '').trim()
      if (!token) return ''
      if (BUILTIN_SAFE_CLASSES.has(token)) return token
      // Preserve already-renumbered xt-cN tokens inside the same renumberer
      for (const mapped of map.values()) {
        if (mapped === token) return token
      }
      if (!map.has(token)) {
        counter += 1
        map.set(token, `xt-c${counter}`)
      }
      return map.get(token)
    },
  }
}

function sanitizeFontFamilyValue(rawVal) {
  const kept = []
  for (const part of String(rawVal || '').split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (/^var\(\s*--xhs-(?:font|mono)\s*\)$/i.test(trimmed)) {
      kept.push(trimmed)
      continue
    }
    const unquoted = trimmed.replace(/^["']+|["']+$/g, '').trim().toLowerCase()
    const canonical = SAFE_CANONICAL_FONTS.get(unquoted)
    if (canonical && !kept.includes(canonical)) kept.push(canonical)
  }
  return kept.join(', ')
}

const CSS_TOKEN_RE = /(\s+|[,/+*])|(#[0-9a-fA-F]{3,8})(?![a-zA-Z0-9_-])|([-+]?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex|deg|rad|turn|fr|s|ms)?)(?![a-zA-Z0-9_-])|(--[a-zA-Z0-9_-]+)|([a-zA-Z-]+)\(|(\))|([a-zA-Z-]+)(?![a-zA-Z0-9_])|(-)/y

function isSafeCssValueGrammar(val) {
  if (!val || val.length > 400 || /[\ufffd;{}<>\\'"`]/.test(val)) return false
  let depth = 0
  const fnStack = []
  let cursor = 0
  CSS_TOKEN_RE.lastIndex = 0

  while (cursor < val.length) {
    CSS_TOKEN_RE.lastIndex = cursor
    const m = CSS_TOKEN_RE.exec(val)
    if (!m || m.index !== cursor) return false
    cursor = CSS_TOKEN_RE.lastIndex

    if (m[1] || m[2] || m[3] || m[8]) {
      // separator / hex color / numeric dimension / standalone minus operator
      continue
    }
    if (m[4]) {
      // CSS custom property reference: only allowed inside var(...) and must be in ALLOWED_CSS_CUSTOM_VARS
      if (fnStack[fnStack.length - 1] !== 'var') return false
      if (!ALLOWED_CSS_CUSTOM_VARS.has(m[4].toLowerCase())) return false
      continue
    }
    if (m[5]) {
      const fn = m[5].toLowerCase()
      if (!SAFE_CSS_FUNCTIONS.has(fn)) return false
      depth += 1
      if (depth > 5) return false
      fnStack.push(fn)
      continue
    }
    if (m[6]) {
      depth -= 1
      if (depth < 0) return false
      fnStack.pop()
      continue
    }
    if (m[7]) {
      const kw = m[7].toLowerCase()
      if (!SAFE_CSS_VALUE_KEYWORDS.has(kw)) return false
    }
  }
  return depth === 0
}

export function sanitizeTemplateInlineStyle(rawStyle, { defsIdMap = null } = {}) {
  if (typeof rawStyle !== 'string' || !rawStyle.trim()) return ''
  const parts = rawStyle.split(';')
  const kept = []
  for (const part of parts) {
    const idx = part.indexOf(':')
    if (idx === -1) continue
    const prop = decodeCssEscapes(part.slice(0, idx)).trim().toLowerCase()
    let val = decodeCssEscapes(part.slice(idx + 1)).trim()
    if (!prop || !val) continue
    if (/[\ufffd;{}<>\\]/.test(prop) || /[\ufffd;{}<>\\]/.test(val)) continue

    const isAllowedProp = ALLOWED_CSS_PROPS.has(prop) || ALLOWED_CSS_CUSTOM_VARS.has(prop)
    if (!isAllowedProp) continue

    if (/url\s*\(/i.test(val)) {
      if (prop !== 'clip-path' && prop !== 'fill' && prop !== 'stroke' && prop !== 'mask') continue
      const urlMatch = /^url\(\s*['"]?#([a-zA-Z0-9_:-]+)['"]?\s*\)$/i.exec(val)
      if (!urlMatch) continue
      const rawRef = urlMatch[1]
      const mappedId = defsIdMap?.get(rawRef) || (/^xt-d\d+$/.test(rawRef) ? rawRef : '')
      if (!mappedId) continue
      val = `url(#${mappedId})`
    } else if (prop === 'font-family') {
      val = sanitizeFontFamilyValue(val)
      if (!val) continue
    } else {
      if (prop === 'position' && /^fixed\b/i.test(val)) {
        val = 'absolute'
      }
      if (!isSafeCssValueGrammar(val)) continue
    }

    kept.push(`${prop}:${val}`)
  }
  return kept.join(';')
}

function rewriteCompoundSelectorSegment(segment, renumberer, { allowUnmappedClasses = false, allowFunctionalPseudo = true } = {}) {
  let rest = segment.trim()
  if (!rest) return null
  const pendingPseudos = []

  rest = rest.replace(/:(first-child|last-child|nth-child\(\d+\)|(not|where)\(([^()]+)\))/gi, (_full, body, fnName, innerList) => {
    pendingPseudos.push({ body, fnName, innerList })
    return ''
  })

  if (rest.includes(':')) return null

  const m = /^(\*|[a-zA-Z][a-zA-Z0-9-]*)?((?:\.[a-zA-Z_-][a-zA-Z0-9_-]*)*)$/.exec(rest)
  if (!m) return null
  const rawTag = m[1] || ''
  const rawClassPart = m[2] || ''
  if (!rawTag && !rawClassPart && !pendingPseudos.length) return null

  let cleanTag = ''
  if (rawTag === '*') {
    cleanTag = '*'
  } else if (rawTag) {
    const lowerTag = rawTag.toLowerCase()
    if (!ALLOWED_SELECTOR_TAGS.has(lowerTag)) return null
    cleanTag = SVG_CANONICAL_TAGS[lowerTag] || lowerTag
  }

  const cleanClasses = []
  if (rawClassPart) {
    for (const cls of rawClassPart.slice(1).split('.')) {
      if (BUILTIN_SAFE_CLASSES.has(cls)) {
        cleanClasses.push(`.${cls}`)
      } else if (renumberer.map.has(cls)) {
        cleanClasses.push(`.${renumberer.map.get(cls)}`)
      } else if ([...renumberer.map.values()].includes(cls)) {
        cleanClasses.push(`.${cls}`)
      } else if (allowUnmappedClasses) {
        cleanClasses.push(`.${renumberer.mapToken(cls)}`)
      } else {
        return null
      }
    }
  }

  const pseudos = []
  for (const item of pendingPseudos) {
    if (!item.fnName) {
      pseudos.push(`:${item.body.toLowerCase()}`)
      continue
    }
    if (!allowFunctionalPseudo) return null
    const mappedBranches = []
    for (const rawBranch of splitTopLevelCommas(item.innerList)) {
      const cleanBranch = rewriteSelectorBranch(rawBranch, renumberer, {
        allowUnmappedClasses,
        allowFunctionalPseudo: false,
      })
      if (!cleanBranch) return null
      mappedBranches.push(cleanBranch)
    }
    pseudos.push(`:${item.fnName.toLowerCase()}(${mappedBranches.join(', ')})`)
  }

  return `${cleanTag}${cleanClasses.join('')}${pseudos.join('')}`
}

function rewriteSelectorBranch(rawSelector, renumberer, { allowUnmappedClasses = false, allowFunctionalPseudo = true } = {}) {
  const sel = decodeCssEscapes(String(rawSelector || '')).trim()
  if (!sel || /[<\[\]#"'\\@\ufffd]/.test(sel)) return ''
  if (/::?(?:before|after)\b/i.test(sel)) return ''

  // Tokenize by combinators ('>', '+', '~', or whitespace) outside parentheses
  const parts = []
  let depth = 0
  let buf = ''
  const flushSeg = () => {
    const trimmed = buf.trim()
    buf = ''
    if (trimmed) parts.push({ type: 'seg', value: trimmed })
  }

  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i]
    if (ch === '(') {
      depth += 1
      buf += ch
    } else if (ch === ')') {
      depth -= 1
      if (depth < 0) return ''
      buf += ch
    } else if (depth === 0 && (ch === '>' || ch === '+' || ch === '~')) {
      flushSeg()
      const prev = parts[parts.length - 1]
      if (!prev) return ''
      if (prev.type === 'comb') {
        if (prev.value === ' ') {
          prev.value = ` ${ch} `
        } else {
          return ''
        }
      } else {
        parts.push({ type: 'comb', value: ` ${ch} ` })
      }
    } else if (depth === 0 && /\s/.test(ch)) {
      if (buf.trim()) {
        flushSeg()
        if (parts[parts.length - 1]?.type !== 'comb') {
          parts.push({ type: 'comb', value: ' ' })
        }
      }
    } else {
      buf += ch
    }
  }
  if (depth !== 0) return ''
  flushSeg()
  while (parts.length && parts[parts.length - 1].type === 'comb' && parts[parts.length - 1].value === ' ') {
    parts.pop()
  }
  if (!parts.length || parts[0].type === 'comb' || parts[parts.length - 1].type === 'comb') return ''

  const out = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type === 'comb') {
      if (i === 0 || i === parts.length - 1 || parts[i - 1].type === 'comb') return ''
      out.push(p.value)
    } else {
      const cleanSeg = rewriteCompoundSelectorSegment(p.value, renumberer, {
        allowUnmappedClasses,
        allowFunctionalPseudo,
      })
      if (!cleanSeg) return ''
      out.push(cleanSeg)
    }
  }
  return out.join('')
}

export function sanitizeTemplateCss(rawCss, {
  renumberer = null,
  allowUnmappedClasses = true,
  scope = '.xhs-artboard',
  maxChars = XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplarPageCssChars,
} = {}) {
  if (typeof rawCss !== 'string' || !rawCss.trim()) return ''
  const preCleaned = sanitizeXhsCss(rawCss, { scope, maxChars: Number.POSITIVE_INFINITY })
  if (!preCleaned) return ''
  const activeRenumberer = renumberer || createClassRenumberer()

  const rules = []
  let usedLen = 0
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g
  let m
  while ((m = ruleRe.exec(preCleaned)) !== null) {
    const rawSels = m[1].trim()
    const rawDecls = m[2].trim()
    const cleanDecls = sanitizeTemplateInlineStyle(rawDecls)
    if (!cleanDecls) continue

    const cleanSels = []
    for (const part of splitTopLevelCommas(rawSels)) {
      const mapped = rewriteSelectorBranch(part, activeRenumberer, { allowUnmappedClasses })
      if (!mapped) continue
      const scoped = mapped === scope || mapped.startsWith(`${scope} `) || mapped.startsWith(`${scope}.`) || mapped.startsWith(`${scope}:`)
        ? mapped
        : `${scope} ${mapped}`
      if (!cleanSels.includes(scoped)) cleanSels.push(scoped)
    }
    if (!cleanSels.length) continue
    const rule = `${cleanSels.join(', ')} { ${cleanDecls.replace(/;/g, '; ')}; }`
    if (usedLen + rule.length + 1 > maxChars) break
    rules.push(rule)
    usedLen += rule.length + 1
  }
  return rules.join('\n').trim()
}

export function analyzeSvgPath(rawD) {
  if (typeof rawD !== 'string') return { valid: false }
  const d = rawD.trim()
  if (!d || d.length > 4000 || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(d)) {
    return { valid: false }
  }
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  if (!tokens || !tokens.length || !/^[Mm]$/.test(tokens[0])) {
    return { valid: false }
  }

  const PARAM_COUNTS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
  let i = 0
  let cmd = ''
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let cmdCount = 0
  let moveCount = 0
  let closeCount = 0
  let curveCount = 0
  let orthoCount = 0

  const markPoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }

  while (i < tokens.length) {
    const tok = tokens[i]
    if (/^[A-Za-z]$/.test(tok)) {
      cmd = tok
      i += 1
      if (cmd === 'Z' || cmd === 'z') {
        cmdCount += 1
        closeCount += 1
        cx = sx
        cy = sy
        continue
      }
    } else if (!cmd) {
      return { valid: false }
    }

    const upper = cmd.toUpperCase()
    const step = PARAM_COUNTS[upper]
    if (!step) return { valid: false }
    if (i + step > tokens.length) return { valid: false }
    const nums = []
    for (let k = 0; k < step; k++) {
      const n = Number(tokens[i + k])
      if (!Number.isFinite(n)) return { valid: false }
      nums.push(n)
    }
    i += step
    cmdCount += 1
    const rel = cmd === cmd.toLowerCase()

    if (upper === 'M') {
      moveCount += 1
      cx = rel ? cx + nums[0] : nums[0]
      cy = rel ? cy + nums[1] : nums[1]
      sx = cx
      sy = cy
      markPoint(cx, cy)
      cmd = rel ? 'l' : 'L'
    } else if (upper === 'L') {
      const nx = rel ? cx + nums[0] : nums[0]
      const ny = rel ? cy + nums[1] : nums[1]
      if (Math.abs(nx - cx) < 0.01 || Math.abs(ny - cy) < 0.01) orthoCount += 1
      cx = nx
      cy = ny
      markPoint(cx, cy)
    } else if (upper === 'H') {
      orthoCount += 1
      cx = rel ? cx + nums[0] : nums[0]
      markPoint(cx, cy)
    } else if (upper === 'V') {
      orthoCount += 1
      cy = rel ? cy + nums[0] : nums[0]
      markPoint(cx, cy)
    } else if (upper === 'C') {
      curveCount += 1
      markPoint(rel ? cx + nums[0] : nums[0], rel ? cy + nums[1] : nums[1])
      markPoint(rel ? cx + nums[2] : nums[2], rel ? cy + nums[3] : nums[3])
      cx = rel ? cx + nums[4] : nums[4]
      cy = rel ? cy + nums[5] : nums[5]
      markPoint(cx, cy)
    } else if (upper === 'S' || upper === 'Q') {
      curveCount += 1
      markPoint(rel ? cx + nums[0] : nums[0], rel ? cy + nums[1] : nums[1])
      cx = rel ? cx + nums[2] : nums[2]
      cy = rel ? cy + nums[3] : nums[3]
      markPoint(cx, cy)
    } else if (upper === 'T') {
      curveCount += 1
      cx = rel ? cx + nums[0] : nums[0]
      cy = rel ? cy + nums[1] : nums[1]
      markPoint(cx, cy)
    } else if (upper === 'A') {
      curveCount += 1
      cx = rel ? cx + nums[5] : nums[5]
      cy = rel ? cy + nums[6] : nums[6]
      markPoint(cx, cy)
    }
  }

  const spanX = Number.isFinite(maxX - minX) ? maxX - minX : 0
  const spanY = Number.isFinite(maxY - minY) ? maxY - minY : 0
  const isSuspect = (
    moveCount >= 2
    || (orthoCount >= 10 && curveCount === 0)
    || cmdCount > 36
  )

  return {
    valid: cmdCount > 0,
    cmdCount,
    moveCount,
    closeCount,
    curveCount,
    orthoCount,
    spanX,
    spanY,
    isSuspect,
  }
}

function parseTransform2D(transformStr) {
  if (typeof transformStr !== 'string' || !transformStr) return { tx: 0, ty: 0, sx: 1, sy: 1 }
  let tx = 0
  let ty = 0
  let sx = 1
  let sy = 1
  for (const m of transformStr.matchAll(/translate\(\s*([-+]?[\d.]+)(?:[\s,]+([-+]?[\d.]+))?\s*\)/gi)) {
    tx += (Number(m[1]) || 0) * sx
    ty += (Number(m[2]) || 0) * sy
  }
  for (const m of transformStr.matchAll(/scale\(\s*([-+]?[\d.]+)(?:[\s,]+([-+]?[\d.]+))?\s*\)/gi)) {
    const nx = Number(m[1])
    const ny = m[2] !== undefined ? Number(m[2]) : nx
    if (Number.isFinite(nx) && nx !== 0) sx *= Math.abs(nx)
    if (Number.isFinite(ny) && ny !== 0) sy *= Math.abs(ny)
  }
  for (const m of transformStr.matchAll(/matrix\(\s*([-+]?[\d.]+)[\s,]+([-+]?[\d.]+)[\s,]+([-+]?[\d.]+)[\s,]+([-+]?[\d.]+)[\s,]+([-+]?[\d.]+)[\s,]+([-+]?[\d.]+)\s*\)/gi)) {
    const a = Number(m[1]) || 0
    const b = Number(m[2]) || 0
    const c = Number(m[3]) || 0
    const d = Number(m[4]) || 0
    const msx = Math.hypot(a, b)
    const msy = Math.hypot(c, d)
    if (msx > 0) sx *= msx
    if (msy > 0) sy *= msy
    tx += Number(m[5]) || 0
    ty += Number(m[6]) || 0
  }
  return { tx, ty, sx, sy }
}

function parseSvgViewport(svgOrTileNode, fallback = { minX: 0, minY: 0, width: 1080, height: 1440 }) {
  const vb = String(svgOrTileNode?.attrs?.viewbox ?? svgOrTileNode?.attrs?.viewBox ?? '').trim()
  if (vb) {
    const nums = (vb.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number)
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      return { minX: nums[0], minY: nums[1], width: nums[2], height: nums[3] }
    }
  }
  const w = parseFloat(svgOrTileNode?.attrs?.width)
  const h = parseFloat(svgOrTileNode?.attrs?.height)
  return {
    minX: 0,
    minY: 0,
    width: Number.isFinite(w) && w > 0 ? w : fallback.width,
    height: Number.isFinite(h) && h > 0 ? h : fallback.height,
  }
}

function subtreeHasSvgShape(node) {
  if (!node || node.kind !== 'element') return false
  const tag = String(node.tag || '').toLowerCase()
  if (SVG_SHAPE_TAGS.has(tag)) return true
  return (node.children ?? []).some(subtreeHasSvgShape)
}

export function isDecorativeSvgSafe(svgNode) {
  const rootViewport = parseSvgViewport(svgNode)
  let rectCount = 0
  let lineCount = 0
  let polyCount = 0
  let circleCount = 0
  let smallPathCount = 0
  let transformedGroups = 0
  let visibleShapeCount = 0
  let suspect = false
  const circleCenters = new Set()

  // Inspect ALL shapes including those inside <defs> (<pattern>, <mask>, <clipPath>) so QR matrices cannot hide in <defs>
  function walk(node, tx = 0, ty = 0, sx = 1, sy = 1, inDefs = false, activeViewport = rootViewport) {
    if (!node || node.kind !== 'element' || suspect) return
    const tag = node.tag.toLowerCase()
    if (DENIED_TEMPLATE_TAGS.has(tag)) return

    const nextInDefs = inDefs || tag === 'defs'
    const nextViewport = tag === 'pattern' ? parseSvgViewport(node, activeViewport) : activeViewport
    const tf = parseTransform2D(node.attrs?.transform || node.attrs?.patterntransform || node.attrs?.patternTransform)
    const nx = tag === 'pattern' ? 0 : tx + tf.tx * sx
    const ny = tag === 'pattern' ? 0 : ty + tf.ty * sy
    const nsx = tag === 'pattern' ? 1 : sx * tf.sx
    const nsy = tag === 'pattern' ? 1 : sy * tf.sy

    if (tag === 'g' && node.attrs?.transform && subtreeHasSvgShape(node)) {
      transformedGroups += 1
    }
    if (SVG_SHAPE_TAGS.has(tag)) {
      if (!nextInDefs) visibleShapeCount += 1
      if (tag === 'rect') {
        rectCount += 1
        if (rectCount >= 9) {
          suspect = true
          return
        }
      } else if (tag === 'line') {
        lineCount += 1
        if (lineCount > 16) {
          suspect = true
          return
        }
      } else if (tag === 'path') {
        const stats = analyzeSvgPath(node.attrs?.d || '')
        if (!stats.valid || stats.isSuspect) {
          suspect = true
          return
        }
        const normSpanX = (stats.spanX * nsx) / nextViewport.width
        const normSpanY = (stats.spanY * nsy) / nextViewport.height
        if (normSpanX > 0 && normSpanX < 0.22 && normSpanY > 0 && normSpanY < 0.45 && stats.cmdCount >= 10) {
          suspect = true
          return
        }
        if (normSpanX < 0.28 && normSpanY < 0.45) smallPathCount += 1
        if (smallPathCount >= 5) {
          suspect = true
          return
        }
      } else if (tag === 'circle' || tag === 'ellipse') {
        circleCount += 1
        const cx = ((Number(node.attrs?.cx) || 0) * nsx + nx - nextViewport.minX) / nextViewport.width
        const cy = ((Number(node.attrs?.cy) || 0) * nsy + ny - nextViewport.minY) / nextViewport.height
        circleCenters.add(`${tag === 'circle' && nextInDefs ? 'defs:' : ''}${Math.round(cx * 50)}:${Math.round(cy * 50)}`)
        if (circleCenters.size >= 8 || circleCount > 24) {
          suspect = true
          return
        }
      } else if (tag === 'polygon' || tag === 'polyline') {
        polyCount += 1
        const pts = String(node.attrs?.points || '').trim()
        const nums = pts.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) || []
        if (polyCount > 12 || nums.length < 4 || nums.length > 32) {
          suspect = true
          return
        }
      }
    }

    for (const child of node.children ?? []) {
      walk(child, nx, ny, nsx, nsy, nextInDefs, nextViewport)
    }
  }

  walk(svgNode, 0, 0, 1, 1, false, rootViewport)
  if (suspect || transformedGroups >= 8 || visibleShapeCount === 0) return false
  return true
}

function sanitizeSvgAttribute(lowerKey, rawVal, defsMap) {
  const val = decodeCssEscapes(String(rawVal ?? '')).trim()
  if (!val || /[\ufffd<>\\'"`]/.test(val)) return null

  if (lowerKey === 'fill' || lowerKey === 'stroke' || lowerKey === 'stop-color') {
    if (/^url\s*\(/i.test(val)) {
      const m = /^url\(\s*#([a-zA-Z0-9_:-]+)\s*\)$/i.exec(val)
      if (!m) return null
      const mapped = defsMap?.get(m[1]) || (/^xt-d\d+$/.test(m[1]) ? m[1] : '')
      return mapped ? `url(#${mapped})` : null
    }
    return normalizeSafeSvgPaintValue(val)
  }

  if (lowerKey === 'clip-path' || lowerKey === 'mask') {
    const m = /^url\(\s*#([a-zA-Z0-9_:-]+)\s*\)$/i.exec(val)
    if (!m) return null
    const mapped = defsMap?.get(m[1]) || (/^xt-d\d+$/.test(m[1]) ? m[1] : '')
    return mapped ? `url(#${mapped})` : null
  }

  if (lowerKey === 'viewbox') {
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){3}$/.test(val)) return null
    const nums = val.split(/[\s,]+/).map(Number)
    if (nums.length !== 4 || !nums.every(Number.isFinite) || !(nums[2] > 0) || !(nums[3] > 0)) return null
    return nums.join(' ')
  }

  if (lowerKey === 'preserveaspectratio') {
    return SVG_PRESERVE_ASPECT_RE.test(val) ? val : null
  }

  if (SVG_NON_NEGATIVE_LEN_ATTRS.has(lowerKey)) {
    return SVG_NON_NEGATIVE_LEN_RE.test(val) ? val : null
  }

  if (SVG_SIGNED_LEN_ATTRS.has(lowerKey)) {
    return SVG_SIGNED_LEN_RE.test(val) ? val : null
  }

  if (SVG_RATIO_ATTRS.has(lowerKey)) {
    return SVG_RATIO_RE.test(val) ? val : null
  }

  if (lowerKey === 'stroke-dasharray') {
    return SVG_DASHARRAY_RE.test(val) ? val : null
  }

  if (SVG_UNITS_ATTRS.has(lowerKey)) {
    return (val === 'userSpaceOnUse' || val === 'objectBoundingBox') ? val : null
  }

  if (Object.hasOwn(SVG_ENUM_VALUES, lowerKey)) {
    return SVG_ENUM_VALUES[lowerKey].has(val) ? val : null
  }

  if (SVG_TRANSFORM_ATTRS.has(lowerKey)) {
    return SVG_TRANSFORM_GRAMMAR_RE.test(val) ? val.replace(/\s+/g, ' ').trim() : null
  }

  if (lowerKey === 'points') {
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){3,31}$/.test(val)) return null
    const nums = val.trim().split(/[\s,]+/).map(Number)
    if (nums.length < 4 || nums.length > 32 || nums.length % 2 !== 0 || !nums.every(Number.isFinite)) return null
    return val.replace(/\s+/g, ' ').trim()
  }

  if (lowerKey === 'd') {
    return analyzeSvgPath(val).valid ? val : null
  }

  return null
}

function inferTextSlot(ancestors, rawText, siblingSlotCounts) {
  const tags = ancestors.map(a => a.tag)
  const rawClasses = ancestors.map(a => String(a.rawClass || '').toLowerCase()).join(' ')
  if (tags.some(t => /^h[1-6]$/.test(t)) || /\b(?:cd-title|cd-title-xl|spread-title)\b/.test(rawClasses)) {
    return 'heading'
  }
  if (tags.includes('figcaption') || /\b(?:caption|fig-cap)\b/.test(rawClasses)) {
    return 'caption'
  }
  if (/\b(?:folio|page-no|pageno|page-num)\b/.test(rawClasses) || FOLIO_HINT_RE.test(rawText)) {
    if (tags.includes('header') || tags.includes('footer') || /\bcd-(?:header|footer)\b/.test(rawClasses)) return 'folio'
  }
  if (tags.includes('header') || /\bcd-header\b/.test(rawClasses)) {
    return (siblingSlotCounts.headerText > 0) ? 'folio' : 'badge'
  }
  if (tags.includes('footer') || /\bcd-footer\b/.test(rawClasses)) {
    return FOLIO_HINT_RE.test(rawText) ? 'folio' : 'action'
  }
  if (/\b(?:callout|cta|action|tear)\b/.test(rawClasses)) {
    return 'action'
  }
  return 'item'
}

function decodeHtmlEntities(input) {
  if (typeof input !== 'string' || !input.includes('&')) return String(input ?? '')
  return input
    .replace(/&#x([0-9a-fA-F]{1,6});?/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16)
      if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd'
      return String.fromCodePoint(cp)
    })
    .replace(/&#(\d{1,7});?/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10)
      if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd'
      return String.fromCodePoint(cp)
    })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

function parseRawAttrs(rawAttrStr) {
  const attrs = {}
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m
  while ((m = attrRe.exec(String(rawAttrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return attrs
}

function isHiddenInlineStyle(rawStyle) {
  if (typeof rawStyle !== 'string' || !rawStyle) return false
  const s = decodeCssEscapes(rawStyle)
  if (/display\s*:\s*none\b/i.test(s)) return true
  if (/visibility\s*:\s*hidden\b/i.test(s)) return true
  const op = /opacity\s*:\s*([-+]?[\d.]+)/i.exec(s)
  if (op && Number(op[1]) <= 0.01) return true
  return false
}

export function sanitizeNodeTableTree(rawRoot, { renumberer = null } = {}) {
  if (!rawRoot || typeof rawRoot !== 'object' || rawRoot.kind !== 'root' || !Array.isArray(rawRoot.children)) {
    return null
  }
  const activeRenumberer = renumberer || createClassRenumberer()
  let defsCounter = 0

  function collectDefsMap(svgNode) {
    const defsMap = new Map()
    function scan(n) {
      if (!n || n.kind !== 'element') return
      const tag = String(n.tag || '').toLowerCase()
      if (SVG_DEFS_ENTRY_TAGS.has(tag) && typeof n.attrs?.id === 'string' && n.attrs.id.trim()) {
        const rawId = n.attrs.id.trim()
        if (!defsMap.has(rawId)) {
          defsCounter += 1
          defsMap.set(rawId, `xt-d${defsCounter}`)
        }
      }
      for (const c of n.children ?? []) scan(c)
    }
    scan(svgNode)
    return defsMap
  }

  function cleanNode(node, inSvg = false, defsMap = null, depth = 0) {
    if (!node || depth > 20) return null
    if (node.kind === 'slot') {
      if (inSvg) return null
      return { kind: 'slot', slot: TEMPLATE_TEXT_SLOTS.has(node.slot) ? node.slot : 'item' }
    }
    if (node.kind !== 'element') return null
    const lowerTag = String(node.tag || '').toLowerCase()
    if (!lowerTag || DENIED_TEMPLATE_TAGS.has(lowerTag)) return null

    const rawAttrs = node.attrs && typeof node.attrs === 'object' ? node.attrs : {}
    if ('hidden' in rawAttrs || 'data-xhs-decor' in rawAttrs || isHiddenInlineStyle(rawAttrs.style)) {
      return null
    }
    if (/\bxhs-ambient-decor\b/.test(String(rawAttrs.class || ''))) {
      return null
    }

    if (lowerTag === 'img') {
      const slotAttrs = { class: 'cd-slot', 'data-xhs-slot': 'image' }
      if (rawAttrs['data-xhs-optional'] === 'true') slotAttrs['data-xhs-optional'] = 'true'
      return { kind: 'element', tag: 'div', attrs: slotAttrs, children: [] }
    }

    const nextInSvg = inSvg || lowerTag === 'svg'
    if (nextInSvg ? !ALLOWED_TEMPLATE_SVG_TAGS.has(lowerTag) : !ALLOWED_TEMPLATE_HTML_TAGS.has(lowerTag)) {
      return null
    }

    let activeDefsMap = defsMap
    if (lowerTag === 'svg') {
      if (!isDecorativeSvgSafe(node)) return null
      activeDefsMap = collectDefsMap(node)
    }

    const cleanAttrs = {}
    if (!nextInSvg) {
      if (typeof rawAttrs.class === 'string' && rawAttrs.class.trim()) {
        const mapped = rawAttrs.class
          .trim()
          .split(/\s+/)
          .map(tok => activeRenumberer.mapToken(tok))
          .filter(Boolean)
        if (mapped.length) cleanAttrs.class = [...new Set(mapped)].join(' ')
      }
      if (rawAttrs['data-xhs-slot'] === 'image' || rawAttrs['data-xhs-slot'] === 'art') {
        cleanAttrs['data-xhs-slot'] = rawAttrs['data-xhs-slot']
      }
      if (rawAttrs['data-xhs-optional'] === 'true') {
        cleanAttrs['data-xhs-optional'] = 'true'
      }
      for (const spanAttr of ['colspan', 'rowspan']) {
        if (rawAttrs[spanAttr] != null && /^\d{1,2}$/.test(String(rawAttrs[spanAttr]).trim())) {
          cleanAttrs[spanAttr] = String(rawAttrs[spanAttr]).trim()
        }
      }
      if (typeof rawAttrs.style === 'string' && rawAttrs.style.trim()) {
        const safeStyle = sanitizeTemplateInlineStyle(rawAttrs.style, { defsIdMap: activeDefsMap })
        if (safeStyle) cleanAttrs.style = safeStyle
      }
    } else {
      if (lowerTag === 'svg') {
        cleanAttrs['aria-hidden'] = 'true'
      }
      if (SVG_DEFS_ENTRY_TAGS.has(lowerTag) && typeof rawAttrs.id === 'string') {
        const mappedId = activeDefsMap?.get(rawAttrs.id.trim())
        if (!mappedId) return null
        cleanAttrs.id = mappedId
      }
      for (const [k, rawV] of Object.entries(rawAttrs)) {
        const lk = k.toLowerCase()
        if (lk === 'id' || lk === 'aria-hidden' || lk.startsWith('on')) continue
        if (lk === 'style') {
          const safeStyle = sanitizeTemplateInlineStyle(String(rawV ?? ''), { defsIdMap: activeDefsMap })
          if (safeStyle) cleanAttrs.style = safeStyle
          continue
        }
        const safeSvgVal = sanitizeSvgAttribute(lk, rawV, activeDefsMap)
        if (safeSvgVal === null) {
          if (lk === 'd') return null
          continue
        }
        const canonicalKey = SVG_ATTR_CANONICAL[lk] || lk
        cleanAttrs[canonicalKey] = safeSvgVal
      }
    }

    const cleanChildren = VOID_TAGS.has(lowerTag)
      ? []
      : (node.children ?? [])
        .map(child => cleanNode(child, nextInSvg, activeDefsMap, depth + 1))
        .filter(Boolean)

    if (lowerTag === 'defs' && !cleanChildren.length) return null
    if (lowerTag === 'svg') {
      const sanitizedSvg = { kind: 'element', tag: 'svg', attrs: cleanAttrs, children: cleanChildren }
      if (!isDecorativeSvgSafe(sanitizedSvg)) return null
      return sanitizedSvg
    }
    return { kind: 'element', tag: lowerTag, attrs: cleanAttrs, children: cleanChildren }
  }

  const children = rawRoot.children.map(child => cleanNode(child, false, null, 0)).filter(Boolean)
  if (!children.some(c => c.kind === 'element')) return null
  return { kind: 'root', tag: 'root', children }
}

export function parseHtmlToSafeNodeTable(rawHtml, { renumberer = null } = {}) {
  if (typeof rawHtml !== 'string') return null
  const withoutNull = rawHtml
    .replace(/\u0000/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|xhs[-_]page[-_]style|xhs[-_]style)\b[\s\S]*?(?:<\/\1>|$)/gi, '')
    .trim()
  if (!withoutNull || !withoutNull.includes('<')) return null
  if (/<<|<>|<(?![a-zA-Z/!])/.test(withoutNull)) return null

  const root = { kind: 'root', tag: 'root', children: [] }
  const stack = [{ node: root, tag: 'root', rawClass: '', deniedDepth: 0 }]
  const siblingSlotCounts = { headerText: 0 }

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*?)?(\/?)>|([^<]+)/g
  let match
  while ((match = tokenRe.exec(withoutNull)) !== null) {
    const textChunk = match[5]
    if (textChunk !== undefined) {
      const top = stack[stack.length - 1]
      if (top.deniedDepth > 0) continue
      const trimmed = textChunk.replace(/&nbsp;|&#160;/gi, ' ').trim()
      if (!trimmed) continue
      if (stack.some(entry => entry.tag === 'svg')) continue
      const slot = inferTextSlot(stack.slice(1), trimmed, siblingSlotCounts)
      if (stack.some(entry => entry.tag === 'header' || /\bcd-header\b/i.test(entry.rawClass))) {
        siblingSlotCounts.headerText += 1
      }
      const prev = top.node.children[top.node.children.length - 1]
      if (!prev || prev.kind !== 'slot') {
        top.node.children.push({ kind: 'slot', slot })
      }
      continue
    }

    const isClose = Boolean(match[1])
    const lowerTag = match[2].toLowerCase()
    const rawAttrs = match[3] || ''
    const isSelfClose = Boolean(match[4]) || VOID_TAGS.has(lowerTag)
    const top = stack[stack.length - 1]

    if (isClose) {
      for (let idx = stack.length - 1; idx >= 1; idx--) {
        if (stack[idx].tag === lowerTag) {
          stack.length = idx
          break
        }
      }
      continue
    }

    if (stack.length > 20) return null

    if (top.deniedDepth > 0 || DENIED_TEMPLATE_TAGS.has(lowerTag)) {
      if (!isSelfClose) {
        stack.push({ node: top.node, tag: lowerTag, rawClass: '', deniedDepth: top.deniedDepth + 1 })
      }
      continue
    }

    const attrs = parseRawAttrs(rawAttrs)
    if ('hidden' in attrs || isHiddenInlineStyle(attrs.style) || 'data-xhs-decor' in attrs) {
      if (!isSelfClose) {
        stack.push({ node: top.node, tag: lowerTag, rawClass: '', deniedDepth: 1 })
      }
      continue
    }
    const rawClass = String(attrs.class || '')
    if (/\bxhs-ambient-decor\b/.test(rawClass)) {
      if (!isSelfClose) {
        stack.push({ node: top.node, tag: lowerTag, rawClass: '', deniedDepth: 1 })
      }
      continue
    }

    if (lowerTag === 'img') {
      const slotAttrs = { class: 'cd-slot', 'data-xhs-slot': 'image' }
      if (attrs['data-xhs-optional'] === 'true') slotAttrs['data-xhs-optional'] = 'true'
      top.node.children.push({ kind: 'element', tag: 'div', attrs: slotAttrs, children: [] })
      continue
    }

    const inSvg = lowerTag === 'svg' || stack.some(entry => entry.tag === 'svg')
    const allowed = inSvg ? ALLOWED_TEMPLATE_SVG_TAGS.has(lowerTag) : ALLOWED_TEMPLATE_HTML_TAGS.has(lowerTag)
    if (!allowed) {
      if (!isSelfClose) {
        stack.push({ node: top.node, tag: lowerTag, rawClass: '', deniedDepth: 1 })
      }
      continue
    }

    const elemNode = { kind: 'element', tag: lowerTag, attrs, children: [] }
    top.node.children.push(elemNode)
    if (!isSelfClose) {
      stack.push({ node: elemNode, tag: lowerTag, rawClass, deniedDepth: 0 })
    }
  }

  return sanitizeNodeTableTree(root, { renumberer })
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function serializeCleanNodeTable(cleanRoot) {
  if (!cleanRoot || !Array.isArray(cleanRoot.children)) return null

  function emit(node) {
    if (!node) return ''
    if (node.kind === 'slot') return placeholder(node.slot)
    if (node.kind !== 'element') return ''
    const lowerTag = node.tag.toLowerCase()
    const emitTag = SVG_CANONICAL_TAGS[lowerTag] || lowerTag
    const attrEntries = Object.entries(node.attrs || {})
    const attrStr = attrEntries.length
      ? ' ' + attrEntries.map(([k, v]) => `${k}="${escapeAttr(v)}"`).join(' ')
      : ''
    if (VOID_TAGS.has(lowerTag)) {
      return `<${emitTag}${attrStr} />`
    }
    const inner = (node.children ?? []).map(emit).filter(Boolean).join('')
    return `<${emitTag}${attrStr}>${inner}</${emitTag}>`
  }

  const html = cleanRoot.children.map(emit).filter(Boolean).join('').trim()
  return html || null
}

export function buildRegionWireframeHtml(regions = [], role = 'interior') {
  const list = Array.isArray(regions) ? regions : []
  if (!list.length) {
    return role === 'quote'
      ? '<main class="cd-main"><blockquote>{{item}}</blockquote></main>'
      : '<main class="cd-main"><h1>{{heading}}</h1><p>{{item}}</p></main>'
  }
  const parts = []
  for (const reg of list) {
    const slot = reg?.slot
    if (slot === 'title') parts.push('<h1>{{heading}}</h1>')
    else if (slot === 'image') {
      const opt = reg?.optional ? ' data-xhs-optional="true"' : ''
      parts.push(`<div class="cd-slot" data-xhs-slot="image"${opt}></div>`)
    } else if (slot === 'art') parts.push('<div data-xhs-slot="art"></div>')
    else if (slot === 'action') parts.push('<div class="cd-callout">{{action}}</div>')
    else if (slot === 'badge') parts.push('<span>{{badge}}</span>')
    else if (slot === 'body') parts.push('<p>{{item}}</p>')
  }
  return `<main class="cd-main">${parts.length ? parts.join('') : '<h1>{{heading}}</h1><p>{{item}}</p>'}</main>`
}

export function rebuildSafeExemplar({
  nodeTable = null,
  rawHtml = '',
  pageCss = '',
  role = 'interior',
  kind = '',
  pattern = '',
  topology = '',
  requiresImage,
  capacity,
  regions = [],
  renumberer = null,
} = {}) {
  const activeRenumberer = renumberer || createClassRenumberer()
  const cleanTree = (nodeTable && typeof nodeTable === 'object' && nodeTable.kind === 'root' && Array.isArray(nodeTable.children))
    ? sanitizeNodeTableTree(nodeTable, { renumberer: activeRenumberer })
    : parseHtmlToSafeNodeTable(rawHtml, { renumberer: activeRenumberer })

  let skeletonHtml = cleanTree ? serializeCleanNodeTable(cleanTree) : null
  let usedWireframeFallback = false
  if (!skeletonHtml || charCount(skeletonHtml) > XHS_PERSONAL_TEMPLATE_LIMITS.maxSkeletonHtmlChars) {
    skeletonHtml = buildRegionWireframeHtml(regions, role)
    usedWireframeFallback = true
  }

  const cleanPageCss = usedWireframeFallback
    ? ''
    : sanitizeTemplateCss(pageCss, {
      renumberer: activeRenumberer,
      allowUnmappedClasses: false,
      maxChars: XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplarPageCssChars,
    })

  const out = { role }
  if (kind) out.kind = kind
  if (pattern) out.pattern = pattern
  if (topology) out.topology = topology
  if (typeof requiresImage === 'boolean') out.requiresImage = requiresImage
  if (Number.isInteger(capacity) && capacity >= 0) out.capacity = capacity
  if (cleanPageCss) out.pageCss = cleanPageCss
  out.skeletonHtml = skeletonHtml
  return out
}

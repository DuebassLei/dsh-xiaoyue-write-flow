import {
  analyzeSvgPath,
  parseHtmlToSafeNodeTable,
} from './xhs-template-safe.js'
import {
  bytes,
  validBox,
} from './xhs-template-shared.js'

export const PREVIEW_ROLES = Object.freeze(['cover', 'interior', 'end'])
export const PREVIEW_WIDTH = 1080
export const PREVIEW_HEIGHT = 1440
export const MAX_PREVIEW_SVG_BYTES = 65536
export const PREVIEW_SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'"

const PRESET_THEMES = Object.freeze({
  claude: {
    accent: '#6D3BF2',
    accentSoft: '#F2EEFF',
    accentLine: '#C9B8FC',
    bg: '#F7F7FA',
    cardBg: '#FFFFFF',
    mutedBg: '#F1F1F6',
    darkBg: '#160B38',
    ink: '#0A0A0A',
    ink2: '#525263',
    ink3: '#8A8A9E',
    line: '#E4E4EE',
  },
  editorial: {
    accent: '#C85A32',
    accentSoft: '#F9EFEA',
    accentLine: '#E6B8A6',
    bg: '#FAF7F2',
    cardBg: '#FFFFFF',
    mutedBg: '#F2EDE6',
    darkBg: '#22140E',
    ink: '#141210',
    ink2: '#57504A',
    ink3: '#8C827A',
    line: '#D8CFC3',
  },
  tech: {
    accent: '#2563EB',
    accentSoft: '#EDF3FF',
    accentLine: '#B6CEFA',
    bg: '#F6F8FC',
    cardBg: '#FFFFFF',
    mutedBg: '#EEF2F8',
    darkBg: '#0E1B38',
    ink: '#0B1220',
    ink2: '#4B5565',
    ink3: '#8490A3',
    line: '#E1E7F0',
  },
  emerald: {
    accent: '#059669',
    accentSoft: '#E8F8F2',
    accentLine: '#A7E3CB',
    bg: '#F6FAF8',
    cardBg: '#FFFFFF',
    mutedBg: '#ECF3F0',
    darkBg: '#09241C',
    ink: '#0A1814',
    ink2: '#485E56',
    ink3: '#7E968E',
    line: '#DCE8E3',
  },
  bold: {
    accent: '#E11D48',
    accentSoft: '#FFE4E8',
    accentLine: '#FDA4AF',
    bg: '#F8F7F9',
    cardBg: '#FFFFFF',
    mutedBg: '#F1EFF4',
    darkBg: '#141118',
    ink: '#0A0A0C',
    ink2: '#52505B',
    ink3: '#8B8896',
    line: '#E5E3EC',
  },
  ink: {
    accent: '#111111',
    accentSoft: '#EFEFEC',
    accentLine: '#CFCFCA',
    bg: '#F7F7F5',
    cardBg: '#FFFFFF',
    mutedBg: '#EFEFEC',
    darkBg: '#111111',
    ink: '#0A0A0A',
    ink2: '#53534D',
    ink3: '#8C8C86',
    line: '#E3E3DE',
  },
  cream: {
    accent: '#96590A',
    accentSoft: '#FEF6DC',
    accentLine: '#F3D58A',
    bg: '#FBF8EF',
    cardBg: '#FFFDF7',
    mutedBg: '#F5EFDF',
    darkBg: '#2A2112',
    ink: '#1A160D',
    ink2: '#5B5240',
    ink3: '#918670',
    line: '#E9E0CB',
  },
  rose: {
    accent: '#A3465D',
    accentSoft: '#F8ECEF',
    accentLine: '#E6BFC9',
    bg: '#FAF6F6',
    cardBg: '#FFFFFF',
    mutedBg: '#F3EAEC',
    darkBg: '#2B171D',
    ink: '#1C1214',
    ink2: '#5E4D52',
    ink3: '#96858A',
    line: '#EADDE0',
  },
  matcha: {
    accent: '#4F6E25',
    accentSoft: '#EEF3E4',
    accentLine: '#C5D6A6',
    bg: '#F7F8F2',
    cardBg: '#FFFFFF',
    mutedBg: '#EEF1E6',
    darkBg: '#1B2412',
    ink: '#12160C',
    ink2: '#4F5745',
    ink3: '#868E7B',
    line: '#DFE4D3',
  },
  theme: {
    accent: '#6D3BF2',
    accentSoft: '#F2EEFF',
    accentLine: '#C9B8FC',
    bg: '#F7F7FA',
    cardBg: '#FFFFFF',
    mutedBg: '#F1F1F6',
    darkBg: '#161822',
    ink: '#0A0A0A',
    ink2: '#525263',
    ink3: '#8A8A9E',
    line: '#E4E4EE',
  },
})

const LEGACY_PRESET_MAP = Object.freeze({
  manual: 'editorial',
  notebook: 'editorial',
  chalkboard: 'emerald',
})

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const CONCRETE_PAINT_RE = /^(?:none|transparent|#[0-9a-fA-F]{3,8}|rgba?\(\s*\d+(?:\.\d+)?%?(?:\s*,\s*\d+(?:\.\d+)?%?){2}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i

const ALLOWED_PREVIEW_TAGS = new Set([
  'svg', 'defs', 'lineargradient', 'radialgradient', 'pattern', 'clippath', 'mask', 'stop',
  'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
])

const CANONICAL_SVG_TAGS = Object.freeze({
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
})

const DEFS_CONTAINER_TAGS = new Set(['lineargradient', 'radialgradient', 'pattern', 'clippath', 'mask'])
const PREVIEW_VOID_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'stop'])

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

const NON_NEG_LEN_ATTRS = new Set(['width', 'height', 'r', 'rx', 'ry', 'fr', 'stroke-width'])
const SIGNED_LEN_ATTRS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'fx', 'fy', 'stroke-dashoffset'])
const RATIO_ATTRS = new Set(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'offset', 'stroke-miterlimit'])
const UNITS_ATTRS = new Set(['patternunits', 'patterncontentunits', 'gradientunits', 'clippathunits', 'maskunits'])
const TRANSFORM_ATTRS = new Set(['transform', 'gradienttransform', 'patterntransform'])
const ENUM_ATTRS = Object.freeze({
  'stroke-linecap': new Set(['butt', 'round', 'square']),
  'stroke-linejoin': new Set(['miter', 'round', 'bevel', 'miter-clip', 'arcs']),
  'fill-rule': new Set(['nonzero', 'evenodd']),
  'clip-rule': new Set(['nonzero', 'evenodd']),
  spreadmethod: new Set(['pad', 'reflect', 'repeat']),
})

const SAFE_ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/
const NON_NEG_LEN_RE = /^(?:\d+\.?\d*|\.\d+)(?:px|%)?$/
const SIGNED_LEN_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|%)?$/
const RATIO_RE = /^(?:\d+\.?\d*|\.\d+)%?$/
const DASHARRAY_RE = /^(?:none|(?:\d+\.?\d*|\.\d+)(?:px|%)?(?:[\s,]+(?:\d+\.?\d*|\.\d+)(?:px|%)?)*)$/
const TRANSFORM_RE = /^\s*(?:(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){0,5}\s*\)\s*){1,8}$/
const PRESERVE_ASPECT_RE = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/

function cleanHex(value, fallback) {
  if (typeof value === 'string' && HEX_COLOR_RE.test(value.trim())) return value.trim()
  return fallback
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n))
}

function fmt(n) {
  const rounded = Math.round(n * 100) / 100
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function resolvePreviewTheme(spec = {}, { darkVariant = false } = {}) {
  const tweaks = spec?.tweaks && typeof spec.tweaks === 'object' ? spec.tweaks : {}
  const palette = spec?.palette && typeof spec.palette === 'object' ? spec.palette : {}
  const deckStyle = spec?.deckStyle || 'tech'

  let presetId = tweaks.preset
  if (presetId && LEGACY_PRESET_MAP[presetId]) presetId = LEGACY_PRESET_MAP[presetId]
  if (!presetId || !PRESET_THEMES[presetId]) {
    presetId = deckStyle === 'editorial' ? 'editorial' : deckStyle === 'bold' ? 'bold' : 'claude'
  }
  const base = PRESET_THEMES[presetId] || PRESET_THEMES.claude

  const paper = cleanHex(tweaks.surface || palette.paper, base.bg)
  const card = cleanHex(tweaks.cardBg || palette.card, base.cardBg)
  const ink = cleanHex(tweaks.ink || palette.ink, base.ink)
  const accent = cleanHex(tweaks.accent || palette.primary, base.accent)
  const accent2 = cleanHex(tweaks.accent2 || palette.accent, accent)
  const mutedBg = cleanHex(palette.muted, base.mutedBg)
  const radius = Number.isFinite(tweaks.radius) ? clamp(Math.round(tweaks.radius), 0, 32) : 12

  const surfaceBg = darkVariant ? base.darkBg : paper
  const surfaceCard = darkVariant ? '#232530' : card
  const surfaceInk = darkVariant ? '#F5F6FA' : ink
  const surfaceInk2 = darkVariant ? '#C7CBD6' : base.ink2
  const surfaceInk3 = darkVariant ? '#949AAB' : base.ink3
  const surfaceLine = darkVariant ? '#383C4D' : base.line
  const surfaceMuted = darkVariant ? '#2D3040' : mutedBg

  const vars = {
    '--xhs-bg': surfaceBg,
    '--xhs-card': surfaceCard,
    '--xhs-muted-bg': surfaceMuted,
    '--xhs-dark': base.darkBg,
    '--xhs-ink': surfaceInk,
    '--xhs-ink2': surfaceInk2,
    '--xhs-ink3': surfaceInk3,
    '--xhs-line': surfaceLine,
    '--xhs-accent': accent,
    '--xhs-accent-2': accent2,
    '--xhs-tint': base.accentSoft,
    '--xhs-accent-line': base.accentLine,
  }

  return {
    paper: surfaceBg,
    card: surfaceCard,
    mutedBg: surfaceMuted,
    dark: base.darkBg,
    ink: surfaceInk,
    ink2: surfaceInk2,
    ink3: surfaceInk3,
    line: surfaceLine,
    accent,
    accent2,
    tint: base.accentSoft,
    accentLine: base.accentLine,
    radius,
    vars,
  }
}

function resolveConcretePaint(rawVal, theme, idPrefix = '') {
  const val = String(rawVal ?? '').trim()
  if (!val) return null
  if (/^url\s*\(/i.test(val)) {
    const m = /^url\(\s*#([a-zA-Z][a-zA-Z0-9_-]{0,40})\s*\)$/i.exec(val)
    if (!m) return null
    return `url(#${idPrefix}${m[1]})`
  }
  if (/^var\s*\(/i.test(val)) {
    const m = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*(#[0-9a-fA-F]{3,8})\s*)?\)$/i.exec(val)
    if (!m) return null
    const resolved = theme.vars[m[1].toLowerCase()] || m[2]
    return resolved && CONCRETE_PAINT_RE.test(resolved) ? resolved : null
  }
  if (val.toLowerCase() === 'currentcolor') return theme.ink
  return CONCRETE_PAINT_RE.test(val) ? val : null
}

function findMatchingExemplar(layout, spec) {
  const exemplars = Array.isArray(spec?.exemplars) ? spec.exemplars : []
  if (!exemplars.length || !layout?.role) return null
  const sameRole = exemplars.filter(e => e && e.role === layout.role)
  if (!sameRole.length) return null
  if (layout.pattern) {
    const exact = sameRole.find(e => e.pattern && e.pattern === layout.pattern)
    if (exact) return exact
  }
  if (layout.topology) {
    const topo = sameRole.find(e => e.topology && e.topology === layout.topology)
    if (topo) return topo
  }
  return sameRole[0]
}

function extractFirstDecorativeSvg(exemplar) {
  if (!exemplar?.skeletonHtml || typeof exemplar.skeletonHtml !== 'string') return null
  const tree = parseHtmlToSafeNodeTable(exemplar.skeletonHtml)
  if (!tree) return null
  let found = null
  function walk(node) {
    if (!node || found) return
    if (node.kind === 'element' && node.tag === 'svg') {
      found = node
      return
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return found
}

function parseNodeViewBox(svgNode) {
  const vb = String(svgNode?.attrs?.viewBox ?? svgNode?.attrs?.viewbox ?? '').trim()
  if (vb) {
    const nums = vb.split(/[\s,]+/).map(Number)
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] }
    }
  }
  const w = parseFloat(svgNode?.attrs?.width)
  const h = parseFloat(svgNode?.attrs?.height)
  return {
    x: 0,
    y: 0,
    w: Number.isFinite(w) && w > 0 ? w : 944,
    h: Number.isFinite(h) && h > 0 ? h : 280,
  }
}

function serializeEmbeddedDecorativeSvg(svgNode, boxPx, theme, clipId, idPrefix) {
  const vb = parseNodeViewBox(svgNode)
  const scale = Math.min(boxPx.w / vb.w, boxPx.h / vb.h)
  const drawW = vb.w * scale
  const drawH = vb.h * scale
  const offsetX = boxPx.x + (boxPx.w - drawW) / 2 - vb.x * scale
  const offsetY = boxPx.y + (boxPx.h - drawH) / 2 - vb.y * scale

  const defsChunks = []
  const bodyChunks = []
  const definedIds = new Set()
  const SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'polyline', 'polygon'])

  function collectDefsIds(node) {
    if (!node || node.kind !== 'element') return
    const lt = String(node.tag || '').toLowerCase()
    if (DEFS_CONTAINER_TAGS.has(lt)) {
      const rawId = String(node.attrs?.id || '').trim()
      if (SAFE_ID_RE.test(rawId)) definedIds.add(`${idPrefix}${rawId}`)
    }
    for (const ch of node.children ?? []) collectDefsIds(ch)
  }
  collectDefsIds(svgNode)

  function resolveReferencedPaint(rawVal) {
    const concrete = resolveConcretePaint(rawVal, theme, idPrefix)
    if (!concrete) return ''
    const urlMatch = /^url\(#([a-zA-Z][a-zA-Z0-9_-]{0,60})\)$/.exec(concrete)
    if (urlMatch && !definedIds.has(urlMatch[1])) return ''
    return concrete
  }

  function emitNode(node, insideDefs) {
    if (!node || node.kind !== 'element') return ''
    const lowerTag = String(node.tag || '').toLowerCase()
    if (!ALLOWED_PREVIEW_TAGS.has(lowerTag) || lowerTag === 'svg') return ''
    const emitTag = CANONICAL_SVG_TAGS[lowerTag] || lowerTag

    const cleanAttrs = {}
    let hadFillAttr = false
    for (const [rawKey, rawVal] of Object.entries(node.attrs || {})) {
      const lk = rawKey.toLowerCase()
      if (lk === 'aria-hidden' || lk === 'style' || lk.startsWith('on')) continue
      if (lk === 'id') {
        if (DEFS_CONTAINER_TAGS.has(lowerTag) && SAFE_ID_RE.test(String(rawVal || '').trim())) {
          cleanAttrs.id = `${idPrefix}${String(rawVal).trim()}`
        }
        continue
      }
      if (lk === 'fill' || lk === 'stroke' || lk === 'stop-color') {
        if (lk === 'fill') hadFillAttr = true
        const concrete = resolveReferencedPaint(rawVal)
        if (concrete) cleanAttrs[lk] = concrete
        continue
      }
      if (lk === 'clip-path' || lk === 'mask') {
        const concrete = resolveReferencedPaint(rawVal)
        if (concrete && concrete.startsWith('url(#')) cleanAttrs[lk] = concrete
        continue
      }
      const canonical = SVG_ATTR_CANONICAL[lk] || lk
      cleanAttrs[canonical] = String(rawVal)
    }

    // 防止剥离 style/失效 url(#...) 后图形退化为 SVG 默认纯黑实心填充
    if (!insideDefs && SHAPE_TAGS.has(lowerTag) && !cleanAttrs.fill) {
      if (cleanAttrs.stroke) {
        cleanAttrs.fill = 'none'
      } else if (hadFillAttr || !cleanAttrs.stroke) {
        cleanAttrs.fill = theme.accent
        if (!cleanAttrs['fill-opacity'] && !cleanAttrs.opacity) {
          cleanAttrs['fill-opacity'] = '0.22'
        }
      }
    }

    const attrStr = Object.entries(cleanAttrs)
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('')

    if (PREVIEW_VOID_TAGS.has(lowerTag)) {
      return `<${emitTag}${attrStr} />`
    }
    const inner = (node.children ?? [])
      .map(ch => emitNode(ch, insideDefs || lowerTag === 'defs'))
      .filter(Boolean)
      .join('')
    if (lowerTag === 'defs') {
      if (inner) defsChunks.push(inner)
      return ''
    }
    return `<${emitTag}${attrStr}>${inner}</${emitTag}>`
  }

  for (const child of svgNode.children ?? []) {
    const out = emitNode(child, false)
    if (out) bodyChunks.push(out)
  }

  if (!bodyChunks.length) return null
  defsChunks.push(
    `<clipPath id="${clipId}"><rect x="${fmt(boxPx.x)}" y="${fmt(boxPx.y)}" width="${fmt(boxPx.w)}" height="${fmt(boxPx.h)}" rx="${fmt(Math.min(theme.radius, 16))}" /></clipPath>`,
  )
  return {
    defs: defsChunks.join(''),
    markup: `<g clip-path="url(#${clipId})"><g transform="translate(${fmt(offsetX)} ${fmt(offsetY)}) scale(${fmt(scale)})">${bodyChunks.join('')}</g></g>`,
  }
}

function renderFallbackArtMotif(boxPx, theme, clipId) {
  const { x, y, w, h } = boxPx
  const r = Math.min(theme.radius, 18)
  const y1 = y + h * 0.68
  const y2 = y + h * 0.8
  const sunR = clamp(Math.min(w, h) * 0.085, 14, 34)
  const sunCx = x + w * 0.82
  const sunCy = y + h * 0.28
  const defs = `<clipPath id="${clipId}"><rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" /></clipPath>`
  const markup = [
    `<g clip-path="url(#${clipId})">`,
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" fill="${theme.tint}" fill-opacity="0.55" />`,
    `<path d="M${fmt(x)} ${fmt(y1)} Q${fmt(x + w * 0.28)} ${fmt(y + h * 0.34)} ${fmt(x + w * 0.56)} ${fmt(y + h * 0.58)} T${fmt(x + w)} ${fmt(y + h * 0.48)} L${fmt(x + w)} ${fmt(y + h)} L${fmt(x)} ${fmt(y + h)} Z" fill="${theme.accent}" fill-opacity="0.22" />`,
    `<path d="M${fmt(x)} ${fmt(y2)} Q${fmt(x + w * 0.36)} ${fmt(y + h * 0.56)} ${fmt(x + w * 0.72)} ${fmt(y + h * 0.74)} T${fmt(x + w)} ${fmt(y + h * 0.66)} L${fmt(x + w)} ${fmt(y + h)} L${fmt(x)} ${fmt(y + h)} Z" fill="${theme.accent}" fill-opacity="0.38" />`,
    `<circle cx="${fmt(sunCx)}" cy="${fmt(sunCy)}" r="${fmt(sunR)}" fill="${theme.accent2}" fill-opacity="0.88" />`,
    `</g>`,
  ].join('')
  return { defs, markup }
}

function renderTitleRegion(boxPx, theme, spec, role) {
  const titleSize = Number.isFinite(spec?.type?.title?.size) ? spec.type.title.size : (role === 'cover' ? 72 : 56)
  const barH = clamp(Math.round(titleSize * 0.52), 20, 44)
  const gap = Math.round(barH * 0.58)
  const rx = Math.min(theme.radius, Math.round(barH * 0.25))
  const lines = []
  if (role === 'cover') {
    const accentW = clamp(Math.round(boxPx.w * 0.14), 56, 140)
    lines.push(`<rect x="${fmt(boxPx.x)}" y="${fmt(boxPx.y)}" width="${fmt(accentW)}" height="10" rx="5" fill="${theme.accent}" />`)
  }
  const startY = boxPx.y + (role === 'cover' ? 28 : 4)
  const maxLines = boxPx.h > barH * 2.8 ? 2 : 1
  const widths = [0.92, 0.66]
  for (let i = 0; i < maxLines; i++) {
    const ly = startY + i * (barH + gap)
    if (ly + barH > boxPx.y + boxPx.h + 4) break
    lines.push(
      `<rect x="${fmt(boxPx.x)}" y="${fmt(ly)}" width="${fmt(boxPx.w * widths[i])}" height="${fmt(barH)}" rx="${fmt(rx)}" fill="${theme.ink}" fill-opacity="${i === 0 ? '0.92' : '0.84'}" />`,
    )
  }
  return lines.join('')
}

function renderBodyRegion(boxPx, theme, spec) {
  const bodySize = Number.isFinite(spec?.type?.body?.size) ? spec.type.body.size : 28
  const barH = clamp(Math.round(bodySize * 0.48), 11, 20)
  const gap = Math.round(barH * 1.15)
  const rx = Math.min(theme.radius, Math.round(barH * 0.35))
  const chunks = []
  const padX = boxPx.w > 260 ? 22 : 12
  const padY = boxPx.h > 120 ? 20 : 10
  if (theme.card.toLowerCase() !== theme.paper.toLowerCase()) {
    chunks.push(
      `<rect x="${fmt(boxPx.x)}" y="${fmt(boxPx.y)}" width="${fmt(boxPx.w)}" height="${fmt(boxPx.h)}" rx="${fmt(Math.min(theme.radius, 18))}" fill="${theme.card}" stroke="${theme.line}" stroke-width="2" />`,
    )
  }
  const innerX = boxPx.x + padX
  const innerW = Math.max(40, boxPx.w - padX * 2)
  const ratios = [0.94, 0.88, 0.92, 0.72, 0.84, 0.64]
  let curY = boxPx.y + padY
  for (let i = 0; i < ratios.length; i++) {
    if (curY + barH > boxPx.y + boxPx.h - padY * 0.5) break
    chunks.push(
      `<rect x="${fmt(innerX)}" y="${fmt(curY)}" width="${fmt(innerW * ratios[i])}" height="${fmt(barH)}" rx="${fmt(rx)}" fill="${theme.ink2}" fill-opacity="${i % 3 === 0 ? '0.52' : '0.36'}" />`,
    )
    curY += barH + gap
  }
  return chunks.join('')
}

function renderImageSlotRegion(boxPx, theme) {
  const { x, y, w, h } = boxPx
  const r = Math.min(theme.radius, 16)
  const cx = x + w * 0.36
  const cy = y + h * 0.36
  const sunR = clamp(Math.min(w, h) * 0.08, 10, 26)
  return [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" fill="${theme.mutedBg}" stroke="${theme.line}" stroke-width="2" />`,
    `<path d="M${fmt(x + w * 0.16)} ${fmt(y + h * 0.78)} L${fmt(x + w * 0.42)} ${fmt(y + h * 0.46)} L${fmt(x + w * 0.62)} ${fmt(y + h * 0.66)} L${fmt(x + w * 0.76)} ${fmt(y + h * 0.52)} L${fmt(x + w * 0.86)} ${fmt(y + h * 0.78)} Z" fill="${theme.ink3}" fill-opacity="0.28" />`,
    `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(sunR)}" fill="${theme.ink3}" fill-opacity="0.32" />`,
  ].join('')
}

function renderActionRegion(boxPx, theme) {
  const { x, y, w, h } = boxPx
  const r = Math.min(theme.radius, 14)
  const barH = clamp(Math.round(h * 0.2), 12, 20)
  return [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" fill="${theme.tint}" stroke="${theme.accentLine}" stroke-width="2" />`,
    `<rect x="${fmt(x)}" y="${fmt(y + 10)}" width="8" height="${fmt(Math.max(16, h - 20))}" rx="4" fill="${theme.accent}" />`,
    `<rect x="${fmt(x + 28)}" y="${fmt(y + (h - barH) / 2)}" width="${fmt(Math.max(40, w * 0.56))}" height="${fmt(barH)}" rx="${fmt(Math.round(barH * 0.3))}" fill="${theme.ink}" fill-opacity="0.72" />`,
  ].join('')
}

function renderHeaderOrBadge(boxPx, theme, isHeader) {
  const pillH = clamp(Math.round(Math.min(boxPx.h * 0.55, 24)), 12, 24)
  const pillW = clamp(Math.round(boxPx.w * 0.24), 72, 220)
  const py = boxPx.y + (boxPx.h - pillH) / 2
  const chunks = [
    `<rect x="${fmt(boxPx.x)}" y="${fmt(py)}" width="${fmt(pillW)}" height="${fmt(pillH)}" rx="${fmt(Math.round(pillH / 2))}" fill="${theme.accent}" fill-opacity="0.24" />`,
  ]
  if (isHeader) {
    const folioW = clamp(Math.round(boxPx.w * 0.08), 44, 84)
    chunks.push(
      `<rect x="${fmt(boxPx.x + boxPx.w - folioW)}" y="${fmt(py + 3)}" width="${fmt(folioW)}" height="${fmt(Math.max(8, pillH - 6))}" rx="4" fill="${theme.ink3}" fill-opacity="0.45" />`,
      `<line x1="${fmt(boxPx.x)}" y1="${fmt(boxPx.y + boxPx.h)}" x2="${fmt(boxPx.x + boxPx.w)}" y2="${fmt(boxPx.y + boxPx.h)}" stroke="${theme.accentLine}" stroke-width="2" />`,
    )
  }
  return chunks.join('')
}

function renderFooterOrMeta(boxPx, theme) {
  const barH = 12
  const barY = boxPx.y + Math.max(8, (boxPx.h - barH) / 2)
  return [
    `<line x1="${fmt(boxPx.x)}" y1="${fmt(boxPx.y)}" x2="${fmt(boxPx.x + boxPx.w)}" y2="${fmt(boxPx.y)}" stroke="${theme.line}" stroke-width="2" />`,
    `<rect x="${fmt(boxPx.x)}" y="${fmt(barY)}" width="${fmt(clamp(boxPx.w * 0.22, 64, 180))}" height="${barH}" rx="6" fill="${theme.ink3}" fill-opacity="0.42" />`,
    `<rect x="${fmt(boxPx.x + boxPx.w - 64)}" y="${fmt(barY)}" width="64" height="${barH}" rx="6" fill="${theme.ink3}" fill-opacity="0.34" />`,
  ].join('')
}

export function renderPaletteFallbackSvg(spec = {}) {
  const theme = resolvePreviewTheme(spec)
  const r = Math.min(theme.radius, 20)
  const swatches = [theme.accent, theme.accent2, theme.ink, theme.card]
  const swW = 204
  const gap = 28
  const startX = 90
  const swY = 1040
  const swMarkup = swatches
    .map((color, idx) => (
      `<rect x="${fmt(startX + idx * (swW + gap))}" y="${swY}" width="${swW}" height="180" rx="${r}" fill="${color}" stroke="${theme.line}" stroke-width="2" />`
    ))
    .join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}">`,
    `<rect x="0" y="0" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${theme.paper}" />`,
    `<rect x="68" y="68" width="944" height="1304" rx="${r}" fill="none" stroke="${theme.line}" stroke-width="2" />`,
    `<rect x="116" y="136" width="168" height="22" rx="11" fill="${theme.accent}" fill-opacity="0.28" />`,
    `<rect x="116" y="212" width="680" height="44" rx="10" fill="${theme.ink}" fill-opacity="0.9" />`,
    `<rect x="116" y="280" width="460" height="44" rx="10" fill="${theme.ink}" fill-opacity="0.72" />`,
    `<path d="M116 860 Q360 660 580 780 T964 700 L964 940 L116 940 Z" fill="${theme.accent}" fill-opacity="0.24" />`,
    `<circle cx="840" cy="540" r="36" fill="${theme.accent2}" fill-opacity="0.88" />`,
    swMarkup,
    `</svg>`,
  ].join('')
}

export function renderSafeSvg(layout, spec = {}) {
  const regions = Array.isArray(layout?.regions)
    ? layout.regions.filter(r => r && validBox(r.box))
    : []
  if (!regions.length) {
    return renderPaletteFallbackSvg(spec)
  }

  const theme = resolvePreviewTheme(spec, { darkVariant: Boolean(layout?.darkVariant) })
  const exemplar = findMatchingExemplar(layout, spec)
  const decorativeSvg = extractFirstDecorativeSvg(exemplar)

  const defsParts = []
  const layerParts = [
    `<rect x="0" y="0" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${theme.paper}" />`,
  ]

  const hasHeaderRegion = regions.some(r => r.slot === 'header')
  const gridLeft = Number.isFinite(spec?.grid?.left) ? clamp(spec.grid.left, 40, 140) : 68
  const gridWidth = Number.isFinite(spec?.grid?.width) ? clamp(spec.grid.width, 640, PREVIEW_WIDTH - gridLeft * 2) : PREVIEW_WIDTH - gridLeft * 2

  if (!hasHeaderRegion && spec?.grid?.header) {
    layerParts.push(renderHeaderOrBadge({ x: gridLeft, y: 54, w: gridWidth, h: 48 }, theme, true))
  } else if (!hasHeaderRegion && spec?.grid?.folio && spec.grid.folio !== 'none') {
    const isBottom = spec.grid.folio.startsWith('bottom')
    const isLeft = spec.grid.folio.endsWith('left')
    const fx = isLeft ? gridLeft : gridLeft + gridWidth - 68
    const fy = isBottom ? PREVIEW_HEIGHT - 74 : 62
    layerParts.push(`<rect x="${fmt(fx)}" y="${fmt(fy)}" width="68" height="14" rx="7" fill="${theme.ink3}" fill-opacity="0.45" />`)
  }

  let embeddedArtCount = 0
  let artRegionRendered = false

  for (let i = 0; i < regions.length; i++) {
    const reg = regions[i]
    const boxPx = {
      x: reg.box[0] * PREVIEW_WIDTH,
      y: reg.box[1] * PREVIEW_HEIGHT,
      w: reg.box[2] * PREVIEW_WIDTH,
      h: reg.box[3] * PREVIEW_HEIGHT,
    }
    if (reg.slot === 'header' || reg.slot === 'badge') {
      layerParts.push(renderHeaderOrBadge(boxPx, theme, reg.slot === 'header'))
    } else if (reg.slot === 'title') {
      layerParts.push(renderTitleRegion(boxPx, theme, spec, layout.role))
    } else if (reg.slot === 'body') {
      layerParts.push(renderBodyRegion(boxPx, theme, spec))
    } else if (reg.slot === 'image') {
      layerParts.push(renderImageSlotRegion(boxPx, theme))
    } else if (reg.slot === 'art') {
      artRegionRendered = true
      embeddedArtCount += 1
      const clipId = `xt-clip-${embeddedArtCount}`
      const idPrefix = `xt-p${embeddedArtCount}-`
      const art = decorativeSvg
        ? serializeEmbeddedDecorativeSvg(decorativeSvg, boxPx, theme, clipId, idPrefix)
        : null
      const chosen = art || renderFallbackArtMotif(boxPx, theme, clipId)
      if (chosen.defs) defsParts.push(chosen.defs)
      layerParts.push(chosen.markup)
    } else if (reg.slot === 'action') {
      layerParts.push(renderActionRegion(boxPx, theme))
    } else if (reg.slot === 'footer' || reg.slot === 'meta') {
      layerParts.push(renderFooterOrMeta(boxPx, theme))
    }
  }

  // Exemplar has decorative SVG but layout omitted an explicit art region: show it cleanly in the bottom safe band
  if (!artRegionRendered && decorativeSvg) {
    embeddedArtCount += 1
    const clipId = `xt-clip-${embeddedArtCount}`
    const idPrefix = `xt-p${embeddedArtCount}-`
    const art = serializeEmbeddedDecorativeSvg(
      decorativeSvg,
      { x: gridLeft, y: 1080, w: gridWidth, h: 260 },
      theme,
      clipId,
      idPrefix,
    )
    if (art) {
      if (art.defs) defsParts.push(art.defs)
      layerParts.push(art.markup)
    }
  }

  const defsBlock = defsParts.length ? `<defs>${defsParts.join('')}</defs>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}">${defsBlock}${layerParts.join('')}</svg>`
}

export function renderTemplatePreviews(spec = {}) {
  const layouts = Array.isArray(spec?.layouts) ? spec.layouts : []
  return Object.fromEntries(PREVIEW_ROLES.flatMap(role => {
    const layout = layouts.find(x => x && x.role === role)
    return layout ? [[role, renderSafeSvg(layout, spec)]] : []
  }))
}

function parseRawPreviewAttrs(rawAttrStr) {
  const attrs = []
  let rest = String(rawAttrStr || '').trim()
  const attrRe = /^([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/
  while (rest.length > 0) {
    const m = attrRe.exec(rest)
    if (!m) return null
    attrs.push([m[1], m[2] ?? m[3] ?? ''])
    rest = rest.slice(m[0].length).trim()
  }
  return attrs
}

function validatePreviewAttr(lowerTag, rawKey, rawVal, definedIds, referencedIds) {
  const lk = rawKey.toLowerCase()
  const val = String(rawVal ?? '').trim()
  if (!val || /[\u0000-\u001f<>\\'"`]/.test(val)) return null
  if (lk.startsWith('on') || lk.startsWith('data-') || lk === 'href' || lk === 'xlink:href' || lk === 'style') return null
  if (lk === 'xmlns') {
    if (lowerTag !== 'svg' || val !== 'http://www.w3.org/2000/svg') return null
    return ['xmlns', val]
  }
  if (/javascript:|https?:|data:|var\s*\(/i.test(val)) return null
  if (lk === 'id') {
    if (!DEFS_CONTAINER_TAGS.has(lowerTag) || !SAFE_ID_RE.test(val)) return null
    definedIds.add(val)
    return ['id', val]
  }
  if (lk === 'viewbox') {
    if (lowerTag !== 'svg' || val !== `${0} ${0} ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`) return null
    return ['viewBox', val]
  }
  if (lk === 'preserveaspectratio') {
    return PRESERVE_ASPECT_RE.test(val) ? ['preserveAspectRatio', val] : null
  }
  if (lk === 'fill' || lk === 'stroke' || lk === 'stop-color') {
    if (/^url\s*\(/i.test(val)) {
      const m = /^url\(\s*#([a-zA-Z][a-zA-Z0-9_-]{0,40})\s*\)$/i.exec(val)
      if (!m) return null
      referencedIds.add(m[1])
      return [lk, `url(#${m[1]})`]
    }
    return CONCRETE_PAINT_RE.test(val) ? [lk, val] : null
  }
  if (lk === 'clip-path' || lk === 'mask') {
    const m = /^url\(\s*#([a-zA-Z][a-zA-Z0-9_-]{0,40})\s*\)$/i.exec(val)
    if (!m) return null
    referencedIds.add(m[1])
    return [lk, `url(#${m[1]})`]
  }
  if (NON_NEG_LEN_ATTRS.has(lk)) {
    return NON_NEG_LEN_RE.test(val) ? [lk, val] : null
  }
  if (SIGNED_LEN_ATTRS.has(lk)) {
    return SIGNED_LEN_RE.test(val) ? [lk, val] : null
  }
  if (RATIO_ATTRS.has(lk)) {
    return RATIO_RE.test(val) ? [lk, val] : null
  }
  if (lk === 'stroke-dasharray') {
    return DASHARRAY_RE.test(val) ? [lk, val] : null
  }
  if (UNITS_ATTRS.has(lk)) {
    return (val === 'userSpaceOnUse' || val === 'objectBoundingBox') ? [SVG_ATTR_CANONICAL[lk] || lk, val] : null
  }
  if (Object.hasOwn(ENUM_ATTRS, lk)) {
    return ENUM_ATTRS[lk].has(val) ? [SVG_ATTR_CANONICAL[lk] || lk, val] : null
  }
  if (TRANSFORM_ATTRS.has(lk)) {
    return TRANSFORM_RE.test(val) ? [SVG_ATTR_CANONICAL[lk] || lk, val.replace(/\s+/g, ' ').trim()] : null
  }
  if (lk === 'points') {
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)){3,31}$/.test(val)) return null
    const nums = val.split(/[\s,]+/).map(Number)
    if (nums.length < 4 || nums.length > 32 || nums.length % 2 !== 0 || !nums.every(Number.isFinite)) return null
    return ['points', val.replace(/\s+/g, ' ').trim()]
  }
  if (lk === 'd') {
    const stats = analyzeSvgPath(val)
    if (!stats.valid || stats.isSuspect) return null
    return ['d', val]
  }
  return null
}

export function validateSafePreviewSvg(rawSvg, { maxBytes = MAX_PREVIEW_SVG_BYTES } = {}) {
  if (typeof rawSvg !== 'string') return { ok: false, reason: 'not_string' }
  const trimmed = rawSvg.trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  if (bytes(trimmed) > maxBytes) return { ok: false, reason: 'too_large' }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)) return { ok: false, reason: 'control_chars' }
  if (/<!--|<\?|<!/i.test(trimmed)) return { ok: false, reason: 'disallowed_markup' }

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*?)?(\/?)>|([^<]+)/g
  const definedIds = new Set()
  const referencedIds = new Set()
  const stack = []
  let root = null
  let totalNodes = 0
  let smallSquareRects = 0
  let circleCenters = new Set()
  let transformedGroups = 0
  let lastIndex = 0
  let match

  while ((match = tokenRe.exec(trimmed)) !== null) {
    if (match.index !== lastIndex) return { ok: false, reason: 'malformed_markup' }
    lastIndex = tokenRe.lastIndex

    const textChunk = match[5]
    if (textChunk !== undefined) {
      if (textChunk.trim()) return { ok: false, reason: 'text_not_allowed' }
      continue
    }

    const isClose = Boolean(match[1])
    const lowerTag = match[2].toLowerCase()
    const rawAttrStr = match[3] || ''
    const isSelfClose = Boolean(match[4])

    if (!ALLOWED_PREVIEW_TAGS.has(lowerTag)) return { ok: false, reason: `disallowed_tag:${lowerTag}` }

    if (isClose) {
      if (rawAttrStr.trim() || isSelfClose) return { ok: false, reason: 'malformed_close_tag' }
      const top = stack.pop()
      if (!top || top.tag !== lowerTag) return { ok: false, reason: 'unbalanced_tags' }
      continue
    }

    totalNodes += 1
    if (totalNodes > 260 || stack.length > 16) return { ok: false, reason: 'complexity_limit' }

    if (!root) {
      if (lowerTag !== 'svg') return { ok: false, reason: 'root_not_svg' }
    } else if (stack.length === 0) {
      return { ok: false, reason: 'multiple_roots' }
    } else if (lowerTag === 'svg') {
      return { ok: false, reason: 'nested_svg_not_allowed' }
    }

    const parsedAttrs = parseRawPreviewAttrs(rawAttrStr)
    if (!parsedAttrs) return { ok: false, reason: 'malformed_attrs' }

    const cleanAttrs = {}
    for (const [k, v] of parsedAttrs) {
      const checked = validatePreviewAttr(lowerTag, k, v, definedIds, referencedIds)
      if (!checked) return { ok: false, reason: `disallowed_attr:${k}` }
      cleanAttrs[checked[0]] = checked[1]
    }

    if (lowerTag === 'svg') {
      if (cleanAttrs.viewBox !== `0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`) {
        return { ok: false, reason: 'invalid_viewbox' }
      }
      if (!cleanAttrs.xmlns) cleanAttrs.xmlns = 'http://www.w3.org/2000/svg'
    }

    // Guard against hidden QR matrices in preview SVGs while allowing legitimate wide text bars
    if (lowerTag === 'rect') {
      const rw = parseFloat(cleanAttrs.width)
      const rh = parseFloat(cleanAttrs.height)
      if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0 && rw <= 36 && rh <= 36) {
        const aspect = Math.max(rw, rh) / Math.min(rw, rh)
        if (aspect <= 1.8) {
          smallSquareRects += 1
          if (smallSquareRects >= 9) return { ok: false, reason: 'suspect_rect_matrix' }
        }
      }
    } else if (lowerTag === 'circle' || lowerTag === 'ellipse') {
      const cx = Math.round((parseFloat(cleanAttrs.cx) || 0) / 16)
      const cy = Math.round((parseFloat(cleanAttrs.cy) || 0) / 16)
      circleCenters.add(`${cx}:${cy}`)
      if (circleCenters.size >= 12) return { ok: false, reason: 'suspect_dot_matrix' }
    } else if (lowerTag === 'g' && cleanAttrs.transform) {
      transformedGroups += 1
      if (transformedGroups >= 10) return { ok: false, reason: 'suspect_transform_matrix' }
    }

    const node = { tag: lowerTag, attrs: cleanAttrs, children: [] }
    if (!root) {
      root = node
    } else {
      stack[stack.length - 1].children.push(node)
    }
    if (!isSelfClose) stack.push(node)
  }

  if (lastIndex !== trimmed.length || stack.length !== 0 || !root) {
    return { ok: false, reason: 'unclosed_or_empty' }
  }
  for (const refId of referencedIds) {
    if (!definedIds.has(refId)) return { ok: false, reason: `undefined_ref:${refId}` }
  }

  function serialize(node) {
    const emitTag = CANONICAL_SVG_TAGS[node.tag] || node.tag
    const attrStr = Object.entries(node.attrs)
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('')
    if (PREVIEW_VOID_TAGS.has(node.tag) && !node.children.length) {
      return `<${emitTag}${attrStr} />`
    }
    const inner = node.children.map(serialize).join('')
    return `<${emitTag}${attrStr}>${inner}</${emitTag}>`
  }

  const svg = serialize(root)
  if (bytes(svg) > maxBytes) return { ok: false, reason: 'too_large' }
  return { ok: true, svg }
}

export function resolveOrRebuildPreviewSvg(rawSvg, layout, spec = {}) {
  const verified = validateSafePreviewSvg(rawSvg)
  if (verified.ok) return { svg: verified.svg, rebuilt: false }
  return {
    svg: layout ? renderSafeSvg(layout, spec) : renderPaletteFallbackSvg(spec),
    rebuilt: true,
  }
}

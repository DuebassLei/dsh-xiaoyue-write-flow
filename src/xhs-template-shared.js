import {
  XHS_CARD_KINDS,
  XHS_DECK_STYLES,
  charCount,
  normalizeXhsTweaks,
  sanitizeXhsCardHtml,
  sanitizeXhsCss,
} from './derive-shared.js'

export const XHS_PERSONAL_TEMPLATE_LIMITS = Object.freeze({
  schemaVersion: 1,
  maxNameChars: 48,
  maxIdChars: 36,
  maxLayouts: 6,
  maxRegionsPerLayout: 12,
  maxExemplars: 3,
  maxSkeletonHtmlChars: 3200,
  maxExemplarPageCssChars: 1600,
  maxSharedCssChars: 2400,
  maxMotifs: 8,
  maxMotifNameChars: 64,
  maxMotifVariationChars: 640,
  maxRhythmChars: 640,
  maxDesignLanguageChars: 640,
  maxTagChars: 24,
  maxTags: 12,
  maxAvoidItems: 12,
  maxAvoidChars: 160,
  maxPatternChars: 80,
  maxTopologyChars: 160,
  maxSpecBytes: 65536,
  maxSnapshotBytes: 16384,
})

export const XHS_PERSONAL_TEMPLATE_ID_RE = /^xpt_[0-9a-f]{8,32}$/
export const PERSISTED_EXTRACTION_STATUSES = Object.freeze(['basic', 'ready', 'failed'])
export const TEMPLATE_LAYOUT_ROLES = Object.freeze(['cover', 'interior', 'quote', 'end'])
export const TEMPLATE_REGION_SLOTS = Object.freeze([
  'title',
  'body',
  'art',
  'image',
  'action',
  'header',
  'footer',
  'badge',
  'meta',
])
export const TEMPLATE_FOLIO_POSITIONS = Object.freeze([
  'top-right',
  'top-left',
  'bottom-right',
  'bottom-left',
  'none',
])
export const TEMPLATE_MOTIF_CONFIDENCES = Object.freeze(['high', 'medium', 'low'])

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
export const SAFE_CANONICAL_FONTS = new Map([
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
])

// 字体族只保留白名单字体，其余（可能来自原文或模型自造名称）一律丢弃
function canonicalFontFamily(raw) {
  if (typeof raw !== 'string') return ''
  const kept = []
  for (const part of raw.split(',')) {
    const name = part.trim().replace(/^["']+|["']+$/g, '').trim().toLowerCase()
    const canonical = SAFE_CANONICAL_FONTS.get(name)
    if (canonical && !kept.includes(canonical)) kept.push(canonical)
  }
  return kept.join(', ')
}

// pattern / topology 只能由结构词表组成，杜绝原文、数字或模型自造词混入
const STRUCT_TOKENS = new Set([
  'root', 'div', 'table', 'tr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'img', 'h1', 'h2', 'h3', 'p', 'svg',
  'media', 'list', 'quote', 'code', 'grid', 'dark',
  'cover', 'compare', 'steps', 'metrics', 'end', 'interior',
  'title', 'body', 'art', 'image', 'action', 'header', 'footer', 'badge', 'meta',
])
const isStructToken = t => STRUCT_TOKENS.has(t) || /^grid\d{1,2}$/.test(t) || /^shanshui-[a-z]{1,12}$/.test(t)

// 服务端收藏入口用：只保留结构词，丢弃原文、数字或模型自造词（不抛错，保证可收藏）
export function filterStructSignature(value, maxChars = 120) {
  if (typeof value !== 'string') return ''
  const out = []
  for (const piece of value.toLowerCase().match(/shanshui-[a-z]{1,12}|[a-z0-9]+|[()[\],|+-]/g) || []) {
    if (/^[()[\],|+-]$/.test(piece)) out.push(piece)
    else if (isStructToken(piece)) out.push(piece)
  }
  return out.join('')
    .replace(/-{2,}/g, '-')
    .replace(/(^|[(\[,|+])-+|-+(?=$|[)\],|+])/g, '$1')
    .replace(/\(\)|\[\]/g, '')
    .slice(0, maxChars)
}
const FINGERPRINT_RE = /^sha256:[0-9a-zA-Z_-]{6,128}$/
const SAFE_SOURCE_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/

const utf8Encoder = new TextEncoder()

export const bytes = x => utf8Encoder.encode(typeof x === 'string' ? x : JSON.stringify(x)).length

export const validBox = a => (
  Array.isArray(a)
  && a.length === 4
  && a.every(Number.isFinite)
  && a[0] >= 0
  && a[1] >= 0
  && a[2] > 0
  && a[3] > 0
  && a[0] + a[2] <= 1
  && a[1] + a[3] <= 1
)

export function isPersonalXhsTemplateId(id) {
  return typeof id === 'string' && XHS_PERSONAL_TEMPLATE_ID_RE.test(id)
}

function templateError(message, code = 'invalid_personal_template', status = 400) {
  return Object.assign(new Error(message), { status, code })
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw templateError(`${label}格式无效。`)
  }
  return value
}

function cleanBoundedText(value, maxChars, label, { required = false } = {}) {
  if (value == null) {
    if (required) throw templateError(`${label}不能为空。`)
    return ''
  }
  if (typeof value !== 'string') throw templateError(`${label}必须是字符串。`)
  if (CONTROL_CHARS_RE.test(value)) throw templateError(`${label}包含非法控制字符。`)
  const text = value.replace(/[\r\n]+/g, ' ').trim()
  if (!text) {
    if (required) throw templateError(`${label}不能为空。`)
    return ''
  }
  const len = charCount(text)
  if (len > maxChars) {
    throw templateError(`${label}超出 ${maxChars} 字上限（当前 ${len} 字）。`)
  }
  return text
}

function cleanColor(value, label, { required = false } = {}) {
  if (value == null || value === '') {
    if (required) throw templateError(`${label}色值不能为空。`)
    return ''
  }
  if (typeof value !== 'string' || !HEX_COLOR_RE.test(value.trim())) {
    throw templateError(`${label}色值格式无效。`)
  }
  return value.trim()
}

function normalizePalette(raw) {
  const src = assertPlainObject(raw ?? {}, '模板色板')
  const out = {}
  for (const key of ['paper', 'ink', 'primary', 'accent', 'muted', 'card']) {
    const val = cleanColor(src[key], `色板 ${key}`)
    if (val) out[key] = val
  }
  return out
}

function normalizeTypography(raw) {
  const src = assertPlainObject(raw ?? {}, '模板字样')
  const out = {}
  if (src.title != null) {
    const t = assertPlainObject(src.title, '标题字样')
    const title = {}
    if (t.family != null && t.family !== '') {
      const family = canonicalFontFamily(t.family)
      if (family) title.family = family
    }
    if (t.size != null) {
      if (typeof t.size !== 'number' || !Number.isFinite(t.size) || t.size < 32 || t.size > 96) {
        throw templateError('标题字号需在 32–96px 范围内。')
      }
      title.size = Math.round(t.size * 10) / 10
    }
    if (t.weight != null) {
      if (typeof t.weight !== 'number' || !Number.isFinite(t.weight) || t.weight < 300 || t.weight > 900) {
        throw templateError('标题字重需在 300–900 范围内。')
      }
      title.weight = Math.round(t.weight)
    }
    if (Object.keys(title).length) out.title = title
  }
  if (src.body != null) {
    const b = assertPlainObject(src.body, '正文字样')
    const body = {}
    if (b.family != null && b.family !== '') {
      const family = canonicalFontFamily(b.family)
      if (family) body.family = family
    }
    if (b.size != null) {
      if (typeof b.size !== 'number' || !Number.isFinite(b.size) || b.size < 22 || b.size > 38) {
        throw templateError('正文字号需在 22–38px 范围内。')
      }
      body.size = Math.round(b.size * 10) / 10
    }
    if (b.weight != null) {
      if (typeof b.weight !== 'number' || !Number.isFinite(b.weight) || b.weight < 300 || b.weight > 900) {
        throw templateError('正文字重需在 300–900 范围内。')
      }
      body.weight = Math.round(b.weight)
    }
    if (Array.isArray(b.range)) {
      if (b.range.length !== 2 || !b.range.every(Number.isFinite) || b.range[0] < 16 || b.range[1] > 48 || b.range[0] > b.range[1]) {
        throw templateError('正文字号观察范围无效。')
      }
      body.range = [Math.round(b.range[0] * 10) / 10, Math.round(b.range[1] * 10) / 10]
    }
    if (Object.keys(body).length) out.body = body
  }
  return out
}

function normalizeGrid(raw) {
  if (raw == null) return {}
  const src = assertPlainObject(raw, '模板网格')
  const out = {}
  if (src.left != null) {
    if (typeof src.left !== 'number' || !Number.isFinite(src.left) || src.left < 0 || src.left > 540) {
      throw templateError('网格 left 超出允许范围。')
    }
    out.left = Math.round(src.left)
  }
  if (src.width != null) {
    if (typeof src.width !== 'number' || !Number.isFinite(src.width) || src.width < 240 || src.width > 1080) {
      throw templateError('网格 width 超出允许范围。')
    }
    out.width = Math.round(src.width)
  }
  if (src.foot != null) {
    if (typeof src.foot !== 'number' || !Number.isFinite(src.foot) || src.foot < 0 || src.foot > 360) {
      throw templateError('网格 foot 超出允许范围。')
    }
    out.foot = Math.round(src.foot)
  }
  if (src.header !== undefined) {
    if (typeof src.header !== 'boolean') throw templateError('网格 header 必须是布尔值。')
    out.header = src.header
  }
  if (src.footer !== undefined) {
    if (typeof src.footer !== 'boolean') throw templateError('网格 footer 必须是布尔值。')
    out.footer = src.footer
  }
  if (src.folio != null) {
    if (typeof src.folio === 'boolean') {
      out.folio = src.folio ? 'top-right' : 'none'
    } else if (typeof src.folio === 'string' && TEMPLATE_FOLIO_POSITIONS.includes(src.folio)) {
      out.folio = src.folio
    } else {
      throw templateError('网格 folio 位置无效。')
    }
  }
  return out
}

function validateNonNegativeInt(value, max, label) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
    throw templateError(`${label}必须是 0–${max} 的非负整数。`)
  }
  return value
}

function validateBooleanField(value, label) {
  if (typeof value !== 'boolean') {
    throw templateError(`${label}必须是布尔值。`)
  }
  return value
}

function normalizeRegion(raw, index) {
  const src = assertPlainObject(raw, `构图区域 #${index + 1}`)
  if (typeof src.slot !== 'string' || !TEMPLATE_REGION_SLOTS.includes(src.slot)) {
    throw templateError(`构图区域 #${index + 1} 的 slot 无效。`)
  }
  if (!validBox(src.box)) {
    throw templateError(`构图区域 #${index + 1} 的归一化区域 box 越界或非有限数字。`)
  }
  const box = src.box.map(v => Math.round(v * 10000) / 10000)
  // Guard rounding from pushing right/bottom past 1
  if (box[0] + box[2] > 1) box[2] = Math.max(0.0001, Math.round((1 - box[0]) * 10000) / 10000)
  if (box[1] + box[3] > 1) box[3] = Math.max(0.0001, Math.round((1 - box[1]) * 10000) / 10000)
  if (!validBox(box)) {
    throw templateError(`构图区域 #${index + 1} 的归一化区域 box 无效。`)
  }
  const out = { slot: src.slot, box }
  if (src.optional !== undefined) {
    if (validateBooleanField(src.optional, `构图区域 #${index + 1} optional`)) {
      out.optional = true
    }
  }
  if (src.capacity != null) {
    out.capacity = validateNonNegativeInt(src.capacity, 2000, `构图区域 #${index + 1} capacity`)
  }
  return out
}

function normalizeLayout(raw, index) {
  const src = assertPlainObject(raw, `构图 #${index + 1}`)
  if (typeof src.role !== 'string' || !TEMPLATE_LAYOUT_ROLES.includes(src.role)) {
    throw templateError(`构图 #${index + 1} 的 role 无效。`)
  }
  const pattern = cleanBoundedText(src.pattern, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars, `构图 #${index + 1} pattern`, { required: true })
  if (!Array.isArray(src.regions) || src.regions.length < 1 || src.regions.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxRegionsPerLayout) {
    throw templateError(`构图 #${index + 1} 的区域数量需在 1–${XHS_PERSONAL_TEMPLATE_LIMITS.maxRegionsPerLayout} 之间。`)
  }
  const regions = src.regions.map((region, rIdx) => normalizeRegion(region, rIdx))
  const out = { role: src.role, pattern, regions }
  const topology = cleanBoundedText(src.topology, XHS_PERSONAL_TEMPLATE_LIMITS.maxTopologyChars, `构图 #${index + 1} topology`)
  if (topology) out.topology = topology
  const hasRequiredImageRegion = regions.some(region => region.slot === 'image' && region.optional !== true)
  if (src.requiresImage !== undefined) {
    out.requiresImage = validateBooleanField(src.requiresImage, `构图 #${index + 1} requiresImage`)
  } else if (hasRequiredImageRegion) {
    out.requiresImage = true
  }
  if (src.capacity != null) {
    out.capacity = validateNonNegativeInt(src.capacity, 4000, `构图 #${index + 1} capacity`)
  }
  if (src.darkVariant !== undefined) {
    if (validateBooleanField(src.darkVariant, `构图 #${index + 1} darkVariant`)) {
      out.darkVariant = true
    }
  }
  return out
}

function validateBoundedCss(rawCss, maxChars, label) {
  if (rawCss == null || rawCss === '') return ''
  if (typeof rawCss !== 'string') throw templateError(`${label}必须是字符串。`)
  if (CONTROL_CHARS_RE.test(rawCss)) throw templateError(`${label}包含非法控制字符。`)
  if (charCount(rawCss.trim()) > maxChars) {
    throw templateError(`${label}超出 ${maxChars} 字符上限。`)
  }
  const fullClean = sanitizeXhsCss(rawCss, { maxChars: Number.POSITIVE_INFINITY })
  if (hasUnauthorizedVarRef(fullClean)) {
    throw templateError(`${label}包含未授权的 CSS 变量引用。`)
  }
  if (charCount(fullClean) > maxChars) {
    throw templateError(`${label}清洗后超出 ${maxChars} 字符上限。`)
  }
  return fullClean
}

function hasRequiredExemplarImageSlot(html) {
  const tags = html.match(/<(?:img|[a-z0-9-]+)\b[^>]*>/gi) || []
  for (const tag of tags) {
    const isImgTag = /^<img\b/i.test(tag)
    const isImageSlot = /\bdata-xhs-slot\s*=\s*["']image["']/i.test(tag)
    if (!isImgTag && !isImageSlot) continue
    if (!/\bdata-xhs-optional\s*=\s*["'](?:true|1)["']/i.test(tag)) return true
  }
  return false
}

const ALLOWED_TEMPLATE_THEME_VARS = new Set([
  '--xhs-accent', '--xhs-accent-2', '--xhs-tint', '--xhs-accent-line',
  '--xhs-bg', '--xhs-card', '--xhs-muted-bg', '--xhs-dark',
  '--xhs-ink', '--xhs-ink2', '--xhs-ink3', '--xhs-line',
  '--xhs-radius', '--xhs-scale', '--xhs-density', '--xhs-font', '--xhs-mono',
])

function hasUnauthorizedVarRef(text) {
  for (const m of String(text || '').matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/gi)) {
    if (!ALLOWED_TEMPLATE_THEME_VARS.has(m[1].toLowerCase())) return true
  }
  return false
}

function stripUnknownTemplatePaintVars(html) {
  return html
    .replace(/\s+(?:fill|stroke|stop-color)="([^"]*)"/gi, (full, val) => (
      hasUnauthorizedVarRef(val) ? '' : full
    ))
    .replace(/\s+style="([^"]*)"/gi, (full, rawStyle) => {
      if (!hasUnauthorizedVarRef(rawStyle)) return full
      const kept = rawStyle
        .split(';')
        .map(s => s.trim())
        .filter(decl => decl && !hasUnauthorizedVarRef(decl))
      return kept.length ? ` style="${kept.join(';')}"` : ''
    })
}

function normalizeExemplar(raw, index) {
  const src = assertPlainObject(raw, `结构样板 #${index + 1}`)
  if (typeof src.role !== 'string' || !TEMPLATE_LAYOUT_ROLES.includes(src.role)) {
    throw templateError(`结构样板 #${index + 1} 的 role 无效。`)
  }
  if (typeof src.skeletonHtml !== 'string' || !src.skeletonHtml.trim()) {
    throw templateError(`结构样板 #${index + 1} 的 skeletonHtml 不能为空。`)
  }
  if (CONTROL_CHARS_RE.test(src.skeletonHtml)) {
    throw templateError(`结构样板 #${index + 1} 的 skeletonHtml 包含非法控制字符。`)
  }
  if (charCount(src.skeletonHtml.trim()) > XHS_PERSONAL_TEMPLATE_LIMITS.maxSkeletonHtmlChars) {
    throw templateError(`结构样板 #${index + 1} 的 skeletonHtml 超出 ${XHS_PERSONAL_TEMPLATE_LIMITS.maxSkeletonHtmlChars} 字符上限。`)
  }
  const cleanHtml = stripUnknownTemplatePaintVars(sanitizeXhsCardHtml(src.skeletonHtml))
  if (!cleanHtml || charCount(cleanHtml) > XHS_PERSONAL_TEMPLATE_LIMITS.maxSkeletonHtmlChars) {
    throw templateError(`结构样板 #${index + 1} 的 skeletonHtml 无效或超出上限。`)
  }
  const pageCss = validateBoundedCss(
    src.pageCss,
    XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplarPageCssChars,
    `结构样板 #${index + 1} pageCss`,
  )
  const out = { role: src.role }
  if (src.kind != null && src.kind !== '') {
    if (typeof src.kind !== 'string' || !XHS_CARD_KINDS.includes(src.kind)) {
      throw templateError(`结构样板 #${index + 1} 的 kind 无效。`)
    }
    out.kind = src.kind
  }
  const pattern = cleanBoundedText(src.pattern, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars, `结构样板 #${index + 1} pattern`)
  if (pattern) out.pattern = pattern
  const topology = cleanBoundedText(src.topology, XHS_PERSONAL_TEMPLATE_LIMITS.maxTopologyChars, `结构样板 #${index + 1} topology`)
  if (topology) out.topology = topology
  if (src.requiresImage !== undefined) {
    out.requiresImage = validateBooleanField(src.requiresImage, `结构样板 #${index + 1} requiresImage`)
  } else if (hasRequiredExemplarImageSlot(cleanHtml)) {
    out.requiresImage = true
  }
  if (src.capacity != null) {
    out.capacity = validateNonNegativeInt(src.capacity, 4000, `结构样板 #${index + 1} capacity`)
  }
  if (pageCss) out.pageCss = pageCss
  out.skeletonHtml = cleanHtml
  return out
}

function normalizeMotif(raw, index) {
  const src = assertPlainObject(raw, `母题 #${index + 1}`)
  const name = cleanBoundedText(src.name, XHS_PERSONAL_TEMPLATE_LIMITS.maxMotifNameChars, `母题 #${index + 1} 名称`, { required: true })
  const variation = cleanBoundedText(src.variation, XHS_PERSONAL_TEMPLATE_LIMITS.maxMotifVariationChars, `母题 #${index + 1} 变体`)
  let evidence = []
  if (src.evidence != null) {
    if (!Array.isArray(src.evidence) || src.evidence.some(n => !Number.isInteger(n) || n < 1 || n > 32)) {
      throw templateError(`母题 #${index + 1} 的 evidence 页码无效。`)
    }
    evidence = [...new Set(src.evidence)]
  }
  const confidence = src.confidence == null
    ? 'medium'
    : TEMPLATE_MOTIF_CONFIDENCES.includes(src.confidence)
      ? src.confidence
      : null
  if (!confidence) throw templateError(`母题 #${index + 1} 的 confidence 无效。`)
  return {
    name,
    ...(variation ? { variation } : {}),
    ...(evidence.length ? { evidence } : {}),
    confidence,
  }
}

function deduplicateLayouts(layouts) {
  const seen = new Set()
  const out = []
  for (const layout of layouts) {
    const sig = JSON.stringify({
      role: layout.role,
      pattern: layout.pattern,
      topology: layout.topology ?? null,
      requiresImage: Boolean(layout.requiresImage),
      capacity: layout.capacity ?? null,
      darkVariant: Boolean(layout.darkVariant),
      regions: layout.regions,
    })
    if (seen.has(sig)) continue
    seen.add(sig)
    out.push(layout)
  }
  return out
}

function deduplicateExemplars(exemplars) {
  const seen = new Set()
  const out = []
  for (const ex of exemplars) {
    const sig = JSON.stringify({
      role: ex.role,
      kind: ex.kind ?? null,
      pattern: ex.pattern ?? null,
      topology: ex.topology ?? null,
      requiresImage: Boolean(ex.requiresImage),
      capacity: ex.capacity ?? null,
      pageCss: ex.pageCss ?? '',
      skeletonHtml: ex.skeletonHtml,
    })
    if (seen.has(sig)) continue
    seen.add(sig)
    out.push(ex)
  }
  return out
}

function findRedundantExemplarIndex(exemplars) {
  const counts = new Map()
  for (const ex of exemplars) counts.set(ex.role, (counts.get(ex.role) || 0) + 1)
  // Drop duplicate-role exemplars from the tail
  for (let i = exemplars.length - 1; i >= 0; i--) {
    if ((counts.get(exemplars[i].role) || 0) > 1) return i
  }
  // Drop optional quote exemplar before any core role (cover / interior / end)
  if (exemplars.length > 1) {
    const quoteIdx = exemplars.findLastIndex(ex => ex.role === 'quote')
    if (quoteIdx >= 0) return quoteIdx
  }
  return -1
}

function findRedundantLayoutIndex(layouts) {
  const counts = new Map()
  for (const l of layouts) counts.set(l.role, (counts.get(l.role) || 0) + 1)
  for (let i = layouts.length - 1; i >= 0; i--) {
    if ((counts.get(layouts[i].role) || 0) > 1) return i
  }
  return -1
}

export function normalizePersonalTemplateSpec(rawSpec, { maxSpecBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSpecBytes } = {}) {
  const src = assertPlainObject(rawSpec, '模板 spec')
  if (typeof maxSpecBytes !== 'number' || !Number.isInteger(maxSpecBytes) || maxSpecBytes < 256) {
    throw templateError('模板 spec 字节预算参数无效。')
  }

  const out = {}
  if (src.deckStyle != null) {
    if (typeof src.deckStyle !== 'string' || !XHS_DECK_STYLES.includes(src.deckStyle)) {
      throw templateError('模板 deckStyle 无效。')
    }
    out.deckStyle = src.deckStyle
  }

  if (src.tweaks != null) {
    assertPlainObject(src.tweaks, '模板 tweaks')
    const tweaks = normalizeXhsTweaks(src.tweaks)
    if (tweaks) out.tweaks = tweaks
  }

  const palette = normalizePalette(src.palette ?? {})
  if (Object.keys(palette).length) out.palette = palette

  const type = normalizeTypography(src.type ?? {})
  if (Object.keys(type).length) out.type = type

  const grid = normalizeGrid(src.grid)
  if (Object.keys(grid).length) out.grid = grid

  const sharedCss = validateBoundedCss(
    src.sharedCss,
    XHS_PERSONAL_TEMPLATE_LIMITS.maxSharedCssChars,
    '模板共享样式 sharedCss',
  )
  if (sharedCss) out.sharedCss = sharedCss

  if (src.layouts != null) {
    if (!Array.isArray(src.layouts)) throw templateError('模板 layouts 必须是数组。')
    const normalizedLayouts = deduplicateLayouts(src.layouts.map((item, idx) => normalizeLayout(item, idx)))
    if (normalizedLayouts.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxLayouts) {
      throw templateError(`模板构图数量超出 ${XHS_PERSONAL_TEMPLATE_LIMITS.maxLayouts} 个上限。`)
    }
    out.layouts = normalizedLayouts
  } else {
    out.layouts = []
  }

  if (src.exemplars != null) {
    if (!Array.isArray(src.exemplars)) throw templateError('模板 exemplars 必须是数组。')
    const normalizedExemplars = deduplicateExemplars(src.exemplars.map((item, idx) => normalizeExemplar(item, idx)))
    if (normalizedExemplars.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplars) {
      throw templateError(`模板结构样板数量超出 ${XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplars} 个上限。`)
    }
    if (normalizedExemplars.length) out.exemplars = normalizedExemplars
  }

  if (src.motifs != null) {
    if (!Array.isArray(src.motifs)) throw templateError('模板 motifs 必须是数组。')
    if (src.motifs.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxMotifs) {
      throw templateError(`模板母题数量超出 ${XHS_PERSONAL_TEMPLATE_LIMITS.maxMotifs} 个上限。`)
    }
    const motifs = src.motifs.map((item, idx) => normalizeMotif(item, idx))
    if (motifs.length) out.motifs = motifs
  }

  const rhythm = cleanBoundedText(src.rhythm, XHS_PERSONAL_TEMPLATE_LIMITS.maxRhythmChars, '模板节奏 rhythm')
  if (rhythm) out.rhythm = rhythm

  const designLanguage = cleanBoundedText(
    src.designLanguage,
    XHS_PERSONAL_TEMPLATE_LIMITS.maxDesignLanguageChars,
    '模板设计语言 designLanguage',
  )
  if (designLanguage) out.designLanguage = designLanguage

  if (src.tags != null) {
    if (!Array.isArray(src.tags) || src.tags.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxTags) {
      throw templateError('模板风格标签列表无效或超出上限。')
    }
    const tags = [...new Set(src.tags.map((t, i) => cleanBoundedText(t, XHS_PERSONAL_TEMPLATE_LIMITS.maxTagChars, `风格标签 #${i + 1}`, { required: true })))]
    if (tags.length) out.tags = tags
  }

  if (src.avoid != null) {
    if (!Array.isArray(src.avoid) || src.avoid.length > XHS_PERSONAL_TEMPLATE_LIMITS.maxAvoidItems) {
      throw templateError('模板避免事项列表无效或超出上限。')
    }
    const avoid = [...new Set(src.avoid.map((t, i) => cleanBoundedText(t, XHS_PERSONAL_TEMPLATE_LIMITS.maxAvoidChars, `避免事项 #${i + 1}`, { required: true })))]
    if (avoid.length) out.avoid = avoid
  }

  while (bytes(out) > maxSpecBytes) {
    if (Array.isArray(out.exemplars) && out.exemplars.length > 1) {
      const dropIdx = findRedundantExemplarIndex(out.exemplars)
      if (dropIdx >= 0) {
        out.exemplars.splice(dropIdx, 1)
        continue
      }
    }
    if (Array.isArray(out.layouts) && out.layouts.length > 1) {
      const dropLayoutIdx = findRedundantLayoutIndex(out.layouts)
      if (dropLayoutIdx >= 0) {
        out.layouts.splice(dropLayoutIdx, 1)
        continue
      }
    }
    break
  }

  const finalBytes = bytes(out)
  if (finalBytes > maxSpecBytes) {
    throw templateError(
      `模板规范超出 ${maxSpecBytes} 字节预算（当前 ${finalBytes} 字节）。`,
      'template_spec_too_large',
    )
  }

  return out
}

function normalizeOptionalIsoTimestamp(value, label, { allowNull = true } = {}) {
  if (value === null || value === undefined) {
    if (allowNull) return null
    throw templateError(`${label}不能为空。`)
  }
  if (typeof value !== 'string' || !value.trim() || Number.isNaN(Date.parse(value))) {
    throw templateError(`${label}时间格式无效。`)
  }
  return value.trim()
}

export function normalizePersonalTemplateRecord(raw, { maxSpecBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSpecBytes } = {}) {
  const src = assertPlainObject(raw, '个人模板记录')
  if (src.schemaVersion !== XHS_PERSONAL_TEMPLATE_LIMITS.schemaVersion) {
    throw templateError(`不支持的个人模板 schemaVersion：${String(src.schemaVersion)}。`)
  }
  if (!isPersonalXhsTemplateId(src.id)) {
    throw templateError('个人模板 ID 格式无效（需为受控 xpt_ 小写十六进制 ID）。')
  }
  const name = cleanBoundedText(src.name, XHS_PERSONAL_TEMPLATE_LIMITS.maxNameChars, '模板名称', { required: true })
  if (src.nameCustomized !== undefined && typeof src.nameCustomized !== 'boolean') {
    throw templateError('模板 nameCustomized 必须是布尔值。')
  }
  const nameCustomized = Boolean(src.nameCustomized)
  if (!Number.isInteger(src.revision) || src.revision < 1) {
    throw templateError('个人模板 revision 必须是正整数。')
  }

  const rawSource = assertPlainObject(src.source, '模板来源 source')
  if (typeof rawSource.articleId !== 'string' || !SAFE_SOURCE_ID_RE.test(rawSource.articleId)) {
    throw templateError('模板来源 articleId 无效。')
  }
  if (typeof rawSource.runId !== 'string' || !SAFE_SOURCE_ID_RE.test(rawSource.runId)) {
    throw templateError('模板来源 runId 无效。')
  }
  if (typeof rawSource.fingerprint !== 'string' || !FINGERPRINT_RE.test(rawSource.fingerprint)) {
    throw templateError('模板来源 fingerprint 格式无效。')
  }

  const rawExtraction = assertPlainObject(src.extraction, '模板提炼信息 extraction')
  if (typeof rawExtraction.status !== 'string' || !PERSISTED_EXTRACTION_STATUSES.includes(rawExtraction.status)) {
    throw templateError(`模板持久化状态无效（仅允许 basic / ready / failed，拒绝 ${String(rawExtraction.status)}）。`)
  }
  if (!Number.isInteger(rawExtraction.eligiblePages) || rawExtraction.eligiblePages < 1 || rawExtraction.eligiblePages > 32) {
    throw templateError('模板 eligiblePages 必须是 ≥ 1 的整数。')
  }
  if (!Number.isInteger(rawExtraction.totalPages) || rawExtraction.totalPages < rawExtraction.eligiblePages || rawExtraction.totalPages > 32) {
    throw templateError('模板 totalPages 必须是 ≥ eligiblePages 的整数。')
  }
  const extraction = {
    status: rawExtraction.status,
    eligiblePages: rawExtraction.eligiblePages,
    totalPages: rawExtraction.totalPages,
  }
  if (rawExtraction.referencePage != null) {
    if (!Number.isInteger(rawExtraction.referencePage) || rawExtraction.referencePage < 1 || rawExtraction.referencePage > rawExtraction.totalPages) {
      throw templateError('模板 referencePage 超出有效页码范围。')
    }
    extraction.referencePage = rawExtraction.referencePage
  }
  if (rawExtraction.visionLimited !== undefined) {
    if (typeof rawExtraction.visionLimited !== 'boolean') {
      throw templateError('模板 visionLimited 必须是布尔值。')
    }
    if (rawExtraction.visionLimited) extraction.visionLimited = true
  }
  if (rawExtraction.error != null && rawExtraction.error !== '') {
    extraction.error = cleanBoundedText(rawExtraction.error, 200, '提炼错误信息')
  }
  if (rawExtraction.enhancedFromRevision != null) {
    if (!Number.isInteger(rawExtraction.enhancedFromRevision) || rawExtraction.enhancedFromRevision < 1 || rawExtraction.enhancedFromRevision >= src.revision) {
      throw templateError('模板 enhancedFromRevision 无效。')
    }
    extraction.enhancedFromRevision = rawExtraction.enhancedFromRevision
  }
  if (rawExtraction.enhancedFingerprint != null) {
    if (typeof rawExtraction.enhancedFingerprint !== 'string' || !FINGERPRINT_RE.test(rawExtraction.enhancedFingerprint)) {
      throw templateError('模板 enhancedFingerprint 格式无效。')
    }
    extraction.enhancedFingerprint = rawExtraction.enhancedFingerprint
  }

  const spec = normalizePersonalTemplateSpec(src.spec, { maxSpecBytes })

  const out = {
    schemaVersion: 1,
    id: src.id,
    name,
    nameCustomized,
    revision: src.revision,
    source: {
      articleId: rawSource.articleId,
      runId: rawSource.runId,
      fingerprint: rawSource.fingerprint,
    },
    extraction,
    spec,
  }
  if (src.createdAt !== undefined) out.createdAt = normalizeOptionalIsoTimestamp(src.createdAt, 'createdAt', { allowNull: false })
  if (src.updatedAt !== undefined) out.updatedAt = normalizeOptionalIsoTimestamp(src.updatedAt, 'updatedAt', { allowNull: false })
  if (src.lastUsedAt !== undefined) out.lastUsedAt = normalizeOptionalIsoTimestamp(src.lastUsedAt, 'lastUsedAt', { allowNull: true })
  return out
}

export function normalizePersonalTemplateSnapshot(rawSnap, { maxBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes } = {}) {
  const src = assertPlainObject(rawSnap, '模板快照 templateSnapshot')
  if (!isPersonalXhsTemplateId(src.id)) {
    throw templateError('模板快照 ID 无效。')
  }
  const name = cleanBoundedText(src.name, XHS_PERSONAL_TEMPLATE_LIMITS.maxNameChars, '模板快照名称', { required: true })
  if (!Number.isInteger(src.revision) || src.revision < 1) {
    throw templateError('模板快照 revision 必须是正整数。')
  }
  const spec = normalizePersonalTemplateSpec(src.spec, { maxSpecBytes: maxBytes })
  const snapshot = {
    id: src.id,
    name,
    revision: src.revision,
    spec,
  }
  const totalBytes = bytes(snapshot)
  if (totalBytes > maxBytes) {
    throw templateError(
      `模板快照超出 ${maxBytes} 字节预算（当前 ${totalBytes} 字节）。`,
      'template_snapshot_too_large',
    )
  }
  return snapshot
}

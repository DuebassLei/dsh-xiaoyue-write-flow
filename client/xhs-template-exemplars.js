import {
  DENIED_TEMPLATE_TAGS,
  createClassRenumberer,
  rebuildSafeExemplar,
  sanitizeNodeTableTree,
  sanitizeTemplateCss,
} from '../src/xhs-template-safe.js'
import { XHS_PERSONAL_TEMPLATE_LIMITS } from '../src/xhs-template-shared.js'

const FOLIO_RE = /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/
const DOM_ALLOWED_RAW_ATTRS = new Set([
  'id', 'class', 'style', 'colspan', 'rowspan',
  'data-xhs-slot', 'data-xhs-optional', 'data-xhs-decor', 'hidden',
  'viewbox', 'preserveaspectratio', 'width', 'height',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr',
  'd', 'points', 'offset', 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity',
  'fill', 'stroke', 'stop-color', 'clip-path', 'mask',
  'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'clip-rule',
  'patternunits', 'patterncontentunits', 'patterntransform',
  'gradientunits', 'gradienttransform', 'spreadmethod', 'clippathunits', 'maskunits',
  'transform',
])

function readRestrictedAttrsMap(el) {
  const attrs = {}
  for (const attr of el?.attributes ?? []) {
    if (!attr?.name) continue
    const key = String(attr.name).toLowerCase()
    if (!DOM_ALLOWED_RAW_ATTRS.has(key)) continue
    attrs[key] = String(attr.value ?? '')
  }
  if (!attrs.class && typeof el?.className === 'string' && el.className.trim()) {
    attrs.class = el.className.trim()
  }
  return attrs
}

function isDomElementHidden(el, styleOf) {
  if (!el) return true
  if (el.hidden === true) return true
  const cs = styleOf(el) || {}
  if (cs.display === 'none' || cs.visibility === 'hidden') return true
  if (cs.opacity !== undefined && cs.opacity !== '' && Number(cs.opacity) <= 0.01) return true
  return false
}

function inferDomSlot(ancestors, rawText, state) {
  const tags = ancestors.map(a => a.tag)
  const classes = ancestors.map(a => a.rawClass).join(' ').toLowerCase()
  if (tags.some(t => /^h[1-6]$/.test(t)) || /\b(?:cd-title|cd-title-xl|spread-title)\b/.test(classes)) {
    return 'heading'
  }
  if (tags.includes('figcaption') || /\b(?:caption|fig-cap)\b/.test(classes)) {
    return 'caption'
  }
  if (/\b(?:folio|page-no|pageno|page-num)\b/.test(classes) || FOLIO_RE.test(rawText)) {
    if (tags.includes('header') || tags.includes('footer') || /\bcd-(?:header|footer)\b/.test(classes)) return 'folio'
  }
  if (tags.includes('header') || /\bcd-header\b/.test(classes)) {
    return state.headerTextCount > 0 ? 'folio' : 'badge'
  }
  if (tags.includes('footer') || /\bcd-footer\b/.test(classes)) {
    return FOLIO_RE.test(rawText) ? 'folio' : 'action'
  }
  if (/\b(?:callout|cta|action|tear)\b/.test(classes)) {
    return 'action'
  }
  return 'item'
}

export function extractDomNodeTable(rootEl, { getStyle = null, renumberer = null } = {}) {
  if (!rootEl) return null
  const styleOf = getStyle || (el => (typeof getComputedStyle === 'function' && el ? getComputedStyle(el) : (el?.style || {})))
  const activeRenumberer = renumberer || createClassRenumberer()
  const state = { headerTextCount: 0 }

  function walkChildren(parentEl, ancestors, inSvg = false, depth = 0) {
    if (depth > 20) return []
    const out = []
    for (const child of parentEl?.childNodes ?? []) {
      if (!child) continue
      if (child.nodeType === 3) {
        if (inSvg) continue
        const text = String(child.textContent ?? '').trim()
        if (!text) continue
        const slot = inferDomSlot(ancestors, text, state)
        if (ancestors.some(a => a.tag === 'header' || /\bcd-header\b/i.test(a.rawClass))) {
          state.headerTextCount += 1
        }
        const prev = out[out.length - 1]
        if (!prev || prev.kind !== 'slot') {
          out.push({ kind: 'slot', slot })
        }
        continue
      }
      if (child.nodeType !== 1) continue
      const tag = String(child.localName || child.tagName || '').toLowerCase()
      if (!tag || DENIED_TEMPLATE_TAGS.has(tag)) continue
      const attrs = readRestrictedAttrsMap(child)
      if ('hidden' in attrs || 'data-xhs-decor' in attrs) continue
      const rawClass = String(attrs.class || '')
      if (/\bxhs-ambient-decor\b/.test(rawClass)) continue
      if (!inSvg && isDomElementHidden(child, styleOf)) continue

      if (tag === 'img') {
        const slotAttrs = { class: 'cd-slot', 'data-xhs-slot': 'image' }
        if (attrs['data-xhs-optional'] === 'true') slotAttrs['data-xhs-optional'] = 'true'
        out.push({ kind: 'element', tag: 'div', attrs: slotAttrs, children: [] })
        continue
      }

      const nextInSvg = inSvg || tag === 'svg'
      const nextAncestors = [...ancestors, { tag, rawClass }]
      const children = walkChildren(child, nextAncestors, nextInSvg, depth + 1)
      out.push({ kind: 'element', tag, attrs, children })
    }
    return out
  }

  const children = walkChildren(rootEl, [], false, 0)
  if (!children.length) return null
  return sanitizeNodeTableTree({ kind: 'root', tag: 'root', children }, { renumberer: activeRenumberer })
}

export function extractExemplarFromDom(rootEl, {
  role = 'interior',
  kind = '',
  pattern = '',
  topology = '',
  requiresImage,
  capacity,
  pageCss = '',
  regions = [],
  getStyle = null,
  renumberer = null,
} = {}) {
  const activeRenumberer = renumberer || createClassRenumberer()
  const nodeTable = extractDomNodeTable(rootEl, { getStyle, renumberer: activeRenumberer })
  return rebuildSafeExemplar({
    nodeTable,
    pageCss,
    role,
    kind,
    pattern,
    topology,
    requiresImage,
    capacity,
    regions,
    renumberer: activeRenumberer,
  })
}

export function buildRedactedDeckCssAndExemplars({
  sharedCss = '',
  items = [],
} = {}) {
  const renumberer = createClassRenumberer()
  const exemplars = items.map(item => (
    item.rootEl
      ? extractExemplarFromDom(item.rootEl, { ...item, renumberer })
      : rebuildSafeExemplar({ ...item, renumberer })
  ))
  const cleanSharedCss = sanitizeTemplateCss(sharedCss, {
    renumberer,
    allowUnmappedClasses: false,
    maxChars: XHS_PERSONAL_TEMPLATE_LIMITS.maxSharedCssChars,
  })
  return { sharedCss: cleanSharedCss, exemplars }
}

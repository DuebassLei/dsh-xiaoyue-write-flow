import { computeDomTopologySignature } from '../src/derive-shared.js'
import { XHS_PERSONAL_TEMPLATE_LIMITS, validBox } from '../src/xhs-template-shared.js'
import { deriveTemplateDeckStyle } from './xhs-deck-style.js'

const DESIGN_BOARD = Object.freeze({ left: 0, top: 0, width: 1080, height: 1440 })
const ROLE_QUOTAS = Object.freeze({ cover: 1, interior: 3, quote: 1, end: 1 })
const FOLIO_RE = /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/

export function relativeBox(r, b) {
  if (!r || !b) return [0, 0, 0, 0]
  const bw = b.width ?? ((b.right ?? 0) - (b.left ?? 0))
  const bh = b.height ?? ((b.bottom ?? 0) - (b.top ?? 0))
  if (!(bw > 0) || !(bh > 0)) return [0, 0, 0, 0]
  const rw = r.width ?? ((r.right ?? 0) - (r.left ?? 0))
  const rh = r.height ?? ((r.bottom ?? 0) - (r.top ?? 0))
  const clip = v => Math.min(1, Math.max(0, v))
  const x = clip((r.left - b.left) / bw)
  const y = clip((r.top - b.top) / bh)
  const rawW = clip((r.left + rw - b.left) / bw) - x
  const rawH = clip((r.top + rh - b.top) / bh) - y
  const rx = Math.round(x * 10000) / 10000
  const ry = Math.round(y * 10000) / 10000
  let rwNorm = Math.round(rawW * 10000) / 10000
  let rhNorm = Math.round(rawH * 10000) / 10000
  if (rx + rwNorm > 1) rwNorm = Math.max(0, Math.round((1 - rx) * 10000) / 10000)
  if (ry + rhNorm > 1) rhNorm = Math.max(0, Math.round((1 - ry) * 10000) / 10000)
  return [rx, ry, rwNorm, rhNorm]
}

export function estimateRegionCapacity({
  widthPx,
  heightPx,
  fontSizePx,
  lineHeightPx = null,
  writingMode = 'horizontal-tb',
  defaultLineRatio = 1.48,
} = {}) {
  if (typeof writingMode === 'string' && /^(?:vertical-|sideways-)/i.test(writingMode.trim())) {
    return null
  }
  if (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx < 12 || fontSizePx > 140) {
    return null
  }
  if (typeof widthPx !== 'number' || !Number.isFinite(widthPx) || widthPx < fontSizePx) {
    return null
  }
  if (typeof heightPx !== 'number' || !Number.isFinite(heightPx) || heightPx < fontSizePx * 0.85) {
    return null
  }
  const effectiveLh = (typeof lineHeightPx === 'number' && Number.isFinite(lineHeightPx) && lineHeightPx >= fontSizePx * 0.85)
    ? lineHeightPx
    : fontSizePx * defaultLineRatio
  if (!(effectiveLh > 0) || !Number.isFinite(effectiveLh)) return null
  const charsPerLine = Math.floor(widthPx / fontSizePx)
  const lines = Math.floor(heightPx / effectiveLh)
  if (charsPerLine < 1 || lines < 1 || !Number.isFinite(charsPerLine * lines)) return null
  return Math.min(2000, charsPerLine * lines)
}

function elementZoomFactor(el, root, styleOf) {
  let zoom = 1
  for (let node = el; node && node !== root; node = node.parentElement) {
    const z = parseFloat(styleOf(node)?.zoom)
    if (Number.isFinite(z) && z > 0) zoom *= z
  }
  return zoom
}

function toDesignRect(rawRect, board, scale) {
  if (!rawRect || !board || !(scale > 0)) return null
  const w = rawRect.width ?? ((rawRect.right ?? 0) - (rawRect.left ?? 0))
  const h = rawRect.height ?? ((rawRect.bottom ?? 0) - (rawRect.top ?? 0))
  if (!(w > 0) || !(h > 0)) return null
  const left = (rawRect.left - board.left) / scale
  const top = (rawRect.top - board.top) / scale
  const width = w / scale
  const height = h / scale
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  }
}

function unionDesignRects(rects) {
  const valid = rects.filter(r => r && r.width > 4 && r.height > 4)
  if (!valid.length) return null
  const left = Math.min(...valid.map(r => r.left))
  const top = Math.min(...valid.map(r => r.top))
  const right = Math.max(...valid.map(r => r.right))
  const bottom = Math.max(...valid.map(r => r.bottom))
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

function readFontMetrics(el, root, styleOf, fallbackSize, defaultLineRatio) {
  const cs = (el && styleOf(el)) || {}
  const zoom = el ? elementZoomFactor(el, root, styleOf) : 1
  const rawFont = parseFloat(cs.fontSize)
  const fontSizePx = Number.isFinite(rawFont) && rawFont > 0 ? rawFont * zoom : fallbackSize
  const rawLh = parseFloat(cs.lineHeight)
  const lineHeightPx = Number.isFinite(rawLh) && rawLh > 0
    ? (String(cs.lineHeight).trim().endsWith('px') ? rawLh * zoom : rawLh * (fontSizePx || 0))
    : null
  const writingMode = cs.writingMode || 'horizontal-tb'
  return { fontSizePx, lineHeightPx, writingMode, defaultLineRatio }
}

function detectFolioPosition({ root, page, visual, board }) {
  if (typeof visual?.folioPosition === 'string' && visual.folioPosition !== 'none') {
    return visual.folioPosition
  }
  const bw = board?.width ?? ((board?.right ?? 0) - (board?.left ?? 0))
  const bh = board?.height ?? ((board?.bottom ?? 0) - (board?.top ?? 0))
  if (!(bw > 0) || !(bh > 0)) return visual?.folio ? 'top-right' : 'none'

  const explicitNodes = [...(root?.querySelectorAll?.('[class*="folio"],[class*="page-no"],[class*="pageno"],[class*="page-num"],[data-page-number]') || [])]
  let target = explicitNodes.find(el => {
    const r = el?.getBoundingClientRect?.()
    return r && (r.width ?? (r.right - r.left)) > 0 && (r.height ?? (r.bottom - r.top)) > 0
  })
  if (!target && Array.isArray(page?.text)) {
    const hit = page.text.find(t => t?.meta && FOLIO_RE.test(String(t.copy || '')) && t.el?.getBoundingClientRect)
    target = hit?.el ?? null
  }
  if (!target) return visual?.folio ? 'top-right' : 'none'
  const fr = target.getBoundingClientRect()
  const fw = fr.width ?? (fr.right - fr.left)
  const fh = fr.height ?? (fr.bottom - fr.top)
  const cx = (fr.left + fw / 2 - board.left) / bw
  const cy = (fr.top + fh / 2 - board.top) / bh
  return cy < 0.5 ? (cx < 0.5 ? 'top-left' : 'top-right') : (cx < 0.5 ? 'bottom-left' : 'bottom-right')
}

function groupBodyColumnRects(items) {
  const cols = []
  for (const item of items) {
    const existing = cols.find(col => (
      Math.abs(col.rect.left - item.rect.left) < 48
      && Math.abs(col.rect.width - item.rect.width) < 64
    ))
    if (!existing) {
      cols.push({ rect: { ...item.rect }, sampleEl: item.el })
    } else {
      existing.rect = unionDesignRects([existing.rect, item.rect])
    }
  }
  return cols
}

export function extractPageLayoutRegions({
  root,
  page,
  roles = {},
  visual = {},
  board,
  scale,
  getStyle = null,
} = {}) {
  if (!page || !board) return null
  const bw = board.width ?? ((board.right ?? 0) - (board.left ?? 0))
  const bh = board.height ?? ((board.bottom ?? 0) - (board.top ?? 0))
  const effectiveScale = scale > 0 ? scale : (bh > 0 ? bh / 1440 : 0)
  if (!(bw > 0) || !(bh > 0) || !(effectiveScale > 0)) return null
  const styleOf = getStyle || (el => (typeof getComputedStyle === 'function' && el ? getComputedStyle(el) : (el?.style || {})))

  const folioPosition = detectFolioPosition({ root, page, visual, board })
  const rawRegions = []

  const actionEls = [...(root?.querySelectorAll?.('.cd-callout,[class*="callout"],[class*="cta"],[class*="tear"]') || [])]
    .filter(el => el?.getBoundingClientRect)
  const titleEls = (roles?.title ?? []).filter(el => el?.getBoundingClientRect)
  const containsIn = (containers, node) => containers.some(c => c === node || c?.contains?.(node))

  const pushRegion = (slot, designRect, { optional = false, capacity = undefined } = {}) => {
    if (!designRect || !(designRect.width >= 9) || !(designRect.height >= 9)) return
    const box = relativeBox(designRect, DESIGN_BOARD)
    if (!validBox(box) || box[2] < 0.008 || box[3] < 0.006) return
    const region = { slot, box }
    if (optional) region.optional = true
    if (capacity !== undefined) region.capacity = capacity
    rawRegions.push(region)
  }

  // 1. Title
  if (titleEls.length) {
    const titleRect = unionDesignRects(titleEls.map(el => toDesignRect(el.getBoundingClientRect(), board, effectiveScale)))
    if (titleRect) {
      const metrics = readFontMetrics(titleEls[0], root, styleOf, visual?.titleSize, 1.2)
      const cap = estimateRegionCapacity({
        widthPx: titleRect.width,
        heightPx: titleRect.height,
        ...metrics,
      })
      pushRegion('title', titleRect, { capacity: cap })
    }
  }

  // 2. Body (preserve distinct multi-column blocks while merging vertically stacked paragraphs in same column)
  const bodyEls = (roles?.body ?? [])
    .filter(el => el?.getBoundingClientRect && !containsIn(titleEls, el) && !containsIn(actionEls, el))
  const bodyRectItems = bodyEls
    .map(el => ({ el, rect: toDesignRect(el.getBoundingClientRect(), board, effectiveScale) }))
    .filter(item => item.rect && item.rect.width > 12 && item.rect.height > 12)

  if (bodyRectItems.length) {
    const columns = groupBodyColumnRects(bodyRectItems)
    for (const col of columns) {
      const metrics = readFontMetrics(col.sampleEl, root, styleOf, visual?.bodyBase ?? visual?.bodySize, 1.48)
      const cap = estimateRegionCapacity({
        widthPx: col.rect.width,
        heightPx: col.rect.height,
        ...metrics,
      })
      pushRegion('body', col.rect, { capacity: cap })
    }
  } else if (Array.isArray(page.text)) {
    const fallbackTextRects = page.text
      .filter(t => !t.meta && t.el?.getBoundingClientRect && !containsIn(titleEls, t.el) && !containsIn(actionEls, t.el))
      .map(t => toDesignRect(t.el.getBoundingClientRect(), board, effectiveScale))
      .filter(Boolean)
    const merged = unionDesignRects(fallbackTextRects)
    if (merged) {
      const sampleEl = page.text.find(t => !t.meta && t.el)?.el
      const metrics = readFontMetrics(sampleEl, root, styleOf, visual?.bodyBase ?? visual?.bodySize, 1.48)
      const cap = estimateRegionCapacity({
        widthPx: merged.width,
        heightPx: merged.height,
        ...metrics,
      })
      pushRegion('body', merged, { capacity: cap })
    }
  }

  // 3. Images & SVG illustrations (page.media coordinates are already in 1080×1440 design space)
  const artRects = []
  for (const m of page.media ?? []) {
    const width = (m.right ?? 0) - (m.left ?? 0)
    const height = (m.bottom ?? 0) - (m.top ?? 0)
    if (!(width > 0) || !(height > 0)) continue
    const designRect = { left: m.left, top: m.top, right: m.right, bottom: m.bottom, width, height }
    if (m.img) {
      const explicitSlot = Boolean(m.el?.closest?.('[data-xhs-slot="image"]'))
      if (!explicitSlot && width < 96 && height < 96) continue
      const optional = Boolean(
        m.el?.getAttribute?.('data-xhs-optional') === 'true'
        || m.el?.closest?.('[data-xhs-optional="true"]'),
      )
      pushRegion('image', designRect, { optional })
    } else if (width * height >= 12000) {
      artRects.push(designRect)
    }
  }
  if (artRects.length) {
    // Merge overlapping/adjacent illustration layers into coherent illustration zone(s)
    const mergedArt = unionDesignRects(artRects)
    if (mergedArt) pushRegion('art', mergedArt)
  }

  // 4. Action / Callout
  if (actionEls.length) {
    const actionRect = unionDesignRects(actionEls.map(el => toDesignRect(el.getBoundingClientRect(), board, effectiveScale)))
    if (actionRect) {
      const metrics = readFontMetrics(actionEls[0], root, styleOf, visual?.bodyBase ?? visual?.bodySize ?? 24, 1.4)
      const cap = estimateRegionCapacity({
        widthPx: actionRect.width,
        heightPx: actionRect.height,
        ...metrics,
      })
      pushRegion('action', actionRect, { optional: true, capacity: cap })
    }
  }

  rawRegions.sort((a, b) => (a.box[1] - b.box[1]) || (a.box[0] - b.box[0]))
  const capped = rawRegions.slice(0, XHS_PERSONAL_TEMPLATE_LIMITS.maxRegionsPerLayout)

  const bodyRegions = capped.filter(r => r.slot === 'body')
  const pageCapacity = bodyRegions.length === 0
    ? (capped.length > 0 ? 0 : null)
    : bodyRegions.every(r => Number.isInteger(r.capacity))
      ? Math.min(4000, bodyRegions.reduce((sum, r) => sum + r.capacity, 0))
      : null

  const cleanRegions = capped.map(r => {
    const out = { slot: r.slot, box: r.box }
    if (r.optional === true) out.optional = true
    if (Number.isInteger(r.capacity)) out.capacity = r.capacity
    return out
  })

  const requiresImage = cleanRegions.some(r => r.slot === 'image' && r.optional !== true)

  return {
    regions: cleanRegions,
    requiresImage,
    capacity: pageCapacity,
    folioPosition,
  }
}

function distanceFromStandard(visual = {}, standard = {}) {
  let dist = 0
  if (standard.titleSize != null && Number.isFinite(visual.titleSize)) {
    dist += Math.abs(visual.titleSize - standard.titleSize) / 9
  }
  const bodyVal = visual.bodyBase ?? visual.bodySize
  if (standard.bodySize != null && Number.isFinite(bodyVal)) {
    dist += Math.abs(bodyVal - standard.bodySize) / 4
  }
  if (standard.left != null && Number.isFinite(visual.left)) {
    dist += Math.abs(visual.left - standard.left) / 36
  }
  if (standard.width != null && Number.isFinite(visual.width)) {
    dist += Math.abs(visual.width - standard.width) / 64
  }
  if (standard.titleFont && visual.titleFont) {
    const norm = s => String(s).split(',')[0].replace(/["']/g, '').trim().toLowerCase()
    if (norm(standard.titleFont) !== norm(visual.titleFont)) dist += 3
  }
  return dist
}

function candidateCompleteness(entry, extracted) {
  const vis = entry.measurement?.visual || {}
  let score = (extracted.regions?.length || 0) * 2
  for (const key of ['titleFont', 'titleSize', 'bodyFont', 'bodySize', 'paper', 'titleColor', 'width', 'left']) {
    if (vis[key] != null) score += 1
  }
  if (entry.measurement?.artwork) score += 1
  score -= (entry.issues?.length || 0) * 0.5
  return score
}

function dominantFolioPosition(candidates) {
  const counts = new Map()
  for (const item of candidates) {
    const pos = item.folioPosition || 'none'
    if (pos === 'none') continue
    counts.set(pos, (counts.get(pos) || 0) + 1)
  }
  if (!counts.size) return 'none'
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
}

export function selectTemplateLayouts({
  cards = [],
  pages = [],
  extractedByIndex = [],
  reference = null,
} = {}) {
  const styleResult = deriveTemplateDeckStyle(cards, pages, reference)
  const darkSet = new Set(styleResult.darkVariantPages)
  const candidates = []

  for (const entry of styleResult.entries) {
    if (!entry.eligible) continue
    const extracted = extractedByIndex[entry.index]
    if (!extracted || !Array.isArray(extracted.regions) || !extracted.regions.length) continue
    const domSig = computeDomTopologySignature(entry.card?.html || '')
    const slotChain = extracted.regions.map(r => r.slot).join('-')
    const darkVariant = darkSet.has(entry.page)
    const requiresImage = Boolean(extracted.requiresImage)
    const topology = [domSig || slotChain, requiresImage ? 'img' : '', darkVariant ? 'dark' : '']
      .filter(Boolean)
      .join('|')
      .slice(0, XHS_PERSONAL_TEMPLATE_LIMITS.maxTopologyChars)
    const pattern = `${entry.card?.kind || entry.role}-${slotChain}${darkVariant ? '-dark' : ''}`
      .slice(0, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars)
    const isRef = styleResult.referencePage === entry.page
    const completeness = candidateCompleteness(entry, extracted)
    const distance = entry.role === 'interior'
      ? distanceFromStandard(entry.measurement?.visual, styleResult.standard)
      : 0

    candidates.push({
      index: entry.index,
      page: entry.page,
      role: entry.role,
      kind: entry.card?.kind || entry.role,
      pattern,
      topology,
      requiresImage,
      capacity: Number.isInteger(extracted.capacity) ? extracted.capacity : null,
      darkVariant,
      regions: extracted.regions,
      folioPosition: extracted.folioPosition || entry.measurement?.visual?.folioPosition || 'none',
      isRef,
      completeness,
      distance,
    })
  }

  candidates.sort((a, b) => (
    Number(b.isRef) - Number(a.isRef)
    || (b.completeness - a.completeness)
    || (a.distance - b.distance)
    || (a.index - b.index)
  ))

  const seenByRoleTopology = new Set()
  const roleCounts = { cover: 0, interior: 0, quote: 0, end: 0 }
  const chosen = []

  for (const item of candidates) {
    const quota = ROLE_QUOTAS[item.role] ?? 1
    if (roleCounts[item.role] >= quota) continue
    const dedupKey = `${item.role}\0${item.topology}`
    if (seenByRoleTopology.has(dedupKey)) continue
    seenByRoleTopology.add(dedupKey)
    roleCounts[item.role] += 1
    chosen.push(item)
  }

  // Stable role ordering: cover -> interior -> quote -> end, preserving candidate rank within each role
  const roleOrder = { cover: 0, interior: 1, quote: 2, end: 3 }
  chosen.sort((a, b) => roleOrder[a.role] - roleOrder[b.role])

  const layouts = chosen.map(item => ({
    role: item.role,
    pattern: item.pattern,
    ...(item.topology ? { topology: item.topology } : {}),
    requiresImage: item.requiresImage,
    capacity: item.capacity,
    ...(item.darkVariant ? { darkVariant: true } : {}),
    regions: item.regions,
  }))

  const layoutSources = chosen.map(item => ({
    index: item.index,
    page: item.page,
    role: item.role,
    kind: item.kind,
    pattern: item.pattern,
    topology: item.topology,
    requiresImage: item.requiresImage,
    capacity: item.capacity,
    darkVariant: item.darkVariant,
  }))

  // Select up to 3 representative exemplar pages prioritizing cover, interior, end
  const exemplarSources = []
  const pickedIndices = new Set()
  for (const preferredRole of ['cover', 'interior', 'end']) {
    const match = layoutSources.find(s => s.role === preferredRole && !pickedIndices.has(s.index))
    if (match) {
      pickedIndices.add(match.index)
      exemplarSources.push(match)
    }
  }
  for (const fallback of layoutSources) {
    if (exemplarSources.length >= XHS_PERSONAL_TEMPLATE_LIMITS.maxExemplars) break
    if (pickedIndices.has(fallback.index)) continue
    pickedIndices.add(fallback.index)
    exemplarSources.push(fallback)
  }

  const interiorCandidates = candidates.filter(c => c.role === 'interior')
  const folio = dominantFolioPosition(interiorCandidates.length ? interiorCandidates : candidates)

  return {
    styleResult,
    layouts,
    layoutSources,
    exemplarSources,
    folio,
  }
}

import { normalizeVisualMatch } from '../src/xhs-visual-match.js'
import { classifyTemplateDeckPages } from './xhs-quality.js'

const labels = {
  titleFont:'标题字体', titleSize:'标题字号', titleWeight:'标题字重',
  bodyFont:'正文字体', bodySize:'正文字号', bodyWeight:'正文字重',
  header:'页眉', footer:'页脚', folio:'页码', width:'版心宽度', accent:'强调色',
  titleColor:'标题颜色', bodyColor:'正文颜色', paper:'底色', left:'标题左距', foot:'页脚底距', illustration:'插画形式',
}
const tolerance = { titleSize:9, bodySize:4, titleWeight:150, bodyWeight:150, left:36, foot:36, width:64 }

export function displayStyle(key, value) {
  if (typeof value === 'boolean') return value ? '有' : '缺失'
  if (key.endsWith('Font')) return value.split(',')[0].replace(/["']/g, '').trim()
  if (key.endsWith('Size') || key === 'left' || key === 'foot' || key === 'width') return value + 'px'
  return String(value)
}

function close(key, a, b) {
  if (key.endsWith('Font')) return displayStyle(key,a).toLowerCase() === displayStyle(key,b).toLowerCase()
  if (key in tolerance) return Math.abs(a-b) < tolerance[key]
  if (/^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b)) {
    const delta = i => parseInt(a.slice(i,i+2),16) - parseInt(b.slice(i,i+2),16)
    return Math.hypot(delta(1),delta(3),delta(5)) < (key === 'paper' ? 52 : 76)
  }
  return a === b
}

// Use an actual observed value from a tight majority, never average two competing styles.
function comparable(visual,key) {
  if (!visual || typeof visual !== 'object') return undefined
  // Compare the role's base size, not the larger/smaller local fitting result.
  const value = key === 'bodySize' ? visual.bodyBase ?? visual.bodySize : visual[key]
  return typeof value === 'number' && !Number.isFinite(value) ? undefined : value
}

export function applicableValues(rows, key) {
  return (Array.isArray(rows) ? rows : [])
    .filter(r => (key !== 'illustration' || !r?.hasImage) && (key !== 'left' || r?.leftApplicable !== false))
    .map(r => comparable(r?.visual ?? {}, key) ?? null)
}

function consensus(rows, key, applicableCount) {
  const values = rows.map(r => comparable(r.visual,key)).filter(v => v != null)
  const min = Math.max(3, Math.ceil((applicableCount ?? values.length) * 7 / 10))
  if (values.length < min) return
  const scores = values.map(value => {
    const peers = values.filter(v => close(key,value,v))
    const cost = typeof value === 'number' ? peers.reduce((n,v) => n + Math.abs(value-v),0) : 0
    return { value, count:peers.length, cost }
  })
  scores.sort((a,b) => b.count-a.count || a.cost-b.cost)
  if (scores[0].count >= min) return scores[0].value
}

export function templateValue(values, key) {
  const list = Array.isArray(values) ? values : []
  const v = list.filter(x => x != null && (typeof x !== 'number' || Number.isFinite(x)))
  if (list.length === 2) return v.length === 2 && close(key, v[0], v[1]) ? v[0] : undefined
  return consensus(v.map(value => ({ visual: { [key]: value } })), key, list.length)
}

export function compareDeckStyles(rows, reference = null) {
  const selected = rows.find(row => row.index === reference)
  const standard = {}
  for (const key of Object.keys(labels)) {
    const value = selected ? comparable(selected.visual,key) : consensus(rows,key)
    if (value != null) standard[key] = value
  }
  const pages = rows.map(row => {
    const changes = [], proposed = {}
    for (const [key, target] of Object.entries(standard)) {
      const value = comparable(row.visual,key)
      if (value == null || close(key,value,target)) continue
      // Extra artwork is not itself an error.
      if (key === 'illustration' && target === '无大幅插画') continue
      const locked = row.visual.locked?.includes(key)
      if (target === false) continue
      if (!locked) proposed[key] = key.endsWith('Size') ? Math.round(target) : target
      changes.push({ key, label:labels[key], from:displayStyle(key,value), to:displayStyle(key,target), locked })
    }
    return { ...row, changes, match:normalizeVisualMatch(proposed) }
  })
  return { standard, pages, reference:selected?.index ?? null }
}

function hexLuminance(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return null
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function completenessScore(row) {
  let score = 0
  for (const key of Object.keys(labels)) {
    if ((key === 'illustration' && row.hasImage) || (key === 'left' && row.leftApplicable === false)) continue
    if (comparable(row.visual, key) != null) score += 2
  }
  if (row.artwork) score += 1
  score -= (row.issueCount || 0) * 0.5
  return score
}

export function deriveTemplateDeckStyle(cards = [], pages = [], reference = null) {
  const classification = classifyTemplateDeckPages(cards, pages, reference)
  const interiorRows = classification.entries
    .filter(entry => entry.eligible && entry.role === 'interior' && entry.measurement?.visual)
    .map(entry => ({
      index: entry.index,
      page: entry.page,
      visual: entry.measurement.visual,
      hasImage: Boolean(entry.measurement.hasImage),
      artwork: Boolean(entry.measurement.artwork),
      paperApproximate: Boolean(entry.measurement.paperApproximate || entry.measurement.visual?.paperApproximate),
      leftApplicable: entry.measurement.leftApplicable !== false,
      issueCount: entry.issues.length,
    }))

  const consensusStandard = {}
  for (const key of Object.keys(labels)) {
    const val = templateValue(applicableValues(interiorRows, key), key)
    if (val != null) consensusStandard[key] = val
  }

  const selectedRow = Number.isInteger(reference)
    ? (interiorRows.find(row => row.index === reference) ?? null)
    : null

  const standard = {}
  let referencePage = null
  let referenceReason = null

  const bestRow = interiorRows.length
    ? [...interiorRows].sort((a, b) => completenessScore(b) - completenessScore(a) || a.index - b.index)[0]
    : null

  if (selectedRow) {
    for (const key of Object.keys(labels)) {
      let value = comparable(selectedRow.visual, key) ?? consensusStandard[key]
      if (value == null && key !== 'paper' && bestRow) {
        value = comparable(bestRow.visual, key)
      }
      if (value != null) standard[key] = value
    }
    referencePage = selectedRow.page
    referenceReason = 'selected'
  } else {
    const coreKeys = ['titleFont', 'titleSize', 'bodySize', 'titleColor']
    const needsFallback = interiorRows.length === 1 || (interiorRows.length > 1 && coreKeys.some(
      key => consensusStandard[key] == null && interiorRows.filter(row => comparable(row.visual, key) != null).length >= 2,
    ))
    if (!needsFallback) {
      Object.assign(standard, consensusStandard)
      referenceReason = interiorRows.length ? 'consensus' : null
    } else {
      for (const key of Object.keys(labels)) {
        const allowBestPaper = key !== 'paper' || interiorRows.filter(row => comparable(row.visual, 'paper') != null).length >= Math.ceil(interiorRows.length / 2)
        const value = consensusStandard[key] ?? (bestRow && allowBestPaper ? comparable(bestRow.visual, key) : undefined)
        if (value != null) standard[key] = value
      }
      referencePage = bestRow ? bestRow.page : null
      referenceReason = bestRow ? 'fallback' : null
    }
  }

  const baseLum = hexLuminance(standard.paper)
  const darkVariantPages = []
  for (const entry of classification.entries) {
    if (!entry.eligible) continue
    const lum = hexLuminance(entry.measurement?.visual?.paper)
    if (lum !== null && lum < 0.28 && (baseLum === null || baseLum >= 0.45)) {
      darkVariantPages.push(entry.page)
    }
  }

  const observedBodySizes = interiorRows
    .map(row => row.visual?.bodySize)
    .filter(v => typeof v === 'number' && Number.isFinite(v))
  const bodyRange = observedBodySizes.length
    ? [
      Math.round(clampNumber(Math.min(...observedBodySizes), 16, 48) * 10) / 10,
      Math.round(clampNumber(Math.max(...observedBodySizes), 16, 48) * 10) / 10,
    ]
    : undefined

  const title = {}
  if (typeof standard.titleFont === 'string' && standard.titleFont.trim()) title.family = standard.titleFont.trim().slice(0, 200)
  if (typeof standard.titleSize === 'number' && Number.isFinite(standard.titleSize)) {
    title.size = Math.round(clampNumber(standard.titleSize, 32, 96) * 10) / 10
  }
  if (typeof standard.titleWeight === 'number' && Number.isFinite(standard.titleWeight)) {
    title.weight = Math.round(clampNumber(standard.titleWeight, 300, 900))
  }

  const body = {}
  if (typeof standard.bodyFont === 'string' && standard.bodyFont.trim()) body.family = standard.bodyFont.trim().slice(0, 200)
  if (typeof standard.bodySize === 'number' && Number.isFinite(standard.bodySize)) {
    body.size = Math.round(clampNumber(standard.bodySize, 22, 38) * 10) / 10
  }
  if (typeof standard.bodyWeight === 'number' && Number.isFinite(standard.bodyWeight)) {
    body.weight = Math.round(clampNumber(standard.bodyWeight, 300, 900))
  }
  if (bodyRange) body.range = bodyRange

  const type = {
    ...(Object.keys(title).length ? { title } : {}),
    ...(Object.keys(body).length ? { body } : {}),
  }

  const gradientInteriorCount = interiorRows.filter(row => row.paperApproximate).length
  const paperApproximate = interiorRows.length > 0 && gradientInteriorCount * 2 >= interiorRows.length

  const palette = {}
  if (standard.paper && !paperApproximate) palette.paper = standard.paper
  if (standard.titleColor || standard.bodyColor) palette.ink = standard.titleColor || standard.bodyColor
  if (standard.accent) palette.primary = standard.accent

  const grid = {}
  if (typeof standard.left === 'number' && Number.isFinite(standard.left)) grid.left = Math.round(clampNumber(standard.left, 0, 540))
  if (typeof standard.width === 'number' && Number.isFinite(standard.width)) grid.width = Math.round(clampNumber(standard.width, 240, 1080))
  if (typeof standard.foot === 'number' && Number.isFinite(standard.foot)) grid.foot = Math.round(clampNumber(standard.foot, 0, 360))
  if (typeof standard.header === 'boolean') grid.header = standard.header
  if (typeof standard.footer === 'boolean') grid.footer = standard.footer
  if (typeof standard.folio === 'boolean') grid.folio = standard.folio ? 'top-right' : 'none'

  const roleStyles = {}
  for (const role of ['cover', 'quote', 'end']) {
    const hit = classification.entries.find(entry => entry.eligible && entry.role === role && entry.measurement?.visual)
    if (hit) {
      roleStyles[role] = { page: hit.page, ...hit.measurement.visual }
    }
  }

  return {
    ...classification,
    standard,
    consensusStandard,
    referencePage,
    referenceReason,
    paperApproximate,
    approximatePaper: paperApproximate ? (standard.paper ?? null) : null,
    darkVariantPages,
    type,
    palette,
    grid,
    roleStyles,
  }
}

export function applyDeckMatches(cards, pages, reset = false) {
  const byIndex = new Map(pages.map(row => [row.index, row.match]))
  return cards.map((card,index) => {
    if (!byIndex.has(index)) return card
    if (reset) {
      const next = { ...card }
      delete next.visualMatch
      return next
    }
    const patch = normalizeVisualMatch(byIndex.get(index))
    return patch ? { ...card, visualMatch:{ ...card.visualMatch, ...patch } } : card
  })
}

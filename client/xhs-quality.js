// Measure rendered glyphs in 1080 × 1440 coordinates. No model calls or DOM writes.
import {
  computeDomTopologySignature,
  exemptTemplateRepeat,
  isIntentionalTemplateRepeat,
  missingXhsSvgCopy,
  numberTokens,
  stripHtmlToText,
  xhsFactText,
} from '../src/derive-shared.js'

import { compareDeckStyles } from './xhs-deck-style.js'

const compact = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export { readXhsPage } from './xhs-free-layout.js'

function dominant(values) {
  const counts = new Map()
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1)
  return [...counts].find(([, n]) => n >= 3 && n >= values.length * .75)?.[0]
}

export function auditXhsDeck(cards, pages, reference = null, templateSnapshot = null) {
  const results = []
  const interiors = []
  const rows = []
  let pending = false
  cards.forEach((card, index) => {
    const page = pages[index]
    const issues = []
    const add = (label, advice, critical = false) => issues.push({ label, advice, critical })
    const { heading, lines = [], kind, html } = card
    if (!html) add('精绘未完成', '可用一键补绘恢复本页设计。', true)
    if (!page) pending = true
    else {
      pending ||= page.pending
      const { text, violations = [] } = page
      const copy = compact(text.map(t => t.copy).join(''))
      const title = compact(heading)
      const body = text.filter(t => !t.meta && compact(t.copy).length >= 6)
      const artPage = kind === 'cover' || kind === 'quote'
      if (html && (page.fallback || missingXhsSvgCopy(html))) add('已使用备用排版', '确认原有插画和文字是否齐全。')
      if ((!copy || (title && !/\p{L}/u.test(copy) && /\p{L}/u.test(title) && copy.length <= 4)) && (title || lines.length)) add('未检测到可见文字', '将标题和正文放回可见文字层，检查透明度与裁切。', true)
      else if (copy) {
        if (title.length >= 6 && !copy.includes(title) && ![...title].some((_, i) => i >= 2 && copy.includes(title.slice(i-2, i+1)))) {
          add('标题可能有改动', '核对标题与原稿的含义，保留关键字。')
        }
        if (!artPage && compact(lines.join('')).length >= 20 && copy.replace(title, '').length < 10) {
          add('正文可能缺失', '核对原稿并补全正文。', true)
        }
        const numbers = lines.join(' ').match(/\d+(?:\.\d+)?(?:%|％|万元|分钟|小时|秒|倍|次|页|套|个|天|元|万)/g) || []
        const actual = text.map(t => t.copy).join('').replace(/\s/g, '').replaceAll('％','%')
        const visibleNumbers = new Set(actual.match(/\d+(?:\.\d+)?(?:%|万元|分钟|小时|秒|倍|次|页|套|个|天|元|万)/g))
        const lost = [...new Set(numbers.filter(n => !visibleNumbers.has(n.replace('％','%'))))]
        if (lost.length) add('核对数字 ' + lost.slice(0, 3).join('、'), '和原文核对数字及单位，保留真实数据。')
      }
      if (page.clipped || violations.includes('canvas_overflow')) add('可能有裁切', '检查画布和容器边缘，优先调整换行与间距。', true)
      if (page.overlap || violations.includes('footer_overlap')) add('文字可能重叠', '分开相交的文字，给页脚预留独立空间。', true)
      if (page.broken) add('图片加载失败', '检查图片来源或重新选择原图。', true)
      else if (card.imageUrl && !page.pending && !page.hasImage) add('未看到配图', '核对原定截图是否需要出现在本页。')
      if (page.distorted) add('图片可能拉伸', '按原始比例完整展示图片。')
      if (violations.includes('low_contrast')) add('文字对比度低', '提高文字与底色的明暗对比。')
      const small = body.filter(t => t.size < 22)
      if (small.length && (small.length * 2 >= body.length || small.some(t => t.size < 16))) {
        add('正文偏小', '正文最小约 ' + Math.round(Math.min(...small.map(t => t.size))) + 'px，建议放大到 26px 以上。')
      }
      if (!artPage && !page.intentionalSpace && !page.pending && (page.gap >= 320 || (page.end > 0 && page.end < 990))) {
        add('留白偏多', '检查是否有意留白，可放大正文或拉开段落层次。')
      }
      if (html && page.visual && !artPage && kind !== 'end' && !page.fallback && !page.broken && copy && !page.clipped &&
          !page.overlap && !violations.includes('canvas_overflow') && !violations.includes('footer_overlap') &&
          (page.visual.titleFont || page.visual.bodyFont)) {
        rows.push({ index, visual:page.visual, artwork:page.artwork })
      }
      if (html && !artPage && kind !== 'end' && body.length && !page.fallback) {
        const lead = body.reduce((a, b) => a.size >= b.size ? a : b)
        interiors.push({ card, issues, font: lead.font, color: lead.color, art: page.artwork,
          layout: computeDomTopologySignature(html) })
      }
    }
    results.push({ index, issues })
  })
  const deck = compareDeckStyles(pending ? [] : rows, reference)
  for (const row of deck.pages) {
    const issues = results[row.index].issues
    if (row.visual.status === 'blocked') issues.push({ label:'已保留本页排版', advice:'统一字样可能造成挤压或遮挡，请单独检查。' })
    if (row.changes.length) {
      const advice = row.changes.map(c => c.label + ' ' + c.from + ' → ' + c.to + (c.locked ? '（手动设置）' : '')).join('，')
      const source = deck.reference == null ? '整套风格' : '第 ' + (deck.reference+1) + ' 页'
      issues.push({ label:'与' + source + '有差异', advice:advice + '。' })
    }
  }
  if (!pending && interiors.length >= 4) {
    const common = key => dominant(interiors.map(p => p[key]))
    const font = common('font'), color = common('color'), art = common('art'), layout = common('layout')
    for (const p of interiors) {
      if (!rows.length && font && color && p.font !== font && p.color !== color) p.issues.push({ label:'字体与配色有变化', advice:'对照相邻内页，核对标题字体和配色。' })
      if (!rows.length && art && !p.art) p.issues.push({ label:'插画较少', advice:'核对是否需要延续其他内页的主视觉。' })
    }
    if (layout) {
      const matching = interiors.filter(p => p.layout === layout)
      const isPersonal = Boolean(templateSnapshot)
      const intentional = isPersonal && matching.length > 0 && matching.every((p, idx) => (
        isIntentionalTemplateRepeat({
          card: p.card,
          prevCard: matching[idx === 0 ? Math.min(1, matching.length - 1) : idx - 1].card,
          templateSnapshot,
          sig: p.layout,
        })
      ))
      if (!exemptTemplateRepeat({ personal: isPersonal, intentional })) {
        interiors.find(p => p.layout === layout).issues.push({ label:'多页结构相似', advice:'如果内容适合，可将本页改用对比、流程或图解。' })
      }
    }
  }
  const improved = pages.flatMap((page, index) => page?.changes ? [{ index, changes: page.changes }] : [])
  return { pending, improved, deck, pages: results.filter(p => p.issues.length) }
}

export function cardTemplateRole(kind) {
  if (kind === 'cover' || kind === 'quote' || kind === 'end') return kind
  return 'interior'
}

export function classifyTemplateDeckPages(cards = [], pages = [], reference = null) {
  const list = Array.isArray(cards) ? cards : []
  const measured = Array.isArray(pages) ? pages : []
  const audit = auditXhsDeck(list, measured, reference)
  const issuesByIndex = new Map(audit.pages.map(item => [item.index, item.issues]))
  const byRole = {
    cover: { total: 0, eligible: 0, excluded: 0 },
    interior: { total: 0, eligible: 0, excluded: 0 },
    quote: { total: 0, eligible: 0, excluded: 0 },
    end: { total: 0, eligible: 0, excluded: 0 },
  }
  const entries = []
  const excludedPages = []

  list.forEach((card, index) => {
    const role = cardTemplateRole(card?.kind)
    byRole[role].total += 1
    const page = measured[index] ?? null
    const issues = issuesByIndex.get(index) ?? []
    const reasons = []
    const addReason = label => {
      if (label && !reasons.includes(label)) reasons.push(label)
    }

    if (!card?.html) addReason('精绘未完成')
    if (!page || page.pending) addReason('测量未完成')
    if (card?.html && (page?.fallback || missingXhsSvgCopy(card.html))) {
      addReason('已使用备用排版')
    }
    for (const issue of issues) {
      if (issue.critical) addReason(issue.label)
    }
    if (page && !page.pending) {
      const hasVisibleText = Array.isArray(page.text) && page.text.some(t => String(t?.copy ?? '').trim().length > 0)
      if (!hasVisibleText) addReason('未检测到可见文字')
      if (page.broken) addReason('图片加载失败')
      if (page.clipped || page.violations?.includes('canvas_overflow')) addReason('可能有裁切')
      if (page.overlap || page.violations?.includes('footer_overlap')) addReason('文字可能重叠')
      if (role === 'interior' && (!page.visual || (!page.visual.titleFont && !page.visual.bodyFont))) {
        addReason('缺少可测量字样')
      }
    }

    if (reasons.length === 0) {
      byRole[role].eligible += 1
      entries.push({ index, page: index + 1, role, eligible: true, reasons: [], card, measurement: page, issues })
    } else {
      byRole[role].excluded += 1
      const excluded = { index, page: index + 1, role, reasons }
      excludedPages.push(excluded)
      entries.push({ index, page: index + 1, role, eligible: false, reasons, card, measurement: page, issues })
    }
  })

  const canCollect = byRole.interior.eligible >= 1
  return {
    canCollect,
    blockingReason: canCollect ? null : '请先完成一张可用内页',
    totalPages: list.length,
    eligiblePages: entries.filter(item => item.eligible).length,
    byRole,
    entries,
    excludedPages,
    audit,
  }
}

export function qualityPrompt(issues) {
  const instructions = [...issues].filter(issue => issue.label !== '精绘未完成').sort((a, b) => Number(!!b.critical) - Number(!!a.critical)).map(issue => issue.label + '，' + issue.advice)
  return ('只优化本页，延续同套字体、色彩与插画笔触，保留原文事实和数字。' + instructions.join('')).slice(0, 400)
}

// Historical runs store plain warning strings. Reconcile old folio warnings
// without modifying the record or suppressing a number still present elsewhere.
export function groupXhsWarnings(warnings = [], cards = []) {
  const groups = new Map()
  function add(key, label, advice, index, colors = []) {
    if (!groups.has(key)) groups.set(key, { label, advice, links: [] })
    const group = groups.get(key)
    if (index >= 0 && index < cards.length && !group.links.some(link => link.index === index)) {
      group.links.push({ index, colors })
    }
  }
  for (const message of warnings) {
    const page = /^第\s*(\d+)\s*页/.exec(message)
    const index = page ? Number(page[1]) - 1 : -1
    const card = cards[index]
    const detail = message.slice(page?.[0].length || 0)
    if (card && detail.startsWith('包含硬编码主色')) {
      add('palette', '固定配色', '换主题时，这些颜色可能保留原色。', index, detail.match(/#[\da-f]{6}\b/gi) || [])
      continue
    }
    if (card && detail.startsWith('卡片出现原文没有的数字：')) {
      const original = stripHtmlToText(card.html)
      const clean = xhsFactText(card.html, index + 1, cards.length)
      const before = new Set(numberTokens(original))
      const remaining = new Set(numberTokens([card.heading, card.accent, card.callout, ...(card.lines || []), clean].join(' ')))
      const tokens = detail.split('：')[1].split('、').filter(n =>
        original === clean || !before.has(n) || remaining.has(n))
      if (tokens.length) add('digits-' + tokens.join(','), '核对数字', '原文中未找到 ' + tokens.join('、'), index)
      continue
    }
    const advice = card && !detail.startsWith('与第') ? detail : message
    add('note-' + advice, card ? '页面建议' : '整套建议', advice, index)
  }
  return [...groups.values()]
}

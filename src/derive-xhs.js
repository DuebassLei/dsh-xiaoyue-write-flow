// 小红书派生规范化：卡片校验、暗色对比增强、模板复用判定与参考图方案。
import {
  CONTROL_CHARS_GLOBAL,
  DERIVE_LIMITS,
  XHS_CARD_KINDS,
  XHS_DECK_STYLES,
  charCount,
  htmlMarkupLength,
  normalizeXhsTweaks,
  sanitizeCardImageUrl,
  sanitizeXhsCardHtml,
  sanitizeXhsCss,
} from './xhs-sanitize.js'
import { normalizePersonalTemplateSnapshot } from './xhs-template-shared.js'
import { normalizeVisualMatch } from './xhs-visual-match.js'
import {
  CONTROL_CHARS,
  fail,
  filterSourceIds,
  sourceOverlap,
  stripHtmlToText,
  unsupportedFacts,
  xhsFactText,
} from './derive-normalize.js'
import { extractFallbackHeadingAndLinesFromHtml } from './derive-parse.js'
import { computeDomTopologySignature, findHardcodedBrandColors } from './derive-visual.js'

const CARD_KINDS = new Set(XHS_CARD_KINDS)

const HEADING_REQUIRED_KINDS = new Set(['cover', 'compare', 'steps', 'metrics', 'grid', 'list'])

function parseDataImageUri(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl ?? '').trim())
  if (!match) return null
  const mediaType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
  return { mediaType, data: match[2] }
}

// SVG groups can contain raw strings after an older sanitizer stripped text tags.
// Only text/tspan paint glyphs. Keep real HTML copy and standalone image cards.
function missingXhsSvgCopy(html) {
  if (!/<svg\b/i.test(html) || /<img\b/i.test(html)) return false
  const outside = html.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, svg =>
    [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)].map(m => m[1]).join(''))
  return !outside.replace(/<[^>]*>|&nbsp;|&#160;|\s/gi, '')
}

function normalizeXhsReferencePlan(rawPlan, { cards = [], referenceImageIds = [] } = {}) {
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

function selectXhsReferenceImages(referenceImages, referencePlan, cardIndex) {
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

function normalizeCardImageFraming(raw) {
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

function sanitizeXhsPrompt(raw) {
  if (raw == null) return ''
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS_GLOBAL, '')
    .trim()
}

function validateXhsPrompt(raw, {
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

function measureXhsPromptPaste({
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

function enforceXhsDarkSurfaceContrast(html, css) {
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

function normalizeXhs(raw, {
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

function exemptTemplateRepeat(pair) {
  return Boolean(pair?.personal && pair?.intentional)
}

function decideTemplateRepeatRepair({ personal, adjacent, sameTopology, sameFocus, alternatives = [] } = {}) {
  if (!personal) return 'legacy'
  return adjacent && sameTopology && sameFocus === true
    ? (Array.isArray(alternatives) && alternatives.length ? alternatives[0] : null)
    : null
}

function isIntentionalTemplateRepeat({ card = null, prevCard = null, templateSnapshot = null, sig = '' } = {}) {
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

export {
  parseDataImageUri,
  missingXhsSvgCopy,
  normalizeXhsReferencePlan,
  selectXhsReferenceImages,
  normalizeCardImageFraming,
  sanitizeXhsPrompt,
  validateXhsPrompt,
  measureXhsPromptPaste,
  enforceXhsDarkSurfaceContrast,
  normalizeXhs,
  exemptTemplateRepeat,
  decideTemplateRepeatRepair,
  isIntentionalTemplateRepeat,
}

// 策划产出的画面基调（题材 / 视觉语言 / 连贯性 / 节奏 / 收尾情绪），供贴图策划与大屏派生共用
export function normalizeXhsArtDirection(raw) {
  if (!raw || typeof raw !== 'object') return null
  const cleanField = (val, maxLen) => (
    typeof val === 'string'
      ? val.replace(CONTROL_CHARS, '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen)
      : ''
  )
  const genre = cleanField(raw.genre, 48)
  const visualLanguage = cleanField(raw.visualLanguage, 160)
  const continuity = cleanField(raw.continuity, 240)
  const rhythm = cleanField(raw.rhythm, 160)
  const endMood = ['light', 'tint', 'split', 'dark'].includes(raw.endMood) ? raw.endMood : ''
  if (!(genre || visualLanguage || continuity || rhythm || endMood)) return null
  return {
    ...(genre ? { genre } : {}),
    ...(visualLanguage ? { visualLanguage } : {}),
    ...(continuity ? { continuity } : {}),
    ...(rhythm ? { rhythm } : {}),
    ...(endMood ? { endMood } : {}),
  }
}

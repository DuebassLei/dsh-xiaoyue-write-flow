// LLM 输出解析：宽松 JSON 修复、平衡切片，以及 xhs-card / xhs-deck 标记解析。
import { stripHtmlToText } from './derive-normalize.js'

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

function repairLooseJson(raw) {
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

function extractBalancedJsonSlice(raw) {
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

function parseSingleXhsCardMarkup(rawText) {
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

function parseXhsDeckMarkup(rawText) {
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

export {
  extractFallbackHeadingAndLinesFromHtml,
  repairLooseJson,
  extractBalancedJsonSlice,
  parseSingleXhsCardMarkup,
  parseXhsDeckMarkup,
}

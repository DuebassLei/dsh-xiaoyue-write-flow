// 卡片视觉：DOM 拓扑签名、硬编码主色检测与卡片内容版本指纹。
import { contentFingerprint } from './content-fingerprint.js'
import {
  ALLOWED_SEMANTIC_COLORS,
  DATA_IMAGE_URI_RE,
  VOID_HTML_TAGS,
} from './xhs-sanitize.js'
import { normalizeVisualMatch } from './xhs-visual-match.js'

function canonicalHex6(value) {
  if (typeof value !== 'string') return ''
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(value.trim())
  if (!m) return ''
  const raw = m[1].toUpperCase()
  if (raw.length === 3) return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
  return `#${raw.slice(0, 6)}`
}

function collectAllowedPaletteHexes(options) {
  if (!options) return null
  const set = new Set()
  const add = val => {
    const hex = canonicalHex6(val)
    if (hex) set.add(hex)
  }
  if (Array.isArray(options) || options instanceof Set) {
    for (const item of options) add(item)
  } else if (typeof options === 'object') {
    for (const item of options.allowedColors ?? []) add(item)
    if (options.palette && typeof options.palette === 'object') {
      for (const val of Object.values(options.palette)) add(val)
    }
    if (options.tweaks && typeof options.tweaks === 'object') {
      for (const key of ['accent', 'accent2', 'surface', 'cardBg', 'ink']) add(options.tweaks[key])
    }
  }
  return set.size ? set : null
}

function findHardcodedBrandColors(text, options = null) {
  if (typeof text !== 'string' || !text) return []
  const cleaned = text.replace(DATA_IMAGE_URI_RE, '').replace(/\bsrc\s*=\s*"[^"]*"/gi, '')
  const extraAllowed = collectAllowedPaletteHexes(options)
  const found = new Set()
  const re = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g
  let m
  while ((m = re.exec(cleaned)) !== null) {
    let hex = m[1].toUpperCase()
    if (hex.length === 3) hex = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    const full = `#${hex}`
    if (ALLOWED_SEMANTIC_COLORS.has(full) || extraAllowed?.has(full)) continue
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    // 中性灰黑/暖纸白（色差 ≤ 18）允许直接写死
    if (Math.max(r, g, b) - Math.min(r, g, b) <= 18) continue
    found.add(full)
  }
  return [...found]
}

function computeDomTopologySignature(html) {
  if (typeof html !== 'string' || !html.trim()) return ''
  const s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DATA_IMAGE_URI_RE, '')

  const landmarks = new Set()
  const scroll = /class="cd-main ss-page ss-([a-z]+)\b/.exec(s)
  if (scroll) landmarks.add('shanshui-' + scroll[1])
  if (/<table\b/i.test(s)) landmarks.add('table')
  if (/<img\b|data-xhs-slot="image"/i.test(s)) landmarks.add('media')
  if (/<(?:ul|ol)\b/i.test(s)) landmarks.add('list')
  if (/<blockquote\b/i.test(s)) landmarks.add('quote')
  if (/<(?:pre|code)\b/i.test(s)) landmarks.add('code')
  const gridMatch = /grid-template-columns\s*:\s*repeat\(\s*(\d+)/i.exec(s) || /--cols\s*:\s*(\d+)/i.exec(s)
  if (gridMatch) landmarks.add(`grid${gridMatch[1]}`)
  else if (/display\s*:\s*grid/i.test(s)) landmarks.add('grid')

  const STRUCT_TAGS = new Set(['div', 'table', 'tr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'img', 'h1', 'h2', 'h3', 'p', 'svg'])
  const root = { tag: 'root', children: [] }
  const stack = [root]
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)[^>]*?(\/?)>/g
  let m
  while ((m = tagRe.exec(s)) !== null) {
    const isClose = Boolean(m[1])
    const tag = m[2].toLowerCase()
    const isSelf = Boolean(m[3]) || VOID_HTML_TAGS.has(tag)
    if (!STRUCT_TAGS.has(tag)) continue
    if (isClose) {
      if (stack.length > 1 && stack[stack.length - 1].tag === tag) {
        stack.pop()
      }
      continue
    }
    const node = { tag, children: [] }
    if (stack.length <= 5) {
      stack[stack.length - 1].children.push(node)
    }
    if (!isSelf && stack.length <= 5) {
      stack.push(node)
    }
  }

  function serializeNode(node, depth = 0) {
    if (depth >= 4 || !node.children.length) return node.tag
    const collapsed = []
    for (const child of node.children) {
      const sig = serializeNode(child, depth + 1)
      const prev = collapsed[collapsed.length - 1]
      if (prev && prev.sig === sig) {
        prev.count += 1
      } else {
        collapsed.push({ sig, count: 1 })
      }
    }
    const inner = collapsed.map(item => (item.count > 1 ? `${item.sig}+` : item.sig)).join(',')
    return `${node.tag}(${inner})`
  }

  const lm = [...landmarks].sort().join('|')
  return `${lm ? `[${lm}]` : ''}${serializeNode(root, 0)}`
}

function cardContentVersion(card) {
  const payload = JSON.stringify({
    kind: card?.kind ?? '',
    heading: card?.heading ?? '',
    badge: card?.badge ?? '',
    accent: card?.accent ?? '',
    callout: card?.callout ?? '',
    lines: Array.isArray(card?.lines) ? card.lines : [],
    tags: Array.isArray(card?.tags) ? card.tags : [],
    imageUrl: card?.imageUrl ?? '',
    html: card?.html ?? '',
    pageCss: card?.pageCss ?? '',
    ...(card?.visualMatch ? { visualMatch:normalizeVisualMatch(card.visualMatch) } : {}),
  })
  return contentFingerprint(payload)
}

export {
  findHardcodedBrandColors,
  computeDomTopologySignature,
  cardContentVersion,
}

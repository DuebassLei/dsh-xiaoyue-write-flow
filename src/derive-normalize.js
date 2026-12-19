// 平台派生底座：平台常量、通用错误与文本/字数工具，以及串推、资讯平台的派生稿规范化。
import {
  DERIVE_LIMITS,
  charCount,
} from './xhs-sanitize.js'

const DERIVE_PLATFORMS = ['thread', 'xhs', 'article']

const THREAD_VARIANTS = ['jike', 'x']

const ARTICLE_TARGETS = ['toutiao', 'baijiahao']

const MARKDOWN_TARGETS = ['zhihu', 'juejin', 'blog']

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/

const fail = (message, status = 502, extra = {}) => Object.assign(new Error(message), { status }, extra)

function sanitizeReferenceImages(list, { maxCount = 3, maxChars = 650_000 } = {}) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    if (out.length >= maxCount) break
    const raw = typeof item === 'string' ? item.trim() : typeof item?.dataUrl === 'string' ? item.dataUrl.trim() : ''
    if (!raw || raw.length > maxChars) continue
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw)
    if (!match) continue
    const mediaType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
    out.push(`data:${mediaType};base64,${match[2]}`)
  }
  return out
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// A folio is a standalone label matching this page and the actual deck size.
// Preserve ratios, dates, and the same digits in the author's body copy.
function xhsFactText(html, page, count) {
  if (!html) return ''
  const clean = html.replace(/(^|>|\n|[·|｜])([ \t]*)(\d{1,2})\s*[/／]\s*(\d{1,2})(?=[ \t]*(?:<|\n|$))/g,
    (match, prefix, space, n, total) => Number(n) === page && Number(total) === count ? prefix + space : match)
  return stripHtmlToText(clean)
}

function stripHtmlToText(html) {
  if (typeof html !== 'string' || !html) return ''
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSingleWeightCodePoint(cp) {
  return (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
}

function weightedLength(text) {
  const input = String(text ?? '')
  const urlPattern = /https?:\/\/\S+/g
  let total = 0
  let cursor = 0
  for (const match of input.matchAll(urlPattern)) {
    const segment = input.slice(cursor, match.index)
    for (const ch of segment) total += isSingleWeightCodePoint(ch.codePointAt(0)) ? 1 : 2
    total += 23
    cursor = match.index + match[0].length
  }
  for (const ch of input.slice(cursor)) total += isSingleWeightCodePoint(ch.codePointAt(0)) ? 1 : 2
  return total
}

function numberTokens(text) {
  return (String(text ?? '').match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []).map(token => token.replace(/,/g, ''))
}

function unsupportedFacts(text, sourceText) {
  const sourceSet = new Set(numberTokens(sourceText))
  const seen = new Set()
  const out = []
  for (const token of numberTokens(text)) {
    if (/^(?:[1-9]|10)$/.test(token)) continue
    if (!sourceSet.has(token) && !seen.has(token)) {
      seen.add(token)
      out.push(token)
    }
  }
  return out
}

function cleanBigrams(text) {
  return [...String(text ?? '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()]
}

function sourceOverlap(text, sourceText) {
  const chars = cleanBigrams(text)
  if (chars.length < 2) return 1
  const srcChars = cleanBigrams(sourceText)
  if (srcChars.length < 2) return 0
  const srcSet = new Set()
  for (let i = 0; i < srcChars.length - 1; i++) srcSet.add(srcChars[i] + srcChars[i + 1])
  let hits = 0
  for (let i = 0; i < chars.length - 1; i++) {
    if (srcSet.has(chars[i] + chars[i + 1])) hits += 1
  }
  return hits / (chars.length - 1)
}

function filterSourceIds(rawSource, validIds) {
  if (!Array.isArray(rawSource) || !validIds.size) return []
  const out = []
  const seen = new Set()
  for (const id of rawSource) {
    if (typeof id === 'string' && validIds.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

function stripThreadPrefix(text) {
  return text.replace(/^\s*(?:[（(\[]\s*\d+\s*\/\s*\d+\s*[）)\]][:：\s]*|\d+\s*\/\s*\d+(?:[:：]\s*|\s+))/, '')
}

function normalizeThread(raw, { variant = 'jike', blockIds = [], sourceText = '', status = 502 } = {}) {
  if (!THREAD_VARIANTS.includes(variant)) {
    throw fail(`不支持的串推平台：${variant}（可选：${THREAD_VARIANTS.join('、')}）。`, 400)
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.posts)) {
    throw fail('串推格式无效，必须包含 posts 数组。', status)
  }
  const { minPosts, maxPosts, x, jike } = DERIVE_LIMITS.thread
  if (raw.posts.length < minPosts) {
    throw fail(`串推至少需要 ${minPosts} 条（当前 ${raw.posts.length} 条）。`, status)
  }
  if (raw.posts.length > maxPosts) {
    throw fail(`串推最多 ${maxPosts} 条（当前 ${raw.posts.length} 条）。`, status)
  }

  const validIds = new Set(blockIds)
  const posts = []
  const warnings = []
  const errors = []

  raw.posts.forEach((item, index) => {
    const no = index + 1
    if (!item || typeof item !== 'object' || typeof item.text !== 'string') {
      errors.push(`第 ${no} 条串推缺少文本内容`)
      return
    }
    if (CONTROL_CHARS.test(item.text)) {
      errors.push(`第 ${no} 条串推包含不允许的控制字符`)
      return
    }
    const text = stripThreadPrefix(item.text.replace(/\r\n/g, '\n')).trim()
    if (!text) {
      errors.push(`第 ${no} 条串推内容为空`)
      return
    }
    if (variant === 'x') {
      const len = weightedLength(text)
      if (len > x.maxWeighted) {
        errors.push(`第 ${no} 条串推超出 X 加权字数上限 ${x.maxWeighted}（当前 ${len}）`)
        return
      }
    } else {
      const len = charCount(text)
      if (len > jike.maxChars) {
        errors.push(`第 ${no} 条串推超出即刻字数上限 ${jike.maxChars}（当前 ${len}）`)
        return
      }
    }

    const source = filterSourceIds(item.source, validIds)
    posts.push({ text, source })

    if (sourceText) {
      const badFacts = unsupportedFacts(text, sourceText)
      if (badFacts.length) {
        warnings.push(`第 ${no} 条出现原文没有的数字：${badFacts.join('、')}`)
      }
    }
    if (validIds.size > 0 && index > 0 && index < raw.posts.length - 1 && source.length === 0) {
      warnings.push(`第 ${no} 条没有标注来源段落`)
    }
  })

  if (errors.length) {
    throw fail(`${errors.join('；')}。`, status, { issues: errors })
  }

  return { variant, posts, warnings }
}

/** 资讯平台（头条号 / 百家号）派生稿：短标题 + 摘要 + 正文 + 话题标签，正文保留 Markdown 结构。 */
function normalizeArticleDerive(raw, { target = 'toutiao', blockIds = [], sourceText = '', status = 502 } = {}) {
  if (!ARTICLE_TARGETS.includes(target)) {
    throw fail(`不支持的资讯平台：${target}（可选：${ARTICLE_TARGETS.join('、')}）。`, 400)
  }
  if (!raw || typeof raw !== 'object') {
    throw fail('派生稿格式无效，必须是 JSON 对象。', status)
  }
  const limits = DERIVE_LIMITS.article
  const warnings = []
  const errors = []

  const cleanText = (value, label, { max, min = 0 }) => {
    if (typeof value !== 'string' || CONTROL_CHARS.test(value)) {
      errors.push(`${label}格式无效`)
      return null
    }
    const text = value.replace(/\r\n/g, '\n').trim()
    if (!text) {
      errors.push(`${label}内容为空`)
      return null
    }
    if (charCount(text) > max) {
      errors.push(`${label}超出 ${max} 字上限（当前 ${charCount(text)}）`)
      return null
    }
    if (min > 0 && charCount(text) < min) {
      warnings.push(`${label}只有 ${charCount(text)} 字，偏短`)
    }
    return text
  }

  const title = cleanText(raw.title, '标题', { max: limits.title })
  const summary = cleanText(raw.summary, '摘要', { max: limits.summary[1], min: limits.summary[0] })
  const body = cleanText(raw.body, '正文', { max: limits.body[1], min: limits.body[0] })

  const tags = []
  if (Array.isArray(raw.tags)) {
    raw.tags.forEach((item, index) => {
      const no = index + 1
      if (typeof item !== 'string' || CONTROL_CHARS.test(item)) return
      const tag = item.replace(/^#+/, '').trim()
      if (!tag) return
      if (charCount(tag) > limits.tagChars) {
        errors.push(`第 ${no} 个话题标签超出 ${limits.tagChars} 字上限`)
        return
      }
      if (tags.length < limits.tags[1] && !tags.includes(tag)) tags.push(tag)
    })
    if (tags.length < limits.tags[0]) warnings.push(`话题标签只有 ${tags.length} 个，建议 ${limits.tags[0]}–${limits.tags[1]} 个`)
  } else {
    warnings.push('缺少话题标签')
  }

  if (errors.length) throw fail(`${errors.join('；')}。`, status, { issues: errors })
  if (sourceText && body) {
    const badFacts = unsupportedFacts(body, sourceText)
    if (badFacts.length) warnings.push(`正文出现原文没有的数字：${badFacts.join('、')}`)
  }

  const validIds = new Set(blockIds)
  const source = filterSourceIds(raw.source, validIds)
  return { target, title, summary, body, tags, source, warnings }
}

function threadClipboardText(posts, { numbered = true } = {}) {
  const list = Array.isArray(posts) ? posts : []
  const total = list.length
  return list
    .map((post, index) => (numbered ? `${index + 1}/${total} ${post.text}` : post.text))
    .join('\n\n')
}

function xhsClipboardText({ title = '', body = '', tags = [] } = {}) {
  const tagLine = Array.isArray(tags) && tags.length
    ? tags.map(tag => (String(tag).startsWith('#') ? String(tag) : `#${tag}`)).join(' ')
    : ''
  return [String(title).trim(), String(body).trim(), tagLine].filter(Boolean).join('\n\n')
}

export {
  DERIVE_PLATFORMS,
  THREAD_VARIANTS,
  ARTICLE_TARGETS,
  MARKDOWN_TARGETS,
  CONTROL_CHARS,
  fail,
  sanitizeReferenceImages,
  escapeHtml,
  xhsFactText,
  stripHtmlToText,
  weightedLength,
  numberTokens,
  unsupportedFacts,
  sourceOverlap,
  filterSourceIds,
  normalizeThread,
  normalizeArticleDerive,
  threadClipboardText,
  xhsClipboardText,
}

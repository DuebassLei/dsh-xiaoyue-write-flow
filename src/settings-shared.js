// 前后端共用的设置默认值与文本清洗规则：纯函数、零 Node/DOM 依赖，确保前后端校验与计数完全一致。

export const DEFAULT_BRAND = {
  author: '小钥',
  slogan: '我是小钥，教你用AI干掉90%的重复劳动',
}

// 每篇都一样的固定句：检测时整行去掉，避免和正文混进同一个片段把分数拉高
export const DEFAULT_FIXED_LINES = ['设为「星标」', '教你用AI干掉90%的重复劳动']

export function cleanFixedLines(value) {
  if (!Array.isArray(value)) return null
  return value.filter(v => typeof v === 'string').map(v => v.trim()).filter(Boolean).slice(0, 20)
}

export function cleanPreflightWords(value) {
  if (!Array.isArray(value)) return null
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const word = item.trim().slice(0, 60)
    if (!word || seen.has(word)) continue
    seen.add(word)
    out.push(word)
    if (out.length >= 100) break
  }
  return out
}

const graphemeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null

/** 按完整字素提取首字符，避免把 emoji 或补充平面字符的 UTF-16 代理对拆成乱码方块。 */
export function firstDisplayChar(text, fallback = '公') {
  const trimmed = String(text || '').trim()
  if (!trimmed) return fallback
  let first = ''
  if (graphemeSegmenter) {
    for (const seg of graphemeSegmenter.segment(trimmed)) {
      first = seg.segment
      break
    }
  } else {
    first = Array.from(trimmed)[0] ?? ''
  }
  if (!first) return fallback
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first
}

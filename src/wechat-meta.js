// 公众号草稿推送与信息流卡片预览共用的纯函数元数据派生。
// 保持零外部依赖，既可在 Node 端调用，也可由 esbuild 打包进浏览器端。
import { blockKind, cleanDisplayTitle, plainOf, unescapeMarkdown } from './article.js'

// 微信 draft/add 草稿箱接口 title 上限是 32 字，公众号网页后台手动编辑上限是 64 字，digest 上限是 120 字
export const MAX_TITLE = 32
export const MAX_MP_TITLE = 64
export const MAX_DIGEST = 120
// draft/add 文档虽写 16 字，服务端实际按公众号编辑器的 8 字口径校验 author
export const MAX_AUTHOR = 8

const collapseSpace = value => String(value ?? '').replace(/\s+/g, ' ').trim()

/**
 * 按 UTF-16 码元上限截断字符串，同时避免把末尾的代理对（如 emoji）拆成孤立高代理码元。
 * @param {string} text
 * @param {number} maxChars
 */
export function sliceUtf16Safe(text, maxChars) {
  if (text.length <= maxChars) return text
  let out = text.slice(0, maxChars)
  if (!out.length) return out
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}

/** 按公众号编辑器口径截断作者：半角字符 0.5 字，增补字符 2 字，其余 1 字。 */
export function sliceWechatAuthor(text, maxChars = MAX_AUTHOR) {
  let out = ''
  let length = 0
  for (const char of String(text ?? '')) {
    const codePoint = char.codePointAt(0)
    const weight = codePoint > 0xffff ? 2 : codePoint <= 0x7e ? 0.5 : 1
    if (length + weight > maxChars) break
    out += char
    length += weight
  }
  return out
}

/**
 * 派生草稿推送与转发卡片共用的摘要文本：
 * 优先使用 article.summary；为空时跳过标题、图片、代码块等非正文块，取第一段普通正文（para）纯文本。
 * @param {object} article
 * @param {number} [maxChars=MAX_DIGEST]
 * @returns {{ text: string, fallback: boolean }}
 */
export function deriveDigest(article, maxChars = MAX_DIGEST) {
  const direct = collapseSpace(unescapeMarkdown(article?.summary))
  if (direct) return { text: sliceUtf16Safe(direct, maxChars), fallback: false }
  for (const block of article?.blocks ?? []) {
    const raw = typeof block?.text === 'string' ? block.text : ''
    if (!raw.trim()) continue
    const kind = block.kind ?? blockKind(raw)
    if (kind !== 'para') continue
    const text = collapseSpace(plainOf(raw))
    if (text) return { text: sliceUtf16Safe(text, maxChars), fallback: true }
  }
  return { text: '', fallback: true }
}

/** 派生推送到公众号草稿箱与预览卡片的纯文本标题（清除 Markdown 反斜杠转义，如 \+ → +）。 */
export function deriveDraftTitle(article, fallback = '未命名') {
  const cleaned = collapseSpace(cleanDisplayTitle(article?.title ?? ''))
  return cleaned || fallback
}

/**
 * 选这篇稿子要推送/预览的封面图：
 * 优先用户「设为当前封面」选中的 article.cover，没有再回退到最新一批非空 coverRuns 的最后一张；都没有返回 null。
 */
export function latestCover(article) {
  if (article?.cover?.id) return { id: article.cover.id, format: article.cover.format ?? 'png' }
  const runs = (article?.coverRuns ?? []).filter(run => run.images?.length)
  if (!runs.length) return null
  const run = runs.at(-1)
  return { id: run.images.at(-1).id, format: run.format ?? 'png' }
}

// 1:1 次条/转发给好友方图的裁切焦点（0=最左/顶，0.5=居中，1=最右/底）
export const DEFAULT_COVER_SQUARE_FOCUS = 0.5
export const COVER_SQUARE_PRESETS = Object.freeze([
  { id: 'left', label: '靠左', value: 0 },
  { id: 'center', label: '居中', value: 0.5 },
  { id: 'right', label: '靠右', value: 1 },
])

export function normalizeCoverSquareFocus(value) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return DEFAULT_COVER_SQUARE_FOCUS
  const clamped = Math.min(1, Math.max(0, n))
  return Math.round(clamped * 10000) / 10000
}

export function coverSquareFocusOf(article) {
  return normalizeCoverSquareFocus(article?.coverSquareFocus)
}

export function coverSquareObjectPosition(focus) {
  const pct = (normalizeCoverSquareFocus(focus) * 100).toFixed(2).replace(/\.?0+$/, '')
  return `${pct}% ${pct}%`
}

export function coverSquareFocusLabel(focus) {
  const f = normalizeCoverSquareFocus(focus)
  if (f <= 0.08) return '靠左'
  if (f >= 0.92) return '靠右'
  if (Math.abs(f - 0.5) <= 0.04) return '居中'
  return `${Math.round(f * 100)}%`
}

function formatCropCoord(value) {
  const clamped = Math.min(1, Math.max(0, value))
  const fixed = clamped.toFixed(6).replace(/\.?0+$/, '')
  return fixed === '-0' ? '0' : fixed
}

/**
 * 计算微信草稿箱 draft/add 接口的 pic_crop_1_1 归一化坐标（X1_Y1_X2_Y2，严格 1:1 比例，最多 6 位小数）。
 * @param {number} width 原图宽（px）
 * @param {number} height 原图高（px）
 * @param {number} [focus=0.5] 0..1 裁切焦点
 * @returns {string | null}
 */
export function computeWechatCrop1x1(width, height, focus = DEFAULT_COVER_SQUARE_FOCUS) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const f = normalizeCoverSquareFocus(focus)
  if (width > height) {
    const span = height / width
    const x1 = (1 - span) * f
    const x2 = x1 + span
    return `${formatCropCoord(x1)}_0_${formatCropCoord(x2)}_1`
  }
  if (height > width) {
    const span = width / height
    const y1 = (1 - span) * f
    const y2 = y1 + span
    return `0_${formatCropCoord(y1)}_1_${formatCropCoord(y2)}`
  }
  return '0_0_1_1'
}

// Pure copy/state model for the layout-preview right panel (no React).
import { deriveCustomTheme, normalizeHex } from '../src/custom-theme.js'

export function reviewSummary(review) {
  if (!review) return { text: '自查 · 排版好后再看', dot: false, expandable: false, gate: false }
  const before = review.before.length
  const suggest = before + review.videos.length
  if (suggest) return { text: `自查 · ${suggest} 处建议先看`, dot: true, expandable: true, gate: before > 0 }
  if (review.notes.length) return { text: `自查 · ${review.notes.length} 条排版提示`, dot: false, expandable: true, gate: false }
  return { text: '自查 · 没有要处理的', dot: false, expandable: false, gate: false }
}

export function bannerStatus({ style, ready, warnings = [], making, failed }) {
  if (style === 'none') return { text: '', action: null }
  if (making) return { text: '正在生成横幅…', action: null }
  if (failed) return { text: '横幅没做出来', bad: true, action: '重新生成' }
  if (ready && warnings.length) return { text: `有 ${warnings.length} 处字数提醒`, title: warnings.join('\n'), action: '重新生成' }
  if (ready) return { text: '已生成', action: '重新生成' }
  return { text: '待生成', action: '生成' }
}

export function subtitleStatus({ total, withSubtitle = 0, generating }) {
  if (!total) return null
  if (generating) return { text: '正在生成…', action: null }
  if (!withSubtitle) return { text: `${total} 个小节，还没有副标题`, action: '生成' }
  if (withSubtitle < total) return { text: `${withSubtitle} / ${total} 节有副标题`, action: '补全' }
  return { text: `${total} 节都有副标题`, action: '重生成' }
}

// pending: null | { kind, fallback }. Gated requests wait for confirm; collapse drops them.
export function nextPending(pending, event) {
  if (event.type === 'request') {
    const action = { kind: event.kind, fallback: event.fallback }
    return event.gate ? { pending: action, run: null } : { pending: null, run: action }
  }
  if (event.type === 'confirm') return { pending: null, run: pending }
  return { pending: null, run: null }
}

export function sectionSubtitleStats(article) {
  if (article?.sectionSubtitles && typeof article.sectionSubtitles.total === 'number') {
    return article.sectionSubtitles
  }
  let total = 0
  let withSubtitle = 0
  for (const block of article?.blocks ?? []) {
    const line = String(block?.text ?? '').trim()
    if (!line || line.includes('\n') || !/^##[ \t]+\S/.test(line)) continue
    total += 1
    const rest = line.replace(/^##[ \t]+/, '')
    const pipe = rest.indexOf('|')
    if (pipe !== -1 && rest.slice(pipe + 1).trim()) withSubtitle += 1
  }
  return { total, withSubtitle, missing: total - withSubtitle }
}

// 第 16 个「自定义」色点：颜色只从已存原色推导（加深后的 main），没存过就画「+」圆
export function customSwatch(info, savedColor) {
  const hex = normalizeHex(savedColor)
  const derived = hex ? deriveCustomTheme(hex) : null
  return { color: derived?.main ?? null, selected: info?.theme === 'custom', darkened: Boolean(derived?.darkened) }
}

// 「应用」：规范化后与已存色相同只是切过去，否则要存新色（会重排）
export function applyCustomPlan(savedColor, nextColor) {
  const saved = normalizeHex(savedColor)
  return saved && saved === normalizeHex(nextColor) ? 'switch' : 'save'
}

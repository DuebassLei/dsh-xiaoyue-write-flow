// 排版：vendor/layout 里的排版引擎（移植自 DuebassLei/wechat-article-skills 的 layout.py / banner.py，输出逐字节一致）。
// 产物是一个自带风格、配色切换和复制按钮的完整 HTML 页面，前端放进 iframe 里用。
import { SVG_CARD_KINDS } from './svg-card-catalog.js'
import * as engine from '../vendor/layout/layout.js'
import * as bannerEngine from '../vendor/layout/banner.js'
import { deriveCustomTheme, normalizeHex } from './custom-theme.js'
import { END_MARK_STYLES, END_MARK_STYLE_IDS, normalizeEndMark } from './end-mark.js'
import { IMAGE_FRAME_STYLES, IMAGE_FRAME_STYLE_IDS, normalizeImageFrame } from './image-frame.js'

export { END_MARK_STYLES, END_MARK_STYLE_IDS, normalizeEndMark, IMAGE_FRAME_STYLES, IMAGE_FRAME_STYLE_IDS, normalizeImageFrame }

export const STYLES = ['min', 'std', 'mag', 'geek', 'bold', 'neo', 'note', 'zen', 'bento', 'dark', 'muse', 'swiss', 'press', 'song', 'noir']
export const THEMES = ['orange', 'blue', 'teal', 'ink', 'navy', 'violet', 'rose', 'amber', 'morandi', 'forest', 'petrol', 'mist', 'matcha', 'cocoa', 'dusty']
// 显示名与 vendor/layout/layout.js 的 STYLES/THEMES 保持一致，复盘对比块用
export const STYLE_NAMES = { min: '极简', std: '标准', mag: '杂志', geek: '极客', bold: '醒目', neo: '质感', note: '手账', zen: '雅致', bento: '卡片', dark: '暗夜', muse: '画廊', swiss: '瑞士', press: '报刊', song: '宋韵', noir: '黑金' }
export const THEME_NAMES = { orange: '品牌橙', blue: '科技蓝', teal: '薄荷绿', ink: '墨黑', navy: '藏青金', violet: '葡萄紫', rose: '胭脂红', amber: '琥珀', morandi: '莫兰迪', forest: '松柏金', petrol: '孔雀青', mist: '雾霾蓝', matcha: '橄榄绿', cocoa: '可可棕', dusty: '豆沙粉', custom: '自定义' }

export function resolveLayoutPreferences(settings = {}, article = {}) {
  const preferred = article.layoutPreferences ?? {}
  const color = normalizeHex(preferred.color)
  const fallback = THEMES.includes(settings.theme) ? settings.theme : 'orange'
  return {
    style: STYLES.includes(preferred.style) ? preferred.style : STYLES.includes(settings.style) ? settings.style : 'std',
    theme: THEMES.includes(preferred.theme) ? preferred.theme : preferred.theme === 'custom' && color ? 'custom' : fallback,
    color,
  }
}

// 某个配色的五色；自定义时由原色推导。
export function themeColors({ theme, color } = {}) {
  const hex = normalizeHex(color)
  const { main, soft, tint, line, mark } = theme === 'custom' && hex ? deriveCustomTheme(hex) : engine.THEMES[THEMES.includes(theme) ? theme : 'orange']
  return { main, soft, tint, line, mark }
}

// 引擎入口的配色参数：合法颜色一律带上（页面里可切到自定义），custom 只在颜色合法时放行。
function themeArgs(theme, color) {
  const customColor = normalizeHex(color)
  return {
    theme: THEMES.includes(theme) || (theme === 'custom' && customColor) ? theme : undefined,
    ...(customColor ? { customColor } : {}),
  }
}

const jsonCopy = value => JSON.parse(JSON.stringify(value))

/**
 * 把 Markdown 排成公众号版式页面。
 * @param {string} markdown - 文章 Markdown。
 * @param {{style?: string, theme?: string, banner?: object, followCard?: boolean, brand?: {author?: string, slogan?: string}}} [options] - 默认风格和配色（不合法的值忽略），横幅规格（没有就不画横幅）。
 * @returns {Promise<{html: string, report: string}>} 页面和排版引擎的自查报告。
 */
export async function renderLayout(markdown, { style, theme, color, banner, followCard = false, endMark, imageFrame, brand, studioOptions } = {}) {
  const { html, report } = engine.renderPage(String(markdown), {
    tapCards: true,
    outro: followCard ? 'true' : 'false',
    endMark: endMark !== undefined ? normalizeEndMark(endMark, 'none') : undefined,
    imageFrame: imageFrame !== undefined ? normalizeImageFrame(imageFrame, 'default') : undefined,
    brandAuthor: brand?.author || undefined,
    brandSlogan: brand?.slogan || undefined,
    studioOptions: studioOptions ? jsonCopy(studioOptions) : undefined,
    banner: banner ? jsonCopy(banner) : undefined,
    style: STYLES.includes(style) ? style : undefined,
    ...themeArgs(theme, color),
  })
  return { html, report: report.trim() }
}

/**
 * 渲染可直接推送到微信公众号草稿箱的正文 HTML 片段（不含预览页壳子）。
 */
export async function renderWechatHtml(markdown, { style, theme, color, banner, followCard = false, endMark, imageFrame, brand, avatarUrl, name = '' } = {}) {
  return engine.renderFragment(String(markdown), {
    tapCards: true,
    outro: followCard ? 'true' : 'false',
    endMark: endMark !== undefined ? normalizeEndMark(endMark, 'none') : undefined,
    imageFrame: imageFrame !== undefined ? normalizeImageFrame(imageFrame, 'default') : undefined,
    brandAuthor: brand?.author || undefined,
    brandSlogan: brand?.slogan || undefined,
    avatarUrl: avatarUrl || '',
    banner: banner ? jsonCopy(banner) : undefined,
    style: STYLES.includes(style) ? style : undefined,
    ...themeArgs(theme, color),
    name,
  })
}

export { SVG_CARD_KINDS }
const SVG_ELEMENTS = new Set(['section', 'svg', 'g', 'rect', 'circle', 'line', 'path', 'text', 'animate', 'animateTransform', 'set'])
const SVG_ATTRIBUTES = new Set([
  'xmlns', 'viewBox', 'width', 'height', 'style', 'opacity', 'x', 'y', 'rx', 'ry', 'fill', 'stroke',
  'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'font-size',
  'font-weight', 'font-family', 'text-anchor', 'cx', 'cy', 'r', 'x1', 'x2', 'y1', 'y2', 'd', 'transform',
  'attributeName', 'values', 'keyTimes', 'calcMode', 'keySplines', 'dur', 'repeatCount', 'begin', 'from', 'to', 'type', 'by', 'restart',
])

export function assertSvgCardFragment(html) {
  const source = String(html ?? '')
  if (!source || source.length > 500_000 || (source.match(/<svg\b/g) ?? []).length !== 1 || (source.match(/<\/svg>/g) ?? []).length !== 1) {
    throw Object.assign(new Error('单卡渲染没有返回唯一 SVG。'), { status: 422 })
  }
  if (/<(?:script|style|foreignObject|iframe|image|use|clipPath)\b|Gradient|\son\w+\s*=|(?:href|src)\s*=|url\s*\(|@import/i.test(source)) {
    throw Object.assign(new Error('单卡渲染包含脚本、外部引用或不支持的元素。'), { status: 422 })
  }
  for (const match of source.matchAll(/<\/?([A-Za-z][\w-]*)[^>]*>/g)) {
    const [tag, element] = match
    if (!SVG_ELEMENTS.has(element)) throw Object.assign(new Error(`单卡渲染包含不支持的元素：${element}`), { status: 422 })
    for (const attr of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=/g)) {
      if (!SVG_ATTRIBUTES.has(attr[1])) throw Object.assign(new Error(`单卡渲染包含不支持的属性：${attr[1]}`), { status: 422 })
    }
  }
  if (!/<(?:animate|animateTransform|set)\b/.test(source)) {
    throw Object.assign(new Error('卡片格式无法渲染成动画，请检查条目和分隔符。'), { status: 422 })
  }
  return source
}

export async function renderSvgCard(card, { style = 'std', theme = 'orange', color } = {}) {
  if (!SVG_CARD_KINDS.includes(card?.kind) || typeof card.title !== 'string' || !Array.isArray(card.lines) || card.lines.some(line => typeof line !== 'string')) {
    throw Object.assign(new Error('卡片类型或内容格式无效。'), { status: 400 })
  }
  const safeStyle = STYLES.includes(style) ? style : 'std'
  const customColor = normalizeHex(color)
  const safeTheme = THEMES.includes(theme) || (theme === 'custom' && customColor) ? theme : 'orange'
  const result = engine.renderSvgCard(card.kind, card.title, card.lines, { style: safeStyle, theme: safeTheme, tapCards: true, ...(customColor ? { customColor } : {}) })
  if (!String(result.html).includes('<svg')) {
    throw Object.assign(new Error(`卡片格式无法渲染：${result.warnings.join('；') || '请检查条目和分隔符'}`), { status: 422 })
  }
  return { html: assertSvgCardFragment(result.html), report: result.warnings.join('\n') }
}

const PROMPT_FENCE_LANGS = new Set(['prompt', 'promptbox', 'promptmin', 'text', 'txt', 'plain', 'plaintext', ''])
const SHELL_FENCE_LANGS = new Set(['bash', 'sh', 'shell'])
const SHELL_LINE_RE = /^\s*(?:#|[$>]\s|(?:npm|npx|node|git|cd|ls|mkdir|rm|cp|mv|curl|wget|export|dsh|pip|pip3|pyt\w*|uv|brew|docker|cat|echo|chmod|sudo|sh)\b)/i
const UNESCAPE_MD_RE = /\\([\\`*_{}[\]()#+\-.!])/g

function isChineseNaturalLanguagePrompt(lines) {
  const joined = lines.join('\n')
  const nonWs = joined.replace(/\s+/g, '')
  if (!nonWs.length) return false
  const cjkCount = (nonWs.match(/[\u4e00-\u9fff]/g) || []).length
  if (cjkCount < 6) return false
  if (cjkCount / nonWs.length < 0.15) return false
  const nonEmptyLines = lines.map(l => l.trim()).filter(Boolean)
  if (!nonEmptyLines.length) return false
  const shellLines = nonEmptyLines.filter(l => SHELL_LINE_RE.test(l)).length
  return shellLines / nonEmptyLines.length < 0.5
}

function cleanOutsideFence(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map(line => {
      const unescaped = line.replace(UNESCAPE_MD_RE, '$1')
      const trimmed = unescaped.trim()
      if (/^(-{3,}|\*{3,})\s*$/.test(trimmed)) return ''
      if (/^\[(?:图|动图|截图|可补|可选|视频|GIF)[：:][^\]]*\]\s*$/i.test(trimmed)) return ''
      if (/^【(?:待补|可补)[：:][^】]*】\s*$/.test(trimmed)) return ''
      return unescaped.replace(/[，,]?【(?:待补|可补)[：:][^】]*】/g, '')
    })
    .join('\n')
}

function preprocessForDetection(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '').split('\n')
  const parts = []
  let prose = []
  let fence = null
  let fenceMark = ''
  let fenceLang = ''
  let fenceBuf = []
  const flushProse = () => {
    if (!prose.length) return
    parts.push(cleanOutsideFence(prose.join('\n')))
    prose = []
  }
  for (const line of lines) {
    const trimmed = line.trim()
    if (!fence) {
      const open = /^(```+|~~~+)\s*(.*)$/.exec(trimmed)
      if (open) {
        flushProse()
        fence = open[1][0]
        fenceMark = open[1]
        fenceLang = (open[2] || '').trim().toLowerCase().split(/\s+/)[0] || ''
        fenceBuf = []
        continue
      }
      prose.push(line)
      continue
    }
    if (trimmed.startsWith(fenceMark) && /^[`~]+\s*$/.test(trimmed)) {
      const keepAsPrompt = PROMPT_FENCE_LANGS.has(fenceLang)
        || (SHELL_FENCE_LANGS.has(fenceLang) && isChineseNaturalLanguagePrompt(fenceBuf))
      if (keepAsPrompt) {
        parts.push(`${fenceMark}prompt\n${fenceBuf.join('\n')}\n${fenceMark}`)
      } else {
        parts.push(`${fenceMark}${fenceLang || 'code'}\n${fenceBuf.join('\n')}\n${fenceMark}`)
      }
      fence = null
      fenceMark = ''
      fenceLang = ''
      fenceBuf = []
      continue
    }
    fenceBuf.push(line)
  }
  flushProse()
  if (fence) parts.push(`${fenceMark}${fenceLang}\n${fenceBuf.join('\n')}`)
  return parts.join('\n')
}

/**
 * 检测用纯文本：等于读者最终读到的文字，用来贴到朱雀。先在代码块外清理 HTML 注释、
 * 飞书转义符与占位行并保留中文自然语言 Prompt 代码块，再用排版引擎自带的 plainMd，
 * 最后去掉每篇都一样的固定句（它们会和正文混进同一个片段，把分数拉高）。
 * @param {string} markdown - 文章 Markdown。
 * @param {string[]} [fixedLines] - 含有这些文字的行整行去掉。
 * @returns {Promise<string>} 纯文本。
 */
export async function detectionText(markdown, fixedLines = []) {
  const prepared = preprocessForDetection(markdown)
  const plain = engine.plainMd(prepared)
  const needles = fixedLines.map(line => String(line).trim()).filter(Boolean)
  return plain.split('\n')
    .filter(line => !needles.some(needle => line.includes(needle)))
    // plainMd 留下了标题井号、二级标题的英文副标题和引用符号，读者看不到这些
    .map(line => (/^#{1,6}\s/.test(line) ? line.replace(/^#{1,6}\s+/, '').replace(/\s*\|\s*[A-Za-z0-9 &·'.-]+$/, '') : line.replace(/^>\s?/, '')))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 用横幅引擎自带的 checkSpec 检查规格：字数、数量超限、写法不对。
 * @param {object} spec - 横幅规格。
 * @returns {Promise<string[]>} 问题列表，空数组表示通过；规格坏到画不出来时也作为一条问题返回。
 */
export async function checkBanner(spec) {
  let out
  try {
    const copy = jsonCopy(spec ?? null)
    out = bannerEngine.checkSpec(copy, [bannerEngine.build(copy)])
  } catch (err) {
    out = [`规格画不出来：${err?.name ?? 'Error'}: ${err?.message ?? err}`]
  }
  return Array.isArray(out) ? out.map(String) : []
}

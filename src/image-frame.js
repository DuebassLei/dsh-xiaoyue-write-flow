// 公众号配图外框样式（Image Frame）：纯函数、无运行时依赖、100% 公众号白名单内联样式。

export const IMAGE_FRAME_STYLES = [
  {
    id: 'default',
    name: '默认',
    desc: '沿用当前排版风格自带的图片圆角、细边或柔和阴影',
  },
  {
    id: 'tab',
    name: '索引标签卡',
    desc: '用 ![短标 | 解读](url) 渲染顶部主题色凸耳与右侧说明，无短标时为纯净细边画框',
  },
  {
    id: 'window',
    name: '极简视窗',
    desc: '克制单色三点顶栏与留白标题条，图片全出血贴合；用 ![短标 | 说明](url) 自动填入顶栏',
  },
]

export const IMAGE_FRAME_STYLE_IDS = IMAGE_FRAME_STYLES.map(item => item.id)

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const MONO = "ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace"
const SANS = "-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif"
const PLAIN_ALTS = new Set(['image', 'img', '图片'])
const WARM_PAPER_STYLES = new Set(['muse', 'press', 'song'])

const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

export function normalizeImageFrame(value, fallback = 'default') {
  const clean = String(value ?? '').trim().toLowerCase()
  return IMAGE_FRAME_STYLE_IDS.includes(clean) ? clean : fallback
}

/**
 * 解析 Markdown 图片 alt 文本：
 * - `libtv | 并发 9 个视频节点` → 左凸耳 `libtv`，右/底解读 `并发 9 个视频节点`
 * - `小某书整套卡片预览图`（≤ 12 字，无竖线）→ 左凸耳显示短标，右侧留白
 * - 长句（> 12 字，无竖线）→ 左凸耳仅显序号，长句作为解读显示在右侧或底部
 * - 空值 / image / img / 图片 → 视为无图注（isPlain = true）
 */
export function parseImageFrameAlt(alt) {
  const raw = String(alt ?? '').trim()
  if (!raw || PLAIN_ALTS.has(raw.toLowerCase())) {
    return { isPlain: true, label: '', note: '' }
  }
  const sepIndex = raw.search(/[|｜]/)
  if (sepIndex !== -1) {
    const label = raw.slice(0, sepIndex).trim()
    const note = raw.slice(sepIndex + 1).trim()
    if (!label && !note) return { isPlain: true, label: '', note: '' }
    return { isPlain: false, label, note }
  }
  if (Array.from(raw).length <= 12) {
    return { isPlain: false, label: raw, note: '' }
  }
  return { isPlain: false, label: '', note: raw }
}

/**
 * 渲染「索引标签卡（Editorial Tab）」配图 HTML 片段。
 * 100% 公众号内联样式，支持全部 15 套主题色（通过 T.main 占位色或真实色）与暗夜风格。
 */
export function renderTabImageHtml({ src, alt = '', theme = {}, captionHtml } = {}) {
  const T = { ...DEFAULT_THEME, ...theme }
  const isDark = T.st === 'dark' || T.st === 'noir'
  const frameBg = isDark ? '#1C212B' : '#F4F5F7'
  const frameBorder = isDark ? '#2C3444' : '#E2E5EB'
  const tabInk = isDark ? '#E6EAF0' : '#18181B'
  const noteColor = isDark ? '#8B95A3' : '#9CA3AF'
  const safeSrc = esc(src)
  const parsed = parseImageFrameAlt(alt)

  const hasLabel = !parsed.isPlain && Boolean(parsed.label)
  const hasNote = !parsed.isPlain && Boolean(parsed.note)
  const cardWrapStyle = 'display:inline-block;max-width:100%;text-align:left;vertical-align:top;box-sizing:border-box;'
  const imgStyle = 'display:block;max-width:100%;height:auto;margin:0 auto;vertical-align:top;border-radius:7px;'

  // 没有左凸耳短标时，不强行画空凸耳或默认编号，呈现同色系纯净细边圆角画框
  if (!hasLabel) {
    const body = `<section style="background:${frameBg};border:1px solid ${frameBorder};border-radius:12px;padding:7px;box-sizing:border-box;">`
      + `<img src="${safeSrc}" style="${imgStyle}"/>`
      + `</section>`
    const card = `<section style="${cardWrapStyle}">${body}</section>`
    const bottomCap = hasNote
      ? (typeof captionHtml === 'function'
          ? captionHtml(parsed.note)
          : `<p style="margin:10px 0 0;font-size:12.5px;color:${noteColor};text-align:center;line-height:1.6;">${esc(parsed.note)}</p>`)
      : ''
    return `<section data-image-frame="tab" style="margin:26px 0;text-align:center;">${card}${bottomCap}</section>`
  }

  const noteInline = hasNote && Array.from(parsed.note).length <= 22
  const noteBelow = hasNote && !noteInline

  const tabHtml = `<span style="display:inline-block;flex-shrink:0;position:relative;top:1px;z-index:2;background:${frameBg};border:1px solid ${frameBorder};border-bottom:0;border-top:2.5px solid ${T.main};border-radius:9px 9px 0 0;padding:5px 13px 6px 12px;font-family:${MONO};font-size:12px;font-weight:700;line-height:1.2;color:${tabInk};box-sizing:border-box;">`
    + esc(parsed.label)
    + `</span>`

  const sideNoteHtml = noteInline
    ? `<span style="font-size:11.5px;line-height:1.4;color:${noteColor};padding-bottom:6px;text-align:right;overflow-wrap:anywhere;">${esc(parsed.note)}</span>`
    : ''

  const topRow = `<section style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding-right:4px;">${tabHtml}${sideNoteHtml}</section>`
  const body = `<section style="background:${frameBg};border:1px solid ${frameBorder};border-radius:0 12px 12px 12px;padding:7px;box-sizing:border-box;">`
    + `<img src="${safeSrc}" style="${imgStyle}"/>`
    + `</section>`
  const card = `<section style="${cardWrapStyle}">${topRow}${body}</section>`

  const bottomCap = noteBelow
    ? (typeof captionHtml === 'function'
        ? captionHtml(parsed.note)
        : `<p style="margin:10px 0 0;font-size:12.5px;color:${noteColor};text-align:center;line-height:1.6;">${esc(parsed.note)}</p>`)
    : ''

  return `<section data-image-frame="tab" style="margin:26px 0;text-align:center;">${card}${bottomCap}</section>`
}

function windowPalette(style) {
  if (style === 'dark') {
    return {
      shellBg: '#161B23',
      shellBorder: '#2A3240',
      shellShadow: '0 14px 36px rgba(0,0,0,0.42),0 1px 2px rgba(0,0,0,0.3)',
      barBg: 'linear-gradient(180deg,#1F2531 0%,#191F29 100%)',
      barDivider: '#2A3240',
      barHighlight: 'inset 0 1px 0 rgba(255,255,255,0.05)',
      dots: ['#E2E8F0', '#64748B', '#384152'],
      pillBg: '#12171F',
      pillBorder: '#28303E',
      pillShadow: 'inset 0 1px 2px rgba(0,0,0,0.22)',
      labelColor: '#CBD5E1',
      sepColor: '#475569',
      noteColor: '#8B95A3',
      captionColor: '#8B95A3',
    }
  }
  if (style === 'noir') {
    return {
      shellBg: '#191715',
      shellBorder: '#2E2A25',
      shellShadow: '0 14px 36px rgba(0,0,0,0.48),0 1px 2px rgba(0,0,0,0.34)',
      barBg: 'linear-gradient(180deg,#23201D 0%,#1B1916 100%)',
      barDivider: '#2E2A25',
      barHighlight: 'inset 0 1px 0 rgba(255,255,255,0.04)',
      dots: ['#C8B08A', '#6E655A', '#3D3832'],
      pillBg: '#141210',
      pillBorder: '#2A2622',
      pillShadow: 'inset 0 1px 2px rgba(0,0,0,0.26)',
      labelColor: '#E6E0D6',
      sepColor: '#5C5449',
      noteColor: '#9C9488',
      captionColor: '#A0998E',
    }
  }
  if (WARM_PAPER_STYLES.has(style)) {
    return {
      shellBg: '#F4F1EA',
      shellBorder: '#DFD9CD',
      shellShadow: '0 12px 32px rgba(28,25,23,0.06),0 1px 2px rgba(28,25,23,0.04)',
      barBg: 'linear-gradient(180deg,#F7F4EE 0%,#EFECE4 100%)',
      barDivider: '#E3DDD1',
      barHighlight: 'inset 0 1px 0 rgba(255,255,255,0.85)',
      dots: ['#25221E', '#A49D91', '#D0C9BC'],
      pillBg: '#FDFCFA',
      pillBorder: '#E7E1D5',
      pillShadow: '0 1px 2px rgba(28,25,23,0.025)',
      labelColor: '#4A453E',
      sepColor: '#B5AEA2',
      noteColor: '#827B70',
      captionColor: '#7A7368',
    }
  }
  return {
    shellBg: '#F3F5F8',
    shellBorder: '#E1E5EC',
    shellShadow: '0 12px 32px rgba(15,23,42,0.06),0 1px 2px rgba(15,23,42,0.04)',
    barBg: 'linear-gradient(180deg,#F8F9FB 0%,#F1F3F6 100%)',
    barDivider: '#E5E8EF',
    barHighlight: 'inset 0 1px 0 rgba(255,255,255,0.9)',
    dots: ['#1F242D', '#A6AEBA', '#D5DBE4'],
    pillBg: '#FFFFFF',
    pillBorder: '#E6E9F0',
    pillShadow: '0 1px 2px rgba(15,23,42,0.025)',
    labelColor: '#4B5563',
    sepColor: '#B4BCC8',
    noteColor: '#858E9B',
    captionColor: '#8B95A3',
  }
}

function windowDotsSvg([c1, c2, c3]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 8" width="30" height="7" style="display:block;flex-shrink:0;overflow:visible;">`
    + `<circle cx="4" cy="4" r="3.4" fill="${c1}"/>`
    + `<circle cx="16" cy="4" r="3.4" fill="${c2}"/>`
    + `<circle cx="28" cy="4" r="3.4" fill="${c3}"/>`
    + `</svg>`
}

/**
 * 渲染「极简视窗（Editorial Window）」配图 HTML 片段。
 * 建筑级单色三点顶栏 + 留白地址条 + 全出血无冗余内边距图像视口，100% 公众号内联样式与 SVG。
 */
export function renderWindowImageHtml({ src, alt = '', theme = {}, captionHtml } = {}) {
  const T = { ...DEFAULT_THEME, ...theme }
  const pal = windowPalette(T.st)
  const safeSrc = esc(src)
  const parsed = parseImageFrameAlt(alt)

  const hasLabel = !parsed.isPlain && Boolean(parsed.label)
  const hasNote = !parsed.isPlain && Boolean(parsed.note)

  // 地址条内保持单行清爽：短说明并入顶栏（label · note），长说明自动落到底部图注
  let pillInner = '&#8203;'
  let bottomNote = ''

  if (hasLabel && hasNote) {
    if (Array.from(parsed.note).length <= 24) {
      pillInner = `<span style="color:${pal.labelColor};font-weight:500;">${esc(parsed.label)}</span>`
        + `<span style="color:${pal.sepColor};margin:0 5px;">·</span>`
        + `<span style="color:${pal.noteColor};font-weight:400;">${esc(parsed.note)}</span>`
    } else {
      pillInner = `<span style="color:${pal.labelColor};font-weight:500;">${esc(parsed.label)}</span>`
      bottomNote = parsed.note
    }
  } else if (hasLabel) {
    pillInner = `<span style="color:${pal.labelColor};font-weight:500;">${esc(parsed.label)}</span>`
  } else if (hasNote) {
    if (Array.from(parsed.note).length <= 28) {
      pillInner = `<span style="color:${pal.noteColor};font-weight:400;">${esc(parsed.note)}</span>`
    } else {
      bottomNote = parsed.note
    }
  }

  const barHtml = `<section style="display:flex;align-items:center;gap:8px;padding:4px 10px;background:${pal.barBg};border-bottom:1px solid ${pal.barDivider};box-shadow:${pal.barHighlight};box-sizing:border-box;">`
    + windowDotsSvg(pal.dots)
    + `<section style="flex:1;min-width:0;max-width:82%;background:${pal.pillBg};border:1px solid ${pal.pillBorder};border-radius:4px;padding:1px 8px;box-shadow:${pal.pillShadow};font-family:${SANS};font-size:12px;line-height:1.3;letter-spacing:0.2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box;">${pillInner}</section>`
    + `</section>`

  const imgStyle = 'display:block;max-width:100%;height:auto;margin:0 auto;vertical-align:top;'
  const viewportHtml = `<section style="line-height:0;font-size:0;overflow:hidden;"><img src="${safeSrc}" style="${imgStyle}"/></section>`

  const shellStyle = `display:inline-block;max-width:100%;text-align:left;vertical-align:top;background:${pal.shellBg};border:1px solid ${pal.shellBorder};border-radius:9px;overflow:hidden;box-shadow:${pal.shellShadow};box-sizing:border-box;`
  const card = `<section style="${shellStyle}">${barHtml}${viewportHtml}</section>`

  const bottomCap = bottomNote
    ? (typeof captionHtml === 'function'
        ? captionHtml(bottomNote)
        : `<p style="margin:10px 0 0;font-size:12.5px;color:${pal.captionColor};text-align:center;line-height:1.6;">${esc(bottomNote)}</p>`)
    : ''

  return `<section data-image-frame="window" style="margin:26px 0;text-align:center;">${card}${bottomCap}</section>`
}

export function renderImageFrameHtml({ frame = 'default', src, alt = '', theme = {}, captionHtml } = {}) {
  const mode = normalizeImageFrame(frame, 'default')
  if (mode === 'tab') return renderTabImageHtml({ src, alt, theme, captionHtml })
  if (mode === 'window') return renderWindowImageHtml({ src, alt, theme, captionHtml })
  return ''
}

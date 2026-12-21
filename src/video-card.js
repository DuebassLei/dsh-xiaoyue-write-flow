// 公众号视频装裱卡（```video 代码块）：纯函数、无运行时依赖、100% 公众号白名单内联样式与 SVG。

export const VIDEO_CARD_STYLES = [
  {
    id: 'cinema',
    name: '原色钛金属',
    en: 'TITANIUM',
    tag: '实拍 · 短片 · 硬件质感',
    desc: '暖香槟钛金属阳极氧化渐变外框、精雕微刻度与同心圆角，适合短片、实拍与 AI 影像展示',
  },
  {
    id: 'editorial',
    name: '典藏白页',
    en: 'GALLERY',
    tag: '深度长文 · Newsroom',
    desc: 'Apple Newsroom 式标题前置导读与极净纯白留白画框，适合深度长文、专栏与评测',
  },
  {
    id: 'studio',
    name: '悬浮视窗',
    en: 'AIR',
    tag: '软件录屏 · Bento 演示',
    desc: 'Apple 官网 Bento 柔雾托盘嵌套全出血纯白浮卡，轻盈通透，适合软件录屏、工具与产品演示',
  },
  {
    id: 'monitor',
    name: '导演监视器',
    en: 'MONITOR',
    tag: '动态电平 · 摄影监视器',
    desc: '阳极氧化磨砂黑一体机身、呼吸红灯与 12 段双声道动态电平表，适合实拍与 AI 视频实测',
  },
  {
    id: 'field',
    name: '田野磁带机',
    en: 'FIELD',
    tag: '旋转磁轮 · 动态声波',
    desc: '暖砂铝壳嵌套暗墨遥测视窗、匀速旋转磁带轮与 9 段呼吸声波，纸面编辑部原创工业质感',
  },
  {
    id: 'reel',
    name: '放映暗盒',
    en: 'REEL',
    tag: '35mm 胶片 · 光学扫线',
    desc: '深墨电影暗盒配微雕胶片齿孔、双轨光学电平与流光扫描细线，适合短片与电影感样片',
  },
  {
    id: 'ticket',
    name: '月相银幕',
    en: 'LUNA',
    tag: '月相序列 · 雾蓝银灰',
    desc: '雾蓝银灰底色与五枚月相，满月随主题色变化，适合短片、音乐与影像随笔',
  },
  {
    id: 'ink',
    name: '水墨长卷',
    en: 'INK',
    tag: '宋体题签 · 山水人文',
    desc: '宋体题签、薄墨山影与一轮落日，适合旅行、人文和纪录片',
  },
  {
    id: 'blueprint',
    name: '工程蓝图',
    en: 'BLUEPRINT',
    tag: '精密标尺 · 技术演示',
    desc: '深蓝底色、制图刻度与等宽标注，适合技术拆解和产品演示',
  },
  {
    id: 'classic',
    name: '松影剧场',
    en: 'PINE',
    tag: '松绿色 · 香槟金细框',
    desc: '松绿底色、金色落日纹章与宋体片名，适合影像作品、访谈和专题短片',
  },
  {
    id: 'minimal',
    name: '极简色条',
    en: 'MINIMAL',
    tag: '哑光色条 · 瑞士分栏',
    desc: '主题色哑光竖条配瑞士式左右分栏，透明外框不挡底色，适合随笔、清单和快剪合集',
  },
]

export const VIDEO_CARD_STYLE_IDS = VIDEO_CARD_STYLES.map(s => s.id)

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const FENCE_OPEN_RE = /^\s*(?:`{3,}|~{3,})\s*video(?:\s+([a-z0-9_-]+))?[ \t]*$/i
const FENCE_CLOSE_RE = /^\s*(?:`{3,}|~{3,})\s*$/

const KEY_ALIASES = {
  style: 'style',
  风格: 'style',
  样式: 'style',
  index: 'index',
  case: 'index',
  badge: 'index',
  编号: 'index',
  期号: 'index',
  title: 'title',
  标题: 'title',
  name: 'title',
  model: 'model',
  source: 'model',
  camera: 'model',
  来源: 'model',
  设备: 'model',
  参数: 'model',
  duration: 'duration',
  time: 'duration',
  tc: 'duration',
  时长: 'duration',
  spec: 'spec',
  tag: 'spec',
  lut: 'spec',
  规格: 'spec',
  标签: 'spec',
  note: 'note',
  caption: 'note',
  desc: 'note',
  说明: 'note',
  备注: 'note',
  poster: 'poster',
  cover: 'poster',
  image: 'poster',
  封面: 'poster',
}

const SANS = "-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"
const MONO = "ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace"

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function sanitizePosterUrl(raw) {
  const value = String(raw ?? '').trim().replace(/^<(.+)>$/, '$1')
  if (!value) return ''
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch {
    return ''
  }
}

export function normalizeVideoCard(input = {}) {
  const rawStyle = String(input.style ?? '').trim().toLowerCase()
  const style = VIDEO_CARD_STYLE_IDS.includes(rawStyle) ? rawStyle : 'cinema'
  const clean = (v, max = 80) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
  return {
    style,
    index: clean(input.index, 24),
    title: clean(input.title, 60),
    model: clean(input.model, 48),
    duration: clean(input.duration, 16),
    spec: clean(input.spec, 28),
    note: clean(input.note, 140),
    poster: sanitizePosterUrl(input.poster),
  }
}

export function isVideoCardText(text) {
  const lines = String(text ?? '').trim().split(/\r?\n/)
  return lines.length >= 2 && FENCE_OPEN_RE.test(lines[0]) && FENCE_CLOSE_RE.test(lines.at(-1))
}

export function parseVideoCardLines(lines, styleArg = '') {
  const out = { style: styleArg }
  for (const rawLine of lines ?? []) {
    const line = String(rawLine ?? '').trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([^:：\s]+)\s*[:：]\s*(.*)$/.exec(line)
    if (match) {
      const key = KEY_ALIASES[match[1].trim().toLowerCase()]
      if (key) {
        out[key] = match[2].trim()
        continue
      }
    }
    if (!out.title) out.title = line
    else if (!out.note) out.note = line
  }
  return normalizeVideoCard(out)
}

export function parseVideoCardBlock(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const lines = trimmed.split(/\r?\n/)
  if (lines.length < 2) return null
  const open = FENCE_OPEN_RE.exec(lines[0])
  if (!open || !FENCE_CLOSE_RE.test(lines.at(-1))) return null
  return parseVideoCardLines(lines.slice(1, -1), open[1] ?? '')
}

export function formatVideoCardMarkdown(raw = {}) {
  const card = normalizeVideoCard(raw)
  const rows = []
  if (card.index) rows.push(`index: ${card.index}`)
  if (card.title) rows.push(`title: ${card.title}`)
  if (card.model) rows.push(`model: ${card.model}`)
  if (card.duration) rows.push(`duration: ${card.duration}`)
  if (card.spec) rows.push(`spec: ${card.spec}`)
  if (card.note) rows.push(`note: ${card.note}`)
  if (card.poster) rows.push(`poster: ${card.poster}`)
  if (!rows.length) rows.push('title: 演示视频')
  return '```video ' + card.style + '\n' + rows.join('\n') + '\n```'
}

export function formatTimecode(duration) {
  const clean = String(duration ?? '').trim().replace(/^TC\s*/i, '')
  if (!clean) return 'TC 00:00:00'
  const parts = clean.split(':').map(s => s.trim()).filter(Boolean)
  if (parts.length === 2 && parts.every(p => /^\d{1,2}$/.test(p))) {
    return `TC 00:${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`
  }
  if (parts.length === 3 && parts.every(p => /^\d{1,2}$/.test(p))) {
    return `TC ${parts.map(p => p.padStart(2, '0')).join(':')}`
  }
  return `TC ${clean}`
}

// 原色钛金属：主题色微光同心圆点
function titaniumDotSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10" style="display:block;flex-shrink:0;">`
    + `<circle cx="5" cy="5" r="4.2" fill="none" stroke="${accent}" stroke-width="1" opacity="0.42"/>`
    + `<circle cx="5" cy="5" r="2.2" fill="${accent}"/>`
    + `</svg>`
}

// 原色钛金属：激光蚀刻精密微刻度
function titaniumScaleSvg(accent, dark) {
  const rail = dark ? '#3D3E44' : '#CCC7BC'
  const endTick = dark ? '#7E808A' : '#9F9A90'
  const subTick = dark ? '#585A63' : '#B6B1A7'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="8" viewBox="0 0 28 8" style="display:block;flex-shrink:0;">`
    + `<line x1="1" y1="4" x2="27" y2="4" stroke="${rail}" stroke-width="1"/>`
    + `<line x1="1" y1="1.5" x2="1" y2="6.5" stroke="${endTick}" stroke-width="1"/>`
    + `<line x1="8" y1="2.8" x2="8" y2="5.2" stroke="${subTick}" stroke-width="1"/>`
    + `<line x1="14" y1="1" x2="14" y2="7" stroke="${accent}" stroke-width="1.2"/>`
    + `<line x1="20" y1="2.8" x2="20" y2="5.2" stroke="${subTick}" stroke-width="1"/>`
    + `<line x1="27" y1="1.5" x2="27" y2="6.5" stroke="${endTick}" stroke-width="1"/>`
    + `</svg>`
}

// 原色钛金属：Apple TV 风格微光圆形播放徽标
function playGlyphSvg(accent, dark) {
  const fill = dark ? '#2A2B30' : '#FFFFFF'
  const stroke = dark ? '#45464E' : '#D2CEC5'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 15 15" style="display:block;flex-shrink:0;">`
    + `<circle cx="7.5" cy="7.5" r="6.7" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`
    + `<polygon points="6.1,4.9 10.4,7.5 6.1,10.1" fill="${accent}"/>`
    + `</svg>`
}

// 公众号安全视频槽占位：纯单行 <p>，绝不在槽内放 <svg>（微信公众号编辑器在 <svg> 内插入视频会把 SVG 劈成上下两截残片）
function videoSlotPlaceholderHtml(card, { bg, color, pad = '56px 18px', border = '', borderBottom = '', radius = '' }) {
  const borderCss = border ? `border:1px solid ${border};` : (borderBottom ? `border-bottom:1px solid ${borderBottom};` : '')
  const radiusCss = radius ? `border-radius:${radius};` : ''
  return `<p style="margin:0;padding:${pad};text-align:center;background:${bg};${borderCss}${radiusCss}box-sizing:border-box;font-family:${SANS};font-size:12.5px;line-height:1.6;letter-spacing:0.3px;color:${color};">`
    + `▷ 删掉此行 · 点顶部「视频」插入原片`
    + `</p>`
}

function renderApertureInner(card, slotStyle, previewSlotHtml = '') {
  if (card.poster) {
    const bgCss = slotStyle?.bg ? `background:${slotStyle.bg};` : ''
    const borderCss = slotStyle?.border ? `border:1px solid ${slotStyle.border};` : (slotStyle?.borderBottom ? `border-bottom:1px solid ${slotStyle.borderBottom};` : '')
    const radiusCss = slotStyle?.radius ? `border-radius:${slotStyle.radius};overflow:hidden;` : ''
    return `<p style="margin:0;line-height:0;${bgCss}${borderCss}${radiusCss}box-sizing:border-box;"><img src="${esc(card.poster)}" style="display:block;width:100%;height:auto;vertical-align:top;"/></p>`
  }
  if (previewSlotHtml) return previewSlotHtml
  return videoSlotPlaceholderHtml(card, slotStyle)
}

// 01. 原色钛金属 · Titanium（id: cinema）
function renderTitaniumCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const shellBg = isDark
    ? 'linear-gradient(180deg,#252528 0%,#1C1C1F 56%,#161619 100%)'
    : 'linear-gradient(180deg,#F7F5F1 0%,#EFEDE8 56%,#E6E3DC 100%)'
  const shellBorder = isDark ? '#35363C' : '#D6D2C9'
  const shellShadow = isDark
    ? '0 20px 44px rgba(0,0,0,0.42),inset 0 1px 0 rgba(255,255,255,0.08)'
    : '0 18px 44px rgba(32,28,22,0.075),0 2px 6px rgba(32,28,22,0.035),inset 0 1px 0 rgba(255,255,255,0.92)'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const muted = isDark ? '#A1A1A6' : '#6E6B64'
  const dotSep = isDark ? '#54555E' : '#BDB8AE'
  const chipBg = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.88)'
  const chipBorder = isDark ? '#3B3C44' : '#DCD8CF'
  const chipInk = isDark ? '#D1D1D6' : '#4A4741'
  const wellBorder = isDark ? '#34353C' : '#DDD9D0'
  const slotBg = isDark
    ? 'linear-gradient(180deg,#151518 0%,#101013 100%)'
    : 'linear-gradient(180deg,#FFFFFF 0%,#F9F8F5 100%)'
  const slotInk = isDark ? '#8E8E93' : '#848078'
  const slotName = card.title || card.index || '原色钛金属视频框'

  const topLeftParts = [
    card.index ? `<span style="font-family:${MONO};font-size:10.5px;font-weight:700;letter-spacing:1.4px;color:${ink};line-height:1;">${esc(card.index)}</span>` : '',
    card.model ? `<span style="font-family:${MONO};font-size:10px;font-weight:500;letter-spacing:0.8px;color:${muted};line-height:1;">${esc(card.model)}</span>` : '',
  ].filter(Boolean)

  const topMeta = topLeftParts.length
    ? topLeftParts.join(`<span style="color:${dotSep};font-size:10px;">·</span>`)
    : `<span style="font-family:${MONO};font-size:10px;font-weight:600;letter-spacing:1.4px;color:${muted};line-height:1;">TITANIUM · VIDEO</span>`

  const topRight = `<section style="display:inline-flex;align-items:center;gap:8px;flex-shrink:0;">`
    + titaniumScaleSvg(T.main, isDark)
    + (card.spec
      ? `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${chipBg};border:1px solid ${chipBorder};box-shadow:0 1px 2px rgba(24,20,16,${isDark ? '0.2' : '0.04'});font-family:${MONO};font-size:9.5px;font-weight:600;letter-spacing:1px;color:${chipInk};line-height:1.2;">${esc(card.spec)}</span>`
      : '')
    + `</section>`

  const hasFooterTitle = Boolean(card.title || card.duration)
  const footerTitleHtml = hasFooterTitle
    ? `<section style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:8px 8px 0;">`
      + (card.title
        ? `<span style="font-family:${SANS};font-size:15.5px;font-weight:600;letter-spacing:-0.015em;color:${ink};line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
        : `<span style="font-size:12px;">&#8203;</span>`)
      + (card.duration
        ? `<section style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">${playGlyphSvg(T.main, isDark)}<span style="font-family:${MONO};font-size:11px;font-weight:600;letter-spacing:0.8px;color:${chipInk};">${esc(card.duration)}</span></section>`
        : '')
      + `</section>`
    : ''

  const noteHtml = card.note
    ? `<p style="margin:${hasFooterTitle ? '6px' : '10px'} 8px 0;font-family:${SANS};font-size:12.5px;line-height:1.65;color:${muted};text-align:left;">${esc(card.note)}</p>`
    : ''

  const bottomPad = (hasFooterTitle || card.note) ? '14px' : '10px'

  return `<section style="margin:26px 0;border-radius:20px;padding:10px 10px ${bottomPad};background:${shellBg};border:1px solid ${shellBorder};box-shadow:${shellShadow};">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 8px 11px;">`
    + `<section style="display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap;">${titaniumDotSvg(T.main)}${topMeta}</section>`
    + topRight
    + `</section>`
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:10px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: slotInk, pad: '56px 18px', border: wellBorder, radius: '10px' }, previewSlotHtml)
    + `</section>`
    + footerTitleHtml
    + noteHtml
    + `</section>`
}

// 02. 典藏白页 · Gallery（id: editorial）— Apple Newsroom 标题前置导读构图
function renderGalleryCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const cardBg = isDark ? '#1C1C1E' : '#FFFFFF'
  const cardBorder = isDark ? '#2C2C2E' : '#EAEAEF'
  const cardShadow = isDark
    ? '0 18px 42px rgba(0,0,0,0.42),0 1px 3px rgba(0,0,0,0.24)'
    : '0 16px 42px rgba(0,0,0,0.048),0 1px 3px rgba(0,0,0,0.025)'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const subInk = isDark ? '#A1A1A6' : '#6E6E73'
  const metaInk = isDark ? '#8E8E93' : '#86868B'
  const durInk = isDark ? '#D1D1D6' : '#515154'
  const wellBg = isDark ? '#141416' : '#F5F5F7'
  const wellBorder = isDark ? '#2C2C2E' : '#ECECF1'
  const slotName = card.title || card.index || '典藏白页视频框'

  const eyebrowLabel = card.index || ''
  const eyebrowHtml = eyebrowLabel
    ? `<section style="display:flex;align-items:center;gap:8px;margin-bottom:${card.title || card.note ? '7px' : '0'};">`
      + `<span style="display:inline-block;width:16px;height:2px;border-radius:99px;background:${T.main};flex-shrink:0;"></span>`
      + `<span style="font-family:${MONO};font-size:10px;font-weight:700;letter-spacing:1.6px;color:${T.main};line-height:1;">${esc(eyebrowLabel)}</span>`
      + `</section>`
    : ''

  const titleHtml = card.title
    ? `<p style="margin:0;font-family:${SANS};font-size:19px;font-weight:700;letter-spacing:-0.025em;color:${ink};line-height:1.3;overflow-wrap:anywhere;">${esc(card.title)}</p>`
    : ''

  const leadNoteHtml = card.note
    ? `<p style="margin:${card.title ? '6px' : '0'} 0 0;font-family:${SANS};font-size:13px;line-height:1.65;color:${subInk};text-align:left;">${esc(card.note)}</p>`
    : ''

  const hasLead = Boolean(eyebrowHtml || titleHtml || leadNoteHtml)
  const leadBlockHtml = hasLead
    ? `<section style="padding:0 2px 16px;">${eyebrowHtml}${titleHtml}${leadNoteHtml}</section>`
    : ''

  const colophonLeft = [card.model, card.spec].filter(Boolean).join(' · ')
  const hasColophon = Boolean(colophonLeft || card.duration)
  const colophonHtml = hasColophon
    ? `<section style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 2px 0;">`
      + (colophonLeft
        ? `<span style="font-family:${MONO};font-size:10px;letter-spacing:0.9px;color:${metaInk};">${esc(colophonLeft)}</span>`
        : `<span style="font-size:10px;">&#8203;</span>`)
      + (card.duration
        ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10.5px;font-weight:600;letter-spacing:0.8px;color:${durInk};">${esc(card.duration)}</span>`
        : '')
      + `</section>`
    : ''

  return `<section style="margin:26px 0;border-radius:16px;padding:22px 22px ${hasColophon ? '18px' : '22px'};background:${cardBg};border:1px solid ${cardBorder};box-shadow:${cardShadow};">`
    + leadBlockHtml
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:10px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: wellBg, color: metaInk, pad: '58px 18px', border: wellBorder, radius: '10px' }, previewSlotHtml)
    + `</section>`
    + colophonHtml
    + `</section>`
}

// 03. 悬浮视窗 · Air（id: studio）— Apple.com Bento 柔雾托盘 + 全出血纯白浮卡
function renderAirCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const trayBg = isDark ? '#141416' : '#F5F5F7'
  const trayBorder = isDark ? '#26262A' : '#EAEAEF'
  const innerBg = isDark ? '#1E1E22' : '#FFFFFF'
  const innerBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'
  const innerShadow = isDark
    ? '0 12px 30px rgba(0,0,0,0.42),0 1px 2px rgba(0,0,0,0.28)'
    : '0 10px 28px rgba(0,0,0,0.05),0 1px 2px rgba(0,0,0,0.03)'
  const slotDivider = isDark ? '#2B2B30' : '#ECEEF3'
  const slotBg = isDark
    ? 'linear-gradient(180deg,#18181C 0%,#141418 100%)'
    : 'linear-gradient(180deg,#FAFBFD 0%,#F4F5F8 100%)'
  const slotInk = isDark ? '#8E8E93' : '#86868B'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const muted = isDark ? '#A1A1A6' : '#6E6E73'
  const metaInk = isDark ? '#8E8E93' : '#86868B'
  const badgeBg = isDark ? 'rgba(255,255,255,0.08)' : T.soft
  const slotName = card.title || card.index || '悬浮视窗视频框'

  const specOrModel = card.spec || card.model
  const rightMeta = [specOrModel, card.duration].filter(Boolean).join(' · ')
  const hasChinHeader = Boolean(card.index || card.title || rightMeta)
  const hasChin = Boolean(hasChinHeader || card.note)

  const chinHtml = hasChin
    ? `<section style="padding:10px 16px ${card.note ? '14px' : '13px'};background:${innerBg};">`
      + (hasChinHeader
        ? `<section style="display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;">`
          + `<section style="display:flex;align-items:center;gap:8px;min-width:0;">`
          + (card.index
            ? `<span style="flex-shrink:0;display:inline-block;padding:2px 7px;border-radius:6px;background:${badgeBg};color:${T.main};font-family:${MONO};font-size:10px;font-weight:700;letter-spacing:0.8px;line-height:1.4;">${esc(card.index)}</span>`
            : '')
          + (card.title
            ? `<span style="font-family:${SANS};font-size:14.5px;font-weight:600;letter-spacing:-0.015em;color:${ink};line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
            : '')
          + `</section>`
          + (rightMeta
            ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10.5px;letter-spacing:0.6px;color:${metaInk};">${esc(rightMeta)}</span>`
            : '')
          + `</section>`
        : '')
      + (card.note
        ? `<p style="margin:${hasChinHeader ? '7px' : '0'} 0 0;font-family:${SANS};font-size:12.5px;line-height:1.62;color:${muted};text-align:left;">${esc(card.note)}</p>`
        : '')
      + `</section>`
    : ''

  return `<section style="margin:26px 0;border-radius:22px;padding:8px;background:${trayBg};border:1px solid ${trayBorder};">`
    + `<section style="border-radius:14px;overflow:hidden;background:${innerBg};border:1px solid ${innerBorder};box-shadow:${innerShadow};">`
    + `<section data-video-slot="${esc(slotName)}" style="overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: slotInk, pad: '60px 18px', borderBottom: hasChin ? slotDivider : '' }, previewSlotHtml)
    + `</section>`
    + chinHtml
    + `</section></section>`
}

// 04. 导演监视器 · Monitor（id: monitor）— 磨砂黑铝一体机身 + 呼吸 REC 红灯 + 12 段 L/R 动态电平表
function monitorTallySvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12" style="display:block;flex-shrink:0;">`
    + `<circle cx="6" cy="6" r="5.2" fill="#FF453A" opacity="0.24">`
    + `<animate attributeName="opacity" values="0.14;0.38;0.14" dur="1.6s" repeatCount="indefinite"/>`
    + `<animate attributeName="r" values="4.4;5.6;4.4" dur="1.6s" repeatCount="indefinite"/>`
    + `</circle>`
    + `<circle cx="6" cy="6" r="3" fill="#FF453A">`
    + `<animate attributeName="opacity" values="1;0.55;1" dur="1.6s" repeatCount="indefinite"/>`
    + `</circle>`
    + `</svg>`
}

function monitorVuMeterSvg(accent) {
  const xs = [11, 19, 27, 35, 43, 51, 59, 67, 75, 83, 91, 99]
  const dim = xs.map(x => `<rect x="${x}" y="2" width="6" height="5" rx="1"/>`).join('')
    + xs.map(x => `<rect x="${x}" y="11" width="6" height="5" rx="1"/>`).join('')
  const led = (x, y, fill, values = '', keyTimes = '', dur = '') => (
    values
      ? `<rect x="${x}" y="${y}" width="6" height="5" rx="1" fill="${fill}"><animate attributeName="opacity" values="${values}" keyTimes="${keyTimes}" dur="${dur}" repeatCount="indefinite"/></rect>`
      : `<rect x="${x}" y="${y}" width="6" height="5" rx="1" fill="${fill}"/>`
  )
  const left = [
    led(11, 2, '#E8E4DC'),
    led(19, 2, '#E8E4DC'),
    led(27, 2, '#E8E4DC'),
    led(35, 2, '#E8E4DC'),
    led(43, 2, '#E8E4DC', '1;1;0.2;1;1;1', '0;0.45;0.55;0.65;0.85;1', '1.9s'),
    led(51, 2, '#E8E4DC', '1;0;0;1;1;0;1', '0;0.15;0.30;0.42;0.70;0.82;1', '1.9s'),
    led(59, 2, '#E8E4DC', '0;1;1;0;1;0;0', '0;0.12;0.28;0.42;0.62;0.76;1', '1.9s'),
    led(67, 2, '#E8E4DC', '0;1;0;0;1;0;0', '0;0.16;0.26;0.55;0.66;0.74;1', '1.9s'),
    led(75, 2, '#F5A623', '0;0;1;0;0;1;0', '0;0.14;0.20;0.30;0.60;0.67;1', '1.9s'),
    led(83, 2, '#F5A623', '0;0;1;0;0;0;0', '0;0.17;0.22;0.29;0.60;0.70;1', '1.9s'),
    led(91, 2, accent, '0;0;1;1;0;0', '0;0.19;0.22;0.38;0.44;1', '1.9s'),
  ].join('')
  const right = [
    led(11, 11, '#E8E4DC'),
    led(19, 11, '#E8E4DC'),
    led(27, 11, '#E8E4DC'),
    led(35, 11, '#E8E4DC'),
    led(43, 11, '#E8E4DC'),
    led(51, 11, '#E8E4DC', '0;1;1;0;1;1;0', '0;0.10;0.40;0.52;0.66;0.88;1', '2.3s'),
    led(59, 11, '#E8E4DC', '0;0;1;1;0;1;0', '0;0.18;0.26;0.44;0.55;0.76;1', '2.3s'),
    led(67, 11, '#E8E4DC', '0;0;1;0;0;1;0', '0;0.24;0.34;0.46;0.70;0.80;1', '2.3s'),
    led(75, 11, '#F5A623', '0;0;0;1;0;1;0', '0;0.26;0.32;0.38;0.46;0.82;1', '2.3s'),
    led(83, 11, '#F5A623', '0;0;0;1;0;0;0', '0;0.30;0.34;0.40;0.48;0.80;1', '2.3s'),
    led(91, 11, accent, '0;0;0;1;1;0', '0;0.33;0.36;0.40;0.56;1', '2.3s'),
  ].join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="18" viewBox="0 0 112 18" style="display:block;flex-shrink:0;">`
    + `<g font-family="${MONO}" font-size="7.5" font-weight="700" fill="#767984"><text x="0" y="7.5">L</text><text x="0" y="16.5">R</text></g>`
    + `<g fill="#2A2C33">${dim}</g>`
    + `<g>${left}</g><g>${right}</g>`
    + `</svg>`
}

function monitorBatterySvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="11" viewBox="0 0 22 11" style="display:block;flex-shrink:0;">`
    + `<rect x="0.7" y="1.2" width="18" height="8.6" rx="2" fill="none" stroke="#6E717C" stroke-width="1.1"/>`
    + `<rect x="19.6" y="3.8" width="1.8" height="3.4" rx="0.6" fill="#6E717C"/>`
    + `<rect x="2.6" y="3" width="3.8" height="5" rx="0.6" fill="#D2D4DC"/>`
    + `<rect x="7.4" y="3" width="3.8" height="5" rx="0.6" fill="#D2D4DC"/>`
    + `<rect x="12.2" y="3" width="4.4" height="5" rx="0.6" fill="#32D74B">`
    + `<animate attributeName="opacity" values="1;0.55;1" dur="3.2s" repeatCount="indefinite"/>`
    + `</rect>`
    + `</svg>`
}

function renderMonitorCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const shellBg = isDark
    ? 'linear-gradient(180deg,#24262C 0%,#191B20 52%,#131418 100%)'
    : 'linear-gradient(180deg,#1F2024 0%,#151619 52%,#101114 100%)'
  const shellBorder = isDark ? '#3A3D47' : '#2D2F36'
  const shellShadow = isDark
    ? '0 20px 44px rgba(0,0,0,0.52),inset 0 1px 0 rgba(255,255,255,0.12)'
    : '0 18px 40px rgba(15,16,20,0.22),0 2px 6px rgba(15,16,20,0.10),inset 0 1px 0 rgba(255,255,255,0.09)'
  const slotBg = 'linear-gradient(180deg,#111216 0%,#0B0C0F 100%)'
  const slotBorder = isDark ? '#32353E' : '#272931'
  const slotName = card.title || card.index || '导演监视器视频框'

  const badgeText = card.index || 'REC'
  const rightSpec = card.spec || card.model || '1080P'
  const leftSub = card.spec && card.model ? card.model : ''

  const hasFooterTitle = Boolean(card.title || card.duration)
  const footerTitleHtml = hasFooterTitle
    ? `<section style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:10px 8px 0;">`
      + (card.title
        ? `<span style="font-family:${SANS};font-size:14.5px;font-weight:600;letter-spacing:-0.01em;color:#F2F2F5;line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
        : `<span style="font-size:12px;">&#8203;</span>`)
      + (card.duration
        ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10.5px;font-weight:600;letter-spacing:1px;color:#9A9DA8;">${esc(formatTimecode(card.duration))}</span>`
        : '')
      + `</section>`
    : ''

  const noteHtml = card.note
    ? `<p style="margin:${hasFooterTitle ? '5px' : '10px'} 8px 0;font-family:${SANS};font-size:12.5px;line-height:1.65;color:#9396A1;text-align:left;">${esc(card.note)}</p>`
    : ''

  return `<section style="margin:26px 0;border-radius:18px;padding:8px 8px ${hasFooterTitle || card.note ? '13px' : '8px'};background:${shellBg};border:1px solid ${shellBorder};box-shadow:${shellShadow};">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:4px 8px 10px;">`
    + `<section style="display:inline-flex;align-items:center;gap:7px;min-width:0;">`
    + monitorTallySvg()
    + `<span style="font-family:${MONO};font-size:10.5px;font-weight:700;letter-spacing:1.4px;color:#F5F5F7;line-height:1;">${esc(badgeText)}</span>`
    + (leftSub
      ? `<span style="display:inline-block;width:1px;height:9px;background:#34363E;"></span>`
        + `<span style="font-family:${MONO};font-size:10px;font-weight:500;letter-spacing:0.8px;color:#9A9CA6;line-height:1;">${esc(leftSub)}</span>`
      : '')
    + `</section>`
    + monitorVuMeterSvg(T.main)
    + `<section style="display:inline-flex;align-items:center;gap:7px;flex-shrink:0;">`
    + `<span style="font-family:${MONO};font-size:10px;font-weight:600;letter-spacing:0.9px;color:#C8CAD2;line-height:1;">${esc(rightSpec)}</span>`
    + monitorBatterySvg()
    + `</section>`
    + `</section>`
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:10px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: '#8A8D98', pad: '58px 18px', border: slotBorder, radius: '10px' }, previewSlotHtml)
    + `</section>`
    + footerTitleHtml
    + noteHtml
    + `</section>`
}

// 05. 田野磁带机 · Field（id: field）— Teenage Engineering / 纸面编辑部原创旋转磁带轮 + 9 段呼吸声波
function fieldTapeReelSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" style="display:block;flex-shrink:0;">`
    + `<circle cx="9" cy="9" r="7.8" fill="#232220" stroke="#45433E" stroke-width="1"/>`
    + `<g>`
    + `<animateTransform attributeName="transform" type="rotate" from="0 9 9" to="360 9 9" dur="4.5s" repeatCount="indefinite"/>`
    + `<line x1="9" y1="3.2" x2="9" y2="6.2" stroke="#EDE9DF" stroke-width="1.3" stroke-linecap="round"/>`
    + `<line x1="14" y1="11.9" x2="11.4" y2="10.4" stroke="#EDE9DF" stroke-width="1.3" stroke-linecap="round"/>`
    + `<line x1="4" y1="11.9" x2="6.6" y2="10.4" stroke="#EDE9DF" stroke-width="1.3" stroke-linecap="round"/>`
    + `<circle cx="9" cy="3.2" r="1.05" fill="${accent}"/>`
    + `</g>`
    + `<circle cx="9" cy="9" r="2.2" fill="#171716" stroke="#78746C" stroke-width="0.9"/>`
    + `</svg>`
}

function fieldWaveformSvg(accent) {
  const bars = [
    [2, 6, 4, '#8E887E', '6;3;6', '4;10;4', '1.3s'],
    [8, 4, 8, '#D7D2C8', '5;2;6;5', '6;12;4;6', '1.7s'],
    [14, 3, 10, '#FAF7F2', '3;6;1.5;3', '10;4;13;10', '1.5s'],
    [20, 2, 12, accent, '2;5.5;1;2', '12;5;14;12', '1.9s'],
    [26, 4, 8, accent, '5;1.5;4.5;5', '6;13;7;6', '1.4s'],
    [32, 3, 10, '#FAF7F2', '2.5;6;2;2.5', '11;4;12;11', '2.1s'],
    [38, 5, 6, '#D7D2C8', '6;2.5;5;6', '4;11;6;4', '1.6s'],
    [44, 5, 6, '#9A948A', '4.5;6.5;3.5;4.5', '7;3;9;7', '1.8s'],
    [50, 6, 4, '#6E6961', '6.5;4.5;6.5', '3;7;3', '1.2s'],
  ]
  const rects = bars.map(([x, y, h, fill, yVals, hVals, dur]) => (
    `<rect x="${x}" y="${y}" width="2.2" height="${h}" rx="1.1" fill="${fill}">`
    + `<animate attributeName="y" values="${yVals}" dur="${dur}" repeatCount="indefinite"/>`
    + `<animate attributeName="height" values="${hVals}" dur="${dur}" repeatCount="indefinite"/>`
    + `</rect>`
  )).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="16" viewBox="0 0 56 16" style="display:block;flex-shrink:0;">${rects}</svg>`
}

function renderFieldCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const shellBg = isDark
    ? 'linear-gradient(180deg,#28272A 0%,#1E1D20 100%)'
    : 'linear-gradient(180deg,#F5F2EB 0%,#EBE6DC 100%)'
  const shellBorder = isDark ? '#3A393F' : '#D5CEC0'
  const shellShadow = isDark
    ? '0 18px 42px rgba(0,0,0,0.44),inset 0 1px 0 rgba(255,255,255,0.07)'
    : '0 16px 38px rgba(23,23,22,0.085),inset 0 1px 0 rgba(255,255,255,0.88)'
  const wellBg = isDark ? '#111113' : '#171716'
  const slotBg = isDark
    ? 'linear-gradient(180deg,#141417 0%,#0E0E11 100%)'
    : 'linear-gradient(180deg,#FFFFFF 0%,#F8F6F1 100%)'
  const slotBorder = isDark ? '#333238' : '#CFC8BA'
  const slotInk = isDark ? '#8E8E93' : '#857E72'
  const ink = isDark ? '#F5F3EE' : '#171716'
  const muted = isDark ? '#A39E95' : '#736C61'
  const metaInk = isDark ? '#8E8980' : '#827A6E'
  const slotName = card.title || card.index || '田野磁带机视频框'

  const takeLabel = card.index || 'TAKE 01'
  const pillLabel = card.spec || 'FIELD'
  const footRight = card.model || ''

  const hasFooterTitle = Boolean(card.title || footRight)
  const footerHtml = hasFooterTitle
    ? `<section style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:11px 6px 0;">`
      + (card.title
        ? `<span style="font-family:${SANS};font-size:15px;font-weight:600;letter-spacing:-0.015em;color:${ink};line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
        : `<span style="font-size:12px;">&#8203;</span>`)
      + (footRight
        ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10px;letter-spacing:1px;color:${metaInk};">${esc(footRight)}</span>`
        : '')
      + `</section>`
    : ''

  const noteHtml = card.note
    ? `<p style="margin:${hasFooterTitle ? '5px' : '10px'} 6px 0;font-family:${SANS};font-size:12.5px;line-height:1.65;color:${muted};text-align:left;">${esc(card.note)}</p>`
    : ''

  return `<section style="margin:26px 0;border-radius:20px;padding:9px 9px ${hasFooterTitle || card.note ? '14px' : '9px'};background:${shellBg};border:1px solid ${shellBorder};box-shadow:${shellShadow};">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:7px 11px;margin-bottom:8px;border-radius:11px;background:${wellBg};box-shadow:inset 0 1px 2px rgba(0,0,0,0.45);">`
    + `<section style="display:inline-flex;align-items:center;gap:8px;min-width:0;">`
    + fieldTapeReelSvg(T.main)
    + `<span style="font-family:${MONO};font-size:10.5px;font-weight:700;letter-spacing:1.4px;color:#FAF7F2;line-height:1;">${esc(takeLabel)}</span>`
    + `</section>`
    + fieldWaveformSvg(T.main)
    + `<section style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">`
    + (card.duration
      ? `<span style="font-family:${MONO};font-size:10px;font-weight:600;letter-spacing:0.9px;color:#D7D2C8;">${esc(card.duration)}</span>`
      : '')
    + `<span style="display:inline-block;padding:2px 6px;border-radius:4px;background:${T.main};font-family:${MONO};font-size:9px;font-weight:700;letter-spacing:0.8px;color:#FFFFFF;line-height:1.2;">${esc(pillLabel)}</span>`
    + `</section>`
    + `</section>`
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:11px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: slotInk, pad: '58px 18px', border: slotBorder, radius: '11px' }, previewSlotHtml)
    + `</section>`
    + footerHtml
    + noteHtml
    + `</section>`
}

// 06. 放映暗盒 · Reel（id: reel）— 35mm 胶片电影暗盒 + 双轨光学电平 + 流光扫描线 + 微雕齿孔
function reelOpticalVuSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="10" viewBox="0 0 38 10" style="display:block;flex-shrink:0;">`
    + `<rect x="0" y="1" width="38" height="3" rx="1.5" fill="#26262C"/>`
    + `<rect x="0" y="1" width="24" height="3" rx="1.5" fill="#E8E4DC">`
    + `<animate attributeName="width" values="14;31;20;36;18;28;14" dur="2.1s" repeatCount="indefinite"/>`
    + `</rect>`
    + `<rect x="0" y="6" width="38" height="3" rx="1.5" fill="#26262C"/>`
    + `<rect x="0" y="6" width="20" height="3" rx="1.5" fill="${accent}">`
    + `<animate attributeName="width" values="22;12;33;16;29;19;22" dur="2.5s" repeatCount="indefinite"/>`
    + `</rect>`
    + `</svg>`
}

function reelScanSeamSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="2" viewBox="0 0 600 2" preserveAspectRatio="none" style="display:block;width:100%;height:2px;">`
    + `<rect width="600" height="2" fill="#242429"/>`
    + `<rect x="-120" y="0" width="120" height="2" fill="${accent}" opacity="0.92">`
    + `<animate attributeName="x" values="-120;600" dur="3.8s" repeatCount="indefinite"/>`
    + `</rect>`
    + `</svg>`
}

function reelSprocketsSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="46" height="8" viewBox="0 0 46 8" style="display:block;flex-shrink:0;">`
    + `<rect x="0" y="1" width="8" height="6" rx="1.5" fill="#232328" stroke="#36363F" stroke-width="0.7"/>`
    + `<rect x="12" y="1" width="8" height="6" rx="1.5" fill="#232328" stroke="#36363F" stroke-width="0.7"/>`
    + `<rect x="24" y="1" width="8" height="6" rx="1.5" fill="#232328" stroke="#36363F" stroke-width="0.7"/>`
    + `<rect x="36" y="1" width="8" height="6" rx="1.5" fill="#232328" stroke="#36363F" stroke-width="0.7"/>`
    + `</svg>`
}

function renderReelCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const shellBg = isDark ? '#18181C' : '#131315'
  const shellBorder = isDark ? '#383842' : '#2A2A30'
  const shellShadow = isDark
    ? '0 22px 48px rgba(0,0,0,0.56)'
    : '0 20px 44px rgba(10,10,14,0.26)'
  const headBg = isDark
    ? 'linear-gradient(180deg,#222228 0%,#18181C 100%)'
    : 'linear-gradient(180deg,#1B1B1F 0%,#141417 100%)'
  const slotName = card.title || card.index || '放映暗盒视频框'

  const leftMeta = [card.index || 'REEL 01', card.model].filter(Boolean).join(' · ')
  const rightMeta = [card.spec, card.duration].filter(Boolean).join(' · ')

  const hasFooter = Boolean(card.title || card.note)
  const footerHtml = hasFooter
    ? `<section style="padding:11px 14px 12px;background:${shellBg};border-top:1px solid #242429;">`
      + `<section style="display:flex;align-items:center;justify-content:space-between;gap:12px;">`
      + (card.title
        ? `<span style="font-family:'Songti SC','STSong','Noto Serif SC',Georgia,serif;font-size:15.5px;font-weight:600;letter-spacing:0.3px;color:#F2EFE8;line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
        : `<span style="font-size:12px;">&#8203;</span>`)
      + reelSprocketsSvg()
      + `</section>`
      + (card.note
        ? `<p style="margin:6px 0 0;font-family:${SANS};font-size:12.5px;line-height:1.65;color:#93908A;text-align:left;">${esc(card.note)}</p>`
        : '')
      + `</section>`
    : ''

  return `<section style="margin:26px 0;border-radius:16px;padding:0;overflow:hidden;background:${shellBg};border:1px solid ${shellBorder};box-shadow:${shellShadow};">`
    + `<section style="padding:9px 14px 8px;background:${headBg};">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap;line-height:1.5;overflow-wrap:anywhere;">`
    + `<section style="display:inline-flex;align-items:center;gap:8px;min-width:0;">`
    + `<span style="display:inline-block;flex:none;padding:2px 6px;border-radius:3px;border:1px solid ${T.main};background:rgba(255,255,255,0.04);font-family:${MONO};font-size:9px;font-weight:700;letter-spacing:1.2px;color:${T.main};line-height:1.2;">35MM</span>`
    + `<span style="font-family:${MONO};font-size:10px;font-weight:600;letter-spacing:0.6px;color:#D8D5CE;">${esc(leftMeta)}</span>`
    + `</section>`
    + `<section style="display:inline-flex;align-items:center;gap:8px;min-width:0;">`
    + reelOpticalVuSvg(T.main)
    + (rightMeta
      ? `<span style="font-family:${MONO};font-size:10px;letter-spacing:0.5px;color:#8E8C86;">${esc(rightMeta)}</span>`
      : '')
    + `</section>`
    + `</section>`
    + `</section>`
    + reelScanSeamSvg(T.main)
    + `<section data-video-slot="${esc(slotName)}" style="font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: '#0A0A0C', color: '#8A8882', pad: '60px 18px' }, previewSlotHtml)
    + `</section>`
    + footerHtml
    + `</section>`
}

// 沿用 ticket，旧稿直接使用新版月相装裱。
function renderLunaCard(card, T, previewSlotHtml) {
  const dark = T.st === 'dark' || T.st === 'noir'
  const ink = dark ? '#EBEFFB' : '#293149'
  const secondary = dark ? '#B5BCD4' : '#57617B'
  const rim = dark ? '#444B64' : '#D5DAE9'
  const paper = dark ? '#1D2234' : '#EFF2FA'
  const wash = dark ? '#2B3049' : '#E3E7F5'
  const meta = [card.model, card.spec].filter(Boolean).join(' · ')
  const phases = `<svg xmlns="http://www.w3.org/2000/svg" width="52" height="12" viewBox="0 0 70 14" style="flex:none;">`
    + `<path fill="${secondary}" d="M9 2a5 5 0 0 0 0 10Q2 7 9 2M21 2a5 5 0 0 0 0 10Z M49 2a5 5 0 0 1 0 10Z M61 2a5 5 0 0 1 0 10Q68 7 61 2"/>`
    + `<circle cx="35" cy="7" r="5" fill="${T.main}"/></svg>`
  const row = `display:flex;align-items:center;gap:6px 8px;font-family:${MONO};font-size:10px;line-height:1.5;letter-spacing:0.3px;color:${secondary};`
  const footer = card.title || card.duration
    ? `<section style="${row}margin:11px 4px 0;">`
      + (card.title ? `<span style="flex:1;min-width:0;font-family:${SANS};font-size:13px;font-weight:500;letter-spacing:0.2px;color:${ink};">${esc(card.title)}</span>` : '')
      + (card.duration ? `<span style="margin-left:auto;max-width:46%;">${esc(card.duration)}</span>` : '')
      + '</section>' : ''
  return `<section style="margin:24px 0;padding:0 10px 12px;border:1px solid ${rim};border-radius:15px;background-color:${paper};background-image:linear-gradient(120deg,${wash},${paper} 52%,${wash});text-align:left;overflow-wrap:anywhere;">`
    + `<section style="${row}padding:12px 4px;flex-wrap:wrap;">`
    + phases
    + (card.index ? `<span style="letter-spacing:1px;color:${ink};">${esc(card.index)}</span>` : '')
    + (meta ? `<span style="margin-left:auto;">${esc(meta)}</span>` : '')
    + '</section>'
    + `<section data-video-slot="${esc(card.title || card.index || '月相视频框')}" style="font-size:0;line-height:0;border-radius:7px;overflow:hidden;">`
    + renderApertureInner(card, { bg: dark ? '#141828' : '#FAFBFF', color: secondary }, previewSlotHtml)
    + '</section>' + footer
    + (card.note ? `<p style="margin:6px 4px 0;font-family:${SANS};font-size:12px;line-height:1.65;color:${secondary};text-align:left;">${esc(card.note)}</p>` : '')
    + '</section>'
}

// 水墨长卷与工程蓝图共用视频槽和图注。
function renderPrintCard(card, T, previewSlotHtml) {
  const dark = T.st === 'dark' || T.st === 'noir'
  const ink = card.style === 'ink'
  const blue = card.style === 'blueprint'
  const paper = blue ? (dark ? '#101E36' : '#173A68')
    : dark ? '#242420' : '#F8F7F1'
  const text = blue ? '#F3FAFF' : dark ? '#FAF6EA' : '#263934'
  const muted = blue ? '#B1D5FC' : dark ? '#C0BDB4' : '#586B64'
  const rule = blue ? '#547AA5' : dark ? '#595950' : '#CDCEC2'
  const title = card.title
    ? `<section style="font-family:${ink ? "'Songti SC',STSong,serif" : SANS};font-weight:${ink ? 500 : 700};font-size:${ink ? 14 : 16}px;letter-spacing:${ink ? 0.5 : 0.3}px;line-height:1.45;">${esc(card.title)}</section>` : ''
  const note = card.note ? `<p style="margin:5px 0 0;color:${muted};font:12px/1.7 ${SANS};">${esc(card.note)}</p>` : ''
  const row = `display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;font:${ink ? 400 : 600} 10px/1.5 ${MONO};letter-spacing:${ink ? 0.4 : 1}px;color:${muted};`
  const meta = esc([card.model, card.spec].filter(Boolean).join(' · '))
  const time = esc(card.duration)
  const number = esc(card.index || (blue ? 'FIG. 01' : '卷一'))
  const slot = `<section data-video-slot="${esc(card.title || card.index || '视频')}" style="font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: blue ? '#102B50' : dark ? '#191A18' : '#EBEDE6', color: muted }, previewSlotHtml)
    + '</section>'
  const base = `margin:24px 0;text-align:left;overflow-wrap:anywhere;background:${paper};color:${text};`

  if (ink) {
    const hills = `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="20" viewBox="0 0 84 28"><circle cx="60" cy="9" r="7" fill="${T.main}"/><path fill="${muted}" opacity=".32" d="M0 26L19 15 27 18 44 4 67 23 79 19 84 26Z"/><path fill="${text}" opacity=".68" d="M8 26L29 13 41 21 51 17 74 26Z"/></svg>`
    return `<section style="${base}padding:16px;border-top:1px solid ${rule};border-bottom:1px solid ${rule};">`
      + `<section style="display:flex;align-items:center;gap:10px;margin-bottom:12px;"><span style="border-left:2px solid ${T.main};padding-left:7px;font:10px/1.4 ${MONO};letter-spacing:0.6px;color:${muted};">${number}</span>${title}</section>`
      + slot + `<section style="${row}margin-top:10px;">${hills}<span>${[meta,time].filter(Boolean).join(' · ')}</span></section>${note}</section>`
  }
  const ticks = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="9" viewBox="0 0 400 9" preserveAspectRatio="none"><path stroke="${rule}" stroke-width="6" stroke-dasharray="1 9" d="M0 6H400"/><path stroke="${text}" stroke-width="9" stroke-dasharray="1 49" d="M0 5H400"/></svg>`
  return `<section style="${base}border:1px solid ${rule};border-radius:5px;padding:12px;">`
    + `<section style="${row}margin-bottom:8px;"><span style="border-left:5px solid ${T.main};padding-left:8px;color:${text};">${number}</span><span>${meta}</span></section>`
    + `<section style="line-height:0;">${ticks}</section>${slot}`
    + `<section style="${row}padding-top:11px;color:${text};"><section style="flex:1;">${title}</section><span>＋ ${time}</span></section>${note}</section>`
}

// 保留 classic 标识，旧稿无需迁移。落日纹章和计时刻度均放在视频槽外。
function renderPineCard(card, T, previewSlotHtml) {
  const dark = T.st === 'dark' || T.st === 'noir'
  const pine = dark ? '#101F1D' : '#142D29'
  const rim = dark ? '#52625A' : '#233D36'
  const gold = '#E4C593'
  const specs = [card.model, card.spec].filter(Boolean).join('  ·  ')
  const emblem = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20" style="flex:none;">`
    + `<path d="M4 13a11 11 0 0 1 22 0M7 13a8 8 0 0 1 16 0M0 13h30M4 16h22M10 19h10" fill="none" stroke="${gold}" stroke-width="1.1"/>`
    + `<path d="M10 12a5 5 0 0 1 10 0Z" fill="${T.main}"/></svg>`
  const duration = card.duration
    ? `<section style="display:flex;align-items:center;gap:6px;max-width:100%;margin-left:auto;color:${gold};font-family:${MONO};font-size:11px;letter-spacing:0.8px;">`
      + `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 14 14" style="flex:none;"><circle cx="7" cy="7" r="6" fill="none" stroke="${gold}"/><path d="M7 3v4l3 1.5" fill="none" stroke="${gold}" stroke-linecap="round"/></svg>`
      + `<span>${esc(card.duration)}</span></section>` : ''
  const caption = card.title || duration
    ? `<section style="display:flex;align-items:center;gap:12px;margin:11px 4px 0;line-height:1.5;">`
      + (card.title ? `<span style="flex:1;min-width:0;font-family:'Songti SC',STSong,'Noto Serif SC',Georgia,serif;font-size:13.5px;font-weight:500;color:#F3EFE4;letter-spacing:0.35px;">${esc(card.title)}</span>` : '')
      + duration + '</section>' : ''

  return `<section style="margin:26px 0;padding:0 12px 12px;text-align:left;overflow-wrap:anywhere;border-radius:12px;border:1px solid ${rim};background-color:${pine};background-image:linear-gradient(125deg,${dark ? '#1A322D' : '#23443B'},${pine} 55%,#0F2422);box-shadow:0 10px 22px rgba(12,33,29,0.15);">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px;padding:12px 4px;font-family:${MONO};font-size:10px;line-height:1.5;">`
    + `<section style="display:flex;align-items:center;gap:10px;min-width:0;color:${gold};font-weight:600;letter-spacing:1.5px;">${emblem}`
    + (card.index ? `<span>${esc(card.index)}</span>` : '') + '</section>'
    + (specs ? `<span style="min-width:0;color:#C0D0C9;letter-spacing:0.55px;">${esc(specs)}</span>` : '')
    + '</section>'
    + `<section style="padding:1px;border-radius:5px;background:#A9936F;background-image:linear-gradient(118deg,#E6CC99,#786C4F 44%,#BFAB81 85%,#EBD5AD);">`
    + `<section data-video-slot="${esc(card.title || card.index || '松影剧场视频框')}" style="font-size:0;line-height:0;border-radius:4px;overflow:hidden;">`
    + renderApertureInner(card, { bg: '#0D1D1B', color: '#C4D3CB' }, previewSlotHtml)
    + '</section></section>' + caption
    + (card.note ? `<p style="margin:${caption ? 5 : 12}px 4px 0;text-align:left;font-family:${SANS};font-size:12.5px;line-height:1.65;color:#B8C9C1;">${esc(card.note)}</p>` : '')
    + '</section>'
}

// 极简色条：哑光主题色竖条 + 瑞士左右分栏，外框透明避免微信白底缺口。
function renderMinimalCard(card, T, previewSlotHtml) {
  const dark = T.st === 'dark' || T.st === 'noir'
  const ink = dark ? '#F2F2F0' : '#1C1C1A'
  const muted = dark ? '#A6A6A2' : '#6E6E6A'
  const meta = [card.model, card.spec].filter(Boolean).join(' · ')
  const sheen = `<svg xmlns="http://www.w3.org/2000/svg" width="6" height="60" viewBox="0 0 6 60" preserveAspectRatio="none" style="display:block;width:100%;height:100%;">`
    + `<rect x="0" y="-30" width="6" height="30" fill="#FFFFFF" opacity="0.22">`
    + `<animate attributeName="y" values="-30;60" dur="3.6s" repeatCount="indefinite"/>`
    + `<animate attributeName="opacity" values="0.12;0.34;0.12" dur="3.6s" repeatCount="indefinite"/>`
    + `</rect></svg>`
  const metaRow = (card.index || meta || card.duration)
    ? `<section style="display:flex;align-items:baseline;justify-content:space-between;gap:6px 12px;font-family:${MONO};font-size:10px;line-height:1.5;letter-spacing:1px;color:${muted};margin:0 0 9px;">`
      + `<span>${esc(card.index || '')}</span>`
      + `<span>${esc([meta, card.duration].filter(Boolean).join('  ·  '))}</span>`
      + '</section>' : ''
  const caption = card.title
    ? `<section style="font-family:${SANS};font-size:13.5px;font-weight:600;letter-spacing:0.2px;line-height:1.55;color:${ink};margin:11px 0 0;">${esc(card.title)}</section>` : ''
  const note = card.note
    ? `<p style="margin:5px 0 0;font-family:${SANS};font-size:12px;line-height:1.65;color:${muted};text-align:left;">${esc(card.note)}</p>` : ''
  return `<section style="margin:24px 0;display:flex;gap:14px;text-align:left;overflow-wrap:anywhere;">`
    + `<section style="flex:none;width:6px;border-radius:3px;background:${T.main};overflow:hidden;">${sheen}</section>`
    + `<section style="flex:1;min-width:0;">${metaRow}`
    + `<section data-video-slot="${esc(card.title || card.index || '视频')}" style="font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: dark ? '#151513' : '#F7F7F4', color: muted }, previewSlotHtml)
    + '</section>' + caption + note + '</section></section>'
}

export function renderVideoCardHtml(rawCard, theme = {}, options = {}) {
  const card = normalizeVideoCard(rawCard)
  const T = { ...DEFAULT_THEME, ...(theme || {}) }
  const previewSlotHtml = typeof options?.previewSlotHtml === 'string' ? options.previewSlotHtml : ''
  if (card.style === 'editorial') return renderGalleryCard(card, T, previewSlotHtml)
  if (card.style === 'studio') return renderAirCard(card, T, previewSlotHtml)
  if (card.style === 'monitor') return renderMonitorCard(card, T, previewSlotHtml)
  if (card.style === 'field') return renderFieldCard(card, T, previewSlotHtml)
  if (card.style === 'classic') return renderPineCard(card, T, previewSlotHtml)
  if (card.style === 'reel') return renderReelCard(card, T, previewSlotHtml)
  if (card.style === 'ticket') return renderLunaCard(card, T, previewSlotHtml)
  if (['ink', 'blueprint'].includes(card.style)) return renderPrintCard(card, T, previewSlotHtml)
  if (card.style === 'minimal') return renderMinimalCard(card, T, previewSlotHtml)
  return renderTitaniumCard(card, T, previewSlotHtml)
}

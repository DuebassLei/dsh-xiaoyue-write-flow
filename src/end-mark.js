// 公众号文末收尾标识（End Mark / Colophon）：纯函数、无运行时依赖、100% 公众号白名单内联样式与 SVG。

export const END_MARK_STYLES = [
  {
    id: 'none',
    name: '关闭',
    desc: '不额外追加文末标识',
  },
  {
    id: 'horizon',
    name: '落日余晖',
    desc: '斜杠 END、同基线渐隐地平线与黄金弦长分层落日水波',
  },
  {
    id: 'colophon',
    name: '刊尾星印',
    desc: '独立书刊末页的八芒星盘纹章与渐细双轨饰线，适合画廊、报刊与长文',
  },
  {
    id: 'signal',
    name: '余音终止',
    desc: '呼吸脉冲灯、EOF 游标刻度尺与衰减声波阵列，适合科技与暗夜专栏',
  },
  {
    id: 'seal',
    name: '卷终朱印',
    desc: '宋版书双框「终」字方印配版心鱼尾与双栏细线，克制东方书卷气',
  },
  {
    id: 'swiss',
    name: '瑞士终符',
    desc: '国际主义实心终结方块、非对称粗细标尺与十字套准线，现代建筑感',
  },
]

export const END_MARK_STYLE_IDS = END_MARK_STYLES.map(item => item.id)

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const SERIF = "Georgia,'Songti SC','Noto Serif SC','STSong',serif"
const SERIF_CN = "'Songti SC','STSong','Source Han Serif SC','Noto Serif SC',Georgia,serif"
const MONO = "ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace"
const SANS = "Helvetica,'Helvetica Neue','PingFang SC',Arial,sans-serif"

const SURFACE_BG = {
  dark: '#0F1218',
  noir: '#11100F',
  muse: '#FCFCFA',
  press: '#FBF8F1',
  song: '#FAF7F0',
}

export function normalizeEndMark(value, fallback = 'none') {
  const clean = String(value ?? '').trim().toLowerCase()
  return END_MARK_STYLE_IDS.includes(clean) ? clean : fallback
}

// 1. 落日余晖（Horizon）— 全元素锁定 y=22 同一地平线基线，黄金弦长分层落日 + 呼吸微光水波
function renderHorizonEndMark(T) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const accent = T.st === 'noir' ? '#C8B08A' : T.main
  const textInk = isDark ? '#9BA4B5' : '#5E6776'
  const lineBase = isDark ? '#2A313E' : '#DCE1E8'
  const domeTop = isDark ? '#F1F4F8' : '#181C24'
  const domeMid = isDark ? '#C5CEDD' : '#2E3544'
  const domeLow = isDark ? '#94A0B4' : '#4E586C'
  const rippleInk = isDark ? '#8C97AB' : '#566072'

  const slashesSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="36" viewBox="0 0 16 36" style="display:block;flex-shrink:0;">`
    + `<line x1="5.6" y1="12.5" x2="1.6" y2="22" stroke="${accent}" stroke-width="1.5" stroke-linecap="round"/>`
    + `<line x1="10.6" y1="12.5" x2="6.6" y2="22" stroke="${accent}" stroke-width="1.5" stroke-linecap="round" opacity="0.52"/>`
    + `<line x1="14.8" y1="14.4" x2="11.6" y2="22" stroke="${textInk}" stroke-width="1.05" stroke-linecap="round" opacity="0.34"/>`
    + `</svg>`

  const ruleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 36" preserveAspectRatio="none" style="display:block;width:100%;height:36px;">`
    + `<line x1="0" y1="22" x2="240" y2="22" stroke="${lineBase}" stroke-width="1"/>`
    + `<line x1="172" y1="22" x2="240" y2="22" stroke="${accent}" stroke-width="1" opacity="0.48"/>`
    + `<rect x="0" y="20" width="1.2" height="4" fill="${accent}" opacity="0.48"/>`
    + `</svg>`

  const sunSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="36" viewBox="0 0 56 36" style="display:block;flex-shrink:0;">`
    + `<line x1="28" y1="2.2" x2="28" y2="4.4" stroke="${accent}" stroke-width="1" stroke-linecap="round" opacity="0.5"/>`
    + `<path d="M17.2 10.6 A14.5 14.5 0 0 1 38.8 10.6 Z" fill="${domeTop}"/>`
    + `<rect x="15.0" y="12.1" width="26.0" height="2.2" rx="1.1" fill="${domeMid}"/>`
    + `<rect x="13.2" y="15.7" width="29.6" height="1.95" rx="0.98" fill="${domeLow}"/>`
    + `<rect x="12.4" y="19.0" width="31.2" height="1.65" rx="0.82" fill="${accent}" opacity="0.94">`
    + `<animate attributeName="opacity" values="0.96;0.66;0.96" dur="4.4s" repeatCount="indefinite"/>`
    + `</rect>`
    + `<line x1="0" y1="22" x2="56" y2="22" stroke="${lineBase}" stroke-width="1"/>`
    + `<line x1="8" y1="22" x2="48" y2="22" stroke="${accent}" stroke-width="1" opacity="0.56"/>`
    + `<rect x="15.0" y="24.2" width="26.0" height="1.45" rx="0.72" fill="${accent}" opacity="0.70">`
    + `<animate attributeName="opacity" values="0.76;0.40;0.76" dur="4.4s" repeatCount="indefinite"/>`
    + `</rect>`
    + `<rect x="18.8" y="27.1" width="18.4" height="1.3" rx="0.65" fill="${rippleInk}" opacity="0.46">`
    + `<animate attributeName="opacity" values="0.50;0.28;0.50" dur="4.4s" begin="0.5s" repeatCount="indefinite"/>`
    + `</rect>`
    + `<rect x="22.4" y="29.8" width="11.2" height="1.15" rx="0.58" fill="${rippleInk}" opacity="0.28"/>`
    + `<rect x="25.4" y="32.4" width="5.2" height="1.05" rx="0.52" fill="${rippleInk}" opacity="0.17"/>`
    + `</svg>`

  const tailRuleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36" style="display:block;flex-shrink:0;">`
    + `<line x1="0" y1="22" x2="25" y2="22" stroke="${lineBase}" stroke-width="1"/>`
    + `<circle cx="26" cy="22" r="1.45" fill="${accent}" opacity="0.62"/>`
    + `</svg>`

  return `<section data-end-mark="horizon" style="margin:44px 0 18px;padding:2px 2px;">`
    + `<section style="display:flex;align-items:center;">`
    + `<section style="display:inline-flex;align-items:flex-end;gap:7px;flex-shrink:0;margin-right:12px;height:36px;">`
    + slashesSvg
    + `<span style="font-family:${SERIF};font-size:11.5px;font-style:italic;font-weight:600;letter-spacing:3.2px;color:${textInk};line-height:1;padding-bottom:13px;">END</span>`
    + `</section>`
    + `<section style="flex:1;min-width:24px;">${ruleSvg}</section>`
    + sunSvg
    + tailRuleSvg
    + `</section></section>`
}

// 2. 刊尾星印（Colophon）— 独立书刊与画廊末页的八芒星盘纹章 + 双轨渐细饰线 + 极简 FINIS
function renderColophonEndMark(T) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const accent = T.st === 'noir' ? '#C8B08A' : T.main
  const rule = isDark ? '#2D3442' : '#DCD7CD'
  const muted = isDark ? '#8C95A6' : '#7A7368'
  const hole = SURFACE_BG[T.st] ?? '#FFFFFF'

  const wingLeft = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 14" preserveAspectRatio="none" style="display:block;width:100%;height:14px;">`
    + `<line x1="10" y1="7" x2="158" y2="7" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="112" y1="7" x2="158" y2="7" stroke="${accent}" stroke-width="1" opacity="0.58"/>`
    + `<line x1="64" y1="10" x2="150" y2="10" stroke="${rule}" stroke-width="0.65" opacity="0.5"/>`
    + `<line x1="10" y1="4.5" x2="10" y2="9.5" stroke="${rule}" stroke-width="1"/>`
    + `</svg>`

  const wingRight = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 14" preserveAspectRatio="none" style="display:block;width:100%;height:14px;">`
    + `<line x1="2" y1="7" x2="150" y2="7" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="2" y1="7" x2="48" y2="7" stroke="${accent}" stroke-width="1" opacity="0.58"/>`
    + `<line x1="10" y1="10" x2="96" y2="10" stroke="${rule}" stroke-width="0.65" opacity="0.5"/>`
    + `<line x1="150" y1="4.5" x2="150" y2="9.5" stroke="${rule}" stroke-width="1"/>`
    + `</svg>`

  const emblem = `<svg xmlns="http://www.w3.org/2000/svg" width="52" height="28" viewBox="0 0 52 28" style="display:block;flex-shrink:0;">`
    + `<polygon points="6,12.2 7.8,14 6,15.8 4.2,14" fill="${muted}" opacity="0.58"/>`
    + `<polygon points="46,12.2 47.8,14 46,15.8 44.2,14" fill="${muted}" opacity="0.58"/>`
    + `<path d="M17.2 7.6 A11 11 0 0 1 34.8 7.6" fill="none" stroke="${rule}" stroke-width="0.85"/>`
    + `<path d="M34.8 20.4 A11 11 0 0 1 17.2 20.4" fill="none" stroke="${rule}" stroke-width="0.85"/>`
    + `<line x1="20.6" y1="8.6" x2="31.4" y2="19.4" stroke="${accent}" stroke-width="0.95" opacity="0.52"/>`
    + `<line x1="31.4" y1="8.6" x2="20.6" y2="19.4" stroke="${accent}" stroke-width="0.95" opacity="0.52"/>`
    + `<path d="M26 2.6 L27.7 12.3 L37.4 14 L27.7 15.7 L26 25.4 L24.3 15.7 L14.6 14 L24.3 12.3 Z" fill="${accent}"/>`
    + `<circle cx="26" cy="14" r="1.65" fill="${hole}"/>`
    + `</svg>`

  return `<section data-end-mark="colophon" style="margin:46px 0 20px;text-align:center;">`
    + `<section style="display:flex;align-items:center;gap:10px;">`
    + `<section style="flex:1;min-width:20px;">${wingLeft}</section>`
    + emblem
    + `<section style="flex:1;min-width:20px;">${wingRight}</section>`
    + `</section>`
    + `<p style="margin:7px 0 0;font-family:${SERIF};font-size:10px;letter-spacing:4.6px;color:${muted};line-height:1.4;">FINIS</p>`
    + `</section>`
}

// 3. 余音终止（Signal）— 精密硬件与示波器美学：呼吸脉冲灯 + 游标刻度线 + 交错衰减声波
function renderSignalEndMark(T) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const accent = T.st === 'noir' ? '#C8B08A' : T.main
  const rule = isDark ? '#2A313E' : '#DCE1E8'
  const ink = isDark ? '#DCE2EC' : '#222834'
  const muted = isDark ? '#7E889B' : '#858E9E'

  const dotSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10" style="display:block;flex-shrink:0;">`
    + `<circle cx="5" cy="5" r="4.4" fill="${accent}" opacity="0.22">`
    + `<animate attributeName="opacity" values="0.34;0.08;0.34" dur="3.2s" repeatCount="indefinite"/>`
    + `</circle>`
    + `<circle cx="5" cy="5" r="2.1" fill="${accent}"/>`
    + `</svg>`

  const midRule = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 12" preserveAspectRatio="none" style="display:block;width:100%;height:12px;">`
    + `<line x1="0" y1="6" x2="174" y2="6" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="44" y1="3.5" x2="44" y2="8.5" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="88" y1="4.2" x2="88" y2="7.8" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="132" y1="3.5" x2="132" y2="8.5" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="178" y1="6" x2="220" y2="6" stroke="${accent}" stroke-width="1" stroke-dasharray="3 4" opacity="0.62"/>`
    + `</svg>`

  const heights = [11.5, 8.5, 14, 10, 7, 9, 5.5, 4, 3, 2.2, 1.6]
  const bars = heights.map((h, idx) => {
    const x = idx * 4.4
    const y = Number(((16 - h) / 2).toFixed(1))
    const fill = idx < 4 ? accent : muted
    const baseOp = idx < 4 ? Number((0.96 - idx * 0.12).toFixed(2)) : Number(Math.max(0.2, 0.64 - (idx - 4) * 0.07).toFixed(2))
    const pulse = idx < 4
      ? `<animate attributeName="opacity" values="${baseOp};${(baseOp * 0.52).toFixed(2)};${baseOp}" dur="3.6s" begin="${(idx * 0.25).toFixed(2)}s" repeatCount="indefinite"/>`
      : ''
    return `<rect x="${x.toFixed(1)}" y="${y}" width="2.1" height="${h}" rx="1.05" fill="${fill}" opacity="${baseOp}">${pulse}</rect>`
  }).join('')
  const waveSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="16" viewBox="0 0 48 16" style="display:block;flex-shrink:0;">${bars}</svg>`

  return `<section data-end-mark="signal" style="margin:44px 0 18px;padding:4px 2px;">`
    + `<section style="display:flex;align-items:center;gap:10px;">`
    + `<section style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">`
    + dotSvg
    + `<span style="font-family:${MONO};font-size:11px;font-weight:700;letter-spacing:2px;color:${ink};line-height:1;">EOF</span>`
    + `</section>`
    + `<section style="flex:1;min-width:24px;">${midRule}</section>`
    + waveSvg
    + `</section></section>`
}

// 4. 卷终朱印（Seal）— 宋版书双框「终」字方印 + 版心对向鱼尾 + 双栏细线
function renderSealEndMark(T) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const accent = T.st === 'noir' ? '#C8B08A' : T.main
  const rule = isDark ? '#322E29' : '#D9D1C1'
  const sealBg = SURFACE_BG[T.st] ?? '#FFFFFF'

  const wingLeft = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 32" preserveAspectRatio="none" style="display:block;width:100%;height:32px;">`
    + `<line x1="6" y1="16" x2="148" y2="16" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="42" y1="19" x2="144" y2="19" stroke="${rule}" stroke-width="0.6" opacity="0.58"/>`
    + `<line x1="6" y1="13" x2="6" y2="19" stroke="${rule}" stroke-width="1"/>`
    + `</svg>`

  const wingRight = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 32" preserveAspectRatio="none" style="display:block;width:100%;height:32px;">`
    + `<line x1="2" y1="16" x2="144" y2="16" stroke="${rule}" stroke-width="1"/>`
    + `<line x1="6" y1="19" x2="108" y2="19" stroke="${rule}" stroke-width="0.6" opacity="0.58"/>`
    + `<line x1="144" y1="13" x2="144" y2="19" stroke="${rule}" stroke-width="1"/>`
    + `</svg>`

  const sealSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="32" viewBox="0 0 84 32" style="display:block;flex-shrink:0;">`
    + `<polygon points="4,12 18,16 4,20 8.5,16" fill="${accent}" opacity="0.82"/>`
    + `<polygon points="80,12 66,16 80,20 75.5,16" fill="${accent}" opacity="0.82"/>`
    + `<rect x="27" y="1" width="30" height="30" rx="1.5" fill="${sealBg}" stroke="${accent}" stroke-width="1.35"/>`
    + `<rect x="30" y="4" width="24" height="24" rx="0.6" fill="none" stroke="${accent}" stroke-width="0.65" opacity="0.62"/>`
    + `<text x="42" y="21.4" text-anchor="middle" font-size="15.5" font-weight="700" fill="${accent}" font-family="${SERIF_CN}">终</text>`
    + `</svg>`

  return `<section data-end-mark="seal" style="margin:46px 0 20px;">`
    + `<section style="display:flex;align-items:center;gap:6px;">`
    + `<section style="flex:1;min-width:20px;">${wingLeft}</section>`
    + sealSvg
    + `<section style="flex:1;min-width:20px;">${wingRight}</section>`
    + `</section></section>`
}

// 5. 瑞士终符（Swiss）— 国际主义实心终结方块（Tombstone）+ 非对称粗细标尺 + 十字套准线
function renderSwissEndMark(T) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const accent = T.st === 'noir' ? '#C8B08A' : T.main
  const ink = isDark ? '#F0EDE6' : '#111111'
  const rule = isDark ? '#2F333B' : '#D4D4D8'
  const muted = isDark ? '#8E94A0' : '#71717A'

  const leadSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="52" height="16" viewBox="0 0 52 16" style="display:block;flex-shrink:0;">`
    + `<rect x="0" y="4" width="8" height="8" fill="${accent}"/>`
    + `<rect x="12" y="4.5" width="7" height="7" fill="none" stroke="${ink}" stroke-width="1.2"/>`
    + `<rect x="25" y="6.8" width="27" height="2.4" fill="${ink}"/>`
    + `</svg>`

  const midRule = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 16" preserveAspectRatio="none" style="display:block;width:100%;height:16px;">`
    + `<line x1="0" y1="8" x2="200" y2="8" stroke="${rule}" stroke-width="1"/>`
    + `</svg>`

  const crossSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="16" viewBox="0 0 13 16" style="display:block;flex-shrink:0;">`
    + `<line x1="6.5" y1="2.5" x2="6.5" y2="13.5" stroke="${muted}" stroke-width="1"/>`
    + `<line x1="1" y1="8" x2="12" y2="8" stroke="${muted}" stroke-width="1"/>`
    + `<circle cx="6.5" cy="8" r="2.2" fill="none" stroke="${accent}" stroke-width="1"/>`
    + `</svg>`

  return `<section data-end-mark="swiss" style="margin:44px 0 18px;padding:4px 0;">`
    + `<section style="display:flex;align-items:center;gap:10px;">`
    + leadSvg
    + `<section style="flex:1;min-width:24px;">${midRule}</section>`
    + crossSvg
    + `<span style="font-family:${SANS};font-size:10.5px;font-weight:800;letter-spacing:2.4px;color:${ink};line-height:1;flex-shrink:0;">END</span>`
    + `</section></section>`
}

export function renderEndMarkHtml(styleId, theme = {}) {
  const id = normalizeEndMark(styleId, 'none')
  if (id === 'none') return ''
  const T = { ...DEFAULT_THEME, ...(theme || {}) }
  if (id === 'colophon') return renderColophonEndMark(T)
  if (id === 'signal') return renderSignalEndMark(T)
  if (id === 'seal') return renderSealEndMark(T)
  if (id === 'swiss') return renderSwissEndMark(T)
  return renderHorizonEndMark(T)
}

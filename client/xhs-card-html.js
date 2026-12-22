import { shanshuiHtml, shanshuiCss } from '../src/xhs-shanshui.js'
import { alpineCoverSvg } from '../src/xhs-alpine-cover.js'
import { resolveMode, resolveXhsStyleKit, resolveXhsLayoutStyle } from '../src/xhs-style-kits.js'
import { alpineCss } from './xhs-alpine-css.js'
import { notebookCss } from './xhs-notebook-css.js'
// 小红书 1080×1440 HTML/CSS 视觉画布基础样式与兜底合成引擎。
// 纯函数模块：不依赖 node:*，也不访问浏览器全局 DOM 对象，可同时在 Node 测试与浏览器运行。
// 配色主题（XHS_STYLE_PRESETS）与页面自由 HTML/CSS 结构彻底正交：
// 切换配色主题仅更新 --xhs-* CSS 变量，绝不覆写已生成的卡片 HTML；
// 内置 .cd-* / .mn-* / .nb-* / .cb-* 组件类库供自由生成 HTML 混用，同时提供 8 种卡型兜底合成。

import {
  DERIVE_LIMITS,
  sanitizeCardImageUrl,
  sanitizeXhsCardHtml,
  missingXhsSvgCopy,
  sanitizeXhsCss,
} from '../src/derive-shared.js'

export const XHS_STYLE_PRESETS = [
  {
    id: 'claude',
    label: '紫调',
    desc: '经典紫白高对比，清透科技感',
    accent: '#6D3BF2',
    accentSoft: '#F2EEFF',
    accentLine: '#C9B8FC',
    bg: '#F7F7FA',
    cardBg: '#FFFFFF',
    mutedBg: '#F1F1F6',
    darkBg: '#160B38',
    ink: '#0A0A0A',
    ink2: '#525263',
    ink3: '#8A8A9E',
    line: '#E4E4EE',
  },
  {
    id: 'editorial',
    label: '暖砂',
    desc: '杂志陶土橙与暖砂纸感，柔和高级',
    accent: '#C85A32',
    accentSoft: '#F9EFEA',
    accentLine: '#E6B8A6',
    bg: '#FAF7F2',
    cardBg: '#FFFFFF',
    mutedBg: '#F2EDE6',
    darkBg: '#22140E',
    ink: '#141210',
    ink2: '#57504A',
    ink3: '#8C827A',
    line: '#D8CFC3',
  },
  {
    id: 'tech',
    label: '冷白蓝',
    desc: '工程蓝与浅灰网格，理性架构感',
    accent: '#2563EB',
    accentSoft: '#EDF3FF',
    accentLine: '#B6CEFA',
    bg: '#F6F8FC',
    cardBg: '#FFFFFF',
    mutedBg: '#EEF2F8',
    darkBg: '#0E1B38',
    ink: '#0B1220',
    ink2: '#4B5565',
    ink3: '#8490A3',
    line: '#E1E7F0',
  },
  {
    id: 'emerald',
    label: '青绿',
    desc: '清透薄荷底与森林绿高光，清爽利落',
    accent: '#059669',
    accentSoft: '#E8F8F2',
    accentLine: '#A7E3CB',
    bg: '#F6FAF8',
    cardBg: '#FFFFFF',
    mutedBg: '#ECF3F0',
    darkBg: '#09241C',
    ink: '#0A1814',
    ink2: '#485E56',
    ink3: '#7E968E',
    line: '#DCE8E3',
  },
  {
    id: 'bold',
    label: '洋红',
    desc: '高反差红黑撞色，强视觉冲击力',
    accent: '#E11D48',
    accentSoft: '#FFE4E8',
    accentLine: '#FDA4AF',
    bg: '#F8F7F9',
    cardBg: '#FFFFFF',
    mutedBg: '#F1EFF4',
    darkBg: '#141118',
    ink: '#0A0A0C',
    ink2: '#52505B',
    ink3: '#8B8896',
    line: '#E5E3EC',
  },
  {
    id: 'ink',
    label: '墨白',
    desc: '黑字白纸，克制，适合观点和深度内容',
    accent: '#111111',
    accentSoft: '#EFEFEC',
    accentLine: '#CFCFCA',
    bg: '#F7F7F5',
    cardBg: '#FFFFFF',
    mutedBg: '#EFEFEC',
    darkBg: '#111111',
    ink: '#0A0A0A',
    ink2: '#53534D',
    ink3: '#8C8C86',
    line: '#E3E3DE',
  },
  {
    id: 'cream',
    label: '奶油黄',
    desc: '暖而不腻，适合生活方式和复盘',
    accent: '#96590A',
    accentSoft: '#FEF6DC',
    accentLine: '#F3D58A',
    bg: '#FBF8EF',
    cardBg: '#FFFDF7',
    mutedBg: '#F5EFDF',
    darkBg: '#2A2112',
    ink: '#1A160D',
    ink2: '#5B5240',
    ink3: '#918670',
    line: '#E9E0CB',
  },
  {
    id: 'rose',
    label: '雾粉',
    desc: '低饱和玫瑰灰，适合情绪和成长话题',
    accent: '#A3465D',
    accentSoft: '#F8ECEF',
    accentLine: '#E6BFC9',
    bg: '#FAF6F6',
    cardBg: '#FFFFFF',
    mutedBg: '#F3EAEC',
    darkBg: '#2B171D',
    ink: '#1C1214',
    ink2: '#5E4D52',
    ink3: '#96858A',
    line: '#EADDE0',
  },
  {
    id: 'matcha',
    label: '抹茶',
    desc: '安静的苔绿，适合效率和习惯',
    accent: '#4F6E25',
    accentSoft: '#EEF3E4',
    accentLine: '#C5D6A6',
    bg: '#F7F8F2',
    cardBg: '#FFFFFF',
    mutedBg: '#EEF1E6',
    darkBg: '#1B2412',
    ink: '#12160C',
    ink2: '#4F5745',
    ink3: '#868E7B',
    line: '#DFE4D3',
  },
  {
    id: 'theme',
    label: '跟排版一致',
    desc: '自动继承当前公众号文章的主题色板',
    accent: '#6D3BF2',
    accentSoft: '#F2EEFF',
    accentLine: '#C9B8FC',
    bg: '#F7F7FA',
    cardBg: '#FFFFFF',
    mutedBg: '#F1F1F6',
    darkBg: '#161822',
    ink: '#0A0A0A',
    ink2: '#525263',
    ink3: '#8A8A9E',
    line: '#E4E4EE',
  },
]

const LEGACY_PRESET_MAP = {
  manual: 'editorial',
  notebook: 'editorial',
  chalkboard: 'emerald',
}

export const FONT_FAMILIES = {
  noto: '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif',
  pingfang: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif',
  mono: '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace',
}

export const DEFAULT_XHS_TWEAKS = {
  preset: 'claude',
  accent: '',
  accent2: '',
  surface: '',
  cardBg: '',
  ink: '',
  scale: 1,
  density: 1,
  radius: 20,
  font: 'noto',
  decor: 'auto',
  decorScope: 'smart',
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function resolvePresetConfig({ deckStyle = 'tech', tweaks = {} } = {}) {
  const merged = { ...DEFAULT_XHS_TWEAKS, ...(tweaks || {}) }
  let presetId = merged.preset
  if (presetId && LEGACY_PRESET_MAP[presetId]) {
    presetId = LEGACY_PRESET_MAP[presetId]
  }
  if (!presetId) {
    presetId = deckStyle === 'editorial' ? 'editorial' : deckStyle === 'bold' ? 'bold' : 'claude'
  }
  return XHS_STYLE_PRESETS.find(p => p.id === presetId) || XHS_STYLE_PRESETS[0]
}

export function applyXhsPresetSwitch(tweaks = {}, presetId = 'claude') {
  return {
    ...DEFAULT_XHS_TWEAKS,
    ...(tweaks || {}),
    preset: presetId,
    accent: '',
    accent2: '',
    surface: '',
    cardBg: '',
    ink: '',
  }
}

export function buildXhsRenderOptions(payload = {}, extra = {}) {
  const src = payload && typeof payload === 'object' ? payload : {}
  const mode = extra.mode ?? src.mode ?? undefined
  const templateSnapshot = extra.templateSnapshot ?? src.templateSnapshot ?? null
  const snapTweaks = templateSnapshot?.spec?.tweaks && typeof templateSnapshot.spec.tweaks === 'object'
    ? templateSnapshot.spec.tweaks
    : null
  const snapPalette = templateSnapshot?.spec?.palette && typeof templateSnapshot.spec.palette === 'object'
    ? templateSnapshot.spec.palette
    : null
  const baseSnapTweaks = templateSnapshot?.spec
    ? {
      ...(snapTweaks || {}),
      ...(snapPalette?.paper && !snapTweaks?.surface ? { surface: snapPalette.paper } : {}),
      ...(snapPalette?.ink && !snapTweaks?.ink ? { ink: snapPalette.ink } : {}),
      ...(snapPalette?.primary && !snapTweaks?.accent ? { accent: snapPalette.primary } : {}),
      ...(snapPalette?.accent && !snapTweaks?.accent2 ? { accent2: snapPalette.accent } : {}),
    }
    : null
  const rawTweaks = extra.tweaks ?? src.tweaks ?? null
  const hasExplicitTweaks = Boolean(rawTweaks && typeof rawTweaks === 'object' && Object.keys(rawTweaks).length > 0)
  const tweaks = hasExplicitTweaks
    ? { ...DEFAULT_XHS_TWEAKS, ...(baseSnapTweaks && !rawTweaks.preset ? baseSnapTweaks : {}), ...rawTweaks }
    : { ...DEFAULT_XHS_TWEAKS, ...(baseSnapTweaks || {}) }
  return {
    ...extra,
    ...(mode !== undefined ? { mode } : {}),
    ...(templateSnapshot ? { templateSnapshot } : {}),
    deckStyle: extra.deckStyle ?? src.deckStyle ?? templateSnapshot?.spec?.deckStyle ?? 'tech',
    designPrompt: extra.designPrompt ?? src.designPrompt ?? '',
    styleId: extra.styleId ?? src.styleId ?? extra.kitId ?? src.kitId ?? '',
    kitId: extra.kitId ?? src.kitId ?? extra.styleId ?? src.styleId ?? '',
    artDirection: extra.artDirection ?? src.artDirection ?? null,
    customCss: extra.customCss ?? src.customCss ?? templateSnapshot?.spec?.sharedCss ?? '',
    tweaks,
  }
}

export function resolveXhsThemeVars({ deckStyle = 'tech', palette = {}, tweaks = {}, templateSnapshot = null } = {}) {
  const hasTweaks = Boolean(tweaks && typeof tweaks === 'object' && Object.keys(tweaks).length > 0)
  const effectiveTweaks = !hasTweaks && templateSnapshot?.spec
    ? buildXhsRenderOptions({ templateSnapshot, deckStyle }).tweaks
    : tweaks
  const merged = { ...DEFAULT_XHS_TWEAKS, ...(effectiveTweaks || {}) }
  const base = resolvePresetConfig({ deckStyle, tweaks: effectiveTweaks })
  const useThemePalette = base.id === 'theme' && palette?.main

  const accent = merged.accent || (useThemePalette ? palette.main : base.accent)
  const accent2 = merged.accent2 || accent
  const accentSoft = useThemePalette ? (palette.tint || base.accentSoft) : base.accentSoft
  const accentLine = useThemePalette ? (palette.line || base.accentLine) : base.accentLine
  const bg = merged.surface || (useThemePalette ? (palette.soft || base.bg) : base.bg)
  const cardBg = merged.cardBg || base.cardBg
  const ink = merged.ink || base.ink
  const scale = typeof merged.scale === 'number' && Number.isFinite(merged.scale) ? merged.scale : 1
  const density = typeof merged.density === 'number' && Number.isFinite(merged.density) ? merged.density : 1
  const radius = typeof merged.radius === 'number' && Number.isFinite(merged.radius) ? merged.radius : 20
  const fontStack = FONT_FAMILIES[merged.font] || FONT_FAMILIES.noto

  return {
    '--xhs-accent': accent,
    '--xhs-accent-2': accent2,
    '--xhs-tint': accentSoft,
    '--xhs-accent-line': accentLine,
    '--xhs-bg': bg,
    '--xhs-card': cardBg,
    '--xhs-muted-bg': base.mutedBg,
    '--xhs-dark': base.darkBg,
    '--xhs-ink': ink,
    '--xhs-ink2': base.ink2,
    '--xhs-ink3': base.ink3,
    '--xhs-line': base.line,
    '--xhs-scale': String(scale),
    '--xhs-density': String(density),
    '--xhs-radius': `${radius}px`,
    '--xhs-font': fontStack,
    '--xhs-mono': FONT_FAMILIES.mono,
  }
}

export function themeVarsToCssText(vars) {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ')
}

export const XHS_ARTBOARD_CSS = `
.xhs-artboard, .xhs-artboard * {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}
.xhs-artboard.is-bleed {
  padding: 0;
  gap: 0;
}
.xhs-artboard {
  width: 1080px;
  height: 1440px;
  padding: calc(62px * var(--xhs-density, 1)) calc(68px * var(--xhs-density, 1)) calc(48px * var(--xhs-density, 1));
  background: var(--xhs-bg, #F7F7FA);
  color: var(--xhs-ink, #0A0A0A);
  font-family: var(--xhs-font, "Noto Sans SC", "PingFang SC", sans-serif);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  font-size: calc(26px * var(--xhs-scale, 1));
  line-height: 1.45;
  gap: calc(22px * var(--xhs-density, 1));
  position: relative;
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}
.xhs-restored-end { flex:1; min-height:0; display:flex; flex-direction:column; position:relative; overflow:hidden; }
.xhs-restored-end .xhs-restored-art { position:absolute; inset:0; clip-path:inset(60% 0 0); }
.xhs-restored-end .xhs-restored-art svg { width:100%; height:100%; display:block; }
.xhs-restored-end > .cd-main { flex:0 0 59%; gap:12px; padding:12px 32px 26px; overflow-wrap:anywhere; }
.xhs-restored-end > .cd-main:has(> :nth-child(5)) { justify-content:space-between; }
.xhs-restored-end > .cd-main > * { flex:none; }
.xhs-restored-end header { display:flex; justify-content:space-between; color:var(--xhs-accent); letter-spacing:3px; font-size:24px; }
.xhs-restored-end h1 { font:700 78px/1.24 "Songti SC",serif; margin:30px 0 12px; }
.xhs-restored-end p { font-size:40px; line-height:1.45; text-wrap:pretty; margin:0; }
.xhs-restored-end strong { margin-top:-10px; font:600 56px/1.25 monospace; color:var(--xhs-accent); }
.xhs-restored-end footer { margin-top:auto; position:relative; padding:0 32px 46px; font:700 42px/1.45 "Songti SC",serif; }
.xhs-restored-end small { display:block; margin-top:14px; font:27px/1.4 sans-serif; color:var(--xhs-accent); }
.xhs-artboard > .xhs-ambient-decor {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 0;
  overflow: hidden;
}
.xhs-artboard > :not(.xhs-ambient-decor) {
  z-index: 1;
}
.xhs-artboard :where(h1, h2, h3, h4, strong, b) {
  line-height: 1.28;
}
.xhs-artboard :where(p, li, span, div, td, th) {
  line-height: 1.45;
}
.xhs-artboard.is-dark-artboard {
  background: #12131A;
  color: #F7F8FC;
  --xhs-bg: #12131A !important;
  --xhs-card: #1C1E2A !important;
  --xhs-muted-bg: #232636 !important;
  --xhs-ink: #F7F8FC !important;
  --xhs-ink2: #A6ACCD !important;
  --xhs-ink3: #6E7494 !important;
  --xhs-line: #2E3247 !important;
}
.cd-ribbon {
  position: absolute;
  top: -20px;
  right: 76px;
  width: 240px;
  height: 210px;
  background: linear-gradient(155deg, color-mix(in srgb, var(--xhs-accent) 26%, #FFFFFF), color-mix(in srgb, var(--xhs-accent) 8%, #FFFFFF));
  clip-path: polygon(24% 0%, 100% 0%, 74% 100%, 0% 78%);
  border-radius: 0 0 28px 28px;
  pointer-events: none;
  z-index: 0;
}
.cd-header {
  display: flex;
  flex-direction: column;
  gap: 12px;
  position: relative;
  z-index: 1;
}
.cd-eyebrow-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.cd-eyebrow {
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 800;
  color: var(--xhs-accent, #6D3BF2);
  letter-spacing: 0.01em;
  line-height: 1.3;
}
.cd-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 18px;
  border-radius: 999px;
  background: #E5F7ED;
  color: #15803D;
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 800;
  line-height: 1.2;
}
.cd-accent-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 18px;
  border-radius: 999px;
  background: var(--xhs-tint, #F2EEFF);
  color: var(--xhs-accent, #6D3BF2);
  border: 1px solid var(--xhs-accent-line, #C9B8FC);
  font-size: calc(21px * var(--xhs-scale, 1));
  font-weight: 800;
  line-height: 1.2;
}
.cd-eyebrow-sub {
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 600;
  color: var(--xhs-ink2, #525263);
}
.cd-title {
  font-size: calc(56px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1.2;
  letter-spacing: -0.02em;
}
.cd-title-xl {
  font-size: calc(70px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1.18;
  letter-spacing: -0.025em;
}
.cd-hl {
  color: var(--xhs-accent, #6D3BF2);
}
.cd-sub {
  font-size: calc(25px * var(--xhs-scale, 1));
  font-weight: 500;
  color: var(--xhs-ink2, #525263);
  line-height: 1.45;
}
.cd-main {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: calc(20px * var(--xhs-density, 1));
  position: relative;
  z-index: 1;
}
.cd-code-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.cd-code-pill {
  display: inline-flex;
  align-items: center;
  padding: 8px 18px;
  border-radius: 10px;
  background: var(--xhs-muted-bg, #F1F1F6);
  color: var(--xhs-ink, #0A0A0A);
  font-family: var(--xhs-mono, monospace);
  font-size: calc(21px * var(--xhs-scale, 1));
  font-weight: 700;
}
.cd-dark-pill {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  align-self: flex-start;
  padding: 14px 26px;
  border-radius: 14px;
  background: var(--xhs-dark, #160B38);
  color: #FFFFFF;
  font-size: calc(26px * var(--xhs-scale, 1));
  font-weight: 800;
}
.cd-outline-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.cd-outline-tag {
  display: inline-flex;
  align-items: center;
  padding: 10px 22px;
  border-radius: 12px;
  background: var(--xhs-card, #FFFFFF);
  border: 2px solid var(--xhs-accent-line, #C9B8FC);
  color: var(--xhs-accent, #6D3BF2);
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 800;
}
.cd-card, .cd-table-card, .xhs-artboard :where(.cd-panel) {
  background: var(--xhs-card, #FFFFFF);
  border: 1.5px solid var(--xhs-line, #E4E4EE);
  border-radius: var(--xhs-radius, 20px);
  padding: calc(24px * var(--xhs-density, 1)) calc(28px * var(--xhs-density, 1));
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 6px 24px rgba(15, 15, 35, 0.03);
}
.xhs-artboard :where(.cd-panel > strong) {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 800;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1.3;
}
.xhs-artboard :where(.cd-panel > p) {
  font-size: calc(22px * var(--xhs-scale, 1));
  color: var(--xhs-ink2, #525263);
  line-height: 1.48;
}
.cd-grow {
  flex: 1;
  justify-content: space-between;
}
.cd-section-tag {
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 800;
  color: var(--xhs-ink, #0A0A0A);
}
.cd-section-tag.is-accent {
  color: var(--xhs-accent, #6D3BF2);
}
.cd-table {
  width: 100%;
  border-collapse: collapse;
}
.cd-table th {
  text-align: left;
  font-size: calc(20px * var(--xhs-scale, 1));
  font-weight: 700;
  color: var(--xhs-ink3, #8A8A9E);
  padding: 8px 10px 12px 0;
  border-bottom: 1.5px solid var(--xhs-line, #E4E4EE);
}
.cd-table td {
  padding: 14px 10px 14px 0;
  border-bottom: 1px solid var(--xhs-line, #E4E4EE);
  font-size: calc(23px * var(--xhs-scale, 1));
  color: var(--xhs-ink, #0A0A0A);
  vertical-align: middle;
}
.cd-table tr:last-child td {
  border-bottom: none;
}
.cd-table td.is-bold {
  font-weight: 800;
  width: 28%;
}
.cd-table td.is-muted {
  color: var(--xhs-ink2, #525263);
}
.cd-alert-bar {
  padding: 14px 20px;
  border-radius: 12px;
  background: #FFF1F0;
  color: #E11D48;
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 800;
  display: flex;
  align-items: center;
  gap: 10px;
}
.cd-flow-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(34px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1;
}
.cd-dark-panel {
  background: var(--xhs-dark, #160B38);
  color: #FFFFFF;
  border-radius: calc(var(--xhs-radius, 20px) - 4px);
  padding: 20px 26px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.cd-dark-panel-title {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 900;
  color: #FFFFFF;
}
.cd-dark-panel-tag {
  font-size: calc(21px * var(--xhs-scale, 1));
  font-weight: 700;
  color: #D8CEFF;
  background: rgba(255, 255, 255, 0.12);
  padding: 6px 16px;
  border-radius: 999px;
}
.cd-card.cd-grow + .cd-col-grid:has(> .cd-bento > .cd-bento-body) {
  flex: 0 0 auto;
}
.cd-col-grid {
  display: grid;
  grid-template-columns: repeat(var(--cols, 3), minmax(0, 1fr));
  gap: 16px;
  flex: 1;
}
.cd-metrics-grid {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.cd-metrics-grid .cd-metric-num {
  overflow-wrap: anywhere;
}
.cd-bento {
  background: var(--xhs-card, #FFFFFF);
  border: 1.5px solid var(--xhs-line, #E4E4EE);
  border-radius: calc(var(--xhs-radius, 20px) - 4px);
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 14px;
}
.cd-bento.is-tint {
  background: var(--xhs-tint, #F2EEFF);
  border-color: var(--xhs-accent-line, #C9B8FC);
}
.cd-bento-title {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-accent, #6D3BF2);
  line-height: 1.25;
}
.cd-bento-title.is-ink {
  color: var(--xhs-ink, #0A0A0A);
}
.cd-bento-body {
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 500;
  color: var(--xhs-ink2, #525263);
  line-height: 1.5;
}
.cd-metric-num {
  font-size: calc(50px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-accent, #6D3BF2);
  line-height: 1.08;
  letter-spacing: -0.02em;
}
.cd-metric-label {
  font-size: calc(21px * var(--xhs-scale, 1));
  font-weight: 700;
  color: var(--xhs-ink2, #525263);
}
.cd-metric-sub {
  font-size: calc(19px * var(--xhs-scale, 1));
  color: var(--xhs-ink3, #8A8A9E);
  line-height: 1.4;
}
.cd-kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 28px;
  padding: 20px 26px;
  background: var(--xhs-card, #FFFFFF);
  border: 1.5px solid var(--xhs-line, #E4E4EE);
  border-radius: var(--xhs-radius, 20px);
}
.cd-kv-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cd-kv-k {
  font-size: calc(19px * var(--xhs-scale, 1));
  font-weight: 600;
  color: var(--xhs-ink3, #8A8A9E);
}
.cd-kv-v {
  font-size: calc(24px * var(--xhs-scale, 1));
  font-weight: 800;
  color: var(--xhs-ink, #0A0A0A);
}
.cd-step-list {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  flex: 1;
}
.cd-step-item {
  display: flex;
  align-items: flex-start;
  gap: 18px;
  padding: 22px 24px;
  border-radius: calc(var(--xhs-radius, 20px) - 2px);
  background: var(--xhs-muted-bg, #F1F1F6);
  flex: 1;
}
.cd-step-num {
  width: 42px;
  height: 42px;
  border-radius: 999px;
  background: var(--xhs-accent, #6D3BF2);
  color: #FFFFFF;
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  margin-top: 2px;
}
.cd-step-content {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}
.cd-step-title {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1.3;
}
.cd-step-desc {
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 500;
  color: var(--xhs-ink2, #525263);
  line-height: 1.45;
}
.cd-slot {
  border: 2.5px dashed var(--xhs-accent-line, #C9B8FC);
  background: color-mix(in srgb, var(--xhs-tint, #F2EEFF) 72%, #FFFFFF);
  border-radius: var(--xhs-radius, 20px);
  padding: 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  min-height: 240px;
  flex: 1;
}
.cd-slot-title {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 900;
  color: var(--xhs-accent, #6D3BF2);
}
.cd-slot-sub {
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 600;
  color: var(--xhs-accent, #6D3BF2);
  opacity: 0.85;
}
.cd-shot-window {
  background: var(--xhs-card, #FFFFFF);
  border: 1.5px solid var(--xhs-line, #E4E4EE);
  border-radius: var(--xhs-radius, 20px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  flex: 0 1 auto;
  min-height: 180px;
  max-height: 520px;
  box-shadow: 0 8px 28px rgba(15, 15, 35, 0.06);
}
.cd-shot-bar {
  height: 42px;
  padding: 0 18px;
  background: var(--xhs-muted-bg, #F1F1F6);
  border-bottom: 1px solid var(--xhs-line, #E4E4EE);
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  position: relative;
  z-index: 2;
}
.cd-shot-dot {
  width: 11px;
  height: 11px;
  border-radius: 999px;
}
.cd-shot-label {
  margin-left: auto;
  font-size: 16px;
  font-weight: 800;
  color: var(--xhs-accent, #6D3BF2);
  background: var(--xhs-tint, #F2EEFF);
  padding: 2px 10px;
  border-radius: 6px;
}
.cd-shot-frame {
  width: 100%;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  position: relative;
  background: var(--xhs-muted-bg, #F1F1F6);
}
.cd-shot-img {
  width: 100%;
  height: auto;
  max-height: 460px;
  flex: 1;
  min-height: 0;
  object-fit: contain;
  object-position: 50% 50%;
  display: block;
}
.cd-callout {
  background: var(--xhs-tint, #F2EEFF);
  border: 1.5px solid var(--xhs-accent-line, #C9B8FC);
  border-radius: calc(var(--xhs-radius, 20px) - 2px);
  padding: 20px 26px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cd-callout-line {
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 800;
  color: var(--xhs-ink, #0A0A0A);
  line-height: 1.45;
}
.cd-cover-wave {
  margin: 0 calc(-68px * var(--xhs-density, 1)) calc(-48px * var(--xhs-density, 1));
  padding: 36px calc(68px * var(--xhs-density, 1)) 40px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--xhs-accent) 22%, #FFFFFF), color-mix(in srgb, var(--xhs-accent) 10%, #FFFFFF));
  border-top: 1px solid var(--xhs-accent-line, #C9B8FC);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}
.cd-wave-meta {
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 700;
  color: var(--xhs-ink, #0A0A0A);
}
.cd-wave-cta {
  padding: 12px 26px;
  border-radius: 999px;
  background: #FFFFFF;
  color: var(--xhs-ink, #0A0A0A);
  font-size: calc(22px * var(--xhs-scale, 1));
  font-weight: 800;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.06);
}
.cd-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: calc(20px * var(--xhs-scale, 1));
  font-weight: 600;
  color: var(--xhs-ink3, #8A8A9E);
  padding-top: 4px;
  position: relative;
  z-index: 1;
}
.cd-footer > :only-child {
  flex: 1;
  width: 100%;
}

/* === 流派 B：说明书（大号数字 + 黄色标签工具手册风）=== */
.mn-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 18px;
  border-bottom: 2.5px solid #111111;
  font-size: calc(24px * var(--xhs-scale, 1));
  font-weight: 900;
  color: #111111;
}
.mn-formula-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.mn-io-label {
  font-size: calc(25px * var(--xhs-scale, 1));
  font-weight: 700;
  color: #78746C;
}
.mn-io-row {
  display: flex;
  align-items: center;
  gap: 22px;
  flex-wrap: wrap;
}
.mn-io-huge {
  font-size: calc(74px * var(--xhs-scale, 1));
  font-weight: 900;
  color: #111111;
  line-height: 1.08;
  letter-spacing: -0.03em;
}
.mn-yellow-tag {
  display: inline-flex;
  align-items: center;
  padding: 12px 26px;
  background: #FACC15;
  color: #111111;
  font-size: calc(30px * var(--xhs-scale, 1));
  font-weight: 900;
  transform: rotate(-2.2deg);
  box-shadow: 0 4px 12px rgba(0,0,0,0.08);
}
.mn-yellow-box {
  display: inline-flex;
  align-items: center;
  padding: 6px 18px;
  background: #FACC15;
  color: #111111;
  font-size: calc(27px * var(--xhs-scale, 1));
  font-weight: 900;
}
.mn-spec-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 2px solid #111111;
  border-bottom: 2px solid #111111;
}
.mn-spec-cell {
  padding: 18px 20px;
  border-right: 1.5px solid #111111;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mn-spec-cell:first-child {
  padding-left: 4px;
}
.mn-spec-cell:last-child {
  border-right: none;
}
.mn-spec-k {
  font-size: calc(20px * var(--xhs-scale, 1));
  font-weight: 600;
  color: #78746C;
}
.mn-spec-v {
  font-size: calc(28px * var(--xhs-scale, 1));
  font-weight: 900;
  color: #111111;
  line-height: 1.25;
}
.mn-step-hero {
  display: flex;
  align-items: center;
  gap: 32px;
}
.mn-giant-num {
  font-size: calc(134px * var(--xhs-scale, 1));
  font-weight: 900;
  color: #111111;
  line-height: 0.86;
  letter-spacing: -0.05em;
  font-family: "Arial Black", "Helvetica Neue", var(--xhs-font);
}
.mn-frame-box {
  background: #FFFFFF;
  border: 2.5px solid #111111;
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  flex: 1;
  min-height: 0;
}
.mn-pin-num {
  width: 38px;
  height: 38px;
  border-radius: 999px;
  background: #111111;
  color: #FFFFFF;
  font-size: 21px;
  font-weight: 900;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

${notebookCss}

/* === 流派 C：黑板（粉笔字 + 磁吸贴课堂板书风）=== */
.cb-board {
  background: radial-gradient(circle at 30% 25%, #2D4D3F 0%, #223B30 70%, #1C3128 100%);
  border: 20px solid #6E4E32;
  box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.32);
  color: #F6F8F6;
}
.cb-chalk-yellow {
  color: #F6D365;
}
.cb-chalk-underline {
  text-decoration: underline wavy #F6D365;
  text-underline-offset: 10px;
}
.cb-pinned-paper {
  background: #FFFFFF;
  color: #18181B;
  border-radius: 12px;
  padding: 30px 28px 24px;
  position: relative;
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.28);
  transform: rotate(-0.6deg);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  flex: 1;
  min-height: 0;
}
.cb-magnet {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  position: absolute;
  top: -15px;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.35), inset 0 3px 5px rgba(255, 255, 255, 0.4);
  z-index: 5;
}
.cb-chalk-tray {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 10px;
  border-top: 2px solid rgba(255, 255, 255, 0.16);
  color: #B7D0C4;
  font-size: calc(20px * var(--xhs-scale, 1));
  font-weight: 700;
}

/* ==================== 1. 复古科技报纸 / 纽约客专栏原语 (.ny-*) ==================== */
.ny-masthead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  border-top: 3px solid var(--xhs-ink);
  border-bottom: 1px solid var(--xhs-ink);
  padding: 10px 0;
  font-family: var(--xhs-mono);
  font-size: 18px;
  line-height: 1.2;
  letter-spacing: 0.08em;
  color: var(--xhs-ink2);
  text-transform: uppercase;
}
.ny-kicker {
  font-family: var(--xhs-mono);
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 0.09em;
  color: var(--xhs-accent);
  text-transform: uppercase;
  line-height: 1.3;
}
.ny-serif-title {
  margin: 0;
  font-family: Georgia, "Songti SC", "Noto Serif SC", serif;
  font-size: calc(60px * var(--xhs-scale, 1));
  font-weight: 900;
  line-height: 1.15;
  letter-spacing: -0.02em;
  color: var(--xhs-ink);
}
.ny-pullquote {
  margin: 0;
  padding: 0 0 8px;
  border-bottom: 2px solid var(--xhs-accent);
  font-family: Georgia, "Songti SC", "Noto Serif SC", serif;
  font-size: calc(30px * var(--xhs-scale, 1));
  font-weight: 800;
  line-height: 1.38;
  color: var(--xhs-ink);
}
.ny-dropcap {
  float: left;
  font-family: Georgia, "Songti SC", "Noto Serif SC", serif;
  font-size: calc(74px * var(--xhs-scale, 1));
  font-weight: 900;
  line-height: 0.86;
  padding: 6px 12px 0 0;
  color: var(--xhs-ink);
}
.ny-cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 28px;
  flex: 1;
  min-height: 0;
}
.ny-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.ny-cols > .ny-col + .ny-col {
  border-left: 1px solid var(--xhs-line);
  padding-left: 28px;
}
.ny-fig {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--xhs-line);
  background: var(--xhs-card);
}
.ny-fig img {
  width: 100%;
  height: auto;
  display: block;
  object-fit: cover;
}
.ny-fig-cap {
  font-family: var(--xhs-mono);
  font-size: 18px;
  line-height: 1.35;
  color: var(--xhs-ink3);
}
.ny-ledger {
  display: flex;
  height: 14px;
  width: 100%;
  background: var(--xhs-muted-bg);
  border: 1px solid var(--xhs-line);
  overflow: hidden;
}
.ny-ledger-fill {
  background: var(--xhs-accent);
  height: 100%;
}
.ny-endmark {
  display: inline-block;
  color: var(--xhs-ink);
  font-size: 18px;
  line-height: 1;
}

/* ==================== 2. 瑞士大字报 + 荧光笔批注原语 (.sw-* / .hl-mark) ==================== */
.sw-heavy-rule,
.swiss-heavy-rule {
  width: 100%;
  border: 0;
  border-top: 3px solid var(--xhs-ink);
  margin: 0;
}
.sw-rule,
.swiss-rule {
  width: 100%;
  border: 0;
  border-top: 1px solid var(--xhs-line);
  margin: 0;
}
.sw-anchor {
  font-size: calc(88px * var(--xhs-scale, 1));
  font-weight: 900;
  line-height: 0.96;
  letter-spacing: -0.04em;
  color: var(--xhs-ink);
}
.hl-mark {
  background: linear-gradient(180deg, transparent 52%, rgba(250, 204, 21, 0.5) 52%, rgba(250, 204, 21, 0.5) 92%, transparent 92%);
  padding: 0 4px;
}
.sw-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px 32px;
}
.sw-cell {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--xhs-line);
}
.sw-note {
  padding: 18px 22px;
  background: var(--xhs-tint);
  border-left: 5px solid var(--xhs-accent);
  font-size: calc(23px * var(--xhs-scale, 1));
  line-height: 1.48;
  color: var(--xhs-ink);
}

/* ==================== 3. Monocle 日系深度杂志原语 (.mo-*) ==================== */
.mo-issue-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--xhs-line);
  font-family: var(--xhs-mono);
  font-size: 18px;
  letter-spacing: 0.1em;
  color: var(--xhs-ink3);
  text-transform: uppercase;
}
.mo-giant-num {
  font-family: Georgia, "Songti SC", "Noto Serif SC", serif;
  font-size: calc(96px * var(--xhs-scale, 1));
  font-weight: 400;
  line-height: 0.88;
  color: var(--xhs-line);
  letter-spacing: -0.04em;
}
.mo-body-with-rail {
  display: grid;
  grid-template-columns: 44px 1fr;
  gap: 24px;
  flex: 1;
  min-height: 0;
}
.mo-rail {
  writing-mode: vertical-rl;
  font-size: 18px;
  letter-spacing: 0.16em;
  color: var(--xhs-ink3);
  border-right: 1px solid var(--xhs-line);
  padding-right: 14px;
  display: flex;
  align-items: flex-start;
}
.mo-split {
  display: grid;
  grid-template-columns: 0.36fr 0.64fr;
  gap: 28px;
  align-items: start;
}
.mo-hairline-item {
  padding: 18px 0;
  border-top: 1px solid var(--xhs-line);
}
.mo-letter-end {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 28px 32px;
  background: var(--xhs-card);
  border-top: 2px solid var(--xhs-ink);
  border-bottom: 1px solid var(--xhs-line);
}

/* ==================== 4. 工业工具说明书原语 (.ind-*) ==================== */
.ind-frame {
  border: 2px solid var(--xhs-ink);
  background: var(--xhs-card);
  padding: 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.ind-tag {
  display: inline-flex;
  align-items: center;
  padding: 5px 12px;
  background: var(--xhs-ink);
  color: #FFFFFF;
  font-family: var(--xhs-mono);
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.06em;
  line-height: 1.2;
}
.ind-tag-accent {
  background: var(--xhs-accent);
  color: #FFFFFF;
}
.ind-tag-tint {
  background: var(--xhs-tint);
  color: var(--xhs-accent);
  border: 1px solid var(--xhs-accent-line);
}
.ind-giant-num {
  font-family: var(--xhs-mono);
  font-size: calc(88px * var(--xhs-scale, 1));
  font-weight: 900;
  line-height: 0.92;
  letter-spacing: -0.04em;
  color: var(--xhs-accent);
}
.ind-io-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding: 18px 22px;
  background: var(--xhs-dark);
  color: #FFFFFF;
}
.ind-io-bar * {
  color: #FFFFFF;
}
.ind-spec-row {
  display: grid;
  grid-template-columns: 160px 1fr;
  gap: 18px;
  padding: 14px 0;
  border-bottom: 1.5px solid var(--xhs-line);
  align-items: baseline;
}
.ind-tear-note {
  padding: 18px 22px;
  background: var(--xhs-dark);
  color: #FFFFFF;
  border-top: 2px dashed rgba(255, 255, 255, 0.35);
}
.ind-tear-note * {
  color: #FFFFFF;
}

/* Report and feature spreads share the page grid, with independent type and ink. */
.xhs-artboard .spread-head, .spread-foot {
  flex-direction: row;
  justify-content: space-between;
  align-items: baseline;
  gap: 24px;
  font: 600 22px/1.3 var(--xhs-mono);
  letter-spacing: .05em;
  overflow-wrap: anywhere;
}
.spread-head { padding-bottom: 18px; border-bottom: 2px solid var(--xhs-ink); }
.spread-head > :last-child { white-space: nowrap; }
.spread-foot { border-top: 1px solid var(--xhs-line); padding-top: 16px; color: var(--xhs-ink2); }
.spread-main {
  --body-size: 36px;
  --hero-size: 82px;
  overflow-wrap: anywhere;
  gap: calc(32px * var(--xhs-density));
  padding: 16px 0;
}
.spread-main > * { flex: none; }
.spread-main.is-opening { --hero-size: 108px; justify-content: space-evenly; }
.spread-main.is-dense { --hero-size: 66px; --body-size: 30px; gap: 20px; }
.spread-main .spread-title {
  font-size: calc(var(--hero-size) * var(--xhs-scale));
  line-height: 1.17;
  letter-spacing: -.035em;
  font-weight: 900;
  text-wrap: balance;
}
.spread-lead { font-size: calc(var(--body-size) * 1.23 * var(--xhs-scale)); color: var(--xhs-accent); font-weight: 700; margin-top: 22px; }
.spread-main .spread-image { overflow: hidden; }
.spread-image .cd-shot-img { display: block; width: 100%; height: 420px; max-height: none; }
.is-dense .spread-image img { height: 290px; }
.spread-main .spread-rows { display: grid; gap: 0; flex: 1 0 auto; align-content: space-evenly; }
.is-opening .spread-rows { flex: none; }
.spread-main .spread-row {
  padding: 22px 0;
  border-top: 1px solid var(--xhs-line);
  font-size: calc(var(--body-size) * var(--xhs-scale));
  color: var(--xhs-ink2);
}
.spread-row strong { color: var(--xhs-ink); font-weight: 800; }
.spread-main .spread-pairs { grid-template-columns: repeat(2,minmax(0,1fr)); column-gap: 36px; }
.spread-pairs strong { display: block; margin-bottom: 12px; }
.spread-pairs .spread-row:only-child { grid-column: 1 / -1; }
.spread-pairs .spread-value {
  display: block;
  font-size: 1.55em;
  font-weight: 800;
  color: var(--xhs-accent);
  font-variant-numeric: tabular-nums;
}
.spread-main .spread-note { font-size: calc(var(--body-size) * var(--xhs-scale)); font-weight: 650; }
.tc-head::before { content: ""; width: 48px; height: 21px; background: var(--xhs-accent); transform: skew(-18deg); }
.tc-head > :first-child { margin-right: auto; }
.tc-report .spread-title { max-width: 10em; }
.tc-report .tc-term { padding: 36px 40px; gap: 0; border-radius: 6px; box-shadow: none; }
.tc-report .tc-term-bar { font-size: 22px; border: none; padding-bottom: 24px; letter-spacing: .09em; }
.tc-report .tc-term-bar::after { content: ""; width: 144px; height: 16px; background: repeating-linear-gradient(90deg,#93c5fd 0 2px, transparent 2px 12px); }
.tc-report .tc-term .spread-row { color: #f8fafc; border-color: #334155; }
.tc-report .tc-term strong { color: #93c5fd; }
.tc-report .spread-rows:not(.spread-pairs) > .spread-row { display: grid; grid-template-columns: 26% 1fr; gap: 24px; }
.tc-report .spread-note { padding-left: 24px; border-left: 9px solid var(--xhs-accent); }
.ed-feature .spread-title { max-width: 9em; }
.ed-feature.is-opening .spread-title::before {
  content: "“";
  display: block;
  font: 180px/.58 Georgia, serif;
  margin-left: -.06em;
  color: var(--xhs-accent);
}
.ed-feature .spread-lead { font-weight: 500; }
.ed-feature .ed-asym strong { font-size: .88em; padding-top: .13em; }
.ed-feature .spread-note { margin-left: 34%; padding-top: 18px; border-top: 3px solid var(--xhs-accent); }
.is-dense .spread-row { padding: 14px 0; }
.is-dense.ed-feature .spread-title::before { font-size: 112px; }

/* Three print families. Keep their type and rules local to each spread. */
.print-head, .print-foot {
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
  font: 600 22px/1.35 var(--xhs-mono);
  color: var(--xhs-ink);
  overflow-wrap: anywhere;
}
.print-foot { border-top: 1px solid var(--xhs-ink); padding-top: 14px; }
.print-head > :last-child, .print-foot > :last-child { flex: none; }
.print-sheet { --body-size: 34px; --hero-size: 78px; }
.print-sheet .print-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2.6fr);
  align-items: baseline;
  gap: 28px;
}
.print-sheet .print-entry strong { line-height: 1.32; }
.print-sheet .print-entry > * { min-width: 0; }
.print-sheet .spread-pairs .print-entry { display: block; }
.print-sheet .spread-pairs .print-entry:last-child:nth-child(odd) { grid-column: 1 / -1; }
.print-sheet .spread-image img { flex: none; }
.print-sheet.is-dense .spread-image img { height: 260px; }
.print-sheet.is-dense .spread-lead { margin-top: 12px; }
.print-sheet .spread-title { margin: 0; }
.print-sheet .spread-rows { min-width: 0; }
.print-sheet .print-index { font: 700 .78em/1 var(--xhs-mono); margin-right: .7em; }
.print-sheet .print-quote { text-wrap: balance; }
.print-sheet .print-quote::before { content: '“'; color: var(--xhs-accent); }
.print-sheet .print-quote::after { content: '”'; color: var(--xhs-accent); }

/* Swiss proof: one typographic focal point, one stroke of ink. */
.sw-head { border-top: 12px solid var(--xhs-ink); padding-top: 16px; }
.sw-proof .sw-folio {
  position: relative;
  display: inline-block;
  padding: 0 22px;
  font: 900 40px/1.2 var(--xhs-font);
}
.sw-proof .sw-folio::after {
  content: '';
  position: absolute;
  inset: -4px 0;
  border: 5px solid var(--xhs-accent);
  border-radius: 53% 47% 55% 45%;
  transform: rotate(-9deg);
}
.sw-poster .sw-heavy-rule { border-top-width: 7px; }
.sw-poster .sw-anchor { font-size: calc(138px * var(--xhs-scale)); line-height: 1.07; text-wrap: balance; }
.sw-poster.is-dense .sw-anchor { font-size: calc(88px * var(--xhs-scale)); }
.sw-poster .sw-anchor + h1 { margin-top: 22px; font-size: calc(var(--hero-size) * .72 * var(--xhs-scale)); }
.sw-poster .hl-mark {
  background: linear-gradient(176deg, transparent 55%, #ffdf42 55% 88%, transparent 88%);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.sw-poster .sw-grid { column-gap: 40px; }
.sw-poster .sw-grid:not(.spread-pairs) { grid-template-columns: 1fr; }
.sw-poster .sw-cell { border-color: var(--xhs-ink); }
.sw-poster .sw-cell strong { font-weight: 900; }
.sw-poster .sw-note { background: transparent; padding: 0 0 0 26px; border-left-width: 12px; }
.sw-poster .spread-lead { color: var(--xhs-ink); }
.sw-poster .print-index { color: var(--xhs-accent); }

/* Pocket journal: folio and marginalia own their space. */
.mo-journal { font-family: "Noto Sans SC", "PingFang SC", sans-serif; }
.mo-journal .mo-pull { border-block: 1px solid var(--xhs-line); padding-block: 32px; }
.mo-journal .mo-title-block {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 24px;
}
.mo-journal .spread-title {
  font-family: "Songti SC", "Noto Serif SC", Georgia, serif;
  font-weight: 700;
  line-height: 1.32;
  letter-spacing: .015em;
}
.mo-journal .mo-giant-num { font-size: 146px; font-variant-numeric: lining-nums; }
.mo-journal.is-dense .mo-giant-num { font-size: 100px; }
.mo-journal .spread-lead { font-size: calc(var(--body-size) * var(--xhs-scale)); font-weight: 500; }
.mo-journal .mo-body-with-rail { flex: none; grid-template-columns: 60px minmax(0, 1fr); gap: 42px; }
.mo-journal .spread-rows { flex: none; align-content: start; }
.mo-journal:not(.is-opening) { justify-content: safe center; }
.mo-journal .mo-column .spread-image img { height: auto; max-height: 440px; }
.mo-journal.is-dense .mo-column .spread-image img { max-height: 320px; }
.mo-journal .mo-column .print-entry { grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); }
.mo-journal .mo-column .spread-pairs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.mo-journal .mo-column .spread-pairs .print-entry { display: block; }
.mo-journal .mo-column .mo-stacked { display: block; }
.mo-journal .mo-stacked strong { display: block; margin-bottom: 10px; }
.mo-journal .mo-rail {
  align-self: start;
  max-height: 360px;
  padding-right: 18px;
  font-size: 23px;
  color: var(--xhs-accent);
}
.mo-journal .mo-column { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.mo-journal .mo-hairline-item strong { color: var(--xhs-accent); font-weight: 600; }
.mo-journal .mo-ledger { border-block: 1px solid var(--xhs-ink); }
.mo-journal .mo-ledger .print-entry { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
.mo-journal .mo-ledger .spread-value { text-align: right; font-family: Georgia, "Songti SC", serif; }
.mo-journal .mo-letter-end { background: transparent; padding: 22px 0; }
.mo-journal .mo-letter-end .spread-row { border: 0; }
.mo-journal .spread-note { font-family: "Songti SC", "Noto Serif SC", serif; font-weight: 600; margin-left: 102px; }

/* Instrument manual: machined header, module number and ruled specification plate. */
.ind-head { border-bottom: 4px solid var(--xhs-ink); padding-bottom: 18px; }
.ind-head .ind-tag { font-size: 25px; padding: 8px 18px; }
.ind-head::after {
  content: '';
  flex: 0 0 156px;
  height: 32px;
  background: repeating-linear-gradient(120deg, var(--xhs-accent) 0 11px, transparent 11px 18px);
}
.ind-head > :last-child { flex: 1; font-weight: 700; }
.ind-manual .ind-title-block { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 32px; }
.ind-manual .ind-giant-num { font-size: calc(158px * var(--xhs-scale)); }
.ind-manual.is-dense .ind-giant-num { font-size: calc(110px * var(--xhs-scale)); }
.ind-manual .spread-title { font-size: calc(var(--hero-size) * .85 * var(--xhs-scale)); }
.ind-manual .spread-lead { color: var(--xhs-ink2); font-weight: 500; font-size: calc(var(--body-size) * var(--xhs-scale)); }
.ind-manual:not(.is-opening) { justify-content: space-evenly; }
.ind-manual .ind-frame {
  padding: 0;
  gap: 0;
  border: 3px solid var(--xhs-ink);
  align-content: stretch;
  background: transparent;
  flex: none;
}
.ind-manual .ind-spec-row { padding: 0; gap: 0; border: 0; align-items: stretch; }
.ind-manual .ind-spec-row + .ind-spec-row { border-top: 2px solid var(--xhs-ink); }
.ind-manual .ind-spec-row > * { padding: 24px; align-self: stretch; align-content: center; }
.ind-manual .ind-spec-row strong { background: var(--xhs-card); border-right: 2px solid var(--xhs-ink); }
.ind-manual .spread-pairs .ind-spec-row strong { margin: 0; border: 0; background: var(--xhs-ink); color: var(--xhs-card); padding-block: 14px; }
.ind-manual .spread-pairs .ind-spec-row:nth-child(even) { border-left: 2px solid var(--xhs-ink); }
.ind-manual .spread-pairs .ind-spec-row:nth-child(2) { border-top: 0; }
.ind-manual.is-dense .ind-spec-row > * { padding: 14px 20px; }
.ind-manual .ind-tear-note { border-top: 3px dashed var(--xhs-ink); background: transparent; color: var(--xhs-ink); padding: 20px 0 0; }
.ind-manual .ind-tear-note::before { content: ''; display: inline-block; width: .65em; height: .65em; background: var(--xhs-accent); margin-right: .65em; }

/* ==================== 5. 工程实测报告原语 (.tc-*) ==================== */
.tc-term {
  background: #0F172A;
  color: #F8FAFC;
  border-radius: 14px;
  padding: 20px 24px;
  font-family: var(--xhs-mono);
  font-size: calc(21px * var(--xhs-scale, 1));
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.14);
}
.tc-term * {
  color: #F8FAFC;
}
.tc-term-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 17px;
  opacity: 0.78;
}
.tc-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
.tc-kpi-card {
  background: var(--xhs-card);
  border: 1.5px solid var(--xhs-line);
  border-radius: var(--xhs-radius, 14px);
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tc-meter {
  width: 100%;
  height: 12px;
  border-radius: 999px;
  background: var(--xhs-muted-bg);
  overflow: hidden;
}
.tc-meter-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--xhs-accent);
}
.tc-diff-table {
  width: 100%;
  border-collapse: collapse;
  background: var(--xhs-card);
  border: 1.5px solid var(--xhs-line);
}
.tc-diff-table th,
.tc-diff-table td {
  padding: 15px 18px;
  border-bottom: 1px solid var(--xhs-line);
  text-align: left;
  font-size: calc(22px * var(--xhs-scale, 1));
}
.tc-diff-table th {
  background: var(--xhs-muted-bg);
  font-family: var(--xhs-mono);
  font-size: 18px;
  font-weight: 800;
  color: var(--xhs-ink2);
}
.tc-chip {
  display: inline-flex;
  align-items: center;
  padding: 5px 14px;
  border-radius: 8px;
  background: var(--xhs-tint);
  color: var(--xhs-accent);
  border: 1px solid var(--xhs-accent-line);
  font-family: var(--xhs-mono);
  font-size: 18px;
  font-weight: 800;
}

/* ==================== 6. 编辑部杂志画报原语 (.ed-*) ==================== */
.ed-kicker {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: var(--xhs-accent);
  text-transform: uppercase;
}
.ed-kicker::before {
  content: "";
  width: 28px;
  height: 2px;
  background: var(--xhs-accent);
}
.ed-serif-hero {
  font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
  font-size: calc(64px * var(--xhs-scale, 1));
  font-weight: 900;
  line-height: 1.16;
  letter-spacing: -0.02em;
  color: var(--xhs-ink);
}
.ed-asym {
  display: grid;
  grid-template-columns: 0.34fr 0.66fr;
  gap: 36px;
  align-items: start;
}
.ed-dropquote {
  padding: 36px 0;
  border-top: 2px solid var(--xhs-ink);
  border-bottom: 1px solid var(--xhs-line);
  font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
  font-size: calc(40px * var(--xhs-scale, 1));
  font-weight: 800;
  line-height: 1.42;
  color: var(--xhs-ink);
}
.ed-fig {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ed-fig img {
  width: 100%;
  max-height: 460px;
  object-fit: contain;
  border: 1px solid var(--xhs-line);
  background: var(--xhs-card);
  display: block;
}
.ed-fig-cap {
  font-size: 19px;
  color: var(--xhs-ink3);
  font-style: italic;
  line-height: 1.4;
}

.alpine-landscape {
  position: relative;
  min-height: 180px;
  overflow: hidden;
  background: #f5efde;
}
.alpine-landscape::before {
  content: "";
  position: absolute;
  inset: 0;
  background: #204e96;
  clip-path: polygon(0 82%, 24% 48%, 39% 64%, 79% 13%, 100% 40%, 100% 100%, 0 100%);
}
.alpine-landscape svg { position: relative; width: 100%; display: block; }

/* ── 6. 黑胶唱片 × 潮流 Zine 原语 (.vn-*) ── */
.xhs-artboard:has(:where(.vn-sleeve, .vn-finale)) {
  padding: 0;
  background: var(--xhs-dark, #0E0E12);
}
.xhs-artboard:has(:where(.vn-sticker, .vn-sleeve-shot, .vn-wm, .vn-dark-top)) {
  background: var(--xhs-dark, #0E0E12);
}
.xhs-artboard:has(:where(.vn-sticker, .vn-sleeve-shot, .vn-wm, .vn-dark-top)):has(:where(:scope > .vn-dark-top, :scope > [class*="finale"], :scope > [class*="stage"])) {
  padding: 0;
}
.vn-sleeve {
  width: 100%;
  min-height: 100%;
  flex: 1;
  background: var(--xhs-dark, #0E0E12);
  color: #FFFFFF;
  padding: 58px 64px 50px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 22px;
  position: relative;
  overflow: hidden;
}
.vn-sleeve > :where([class*="-wrap"], [class*="-root"], [class*="-inner"], [class*="-stage"]) {
  justify-content: space-between;
}
.vn-sleeve :where(.cd-footer, footer, [class*="-foot"]) {
  margin-top: auto;
}
.vn-finale {
  width: 100%;
  min-height: 100%;
  flex: 1;
  padding: 0;
  background: #FAFAF7;
  color: #141416;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}
.vn-finale-light {
  flex: 1;
  background: #FAFAF7;
  color: #141416;
  padding: 64px 64px 48px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 20px;
}
.vn-wm,
.vn-watermark {
  position: absolute;
  top: 24px;
  right: -18px;
  z-index: 0;
  font: 900 210px/0.85 var(--xhs-mono);
  letter-spacing: -0.08em;
  color: #FFFFFF;
  opacity: 0.085;
  pointer-events: none;
  user-select: none;
}
:where(.xhs-artboard:has(.vn-sticker, .vn-sleeve, .vn-finale)) :where(.vn-num, .vn-num-light, .vn-watermark) {
  opacity: 0.085;
  pointer-events: none;
  user-select: none;
}
.vn-sticker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 18px;
  background: var(--xhs-accent);
  color: #ffffff;
  font: 900 20px/1.1 var(--xhs-mono);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  transform: rotate(-2.4deg);
  box-shadow: 0 7px 0 rgba(0, 0, 0, 0.16);
}
.vn-ribbon {
  position: relative;
  padding: 20px 28px;
  margin: 18px 0;
  background: var(--xhs-accent);
  color: #ffffff;
  font-size: 26px;
  font-weight: 800;
  line-height: 1.4;
  transform: skewY(-1.8deg);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
}
.vn-tape {
  display: inline-block;
  width: 128px;
  height: 26px;
  background: color-mix(in srgb, var(--xhs-tint) 78%, transparent);
  border: 1px dashed var(--xhs-accent-line);
  transform: rotate(-6deg);
}
.vn-sleeve-shot {
  width: 100%;
  background: var(--xhs-card, #FFFFFF);
  padding: 16px 16px 18px;
  border: 1px solid var(--xhs-line);
  transform: rotate(-0.8deg);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.24);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.vn-sleeve-shot img {
  width: 100%;
  height: auto;
  max-height: 520px;
  object-fit: contain;
  background: #F8F7F4;
  border-radius: 4px;
  display: block;
}
.vn-sleeve-shot figcaption,
.vn-sleeve-shot figcaption * {
  font-size: 19px;
  font-weight: 700;
  line-height: 1.4;
  color: #161616;
}
.vn-sleeve-shot figcaption {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.vn-polaroid {
  width: 100%;
  background: var(--xhs-card, #FFFFFF);
  padding: 16px 16px 24px;
  border: 1px solid var(--xhs-line);
  transform: rotate(-1.2deg);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.2);
}
.vn-polaroid img {
  width: 100%;
  max-height: 430px;
  object-fit: contain;
  display: block;
  border-radius: 4px;
}
.vn-polaroid :where(figcaption, .vn-cap),
.vn-polaroid :where(figcaption, .vn-cap) * {
  margin-top: 12px;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.4;
  color: #161616;
  text-align: center;
}
.vn-eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 5px;
  height: 30px;
}
.vn-eq i {
  display: block;
  width: 6px;
  border-radius: 3px;
  background: var(--xhs-accent);
}
.vn-eq i:nth-child(1) { height: 42%; }
.vn-eq i:nth-child(2) { height: 86%; }
.vn-eq i:nth-child(3) { height: 58%; }
.vn-eq i:nth-child(4) { height: 100%; }
.vn-eq i:nth-child(5) { height: 68%; }
.vn-bar-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 18px;
}
.vn-bar-track {
  display: flex;
  align-items: center;
  gap: 14px;
}
.vn-bar-fill {
  height: 44px;
  padding: 0 18px;
  border-radius: 4px;
  background: var(--xhs-accent);
  color: #ffffff;
  font: 800 22px/44px var(--xhs-mono);
  white-space: nowrap;
}
.vn-bar-fill.is-dark {
  background: var(--xhs-dark);
}
.vn-bar-fill.is-soft {
  background: var(--xhs-tint);
  color: var(--xhs-ink);
  border: 1px solid var(--xhs-accent-line);
}
.vn-spec-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding: 20px 24px;
  border-radius: 6px;
  background: var(--xhs-dark);
  color: #ffffff;
  font-family: var(--xhs-mono);
}
.vn-spec-strip, .vn-spec-strip * {
  color: #ffffff;
}
.vn-dark-top {
  background: var(--xhs-dark);
  color: #ffffff;
  padding: 56px 64px 68px;
  position: relative;
  overflow: hidden;
}
:where(.vn-dark-top, .vn-dark-top *) {
  color: #ffffff;
}
.vn-track {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 18px;
  padding: 14px 0;
  border-top: 1px solid var(--xhs-line);
  font-size: 22px;
}
/* Newspaper columns keep the reading order across the page. */
.ny-masthead > b { font: 900 36px/1.1 Georgia, serif; letter-spacing: -.035em; color: var(--xhs-ink); }
.ny-masthead > :last-child { white-space: nowrap; }
.ny-press { justify-content: safe center; gap: 40px; }
.ny-press .ny-serif-title { line-height: 1.24; letter-spacing: -.015em; }
.ny-press .ny-quotation { border-block: 3px double var(--xhs-ink); padding: 36px 0; }
.ny-press .ny-deck { margin-top: 22px; font-size: calc(var(--body-size) * var(--xhs-scale)); color: var(--xhs-ink2); }
.ny-press .ny-cols { flex: none; gap: 0; }
.ny-press .ny-col { border-top: 2px solid var(--xhs-ink); padding-block: 22px; gap: 10px; font-size: calc(var(--body-size) * var(--xhs-scale)); }
.ny-press .ny-col strong { color: var(--xhs-accent); font-size: .94em; }
.ny-press .ny-col p { line-height: 1.55; }
.ny-press .ny-cols .ny-col:nth-child(odd) { border-left: 0; padding-inline: 0 28px; }
.ny-press .ny-cols .ny-col:last-child:nth-child(odd) { grid-column: 1 / -1; }
.ny-press .ny-figures .ny-col { flex-direction: row; justify-content: space-between; align-items: baseline; gap: 32px; }
.ny-press .ny-figures p { font-weight: 700; font-variant-numeric: tabular-nums; }
.ny-press.is-dense .ny-col { padding-block: 14px; }
.ny-press .ny-pullquote { padding: 14px 0; border-block: 3px double var(--xhs-ink); }
.nb-paper .nb-head-row { flex-direction: row; }
.nb-paper .nb-notes { justify-content: safe center; gap: 32px; overflow-wrap: anywhere; }
.nb-notes .nb-washi { align-self: flex-start; }
.nb-notes .nb-highlight { box-decoration-break: clone; }
.nb-notes .nb-check-item { gap: 22px; padding-block: 20px; }
.vn-sleeve .vn-record { flex: none; width: 320px; height: 320px; margin-right: -115px; }
.vn-sleeve .vn-playlist { overflow-wrap: anywhere; }
.vn-playlist > * { flex: none; }
.vn-playlist:has(.vn-record) .vn-sleeve-shot img { max-height: 340px; }
.vn-playlist:has(.vn-sleeve-shot) .vn-track { padding-block: 12px; }
.vn-playlist .vn-track { border-color: rgba(255,255,255,.28); padding-block: 22px; gap: 30px; }
.vn-playlist .vn-track-no { font: 900 36px/1 var(--xhs-mono); }
.vn-playlist .vn-reading { display: flex; justify-content: space-between; align-items: baseline; gap: 36px; border-top: 1px solid #ffffff59; padding: 24px 0; font-size: 32px; }
.vn-reading strong { font: 800 42px/1.3 var(--xhs-mono); text-align: right; }

/* Short comparisons read across the page. Longer notes use the full measure. */
.nb-notes .nb-duo, .vn-playlist .vn-duo {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  column-gap: 36px;
  font-size: calc(30px * var(--xhs-scale, 1));
}
.nb-notes .duo-pairs, .vn-playlist .duo-pairs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.duo-pairs > .duo-item:last-child:nth-child(odd) { grid-column: 1 / -1; }
.nb-duo .duo-item, .vn-duo .duo-item { padding: 20px 0; overflow-wrap: anywhere; }
.nb-duo .duo-item { border-top: 2px dashed #cbbda5; }
.nb-duo strong { color: var(--xhs-accent); font-weight: 800; }
.nb-duo p, .vn-duo p { line-height: 1.5; }
.nb-duo strong + p, .vn-duo strong + p { margin-top: 8px; }
.vn-playlist .vn-side-title { font-size: 64px; line-height: 1.18; color: white; }
.vn-duo .duo-item { display: flex; gap: 18px; border-top: 1px solid #ffffff59; }
.vn-duo .vn-cut { flex: none; font: 800 24px/1.6 var(--xhs-mono); border-top: 6px solid var(--xhs-accent); }
.vn-duo strong { color: white; font-size: 1.1em; }
.vn-duo p { color: #e2e1e7; }
.nb-notes:has(.nb-duo) .nb-photo img, .vn-playlist:has(.vn-duo) .vn-sleeve-shot img { max-height: 300px; }
.vn-finale-light .vn-sleeve-shot img { max-height: 260px; }
.ny-press.is-dense .ny-stories .ny-col { padding-block: 12px; gap: 4px; }
/* Four distinctive editorial kit primitive families. */
.ma-layout,.se-layout,.up-layout,.fj-layout { display:flex; flex-direction:column; gap:20px; min-height:0; height:100%; }
.ma-layout { background:linear-gradient(180deg,#101318 0%,#171B22 100%); color:#F4F7FB; padding:28px; border:1px solid color-mix(in srgb,var(--xhs-accent) 35%,transparent); font-family:var(--xhs-mono,ui-monospace,monospace); }
.ma-file-index { display:flex; justify-content:space-between; gap:16px; color:var(--xhs-accent,#5DD6FF); border-bottom:1px solid color-mix(in srgb,var(--xhs-accent) 55%,transparent); padding-bottom:12px; font-size:22px; letter-spacing:.08em; }
.ma-evidence { border-left:4px solid var(--xhs-accent,#5DD6FF); padding:18px 22px; background:rgba(255,255,255,.055); }
.ma-evidence strong,.ma-warning strong { color:#fff; font-size:30px; }
.ma-timeline { display:grid; gap:12px; border-left:1px solid #56616f; padding-left:22px; }
.ma-timeline > * { position:relative; }
.ma-timeline > *::before { content:''; position:absolute; left:-29px; top:.55em; width:7px; height:7px; background:var(--xhs-accent,#5DD6FF); }
.ma-warning { border:1px solid #F28C38; padding:16px 20px; color:#FFD2AC; background:rgba(242,140,56,.1); }
.ma-rule { height:2px; border:0; background:linear-gradient(90deg,var(--xhs-accent),transparent); }
.se-layout { color:#201B18; padding:24px 12px; background:#F7F1E8; }
.se-kicker { color:var(--xhs-accent,#8E3B32); text-transform:uppercase; letter-spacing:.16em; font:700 20px/1.3 var(--xhs-mono,monospace); }
.se-rule { border:0; border-top:1px solid #B9A99A; margin:4px 0; }
.se-pullquote { border-top:2px solid var(--xhs-accent,#8E3B32); border-bottom:1px solid #B9A99A; padding:22px 0; font:600 38px/1.3 Georgia,serif; color:#38251F; }
.se-caption { color:#71645B; font:18px/1.45 var(--xhs-mono,monospace); }
.up-layout { color:#111; padding:20px; background:#F4F0E8; position:relative; }
.up-layout::before { content:''; position:absolute; inset:0 auto 0 56%; width:12px; background:var(--xhs-accent,#D91E5B); opacity:.9; }
.up-block { background:var(--xhs-accent,#D91E5B); color:#fff; padding:22px; width:max-content; max-width:88%; font-weight:800; }
.up-block:nth-child(even) { align-self:flex-end; background:#111; }
.up-index { font:700 22px/1 var(--xhs-mono,monospace); letter-spacing:.08em; color:var(--xhs-accent-2,#2457D6); }
.up-tape { display:inline-block; padding:7px 14px; background:#E7D9A7; color:#111; transform:rotate(-2deg); font-size:18px; }
.up-grid { border:3px solid #111; padding:16px; display:grid; gap:12px; background:repeating-linear-gradient(0deg,transparent 0 44px,rgba(0,0,0,.08) 45px); }
.fj-layout { color:#263027; padding:24px; background:#F2F0E7; border:1px solid #B9B39E; }
.fj-specimen { border:1px solid #7B8D7A; padding:16px; background:#F9F8F1; }
.fj-label { display:flex; justify-content:space-between; border-bottom:1px solid #B9B39E; padding-bottom:10px; color:var(--xhs-accent,#356B4A); font:700 20px/1.3 var(--xhs-mono,monospace); }
.fj-scale { height:18px; border-top:2px solid #59645A; background:repeating-linear-gradient(90deg,#59645A 0 2px,transparent 2px 24px); }
.fj-note { border-left:3px solid var(--xhs-accent-2,#B27A3D); padding:12px 16px; font-style:italic; color:#5B5144; }
${alpineCss}
${shanshuiCss}
`

function highlightHeadingHtml(text, hlClass = 'cd-hl') {
  const raw = String(text || '').trim()
  if (!raw) return ''
  const tokenRegex = /([A-Za-z0-9_+@.-]{2,}|「[^」]+」|\d+(?:\.\d+)?%|\d+\s*[个条步秒倍次张套])/g
  let lastIndex = 0
  let out = ''
  let match
  let highlightedCount = 0
  while ((match = tokenRegex.exec(raw)) !== null) {
    out += escapeHtml(raw.slice(lastIndex, match.index))
    if (highlightedCount < 2) {
      out += `<span class="${hlClass}">${escapeHtml(match[0])}</span>`
      highlightedCount += 1
    } else {
      out += escapeHtml(match[0])
    }
    lastIndex = match.index + match[0].length
  }
  out += escapeHtml(raw.slice(lastIndex))
  if (highlightedCount === 0 && raw.length >= 5) {
    const mid = Math.ceil(raw.length * 0.55)
    return `${escapeHtml(raw.slice(0, mid))}<span class="${hlClass}">${escapeHtml(raw.slice(mid))}</span>`
  }
  return out
}

function splitPipeParts(line) {
  return String(line || '')
    .split(/\s*[|｜]\s*/)
    .map(s => s.trim())
    .filter(Boolean)
}

export function buildImageFramingStyle(framing = {}) {
  const fit = ['cover', 'contain', 'fill'].includes(framing?.fit) ? framing.fit : 'cover'
  const posX = typeof framing?.posX === 'number' && Number.isFinite(framing.posX) ? Math.max(0, Math.min(100, Math.round(framing.posX))) : 50
  const posY = typeof framing?.posY === 'number' && Number.isFinite(framing.posY) ? Math.max(0, Math.min(100, Math.round(framing.posY))) : 50
  const zoom = typeof framing?.zoom === 'number' && Number.isFinite(framing.zoom) ? Math.max(50, Math.min(250, Math.round(framing.zoom))) : 100
  const panX = typeof framing?.panX === 'number' && Number.isFinite(framing.panX) ? Math.max(-400, Math.min(400, Math.round(framing.panX))) : 0
  const panY = typeof framing?.panY === 'number' && Number.isFinite(framing.panY) ? Math.max(-400, Math.min(400, Math.round(framing.panY))) : 0
  const parts = [
    `object-fit:${fit}`,
    `object-position:${posX}% ${posY}%`,
  ]
  if (zoom !== 100 || panX !== 0 || panY !== 0) {
    parts.push(`transform-origin:${posX}% ${posY}%`)
    parts.push(`transform:translate(${panX}px, ${panY}px) scale(${(zoom / 100).toFixed(2)})`)
  }
  return `${parts.join(';')};`
}

function formatEyebrow(index, badge, fallback) {
  const pageNo = String(index + 1).padStart(2, '0')
  const cleaned = String(badge || '')
    .replace(/^\s*(?:STEP\s*)?0?\d+\s*[·./|｜:-]\s*/i, '')
    .trim()
  return `${pageNo} / ${cleaned || fallback}`
}

function cleanBadgeText(badge, fallback) {
  const cleaned = String(badge || '')
    .replace(/^\s*(?:STEP\s*)?0?\d+\s*[·./|｜:-]\s*/i, '')
    .trim()
  return cleaned || fallback
}

function splitTitleAndBodyFromParts(parts, defaultPrefix, idx) {
  const cleanParts = parts.filter(Boolean)
  if (!cleanParts.length) {
    return { title: `${defaultPrefix} 0${idx + 1}`, body: '' }
  }
  if (/^(?:以前|现在|旧方案|新方案|传统|如今|Before|After)$/i.test(cleanParts[0]) && cleanParts.length >= 2) {
    if (cleanParts.length >= 3) {
      return { title: cleanParts[1], body: cleanParts.slice(2).join(' · ') }
    }
    const text = cleanParts[1]
    const commaMatch = /^([^，,：:—–-]{3,14})[，,：:—–-]\s*(.+)$/.exec(text)
    if (commaMatch) {
      return { title: commaMatch[1], body: commaMatch[2] }
    }
    return { title: text.slice(0, 12), body: text }
  }
  if (cleanParts.length >= 2) {
    return { title: cleanParts[0], body: cleanParts.slice(1).join(' · ') }
  }
  const single = cleanParts[0]
  const commaMatch = /^([^，,：:—–-]{3,14})[，,：:—–-]\s*(.+)$/.exec(single)
  if (commaMatch) {
    return { title: commaMatch[1], body: commaMatch[2] }
  }
  return { title: `${defaultPrefix} 0${idx + 1}`, body: single }
}

function renderImageTag(card, defaultFitOverride = null) {
  const imageUrl = sanitizeCardImageUrl(card?.imageUrl)
  if (!imageUrl) return ''
  const f = card?.imageFraming || {}
  const defaultFit = defaultFitOverride || (card?.kind === 'cover' ? 'cover' : 'contain')
  const fit = ['cover', 'contain', 'fill'].includes(f.fit) ? f.fit : defaultFit
  const posX = typeof f.posX === 'number' && Number.isFinite(f.posX) ? Math.max(0, Math.min(100, Math.round(f.posX))) : 50
  const posY = typeof f.posY === 'number' && Number.isFinite(f.posY) ? Math.max(0, Math.min(100, Math.round(f.posY))) : 50
  const zoom = typeof f.zoom === 'number' && Number.isFinite(f.zoom) ? Math.max(50, Math.min(250, Math.round(f.zoom))) : 100
  const panX = typeof f.panX === 'number' && Number.isFinite(f.panX) ? Math.max(-400, Math.min(400, Math.round(f.panX))) : 0
  const panY = typeof f.panY === 'number' && Number.isFinite(f.panY) ? Math.max(-400, Math.min(400, Math.round(f.panY))) : 0
  const styleStr = buildImageFramingStyle({ fit, posX, posY, zoom, panX, panY })
  return `<img class="cd-shot-img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(card?.heading || '实拍配图')}" data-img-fit="${fit}" data-img-pos-x="${posX}" data-img-pos-y="${posY}" data-img-zoom="${zoom}" data-img-pan-x="${panX}" data-img-pan-y="${panY}" style="${styleStr}" />`
}

function renderImageOrSlot(card) {
  const imgTag = renderImageTag(card)
  if (!imgTag) return ''
  return `
    <div class="cd-shot-window" data-xhs-slot="image">
      <div class="cd-shot-bar">
        <span class="cd-shot-dot" style="background:#FF5F56"></span>
        <span class="cd-shot-dot" style="background:#FFBD2E"></span>
        <span class="cd-shot-dot" style="background:#27C93F"></span>
        <span class="cd-shot-label">实拍截图</span>
      </div>
      <div class="cd-shot-frame">
        ${imgTag}
      </div>
    </div>
  `
}

// ============================================================================
// 兜底合成器：按 8 种卡片类型合成互不相同的版式结构（当 AI 未提供自由 html 时使用）
// ============================================================================
function synthesizeCoverHtml(card, { total, author }) {
  const badge = cleanBadgeText(card.badge, '实测复盘')
  const lines = Array.isArray(card.lines) && card.lines.length ? card.lines : ['真实工作流拆解 | 全程干货可直接抄作业']
  const tags = Array.isArray(card.tags) && card.tags.length ? card.tags : ['核心实测', '避坑指南', '一键复用']
  const parsedLines = lines.map((l, i) => splitTitleAndBodyFromParts(splitPipeParts(l), '看点', i))
  const shotHtml = renderImageOrSlot(card)

  const heroMiddleHtml = shotHtml || `
    <div class="cd-card cd-grow" style="background:linear-gradient(180deg, var(--xhs-card) 0%, var(--xhs-tint) 100%); border-color:var(--xhs-accent-line);">
      <div class="cd-eyebrow-row" style="justify-content:space-between;">
        <span class="cd-section-tag is-accent">CORE WORKFLOW · 核心看点</span>
        <span class="cd-code-pill">${escapeHtml(`${total} 页完整拆解`)}</span>
      </div>
      <div style="display:flex; flex-direction:column; gap:16px; flex:1; justify-content:center;">
        ${parsedLines.map((item, idx) => `
          <div style="display:flex; align-items:center; gap:16px; padding:20px 24px; background:var(--xhs-card); border-radius:16px; border:1.5px solid var(--xhs-line);">
            <span class="cd-step-num">${idx + 1}</span>
            <div style="display:flex; flex-direction:column; gap:4px;">
              <strong style="font-size:calc(28px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink);">${escapeHtml(item.title)}</strong>
              ${item.body ? `<span style="font-size:calc(22px * var(--xhs-scale, 1)); color:var(--xhs-ink2);">${escapeHtml(item.body)}</span>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `

  return `
    <div class="cd-ribbon"></div>
    <div class="cd-header" style="margin-top:16px; gap:18px;">
      <div class="cd-eyebrow-row">
        <span class="cd-status-pill">实测笔记</span>
        <span class="cd-eyebrow-sub">${escapeHtml(badge)}</span>
      </div>
      <h1 class="cd-title-xl">${highlightHeadingHtml(card.heading || '核心实操复盘')}</h1>
      ${card.accent ? `<div style="font-size:calc(36px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-accent); line-height:1.3;">${escapeHtml(card.accent)}</div>` : ''}
    </div>

    <div class="cd-main">
      <div class="cd-code-strip">
        ${tags.map(t => `<span class="cd-code-pill">${escapeHtml(t)}</span>`).join('')}
      </div>

      <div class="cd-dark-pill">
        <span>↓</span>
        <span>${escapeHtml(card.callout || parsedLines[0]?.title || '一套流程，打通全链路效率')}</span>
      </div>

      ${heroMiddleHtml}

      <div class="cd-outline-tags">
        ${tags.map(t => `<span class="cd-outline-tag">${escapeHtml(t)}</span>`).join('')}
      </div>
    </div>

    <div class="cd-cover-wave">
      <span class="cd-wave-meta">${escapeHtml(author ? `@${author} · 实测整理` : `共 ${total} 页高密度拆解`)}</span>
      <span class="cd-wave-cta">左滑看实测 →</span>
    </div>
  `
}

function synthesizeCompareHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['以前 | 手动来回复制粘贴，耗时费力', '现在 | 一键自动同步上下文，零返工']
  const parsed = rawLines.map(splitPipeParts)

  const beforeRows = []
  const afterRows = []
  parsed.forEach((parts, idx) => {
    const head = parts[0] || ''
    if (/^(?:以前|旧|传统|过去|Before|痛点)/i.test(head)) {
      beforeRows.push(parts)
    } else if (/^(?:现在|新|升级|如今|After|方案)/i.test(head)) {
      afterRows.push(parts)
    } else if (idx < Math.ceil(parsed.length / 2)) {
      beforeRows.push(parts)
    } else {
      afterRows.push(parts)
    }
  })
  if (!beforeRows.length && afterRows.length > 1) beforeRows.push(afterRows.shift())
  if (!afterRows.length && beforeRows.length > 1) afterRows.push(beforeRows.pop())

  const afterCols = Math.min(3, Math.max(1, afterRows.length))

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '痛点对比'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '前后方案对比')}</h2>
      ${card.accent ? `<p class="cd-sub">${escapeHtml(card.accent)}</p>` : ''}
    </div>

    <div class="cd-main">
      <div class="cd-table-card">
        <div class="cd-eyebrow-row" style="justify-content:space-between;">
          <span class="cd-section-tag">以前 · 传统方式</span>
          <span class="cd-code-pill">BEFORE</span>
        </div>
        <table class="cd-table">
          <thead>
            <tr>
              <th>环节</th>
              <th>传统做法与痛点</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            ${beforeRows.map((parts, idx) => {
              const { title, body } = splitTitleAndBodyFromParts(parts, '痛点', idx)
              return `
                <tr>
                  <td class="is-bold">${escapeHtml(title)}</td>
                  <td>${escapeHtml(body || title)}</td>
                  <td><span class="cd-code-pill" style="color:#E11D48; background:#FFF1F0;">低效易错</span></td>
                </tr>
              `
            }).join('')}
          </tbody>
        </table>
        <div class="cd-alert-bar">
          <span>⚠️ 痛点总结：${escapeHtml(card.callout || beforeRows[0]?.slice(-1)[0] || '步骤割裂，大量精力浪费在重复搬运上')}</span>
        </div>
      </div>

      <div class="cd-flow-arrow">↓</div>

      <div class="cd-card cd-grow" style="background:var(--xhs-tint); border-color:var(--xhs-accent-line);">
        <div class="cd-eyebrow-row" style="justify-content:space-between;">
          <span class="cd-section-tag is-accent">现在 · 升级方案</span>
          <span class="cd-status-pill">● 效率拉满</span>
        </div>
        <div class="cd-dark-panel">
          <span class="cd-dark-panel-title">${escapeHtml(card.accent || card.heading || '全流程打通 · 一步到位')}</span>
          <span class="cd-dark-panel-tag">1 个入口统一调度</span>
        </div>
        <div class="cd-col-grid" style="--cols:${afterCols};">
          ${afterRows.map((parts, idx) => {
            const { title, body } = splitTitleAndBodyFromParts(parts, '核心升级', idx)
            return `
              <div class="cd-bento" style="justify-content:flex-start; gap:14px;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                  <span class="cd-bento-title">${escapeHtml(title)}</span>
                  <span class="cd-status-pill" style="padding:3px 10px; font-size:17px;">✓ 已就绪</span>
                </div>
                <p class="cd-bento-body" style="flex:1;">${escapeHtml(body)}</p>
                <div style="padding-top:10px; border-top:1px dashed var(--xhs-line); font-size:18px; color:var(--xhs-accent); font-weight:800;">
                  ● 升级亮点 0${idx + 1}
                </div>
              </div>
            `
          }).join('')}
        </div>
      </div>
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '实测对比')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeMetricsHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['30s | 响应耗时 | 较传统方式缩短 90%', '0 次 | 返工次数 | 全链路一次跑通']
  const parsed = rawLines.map(splitPipeParts)
  const cols = Math.min(3, parsed.length)
  const rowCount = Math.ceil(parsed.length / 3)
  const itemsPerRow = Math.floor(parsed.length / rowCount)
  const extraRows = parsed.length % rowCount
  const shotHtml = renderImageOrSlot(card)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '实测数据'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '核心指标与实测表现')}</h2>
    </div>

    <div class="cd-main">
      <div class="cd-kv-grid">
        <div class="cd-kv-item">
          <span class="cd-kv-k">测评场景</span>
          <span class="cd-kv-v">${escapeHtml(card.heading || '真实工作流实测')}</span>
        </div>
        <div class="cd-kv-item">
          <span class="cd-kv-k">验证策略</span>
          <span class="cd-kv-v">${escapeHtml(card.accent || '端到端全链路实跑')}</span>
        </div>
        <div class="cd-kv-item">
          <span class="cd-kv-k">核心指标数</span>
          <span class="cd-kv-v">${parsed.length} 项关键数据对比</span>
        </div>
        <div class="cd-kv-item">
          <span class="cd-kv-k">实测状态</span>
          <span class="cd-kv-v" style="color:#15803D;">● 全部达标通过</span>
        </div>
      </div>

      ${shotHtml || `
        <div class="cd-card" style="padding:22px 26px;">
          <div style="display:flex; align-items:center; justify-content:space-between;">
            <span class="cd-code-pill">${escapeHtml(cleanBadgeText(card.badge, 'BENCHMARK · 实测看板'))}</span>
            <span class="cd-status-pill">● 实测数据记录</span>
          </div>
          <div style="display:grid; grid-template-columns:repeat(${cols}, minmax(0, 1fr)); gap:14px;">
            ${parsed.slice(0, cols).map(parts => `
              <div style="padding:14px 16px; border-radius:14px; background:var(--xhs-muted-bg); display:flex; flex-direction:column; gap:4px;">
                <span style="font-size:18px; color:var(--xhs-ink3); font-weight:700;">${escapeHtml(parts[1] || '指标项')}</span>
                <strong style="font-size:26px; color:var(--xhs-ink); font-weight:900;">${escapeHtml(parts[0] || '--')}</strong>
              </div>
            `).join('')}
          </div>
        </div>
      `}

      <div class="cd-col-grid cd-metrics-grid">
        ${parsed.map((parts, idx) => {
          const rowSize = idx < extraRows * (itemsPerRow + 1) ? itemsPerRow + 1 : itemsPerRow
          const num = parts[0] || `#${idx + 1}`
          const label = parts[1] || `关键指标 0${idx + 1}`
          const desc = parts[2] || parts[1] || '实测表现稳定'
          return `
            <div class="cd-bento" style="grid-column:span ${6 / rowSize}">
              <span class="cd-metric-label">${escapeHtml(label)}</span>
              <div class="cd-metric-num">${escapeHtml(num)}</div>
              <span class="cd-metric-sub">${escapeHtml(desc)}</span>
            </div>
          `
        }).join('')}
      </div>

      <div class="cd-col-grid" style="--cols:2;">
        <div class="cd-bento is-tint">
          <span class="cd-section-tag is-accent">核心突破</span>
          <div style="font-size:calc(27px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink); line-height:1.3;">
            ${escapeHtml(parsed[0]?.[1] ? `${parsed[0][1]}：${parsed[0][0]}` : (card.accent || '关键指标显著跃升'))}
          </div>
          <p class="cd-bento-body">${escapeHtml(parsed[0]?.[2] || card.callout || '省去中间繁琐环节，直接拿到稳定结果')}</p>
        </div>
        <div class="cd-bento">
          <span class="cd-section-tag">实测体感</span>
          <div style="font-size:calc(27px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink); line-height:1.3;">
            ${escapeHtml(card.callout || parsed[parsed.length - 1]?.[2] || '全程顺滑，无额外心智负担')}
          </div>
          <p class="cd-bento-body">个人实测记录，不同场景与配置下表现供参考</p>
        </div>
      </div>
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '实测数据')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeStepsHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['第一步 | 先明确输入与目标边界', '第二步 | 跑通最小闭环并检查输出', '第三步 | 固化成可复用的标准模板']
  const parsed = rawLines.map(splitPipeParts)
  const shotHtml = renderImageOrSlot(card)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '实操步骤'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '核心执行流程')}</h2>
      ${card.accent ? `<p class="cd-sub">${escapeHtml(card.accent)}</p>` : ''}
    </div>

    <div class="cd-main">
      ${shotHtml || `
        <div class="cd-table-card">
          <div style="display:flex; align-items:center; justify-content:space-between;">
            <span class="cd-section-tag">流程概览 · 执行流水</span>
            <span class="cd-status-pill">+ ${parsed.length} 步跑通</span>
          </div>
          <table class="cd-table">
            <thead>
              <tr>
                <th>阶段</th>
                <th>核心动作</th>
                <th>校验结果</th>
              </tr>
            </thead>
            <tbody>
              ${parsed.map((parts, idx) => `
                <tr>
                  <td><span class="cd-status-pill" style="padding:3px 12px; font-size:18px;">STEP 0${idx + 1}</span></td>
                  <td class="is-bold">${escapeHtml(parts[0] || `步骤 ${idx + 1}`)}</td>
                  <td class="is-muted">${escapeHtml(parts[1] || '验证通过')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}

      <div class="cd-step-list">
        ${parsed.map((parts, idx) => {
          const title = parts[0] || `步骤 0${idx + 1}`
          const desc = parts.slice(1).join(' · ')
          return `
            <div class="cd-step-item">
              <span class="cd-step-num">${idx + 1}</span>
              <div class="cd-step-content">
                <div class="cd-step-title">${escapeHtml(title)}</div>
                ${desc ? `<div class="cd-step-desc">${escapeHtml(desc)}</div>` : ''}
              </div>
            </div>
          `
        }).join('')}
      </div>

      ${card.callout ? `
        <div class="cd-callout">
          <div class="cd-callout-line">· ${escapeHtml(card.callout)}</div>
        </div>
      ` : ''}
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '流程拆解')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeGridHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['模块一 | 核心要点与边界说明', '模块二 | 关键机制与触发条件', '模块三 | 常见误区与避坑建议', '模块四 | 复用效果与落地收益']
  const parsed = rawLines.map(splitPipeParts)
  const shotHtml = renderImageOrSlot(card)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '核心矩阵'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '关键模块全览')}</h2>
      ${card.accent ? `<p class="cd-sub">${escapeHtml(card.accent)}</p>` : ''}
    </div>

    <div class="cd-main">
      ${shotHtml}

      <div class="cd-col-grid" style="--cols:2;">
        ${parsed.map((parts, idx) => {
          const title = parts[0] || `要点 0${idx + 1}`
          const desc = parts.slice(1).join(' · ')
          return `
            <div class="cd-bento">
              <span class="cd-accent-pill">0${idx + 1}</span>
              <div class="cd-bento-title is-ink" style="font-size:calc(31px * var(--xhs-scale, 1));">${escapeHtml(title)}</div>
              ${desc ? `<p class="cd-bento-body">${escapeHtml(desc)}</p>` : ''}
            </div>
          `
        }).join('')}
      </div>

      ${(card.callout || card.accent) ? `
        <div class="cd-callout">
          <div class="cd-callout-line">· ${escapeHtml(card.callout || card.accent)}</div>
        </div>
      ` : ''}
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '核心矩阵')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeListHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['要点一 | 明确前置条件与适用范围', '要点二 | 严格核对关键参数与配置', '要点三 | 上线前走一遍完整体检清单']
  const parsed = rawLines.map(splitPipeParts)
  const shotHtml = renderImageOrSlot(card)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '重点清单'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '必看核心清单')}</h2>
      ${card.accent ? `<p class="cd-sub">${escapeHtml(card.accent)}</p>` : ''}
    </div>

    <div class="cd-main">
      ${shotHtml}

      <div class="cd-step-list">
        ${parsed.map((parts, idx) => {
          const title = parts[0] || `要点 0${idx + 1}`
          const desc = parts.slice(1).join(' · ')
          return `
            <div class="cd-card" style="flex:1; flex-direction:row; align-items:center; gap:20px; padding:22px 26px;">
              <span class="cd-step-num">${idx + 1}</span>
              <div style="display:flex; flex-direction:column; gap:6px; flex:1;">
                <div style="font-size:calc(29px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink); line-height:1.3;">${escapeHtml(title)}</div>
                ${desc ? `<div style="font-size:calc(23px * var(--xhs-scale, 1)); color:var(--xhs-ink2); line-height:1.45;">${escapeHtml(desc)}</div>` : ''}
              </div>
              <span class="cd-accent-pill">重点</span>
            </div>
          `
        }).join('')}
      </div>

      <div class="cd-callout">
        <div class="cd-callout-line">· ${escapeHtml(card.callout || card.accent || '建议收藏对照检查，避免遗漏关键细节')}</div>
      </div>
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '重点清单')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeQuoteHtml(card, { index, total, author }) {
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['真正的效率提升，不是把旧流程做快，而是把不必要的传话彻底砍掉。']
  const mainQuote = rawLines[0] || ''
  const extraLines = rawLines.slice(1)
  const shotHtml = renderImageOrSlot(card)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow">${escapeHtml(formatEyebrow(index, card.badge, '核心洞察'))}</div>
      <h2 class="cd-title">${highlightHeadingHtml(card.heading || '最戳痛点的一句话')}</h2>
    </div>

    <div class="cd-main">
      <div class="cd-card cd-grow" style="padding:38px 40px; border-left:8px solid var(--xhs-accent); justify-content:center; gap:24px;">
        <div style="font-size:84px; font-weight:900; color:var(--xhs-accent); line-height:0.75; opacity:0.32;">“</div>
        <div style="font-size:calc(44px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink); line-height:1.38; letter-spacing:-0.015em;">
          ${highlightHeadingHtml(mainQuote)}
        </div>
        ${extraLines.map(line => `
          <div style="font-size:calc(30px * var(--xhs-scale, 1)); font-weight:700; color:var(--xhs-ink2); line-height:1.45;">
            ${escapeHtml(line)}
          </div>
        `).join('')}
      </div>

      ${shotHtml || `
        <div class="cd-col-grid" style="--cols:2; flex:0 0 auto;">
          <div class="cd-bento is-tint" style="padding:28px 30px; gap:14px;">
            <span class="cd-section-tag is-accent" style="font-size:calc(25px * var(--xhs-scale, 1));">为什么重要</span>
            <p class="cd-bento-body" style="color:var(--xhs-ink); font-weight:700; font-size:calc(26px * var(--xhs-scale, 1)); line-height:1.48;">
              ${escapeHtml(card.accent || '看清真正消耗精力的瓶颈，才能把好钢用在刀刃上')}
            </p>
          </div>
          <div class="cd-bento" style="padding:28px 30px; gap:14px;">
            <span class="cd-section-tag" style="font-size:calc(25px * var(--xhs-scale, 1));">落地启示</span>
            <p class="cd-bento-body" style="color:var(--xhs-ink); font-weight:700; font-size:calc(26px * var(--xhs-scale, 1)); line-height:1.48;">
              ${escapeHtml(card.callout || '先跑通最小闭环，再逐步沉淀成自己的自动化工具箱')}
            </p>
          </div>
        </div>
      `}

      ${card.callout ? `
        <div class="cd-callout">
          <div class="cd-callout-line">· ${escapeHtml(card.callout)}</div>
        </div>
      ` : ''}
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '金句提炼')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

function synthesizeEndHtml(card, { index, total, author }) {
  const pageNo = String(index + 1).padStart(2, '0')
  const rawLines = Array.isArray(card.lines) && card.lines.length
    ? card.lines
    : ['先收藏 | 下次实操时直接翻出来对照', '跑通闭环 | 按卡片顺序逐项验证', '欢迎交流 | 有问题评论区一起聊']
  const parsed = rawLines.map(splitPipeParts)

  return `
    <div class="cd-header">
      <div class="cd-eyebrow-row">
        <span class="cd-accent-pill">${escapeHtml(cleanBadgeText(card.badge, '写在最后'))}</span>
        <span class="cd-eyebrow-sub">${pageNo} / ${String(total).padStart(2, '0')}</span>
      </div>
      <h2 class="cd-title" style="font-size:calc(60px * var(--xhs-scale, 1));">${highlightHeadingHtml(card.heading || '直接拿走用的行动清单')}</h2>
      ${card.accent ? `<p class="cd-sub">${escapeHtml(card.accent)}</p>` : ''}
    </div>

    <div class="cd-main">
      <div style="display:flex; flex-direction:column; flex:1; justify-content:center; border-top:1px solid var(--xhs-line);">
        ${parsed.map((parts, idx) => {
          const title = parts[0] || `要点 0${idx + 1}`
          const desc = parts.slice(1).join(' · ')
          return `
            <div style="display:grid; grid-template-columns:84px 1fr; gap:18px; align-items:baseline; padding:26px 4px; border-bottom:1px solid var(--xhs-line);">
              <span style="font-family:var(--xhs-mono); font-size:32px; font-weight:800; color:var(--xhs-accent); line-height:1;">0${idx + 1}</span>
              <div style="display:flex; flex-direction:column; gap:6px;">
                <strong style="font-size:calc(29px * var(--xhs-scale, 1)); font-weight:900; color:var(--xhs-ink); line-height:1.3;">${escapeHtml(title)}</strong>
                ${desc ? `<p style="margin:0; font-size:calc(23px * var(--xhs-scale, 1)); color:var(--xhs-ink2); line-height:1.48;">${escapeHtml(desc)}</p>` : ''}
              </div>
            </div>
          `
        }).join('')}
      </div>

      ${card.callout ? `
        <div class="cd-callout" style="background:var(--xhs-tint); border-color:var(--xhs-accent-line);">
          <div class="cd-callout-line" style="color:var(--xhs-ink);">${escapeHtml(card.callout)}</div>
        </div>
      ` : ''}
    </div>

    <div class="cd-footer">
      <span>${escapeHtml(author ? `@${author}` : '全文完')}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  `
}

export function resolveArtboardClassName(card, options) {
  const mode = resolveMode(options || {})
  const kit = mode === 'kit' ? resolveXhsLayoutStyle(options?.designPrompt) : null
  const explicitKit = String(options?.styleId || options?.kitId || '')
  const bleedKit = ['vinyl', 'alpine', 'notebook', 'shanshui'].includes(explicitKit)
  if (bleedKit) return 'xhs-artboard is-bleed'
  if (mode !== 'kit' && card?.html && (card.heading || card.lines?.length)) {
    const endMood = options?.tweaks?.endMood || options?.artDirection?.endMood || options?.templateSnapshot?.spec?.tweaks?.endMood
    const art = ['cover', 'quote'].includes(card.kind) ? ' is-free-art' : ''
    const light = card.kind === 'end' && endMood === 'light' ? ' is-free-letter' : ''
    const original = options?.tweaks?.smartLayout === false ? ' is-free-original' : ''
    return 'xhs-artboard is-free' + art + light + original
  }
  return (kit?.id === 'monocle' || (mode === 'kit' && options?.styleId === 'monocle')) ? 'xhs-artboard is-monocle' : 'xhs-artboard'
}

export function buildCardStyleText({ customCss = '', pageCss = '' } = {}) {
  const parts = [XHS_ARTBOARD_CSS]
  const cleanDeck = sanitizeXhsCss(customCss, { maxChars: DERIVE_LIMITS.xhs.customCss })
  if (cleanDeck) parts.push(cleanDeck)
  const cleanPage = sanitizeXhsCss(pageCss, { maxChars: DERIVE_LIMITS.xhs.pageCss })
  if (cleanPage) parts.push(cleanPage)
  return parts.join('\n\n')
}

const ALPINE_KIT_RE = /瑞士山岳|山岳铁路|alpine railway/i
const NOTEBOOK_KIT_RE = /手账|备课本|红笔.*批注|笔记线条/i
const VINYL_KIT_RE = /黑胶|唱片|vinyl|潮流.*zine|拼贴/i
const NEWYORKER_KIT_RE = /纽约客|复古.*报纸|苹果印刷|特稿|专栏/i
const MONOCLE_KIT_RE = /monocle|知日|日系.*杂志|暖纸/i
const SWISS_KIT_RE = /瑞士.*荧光笔|瑞士海报|大字报|荧光笔批注/i
const MANUAL_KIT_RE = /工业.*说明书|工具说明书|规格参数/i

function synthesizeDistinctKitCardHtml(kitId, card, { index = 0, total = 1, author = '' } = {}) {
  const esc = escapeHtml
  const kind = card?.kind || 'list'
  const lines = Array.isArray(card?.lines) ? card.lines.filter(Boolean).slice(0, 6) : []
  const pageNo = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`
  const heading = esc(card?.heading || '未命名主题')
  const badge = esc(card?.badge || card?.accent || '')
  const image = renderImageTag(card, 'contain')
  const body = lines.map((line, i) => `<div class="${kitId === 'archive' ? 'ma-evidence' : kitId === 'soft-editorial' ? (i === 0 ? 'se-pullquote' : 'se-caption') : kitId === 'urban-poster' ? 'up-block' : 'fj-specimen'}">${esc(line)}</div>`).join('')
  const meta = kitId === 'archive'
    ? `<div class="ma-file-index"><span>FILE ${pageNo}</span><span>${badge}</span></div><hr class="ma-rule">`
    : kitId === 'soft-editorial'
      ? `<div class="se-kicker">${badge || 'FIELD NOTE'} · ${pageNo}</div><hr class="se-rule">`
      : kitId === 'urban-poster'
        ? `<div class="up-index">${pageNo} / CITY EDITION</div><span class="up-tape">${badge || 'OBSERVATION'}</span>`
        : `<div class="fj-label"><span>${badge || 'FIELD JOURNAL'}</span><span>${pageNo}</span></div>`
  const layout = kitId === 'archive' ? 'ma-layout' : kitId === 'soft-editorial' ? 'se-layout' : kitId === 'urban-poster' ? 'up-layout' : 'fj-layout'
  return `<div class="${layout}">${meta}<h1 class="cd-title">${heading}</h1>${image ? `<div class="cd-image-wrap">${image}</div>` : ''}<div class="cd-main">${body || `<div class="${kitId === 'field-journal' ? 'fj-note' : kitId === 'soft-editorial' ? 'se-caption' : kitId === 'urban-poster' ? 'up-grid' : 'ma-evidence'}">${esc(card?.callout || author || '')}</div>`}</div></div>`
}

function splitFallbackLine(line, fallbackTitle = '') {
  const parts = splitPipeParts(line)
  if (parts.length > 1) return { title: parts[0], desc: parts.slice(1).join(' · ') }
  // Split the label once, keeping times, URLs and punctuation in the copy.
  const match = line.match(/^([^：:]{1,12})(?:：|:\s+)(.+)$/)
  return match ? { title: match[1].trim(), desc: match[2].trim() } : { title: fallbackTitle, desc: line }
}

function compactComparison(lines) {
  return lines.length >= 2 && lines.every(line => [...line].length <= 26)
}

function comparisonHtml(lines, family) {
  if (!lines.length) return ''
  const entries = lines.map((line, i) => {
    const { title, desc } = splitFallbackLine(line)
    const marker = family === 'vn' ? `<span class="vn-cut">${String(i + 1).padStart(2, '0')}</span>` : ''
    return `<div class="duo-item">${marker}<div>${title ? `<strong>${escapeHtml(title)}</strong>` : ''}<p>${escapeHtml(desc)}</p></div></div>`
  }).join('')
  return `<div class="${family}-duo${compactComparison(lines) ? ' duo-pairs' : ''}">${entries}</div>`
}

function synthesizeNotebookCardHtml(card, { index = 0, total = 1, author = '' } = {}) {
  const esc = escapeHtml
  const kind = card?.kind || 'list'
  const pageNo = `${String(index + 1).padStart(2, '0')} / ${String(Math.max(1, total)).padStart(2, '0')}`
  const heading = esc(card?.heading || '备课本实测笔记')
  const badge = esc(card?.badge || '实测笔记')
  const accent = esc(card?.accent || '')
  const callout = esc(card?.callout || '')
  const lines = Array.isArray(card?.lines) ? card.lines.map(l => String(l || '').trim()).filter(Boolean) : []
  const tags = Array.isArray(card?.tags) ? card.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 3) : []
  const imgTag = renderImageTag(card, 'contain')
  const photoHtml = imgTag
    ? `<div class="nb-photo" data-xhs-slot="image">${imgTag}</div>`
    : ''
  const ink = 'var(--xhs-ink, #242730)'
  const ink2 = 'var(--xhs-ink2, #4B4740)'

  let bodyHtml = ''
  if (kind === 'cover') {
    const bulletHtml = lines.map(line =>
      `<div class="nb-check-item"><span class="nb-margin-tag">☑</span><div style="font-size:32px;font-weight:700;line-height:1.45;color:${ink}">${esc(line)}</div></div>`
    ).join('')
    const tagsHtml = tags.map(t => `<span class="nb-washi">${esc(t)}</span>`).join('')
    const summary = tagsHtml || callout
      ? `<div class="nb-summary-box"><div style="display:flex;gap:10px;flex-wrap:wrap">${tagsHtml}</div><strong>${callout}</strong></div>` : ''
    bodyHtml = `<div style="display:flex;flex-direction:column;gap:16px"><span class="nb-washi">${badge}</span><h1 style="margin:0;font-size:82px;line-height:1.18;font-weight:900;color:${ink}">${highlightHeadingHtml(card.heading || '备课本实测笔记', 'nb-highlight')}</h1>${accent ? `<div class="nb-red-note">${accent}</div>` : ''}</div>${photoHtml}${bulletHtml ? `<div>${bulletHtml}</div>` : ''}${summary}`
  } else if (kind === 'grid') {
    const cells = (lines.length ? lines.slice(0, 4) : ['重点一', '重点二', '重点三', '重点四']).map((line, i) => {
      const { title, desc } = splitFallbackLine(line, `重点 0${i + 1}`)
      return `<div class="nb-index-card"><span class="nb-margin-tag">0${i + 1}</span><div style="font-size:27px;font-weight:900;color:${ink};line-height:1.25">${esc(title)}</div><div style="font-size:28px;line-height:1.5;color:${ink2}">${esc(desc)}</div></div>`
    }).join('')
    bodyHtml = `<div><span class="nb-washi">${badge}</span><h1 style="margin:14px 0 6px;font-size:54px;line-height:1.18;font-weight:900;color:${ink}">${heading}</h1>${accent ? `<div class="nb-red-note">${accent}</div>` : ''}</div>${photoHtml}<div class="nb-index-grid">${cells}</div>${callout ? `<div class="nb-sticky"><div style="font-size:28px;font-weight:800">${callout}</div></div>` : ''}`
  } else if (kind === 'compare') {
    bodyHtml = `<div><span class="nb-washi">${badge}</span><h1 style="margin:14px 0 6px;font-size:54px;line-height:1.18;font-weight:900;color:${ink}">${heading}</h1>${accent ? `<div class="nb-red-note">${accent}</div>` : ''}</div>${photoHtml}${comparisonHtml(lines, 'nb')}${callout ? `<div class="nb-summary-box"><span class="nb-margin-tag">课后批注</span><div style="font-size:30px;font-weight:800">${callout}</div></div>` : ''}`
  } else if (kind === 'metrics') {
    const rows = (lines.length ? lines.slice(0, 4) : ['关键实测指标']).map((line, i) => {
      const { title, desc } = splitFallbackLine(line, `指标 0${i + 1}`)
      return `<div class="nb-check-item"><span class="nb-margin-tag">☑</span><div style="font-size:30px;line-height:1.48;color:${ink}"><b>${esc(title)}</b> · ${esc(desc)}</div></div>`
    }).join('')
    bodyHtml = `<div><span class="nb-washi">${badge}</span><h1 style="margin:14px 0 8px;font-size:54px;line-height:1.18;font-weight:900;color:${ink}">${heading}</h1>${accent ? `<div class="nb-fill-blank"><span>实测关键数</span><span class="nb-blank-line">${accent}</span></div>` : ''}</div>${photoHtml}<div>${rows}</div>${callout ? `<div class="nb-summary-box"><span class="nb-margin-tag">课后批注</span><div style="font-size:28px;font-weight:800">${callout}</div></div>` : ''}`
  } else if (kind === 'quote') {
    bodyHtml = `<div><span class="nb-washi">${badge}</span></div><div style="padding:20px 0"><h1 style="margin:0;font-size:52px;line-height:1.34;font-weight:900;color:${ink}"><span class="nb-red-circle">划重点</span> ${heading}</h1>${accent ? `<p style="margin:24px 0 0;font-size:28px;font-weight:800;line-height:1.5;color:${ink2}">${accent}</p>` : ''}</div>${photoHtml}${lines.length ? `<div class="nb-sticky">${lines.slice(0, 3).map(l => `<div style="font-size:28px;font-weight:700;line-height:1.48">• ${esc(l)}</div>`).join('')}</div>` : ''}${callout ? `<div class="nb-summary-box"><div style="font-size:28px;font-weight:800">${callout}</div></div>` : ''}`
  } else if (kind === 'end') {
    const items = lines.map(
      (line, i) => `<div class="nb-check-item"><span class="nb-margin-tag">□ 0${i + 1}</span><div style="font-size:24px;font-weight:700;line-height:1.48;color:${ink}">${esc(line)}</div></div>`,
    ).join('')
    bodyHtml = `<div><span class="nb-washi">${badge}</span><h1 style="margin:14px 0 8px;font-size:58px;line-height:1.18;font-weight:900;color:${ink}">${heading}</h1>${accent ? `<div class="nb-red-note">${accent}</div>` : ''}</div>${photoHtml}<div>${items}</div><div class="nb-tear-cta"><div style="font-size:24px;font-weight:900;color:${ink}">${callout || '觉得有收获，欢迎点赞收藏'}</div><span class="nb-stamp">完结归档</span></div>`
  } else {
    const items = lines.map((line, i) => {
      const [title, ...details] = line.split(/\s*[|｜：]\s*/)
      return `<div class="nb-check-item"><span class="nb-margin-tag">${kind === 'steps' ? `0${i + 1}` : '☑'}</span><div style="display:flex;flex-direction:column;gap:4px"><div style="font-size:32px;font-weight:900;color:${ink};line-height:1.3">${esc(title)}</div>${details.length ? `<div style="font-size:28px;line-height:1.5;color:${ink2}">${esc(details.join(' · '))}</div>` : ''}</div></div>`
    }).join('')
    bodyHtml = `<div><span class="nb-washi">${badge}</span><h1 style="margin:14px 0 6px;font-size:54px;line-height:1.18;font-weight:900;color:${ink}">${heading}</h1>${accent ? `<div class="nb-red-note">${accent}</div>` : ''}</div>${photoHtml}<div>${items}</div>${callout ? `<div class="nb-sticky is-blush"><span class="nb-margin-tag">备课批注</span><div style="font-size:28px;font-weight:800;line-height:1.45">${callout}</div></div>` : ''}`
  }

  return `<div class="nb-paper"><div class="cd-header nb-head-row"><span>FIELD NOTES</span><span>${pageNo}</span></div><div class="cd-main nb-notes">${bodyHtml}</div><div class="cd-footer" style="display:flex;justify-content:space-between;align-items:center;font-size:18px;color:var(--xhs-ink3,#736C60);padding-top:10px;border-top:1px solid #DDD4C1"><span>${esc(author || '红笔手账')}</span><span>✎</span></div></div>`
}

function synthesizeVinylCardHtml(card, { index = 0, total = 1 } = {}) {
  const esc = escapeHtml
  const kind = card?.kind || 'list'
  const num = String(index + 1).padStart(2, '0')
  const pageNo = `${num} / ${String(Math.max(1, total)).padStart(2, '0')}`
  const heading = esc(card?.heading || '黑胶实测记录')
  const badge = esc(card?.badge || 'SIDE A')
  const accent = esc(card?.accent || '')
  const callout = esc(card?.callout || '')
  const lines = Array.isArray(card?.lines) ? card.lines.map(l => String(l || '').trim()).filter(Boolean) : []
  const imgTag = renderImageTag(card, 'contain')
  const photoHtml = imgTag
    ? `<div class="vn-sleeve-shot" data-xhs-slot="image">${imgTag}</div>`
    : ''
  const tracksHtml = lines.map((line, i) => {
    const [title, ...details] = line.split(/\s*[|｜：]\s*/)
    return `<div class="vn-track"><span class="vn-track-no">${String(i + 1).padStart(2, '0')}</span><div style="flex:1"><div style="font-size:34px;font-weight:900;line-height:1.3">${esc(title)}</div>${details.length ? `<div style="font-size:29px;opacity:.78;line-height:1.45;margin-top:4px">${esc(details.join(' · '))}</div>` : ''}</div></div>`
  }).join('')

  if (kind === 'end') {
    return `<div class="vn-finale"><div class="vn-dark-top"><span class="vn-sticker">LAST TRACK · ${pageNo}</span><h1 style="margin:24px 0 0;font-size:62px;line-height:1.14;font-weight:900;color:#FFFFFF">${heading}</h1>${accent ? `<p style="margin:14px 0 0;font-size:23px;color:rgba(255,255,255,.8)">${accent}</p>` : ''}</div><div class="vn-finale-light"><div class="cd-main">${photoHtml}${tracksHtml}</div><div class="vn-ribbon">${callout || '点赞收藏，下张唱片见'}</div></div></div>`
  }

  let mainBody = ''
  if (kind === 'metrics') {
    const readings = lines.map(line => {
      const [key, ...values] = line.split(/\s*[|｜：]\s*/)
      return `<div class="vn-reading"><span>${esc(key)}</span>${values.length ? `<strong>${esc(values.join(' · '))}</strong>` : ''}</div>`
    }).join('')
    mainBody = `<h1 style="font-size:68px;line-height:1.16;color:white">${heading}</h1>${photoHtml}<div>${readings}</div>${accent ? `<div class="vn-ribbon">${accent}</div>` : ''}`
  } else if (kind === 'compare') {
    mainBody = `<h1 class="vn-side-title">${heading}</h1>${photoHtml}${comparisonHtml(lines, 'vn')}${accent ? `<div class="vn-ribbon">${accent}</div>` : ''}`
  } else if (kind === 'quote') {
    mainBody = `<blockquote style="margin:0;font-size:48px;line-height:1.34;font-weight:900;color:#FFFFFF;border-left:6px solid var(--xhs-accent);padding-left:24px">“${heading}”</blockquote>${photoHtml}${accent ? `<div class="vn-ribbon">${accent}</div>` : ''}<div>${tracksHtml}</div>`
  } else if (kind === 'grid') {
    const cells = (lines.length ? lines.slice(0, 4) : ['模块一', '模块二', '模块三', '模块四']).map((line, i) => {
      const { title, desc } = splitFallbackLine(line, `0${i + 1}`)
      return `<div style="padding:20px;border:1.5px solid rgba(255,255,255,.2);border-radius:8px"><div style="font-family:var(--xhs-mono);font-size:18px;color:var(--xhs-accent);font-weight:900">0${i + 1}</div><div style="margin-top:6px;font-size:25px;font-weight:900;color:#FFFFFF">${esc(title)}</div><div style="margin-top:6px;font-size:20px;line-height:1.48;color:rgba(255,255,255,.8)">${esc(desc)}</div></div>`
    }).join('')
    mainBody = `<h1 style="margin:0;font-size:56px;line-height:1.14;font-weight:900;color:#FFFFFF">${heading}</h1>${photoHtml}<div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">${cells}</div>`
  } else {
    const discSvg = kind === 'cover'
      ? `<svg class="vn-record" viewBox="0 0 320 320" aria-hidden="true">
          <circle cx="160" cy="160" r="158" fill="#17171C" stroke="#65656B" stroke-width="3"/>
          ${Array.from({ length: 16 }, (_, i) => `<circle cx="160" cy="160" r="${61 + i * 6}" fill="none" stroke="#fff" stroke-opacity="${i % 5 ? .09 : .28}"/>`).join('')}
          <circle cx="160" cy="160" r="54" fill="var(--xhs-accent)"/><circle cx="160" cy="160" r="10" fill="#141118"/>
        </svg>`
      : ''
    mainBody = `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px"><h1 style="margin:0;font-size:${kind === 'cover' ? 92 : 64}px;line-height:1.14;font-weight:900;color:#FFFFFF;flex:1">${heading}</h1>${discSvg}</div>${accent ? `<div class="vn-ribbon">${accent}</div>` : ''}${photoHtml}<div>${tracksHtml}</div>`
  }

  return `<div class="vn-sleeve">${kind === 'cover' ? '' : `<div class="vn-wm">${num}</div>`}<div class="cd-header" style="display:flex;flex-direction:row;justify-content:space-between;align-items:center"><span class="vn-sticker">${kind === 'metrics' ? 'LOUDNESS DATA' : badge}</span><span style="font-family:var(--xhs-mono);font-size:20px;color:rgba(255,255,255,.72)">VINYL ZINE</span></div><div class="cd-main vn-playlist" style="display:flex;flex-direction:column;gap:32px;flex:1;justify-content:safe center">${mainBody}</div><div class="cd-footer" style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid rgba(255,255,255,.22);padding-top:16px;font-size:20px;color:rgba(255,255,255,.78)"><span>${callout || 'VINYL ZINE EDITION'}</span><span>${pageNo}</span></div></div>`
}

function synthesizeSpreadHtml(kit, card, { index, total, author }) {
  const report = kit === 'tech'
  const opening = card.kind === 'cover' || card.kind === 'quote'
  const pairs = ['grid', 'compare', 'metrics'].includes(card.kind)
  const terminal = report && !pairs
  const page = n => String(n).padStart(2, '0')
  const image = renderImageTag(card, 'contain')
  const lines = (Array.isArray(card.lines) ? card.lines : []).map(l => String(l).trim()).filter(Boolean)
  const dense = (image && lines.length >= 2) || lines.join('').length > 95 || [...String(card.heading || '')].length > 20
  const rows = lines.map((line, i) => {
    const parts = splitPipeParts(line)
    const label = parts.length > 1 ? parts.shift() : page(i + 1)
    const body = parts.join(' · ') || line
    const value = card.kind === 'metrics' && body.length <= 12 && /\d/.test(body)
    return `<div class="spread-row${!report && !pairs ? ' ed-asym' : ''}"><strong>${escapeHtml(label)}</strong><span${value ? ' class="spread-value"' : ''}>${escapeHtml(body)}</span></div>`
  }).join('')
  const section = report ? 'LAB REPORT' : 'FEATURE'
  const note = card.callout || (Array.isArray(card.tags) ? card.tags.join('　/　') : '')
  return `
    <div class="cd-header spread-head ${report ? 'tc-head' : 'ed-head'}">
      <span class="${report ? 'tc-label' : 'ed-kicker'}">${escapeHtml(card.badge || section)}</span>
      <span>${page(index + 1)} / ${page(total)}</span>
    </div>
    <div class="cd-main spread-main ${report ? 'tc-report' : 'ed-feature'}${opening ? ' is-opening' : ''}${dense ? ' is-dense' : ''}">
      <div>
        <h1 class="spread-title${report ? '' : ' ed-serif-hero'}">${escapeHtml(card.heading || '')}</h1>
        ${card.accent && card.accent !== card.heading ? `<p class="spread-lead">${escapeHtml(card.accent)}</p>` : ''}
      </div>
      ${image ? `<div class="spread-image ${report ? 'cd-shot-window' : 'ed-fig'}" data-xhs-slot="image">${image}</div>` : ''}
      ${rows ? `<div class="spread-rows${pairs ? ' spread-pairs' : ''}${terminal ? ' tc-term' : ''}">
        ${terminal ? '<div class="tc-term-bar">›_　NOTES</div>' : ''}${rows}
      </div>` : ''}
      ${note && note !== card.accent ? `<div class="spread-note">${escapeHtml(note)}</div>` : ''}
    </div>
    <div class="cd-footer spread-foot"><span>${section}</span><span>${escapeHtml(author || '')}</span></div>`
}

function synthesizePrintCardHtml(kit, card, { index, total, author }) {
  const esc = escapeHtml
  const num = String(index + 1).padStart(2, '0')
  const count = String(total).padStart(2, '0')
  const swiss = kit === 'swiss'
  const journal = kit === 'monocle'
  const kind = card.kind || 'list'
  const heading = String(card.heading || '').trim()
  const accent = card.accent && !heading.includes(card.accent) ? String(card.accent).trim() : ''
  const note = card.callout || (Array.isArray(card.tags) ? card.tags.join('　/　') : '')
  const lines = (Array.isArray(card.lines) ? card.lines : []).map(l => String(l || '').trim()).filter(Boolean)
  const image = renderImageTag(card, 'contain')
  const opening = kind === 'cover' || kind === 'quote'
  const dense = (image && lines.length > 1) || lines.length > 4 || [...heading].length > 18 ||
    (heading + accent + note + lines.join('')).length > 126
  const pairs = journal
    ? ['compare', 'grid'].includes(kind) && lines.every(line => [...line].length <= 38)
    : ['compare', 'grid', 'metrics'].includes(kind) || (swiss && kind === 'cover')
  const layout = `cd-main spread-main print-sheet${opening ? ' is-opening' : ''}${dense ? ' is-dense' : ''}`
  const titleClass = !journal && kind === 'quote' && !/^[“「『"]/.test(heading) ? 'spread-title print-quote' : 'spread-title'
  const lead = accent ? `<p class="spread-lead">${esc(accent)}</p>` : ''
  const figure = image ? `<div class="spread-image" data-xhs-slot="image">${image}</div>` : ''
  const rowClass = swiss ? 'sw-cell' : journal ? 'mo-hairline-item' : 'ind-spec-row'
  const rows = lines.map((line, i) => {
    // A Chinese label or an explicit pipe separates fields. Preserve times and URLs.
    const parts = splitPipeParts(line)
    const match = parts.length === 1 && line.match(/^([^：]{1,12})：(.+)$/)
    const label = parts.length > 1 ? parts.shift() : match ? match[1] : ''
    const body = match ? match[2] : parts.join(' · ') || line
    const seq = String(i + 1).padStart(2, '0')
    const prefix = kind === 'steps' && label && !/^\d/.test(label) ? `<span class="print-index">${seq}</span>` : ''
    const stack = journal && !pairs && [...label].length > 8
    const metric = kind === 'metrics' && body.length <= 14 && /\d/.test(body)
    return `<div class="spread-row print-entry ${rowClass}${stack ? ' mo-stacked' : ''}"><strong>${prefix}${esc(label || seq)}</strong><span${metric ? ' class="spread-value"' : ''}>${esc(body)}</span></div>`
  }).join('')
  const journalGrid = kind === 'end' ? 'mo-letter-end' : kind === 'metrics' ? 'mo-ledger' : 'mo-list'
  const grid = swiss ? 'sw-grid' : journal ? journalGrid : 'ind-frame'
  const entries = rows ? `<div class="spread-rows ${grid}${pairs ? ' spread-pairs' : ''}">${rows}</div>` : ''
  const closing = note && note !== accent && note !== heading
    ? `<div class="spread-note ${swiss ? 'sw-note' : journal ? 'mo-signature' : 'ind-tear-note'}">${esc(note)}</div>` : ''
  const sectionName = swiss ? 'SWISS GRID' : journal ? 'JOURNAL' : 'FIELD MANUAL'
  const footer = `<div class="cd-footer print-foot"><span>${esc(author || sectionName)}</span><span>共 ${count} 页</span></div>`

  if (swiss) {
    const short = accent && [...accent].length <= 7 && kind !== 'quote'
    const hero = short
      ? `<div class="sw-anchor"><span class="hl-mark">${esc(accent)}</span></div><h1 class="spread-title">${esc(heading)}</h1>`
      : `<h1 class="${titleClass}">${highlightHeadingHtml(heading, 'hl-mark')}</h1>${lead}`
    return `<div class="cd-header print-head sw-head sw-proof"><span>${esc(card.badge || '大字报')}</span><span class="sw-folio">${num}</span></div>
      <div class="${layout} sw-poster"><div>${hero}</div><hr class="sw-heavy-rule" />${figure}${entries}${closing}</div>${footer}`
  }
  if (journal) {
    const rail = card.badge && [...String(card.badge)].length <= 12 ? card.badge : '专题手记'
    const section = card.badge && card.badge !== rail ? card.badge : 'JOURNAL'
    const body = figure || entries ? `<div class="mo-body-with-rail"><div class="mo-rail">${esc(rail)}</div><div class="mo-column">${figure}${entries}</div></div>` : ''
    return `<div class="cd-header print-head mo-issue-bar"><span>${esc(body ? section : card.badge || section)}</span><span>特集</span></div>
      <div class="${layout} mo-journal"><div class="mo-title-block${kind === 'quote' ? ' mo-pull' : ''}"><div><h1 class="${titleClass}">${esc(heading)}</h1>${lead}</div><span class="mo-giant-num">${num}</span></div>${body}${closing}</div>${footer}`
  }
  return `<div class="cd-header print-head ind-head"><span class="ind-tag">UNIT</span><span>${esc(card.badge || '操作手册')}</span></div>
    <div class="${layout} ind-manual"><div class="ind-title-block"><span class="ind-giant-num">${num}</span><div><h1 class="${titleClass}">${esc(heading)}</h1>${lead}</div></div>${figure}${entries}${closing}</div>${footer}`
}

function synthesizeNewyorkerCardHtml(card, { index, total, author }) {
  const esc = escapeHtml
  const { kind, heading = '', badge, accent, callout } = card
  const lines = (Array.isArray(card.lines) ? card.lines : []).map(l => String(l || '').trim()).filter(Boolean)
  const image = renderImageTag(card, 'contain')
  const dense = (image && lines.length > 1) || lines.join('').length > 110 || [...heading].length > 18
  const pair = kind === 'compare' ? compactComparison(lines)
    : ['grid', 'cover'].includes(kind) && lines.length >= 2 && lines.every(l => [...l].length <= 46)
  const columns = pair ? 'ny-cols' : kind === 'metrics' ? 'ny-figures' : 'ny-stories'
  const stories = lines.map((line, i) => {
    const { title: label, desc: body } = splitFallbackLine(line)
    const first = [...body][0]
    const drop = !i && !label && !dense && kind === 'cover' && /^[一-龥]/.test(first) && body.length > 14
    const copy = drop ? `<span class="ny-dropcap">${first}</span>${esc(body.slice(1))}` : esc(body)
    const title = kind === 'steps' ? `${i + 1} / ${label}` : label
    return `<div class="ny-col">${title ? `<strong>${esc(title)}</strong>` : ''}<p>${copy}</p></div>`
  }).join('')
  const page = n => String(n).padStart(2, '0')
  return `<div class="cd-header"><div class="ny-masthead"><span>${esc(badge || '特稿')}</span><b>THE DISPATCH</b><span>${page(index + 1)} / ${page(total)}</span></div></div>
    <div class="cd-main spread-main ny-press${dense ? ' is-dense' : ''}${kind === 'cover' || kind === 'quote' ? ' is-opening' : ''}">
      <div><h1 class="ny-serif-title spread-title${kind === 'quote' ? ' ny-quotation' : ''}">${esc(heading)}</h1>
      ${accent && accent !== heading ? `<p class="ny-deck">${esc(accent)}</p>` : ''}</div>
      ${image ? `<div class="ny-fig spread-image" data-xhs-slot="image">${image}</div>` : ''}
      ${stories ? `<div class="${columns}">${stories}</div>` : ''}
      ${callout && callout !== accent && callout !== heading ? `<blockquote class="ny-pullquote">${esc(callout)}</blockquote>` : ''}
    </div>
    <div class="cd-footer print-foot"><span>${esc(author || '专栏')}</span><span class="ny-endmark">■</span></div>`
}

function synthesizeAlpineCardHtml(card, { index = 0, total = 1 } = {}) {
  const esc = escapeHtml
  const kind = card?.kind || 'list'
  const pageNo = `${String(index + 1).padStart(2, '0')} / ${String(Math.max(1, total)).padStart(2, '0')}`
  const heading = esc(card?.heading || '瑞士山岳实测')
  const badge = esc(card?.badge || (kind === 'cover' ? 'ALPINE FIELD TEST' : `第 ${index + 1} 站`))
  const accent = esc(card?.accent || '')
  const callout = esc(card?.callout || '')
  const lines = Array.isArray(card?.lines) ? card.lines.map(l => String(l || '').trim()).filter(Boolean) : []
  const tags = Array.isArray(card?.tags) ? card.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 3) : []
  const alpineImgTag = renderImageTag(card, 'contain')
  const splitLine = (line, fallbackTitle) => {
    const parts = line.split(/[：:|｜]/).map(s => s.trim()).filter(Boolean)
    return parts.length > 1
      ? { title: parts[0], desc: parts.slice(1).join(' · ') }
      : { title: fallbackTitle, desc: line }
  }
  const panoSvg = `<svg class="p2-pano" viewBox="0 0 1080 500"><rect width="1080" height="500" fill="var(--alpine-sky)" /><path d="M0 500 L0 330 L260 150 L470 300 L730 60 L1080 250 L1080 500 Z" fill="var(--alpine-blue)" /><path d="M470 300 L730 60 L860 160 L1080 250 L1080 500 L640 500 Z" fill="var(--xhs-dark)" opacity="0.28" /><path d="M690 108 L730 60 L800 128 L768 152 L742 118 L716 152 Z" fill="var(--alpine-sky)" /><path d="M226 180 L260 150 L298 182 L276 196 L258 172 L238 198 Z" fill="var(--alpine-sky)" /><path d="M40 440 L1040 90" stroke="var(--alpine-rail)" stroke-width="5" fill="none" /><circle cx="40" cy="440" r="11" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="5" /><circle cx="520" cy="272" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /><circle cx="860" cy="153" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /></svg>`

  if (kind === 'cover') {
    const rawHeading = String(card?.heading || '').trim() || '瑞士山岳海报'
    // Keep product names and decimals intact, and punctuation off the next line.
    const chars = Array.from(rawHeading)
    const hLen = chars.length
    const split = chars.map((_, i) => i).filter(i => i >= 2 && i <= hLen - 2 &&
      !/[，。！？、：；）】」》,.!?%]/.test(chars[i]) && !/[（【「《]/.test(chars[i - 1]) &&
      !/^[a-z0-9.+_-]{2}$/i.test(chars[i - 1] + chars[i]))
      .sort((a, b) => Math.abs(a - hLen * .45) - Math.abs(b - hLen * .45))[0]
    const cut = hLen > 7 && split ? split : hLen
    const t1 = esc(chars.slice(0, cut).join('').trim())
    const t2 = esc(chars.slice(cut).join('').trim())
    const t1Size = t2 ? Math.min(62, Math.max(40, Math.floor(788 / cut))) : Math.min(108, Math.max(44, Math.floor(788 / hLen)))
    const t2Size = Math.min(104, Math.max(44, Math.floor(788 / Math.max(1, hLen - cut))))
    const bulletHtml = lines.filter(line => line !== card.accent && line !== card.callout).map(
      line => `<div class="p1-line"><i></i>${esc(line)}</div>`,
    ).join('')
    const tagsHtml = tags.map(t => `<span>${esc(t)}</span>`).join('')
    return `<div class="ap-layout p1-scene">
${alpineCoverSvg}
<div class="p1-head"><span class="p1-badge">${badge}</span><span class="p1-no">NO.${pageNo}</span></div>
<div class="p1-hero"><span class="p1-kicker">ALPINE FIELD REPORT</span><h1 class="p1-title"><span class="t1" style="font-size:${t1Size}px">${t1}</span>${t2 ? `<span class="t2" style="font-size:${t2Size}px">${t2}</span>` : ''}</h1>${accent ? `<div class="p1-accent"><u>${accent}</u></div>` : ''}</div>
<div class="p1-foot"><div class="p1-lines">${bulletHtml}</div><div class="p1-bottom"><span class="p1-callout">${callout || '沿缆车线，一站一站看'}</span><span class="p1-tags">${tagsHtml}</span></div></div>
</div>`
  }

  if (kind === 'steps') {
    const stations = (lines.length ? lines.slice(0, 3) : ['起点准备', '过程执行', '结果验收']).map((line, i) => {
      const { title, desc } = splitLine(line, `步骤 ${i + 1}`)
      return `<div class="p3-st"><span class="p3-no">ST.${String(i + 1).padStart(2, '0')}</span><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>`
    }).join('')
    const mediaHtml = alpineImgTag
      ? `<div class="p3-shot cd-shot-window" data-xhs-slot="image">${alpineImgTag}</div>`
      : panoSvg
    return `<div class="ap-layout cd-header p3-head"><span class="p3-badge">${badge}</span><span class="p3-pageno">${pageNo}</span></div>
<div class="cd-main p3-main"><h1 class="ap-heavy p3-title">${heading}</h1>${mediaHtml}${accent ? `<p class="p3-cap">${accent}</p>` : ''}<div class="p3-route"><div class="p3-rail"><svg viewBox="0 0 1000 56"><line x1="8" y1="50" x2="992" y2="8" stroke="var(--alpine-rail)" stroke-width="3" /><polygon points="992,6 966,2 973,17" fill="var(--alpine-rail)" /></svg><i class="p3-dot p3-d1"></i><i class="p3-dot p3-d2"></i><i class="p3-dot p3-d3"></i></div><div class="p3-stations">${stations}</div></div></div>
<div class="cd-footer p3-foot"><hr class="ap-hairline" /><div class="p3-footrow"><b>${callout || heading}</b><span>${pageNo}</span></div></div>`
  }

  if (kind === 'metrics') {
    const numMatch = String(card?.accent || card?.heading || '').match(/([\d.,]+)\s*(?:→|->|到)\s*([\d.,]+)\s*([^\s，。]*)/)
    const bigHtml = numMatch
      ? `<span class="n from">${esc(numMatch[1])}</span><span class="p4-arrow">→</span><span class="n">${esc(numMatch[2])}</span>${numMatch[3] ? `<span class="unit">${esc(numMatch[3])}</span>` : ''}`
      : `<span class="n">${esc((String(card?.accent || '').match(/[\d.,]+[%万千秒分小时倍个条次]?/) || [pageNo.split('/')[0].trim()])[0])}</span>`
    const rowsHtml = (lines.length ? lines.slice(0, 3) : ['核心实测数据']).map((line, i) => {
      const { title, desc } = splitLine(line, `指标 ${i + 1}`)
      return `<div class="p4-row"><span class="k">${esc(title)}</span><span class="v">${esc(desc)}</span></div>`
    }).join('')
    return `<div class="ap-layout p4-wrap">
<div class="p4-top"><div class="p4-route"><span class="ap-station">${badge}</span><span class="p4-km">${pageNo}</span></div><hr class="ap-hairline p4-hair" /></div>
<div class="p4-main"><div class="p4-left"><p class="p4-lead">${heading}${accent ? ` · <strong>${accent}</strong>` : ''}</p><div class="p4-big">${bigHtml}</div><svg class="p4-under" viewBox="0 0 300 14"><path d="M2 9 Q 75 2 150 8 T 298 6" fill="none" stroke="var(--alpine-rail)" stroke-width="5" stroke-linecap="round" /></svg><div class="p4-rows">${rowsHtml}</div></div><div class="p4-right"><svg viewBox="0 0 380 560" width="100%" style="display:block"><polygon points="0,560 380,120 380,560" fill="var(--alpine-blue)" /><polygon points="380,120 380,238 296,258 258,198 322,196" fill="var(--alpine-sky)" /><path d="M60 560 Q 150 430 250 380" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" /><line x1="10" y1="500" x2="372" y2="150" stroke="var(--alpine-rail)" stroke-width="5" /><circle cx="210" cy="310" r="13" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="5" /></svg></div></div>
<div class="p4-footer"><span class="ap-station">${badge}</span><span class="p4-foot-txt">${callout || heading}</span></div>
</div>`
  }

  if (kind === 'quote') {
    const factsHtml = (lines.length ? lines.slice(0, 3) : ['核心判断', '长期价值']).map((line, i) => {
      const { title, desc } = splitLine(line, `0${i + 1}`)
      return `<div class="p5-fact"><div class="p5-num">${esc(title)}</div><div class="p5-lab">${esc(desc)}</div></div>`
    }).join('')
    return `<div class="ap-layout p5-wrap">
<div class="cd-header p5-head"><span class="ap-station">${badge}</span><span class="p5-no">${String(index + 1).padStart(2, '0')}</span></div>
<div class="cd-main p5-main"><div class="p5-qmark">“</div><div class="p5-quote">${heading}</div>${accent ? `<div class="p5-flip">${accent}</div>` : ''}${callout ? `<div class="p5-sub">${callout}</div>` : ''}</div>
<div class="p5-facts">${factsHtml}</div>
<div class="p5-foot"><i></i><span>${callout || badge}</span></div>
<div class="p5-slope"><svg width="1080" height="390" viewBox="0 0 1080 390" style="display:block"><polygon points="200,390 920,0 1080,0 1080,390" fill="var(--alpine-blue)" /><polygon points="920,0 1080,0 1080,58 866,120" fill="var(--alpine-sky)" /><path d="M660,390 Q716,264 856,162" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" /><line x1="0" y1="300" x2="1080" y2="66" stroke="var(--alpine-rail)" stroke-width="5" /><circle cx="606" cy="177" r="7" fill="var(--alpine-rail)" /></svg></div>
</div>`
  }

  if (kind === 'grid') {
    const cellsHtml = (lines.length ? lines.slice(0, 4) : ['模块一', '模块二', '模块三', '模块四']).map((line, i) => {
      const { title, desc } = splitLine(line, `维度 ${i + 1}`)
      return `<div class="p6-item"><div class="p6-num">${String(i + 1).padStart(2, '0')}</div><div class="p6-t">${esc(title)}</div><p class="p6-d">${esc(desc)}</p></div>`
    }).join('')
    return `<div class="ap-layout p6-wrap">
<div class="p6-mtn"></div><div class="p6-snow"></div><div class="ap-contour p6-c1"></div><div class="ap-contour p6-c2"></div>
<div class="cd-header p6-head"><span class="ap-station">${badge}</span><h1 class="p6-h">${heading}</h1></div>
<div class="cd-main p6-main"><svg class="p6-cable" viewBox="0 0 936 148" fill="none"><line x1="0" y1="118" x2="936" y2="26" stroke="var(--alpine-rail)" stroke-width="6" /></svg><div class="p6-grid">${cellsHtml}</div></div>
<div class="cd-footer p6-foot"><span>${callout || badge}</span><span class="p6-next">${pageNo}</span></div>
</div>`
  }

  if (kind === 'compare') {
    const leftRaw = lines[0] || '传统方案与痛点'
    const rightRaw = lines[1] || '升级后的实测表现'
    const left = splitLine(leftRaw, '以前')
    const right = splitLine(rightRaw, '现在')
    const mediaHtml = alpineImgTag
      ? `<div class="p8-shot cd-shot-window" data-xhs-slot="image">${alpineImgTag}</div>`
      : panoSvg
    return `<div class="ap-layout p8-cmp">
<div class="cd-header p8-head"><span class="ap-station">${badge}</span><span class="p3-pageno">${pageNo}</span></div>
<div class="cd-main p8-main"><h1 class="ap-heavy p8-title">${heading}</h1>${accent ? `<p class="p8-sub">${accent}</p>` : ''}${mediaHtml}<div class="ap-pair"><section class="ap-cmp-col"><span class="ap-cmp-tag">BEFORE</span><h3>${esc(left.title)}</h3><p>${esc(left.desc)}</p></section><section class="ap-cmp-col is-after"><span class="ap-cmp-tag">AFTER</span><h3>${esc(right.title)}</h3><p>${esc(right.desc)}</p></section></div></div>
<div class="cd-footer p8-foot"><hr class="ap-hairline" /><div class="p3-footrow"><b>${callout || heading}</b><span>${pageNo}</span></div></div>
</div>`
  }

  if (kind === 'end') {
    const itemsHtml = lines.map(
      (line, i) => `<div class="p7-item"><div class="p7-no">${String(i + 1).padStart(2, '0')}</div><div class="p7-txt">${esc(line)}</div></div>`,
    ).join('')
    return `<div class="ap-layout p7-wrap">
<div class="p7-mountain"><svg viewBox="0 0 1080 470"><path d="M0 470 L0 318 L150 220 L330 292 L540 92 L760 258 L930 158 L1080 268 L1080 470 Z" fill="var(--alpine-blue)" opacity="0.95" /><path d="M540 92 L608 158 L566 142 L760 258 L690 232 Z" fill="var(--alpine-sky)" opacity="0.97" /><path d="M-20 118 C 230 38, 430 28, 560 66" fill="none" stroke="var(--alpine-rail)" stroke-width="7" stroke-linecap="round" /><circle cx="560" cy="66" r="12" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="7" /><rect x="598" y="48" width="54" height="38" rx="8" fill="var(--alpine-rail)" /><rect x="610" y="57" width="30" height="17" rx="4" fill="var(--alpine-sky)" opacity="0.94" /></svg></div>
<div class="cd-header p7-head"><div class="p7-badge">${badge}</div><div class="p7-page">${pageNo}</div></div>
<div class="cd-main p7-main"><div class="p7-kicker">SUMMIT · 结论</div><h1 class="p7-title">${heading}</h1>${accent ? `<p class="p7-sub">${accent}</p>` : ''}${itemsHtml ? `<div class="p7-list">${itemsHtml}</div>` : ''}</div>
<div class="cd-footer p7-foot"><div class="p7-call">${callout || '觉得有收获，欢迎点赞收藏'}</div><div class="p7-end"><i></i>登顶完结</div></div>
</div>`
  }

  const rowsHtml = (lines.length ? lines.slice(0, 4) : [accent || '实测核心要点']).map((line, i) => {
    const { title, desc } = splitLine(line, `要点 ${i + 1}`)
    return `<div class="p2-row"><span class="p2-num">${String(i + 1).padStart(2, '0')}</span><span class="p2-name">${esc(title)}</span><span class="p2-desc">${esc(desc)}</span></div>`
  }).join('')
  const shotHtml = alpineImgTag
    ? `<div class="p2-shot"><div class="cd-shot-window" data-xhs-slot="image">${alpineImgTag}</div></div>`
    : ''
  return `<div class="ap-layout cd-header p2-head"><div class="ap-tag p2-badge"><span class="ap-station">${badge} · ${pageNo}</span></div><h1 class="ap-heavy p2-title">${heading}</h1>${accent ? `<p class="p2-sub">${accent}</p>` : ''}</div>
${panoSvg}
<div class="cd-main p2-main"><div class="p2-route"><div class="p2-rows">${rowsHtml}</div>${shotHtml}</div></div>
<div class="cd-footer p2-foot"><hr class="ap-hairline" /><div class="p2-call"><span class="ap-station">${badge}</span><span>${callout || pageNo}</span></div></div>`
}

export function synthesizeCardHtml(card, opts = {}) {
  const kind = card?.kind || 'list'
  const index = opts.index ?? 0
  const total = opts.total ?? 1
  const author = opts.author ?? ''
  const ctx = { index, total, author }
  const mode = resolveMode(opts)
  if (mode !== 'personal' && opts.mode !== 'auto') {
    const promptText = [
      String(opts.designPrompt || ''),
      String(opts.artDirection?.genre || ''),
      String(opts.artDirection?.visualLanguage || ''),
    ].filter(Boolean).join(' ')
    const kit = resolveXhsStyleKit(opts.designPrompt, opts.artDirection, opts)
    if (kit?.id === 'alpine' || ALPINE_KIT_RE.test(promptText)) {
      return synthesizeAlpineCardHtml(card, ctx).trim()
    }
    if (kit?.id === 'shanshui') return shanshuiHtml(card, ctx, escapeHtml, renderImageTag(card, 'contain'))
    if (['archive', 'soft-editorial', 'urban-poster', 'field-journal'].includes(kit?.id)) {
      return synthesizeDistinctKitCardHtml(kit.id, card, ctx).trim()
    }
    if (kit?.id === 'tech' || kit?.id === 'editorial') {
      return synthesizeSpreadHtml(kit.id, card, ctx).trim()
    }
    if (kit?.id === 'newyorker') return synthesizeNewyorkerCardHtml(card, ctx).trim()
    if (kit?.id === 'vinyl') return synthesizeVinylCardHtml(card, ctx).trim()
    if (kit?.id === 'notebook') return synthesizeNotebookCardHtml(card, ctx).trim()
    if (['swiss', 'manual', 'monocle'].includes(kit?.id)) {
      return synthesizePrintCardHtml(kit.id, card, ctx).trim()
    }
    if (opts.mode !== 'auto') {
      if (NOTEBOOK_KIT_RE.test(promptText)) {
        return synthesizeNotebookCardHtml(card, ctx).trim()
      }
      if (VINYL_KIT_RE.test(promptText)) {
        return synthesizeVinylCardHtml(card, ctx).trim()
      }
      if (NEWYORKER_KIT_RE.test(promptText)) {
        return synthesizeNewyorkerCardHtml(card, ctx).trim()
      }
      if (MONOCLE_KIT_RE.test(promptText)) {
        return synthesizePrintCardHtml('monocle', card, ctx).trim()
      }
      if (SWISS_KIT_RE.test(promptText)) {
        return synthesizePrintCardHtml('swiss', card, ctx).trim()
      }
      if (MANUAL_KIT_RE.test(promptText)) {
        return synthesizePrintCardHtml('manual', card, ctx).trim()
      }
    }
  }

  switch (kind) {
    case 'cover':
      return synthesizeCoverHtml(card, ctx).trim()
    case 'compare':
      return synthesizeCompareHtml(card, ctx).trim()
    case 'metrics':
      return synthesizeMetricsHtml(card, ctx).trim()
    case 'steps':
      return synthesizeStepsHtml(card, ctx).trim()
    case 'grid':
      return synthesizeGridHtml(card, ctx).trim()
    case 'quote':
      return synthesizeQuoteHtml(card, ctx).trim()
    case 'end':
      return synthesizeEndHtml(card, ctx).trim()
    case 'list':
    default:
      return synthesizeListHtml(card, ctx).trim()
  }
}

// Legacy full-page SVGs lost their text coordinates on save. Keep the original
// landscape, and rebuild the reading layer from editable fields at render time.
function restoreIllustratedEnd(card, svg, { index = 0, total = 1 }) {
  const lines = (card.lines || []).filter(Boolean)
  const title = escapeHtml(card.heading).replace(/([，。！？])(?=.)/, '$1<br>')
  const folio = n => String(n).padStart(2, '0')
  const tags = (card.tags || []).map(tag => '#' + escapeHtml(tag.replace(/^#/, ''))).join('　')
  return `<div class="xhs-restored-end">
    <div class="xhs-restored-art">${svg}</div>
    <main class="cd-main">
      <header>${escapeHtml(card.accent)}<span>${folio(index + 1)} / ${folio(total)}</span></header>
      <h1>${title}</h1>
      ${lines.map(line => /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/i.test(line)
        ? `<strong>${escapeHtml(line)}</strong>` : `<p>${escapeHtml(line)}</p>`).join('')}
    </main>
    <footer>${escapeHtml(card.callout)}<small>${tags}</small></footer>
  </div>`
}

export function ensureCardHtml(card, opts = {}) {
  const custom = sanitizeXhsCardHtml(card?.html)
  // Upgrade only an untouched native finale. A saved DOM edit always wins.
  if (resolveMode(opts) !== 'personal' && opts.mode !== 'auto' && card?.kind === 'end' && !card.pageCss && !card.imageUrl &&
      /class="cd-main ss-page ss-end(?: ss-dense)?"/.test(custom) &&
      resolveXhsStyleKit(opts.designPrompt, opts.artDirection, opts)?.id === 'shanshui') {
    const ctx = { index:opts.index ?? 0, total:opts.total ?? 1, author:opts.author ?? '', legacyEnd:true }
    if (custom === sanitizeXhsCardHtml(shanshuiHtml(card, ctx, escapeHtml, ''))) return synthesizeCardHtml(card, opts)
  }
  if (custom && card.heading && missingXhsSvgCopy(custom)) {
    const art = custom.match(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi)
    if (card.kind === 'end' && art?.length === 1 && /viewBox="0 0 1080 1440"/.test(art[0])) {
      return restoreIllustratedEnd(card, art[0].replace(/>[^<]+</g, '><'), opts)
    }
    return synthesizeCardHtml(card, opts)
  }
  if (custom) return custom
  return synthesizeCardHtml(card, opts)
}

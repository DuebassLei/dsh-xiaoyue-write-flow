// 独立贴图工作台的前端模型：页面 ↔ 渲染卡片的适配、项目级增量推送计划。
// 页面（page）是工作台的持久实体；卡片（card）是渲染层临时对象，
// cardKey 指纹与 XHS run 的 wechatNewspic.cards 同构，推送复用同一套永久素材缓存。
import { computeNewspicCardKey, xhsNewspicContent } from '../src/derive-shared.js'
import { newspicPalette } from '../src/newspic-palettes.js'
import { resolveXhsDesignPromptOption, XHS_STYLE_KITS } from '../src/xhs-style-kits.js'
import { DEFAULT_XHS_TWEAKS, buildXhsRenderOptions } from './xhs-card-html.js'

export const NEWSPIC_MAX_PAGES = 20

/** 页数选项：auto 由 AI 自定（5–8 页），固定档映射 DERIVE_LIMITS.xhs.cards */
export const NP_PAGE_COUNT_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: 6, label: '6 页' },
  { id: 8, label: '8 页' },
]

/**
 * 创作台视觉风格画廊：与文章「贴图」页同一套 XHS_STYLE_KITS 视觉套件语义。
 * auto = 智能匹配（AI 按想法自由发挥）；其余 9 项一一对应内置风格套件，
 * 生成时按 kit id 解析出固定 designPrompt 关键词触发套件匹配。
 */
export const NP_STYLE_CARDS = [
  { id: 'auto', label: '智能匹配', hint: 'AI 按想法的题材与情绪自动搭配整套版式', kitId: null },
  ...['swiss', 'newyorker', 'monocle', 'manual', 'notebook', 'tech', 'editorial', 'vinyl', 'alpine'].map(kitId => {
    const kit = XHS_STYLE_KITS.find(item => item.id === kitId)
    const option = { id: kitId, kitId }
    if (!kit) return option
    const tags = {
      swiss: '巨型锚点 · 荧光笔批注',
      newyorker: '双线刊头 · 分栏 · 首字下沉',
      monocle: '暖纸留白 · 竖排眉批 · 大页码',
      manual: '安全橙 · 工序编号 · 规格铭牌',
      notebook: '横线稿纸 · 便签 · 勾选单',
      tech: '终端日志 · 比例条 · 实测账本',
      editorial: '衬线大标题 · 留白金句',
      vinyl: '黑胶封套 · 能量条 · 拼贴',
      alpine: '山岳海报 · 钴蓝雪峰 · 朱红缆车',
    }
    return { ...option, label: kit.name, hint: tags[kitId] ?? kit.pattern.source }
  }),
]

/** 套件卡 → 缩略预览参数：直接采用套件 defaultTweaks（preset/surface/cardBg/accent），
 * 与文章贴图生成的套件默认观感一致 */
export function npStyleCardTweaks(card) {
  if (!card?.kitId) return { ...DEFAULT_XHS_TWEAKS, preset: 'theme' }
  const kit = XHS_STYLE_KITS.find(item => item.id === card.kitId)
  return { ...DEFAULT_XHS_TWEAKS, ...(kit?.defaultTweaks ?? {}), preset: kit?.defaultTweaks?.preset || 'theme' }
}

/** 套件卡 → 项目 deckStyle：按套件气质映射三套页面骨架 */
export function npStyleCardDeckStyle(card) {
  if (card?.kitId === 'vinyl') return 'bold'
  if (['monocle', 'editorial', 'newyorker'].includes(card?.kitId)) return 'editorial'
  return 'tech'
}

/** 套件选择 → 文章贴图同一段 designPrompt，让生成与渲染都命中同一套件 */
export function npStyleCardPrompt(card) {
  if (!card?.kitId) return ''
  const resolved = resolveXhsDesignPromptOption(card.kitId)
  return resolved.ok ? resolved.designPrompt : ''
}

export const NEWSPIC_TEMPLATE_KINDS = [
  { kind: 'cover', label: '封面', hint: '首图，标题 + 副标题' },
  { kind: 'list', label: '清单', hint: '要点列表，每行一条' },
  { kind: 'steps', label: '流程', hint: '步骤页，每行一个步骤' },
  { kind: 'compare', label: '对比', hint: '左右对比，每行一项' },
  { kind: 'metrics', label: '数据', hint: '数字大屏，每行一个指标' },
  { kind: 'grid', label: '矩阵', hint: '卡片网格，每行一张小卡' },
  { kind: 'quote', label: '金句', hint: '单句大字排版' },
  { kind: 'end', label: '尾页', hint: '结尾页，关注引导' },
  { kind: 'image', label: '整图页', hint: '从图库选一张图铺满整页' },
]

const IMAGE_PAGE_HTML_LIMIT = 65_000

export function newPageId() {
  return `pg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** 图库整图页：全出血铺满 1080×1440，避免白边 */
export function newspicImagePageHtml(imageUrl) {
  const safe = String(imageUrl ?? '').trim()
  if (!safe) return ''
  return `<div style="width:100%;height:100%;overflow:hidden;"><img src="${safe}" alt="" style="display:block;width:100%;height:100%;object-fit:cover;">`
}

export function newspicPageFromImage(imageUrl, sourceLabel = '') {
  return {
    id: newPageId(),
    kind: 'image',
    heading: '',
    badge: '',
    accent: '',
    callout: '',
    lines: [],
    html: newspicImagePageHtml(imageUrl),
    pageCss: '',
    imageUrl: String(imageUrl ?? '').trim(),
    sourceLabel: String(sourceLabel ?? '').slice(0, 40),
  }
}

export function newspicPageFromCard(card = {}) {
  return {
    id: newPageId(),
    kind: ['cover', 'compare', 'steps', 'metrics', 'grid', 'list', 'quote', 'end', 'image'].includes(card.kind) ? card.kind : 'list',
    heading: String(card.heading ?? '').slice(0, 60),
    badge: String(card.badge ?? '').slice(0, 24),
    accent: String(card.accent ?? '').slice(0, 60),
    callout: String(card.callout ?? '').slice(0, 40),
    lines: Array.isArray(card.lines) ? card.lines.map(line => String(line ?? '').trim()).filter(Boolean).slice(0, 12) : [],
    html: String(card.html ?? '').slice(0, IMAGE_PAGE_HTML_LIMIT),
    pageCss: String(card.pageCss ?? '').slice(0, 4000),
    imageUrl: String(card.imageUrl ?? '').trim(),
    sourceLabel: '图卡',
  }
}

/** 页面 → 渲染卡片：与 synthesizeCardHtml / renderCardDownload 的输入契约对齐 */
export function pageToRenderCard(page) {
  return {
    kind: page.kind,
    heading: page.heading,
    badge: page.badge,
    accent: page.accent,
    callout: page.callout,
    lines: page.lines,
    html: page.html,
    pageCss: page.pageCss,
    imageUrl: page.imageUrl,
    visualMatch: null,
  }
}

/** 项目统一渲染参数：套件走 kit 模式（与文章贴图同一套骨架），个人模板优先 */
export function projectRenderBase(project, { index, total, palette, author }) {
  const deckStyle = ['tech', 'editorial', 'bold'].includes(project?.deckStyle) ? project.deckStyle : 'tech'
  const effectivePalette = palette ?? newspicPalette(project?.paletteId)
  const templateSnapshot = project?.templateSnapshot && typeof project.templateSnapshot === 'object'
    ? project.templateSnapshot
    : undefined
  const kitId = XHS_STYLE_KITS.some(kit => kit.id === project?.styleId) ? project.styleId : ''
  const designPrompt = String(project?.designPrompt ?? '').trim()
  return buildXhsRenderOptions({}, {
    index,
    total,
    palette: effectivePalette,
    author: project?.useBrand === false ? '' : author,
    deckStyle,
    tweaks: { ...DEFAULT_XHS_TWEAKS, ...(project?.tweaks ?? {}) },
    customCss: String(project?.customCss ?? ''),
    artDirection: project?.artDirection ?? null,
    ...(designPrompt ? { designPrompt } : {}),
    ...(templateSnapshot
      ? { templateSnapshot, mode: 'personal' }
      : kitId
        ? { mode: 'kit', styleId: kitId, kitId }
        : {}),
  })
}

/** 项目推送文案：body + tags 拼公众号话题链接，旧单字段 content 兜底 */
export function projectContent(project) {
  const body = String(project?.body ?? '').trim()
  const tags = Array.isArray(project?.tags) ? project.tags : []
  if (body || tags.length) {
    return xhsNewspicContent({ body, tags, fallbackTitle: project?.title ?? '' })
  }
  return String(project?.content ?? '').trim() || String(project?.title ?? '未命名贴图').trim()
}

/**
 * 项目级增量推送计划：与 planNewspicIncrementalPush 同构，
 * 但回执来自 project.push.cards（按 cardKey 记账），不依赖 XHS run。
 */
export function planProjectIncrementalPush({
  pages = [],
  project = null,
  mpAppId = '',
  palette = null,
  author = '',
  deckStyle = 'tech',
  forceFullRender = false,
} = {}) {
  const safePages = Array.isArray(pages) ? pages : []
  const saved = project?.push
  const canReuse = !forceFullRender && Boolean(saved?.mediaId)
    && (!mpAppId || !saved.appId || saved.appId === mpAppId)
  const savedByKey = new Map()
  if (canReuse && Array.isArray(saved?.cards)) {
    for (const entry of saved.cards) {
      if (entry?.cardKey && entry?.mediaId && !savedByKey.has(entry.cardKey)) {
        savedByKey.set(entry.cardKey, entry)
      }
    }
  }
  const templateSnapshot = project?.templateSnapshot && typeof project.templateSnapshot === 'object'
    ? project.templateSnapshot
    : undefined
  const effectiveTweaks = { ...DEFAULT_XHS_TWEAKS, ...(project?.tweaks ?? {}) }
  const effectivePalette = palette ?? newspicPalette(project?.paletteId)
  const items = []
  const dirtyIndices = []
  const reusedIndices = []
  for (let i = 0; i < safePages.length; i++) {
    const cardKey = computeNewspicCardKey({
      card: pageToRenderCard(safePages[i]),
      index: i,
      total: safePages.length,
      palette: effectivePalette,
      author,
      deckStyle,
      tweaks: effectiveTweaks,
      customCss: '',
      designPrompt: String(project?.designPrompt ?? ''),
      artDirection: project?.artDirection ?? null,
      template: templateSnapshot,
    })
    const match = savedByKey.get(cardKey) ?? null
    if (match?.mediaId) {
      reusedIndices.push(i)
      items.push({ index: i, pageId: safePages[i].id, cardKey, reused: true, saved: match })
    } else {
      dirtyIndices.push(i)
      items.push({ index: i, pageId: safePages[i].id, cardKey, reused: false, saved: null })
    }
  }
  return {
    items,
    dirtyIndices,
    reusedIndices,
    textOnly: safePages.length > 0 && dirtyIndices.length === 0,
    renderCount: dirtyIndices.length,
    reuseCount: reusedIndices.length,
  }
}

export function projectPageLabel(page, index) {
  const kindLabel = NEWSPIC_TEMPLATE_KINDS.find(item => item.kind === page?.kind)?.label ?? '页面'
  return `${String(index + 1).padStart(2, '0')} · ${kindLabel}`
}

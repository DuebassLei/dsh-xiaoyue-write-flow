// src/studio-options.js
// 画室配方选项、默认值、能力表与统一校验。
import {
  COVER_MODELS, COVER_PROVIDERS, COVER_RESOLUTIONS, modelsFor,
} from './cover-options.js'
import { COVER_REFERENCE_LIMITS } from './cover.js'
import {
  findStyleEntry, resolveStudioColor, resolveStudioLayout, resolveStudioStyle, resolveStudioTone,
} from './studio-catalog.js'

export const MAX_STUDIO_ITEMS = 12
export const STUDIO_TITLE_MAX = 120
export const STUDIO_TEXT_MAX = 1600
export const STUDIO_EXTRA_MAX = 1200
export const STUDIO_MOOD_MAX = 200
export const STUDIO_OUTLINE_MAX = 420
export const STUDIO_RATIO_PATTERN = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/

export const STUDIO_MODES = [
  { id: 'pure-image', label: '纯图' },
  { id: 'graphic-text', label: '图文' },
]
export const STUDIO_WHITESPACE_MODES = [
  { id: 'none', label: '不留白' },
  { id: 'moderate', label: '适中留白' },
  { id: 'high', label: '大量留白' },
]
export const STUDIO_LANGUAGES = [
  { id: 'auto', label: '自动' },
  { id: 'zh', label: '中文' },
  { id: 'en', label: '英文' },
  { id: 'both', label: '中英双语' },
]
export const STUDIO_REF_ROLES = [
  { id: 'style', label: '画风参考' },
  { id: 'subject', label: '主体/角色参考' },
  { id: 'pose', label: '姿态参考' },
  { id: 'composition', label: '构图参考' },
  { id: 'outfit', label: '服装参考' },
  { id: 'scene', label: '场景参考' },
  { id: 'anchor', label: '首图锚点' },
]

export const STUDIO_RATIOS = [
  { id: '1:1', label: '1:1 方形' },
  { id: '3:4', label: '3:4 竖版' },
  { id: '4:3', label: '4:3 横版' },
  { id: '16:9', label: '16:9 宽屏' },
  { id: '9:16', label: '9:16 竖屏' },
  { id: '2:3', label: '2:3 海报' },
  { id: '3:2', label: '3:2 摄影' },
  { id: '21:9', label: '21:9 电影' },
  { id: '2.35:1', label: '2.35:1 宽银幕' },
  { id: '5:2', label: '5:2 横幅' },
  { id: '7:10', label: '7:10 卡片' },
]

// 1K 档基准尺寸（按比例取最接近的整数像素），1.5K / 2K 按 1.5 倍 / 2 倍缩放。
const RATIO_BASE_DIMS = {
  '1:1': [1024, 1024],
  '3:4': [1024, 1365],
  '4:3': [1365, 1024],
  '16:9': [1365, 768],
  '9:16': [768, 1365],
  '2:3': [1024, 1536],
  '3:2': [1536, 1024],
  '21:9': [1344, 576],
  '2.35:1': [1410, 600],
  '5:2': [1280, 512],
  '7:10': [717, 1024],
}
const RESOLUTION_SCALE = { '1K': 1, '1.5K': 1.5, '2K': 2 }
const GEMINI_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']
const OPENAI_STUDIO_SIZES = [['1024x1024', 1], ['1024x1536', 3 / 4], ['1536x1024', 4 / 3]]

const badRequest = (message, status = 400) => Object.assign(new Error(message), { status })
export const studioTrim = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** 解析比例字符串为数值 [w, h]，非法返回 null。 */
export function parseStudioRatio(ratio) {
  const text = typeof ratio === 'string' ? ratio.trim() : ''
  if (!STUDIO_RATIO_PATTERN.test(text)) return null
  const [w, h] = text.split(':').map(Number)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 50 || h > 50) return null
  return [w, h]
}

export function normalizeStudioRatio(value, fallback = '1:1') {
  if (value === undefined || value === null || value === '') return fallback
  const text = typeof value === 'string' ? value.trim() : ''
  if (!parseStudioRatio(text)) throw badRequest('画幅比例格式不正确，请使用「宽:高」，例如 3:4。')
  return text
}

/** 按比例与清晰度得到像素尺寸（宽, 高）。 */
export function studioDims(ratio, resolution = '2K') {
  const parsed = parseStudioRatio(ratio) ?? [1, 1]
  const [rw, rh] = parsed
  const key = `${rw}:${rh}`
  let base = RATIO_BASE_DIMS[key]
  if (!base) {
    if (rw >= rh) base = [Math.min(2048, Math.max(256, Math.round(1024 * rw / rh))), 1024]
    else base = [1024, Math.min(2048, Math.max(256, Math.round(1024 * rh / rw)))]
  }
  const scale = RESOLUTION_SCALE[resolution] ?? 2
  const w = Math.max(64, Math.round(base[0] * scale))
  const h = Math.max(64, Math.round(base[1] * scale))
  return { width: w, height: h }
}

/** 各 provider 的尺寸字符串；Gemini 以比例字符串为主，仍返回推导尺寸用于回退。 */
export function studioSize(provider, ratio, resolution = '2K') {
  const { width, height } = studioDims(ratio, resolution)
  if (provider === 'openai') {
    const r = (parseStudioRatio(ratio) ?? [1, 1])
    const target = r[0] / r[1]
    const best = OPENAI_STUDIO_SIZES.reduce((acc, item) => (
      Math.abs(Math.log(item[1] / target)) < Math.abs(Math.log(acc[1] / target)) ? item : acc
    ))
    return best[0]
  }
  if (provider === 'openai-compat') return `${width}x${height}`
  if (provider === 'bailian') return `${width}*${height}`
  if (provider === 'minimax') return `${width}x${height}`
  return `${width}x${height}`
}

/** Gemini 可用比例：取最接近的合法 aspectRatio。 */
export function studioAspectFor(provider, ratio) {
  const parsed = parseStudioRatio(ratio) ?? [1, 1]
  const target = parsed[0] / parsed[1]
  if (provider === 'gemini') {
    const best = GEMINI_ASPECTS.reduce((acc, item) => {
      const [a, b] = item.split(':').map(Number)
      const prev = acc.split(':').map(Number)
      return Math.abs(Math.log((a / b) / target)) < Math.abs(Math.log((prev[0] / prev[1]) / target)) ? item : acc
    })
    return best
  }
  return ratio
}

export function capabilityReferenceLimit(provider, settings = null) {
  const base = COVER_REFERENCE_LIMITS[provider] ?? 0
  if (provider === 'openai-compat' && settings?.compatEdits !== true) return 0
  return base
}

export function supportsStudioEdits(provider, settings = null) {
  if (provider === 'openai-compat') return settings?.compatEdits === true
  return (COVER_REFERENCE_LIMITS[provider] ?? 0) > 0
}

/** provider/模型能力摘要（画室 UI 与 runner 共用）。 */
export function studioCapabilities({ provider = 'ark', model = '', resolution = '2K', settings = null, catalog = null } = {}) {
  const models = modelsFor(provider)
  const resolvedModel = model || models[0]?.id || ''
  const modelCaps = catalog?.modelCapabilities?.models?.[resolvedModel]
  const tableLimit = capabilityReferenceLimit(provider, settings)
  const modelLimitRaw = Number(modelCaps?.reference_images ?? modelCaps?.max_reference_images ?? modelCaps?.referenceImageLimit)
  const modelLimit = Number.isFinite(modelLimitRaw) && modelLimitRaw >= 0 ? Math.floor(modelLimitRaw) : null
  const maxReferenceImages = modelLimit === null ? tableLimit : Math.min(tableLimit, modelLimit)
  return {
    provider,
    model: resolvedModel,
    maxReferenceImages,
    referenceLimit: tableLimit,
    supportsEdits: supportsStudioEdits(provider, settings),
    maxItems: MAX_STUDIO_ITEMS,
    sizes: Object.fromEntries(['1K', '1.5K', '2K'].map(tier => [tier, studioSize(provider, '1:1', tier)])),
    ratios: STUDIO_RATIOS.map(item => ({ ...item, size: studioSize(provider, item.id, resolution), aspect: studioAspectFor(provider, item.id) })),
  }
}

const PROVIDER_MODEL_FIELDS = { 'openai-compat': 'compatModel', 'chatgpt-sub': 'chatgptSubModel' }

function settingsModelFor(settings, provider) {
  if (!settings) return ''
  const field = PROVIDER_MODEL_FIELDS[provider] ?? `${provider}Model`
  const value = settings[field]
  return typeof value === 'string' ? value : ''
}

/** 默认配方（跟随当前设置里的生图提供方/模型）。 */
export function defaultStudioRecipe(settings = null) {
  const provider = COVER_PROVIDERS.some(p => p.id === settings?.coverProvider) ? settings.coverProvider : 'ark'
  const model = settingsModelFor(settings, provider) || modelsFor(provider)[0]?.id || ''
  return {
    v: 1,
    provider,
    model,
    resolution: '2K',
    ratio: '1:1',
    mode: 'graphic-text',
    style: '',
    style2: '',
    fusion: false,
    layout: 'none',
    layoutVariant: 1,
    color: '',
    tone: '',
    mood: '',
    whitespace: 'none',
    language: 'auto',
    extra: '',
    comic: { narration: true, bubble: true, characterRefs: [] },
    refs: [],
  }
}

export const STUDIO_OPTIONS_DEFAULTS = { defaultRecipe: defaultStudioRecipe(null) }

const REF_ROLE_IDS = new Set(STUDIO_REF_ROLES.map(role => role.id))

/** 归一化参考图列表：只保留角色与合法引用字段，不校验文件是否存在。 */
export function normalizeStudioRefs(input) {
  if (!Array.isArray(input)) return []
  const list = []
  for (const raw of input) {
    if (!isObject(raw)) continue
    const role = REF_ROLE_IDS.has(raw.role) ? raw.role : 'style'
    const entry = { role }
    if (typeof raw.assetId === 'string' && raw.assetId.trim()) entry.assetId = raw.assetId.trim().slice(0, 160)
    if (typeof raw.path === 'string' && raw.path.trim()) entry.path = raw.path.trim().slice(0, 1000)
    if (typeof raw.url === 'string' && raw.url.trim()) {
      const url = raw.url.trim().slice(0, 2000)
      if (/^https?:\/\//i.test(url)) entry.url = url
    }
    if (entry.assetId || entry.path || entry.url) list.push(entry)
    if (list.length >= 16) break
  }
  return list
}

export function normalizeComicCharacters(input) {
  if (!Array.isArray(input)) return []
  const list = []
  for (const raw of input) {
    const name = studioTrim(raw?.name, 60)
    const description = studioTrim(raw?.description, 400)
    if (!name || !description) continue
    const entry = { name, description }
    const characterId = studioTrim(raw.characterId || raw.id || raw.key || raw.libraryId, 80)
    if (characterId) entry.characterId = characterId
    for (const [field, max] of Object.entries({ libraryId: 80, identity: 120, outfit: 300, palette: 120, personality: 300, notes: 300, assetId: 160 })) {
      const value = studioTrim(raw[field], max)
      if (value) entry[field] = value
    }
    if (characterId || raw.useReferences !== undefined) entry.useReferences = raw.useReferences !== false
    if (['protagonist', 'supporting', 'background'].includes(raw.role)) entry.role = raw.role
    if (raw.locks && typeof raw.locks === 'object') {
      entry.locks = {
        appearance: raw.locks.appearance !== false, outfit: raw.locks.outfit !== false,
        palette: raw.locks.palette !== false, personality: raw.locks.personality === true,
      }
    }
    if (Array.isArray(raw.relations)) {
      entry.relations = raw.relations.slice(0, 20).map(r => ({ targetId: studioTrim(r?.targetId, 80), label: studioTrim(r?.label, 80) }))
        .filter(r => r.targetId && r.label && r.targetId !== characterId)
    }
    list.push(entry)
    if (list.length >= 3) break
  }
  return list
}

function requireReadyCatalog(catalog) {
  if (!catalog?.ready) {
    throw badRequest('画室资源包尚未就绪，请先同步资源包或配置本地资源目录。', 503)
  }
}

/**
 * 校验并归一化画室配方。输入可为完整配方，也可为基于 base/设置默认值的局部补丁。
 * style / style2 / layout / color / tone 全部按资源包白名单校验（本地画风支持 local:<id>）。
 */
export async function normalizeStudioRecipe(input = {}, { root = '', catalog = null, settings = null, base = null } = {}) {
  if (input !== null && input !== undefined && !isObject(input)) throw badRequest('画室配方格式不正确。')
  const fallback = base ?? defaultStudioRecipe(settings)
  const raw = { ...fallback, ...(input ?? {}) }
  const libraryText = typeof raw.promptLibraryText === 'string' ? raw.promptLibraryText.trim() : ''
  if (libraryText.length > 16000) throw badRequest('图室提示词不能超过 16000 字，请精简后再试。')
  const rawComic = { ...(isObject(fallback.comic) ? fallback.comic : {}), ...(isObject(raw.comic) ? raw.comic : {}) }

  const provider = COVER_PROVIDERS.some(p => p.id === raw.provider) ? raw.provider : fallback.provider
  let model = typeof raw.model === 'string' ? raw.model.trim().slice(0, 200) : ''
  if (!model) model = settingsModelFor(settings, provider) || modelsFor(provider)[0]?.id || ''
  if (provider !== 'openai-compat' && !modelsFor(provider).some(m => m.id === model)) {
    model = modelsFor(provider)[0]?.id || model
  }
  const resolution = COVER_RESOLUTIONS.includes(raw.resolution) ? raw.resolution : (base?.resolution ?? '2K')
  const ratio = normalizeStudioRatio(raw.ratio, fallback.ratio ?? '1:1')

  let mode = STUDIO_MODES.some(item => item.id === raw.mode) ? raw.mode : 'graphic-text'
  let layout = typeof raw.layout === 'string' ? raw.layout.trim() : 'none'
  if (rawComic.book === true) {
    mode = 'pure-image'
    layout = 'none'
  }
  if (!layout) layout = 'none'
  if (layout === 'none' || layout === 'auto') {
    layout = layout.toLowerCase()
  } else {
    requireReadyCatalog(catalog)
    layout = resolveStudioLayout(catalog, layout).id
  }
  if (layout.startsWith('EC-')) mode = 'graphic-text'

  let style = typeof raw.style === 'string' ? raw.style.trim() : ''
  if (style) {
    if (style.startsWith('local:')) {
      style = (await resolveStudioStyle(root, catalog, style)).id
    } else {
      requireReadyCatalog(catalog)
      style = (await resolveStudioStyle(root, catalog, style)).id
    }
  }
  let style2 = typeof raw.style2 === 'string' ? raw.style2.trim() : ''
  if (style2) {
    if (style2.startsWith('local:')) {
      style2 = (await resolveStudioStyle(root, catalog, style2)).id
    } else {
      requireReadyCatalog(catalog)
      style2 = (await resolveStudioStyle(root, catalog, style2)).id
    }
  }
  if (style2 && !style) {
    style = style2
    style2 = ''
  }
  const fusion = raw.fusion === true && Boolean(style && style2)

  let color = typeof raw.color === 'string' ? raw.color.trim() : ''
  if (color) {
    requireReadyCatalog(catalog)
    color = resolveStudioColor(catalog, color).id
  }
  let tone = typeof raw.tone === 'string' ? raw.tone.trim() : ''
  if (tone) {
    requireReadyCatalog(catalog)
    tone = resolveStudioTone(catalog, tone).id
  }

  const variantRaw = Number(raw.layoutVariant)
  const layoutVariant = Number.isInteger(variantRaw) && variantRaw >= 1 && variantRaw <= 7 ? variantRaw : 1

  const whitespace = STUDIO_WHITESPACE_MODES.some(item => item.id === raw.whitespace) ? raw.whitespace : 'none'
  const language = STUDIO_LANGUAGES.some(item => item.id === raw.language) ? raw.language : 'auto'

  return {
    v: 1,
    provider,
    model,
    resolution,
    ratio,
    mode,
    style,
    style2,
    fusion,
    layout,
    layoutVariant: layout === 'SC-021' ? layoutVariant : 1,
    color,
    tone,
    mood: studioTrim(raw.mood, STUDIO_MOOD_MAX),
    whitespace,
    language,
    extra: studioTrim(raw.extra, STUDIO_EXTRA_MAX),
    ...(libraryText ? { promptLibraryText: libraryText, promptLibraryMode: raw.promptLibraryMode === 'raw' ? 'raw' : 'merge' } : {}),
    comic: {
      ...(rawComic.book === true ? { book: true } : {}),
      narration: rawComic.narration !== false,
      bubble: rawComic.bubble !== false,
      characterRefs: normalizeComicCharacters(rawComic.characterRefs),
    },
    refs: input && input.refs !== undefined ? normalizeStudioRefs(input.refs) : normalizeStudioRefs(fallback.refs),
  }
}

/** 画室设置页/侧栏用的完整选项视图。 */
export function studioOptionsView({ settings = null, catalog = null } = {}) {
  const defaults = defaultStudioRecipe(settings)
  const capabilities = {}
  // 各提供方在设置里已保存的模型（自定义 OpenAI 兼容没有固定模型列表，用它回填/提示）。
  const configuredModels = {}
  for (const provider of COVER_PROVIDERS) {
    const configured = settingsModelFor(settings, provider.id)
    configuredModels[provider.id] = typeof configured === 'string' ? configured : ''
    capabilities[provider.id] = studioCapabilities({ provider: provider.id, model: configured, settings, catalog })
  }
  return {
    maxItems: MAX_STUDIO_ITEMS,
    providers: COVER_PROVIDERS,
    models: COVER_MODELS,
    configuredModels,
    resolutions: COVER_RESOLUTIONS,
    ratios: STUDIO_RATIOS,
    modes: STUDIO_MODES,
    whitespaceModes: STUDIO_WHITESPACE_MODES,
    languages: STUDIO_LANGUAGES,
    refRoles: STUDIO_REF_ROLES,
    defaults,
    capabilities,
  }
}

export function resolveProviderModel(settings, provider) {
  return settingsModelFor(settings, provider)
}

export { findStyleEntry }

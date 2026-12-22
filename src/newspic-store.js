// 独立贴图项目存储：脱离 article 派生链路的贴图工作台实体。
// 每个项目 = 一组 1080×1440 页面 + 标题/文案 + 最近一次推送回执（按 pageId + cardKey 记账，
// 与 XHS run 的 wechatNewspic.cards 同构，复用 computeNewspicCardKey 做增量复用）。
import { JsonStore } from './store.js'
import { newspicStores } from './job-stores.js'
import { normalizeWechatNewspicTags, xhsNewspicContent } from './derive-wechat.js'
import { NEWSPIC_PALETTE_IDS } from './newspic-palettes.js'
import { XHS_STYLE_KITS } from './xhs-style-kits.js'

const MAX_PROJECTS = 60
const MAX_PAGES = 20
const PAGE_FIELD_LIMITS = {
  heading: 60, badge: 24, accent: 60, callout: 40,
}
const PAGE_HTML_LIMIT = 65_000
const MAX_TEMPLATE_SNAPSHOT_CHARS = 200_000
// 工作台 tweaks 白名单：与 DEFAULT_XHS_TWEAKS 字段对齐，拒绝未知字段注入
const TWEAK_KEYS = ['preset', 'accent', 'accent2', 'surface', 'cardBg', 'ink', 'scale', 'density', 'radius', 'font', 'decor', 'decorScope']
const HEX_RE = /^#[0-9a-fA-F]{6}$/
const XHS_STYLE_IDS = XHS_STYLE_KITS.map(kit => kit.id)

function normalizeArtDirection(raw) {
  if (!raw || typeof raw !== 'object') return null
  const field = (value, max) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
  const out = {
    genre: field(raw.genre, 48),
    visualLanguage: field(raw.visualLanguage, 160),
    continuity: field(raw.continuity, 240),
    rhythm: field(raw.rhythm, 160),
    endMood: ['light', 'tint', 'split', 'dark'].includes(raw.endMood) ? raw.endMood : '',
  }
  const clean = Object.fromEntries(Object.entries(out).filter(([, value]) => value))
  return Object.keys(clean).length ? clean : null
}
const TWEAK_TEXT_LIMITS = { preset: 24, font: 24, decor: 32, decorScope: 16 }

function normalizeTweaks(raw) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  for (const key of TWEAK_KEYS) {
    const value = raw[key]
    if (value === undefined || value === null || value === '') continue
    if (['accent', 'accent2', 'surface', 'cardBg', 'ink'].includes(key)) {
      if (typeof value === 'string' && HEX_RE.test(value.trim())) out[key] = value.trim().toLowerCase()
    } else if (['scale', 'density'].includes(key)) {
      const num = Number(value)
      if (Number.isFinite(num)) out[key] = Math.round(Math.min(2, Math.max(0.5, num)) * 100) / 100
    } else if (key === 'radius') {
      const num = Number(value)
      if (Number.isFinite(num)) out[key] = Math.round(Math.min(40, Math.max(0, num)))
    } else if (typeof value === 'string') {
      out[key] = value.trim().slice(0, TWEAK_TEXT_LIMITS[key] ?? 24)
    }
  }
  return Object.keys(out).length ? out : null
}

function normalizeTemplateSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || !raw.spec || typeof raw.spec !== 'object') return null
  try {
    if (JSON.stringify(raw).length > MAX_TEMPLATE_SNAPSHOT_CHARS) return null
  } catch {
    return null
  }
  return raw
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
}

/** 页面正文行：保留换行语义，去掉首尾空行，限制行数与行宽 */
function cleanLines(lines) {
  if (!Array.isArray(lines)) return []
  return lines
    .map(line => String(line ?? '').trim())
    .slice(0, 12)
    .filter(line => line.length > 0)
}

function normalizePage(raw, index) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const kind = typeof src.kind === 'string' && src.kind ? src.kind : 'list'
  const imageUrl = typeof src.imageUrl === 'string' && /^https?:\/\//.test(src.imageUrl.trim()) ? src.imageUrl.trim() : ''
  const html = typeof src.html === 'string' ? src.html.trim().slice(0, PAGE_HTML_LIMIT) : ''
  const pageCss = typeof src.pageCss === 'string' ? src.pageCss.trim().slice(0, 4000) : ''
  const clean = {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 40) : `pg${Date.now().toString(36)}${index}${Math.random().toString(36).slice(2, 6)}`,
    kind,
    heading: cleanText(src.heading, PAGE_FIELD_LIMITS.heading),
    badge: cleanText(src.badge, PAGE_FIELD_LIMITS.badge),
    accent: cleanText(src.accent, PAGE_FIELD_LIMITS.accent),
    callout: cleanText(src.callout, PAGE_FIELD_LIMITS.callout),
    lines: cleanLines(src.lines),
    html,
    pageCss,
    imageUrl,
    sourceLabel: cleanText(src.sourceLabel, 40),
  }
  if (clean.kind === 'image' && !clean.imageUrl) clean.kind = 'list'
  return clean
}

function normalizeProject(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const now = new Date().toISOString()
  const pages = (Array.isArray(src.pages) ? src.pages : [])
    .slice(0, MAX_PAGES)
    .map((page, index) => normalizePage(page, index))
  const templateSnapshot = normalizeTemplateSnapshot(src.templateSnapshot)
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 40) : '',
    title: cleanText(src.title, 64) || '未命名贴图',
    // content 为旧版单字段文案，保留兼容；新数据走 body + tags
    content: typeof src.content === 'string' ? src.content.trim().slice(0, 1000) : '',
    body: typeof src.body === 'string' ? src.body.trim().slice(0, 2000) : '',
    tags: normalizeWechatNewspicTags(src.tags),
    deckStyle: ['tech', 'editorial', 'bold'].includes(src.deckStyle) ? src.deckStyle : 'tech',
    paletteId: NEWSPIC_PALETTE_IDS.includes(src.paletteId) ? src.paletteId : 'orange',
    // 来源：independent（创作台 AI/手动）| article（从文章图卡导入创建）
    origin: src.origin === 'article' ? 'article' : 'independent',
    styleId: XHS_STYLE_IDS.includes(src.styleId) ? src.styleId : '',
    designPrompt: typeof src.designPrompt === 'string' ? src.designPrompt.trim().slice(0, 6000) : '',
    customCss: typeof src.customCss === 'string' ? src.customCss.trim().slice(0, 4000) : '',
    artDirection: normalizeArtDirection(src.artDirection),
    useBrand: src.useBrand !== false,
    tweaks: normalizeTweaks(src.tweaks),
    templateSnapshot,
    templateId: templateSnapshot ? cleanText(src.templateId, 40) : '',
    templateName: templateSnapshot ? cleanText(src.templateName, 64) : '',
    createdAt: typeof src.createdAt === 'string' ? src.createdAt : now,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : now,
    pages,
    push: normalizePush(src.push),
  }
}

/** 推送文案：body + tags 优先，旧版单字段 content 兜底 */
export function newspicProjectContent(project) {
  const body = String(project?.body ?? '').trim()
  const tags = Array.isArray(project?.tags) ? project.tags : []
  if (body || tags.length) {
    return xhsNewspicContent({ body, tags, fallbackTitle: project?.title ?? '' })
  }
  return String(project?.content ?? '').trim() || String(project?.title ?? '未命名贴图').trim()
}

function normalizePush(raw) {
  if (!raw || typeof raw !== 'object' || !raw.mediaId) return null
  const cards = (Array.isArray(raw.cards) ? raw.cards : [])
    .filter(card => card?.pageId && card?.cardKey && card?.mediaId)
    .slice(0, MAX_PAGES)
    .map(card => ({
      pageId: String(card.pageId).slice(0, 40),
      cardKey: String(card.cardKey).slice(0, 96),
      mediaId: String(card.mediaId).slice(0, 96),
      format: typeof card.format === 'string' ? card.format.slice(0, 12) : null,
      finalBytes: Number.isFinite(Number(card.finalBytes)) && Number(card.finalBytes) > 0 ? Math.round(Number(card.finalBytes)) : null,
      compressed: Boolean(card.compressed),
    }))
  return {
    appId: String(raw.appId ?? '').slice(0, 64),
    mediaId: String(raw.mediaId).slice(0, 96),
    pushedAt: typeof raw.pushedAt === 'string' ? raw.pushedAt : '',
    cards,
  }
}

export function newspicStore(store) {
  if (!newspicStores.has(store)) {
    newspicStores.set(store, new JsonStore(store.root, {
      file: 'newspic-projects.json',
      empty: { projects: [] },
    }))
  }
  return newspicStores.get(store)
}

/** 创作台草稿：想法与素材随输入落盘，存在项目文件里，独立于项目列表 */
export async function readNewspicComposerDraft(store) {
  const state = await newspicStore(store).read()
  return state.composerDraft && typeof state.composerDraft === 'object' ? state.composerDraft : null
}

export async function writeNewspicComposerDraft(store, draft) {
  await newspicStore(store).update(state => { state.composerDraft = draft })
  return draft
}

/** 列表视图：轻量摘要（页面数、推送状态），不带页面正文 */
export function newspicProjectSummary(project, { currentAppId = '' } = {}) {
  return {
    id: project.id,
    title: project.title,
    pageCount: project.pages.length,
    deckStyle: project.deckStyle,
    paletteId: project.paletteId,
    origin: project.origin ?? 'independent',
    styleId: project.styleId ?? '',
    templateId: project.templateId,
    templateName: project.templateName,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    pushedAt: project.push?.pushedAt ?? null,
    mediaId: project.push?.mediaId ?? null,
    sameAccount: Boolean(!project.push?.appId || !currentAppId || project.push.appId === currentAppId),
  }
}

/** 完整视图：编辑器用 */
export function newspicProjectView(project) {
  return {
    id: project.id,
    title: project.title,
    content: project.content,
    body: project.body,
    tags: project.tags,
    deckStyle: project.deckStyle,
    paletteId: project.paletteId,
    origin: project.origin ?? 'independent',
    styleId: project.styleId ?? '',
    designPrompt: project.designPrompt ?? '',
    customCss: project.customCss ?? '',
    artDirection: project.artDirection ?? null,
    useBrand: project.useBrand !== false,
    tweaks: project.tweaks,
    templateSnapshot: project.templateSnapshot,
    templateId: project.templateId,
    templateName: project.templateName,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    pages: project.pages,
    push: project.push,
  }
}

export async function listNewspicProjects(store) {
  const state = await newspicStore(store).read()
  return Array.isArray(state.projects) ? state.projects : []
}

export async function findNewspicProject(store, projectId) {
  const projects = await listNewspicProjects(store)
  return projects.find(project => project.id === projectId) ?? null
}

export async function saveNewspicProject(store, rawProject) {
  const project = normalizeProject(rawProject)
  if (!project.id) throw Object.assign(new Error('贴图项目缺少 id'), { status: 400 })
  let overflow = false
  await newspicStore(store).update(state => {
    const projects = Array.isArray(state.projects) ? state.projects : []
    const index = projects.findIndex(item => item.id === project.id)
    if (index >= 0) {
      // 保留创建时间与既有回执字段（payload 未显式携带 push 时不动回执）
      const existing = projects[index]
      project.createdAt = existing.createdAt || project.createdAt
      project.push = rawProject?.push === undefined ? existing.push : project.push
      projects[index] = project
    } else {
      if (projects.length >= MAX_PROJECTS) {
        projects.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
        projects.length = MAX_PROJECTS - 1
        overflow = true
      }
      projects.push(project)
    }
    state.projects = projects
  })
  return { project, overflow }
}

export async function deleteNewspicProject(store, projectId) {
  await newspicStore(store).update(state => {
    state.projects = (Array.isArray(state.projects) ? state.projects : []).filter(item => item.id !== projectId)
  })
}

/** 推送成功后写回每页回执（pageId + cardKey 定位） */
export async function recordNewspicProjectPush(store, { projectId, appId, mediaId, pushedAt, cards }) {
  const receipt = normalizePush({ appId, mediaId, pushedAt, cards })
  if (!receipt) throw Object.assign(new Error('贴图推送回执无效'), { status: 400 })
  await newspicStore(store).update(state => {
    const projects = Array.isArray(state.projects) ? state.projects : []
    const project = projects.find(item => item.id === projectId)
    if (!project) throw Object.assign(new Error('贴图项目不存在'), { status: 404 })
    project.push = receipt
    project.updatedAt = pushedAt || new Date().toISOString()
    state.projects = projects
  })
}

/** 复用素材失效（40007）时清除整项目回执，强制全量重绘 */
export async function clearNewspicProjectReceipts(store, projectId) {
  await newspicStore(store).update(state => {
    const projects = Array.isArray(state.projects) ? state.projects : []
    const project = projects.find(item => item.id === projectId)
    if (project) {
      project.push = null
      project.updatedAt = new Date().toISOString()
    }
    state.projects = projects
  })
}

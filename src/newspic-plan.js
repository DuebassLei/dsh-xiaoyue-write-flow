// 独立贴图策划与持久化大纲校验（双模式共用同一份大纲）。
import { callModel, extractJson } from './ai.js'
import { FROZEN_OUTLINE_KEYS } from './newspic-choices.js'
import { buildNewspicPromptChannels, pageAssets } from './newspic-input.js'
import { XHS_DECK_STYLES, XHS_STYLE_PRESETS, normalizeXhsArtDirection, normalizeXhsTweaks } from './derive-shared.js'
import { XHS_DESIGN_STYLE_OPTIONS } from './xhs-style-kits.js'
import { buildStage1TemplateChannel } from './xhs-template-compile.js'
import { XHS_PERSONAL_TEMPLATE_LIMITS } from './xhs-template-shared.js'

// 策划产出的整套视觉方向：客户端改大纲不能改掉
const PLANNED_VISUAL_KEYS = Object.freeze(['deckStyle', 'tweaks', 'artDirection'])

export const OUTLINE_LIMITS = Object.freeze({
  minAutoPages: 5,
  maxAutoPages: 8,
  minPages: 1,
  maxPages: 20,
})

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

export function afterPlan(mode) {
  if (!['direct', 'review'].includes(mode)) throw bad('未知生成方式', 400)
  return mode === 'direct' ? 'render' : 'awaiting-review'
}

export function canonicalizePage(page, index = 0) {
  const id = String(page?.id ?? '').trim()
  if (!id) throw bad(`第 ${index + 1} 页缺少稳定页 ID`, 400)
  return {
    id,
    kind: String(page?.kind || (index === 0 ? 'cover' : 'list')).trim(),
    heading: String(page?.heading ?? '').trim(),
    body: String(page?.body ?? '').trim(),
    emphasis: String(page?.emphasis ?? '').trim(),
    assetIds: Array.isArray(page?.assetIds) ? [...page.assetIds] : [],
    designIntent: String(page?.designIntent ?? '').trim(),
    layoutArchetype: typeof page?.layoutArchetype === 'string'
      ? page.layoutArchetype.trim().slice(0, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars)
      : '',
    locked: Boolean(page?.locked),
    showPageNumber: Boolean(page?.showPageNumber),
    dependsOnPosition: Boolean(page?.dependsOnPosition),
    crossPageDeps: Array.isArray(page?.crossPageDeps) ? page.crossPageDeps.map(String) : [],
  }
}

export function validateAndNormalizeOutline(raw, {
  allowedAssetIds = null,
  minPages = OUTLINE_LIMITS.minPages,
  maxPages = OUTLINE_LIMITS.maxPages,
} = {}) {
  if (!raw || typeof raw !== 'object') throw bad('策划结果格式无效', 400)
  const rawPages = Array.isArray(raw.pages) ? raw.pages : []
  if (rawPages.length < minPages || rawPages.length > maxPages) {
    throw bad(`页数超出允许范围（${rawPages.length}，允许 ${minPages}–${maxPages} 页）`, 400)
  }
  const seen = new Set()
  const pages = rawPages.map((p, idx) => {
    const clean = canonicalizePage(p, idx)
    if (seen.has(clean.id)) {
      throw bad(`大纲包含重复页 ID：${clean.id}`, 400)
    }
    seen.add(clean.id)
    if (!clean.heading && !clean.body) {
      throw bad(`第 ${idx + 1} 页缺少标题和正文`, 400)
    }
    if (allowedAssetIds) {
      clean.assetIds = pageAssets(clean.assetIds, allowedAssetIds)
    }
    return clean
  })

  return {
    rev: Number(raw.rev || 1),
    title: String(raw.title ?? '').trim() || pages[0].heading || '未命名贴图',
    audience: String(raw.audience ?? '').trim(),
    goal: String(raw.goal ?? '').trim(),
    tone: String(raw.tone ?? '').trim(),
    publishCopy: String(raw.publishCopy ?? '').trim(),
    tags: Array.isArray(raw.tags) ? raw.tags.map(t => String(t).trim()).filter(Boolean) : [],
    pages,
    templateId: raw.templateId ?? null,
    templateRevision: raw.templateRevision ?? null,
    templateSnapshot: raw.templateSnapshot ? structuredClone(raw.templateSnapshot) : null,
    kit: raw.kit ?? null,
    brandId: raw.brandId ?? null,
    brandSnapshot: raw.brandSnapshot ? structuredClone(raw.brandSnapshot) : null,
    deckStyle: XHS_DECK_STYLES.includes(raw.deckStyle) ? raw.deckStyle : null,
    tweaks: normalizeXhsTweaks(raw.tweaks),
    artDirection: normalizeXhsArtDirection(raw.artDirection),
    confirmedAt: raw.confirmedAt ?? null,
    requestId: raw.requestId ?? null,
  }
}

export function assertLocks(before = [], after = []) {
  const beforeList = Array.isArray(before) ? before : []
  const afterList = Array.isArray(after) ? after : []
  const conflicts = []
  beforeList.forEach((page, index) => {
    if (!page?.locked) return
    const target = afterList[index]
    if (!target || target.id !== page.id) {
      conflicts.push({ id: page.id, reason: '位置发生移动或被删除/合并' })
      return
    }
    const cleanBefore = canonicalizePage(page, index)
    const cleanAfter = canonicalizePage(target, index)
    if (JSON.stringify(cleanBefore) !== JSON.stringify(cleanAfter)) {
      conflicts.push({ id: page.id, reason: '锁定页文案、素材或设计意图发生变更' })
    }
  })
  if (conflicts.length > 0) {
    throw bad(`锁定页发生变更（${conflicts.map(c => c.id).join('、')}），请先解锁后再修改`, 409, {
      code: 'OUTLINE_LOCK_CONFLICT',
      conflicts,
    })
  }
}

/** AI 重新策划时把锁定页原样放回原位；AI 占用了锁定页 ID 的其它页改名，避免重复。位置放不下时由 assertLocks 拒绝。 */
export function keepLockedPages(before = [], after = []) {
  const locked = new Map()
  ;(Array.isArray(before) ? before : []).forEach((p, i) => { if (p?.locked && i < after.length) locked.set(i, p) })
  if (locked.size === 0) return after
  const lockedIds = new Set([...locked.values()].map(p => p.id))
  const pages = after.map((p, i) => (locked.has(i) ? structuredClone(locked.get(i)) : p))
  const used = new Set(pages.map(p => p.id))
  let n = 1
  return pages.map((p, i) => {
    if (locked.has(i) || !lockedIds.has(p.id)) return p
    while (used.has(`p${n}`)) n++
    used.add(`p${n}`)
    return { ...p, id: `p${n}` }
  })
}

export function applyOutlineRevision({ currentOutline, nextOutline, now = new Date().toISOString() } = {}) {
  const prevPages = currentOutline?.pages ?? []
  const cleanNext = validateAndNormalizeOutline(nextOutline)
  // 模板、风格与品牌快照由服务端在策划时冻结，客户端改大纲只能改内容
  for (const key of [...FROZEN_OUTLINE_KEYS, ...PLANNED_VISUAL_KEYS]) {
    cleanNext[key] = currentOutline?.[key] != null ? structuredClone(currentOutline[key]) : null
  }
  assertLocks(prevPages, cleanNext.pages)
  cleanNext.rev = Number(currentOutline?.rev || 0) + 1
  return {
    outline: cleanNext,
    undoSnapshot: currentOutline ? structuredClone(currentOutline) : null,
    updatedAt: now,
  }
}

export function undoOutlineRevision({ currentOutline, undoSnapshot } = {}) {
  if (!undoSnapshot) throw bad('没有可撤销的大纲修改记录', 409)
  return {
    outline: structuredClone(undoSnapshot),
    redoSnapshot: currentOutline ? structuredClone(currentOutline) : null,
  }
}

export async function planWorkOutline({
  newspicStore,
  workId,
  expectedRev,
  mode = 'direct',
  requestId = null,
  callPlanner,
  freezeChoices = null,
  hydrateInput = null,
  sourceText = '',
  shouldAbort = null,
  now = new Date().toISOString(),
} = {}) {
  const checkAbort = async () => {
    if (typeof shouldAbort === 'function' && await shouldAbort()) {
      throw Object.assign(new Error('策划已取消'), { status: 409, code: 'NEWSPIC_PLAN_ABORTED' })
    }
  }
  const nextState = afterPlan(mode)
  const current = await newspicStore.get(workId)

  // 双击幂等：同 requestId 已完成策划则直接复用，绝不重复扣费调模型
  if (requestId && current.outline?.requestId === requestId) {
    return {
      work: current,
      outline: current.outline,
      nextState: current.status === 'awaiting-review' ? 'awaiting-review' : nextState,
      reused: true,
    }
  }

  const { refs, channels } = await prepareOutlineChannels({ work: current, hydrateInput, sourceText })
  if (typeof callPlanner !== 'function') {
    throw bad('当前环境未配置策划模型执行器', 503)
  }

  // 先冻结模板/风格/品牌（已删除或版本冲突直接报错，不浪费模型调用），再在文件锁外执行耗时的模型策划请求
  const frozen = typeof freezeChoices === 'function' ? await freezeChoices(current) : {}
  await checkAbort()
  const rawOutline = await callPlanner({ work: current, channels, mode, templateSnapshot: frozen?.templateSnapshot ?? null })
  const allowedAssetIds = new Set(refs.map(r => r.id).filter(Boolean))
  const outline = validateAndNormalizeOutline(
    { ...rawOutline, ...Object.fromEntries(FROZEN_OUTLINE_KEYS.map(k => [k, frozen?.[k] ?? null])), requestId: requestId || null },
    { allowedAssetIds },
  )
  outline.rev = Number(current.outline?.rev || 0) + 1
  if (mode === 'direct') {
    outline.confirmedAt = now
  }

  // 不在这里写 generating：渲染是另一个请求，它没跑起来时作品不能卡在「生成中」（生成中只由本机运行中的任务呈现）
  const nextWorkStatus = 'awaiting-review'
  await checkAbort()
  const saved = await newspicStore.save(workId, {
    expectedRev: expectedRev ?? current.rev,
    mutate(draft) {
      // 锁定页以锁内的当前大纲为准：AI 不改写，原样保留在原位
      const prevPages = draft.outline?.pages ?? []
      outline.pages = keepLockedPages(prevPages, outline.pages)
      assertLocks(prevPages, outline.pages)
      draft.title = draft.title || outline.title
      draft.outlineUndo = draft.outline ? structuredClone(draft.outline) : null
      draft.outline = outline
      draft.status = nextWorkStatus
    },
    now,
  })

  return {
    work: saved,
    outline,
    nextState,
    reused: false,
    warnings: channels.warnings,
  }
}

// 素材正文（@ 引用的文章、来源文章）在策划时由服务端补齐，客户端只存引用
export async function prepareOutlineChannels({ work, hydrateInput = null, sourceText = '' } = {}) {
  const hydrated = typeof hydrateInput === 'function'
    ? await hydrateInput(work, sourceText)
    : { refs: work.input?.refs ?? [], sourceText }
  const channels = buildNewspicPromptChannels({
    prompt: work.input?.prompt ?? '',
    refs: hydrated.refs,
    sourceText: hydrated.sourceText,
  })
  if (!channels.userRequest && !channels.facts.length && !channels.originals.length && !channels.sourceText) {
    throw bad('请先输入创作想法或添加有效素材后再生成', 400)
  }
  return { refs: hydrated.refs, channels }
}

function outlinePageRule(pageCount) {
  const n = Number(pageCount)
  return Number.isInteger(n) && n >= OUTLINE_LIMITS.minPages && n <= OUTLINE_LIMITS.maxPages
    ? `恰好 ${n} 页`
    : `${OUTLINE_LIMITS.minAutoPages}–${OUTLINE_LIMITS.maxAutoPages} 页，按内容量决定`
}

// 策划阶段的视觉方向：已选风格时贴合风格，智能匹配时按题材定 deckStyle 与配色
function outlineVisualRule(input = {}) {
  if (input?.templateId) {
    return '- 整套已套用个人模板，配色与骨相由模板决定：deckStyle、tweaks 省略，只给 artDirection 与每页 layoutArchetype。'
  }
  const kitId = String(input?.kit ?? input?.style ?? '').trim().toLowerCase()
  const kit = kitId && kitId !== 'auto' ? XHS_DESIGN_STYLE_OPTIONS.find(o => o.id === kitId) : null
  if (kit) {
    return `- 整套视觉风格已选定「${kit.label}」（${kit.tagline}）：deckStyle 与配色由风格决定，可省略；artDirection 与每页 layoutArchetype、designIntent 要贴合这一风格的视觉语言。`
  }
  return `- 整套视觉由你按内容题材与情绪定制：deckStyle 选 ${XHS_DECK_STYLES.join(' | ')}（人文随笔 / 深度复盘优先 editorial，技术工程优先 tech，强观点海报优先 bold）；tweaks.preset 从 ${XHS_STYLE_PRESETS.join(' | ')} 中按情绪挑，不必总是 claude。`
}

// 策划只需构图骨架、节奏与母题；配色、字号与共享 CSS 由逐页设计按快照注入
function templatePlanningChannel(templateSnapshot) {
  const channel = buildStage1TemplateChannel(templateSnapshot)
  if (!channel) return null
  return {
    name: channel.name,
    deckStyle: channel.deckStyle,
    layouts: channel.layouts.map(l => ({
      role: l.role,
      pattern: l.pattern,
      ...(l.requiresImage ? { requiresImage: true } : {}),
      slots: (l.regions || []).map(r => (r.optional ? `${r.slot}?` : r.slot)),
    })),
    ...(channel.motifs ? { motifs: channel.motifs } : {}),
    ...(channel.rhythm ? { rhythm: channel.rhythm } : {}),
    ...(channel.designLanguage ? { designLanguage: channel.designLanguage } : {}),
    ...(channel.avoid ? { avoid: channel.avoid } : {}),
  }
}

export function buildOutlinePrompt({ work, channels, templateSnapshot = null }) {
  const personalTemplate = templatePlanningChannel(templateSnapshot)
  const originals = Array.isArray(channels?.originals) ? channels.originals : []
  const system = [
    '你是公众号贴图（逐页图文卡片）的内容策划。把用户的创作想法与事实资料拆成一套逐页卡片大纲，只做策划，不写 HTML。',
    `- 页数：${outlinePageRule(work?.input?.pageCount)}。`,
    '- 第 1 页 kind=cover 作封面；最后一页 kind=end 收尾；中间页 kind 从 list、steps、compare、quote、data 中按内容选。',
    '- 每页 heading 不超过 18 字，body 不超过 120 字，只写这一页要讲的内容，页与页之间不重复。',
    `- ${channels?.factGuardrail || '所有数据仅可来自显式提供的事实资料。'}`,
    originals.length
      ? `- 可用原图素材（assetIds 只能填下列 ID，绑定到最需要这张图的页）：${originals.map(o => `${o.id}（${o.name}${o.note ? `，${o.note}` : ''}）`).join('；')}`
      : '- 没有原图素材，assetIds 留空数组。',
    '- designIntent 用一句话写这一页的版式意图和核心视觉锚点（例如"大字数据 + 对比色块 + 环形进度 SVG"），避免纯文字白板，不写具体文案。',
    outlineVisualRule(work?.input),
    '- artDirection（整套统一的视觉方向）：genre 视觉体裁、visualLanguage 排版骨相、continuity 内页共享规范（字号、边距、页码位置、主色用法）、rhythm 全套起承转合、endMood 尾页色调 light | tint | split | dark（非硬核题材选 light / tint / split）。',
    personalTemplate
      ? '- 已套用个人模板，见用户消息里的 personalTemplate（只作版式参考，不是事实资料）：每页 layoutArchetype 优先取同角色 layouts 的 pattern，有图的页选 requiresImage 构图；模板构图允许相邻页有意沿用；artDirection 的 rhythm、continuity 延续模板的 rhythm 与 motifs，按新内容变化母题位置与视角，不照搬旧文内容。'
      : '- 每页给 layoutArchetype：英文短横线命名的页型（如 editorial-hero、numbered-rows、split-compare、big-quote），相邻页不重复。',
    '- 只输出一个 JSON 对象，不要解释：{"title":"","publishCopy":"发布正文 ≤ 200 字","tags":["…"],"deckStyle":"","tweaks":{"preset":""},"artDirection":{"genre":"","visualLanguage":"","continuity":"","rhythm":"","endMood":""},"pages":[{"kind":"","heading":"","body":"","emphasis":"","assetIds":[],"layoutArchetype":"","designIntent":""}]}',
  ].join('\n')
  const user = JSON.stringify({
    userRequest: channels?.userRequest || '',
    facts: (channels?.facts ?? []).map(f => ({ name: f.name, text: f.text, ...(f.note ? { note: f.note } : {}) })),
    ...(channels?.sourceText ? { sourceText: channels.sourceText } : {}),
    ...(channels?.styleRefs?.length ? { styleNotes: channels.styleRefs.map(r => r.note).filter(Boolean) } : {}),
    ...(personalTemplate ? { personalTemplate } : {}),
  })
  return { system, user }
}

/**
 * 默认大纲策划执行器：调用宿主模型产出大纲，页 ID 由服务端按顺序分配。
 * 没有模型时 callModel 抛 NO_MODEL（Antigravity 下提示走对话协作），模型输出无法解析时报 502；绝不退回本地拼凑的假大纲。
 */
export function createDefaultOutlinePlanner({ ctx = null, callModelFn = callModel } = {}) {
  return async function defaultOutlinePlanner({ work, channels, templateSnapshot = null }) {
    const { system, user } = buildOutlinePrompt({ work, channels, templateSnapshot })
    const raw = await callModelFn(ctx, { system, user, task: 'newspic-plan', maxTokens: 6000 })
    const parsed = extractJson(raw)
    if (!parsed || !Array.isArray(parsed.pages) || !parsed.pages.length) {
      throw bad('策划模型未返回有效大纲，请重试或切换指令遵循更稳的模型', 502, { code: 'NEWSPIC_PLAN_INVALID' })
    }
    return {
      ...parsed,
      pages: parsed.pages.map((p, i) => ({ ...(p && typeof p === 'object' ? p : {}), id: `p${i + 1}` })),
    }
  }
}

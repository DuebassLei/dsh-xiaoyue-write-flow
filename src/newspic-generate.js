// 独立贴图工作台 AI 生成：一句想法 → 整套贴图页面。
// 与参考项目同一条链路：Stage1 蓝图 + Stage2 逐页按套件提示词精绘 HTML。
// - 虚拟 article 形状（title + idea 文本 blocks / 或 @ 引用稿件的 blocks），不落 XHS run、不写文章 store
// - mode 'outline'：只跑 Stage1 返回大纲，不产出页面，供「先看大纲」确认
// - 参考图走 referenceImages 通道
// - Stage2 产出的页面 HTML 原样落盘；单页失败才留空，编辑器退回套件骨架
import { join } from 'node:path'
import {
  callModel, configuredModelMaxTokens, extractJson, loadSkill, modelVisionSupport,
} from './ai.js'
import {
  DERIVE_LIMITS,
  missingXhsSvgCopy,
  parseXhsDeckMarkup,
  sanitizeReferenceImages,
  sanitizeXhsCardHtml,
  sanitizeXhsCss,
  validateXhsPrompt,
} from './derive-shared.js'
import { normalizeXhs } from './derive-xhs.js'
import { buildDerivePrompt, synthesizeStagedXhsHtml } from './derive.js'
import { newId } from './article.js'
import { saveNewspicProject, listNewspicProjects } from './newspic-store.js'
import { newspicJobMap } from './job-stores.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { resolveStyleDefaultTweaks, resolveXhsDesignPromptOption, resolveXhsStyleKit } from './xhs-style-kits.js'

const BLUEPRINT_MAX_TOKENS = 6144
const BLUEPRINT_RETRY_MAX_TOKENS = 16384
const GENERATE_JOB_TTL_MS = 15 * 60 * 1000

function fail(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status }, extra)
}

function isRateLimitError(err) {
  return /429|rate[_ -]?limit|too many requests|quota|throttl|限流|请求过于频繁/i.test(String(err?.message ?? ''))
}

async function callModelWithRetry(ctx, opts, { maxRetries = 2, baseDelayMs = 2000 } = {}) {
  let lastErr = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await callModel(ctx, opts)
    } catch (err) {
      lastErr = err
      if (attempt >= maxRetries || !isRateLimitError(err) || opts?.signal?.aborted) throw err
      await new Promise(resolve => setTimeout(resolve, baseDelayMs * (attempt + 1)))
    }
  }
  throw lastErr
}

/** 页数选项 → 目标卡片数：auto 交由 AI 自定（受 DERIVE_LIMITS.xhs.cards 约束） */
function targetCardsOf(pageCount) {
  if (pageCount === 6 || pageCount === 8) return pageCount
  return null
}

/** 文中每个 @标签（后接空白或结尾） */
function mentionTokens(idea) {
  const text = String(idea ?? '')
  const out = []
  const re = /@([^\s@,，。;；:：]+)/g
  let match
  while ((match = re.exec(text))) {
    const after = text[match.index + match[0].length]
    if (after && !/\s/.test(after)) continue
    out.push(match[1])
  }
  return out
}

async function readPrepNotes(store) {
  try {
    const { getPrepStore } = await import('./prep-view.js')
    const prep = await getPrepStore({ store }).read()
    return Array.isArray(prep?.notes) ? prep.notes : []
  } catch {
    return []
  }
}

function titleHit(label, title) {
  const name = String(title ?? '').trim()
  if (!name || !label) return false
  if (name === label) return true
  // 只允许较长的标签去包含标题，避免「AI」这类短词命中所有含 AI 的稿件
  return label.length >= 4 && (name.includes(label) || label.includes(name))
}

function noteLabel(note) {
  return String(note?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 24)
}

/**
 * 解析文中 @ 引用。稿件标题命中则用其正文；备稿纸条命中则并入素材文本。
 * 图库与模板只作创作台候选，不在这里改素材源。
 * 返回 { ideaText, article, noteText }。
 */
export function resolveIdeaReference(idea, articles = [], notes = []) {
  const text = String(idea ?? '').trim()
  const labels = mentionTokens(text)
  if (!labels.length) return { ideaText: text, article: null, noteText: '' }
  let article = null
  const noteChunks = []
  for (const label of labels) {
    if (!article) {
      article = (articles ?? []).find(item => titleHit(label, item?.title) && !item?.archivedAt) ?? null
    }
    const note = (notes ?? []).find(item => titleHit(label, noteLabel(item)))
    if (note?.text) noteChunks.push(String(note.text).trim())
  }
  return { ideaText: text, article, noteText: noteChunks.join('\n\n') }
}

/** 虚拟 article 形状：正文 blocks 来自想法文本、备稿纸条或引用稿件的 portableBlocks 结果 */
function virtualArticle(idea, title, blocks, extraText = '') {
  const paragraphs = String(idea ?? '')
    .split(/\n+/)
    .map(text => text.trim())
    .filter(Boolean)
  const ideaBlocks = (paragraphs.length ? paragraphs : [String(idea ?? '').trim()])
    .filter(Boolean)
    .map((text, index) => ({ id: `b${index + 1}`, text }))
  const extraBlocks = String(extraText ?? '')
    .split(/\n+/)
    .map(text => text.trim())
    .filter(Boolean)
    .map((text, index) => ({ id: `n${index + 1}`, text }))
  const merged = [
    ...(Array.isArray(blocks) && blocks.length ? blocks : ideaBlocks),
    ...extraBlocks,
  ]
  return {
    id: 'newspic-virtual',
    title: String(title ?? '').trim(),
    blocks: merged,
    derivatives: {},
  }
}

/** 套件选择 → 文章贴图同一段 designPrompt（智能匹配留空，让模型按题材定调） */
function kitDesignPrompt(kitId) {
  if (!kitId || kitId === 'auto') return ''
  const resolved = resolveXhsDesignPromptOption(kitId)
  return resolved.ok ? resolved.designPrompt : ''
}

/** 解析 Stage1 输出：<xhs-meta> 标记优先，回退裸 JSON */
function parseStage1Output(raw) {
  const markup = parseXhsDeckMarkup(raw)
  if (markup) return { parsed: markup, usedMarkup: true }
  return { parsed: extractJson(raw), usedMarkup: false }
}

function clampTitle(parsed) {
  if (!parsed || typeof parsed !== 'object' || typeof parsed.title !== 'string') {
    return { parsed, warning: null }
  }
  const cleaned = parsed.title.replace(/#/g, '').replace(/[\r\n]+/g, ' ').trim()
  const chars = Array.from(cleaned)
  const limit = DERIVE_LIMITS.xhs.title
  if (chars.length <= limit) return { parsed, warning: null }
  const trimmed = chars.slice(0, limit).join('').trim()
  return {
    parsed: { ...parsed, title: trimmed },
    warning: `标题过长，已自动截断为 ${limit} 字`,
  }
}

export function newspicGenerateJobView(map, projectId) {
  const job = map.get(`project:${projectId}`)
  if (!job || job.kind !== 'generate') return null
  const expired = job.status !== 'running' && Date.now() - (job.finishedAt ?? job.updatedAt ?? 0) > GENERATE_JOB_TTL_MS
  if (expired) return null
  return {
    id: job.id,
    kind: 'generate',
    status: job.status,
    stage: job.stage,
    prompt: job.prompt,
    templateName: job.templateName,
    referenceCount: job.referenceCount,
    pageCount: job.pageCount,
    activeIndices: job.activeIndices ?? [],
    message: job.message ?? '',
    pagesDone: job.pagesDone ?? 0,
    pagesTotal: job.pagesTotal ?? 0,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    updatedAt: job.updatedAt,
    error: job.error ?? null,
  }
}

/** cards → 项目 pages。Stage2 精绘 HTML 原样保留；缺字 SVG 或空 HTML 才退回套件骨架。 */
function pagesFromCards(cards = []) {
  return cards.map(card => {
    const html = sanitizeXhsCardHtml(card?.html)
    const usable = html && !missingXhsSvgCopy(html) ? html : ''
    return {
      id: newId('pg'),
      kind: ['cover', 'compare', 'steps', 'metrics', 'grid', 'list', 'quote', 'end'].includes(card?.kind) ? card.kind : 'list',
      heading: String(card.heading ?? '').slice(0, 60),
      badge: String(card.badge ?? '').slice(0, 24),
      accent: String(card.accent ?? '').slice(0, 60),
      callout: String(card.callout ?? '').slice(0, 40),
      lines: Array.isArray(card.lines) ? card.lines.map(line => String(line ?? '').trim()).filter(Boolean).slice(0, 12) : [],
      html: usable,
      pageCss: usable ? sanitizeXhsCss(card?.pageCss) : '',
      imageUrl: typeof card?.imageUrl === 'string' && /^https?:\/\//.test(card.imageUrl) ? card.imageUrl : '',
      sourceLabel: 'AI',
    }
  })
}

/** Stage1 主循环（大纲与完整生成共用）：返回 normalizeXhs 校验后的整套蓝图 */
async function runStage1(ctx, {
  prepared,
  xhsModelLimit,
  signal,
  onMessage = () => {},
}) {
  const baseUserPayload = JSON.parse(prepared.user)
  const blockIds = prepared.blocks.map(block => block.id)
  const sourceText = prepared.blocks.map(block => block.text).join('\n')

  let normalized = null
  let lastError = null
  let firstParsed = null
  const initialMaxTokens = Math.min(BLUEPRINT_MAX_TOKENS, xhsModelLimit ?? Infinity)

  for (let attempt = 0; attempt < 2; attempt++) {
    const retryAfterTruncation = lastError?.code === 'XHS_BLUEPRINT_MAX_TOKENS'
    const maxTokens = retryAfterTruncation
      ? Math.min(BLUEPRINT_RETRY_MAX_TOKENS, xhsModelLimit ?? Infinity)
      : initialMaxTokens
    if (maxTokens > initialMaxTokens) {
      onMessage('蓝图输出被截断，正在提高输出预算重试…')
    }
    const userMessage = attempt === 0
      ? prepared.user
      : JSON.stringify({
        ...baseUserPayload,
        ...(firstParsed ? { previousOutput: firstParsed } : {}),
        previousError: lastError.message,
        repairInstruction: firstParsed
          ? '请基于 previousOutput 仅修正 previousError 中列出的问题，保留其余已合格的内容不要整体重写，并输出完整合法的格式。'
          : '上一轮输出未能解析。请严格输出 <xhs-meta>{合法JSON}</xhs-meta>，文案内部引用一律使用中文引号「」，cards 中不要直接写 html 字段。',
      })
    let finishKind = null
    const raw = await callModelWithRetry(ctx, {
      system: prepared.system,
      user: userMessage,
      images: prepared.stage1Images ?? [],
      onImageFallback: prepared.onImageFallback,
      visionSupport: prepared.visionSupport,
      attachmentCache: prepared.attachmentCache,
      task: 'derive-xhs',
      maxTokens,
      onFinish: kind => { finishKind = kind },
      signal: AbortSignal.any([signal, AbortSignal.timeout(maxTokens > initialMaxTokens ? 240_000 : 120_000)].filter(Boolean)),
    })
    try {
      const { parsed } = parseStage1Output(raw)
      if (!parsed) {
        if (finishKind === 'max-tokens') {
          throw fail(`蓝图输出达到上限（${maxTokens} tokens）被截断。`, 502, { code: 'XHS_BLUEPRINT_MAX_TOKENS' })
        }
        if (!raw?.trim()) throw fail('模型没有返回正文，无法生成蓝图。', 502)
        throw fail('模型没有返回可解析的 JSON。', 502)
      }
      if (attempt === 0) firstParsed = parsed
      const clamped = clampTitle(parsed)
      normalized = normalizeXhs(clamped.parsed, {
        blockIds,
        sourceText,
        status: 502,
        strictCardLength: attempt === 0,
        referenceImageIds: prepared.referenceImageIds ?? [],
        mode: null,
      })
      break
    } catch (err) {
      lastError = err.status ? err : fail(err.message || '模型返回格式不符合要求。', 502)
      if (attempt === 1) {
        if (firstParsed) {
          try {
            const clamped = clampTitle(firstParsed)
            normalized = normalizeXhs(clamped.parsed, {
              blockIds,
              sourceText,
              status: 502,
              strictCardLength: false,
              referenceImageIds: prepared.referenceImageIds ?? [],
              mode: null,
            })
            break
          } catch { /* 落到 throw lastError */ }
        }
        throw lastError
      }
    }
  }
  return normalized
}

/**
 * 大纲模式（先看大纲）：只跑 Stage1，返回每页摘要（kind/heading/badge/lines 首行），
 * 不创建页面。大纲同时携带 title/body/tags，确认后可整段传回 generate 做省略 Stage1 的直通生成。
 */
export async function runNewspicOutline(ctx, store, {
  idea,
  kitId = null,
  pageCount = 'auto',
  designPromptExtra = '',
  referenceImages = [],
} = {}) {
  // pageCount 目前由 Stage1 提示词的 cards 区间自然约束（auto=5–8），大纲摘要不按档位截断
  void pageCount
  const cleanIdea = String(idea ?? '').trim()
  if (!cleanIdea) throw fail('想法内容为空，无法生成大纲。', 400)
  const cleanExtra = String(designPromptExtra ?? '').trim()
  const designPrompt = validateXhsPrompt(
    [kitDesignPrompt(kitId), cleanExtra].filter(Boolean).join('\n'),
    { maxChars: DERIVE_LIMITS.xhs.designPrompt, label: '设计提示词', status: 400 },
  )
  const cleanRefImages = sanitizeReferenceImages(referenceImages, { maxCount: DERIVE_LIMITS.xhs.referenceImages })

  const state = await store.read()
  const articles = state.articles ?? []
  const { ideaText, article: refArticle, noteText } = resolveIdeaReference(cleanIdea, articles, await readPrepNotes(store))
  let sourceBlocks = null
  if (refArticle) {
    const { portableBlocks } = await import('./derive-markdown.js')
    sourceBlocks = portableBlocks(refArticle, { target: 'blog', fixedLines: [] }).blocks
    if (!sourceBlocks.length) throw fail(`引用的稿件「${refArticle.title}」正文为空，无法生成。`, 400)
  }

  const article = virtualArticle(ideaText, '', sourceBlocks, noteText)
  if (!article.blocks.length) throw fail('想法内容为空，无法生成大纲。', 400)

  const { readStyleState } = await import('./writing-style.js').catch(() => ({}))
  const [skill, styleState] = await Promise.all([
    loadSkill('repurpose-xhs', join(store.root, 'skills')),
    readStyleState ? readStyleState(store.root).catch(() => null) : Promise.resolve(null),
  ])
  const profile = styleState?.active ? styleState.profile : null

  const prepared = buildDerivePrompt({
    article,
    platform: 'xhs',
    variant: 'jike',
    blocks: article.blocks,
    profile,
    skill,
    mode: kitId && kitId !== 'auto' ? 'kit' : null,
    templateSnapshot: null,
    designPrompt,
    referenceImages: cleanRefImages,
    target: 'toutiao',
  })
  const stage1Images = cleanRefImages.map((dataUrl, index) => ({ id: `ref-${index + 1}`, dataUrl }))
  const [xhsModelLimit, visionSupport] = await Promise.all([
    configuredModelMaxTokens(ctx, 'derive-xhs-cards'),
    stage1Images.length ? modelVisionSupport(ctx, 'derive-xhs-cards') : Promise.resolve(undefined),
  ])

  const normalized = await runStage1(ctx, {
    prepared: {
      ...prepared,
      stage1Images,
      visionSupport,
      referenceImageIds: stage1Images.map(image => image.id),
    },
    xhsModelLimit,
  })

  return {
    title: normalized.title ?? '',
    body: normalized.body ?? '',
    tags: Array.isArray(normalized.tags) ? normalized.tags : [],
    deckStyle: normalized.deckStyle ?? 'tech',
    pages: (normalized.cards ?? []).map(card => ({
      kind: card.kind ?? 'list',
      heading: card.heading ?? '',
      badge: card.badge ?? '',
      accent: card.accent ?? '',
      lines: Array.isArray(card.lines) ? card.lines.slice(0, 3).map(line => String(line ?? '').slice(0, 30)) : [],
    })),
  }
}

/**
 * AI 生成主流程（异步 job 内运行）：
 * 虚拟 article → Stage1 蓝图 → 套件骨架现画（与文章贴图同一套渲染）→ 项目 store。
 * 传入 outline（runNewspicOutline 的返回值 + confirmed 标记）时跳过 Stage1 直接用确认过的大纲。
 */
export async function runNewspicGenerateJob(ctx, store, {
  projectId,
  idea,
  kitId = null,
  pageCount = 'auto',
  designPromptExtra = '',
  referenceImages = [],
  outline = null,
  templateId = '',
  useBrand = true,
  ownerId = '',
  hostLabel = 'dsh',
} = {}) {
  const map = newspicJobMap(store)
  const jobKey = `project:${projectId}`
  const controller = new AbortController()
  const { signal } = controller
  const jobId = newId('npg')
  const startedAt = Date.now()
  const setJob = patch => {
    const job = map.get(jobKey)
    if (!job || job.id !== jobId) return
    Object.assign(job, patch, { updatedAt: Date.now() })
  }
  map.set(jobKey, {
    id: jobId,
    kind: 'generate',
    status: 'running',
    stage: 'planning',
    controller, pageCount, prompt: idea, referenceCount: referenceImages.length,
    templateName: resolveXhsStyleKit('', null, { mode: 'kit', kitId })?.name,
    message: outline
      ? '按确认过的大纲生成整套页面…'
      : '正在理解想法，策划整套页面蓝图…',
    pagesDone: 0,
    pagesTotal: 0,
    startedAt,
    updatedAt: startedAt,
  })

  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, projectId, 'newspic-generate', {
      ownerId, host: hostLabel, label: 'AI 生成贴图', kind: 'newspic-generate', jobId,
    })
    : null

  try {
    const projects = await listNewspicProjects(store)
    const existing = projects.find(item => item.id === projectId)
    if (!existing) throw fail('贴图项目不存在', 404)

    const cleanIdea = String(idea ?? '').trim()
    if (!cleanIdea) throw fail('想法内容为空，无法生成。', 400)
    const cleanExtra = String(designPromptExtra ?? '').trim()
    const designPrompt = validateXhsPrompt(
      [kitDesignPrompt(kitId), cleanExtra].filter(Boolean).join('\n'),
      { maxChars: DERIVE_LIMITS.xhs.designPrompt, label: '设计提示词', status: 400 },
    )
    const cleanRefImages = sanitizeReferenceImages(referenceImages, { maxCount: DERIVE_LIMITS.xhs.referenceImages })

    // @ 引用：命中稿件则用其正文；命中备稿则把纸条正文并入素材
    const state = await store.read()
    const articles = state.articles ?? []
    const { ideaText, article: refArticle, noteText } = resolveIdeaReference(cleanIdea, articles, await readPrepNotes(store))
    let sourceBlocks = null
    if (refArticle) {
      const { portableBlocks } = await import('./derive-markdown.js')
      sourceBlocks = portableBlocks(refArticle, { target: 'blog', fixedLines: [] }).blocks
      if (!sourceBlocks.length) throw fail(`引用的稿件「${refArticle.title}」正文为空，无法生成。`, 400)
    }

    const virtual = virtualArticle(ideaText, existing.title, sourceBlocks, noteText)
    if (!virtual.blocks.length) throw fail('想法内容为空，无法生成。', 400)

    setJob({ message: '正在装配风格套件与内容蓝图…' })

    const { readStyleState } = await import('./writing-style.js').catch(() => ({}))
    const [skill, styleState] = await Promise.all([
      loadSkill('repurpose-xhs', join(store.root, 'skills')),
      readStyleState ? readStyleState(store.root).catch(() => null) : Promise.resolve(null),
    ])
    const profile = styleState?.active ? styleState.profile : null

    // 个人模板：与文章贴图同一条通道，取模板详情里的 spec 作为 templateSnapshot
    let templateSnapshot = null
    if (templateId) {
      const { getPersonalTemplate } = await import('./xhs-personal-templates.js')
      const record = await getPersonalTemplate(store.root, templateId)
      if (!record?.spec) throw fail('个人模板不存在或已损坏，请重新选择。', 400)
      templateSnapshot = { ...record, spec: record.spec }
    }

    const prepared = buildDerivePrompt({
      article: virtual,
      platform: 'xhs',
      variant: 'jike',
      blocks: virtual.blocks,
      profile,
      skill,
      mode: templateSnapshot ? 'personal' : kitId && kitId !== 'auto' ? 'kit' : null,
      templateSnapshot,
      designPrompt,
      referenceImages: cleanRefImages,
      target: 'toutiao',
    })
    const stage1Images = cleanRefImages.map((dataUrl, index) => ({ id: `ref-${index + 1}`, dataUrl }))
    const [xhsModelLimit, visionSupport] = await Promise.all([
      configuredModelMaxTokens(ctx, 'derive-xhs-cards'),
      stage1Images.length ? modelVisionSupport(ctx, 'derive-xhs-cards') : Promise.resolve(undefined),
    ])
    const stage1Context = {
      ...prepared,
      stage1Images,
      visionSupport,
      referenceImageIds: stage1Images.map(image => image.id),
    }

    let normalized
    if (outline?.confirmed && Array.isArray(outline?.pages) && outline.pages.length && outline.title) {
      // 「先看大纲」确认后的直通生成：用确认大纲构造蓝图，跳过 Stage1 模型调用
      const deckFromOutline = {
        deckStyle: ['tech', 'editorial', 'bold'].includes(outline.deckStyle) ? outline.deckStyle : 'tech',
        title: String(outline.title ?? '').slice(0, DERIVE_LIMITS.xhs.title),
        body: String(outline.body ?? '').trim().slice(0, DERIVE_LIMITS.xhs.body[1]),
        tags: Array.isArray(outline.tags) ? outline.tags.slice(0, DERIVE_LIMITS.xhs.tags[1]) : [],
        cards: outline.pages.map(page => ({
          kind: ['cover', 'compare', 'steps', 'metrics', 'grid', 'list', 'quote', 'end'].includes(page?.kind) ? page.kind : 'list',
          heading: String(page?.heading ?? '').slice(0, DERIVE_LIMITS.xhs.heading),
          badge: String(page?.badge ?? '').slice(0, DERIVE_LIMITS.xhs.badge),
          accent: String(page?.accent ?? '').slice(0, DERIVE_LIMITS.xhs.accent),
          callout: '',
          lines: Array.isArray(page?.lines) ? page.lines.map(line => String(line ?? '').trim()).filter(Boolean) : [],
          tags: [],
          imageUrl: '',
          source: [],
        })),
      }
      normalized = normalizeXhs(deckFromOutline, {
        blockIds: prepared.blocks.map(block => block.id),
        sourceText: prepared.blocks.map(block => block.text).join('\n'),
        status: 502,
        strictCardLength: false,
        referenceImageIds: stage1Images.map(image => image.id),
        mode: null,
      })
    } else {
      setJob({ message: '正在策划整套页面蓝图与笔记文案…' })
      signal.throwIfAborted()
      normalized = await runStage1(ctx, { prepared: stage1Context, xhsModelLimit, signal })
    }

    // 套件按文章贴图同一条 kit 通道解析：个人模板优先，显式选择次之，智能匹配再看模型定调
    const styleContext = templateSnapshot
      ? { mode: 'personal', templateSnapshot }
      : kitId && kitId !== 'auto'
        ? { mode: 'kit', kitId, styleId: kitId }
        : { mode: null }
    const styleKit = resolveXhsStyleKit(prepared.designPrompt, normalized.artDirection, styleContext)
    let mergedTweaks = normalized.tweaks
    if (prepared.designPrompt || styleKit) {
      const styleDefaultTweaks = resolveStyleDefaultTweaks(prepared.designPrompt, normalized.artDirection, styleContext)
      if (styleDefaultTweaks) mergedTweaks = { ...(normalized.tweaks || {}), ...styleDefaultTweaks }
    }

    // 页数目标软约束：只在明确 6/8 档且模型输出不一致时截断（保留尾页 end）
    const target = targetCardsOf(pageCount)
    let cards = normalized.cards
    if (target && cards.length !== target && cards.length > target) {
      cards = cards.slice(0, target - 1).concat(cards.at(-1))
    }

    const deck = {
      ...normalized,
      cards,
      mode: styleContext.mode,
      designPrompt: prepared.designPrompt || '',
      customCss: String(normalized.customCss ?? ''),
    }
    signal.throwIfAborted()
    const project = {
      ...existing,
      title: normalized.title || existing.title || '未命名贴图',
      body: String(normalized.body ?? '').trim().slice(0, 2000) || existing.body,
      tags: Array.isArray(normalized.tags) && normalized.tags.length ? normalized.tags.slice(0, 20) : existing.tags,
      tweaks: mergedTweaks ?? existing.tweaks,
      deckStyle: ['tech', 'editorial', 'bold'].includes(normalized.deckStyle) ? normalized.deckStyle : existing.deckStyle,
      styleId: styleKit?.id || '',
      designPrompt: prepared.designPrompt || '',
      customCss: String(normalized.customCss ?? ''),
      artDirection: normalized.artDirection ?? null,
      useBrand,
      templateSnapshot,
      templateId: templateSnapshot ? templateId : '',
      templateName: templateSnapshot ? String(templateSnapshot.nameCustomized || templateSnapshot.name || '个人模板') : '',
      pages: pagesFromCards(cards),
      origin: 'independent',
      push: undefined,
    }
    // 先保存整套标题和页序，绘制期间仅替换已完成的页面，保持页 ID 不变。
    await saveNewspicProject(store, project)
    setJob({ stage: 'designing', pagesTotal: cards.length, message: '正在逐页绘制…' })
    const drawn = await synthesizeStagedXhsHtml(ctx, {
      article: virtual, prepared, deck, visionSupport, signal, concurrency: 2, seedFirst: false,
      onActiveChange: activeIndices => setJob({ activeIndices }),
      onCardReady: async (index, card) => {
        if (signal.aborted) return
        Object.assign(project.pages[index], { html: card.html || '', pageCss: card.pageCss || '' })
        await saveNewspicProject(store, project)
        setJob({ pagesDone: project.pages.filter(page => page.html).length })
      },
    })
    signal.throwIfAborted()
    const generatedPages = pagesFromCards(drawn).map((page, index) => ({ ...page, id: project.pages[index].id }))
    await saveNewspicProject(store, { ...project, pages: generatedPages })

    setJob({
      status: 'succeeded',
      stage: 'done',
      message: `已生成 ${generatedPages.length} 页贴图，进入编辑可继续细调。`,
      pagesDone: generatedPages.length,
      pagesTotal: generatedPages.length,
      finishedAt: Date.now(),
    })
  } catch (err) {
    setJob({
      status: signal.aborted ? 'cancelled' : 'failed',
      stage: signal.aborted ? 'cancelled' : 'failed',
      message: '',
      error: String(err?.message ?? 'AI 生成失败').slice(0, 200),
      finishedAt: Date.now(),
    })
  } finally {
    leaseHandle?.release()
  }
}

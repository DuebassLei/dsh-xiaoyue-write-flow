import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { fileURLToPath } from 'node:url'
import { COVER_PROVIDER_META, COVER_RESOLUTIONS, COVER_FORMATS, MAX_COVER_COUNT, providerFormats, providerMeta } from './cover-options.js'
// dsh-xiaoyue-write-flow host 半片：/dsh-xiaoyue-write-flow/* 接口。
import { dirname, join, resolve, sep } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { defaultSelection, listModels, modelInfo, modelOverride, modelSlotOverrides, modelStatus, modelVisionSupport, setModelOverride, setModelSlotOverrides, skillSources } from './ai.js'
import { BANNER_CHOICES, BANNER_STYLES, DEFAULT_BANNER } from './banner.js'
import { blockKind, cleanImportedMarkdown, clearSchedule, correctPublishedAt, createArticle, fixPlan, HOOK_IDS, isCheckable, layoutFingerprint, listMeta, markPublished, newId, revisionChanges, setSchedule, snapshot, splitMarkdown, toMarkdown, touch, undo, unpublish } from './article.js'
import { MAX_LOCAL_IMAGE } from './cloudinary.js'
import { imageHost, transferFeishuImages, uploadInlineImage, uploadLocalImage } from './image-host.js'
import { feishuImageUrls, replaceFeishuImages } from './markdown-images.js'
import { applyMarkdownReimport, planMarkdownReimport } from './markdown-reimport.js'
import { generateInlineImage, inlineDiagramAssetEntries, readInlineAsset, readInlineImage, recordInlineDiagramVersion, removeInlineImageFiles, removeInlineImages, removeOrphanInlineImages, saveInlineImage } from './inline-assets.js'
import { clearXhsNewspicCardReceipts, deleteDerivative, deleteXhsRun, derivativesView, extractArticleImages, generateDerivative, recordXhsNewspicPush, redesignXhsCard, selectXhsRun, updateDerivative, xhsRunsView } from './derive.js'
import { toPortableMarkdown } from './derive-markdown.js'
import { DERIVE_LIMITS, DERIVE_PLATFORMS, validateXhsPrompt, xhsNewspicContent } from './derive-shared.js'
import { resolveMode } from './xhs-style-kits.js'
import { bytes as templateJsonBytes, isPersonalXhsTemplateId } from './xhs-template-shared.js'
import {
  createPersonalTemplate,
  deletePersonalTemplate,
  getPersonalTemplate,
  listPersonalTemplates,
  PREVIEW_SVG_CSP,
  readPersonalTemplatePreview,
  renamePersonalTemplate,
  resolveTemplateForGeneration,
  toTemplateSummary,
  touchPersonalTemplateLastUsed,
} from './xhs-personal-templates.js'
import { compilePersonalTemplateSnapshot } from './xhs-template-compile.js'
import { coverRuns, duplicateArticle } from './duplicate-article.js'
import { analyzeInlineDiagrams, createManualDiagram, DIAGRAM_KINDS, inlineAnchorOccupied, insertDiagramBlock, sourceHash } from './inline-diagrams.js'
import { loadInlineStyle, readInlineStyleCatalog } from './inline-skill.js'
import { coverDownloadName, coverPrompt, generateCoverImage, readCover, removeCoverFiles, saveCover } from './cover.js'
import { findBlocked, loadCoverBlocklist } from './cover-prompt.js'
import { CUSTOM_COVER_STYLE_LIMITS, extractTemplateSlots, isCustomStyleId } from './cover-styles.js'
import {
  analyzeCustomInlineStyle,
  CUSTOM_INLINE_STYLE_LIMITS,
  deleteCustomInlineStyle,
  isCustomInlineStyleId,
  prepareInlineStyleReferenceImage,
  readCustomInlineStyle,
  readCustomInlineStylePreview,
  readCustomInlineStyleReference,
  readInlineDraftPreview,
  saveCustomInlineStyle,
  validateCustomInlineStylePreviewDraft,
} from './custom-inline-styles.js'
import { previewCustomInlineStyle } from './custom-inline-style-preview.js'
import {
  analyzeCustomCoverStyle,
  deleteCustomCoverStyle,
  listCoverStyles,
  previewCustomCoverStyle,
  readCustomCoverStyle,
  readCustomStylePreview,
  readDraftPreview,
  resolveCoverReferenceImage,
  resolveCoverStyle,
  saveCustomCoverStyle,
} from './custom-cover-styles.js'
import { END_MARK_STYLE_IDS, IMAGE_FRAME_STYLE_IDS, normalizeEndMark, normalizeImageFrame, STYLES, THEMES, detectionText, renderLayout, resolveLayoutPreferences, themeColors } from './layout.js'
import { isLibraryPath, routeLibrary } from './library-routes.js'
import { isStudioPath, routeStudio } from './studio-routes.js'
import { resolveHotRequest } from './hot-topics.js'
import { buildRadar } from './topic-radar.js'
import { recoverStudioJobs } from './studio-store.js'
import { normalizeHex } from './custom-theme.js'
import { ensureMigratedLessons, listGrowthCandidates, proposeEvidenceGroups, reviewArticle, reviewLessons, readPublicArticle, resetReviewCache, resolveReviewNoteExcerpt } from './article-review.js'
import { newAttemptFields, normalizePrimaryMetric, recordUse, REVIEW_PARTS } from './review-growth/attempts.js'
import { resolveExperimentPair } from './review-growth/comparison.js'
import { decisionSnapshot, evidenceSignature } from './review-growth/decisions.js'
import { EVIDENCE_SIDES } from './review-growth/evidence.js'
import { dismissalKey, normalizePrincipleInput, renderPrincipleBlock } from './review-growth/principles.js'
import { normalizeReviewTopic, REFERENCE_STATES, referenceKey } from './review-growth/references.js'
import { applyRule, buildInsights, enrichRows, EXPERIMENT_RESULTS, importData, INSIGHTS_EMPTY, previewRule } from './insights.js'
import { safeMonthKey, buildMonthStats } from './month-stats.js'
import { acquireJobLeaseSync, busyLeaseMessage, createJobOwner, disposeJobOwner, hasAnyActiveJobLeaseSync, readActiveJobLeaseSync } from './job-lease.js'
import { Pipeline } from './pipeline.js'
import { runPreflight } from './preflight.js'
import {
  addBag,
  addNote,
  batchNotes,
  clusterFreeNotes,
  deleteBag,
  deleteNotes,
  deriveLinkedArticleStatus,
  extractBriefFromRaw,
  extractPrepAssetRefs,
  formatBriefMarkdown,
  isPrepAssetReferenced,
  PREP_EMPTY,
  PREP_LIMITS,
  promoteBag,
  readPrepAsset,
  reconcilePrep,
  removeOrphanPrepAssets,
  resetDeletedBagLink,
  resolveSponsoredBrief,
  savePrepAsset,
  transferPromotedArticleImages,
  updateBag,
  updateNote,
} from './prep.js'
import { pdfToText } from './report.js'
import { extractH2Sections, summarizeH2Subtitles } from './section-subtitles.js'
import { MAX_BRIEF_FILE_BYTES, readBriefFile } from './brief-file.js'
import { beginChatGPTSubLogin, disposeChatGPTSubLogin, logoutChatGPTSub, readChatGPTSubStatus, testChatGPTSubConnection } from './chatgpt-sub.js'
import { listCompatModels } from './compat-models.js'
import { cacheMpHeadImg, findMpAccount, hasImageProviderAuth, imageProviderConfig, readPublicSettings, readSettings, settingsWithMpAccount, updateSettings } from './settings.js'
import { scheduleTime as parseScheduleTime } from './schedule-time.js'
import { JsonStore, Store } from './store.js'
import { createVersionChecker } from './version.js'
import { BACKUP_LIMITS, exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from './backup.js'
import { createDiskVfs } from './backup-disk.js'
import { createCloudApi } from './cloud-api.js'
import { disposeDesktopGDriveOAuth, ensureDesktopGDriveAccessToken, resolveDesktopGDriveClient, startDesktopGDriveOAuth } from './cloud-gdrive-oauth.js'
import { readSyncConfig } from './cloud-config.js'
import { detect } from './zhuque.js'
import { draftSvgCard, insertSvgCard, previewSvgCard } from './svg-cards.js'
import { contentImageUrls, latestCover, MAX_NEWSPIC_IMAGES, pushWechatDraft, pushWechatNewspicDraft, verifyCredentials } from './wechat.js'
import { coverSquareFocusOf, normalizeCoverSquareFocus } from './wechat-meta.js'
import { MAX_DIGEST, sliceUtf16Safe } from './wechat-meta.js'
import { normalizeStyleProfile } from './writing-style-shared.js'
import {
  analyzeWritingStyle,
  applyPrincipleSkill,
  applyWritingStyle,
  deleteManualStyle,
  previewPrincipleSkill,
  previewWritingStyle,
  readAppliedPrinciplesMap,
  readStyleLibrary,
  readStyleState,
  renderHeadlineSkill,
  renderWriterSkill,
  restoreDefaultStyle,
  saveManualStyle,
  switchWritingStyle,
  withdrawPrincipleSkill,
} from './writing-style.js'
import { readZipEntries } from './zip-reader.js'

const MAX_JSON = 4_000_000
const MAX_ANALYZE_JSON = 10_000_000
const MAX_PDF = 30_000_000
const MAX_IMPORT = 10_000_000
const MAX_NEWSPIC_ZIP = 40_000_000
// 桌面端打包后 src/ 会被解包到 app.asar.unpacked，相对路径找不到 package.json（它留在 asar 内），
// 所以先试相对路径，失败再回退到 asar 内的副本。
async function readRootPackage() {
  const relative = new URL('../package.json', import.meta.url)
  try {
    return JSON.parse(await readFile(relative, 'utf8'))
  } catch {
    const unpacked = fileURLToPath(relative)
    const asarPath = unpacked.replace(`app.asar.unpacked${sep}`, `app.asar${sep}`)
    return JSON.parse(await readFile(asarPath, 'utf8'))
  }
}
const { version: VERSION } = await readRootPackage()
function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

// 模板改名/删除的 409 需带回 currentRevision 与最新摘要，供前端刷新；全局错误处理只转发 error/code
async function withTemplateConflictBody(res, fn) {
  try {
    return await fn()
  } catch (err) {
    if (err?.status !== 409 || err.currentRevision == null) throw err
    json(res, 409, {
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      currentRevision: err.currentRevision,
      ...(err.template ? { template: err.template } : {}),
    })
    return null
  }
}

async function readBuffer(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('内容太大'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req, limit = MAX_JSON) {
  const raw = await readBuffer(req, limit)
  if (!raw.length) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error('请求不是有效的 JSON'), { status: 400 })
  }
}

function bannerView(article) {
  const style = article.bannerStyle ?? DEFAULT_BANNER
  const saved = article.banners?.[style]
  return {
    style,
    choices: BANNER_CHOICES.map(id => ({
      id,
      name: BANNER_STYLES[id]?.name ?? '不要横幅',
      desc: BANNER_STYLES[id]?.desc ?? '不显示开头横幅，直接从正文开始',
      ...(id === 'none' ? {} : { badge: id.toUpperCase() }),
    })),
    ready: style === 'none' || Boolean(saved),
    warnings: saved?.warnings ?? [],
    at: saved?.at ?? null,
  }
}

async function syncDetailDraftTopics(store, state, targetDetailKeys = null) {
  const articles = (await store.read()).articles
  const view = buildInsights(state, articles)
  const draftBackfills = new Map()
  for (const d of view.details) {
    if (targetDetailKeys && !targetDetailKeys.has(d.key)) continue
    if (!d.draftId) continue
    const draft = articles.find(a => a.id === d.draftId)
    const raw = (state.details ?? []).find(item => item.key === d.key)
    if (!draft || !raw) continue
    const detailTopic = normalizeReviewTopic(raw.topic)
    const draftTopic = normalizeReviewTopic(draft.reviewTopic)
    if (!detailTopic && draftTopic) raw.topic = draftTopic
    else if (detailTopic && !draftTopic) draftBackfills.set(draft.id, detailTopic)
  }
  return draftBackfills
}

async function applyDraftTopicBackfills(store, backfills) {
  if (!backfills?.size) return
  await store.update(state => {
    for (const [draftId, topic] of backfills.entries()) {
      const draft = state.articles.find(a => a.id === draftId)
      if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = topic
    }
  })
}

async function insightsView(deps, range = 'all') {
  await ensureMigratedLessons(deps)
  const [insights, state, appliedPrincipleSkills] = await Promise.all([
    deps.insightsStore.read(),
    deps.store.read(),
    readAppliedPrinciplesMap(join(deps.store.root, 'skills')),
  ])
  return {
    ...buildInsights(insights, state.articles, ['7', '30', 'all'].includes(range) ? range : 'all'),
    appliedPrincipleSkills,
    supportsManagedSkills: deps.supportsManagedSkills !== false,
  }
}

const prepStores = new WeakMap()
const diskVfsMap = new WeakMap()
const gdriveAuthSessions = new Map()
const getDiskVfs = store => {
  let vfs = diskVfsMap.get(store)
  if (!vfs) {
    vfs = createDiskVfs(store.root)
    diskVfsMap.set(store, vfs)
  }
  return vfs
}
const PREP_ASSET_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PREP_ASSET_EXT_SET = new Set(['png', 'jpg', 'gif', 'webp'])

function getPrepStore(deps) {
  if (deps.prepStore) return deps.prepStore
  if (!prepStores.has(deps.store)) {
    prepStores.set(deps.store, new JsonStore(deps.store.root, { file: 'prep.json', empty: PREP_EMPTY }))
  }
  return prepStores.get(deps.store)
}

function sortBagNotes(notes) {
  return (notes ?? []).slice().sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    if (pinDiff !== 0) return pinDiff
    const timeDiff = String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
    if (timeDiff !== 0) return timeDiff
    return String(a.id ?? '').localeCompare(String(b.id ?? ''))
  })
}

function enrichPrepView(prepState, articles) {
  const bags = (prepState?.bags ?? []).map(bag => {
    const { status: linkedArticleStatus, article } = deriveLinkedArticleStatus(bag, articles)
    const linkedArticle = article
      ? {
          id: article.id,
          title: article.title || article.topic || '未命名文章',
          scheduledFor: article.scheduledFor ?? null,
          publishedAt: article.publishedAt ?? null,
          archivedAt: article.archivedAt ?? null,
          updatedAt: article.updatedAt ?? null,
        }
      : null
    return {
      ...bag,
      linkedArticleStatus,
      linkedArticle,
    }
  })
  return {
    v: prepState?.v ?? 1,
    bags,
    notes: prepState?.notes ?? [],
  }
}

async function prepView(prepStore, store) {
  const [prepState, articleState] = await Promise.all([prepStore.read(), store.read()])
  return enrichPrepView(prepState, articleState.articles)
}

function buildPrepPlaceholders(prepState) {
  const noteCountByBag = new Map()
  for (const note of prepState?.notes ?? []) {
    if (note?.bagId) noteCountByBag.set(note.bagId, (noteCountByBag.get(note.bagId) ?? 0) + 1)
  }
  return (prepState?.bags ?? [])
    .filter(bag => bag && !bag.archivedAt && !bag.articleId && Boolean(bag.targetDate))
    .map(bag => ({
      id: bag.id,
      title: bag.title,
      type: bag.type,
      partner: bag.type === 'sponsored' ? (bag.brief?.partner ?? '') : '',
      targetDate: bag.targetDate,
      noteCount: noteCountByBag.get(bag.id) ?? 0,
    }))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate)
      || Number(b.type === 'sponsored') - Number(a.type === 'sponsored')
      || a.id.localeCompare(b.id))
}

function buildSourceBagView(article, prepState, articles) {
  if (!article?.sourceBagId && !article?.sponsoredSnapshot) return null
  const bag = article.sourceBagId
    ? (prepState?.bags ?? []).find(b => b && b.id === article.sourceBagId) ?? null
    : null
  const resolvedBrief = resolveSponsoredBrief(article, prepState)
  if (bag) {
    const { status: linkedArticleStatus } = deriveLinkedArticleStatus(bag, articles)
    const notes = sortBagNotes((prepState?.notes ?? []).filter(n => n && n.bagId === bag.id))
    return {
      id: bag.id,
      title: bag.title,
      type: bag.type,
      brief: bag.type === 'sponsored' ? resolvedBrief : null,
      notes,
      linkedArticleStatus,
      exists: true,
    }
  }
  if (resolvedBrief) {
    return {
      id: article.sourceBagId ?? null,
      title: article.topic || resolvedBrief.partner || '',
      type: 'sponsored',
      brief: resolvedBrief,
      notes: [],
      linkedArticleStatus: null,
      exists: false,
    }
  }
  return {
    id: article.sourceBagId ?? null,
    title: article.topic || '',
    type: 'topic',
    brief: null,
    notes: [],
    linkedArticleStatus: null,
    exists: false,
  }
}

async function cleanupUnreferencedPrepAssets(store, prepStore, candidateImages) {
  if (!candidateImages?.length) return { ok: true, failed: [] }
  const [prepState, articleState] = await Promise.all([prepStore.read(), store.read()])
  if (store.problems.length || prepStore.problems.length) {
    return { ok: false, failed: candidateImages.map(img => ({ assetId: String(img?.assetId ?? '').toLowerCase(), ext: String(img?.ext ?? '').toLowerCase() })).filter(img => PREP_ASSET_UUID_RE.test(img.assetId) && PREP_ASSET_EXT_SET.has(img.ext)) }
  }
  const seen = new Set()
  const dir = resolve(store.root, 'prep-assets')
  const failed = []
  for (const img of candidateImages) {
    const assetId = typeof img?.assetId === 'string' ? img.assetId.toLowerCase() : ''
    const ext = typeof img?.ext === 'string' ? img.ext.toLowerCase() : ''
    if (!PREP_ASSET_UUID_RE.test(assetId) || !PREP_ASSET_EXT_SET.has(ext)) continue
    const key = `${assetId}.${ext}`
    if (seen.has(key)) continue
    seen.add(key)
    if (isPrepAssetReferenced(assetId, prepState, articleState.articles)) continue
    const target = resolve(dir, key)
    if (!target.startsWith(dir + sep)) continue
    try {
      await rm(target, { force: true, maxRetries: 5, retryDelay: 30 })
    } catch {
      failed.push({ assetId, ext })
    }
  }
  return { ok: failed.length === 0, failed }
}

function createTestJobStore(ttlMs, maxHistory) {
  const map = new WeakMap()
  const registry = store => {
    if (!map.has(store)) map.set(store, { jobs: new Map(), latestId: null })
    return map.get(store)
  }
  const prune = (store, nowMs = Date.now()) => {
    const reg = map.get(store)
    if (!reg) return 0
    let removed = 0
    const finished = []
    for (const [id, job] of reg.jobs) {
      if (job.status === 'running') continue
      if (job.finishedAt && nowMs - job.finishedAt > ttlMs) {
        reg.jobs.delete(id)
        if (reg.latestId === id) reg.latestId = null
        removed++
      } else {
        finished.push(job)
      }
    }
    if (finished.length > maxHistory) {
      finished.sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0))
      const excess = finished.length - maxHistory
      for (let i = 0; i < excess; i++) {
        const target = finished[i]
        reg.jobs.delete(target.jobId)
        if (reg.latestId === target.jobId) reg.latestId = null
        removed++
      }
    }
    return removed
  }
  const findRunning = (store, { prune: shouldPrune = true } = {}) => {
    if (shouldPrune) prune(store)
    for (const job of registry(store).jobs.values()) {
      if (job.status === 'running') return job
    }
    return null
  }
  const activeSummary = store => {
    prune(store)
    const running = findRunning(store, { prune: false })
    if (running) return publicTestJob(running)
    const reg = registry(store)
    const latest = reg.latestId ? reg.jobs.get(reg.latestId) : null
    return latest && !latest.consumed && latest.status === 'succeeded' ? publicTestJob(latest) : null
  }
  const markConsumed = (store, draftToken) => {
    if (!draftToken) return
    const reg = map.get(store)
    if (!reg) return
    for (const job of reg.jobs.values()) {
      if (job.result?.draftToken === draftToken) job.consumed = true
    }
  }
  return { registry, prune, findRunning, activeSummary, markConsumed }
}

const imageJobs = new WeakMap()
const coverJobs = new WeakMap()
const diagramJobs = new WeakMap()
const deriveJobs = new WeakMap()
const xhsJobs = new WeakMap()
const draftJobs = new WeakMap()
const newspicJobs = new WeakMap()
const wechatMediaCaches = new WeakMap()
const DRAFT_JOB_TTL_MS = 15 * 60 * 1000
const MAX_WECHAT_MEDIA_CACHE = 600

function wechatMediaCacheStore(store) {
  if (!wechatMediaCaches.has(store)) {
    wechatMediaCaches.set(store, new JsonStore(store.root, {
      file: 'wechat-media-cache.json',
      empty: { entries: {} },
    }))
  }
  return wechatMediaCaches.get(store)
}

function buildLocalArticleImageMap(article) {
  const map = new Map()
  for (const diagram of article?.inlineDiagrams ?? []) {
    if (diagram?.publicUrl && diagram?.assetId) map.set(diagram.publicUrl, diagram.assetId)
    for (const ver of diagram?.versions ?? []) {
      if (ver?.publicUrl && ver?.assetId) map.set(ver.publicUrl, ver.assetId)
    }
  }
  return map
}

export const COVER_STYLE_TEST_JOB_TTL_MS = 30 * 60 * 1000
export const MAX_COVER_STYLE_TEST_JOB_HISTORY = 20
export const INLINE_STYLE_TEST_JOB_TTL_MS = 30 * 60 * 1000
export const MAX_INLINE_STYLE_TEST_JOB_HISTORY = 20

const coverTestStore = createTestJobStore(COVER_STYLE_TEST_JOB_TTL_MS, MAX_COVER_STYLE_TEST_JOB_HISTORY)
const inlineTestStore = createTestJobStore(INLINE_STYLE_TEST_JOB_TTL_MS, MAX_INLINE_STYLE_TEST_JOB_HISTORY)

const testJobRegistry = store => coverTestStore.registry(store)
export const pruneCoverStyleTestJobs = (store, nowMs = Date.now()) => coverTestStore.prune(store, nowMs)
const findRunningTestJob = (store, opts) => coverTestStore.findRunning(store, opts)
const activeTestJobForSummary = store => coverTestStore.activeSummary(store)

const inlineTestJobRegistry = store => inlineTestStore.registry(store)
export const pruneInlineStyleTestJobs = (store, nowMs = Date.now()) => inlineTestStore.prune(store, nowMs)
const findRunningInlineTestJob = (store, opts) => inlineTestStore.findRunning(store, opts)
const activeInlineTestJobForSummary = store => inlineTestStore.activeSummary(store)

function publicTestJob(job) {
  if (!job) return null
  return {
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

function withCoverStylePreviewUrl(style) {
  if (!style || style.source !== 'custom') return style
  return {
    ...style,
    previewUrl: style.previewFile
      ? `dsh-xiaoyue-write-flow/cover-styles/preview?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
  }
}

function withInlineStylePreviewUrl(style) {
  if (!style || style.source !== 'custom') return style
  return {
    ...style,
    previewUrl: style.previewFile
      ? `dsh-xiaoyue-write-flow/inline-styles/preview?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
    styleReferenceUrl: style.styleReferenceFile || style.hasStyleReference
      ? `dsh-xiaoyue-write-flow/inline-styles/style-ref?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
  }
}

function deriveJobSet(store) {
  if (!deriveJobs.has(store)) deriveJobs.set(store, new Set())
  return deriveJobs.get(store)
}

function hasDeriveJob(store, articleId) {
  const prefix = `${articleId}:`
  for (const key of deriveJobSet(store)) {
    if (key.startsWith(prefix)) return true
  }
  return false
}

function coverAssetEntries(article) {
  const entries = []
  for (const run of coverRuns(article)) {
    const format = run?.format ?? 'png'
    for (const image of run?.images ?? []) {
      if (image?.id) entries.push({ id: image.id, format })
    }
  }
  if (article?.cover?.id) {
    entries.push({ id: article.cover.id, format: article.cover.format ?? 'png' })
  }
  return entries
}

function articlePrepAssetRefs(article) {
  const refs = []
  const blockSets = [article?.blocks, ...(article?.history ?? []).map(entry => entry?.blocks)]
  for (const blocks of blockSets) {
    for (const block of blocks ?? []) {
      if (block?.text) refs.push(...extractPrepAssetRefs(block.text))
      if (block?.prev) refs.push(...extractPrepAssetRefs(block.prev))
    }
  }
  return refs
}

function normalizePendingAssetItem(item) {
  if (!item || typeof item !== 'object') return null
  if (item.kind === 'cover') {
    const id = typeof item.id === 'string' ? item.id.toLowerCase() : ''
    const format = item.format === 'jpeg' ? 'jpeg' : item.format === 'png' ? 'png' : ''
    if (!/^[a-f0-9-]{36}$/.test(id) || !format) return null
    return { kind: 'cover', id, format }
  }
  if (item.kind === 'inline-image') {
    const assetId = typeof item.assetId === 'string' ? item.assetId.toLowerCase() : ''
    if (!/^[a-f0-9-]{36}$/.test(assetId)) return null
    return { kind: 'inline-image', assetId, format: 'png' }
  }
  if (item.kind === 'prep-asset') {
    const assetId = typeof item.assetId === 'string' ? item.assetId.toLowerCase() : ''
    const ext = typeof item.ext === 'string' ? item.ext.toLowerCase() : ''
    if (!PREP_ASSET_UUID_RE.test(assetId) || !PREP_ASSET_EXT_SET.has(ext)) return null
    return { kind: 'prep-asset', assetId, ext }
  }
  return null
}

function pendingAssetKey(item) {
  if (item.kind === 'cover') return `cover:${item.id}.${item.format}`
  if (item.kind === 'inline-image') return `inline-image:${item.assetId}.${item.format}`
  return `prep-asset:${item.assetId}.${item.ext}`
}

function mergePendingAssets(existing, additions) {
  const seen = new Set()
  const out = []
  for (const raw of [...(Array.isArray(existing) ? existing : []), ...(additions ?? [])]) {
    const item = normalizePendingAssetItem(raw)
    if (!item) continue
    const key = pendingAssetKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

async function flushPendingAssetCleanup(store, prepStore) {
  const state = await store.read()
  const queue = mergePendingAssets(state.pendingAssetCleanup)
  if (!queue.length) return { ok: true, remaining: [], blockedByStorageProblems: false, storageProblems: [] }
  if (store.problems.length) {
    return {
      ok: false,
      remaining: queue,
      blockedByStorageProblems: true,
      storageProblems: store.problems.map(p => p.message),
    }
  }

  const remainingCoverKeys = new Set(
    state.articles.flatMap(a => coverAssetEntries(a).map(item => `${item.id}.${item.format}`)),
  )
  const remainingDiagramIds = new Set(
    state.articles.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams).map(item => item.assetId)),
  )

  const coversToRemove = []
  const diagramsToRemove = []
  const prepToRemove = []
  for (const item of queue) {
    if (item.kind === 'cover') {
      if (!remainingCoverKeys.has(`${item.id}.${item.format}`)) coversToRemove.push(item)
    } else if (item.kind === 'inline-image') {
      if (!remainingDiagramIds.has(item.assetId)) diagramsToRemove.push(item)
    } else if (item.kind === 'prep-asset') {
      prepToRemove.push(item)
    }
  }

  const [coverResult, diagramResult, prepResult] = await Promise.all([
    coversToRemove.length ? removeCoverFiles(store.root, coversToRemove) : Promise.resolve({ ok: true, failed: [] }),
    diagramsToRemove.length ? removeInlineImageFiles(store.root, diagramsToRemove) : Promise.resolve({ ok: true, failed: [] }),
    prepToRemove.length && prepStore
      ? cleanupUnreferencedPrepAssets(store, prepStore, prepToRemove)
      : Promise.resolve({ ok: true, failed: [] }),
  ])

  const attemptedKeys = new Set(queue.map(pendingAssetKey))
  const stillFailedKeys = new Set([
    ...coverResult.failed.map(item => pendingAssetKey({ kind: 'cover', id: item.id, format: item.format })),
    ...diagramResult.failed.map(item => pendingAssetKey({ kind: 'inline-image', assetId: item.assetId, format: 'png' })),
    ...prepResult.failed.map(item => pendingAssetKey({ kind: 'prep-asset', assetId: item.assetId, ext: item.ext })),
  ])

  const remaining = await store.update(latest => {
    const current = mergePendingAssets(latest.pendingAssetCleanup)
    const next = current.filter(item => {
      const key = pendingAssetKey(item)
      return !attemptedKeys.has(key) || stillFailedKeys.has(key)
    })
    if (next.length) latest.pendingAssetCleanup = next
    else delete latest.pendingAssetCleanup
    return next
  })

  const storageProblems = [...store.problems, ...(prepStore?.problems ?? [])].map(p => p.message)
  const blockedByStorageProblems = Boolean(prepToRemove.length && prepStore?.problems?.length)
  return { ok: remaining.length === 0, remaining, blockedByStorageProblems, storageProblems }
}

function xhsJobMap(store) {
  if (!xhsJobs.has(store)) xhsJobs.set(store, new Map())
  return xhsJobs.get(store)
}

function coverJobMap(store) {
  if (!coverJobs.has(store)) coverJobs.set(store, new Map())
  return coverJobs.get(store)
}

function draftJobMap(store) {
  if (!draftJobs.has(store)) draftJobs.set(store, new Map())
  return draftJobs.get(store)
}

function newspicJobMap(store) {
  if (!newspicJobs.has(store)) newspicJobs.set(store, new Map())
  return newspicJobs.get(store)
}

function shortDraftImageLabel(url, index) {
  const fallback = `素材 ${String(index + 1).padStart(2, '0')}`
  try {
    const parsed = new URL(String(url || '').replace(/&amp;/g, '&'))
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
    const decoded = decodeURIComponent(segment).trim()
    if (!decoded) return fallback
    return decoded.length > 28 ? `${decoded.slice(0, 14)}…${decoded.slice(-10)}` : decoded
  } catch {
    return fallback
  }
}

function publicDraftJob(job) {
  if (!job) return null
  return {
    id: job.id,
    ...(job.kind ? { kind: job.kind } : {}),
    ...(job.runId ? { runId: job.runId } : {}),
    ...(job.kind === 'newspic' ? {
      textOnly: Boolean(job.textOnly),
      reusedCount: Number(job.reusedCount) || 0,
      reusedMediaExpired: Boolean(job.reusedMediaExpired),
    } : {}),
    status: job.status,
    stage: job.stage,
    failedStage: job.failedStage ?? null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    updatedAt: job.updatedAt,
    cover: {
      status: job.cover?.status ?? 'pending',
      usingPlaceholder: Boolean(job.cover?.usingPlaceholder),
      bytes: job.cover?.bytes ?? null,
      error: job.cover?.error ?? null,
    },
    totalImages: Array.isArray(job.images) ? job.images.length : 0,
    images: Array.isArray(job.images)
      ? job.images.map(item => ({
        index: item.index,
        url: item.url,
        label: item.label,
        status: item.status,
        format: item.format ?? null,
        originalBytes: item.originalBytes ?? null,
        finalBytes: item.finalBytes ?? null,
        compressed: Boolean(item.compressed),
        cached: Boolean(item.cached),
        ...(item.reused !== undefined ? { reused: Boolean(item.reused) } : {}),
        attempt: Number(item.attempt) || 1,
        maxAttempts: Number(item.maxAttempts) || 1,
        retried: Boolean(item.retried),
        error: item.error ?? null,
      }))
      : [],
    mediaId: job.mediaId ?? null,
    updated: Boolean(job.updated),
    accountId: job.accountId ?? null,
    accountName: job.accountName ?? '',
    warnings: Array.isArray(job.warnings) ? [...job.warnings] : [],
    error: job.error ?? null,
    errcode: job.errcode ?? null,
    remote: Boolean(job.remote),
    host: job.host ?? null,
  }
}

function activeDraftJob(store, articleId, ownerId = null) {
  const map = draftJobMap(store)
  const local = map.get(articleId)
  if (local) {
    if (local.status !== 'running' && local.finishedAt && Date.now() - local.finishedAt > DRAFT_JOB_TTL_MS) {
      map.delete(articleId)
    } else {
      return publicDraftJob(local)
    }
  }
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'draft', ownerId)
  if (!remote) return null
  return {
    id: remote.jobId,
    status: 'running',
    stage: 'images',
    failedStage: null,
    startedAt: Number(remote.startedAt) || Date.now(),
    finishedAt: null,
    updatedAt: Date.now(),
    cover: { status: 'pending', usingPlaceholder: false, bytes: null, error: null },
    totalImages: 0,
    images: [],
    mediaId: null,
    accountId: remote.accountId ?? null,
    accountName: '',
    warnings: [],
    error: null,
    errcode: null,
    remote: true,
    host: remote.host || 'other',
  }
}

function isDraftJobRunning(store, articleId, ownerId = null) {
  return activeDraftJob(store, articleId, ownerId)?.status === 'running'
}

function activeNewspicJob(store, articleId, ownerId = null) {
  const map = newspicJobMap(store)
  const local = map.get(articleId)
  if (local) {
    if (local.status !== 'running' && local.finishedAt && Date.now() - local.finishedAt > DRAFT_JOB_TTL_MS) {
      map.delete(articleId)
    } else {
      return publicDraftJob(local)
    }
  }
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'newspic', ownerId)
  if (!remote) return null
  return {
    id: remote.jobId,
    kind: 'newspic',
    runId: remote.runId ?? null,
    status: 'running',
    stage: 'images',
    failedStage: null,
    startedAt: Number(remote.startedAt) || Date.now(),
    finishedAt: null,
    updatedAt: Date.now(),
    cover: { status: 'done', usingPlaceholder: false, bytes: null, error: null },
    totalImages: 0,
    images: [],
    mediaId: null,
    accountId: remote.accountId ?? null,
    accountName: '',
    warnings: [],
    error: null,
    errcode: null,
    remote: true,
    host: remote.host || 'other',
  }
}

function isNewspicJobRunning(store, articleId, ownerId = null) {
  return activeNewspicJob(store, articleId, ownerId)?.status === 'running'
}

async function parseNewspicZipPayload(zipBuffer) {
  const entries = await readZipEntries(zipBuffer, {
    maxEntries: MAX_NEWSPIC_IMAGES + 4,
    maxFileBytes: 16 * 1024 * 1024,
    maxTotalBytes: 60 * 1024 * 1024,
  })
  const manifestBytes = entries.get('manifest.json')
  if (!manifestBytes) {
    throw Object.assign(new Error('贴图上传包缺少 manifest.json。'), { status: 400 })
  }
  let manifest
  try {
    manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8'))
  } catch {
    throw Object.assign(new Error('贴图上传包的 manifest.json 无效。'), { status: 400 })
  }
  const cards = Array.isArray(manifest?.cards) ? manifest.cards : []
  if (!cards.length) {
    throw Object.assign(new Error('贴图上传包没有卡片图片。'), { status: 400 })
  }
  if (cards.length > MAX_NEWSPIC_IMAGES) {
    throw Object.assign(new Error(`公众号贴图最多支持 ${MAX_NEWSPIC_IMAGES} 张图片，当前有 ${cards.length} 张。`), { status: 400 })
  }
  const images = cards.map((card, idx) => {
    const label = typeof card?.label === 'string' && card.label.trim()
      ? card.label.trim().slice(0, 40)
      : `卡片 ${String(idx + 1).padStart(2, '0')}`
    const cardKey = typeof card?.cardKey === 'string' ? card.cardKey.trim().slice(0, 96) : ''
    const reuseMediaId = typeof card?.reuseMediaId === 'string' ? card.reuseMediaId.trim() : ''
    if (reuseMediaId) {
      const format = typeof card?.format === 'string' && card.format.trim() ? card.format.trim().slice(0, 12) : null
      const finalBytes = Number.isFinite(Number(card?.finalBytes)) && Number(card.finalBytes) > 0
        ? Math.round(Number(card.finalBytes))
        : null
      return {
        reused: true,
        mediaId: reuseMediaId,
        cardKey,
        label,
        format,
        finalBytes,
        compressed: Boolean(card?.compressed),
      }
    }
    const file = typeof card?.file === 'string' ? card.file.trim() : ''
    const data = file ? entries.get(file) : null
    if (!data || !data.length) {
      throw Object.assign(new Error(`贴图上传包缺少第 ${idx + 1} 张卡片图片（${file || '未命名'}）。`), { status: 400 })
    }
    return { buffer: Buffer.from(data), label, cardKey }
  })
  return {
    id: typeof manifest.id === 'string' ? manifest.id.trim() : '',
    runId: typeof manifest.runId === 'string' ? manifest.runId.trim() : '',
    title: typeof manifest.title === 'string' ? manifest.title.trim() : '',
    content: typeof manifest.content === 'string' ? manifest.content.trim() : '',
    forceNew: Boolean(manifest.forceNew),
    warnings: Array.isArray(manifest.warnings)
      ? manifest.warnings.filter(w => typeof w === 'string' && w.trim()).map(w => w.trim()).slice(0, 10)
      : [],
    images,
  }
}

async function startWechatNewspicJob(deps, {
  article,
  runId = '',
  title = '',
  content = '',
  images = [],
  settings,
  accountId = '',
  existingMediaId = null,
  clientWarnings = [],
}) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const map = newspicJobMap(store)
  const existing = map.get(article.id)
  if (existing?.status === 'running') return existing
  const remote = readActiveJobLeaseSync(store?.root, article.id, 'newspic', ownerId)
  if (remote) {
    throw Object.assign(new Error(busyLeaseMessage(remote, '推送公众号贴图')), { status: 409 })
  }
  const appId = settings.mp?.appId
  const appSecret = settings.mp?.appSecret
  if (!appId || !appSecret) {
    throw Object.assign(new Error('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret。'), { status: 400 })
  }
  if (!Array.isArray(images) || !images.length) {
    throw Object.assign(new Error('贴图至少需要 1 张卡片图片。'), { status: 400 })
  }
  if (images.length > MAX_NEWSPIC_IMAGES) {
    throw Object.assign(new Error(`公众号贴图最多支持 ${MAX_NEWSPIC_IMAGES} 张图片，当前有 ${images.length} 张。`), { status: 400 })
  }

  const cleanRunId = typeof runId === 'string' ? runId.trim() : ''
  const jobId = randomUUID()
  const now = Date.now()
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, article.id, 'newspic', {
      ownerId,
      host: hostLabel,
      label: '推送公众号贴图',
      kind: 'newspic',
      jobId,
    })
    : null

  const cacheStore = store?.root ? wechatMediaCacheStore(store) : null
  const cachePrefix = `${appId}\u0000`
  const localCacheMap = new Map()
  if (cacheStore) {
    try {
      const persisted = await cacheStore.read()
      const entries = persisted?.entries && typeof persisted.entries === 'object' ? persisted.entries : {}
      for (const [key, value] of Object.entries(entries)) {
        if (key.startsWith(cachePrefix) && value?.mediaId) {
          localCacheMap.set(key.slice(cachePrefix.length), value)
        }
      }
    } catch {
      // 缓存损坏时忽略，照常走实时上传
    }
  }
  const pendingCacheWrites = new Map()
  const pendingCacheDeletes = new Set()
  const uploadedMaterialCache = {
    get: key => localCacheMap.get(key) ?? null,
    set: (key, entry) => {
      const record = { ...entry, updatedAt: Date.now() }
      localCacheMap.set(key, record)
      pendingCacheDeletes.delete(key)
      pendingCacheWrites.set(key, record)
    },
    delete: key => {
      localCacheMap.delete(key)
      pendingCacheWrites.delete(key)
      pendingCacheDeletes.add(key)
    },
  }

  const textOnly = images.every(item => item.reused && item.mediaId)
  const reusedCount = images.filter(item => item.reused && item.mediaId).length

  const job = {
    id: jobId,
    kind: 'newspic',
    runId: cleanRunId || null,
    accountId: accountId || null,
    accountName: settings.mp?.name || '',
    textOnly,
    reusedCount,
    reusedMediaExpired: false,
    status: 'running',
    stage: 'auth',
    failedStage: null,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
    cover: {
      status: 'done',
      usingPlaceholder: false,
      bytes: images[0]?.buffer?.length ?? images[0]?.finalBytes ?? null,
      error: null,
    },
    images: images.map((item, index) => ({
      index,
      url: '',
      label: item.label || `卡片 ${String(index + 1).padStart(2, '0')}`,
      status: item.reused && item.mediaId ? 'done' : 'pending',
      format: item.format ?? null,
      originalBytes: item.buffer?.length ?? item.finalBytes ?? null,
      finalBytes: item.finalBytes ?? null,
      compressed: Boolean(item.compressed),
      cached: Boolean(item.reused && item.mediaId),
      reused: Boolean(item.reused && item.mediaId),
      attempt: 1,
      maxAttempts: 1,
      retried: false,
      error: null,
    })),
    mediaId: null,
    updated: false,
    warnings: [...clientWarnings],
    error: null,
    errcode: null,
  }
  map.set(article.id, job)

  const onProgress = event => {
    if (!event || typeof event !== 'object') return
    job.updatedAt = Date.now()
    if (event.type === 'stage' && typeof event.stage === 'string') {
      job.stage = event.stage
    } else if (event.type === 'image' && Number.isInteger(event.index) && job.images[event.index]) {
      const target = job.images[event.index]
      if (event.status) target.status = event.status
      if (event.label) target.label = event.label
      if (event.format !== undefined) target.format = event.format
      if (event.originalBytes !== undefined) target.originalBytes = event.originalBytes
      if (event.finalBytes !== undefined) target.finalBytes = event.finalBytes
      if (event.compressed !== undefined) target.compressed = Boolean(event.compressed)
      if (event.cached !== undefined) target.cached = Boolean(event.cached)
      if (event.reused !== undefined) target.reused = Boolean(event.reused)
      if (event.attempt !== undefined) target.attempt = Number(event.attempt) || 1
      if (event.maxAttempts !== undefined) target.maxAttempts = Number(event.maxAttempts) || 1
      if (event.retried !== undefined) target.retried = Boolean(event.retried)
      if (event.error !== undefined) target.error = event.error
      else if (event.status === 'done') target.error = null
    }
  }

  const flushCache = async () => {
    if (!cacheStore || (!pendingCacheWrites.size && !pendingCacheDeletes.size)) return
    const writeSnapshot = new Map(pendingCacheWrites)
    const deleteSnapshot = new Set(pendingCacheDeletes)
    pendingCacheWrites.clear()
    pendingCacheDeletes.clear()
    await cacheStore.update(state => {
      const entries = state.entries && typeof state.entries === 'object' ? { ...state.entries } : {}
      for (const key of deleteSnapshot) {
        delete entries[`${cachePrefix}${key}`]
      }
      for (const [key, record] of writeSnapshot) {
        entries[`${cachePrefix}${key}`] = record
      }
      const pairs = Object.entries(entries)
      if (pairs.length > MAX_WECHAT_MEDIA_CACHE) {
        pairs.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
        state.entries = Object.fromEntries(pairs.slice(0, MAX_WECHAT_MEDIA_CACHE))
      } else {
        state.entries = entries
      }
    }).catch(() => {})
  }

  void pushWechatNewspicDraft({
    article,
    title,
    content,
    images,
    settings,
    fetchImpl,
    uploadedMaterialCache,
    existingMediaId,
    onProgress,
  }).then(async result => {
    await flushCache()
    await recordXhsNewspicPush(store, {
      id: article.id,
      runId: cleanRunId,
      mediaId: result.mediaId,
      appId,
      pushedAt: new Date().toISOString(),
      cards: result.cardReceipts,
    }).catch(() => {})
    const finishedAt = Date.now()
    job.status = 'succeeded'
    job.stage = 'done'
    job.finishedAt = finishedAt
    job.updatedAt = finishedAt
    job.mediaId = result.mediaId
    job.updated = Boolean(result.updated)
    job.warnings = [...clientWarnings, ...(Array.isArray(result.warnings) ? result.warnings : [])]
  }).catch(async err => {
    await flushCache()
    if (err?.code === 'NEWSPIC_REUSED_MEDIA_EXPIRED') {
      job.reusedMediaExpired = true
      await clearXhsNewspicCardReceipts(store, { id: article.id, runId: cleanRunId }).catch(() => {})
    }
    const finishedAt = Date.now()
    job.status = 'failed'
    job.failedStage = job.stage
    job.finishedAt = finishedAt
    job.updatedAt = finishedAt
    job.error = err?.message || '推送公众号贴图草稿失败'
    job.errcode = err?.errcode ?? null
  }).finally(() => {
    leaseHandle?.release()
  })

  return job
}

async function startWechatDraftJob(deps, { article, html, settings, cover = null, existingMediaId = null, accountId = '' }) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const map = draftJobMap(store)
  const existing = map.get(article.id)
  if (existing?.status === 'running') return existing
  const remote = readActiveJobLeaseSync(store?.root, article.id, 'draft', ownerId)
  if (remote) {
    throw Object.assign(new Error(busyLeaseMessage(remote, '推送公众号草稿箱')), { status: 409 })
  }
  const appId = settings.mp?.appId
  const appSecret = settings.mp?.appSecret
  if (!appId || !appSecret) {
    throw Object.assign(new Error('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret。'), { status: 400 })
  }
  const content = String(html ?? '').trim()
  if (!content || content.length > 1_000_000) {
    throw Object.assign(new Error('正文内容是空的或者太大，先回到排版预览再推送。'), { status: 400 })
  }

  const urls = contentImageUrls(content)
  const jobId = randomUUID()
  const now = Date.now()
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, article.id, 'draft', {
      ownerId,
      host: hostLabel,
      label: '推送公众号草稿箱',
      kind: 'draft',
      jobId,
    })
    : null

  const cacheStore = store?.root ? wechatMediaCacheStore(store) : null
  const cachePrefix = `${appId}\u0000`
  const localCacheMap = new Map()
  if (cacheStore) {
    try {
      const persisted = await cacheStore.read()
      const entries = persisted?.entries && typeof persisted.entries === 'object' ? persisted.entries : {}
      for (const [key, value] of Object.entries(entries)) {
        if (key.startsWith(cachePrefix) && value?.url) {
          localCacheMap.set(key.slice(cachePrefix.length), value)
        }
      }
    } catch {
      // 缓存损坏时忽略，照常走实时上传
    }
  }
  const pendingCacheWrites = new Map()
  const uploadedCache = {
    get: url => localCacheMap.get(url) ?? null,
    set: (url, entry) => {
      const record = { ...entry, updatedAt: Date.now() }
      localCacheMap.set(url, record)
      pendingCacheWrites.set(url, record)
    },
  }
  const localImageMap = buildLocalArticleImageMap(article)
  const resolveLocalImage = store?.root && localImageMap.size
    ? async url => {
      const assetId = localImageMap.get(url)
      if (!assetId) return null
      try {
        return await readInlineImage(store.root, assetId)
      } catch {
        return null
      }
    }
    : null

  const job = {
    id: jobId,
    accountId: accountId || null,
    accountName: settings.mp?.name || '',
    status: 'running',
    stage: 'auth',
    failedStage: null,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
    cover: {
      status: 'pending',
      usingPlaceholder: !cover,
      bytes: cover?.buffer?.length ?? null,
      error: null,
    },
    images: urls.map((url, index) => ({
      index,
      url,
      label: shortDraftImageLabel(url, index),
      status: 'pending',
      format: null,
      originalBytes: null,
      finalBytes: null,
      compressed: false,
      cached: false,
      attempt: 1,
      maxAttempts: 1,
      retried: false,
      error: null,
    })),
    mediaId: null,
    updated: false,
    warnings: [],
    error: null,
    errcode: null,
  }
  map.set(article.id, job)

  const onProgress = event => {
    if (!event || typeof event !== 'object') return
    job.updatedAt = Date.now()
    if (event.type === 'stage' && typeof event.stage === 'string') {
      job.stage = event.stage
    } else if (event.type === 'cover') {
      job.cover = {
        status: event.status ?? job.cover.status,
        usingPlaceholder: Boolean(event.usingPlaceholder),
        bytes: event.bytes ?? job.cover.bytes,
        error: event.error ?? null,
      }
    } else if (event.type === 'image' && Number.isInteger(event.index) && job.images[event.index]) {
      const target = job.images[event.index]
      if (event.status) target.status = event.status
      if (event.format !== undefined) target.format = event.format
      if (event.originalBytes !== undefined) target.originalBytes = event.originalBytes
      if (event.finalBytes !== undefined) target.finalBytes = event.finalBytes
      if (event.compressed !== undefined) target.compressed = Boolean(event.compressed)
      if (event.cached !== undefined) target.cached = Boolean(event.cached)
      if (event.reused !== undefined) target.reused = Boolean(event.reused)
      if (event.attempt !== undefined) target.attempt = Number(event.attempt) || 1
      if (event.maxAttempts !== undefined) target.maxAttempts = Number(event.maxAttempts) || 1
      if (event.retried !== undefined) target.retried = Boolean(event.retried)
      if (event.error !== undefined) target.error = event.error
      else if (event.status === 'done') target.error = null
    }
  }

  const flushCache = async () => {
    if (!cacheStore || !pendingCacheWrites.size) return
    const snapshot = new Map(pendingCacheWrites)
    pendingCacheWrites.clear()
    await cacheStore.update(state => {
      const entries = state.entries && typeof state.entries === 'object' ? { ...state.entries } : {}
      for (const [url, record] of snapshot) {
        entries[`${cachePrefix}${url}`] = record
      }
      const pairs = Object.entries(entries)
      if (pairs.length > MAX_WECHAT_MEDIA_CACHE) {
        pairs.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
        state.entries = Object.fromEntries(pairs.slice(0, MAX_WECHAT_MEDIA_CACHE))
      } else {
        state.entries = entries
      }
    }).catch(() => {})
  }

  void pushWechatDraft({
    article,
    html: content,
    settings,
    cover,
    fetchImpl,
    uploadedCache,
    resolveLocalImage,
    existingMediaId,
    onProgress,
  }).then(async result => {
    await flushCache()
    const finishedAt = Date.now()
    const warnings = Array.isArray(result.warnings) ? [...result.warnings] : []
    try {
      await store.update(state => {
        const current = state.articles.find(item => item.id === article.id)
        if (current) current.wechatDraftPushedAt = new Date(finishedAt).toISOString()
      })
    } catch {
      warnings.push('公众号草稿已成功推送，但本地未能记录推送状态。')
    }
    job.status = 'succeeded'
    job.stage = 'done'
    job.finishedAt = finishedAt
    job.updatedAt = finishedAt
    job.mediaId = result.mediaId
    job.updated = Boolean(result.updated)
    job.warnings = warnings
  }).catch(async err => {
    await flushCache()
    const finishedAt = Date.now()
    job.status = 'failed'
    job.failedStage = job.stage
    job.finishedAt = finishedAt
    job.updatedAt = finishedAt
    job.error = err?.message || '推送草稿箱失败'
    job.errcode = err?.errcode ?? null
  }).finally(() => {
    leaseHandle?.release()
  })

  return job
}

function createSelectionController({ isolateSelection = false, selectionFile = null } = {}) {
  if (!isolateSelection) return null
  let selectedId = null
  if (selectionFile) {
    try {
      const saved = JSON.parse(readFileSync(selectionFile, 'utf8'))
      if (typeof saved?.currentId === 'string' && saved.currentId.trim()) selectedId = saved.currentId.trim()
    } catch {}
  }
  const persist = () => {
    if (!selectionFile) return
    try {
      mkdirSync(dirname(selectionFile), { recursive: true })
      writeFileSync(selectionFile, JSON.stringify({ currentId: selectedId }), 'utf8')
    } catch {}
  }
  return {
    get(state) {
      if (selectedId && state.articles.some(a => a.id === selectedId && !a.archivedAt)) return selectedId
      return state.currentId ?? null
    },
    set(id) {
      selectedId = typeof id === 'string' && id.trim() ? id.trim() : null
      persist()
    },
    clearIf(id) {
      if (selectedId === id) {
        selectedId = null
        persist()
      }
    },
  }
}

function activeCoverJob(store, articleId, ownerId = null) {
  const local = coverJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'cover', ownerId)
  if (!remote) return null
  return { id: remote.jobId, stage: 'generating', count: 1, index: 1, remote: true, host: remote.host }
}

function activeDiagramJob(store, articleId, ownerId = null) {
  const local = diagramJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'diagram', ownerId)
  if (!remote) return null
  return { kind: remote.kind || 'generate', stage: 'generating', diagramId: remote.jobId, remote: true, host: remote.host }
}

function activeImageJob(store, articleId, ownerId = null) {
  const local = imageJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'image', ownerId)
  if (!remote) return null
  return { total: 1, done: 0, remote: true, host: remote.host }
}

const COLLAB_XHS_JOB_TTL_MS = 6 * 60 * 1000

function activeCollabXhsJob(article) {
  const job = article?.xhsCollabJob
  if (!job || typeof job !== 'object') return null
  const updatedAt = Number(job.updatedAt) || 0
  if (!updatedAt || Date.now() - updatedAt > COLLAB_XHS_JOB_TTL_MS) return null
  return {
    stage: job.stage || 'designing',
    runId: job.runId || '',
    totalCards: Number(job.totalCards) || 0,
    completedCards: Array.isArray(job.completedCards) ? job.completedCards : [],
    activeCardIndex: Number.isInteger(job.activeCardIndex) ? job.activeCardIndex : 0,
    activeCardIndices: Array.isArray(job.activeCardIndices) ? job.activeCardIndices : [],
    message: String(job.message || ''),
    collab: true,
  }
}

function activeXhsJob(store, articleId, ownerId = null) {
  const local = xhsJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'xhs', ownerId)
  if (!remote) return null
  return { stage: 'planning', totalCards: 0, completedCards: [], activeCardIndex: 0, message: busyLeaseMessage(remote, '小红书图文生成'), remote: true, host: remote.host }
}

function startCover(deps, article, apiKey, options) {
  const { store, ctx, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = coverJobMap(store)
  if (jobs.has(article.id)) return
  const title = article.title
  const markdown = toMarkdown(article)
  const { customStyle = null, runtimeReferenceImage = null, referenceKind = null, baseUrl = '', compat = null, prebuiltPrompt = null, ...persisted } = options
  const cleanPrebuilt = typeof prebuiltPrompt === 'string' && prebuiltPrompt.trim() ? prebuiltPrompt.trim() : null
  const { count, style } = persisted
  const record = {
    id: randomUUID(), title, ...persisted, createdAt: new Date().toISOString(),
    images: [], errors: [], status: 'running',
  }
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, article.id, 'cover', { ownerId, host: hostLabel, label: '封面生成', kind: 'cover', jobId: record.id })
    : null
  const job = { id: record.id, stage: cleanPrebuilt ? 'generating' : 'prompt', count, index: 1 }
  jobs.set(article.id, job)
  const run = async () => {
    await store.update(() => {
      article.coverRuns ??= coverRuns(article)
      article.coverRuns.push(record)
      article.coverError = null
    })
    try {
      const prompt = cleanPrebuilt ?? await coverPrompt(ctx, title, markdown, style, persisted.persona, {
        hasReference: Boolean(persisted.referenceImage),
        referenceKind: referenceKind ?? (persisted.referenceImage ? 'portrait' : null),
        customStyle,
      })
      await store.update(() => { record.prompt = prompt })
      const effectiveReferenceImage = runtimeReferenceImage ?? persisted.referenceImage ?? null
      for (let index = 1; index <= count; index++) {
        Object.assign(job, { stage: 'generating', index })
        let id
        try {
          const image = await generateCoverImage(persisted.provider, prompt, { ...persisted, baseUrl, compat, referenceImage: effectiveReferenceImage, apiKey, storeRoot: store.root }, fetchImpl)
          job.stage = 'saving'
          id = await saveCover(store.root, image, persisted.format)
        } catch (err) {
          const isMinimaxTimeout = persisted.provider === 'minimax' && (err.code === 'MINIMAX_TIMEOUT' || err.name === 'TimeoutError')
          const message = isMinimaxTimeout
            ? (err.code === 'MINIMAX_TIMEOUT' ? err.message : 'MiniMax 封面生成已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。')
            : (err.name === 'TimeoutError' ? '封面生成超时，请重试。' : err.message)
          await store.update(() => { record.errors.push(`第 ${index} 张：${message}`) })
          if (err.nonRetryable || isMinimaxTimeout) break
          continue
        }
        await store.update(() => { record.images.push({ id }) })
      }
    } catch (err) {
      await store.update(() => { record.errors.push(err.message) })
    }
    await store.update(() => {
      record.status = !record.images.length ? 'failed' : record.errors.length ? 'partial' : 'succeeded'
      if (record.images.length) {
        article.cover = { ...persisted, id: record.images[0].id, title, prompt: record.prompt, createdAt: record.createdAt }
      }
      article.coverError = record.errors[0] ?? null
    })
  }
  const done = run().catch(() => { article.coverError = '保存封面状态失败，请重试。' }).finally(() => {
    jobs.delete(article.id)
    leaseHandle?.release()
  })
  return { record, done }
}

function diagramJobMap(store) {
  if (!diagramJobs.has(store)) diagramJobs.set(store, new Map())
  return diagramJobs.get(store)
}

function activeInlineArticle(state, id) {
  const article = mustFind(state, id)
  if (article.archivedAt) throw Object.assign(new Error('归档稿件不能操作插图，请先恢复。'), { status: 409 })
  return article
}

function inlineRecord(article, diagramId) {
  const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
  if (!diagram) throw Object.assign(new Error('这条插图建议不存在'), { status: 404 })
  return diagram
}


function inlineDiagramView(article, store, ownerId = null) {
  const job = activeDiagramJob(store, article.id, ownerId)
  return (article.inlineDiagrams ?? []).map(diagram => {
    const anchorIndex = article.blocks.findIndex(block => block.id === diagram.anchorId)
    const insertedIndex = article.blocks.findIndex(block => block.id === diagram.insertedBlockId && Boolean(diagram.publicUrl) && block.text.includes(diagram.publicUrl))
    let status = diagram.status
    if (status === 'generating' && (job?.kind !== 'generate' || job.diagramId !== diagram.id)) status = 'interrupted'
    if (status === 'inserted' && insertedIndex === -1) status = diagram.assetId ? 'generated' : 'suggested'
    return {
      ...diagram,
      status,
      anchorNumber: anchorIndex === -1 ? null : anchorIndex + 1,
      anchorExcerpt: anchorIndex === -1 ? null : article.blocks[anchorIndex].text.replace(/\s+/g, ' ').slice(0, 100),
      currentAnchorHash: anchorIndex === -1 ? null : sourceHash(article.blocks[anchorIndex].text),
      stale: anchorIndex !== -1 && sourceHash(article.blocks[anchorIndex].text) !== diagram.sourceHash,
      insertedBlockNumber: insertedIndex === -1 ? null : insertedIndex + 1,
      insertedBlockExists: insertedIndex !== -1,
    }
  })
}

function inlineError(err, action, provider = null) {
  if (provider === 'minimax' && (err.code === 'MINIMAX_TIMEOUT' || err.name === 'TimeoutError')) {
    return err.code === 'MINIMAX_TIMEOUT'
      ? err.message
      : `MiniMax ${action}已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。`
  }
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return `${action}超时，请重试。`
  return err.message || `${action}失败，请重试。`
}

function startInlineJob(deps, articleId, job, run) {
  const { store, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = diagramJobMap(store)
  if (jobs.has(articleId)) throw Object.assign(new Error('这篇稿件已有一项插图任务进行中。'), { status: 409 })
  const label = job.kind === 'generate' ? '插图生成' : job.kind === 'insert' ? '插图插入' : '正文插图分析'
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, articleId, 'diagram', {
      ownerId,
      host: hostLabel,
      label,
      kind: job.kind,
      jobId: job.diagramId || randomUUID(),
    })
    : null
  jobs.set(articleId, job)
  const execute = async () => {
    try {
      await run(job)
    } catch (err) {
      await store.update(state => {
        const article = state.articles.find(item => item.id === articleId)
        if (!article) return
        const message = inlineError(err, job.kind === 'generate' ? '插图生成' : job.kind === 'insert' ? '插图上传或插入' : '正文分析', job.provider)
        article.inlineMessage = { error: true, text: message, at: new Date().toISOString() }
        if (job.kind === 'generate') {
          const diagram = article.inlineDiagrams?.find(item => item.id === job.diagramId)
          if (diagram) {
            diagram.status = 'failed'
            diagram.error = message
          }
        }
      }).catch(() => {})
    } finally {
      jobs.delete(articleId)
      leaseHandle?.release()
    }
  }
  void execute()
}

function startInlineAnalysis(deps, articleId, blockId) {
  startInlineJob(deps, articleId, { kind: 'analyze', stage: 'analyzing', blockId }, async () => {
    const result = await analyzeInlineDiagrams(deps.ctx, deps.store, {
      id: articleId, blockId, skillsDir: join(deps.store.root, 'skills'),
    })
    await deps.store.update(state => {
      const article = state.articles.find(item => item.id === articleId)
      if (!article) return
      const text = result.stale ? '分析期间正文有改动，本次结果已丢弃，请重新分析。'
        : result.empty ? '暂时没有值得配图的位置。'
          : result.count ? `已更新 ${result.count} 条插图建议。` : '没有新增建议，已生成的图片和忽略项均已保留。'
      article.inlineMessage = { error: false, text, at: new Date().toISOString() }
    })
  })
}

function startInlineGeneration(deps, articleId, diagramId, style, styleName, settings) {
  const provider = settings.coverProvider
  const { model, apiKey, baseUrl, compat } = imageProviderConfig(settings, provider)
  startInlineJob(deps, articleId, { kind: 'generate', stage: 'generating', diagramId, provider, style }, async () => {
    const diagram = await deps.store.update(state => {
      const article = activeInlineArticle(state, articleId)
      const record = inlineRecord(article, diagramId)
      record.status = 'generating'
      record.error = null
      if (!record.assetId) {
        record.style = style
        record.styleName = styleName
        record.provider = provider
        record.model = model
      }
      article.inlineMessage = null
      return { kind: record.kind, title: record.title, brief: record.brief }
    })
    const image = await generateInlineImage(diagram, {
      style,
      provider,
      model,
      apiKey,
      baseUrl,
      compat,
      skillsDir: join(deps.store.root, 'skills'),
      storeRoot: deps.store.root,
    }, deps.fetchImpl)
    const assetId = await saveInlineImage(deps.store.root, image)
    let evicted = []
    try {
      evicted = await deps.store.update(state => {
        const article = activeInlineArticle(state, articleId)
        const record = inlineRecord(article, diagramId)
        const now = new Date().toISOString()
        const overflow = recordInlineDiagramVersion(record, { assetId, format: 'png', provider, model, style, styleName, generatedAt: now }, article.inlineDiagrams)
        record.status = 'generated'
        record.error = null
        delete record.publicUrl
        delete record.insertedBlockId
        article.inlineMessage = { error: false, text: '插图已生成，尚未上传图床，正文没有变化。', at: now }
        return overflow
      })
    } catch (err) {
      await removeInlineImages(deps.store.root, [{ assetId, format: 'png' }]).catch(() => {})
      throw err
    }
    if (evicted.length) await removeInlineImages(deps.store.root, evicted).catch(() => {})
  })
}

function startInlineInsertion(deps, articleId, diagramId, expectedAnchorHash, acceptStale, host) {
  startInlineJob(deps, articleId, { kind: 'insert', stage: 'uploading', diagramId }, async job => {
    const prepared = await deps.store.read().then(state => {
      const article = activeInlineArticle(state, articleId)
      const diagram = inlineRecord(article, diagramId)
      if (article.blocks.some(block => block.id === diagram.insertedBlockId && Boolean(diagram.publicUrl) && block.text.includes(diagram.publicUrl))) {
        return { article, diagram, existing: true }
      }
      const anchor = mustBlock(article, diagram.anchorId)
      const currentHash = sourceHash(anchor.text)
      if (currentHash !== expectedAnchorHash) throw Object.assign(new Error('目标段落已变化，请重新确认插入位置。'), { status: 409 })
      if (currentHash !== diagram.sourceHash && !acceptStale) throw Object.assign(new Error('段落已改动，请确认是否继续使用这张旧图。'), { status: 409 })
      return { article, diagram, existing: false }
    })
    if (!prepared.diagram.publicUrl && !prepared.existing) {
      const image = await readInlineImage(deps.store.root, prepared.diagram.assetId, prepared.diagram.format)
      const publicUrl = await uploadInlineImage(image, host, { articleId, assetId: prepared.diagram.assetId }, deps.fetchImpl)
      await deps.store.update(state => {
        const diagram = inlineRecord(activeInlineArticle(state, articleId), diagramId)
        if (diagram.assetId === prepared.diagram.assetId) {
          diagram.publicUrl = publicUrl
          const entry = diagram.history?.find(item => item?.assetId === prepared.diagram.assetId)
          if (entry) entry.publicUrl = publicUrl
        }
      })
      job.stage = 'inserting'
    }
    await deps.store.update(state => {
      const article = activeInlineArticle(state, articleId)
      const result = insertDiagramBlock(article, diagramId, { expectedAnchorHash, acceptStale })
      article.inlineMessage = {
        error: false,
        text: result.idempotent ? '这张插图已经在正文中，没有重复插入。' : '插图已插入正文，可以撤销后重新插入。',
        at: new Date().toISOString(),
      }
    })
  })
}

function imageJobMap(store) {
  if (!imageJobs.has(store)) imageJobs.set(store, new Map())
  return imageJobs.get(store)
}

function startImageImport(deps, article, urls) {
  if (!urls.length) return
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = imageJobMap(store)
  if (jobs.has(article.id)) return
  let leaseHandle = null
  if (store?.root) {
    try {
      leaseHandle = acquireJobLeaseSync(store.root, article.id, 'image', { ownerId, host: hostLabel, label: '飞书图片转存', kind: 'image' })
    } catch {
      return
    }
  }
  const progress = { total: urls.length, done: 0 }
  jobs.set(article.id, progress)
  const replacements = new Map()
  const run = async () => {
    const settings = await readSettings(store.root)
    let error
    try {
      error = await transferFeishuImages(urls, imageHost(settings), (url, result) => {
        progress.done++
        if (result) replacements.set(url, result)
      }, fetchImpl, { articleId: article.id })
    } catch (err) {
      error = err.message
    }
    await store.update(state => {
      const current = state.articles.find(item => item.id === article.id)
      if (!current) return
      // Apply URLs to the latest text so edits made during upload are preserved.
      const boundary = current.history.findLastIndex(entry => entry.reimportBefore)
      const recent = current.history.slice(boundary + 1)
      const blockSets = [current.blocks, ...recent.map(entry => entry.blocks)]
      for (const blocks of blockSets) {
        for (const block of blocks) {
          block.text = replaceFeishuImages(block.text, replacements)
          if (block.prev) block.prev = replaceFeishuImages(block.prev, replacements)
        }
      }
      const remaining = feishuImageUrls(current.blocks).length
      current.imageImport = remaining ? { error: error ?? '还有飞书图片待转存。', remaining } : null
    })
  }
  void run().catch(() => {
    article.imageImport = { error: '图片转存结果保存失败，请重试。' }
  }).finally(() => {
    jobs.delete(article.id)
    leaseHandle?.release()
  })
}

/**
 * 校验并归一化「写完自动生成」的意图；未勾选时返回 null。风格 ID 非法时直接拒绝请求。
 */
async function normalizeAutoGenerate(storeRoot, auto) {
  if (!auto || typeof auto !== 'object') return null
  const result = {}
  if (auto.cover) {
    const style = await resolveCoverStyle(storeRoot, auto.cover.style ?? 'classic')
    if (!style) throw Object.assign(new Error('封面风格不存在，请重新选择。'), { status: 400 })
    result.cover = { style: style.id, count: Math.min(Math.max(Number(auto.cover.count) || 1, 1), MAX_COVER_COUNT) }
  }
  if (auto.inline) {
    const style = await loadInlineStyle(auto.inline.style, join(storeRoot, 'skills'), { storeRoot })
    result.inline = { style: style.id }
  }
  return Object.keys(result).length ? result : null
}

/**
/** 轮询等写作管线跑完再放行；写作失败或超时则放弃自动配图，避免拿半成品去出图。 */
async function waitPipelineIdle(deps, articleId) {
  for (let i = 0; i < 1800; i++) {
    const article = mustFind(await deps.store.read(), articleId)
    if (article.archivedAt) return null
    if (deps.pipeline.job(articleId)) {
      await new Promise(resolve => setTimeout(resolve, 250))
      continue
    }
    // 从选题写时正文要等 draft 写完才有；等不到内容说明写作失败或超时，静默放弃。
    if (!article.title?.trim() || !article.blocks.length) return null
    return article
  }
  return null
}

/**
 * 新建文章时勾选「写完自动生成」后，等正文写作结束，按序补跑封面与插图。
 * 全程复用手动链路的既有函数与保护（lease、锚点校验、版本历史），失败只留提示，不影响已完成的写作。
 */
function startAutoGenerate(deps, articleId) {
  const run = async () => {
    // draft/titles 是异步启动的，先等写作结束，否则新建稿还是空壳会被误判跳过。
    const waited = await waitPipelineIdle(deps, articleId)
    if (!waited) return
    const settings = await readSettings(deps.store.root)
    const article = waited
    // 自动链共用封面/插图两套 lease：别的任务在跑时静默跳过，不抢占也不报错。
    if (readActiveJobLeaseSync(deps.store.root, articleId, 'cover', deps.ownerId) ||
        readActiveJobLeaseSync(deps.store.root, articleId, 'diagram', deps.ownerId)) return
    const authed = await hasImageProviderAuth(deps.store.root, settings, settings.coverProvider)
    if (!authed) {
      const meta = providerMeta(settings.coverProvider)
      await deps.store.update(state => {
        const current = state.articles.find(item => item.id === articleId)
        if (!current) return
        current.autoGenerate = null
        current.notice = {
          error: true,
          text: `未配置可用的生图服务，已跳过自动配图：${meta.missingKeyError}`,
          at: new Date().toISOString(),
        }
        touch(current)
      })
      return
    }
    if (article.autoGenerate?.cover) {
      const { style, count = 1 } = article.autoGenerate.cover
      const resolved = await resolveCoverStyle(deps.store.root, style)
      if (resolved) {
        const provider = settings.coverProvider
        const meta = providerMeta(provider)
        const { apiKey, model, baseUrl, compat } = imageProviderConfig(settings, provider)
        const { referenceImage: resolvedRef, referenceKind } = await resolveCoverReferenceImage(deps.store.root, resolved, settings, provider)
        const started = startCover(deps, article, apiKey, {
          style: resolved.id,
          styleName: resolved.name,
          resolution: meta.fixedResolution ? null : '2K',
          count: Math.min(Math.max(Number(count) || 1, 1), MAX_COVER_COUNT),
          format: 'png',
          model,
          provider,
          baseUrl,
          compat,
          referenceImage: referenceKind === 'portrait' ? resolvedRef : null,
          runtimeReferenceImage: referenceKind === 'style' ? resolvedRef : null,
          referenceKind,
          persona: settings.persona,
          customStyle: resolved.source === 'custom' ? resolved : null,
        })
        await started?.done?.catch(() => {})
      }
    }
    if (article.autoGenerate?.inline) {
      await runAutoInline(deps, articleId, article.autoGenerate.inline.style)
    }
    await deps.store.update(state => {
      const current = state.articles.find(item => item.id === articleId)
      if (!current) return
      current.autoGenerate = null
      touch(current)
    })
  }
  void run().catch(() => {})
}

/** 分析插图位并逐张生图；图床已配置时生成后自动插入正文，冲突或失败则保留在建议列表里等手动处理。 */
async function runAutoInline(deps, articleId, style) {
  let analyzed
  try {
    analyzed = await analyzeInlineDiagrams(deps.ctx, deps.store, { id: articleId, skillsDir: join(deps.store.root, 'skills') })
  } catch {
    return
  }
  if (analyzed.stale || analyzed.empty || !analyzed.count) return
  const settings = await readSettings(deps.store.root)
  if (!(await hasImageProviderAuth(deps.store.root, settings, settings.coverProvider))) return
  const selectedStyle = await loadInlineStyle(style, join(deps.store.root, 'skills'), { storeRoot: deps.store.root })
  const host = imageHost(settings)
  const wait = async predicate => {
    for (let i = 0; i < 1800; i++) {
      const state = await deps.store.read()
      const current = state.articles.find(item => item.id === articleId)
      if (!current || current.archivedAt) return null
      if (predicate(current)) return current
      if (!diagramJobMap(deps.store).has(articleId) && !readActiveJobLeaseSync(deps.store.root, articleId, 'diagram', deps.ownerId)) {
        if (i > 0 && !activeDiagramJob(deps.store, articleId, deps.ownerId)) return current
      }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    return null
  }
  for (;;) {
    const target = await deps.store.read().then(state => {
      const current = state.articles.find(item => item.id === articleId)
      if (!current || current.archivedAt) return null
      return (current.inlineDiagrams ?? []).find(diagram => diagram.status === 'suggested') ?? null
    })
    if (!target) break
    try {
      startInlineGeneration(deps, articleId, target.id, selectedStyle.id, selectedStyle.name, settings)
    } catch {
      break
    }
    await wait(current => (current.inlineDiagrams ?? []).some(diagram => diagram.id === target.id && (diagram.status === 'generated' || diagram.status === 'failed')))
    const generated = await deps.store.read().then(state => {
      const current = state.articles.find(item => item.id === articleId)
      return current?.inlineDiagrams?.find(diagram => diagram.id === target.id) ?? null
    })
    if (!generated || generated.status !== 'generated' || !generated.assetId) continue
    if (!host) continue
    try {
      startInlineInsertion(deps, articleId, target.id, generated.currentAnchorHash ?? sourceHash(generated.brief ?? ''), false, host)
    } catch {
      break
    }
    await wait(() => true)
  }
}

function view(article, pipeline, store, inlineStyles = [], inlineStyleWarnings = [], settings = {}, prepState = PREP_EMPTY, articles = [], ownerId = null) {
  if (!article) return null
  const currentText = new Map(article.blocks.map(block => [block.id, block.text]))
  const previousText = new Map()
  const restoredBlocks = new Set()
  for (let i = article.history.length - 1; i >= 0; i--) {
    for (const block of article.history[i].blocks) {
      if (currentText.has(block.id) && currentText.get(block.id) !== block.text && !previousText.has(block.id)) {
        previousText.set(block.id, block.text)
        if (article.history[i].label === '恢复段落上一版') restoredBlocks.add(block.id)
      }
    }
  }
  const effectiveLayoutPreferences = resolveLayoutPreferences(settings, article)
  const palette = themeColors(effectiveLayoutPreferences)
  const activeCover = activeCoverJob(store, article.id, ownerId)
  const activeDiagram = activeDiagramJob(store, article.id, ownerId)
  const activeImage = activeImageJob(store, article.id, ownerId)
  const activeXhs = activeXhsJob(store, article.id, ownerId) ?? activeCollabXhsJob(article)
  const activeDraft = activeDraftJob(store, article.id, ownerId)
  const activeNewspic = activeNewspicJob(store, article.id, ownerId)
  return {
    id: article.id, topic: article.topic, reviewTopic: article.reviewTopic ?? '', title: article.title, titles: article.titles, summary: article.summary,
    publishedAt: article.publishedAt ?? null,
    blocks: article.blocks.map(block => ({
      id: block.id, text: block.text, kind: blockKind(block.text), checkable: isCheckable(block.text), check: block.check,
      hasPrev: Boolean(block.prev), previousText: previousText.get(block.id) ?? (block.prev !== block.text ? block.prev ?? null : null),
      lastChangeWasRestore: restoredBlocks.has(block.id),
    })),
    banner: bannerView(article),
    followCard: article.followCard === true,
    endMark: normalizeEndMark(article.endMark, 'horizon'),
    imageFrame: normalizeImageFrame(article.imageFrame, 'window'),
    layoutPreferences: article.layoutPreferences ?? null,
    effectiveLayoutPreferences,
    derivatives: derivativesView(article),
    xhsRuns: xhsRunsView(article, { currentAppId: settings.mp?.appId }),
    xhsJob: activeXhs,
    xhsError: article.xhsError ?? null,
    articleImages: extractArticleImages(article),
    xhsPalette: {
      main: palette.main,
      soft: palette.soft,
      tint: palette.tint,
      line: palette.line,
      mark: palette.mark,
    },
    fixPlan: (({ picked, skipped }) => ({ count: picked.length, skipped }))(fixPlan(article)),
    sectionSubtitles: summarizeH2Subtitles(article.blocks),
    chat: article.chat.slice(-40), canUndo: article.history.length > 0, zhuque: article.zhuque, notice: article.notice ?? null,
    autoGenerate: article.autoGenerate ?? null,
    job: pipeline.job(article.id),
    coverRuns: coverRuns(article).map(run => run.status === 'running' && activeCover?.id !== run.id
      ? { ...run, status: 'interrupted' } : run),
    cover: article.cover ?? null, coverSquareFocus: coverSquareFocusOf(article), coverJob: activeCover, coverError: article.coverError ?? null,
    draftJob: activeDraft,
    newspicJob: activeNewspic,
    imageImport: activeImage ?? article.imageImport ?? null,
    inlineDiagrams: inlineDiagramView(article, store, ownerId),
    inlineDiagramJob: activeDiagram,
    inlineDiagramMessage: article.inlineMessage ?? null,
    inlineDiagramStyles: inlineStyles,
    inlineDiagramStyleWarnings: inlineStyleWarnings,
    svgCardDraft: article.svgCardDraft ?? null,
    sourceBag: buildSourceBagView(article, prepState, articles),
    preflight: runPreflight(
      { title: article.title, blocks: article.blocks },
      {
        fixedLines: settings.fixedLines,
        customWords: settings.preflightWords,
        sponsoredBrief: resolveSponsoredBrief(article, prepState),
      },
    ),
  }
}

async function renderStylePreviewMarkdown(storeRoot, profile) {
  if (!profile) return null
  const [existingWriter, existingHeadline] = await Promise.all([
    readFile(join(storeRoot, 'skills', 'writer.md'), 'utf8').catch(() => ''),
    readFile(join(storeRoot, 'skills', 'headline.md'), 'utf8').catch(() => ''),
  ])
  return {
    writer: renderWriterSkill(profile, existingWriter),
    headline: renderHeadlineSkill(profile, existingHeadline),
  }
}

async function snapshotState(ctx, store, pipeline, prepStore, { selection = null, ownerId = null } = {}) {
  const state = await store.read()
  const activeId = selection ? selection.get(state) : state.currentId
  const current = state.articles.find(a => a.id === activeId && !a.archivedAt) ?? null
  const info = modelInfo(ctx)
  const [settings, inlineCatalog, styleState, modelSupportsImages, prepState] = await Promise.all([
    readSettings(store.root),
    readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root }),
    readStyleState(store.root),
    modelVisionSupport(ctx, 'derive'),
    prepStore ? prepStore.read() : Promise.resolve(PREP_EMPTY),
  ])
  return {
    brand: settings.brand,
    uiSkin: settings.uiSkin,
    uiPalette: settings.uiPalette,
    colophonName: settings.mp.name.trim() || (settings.brandAuthorCustom ? settings.brand.author : ''),
    mp: { name: settings.mp?.name ?? '', headImg: settings.mp?.headImg ?? '' },
    mpReady: (settings.mpAccounts ?? []).some(account => account.appId && account.appSecret),
    mpAccounts: (settings.mpAccounts ?? []).map(account => ({
      id: account.id,
      name: account.name ?? '',
      author: account.author ?? '',
      appId: account.appId ?? '',
      appSecretSet: Boolean(account.appSecret),
      headImg: account.headImg ?? '',
    })),
    mpDefaultId: settings.mpDefaultId ?? '',
    fixedLines: settings.fixedLines,
    zhuqueReady: Boolean(settings.zhuqueKey),
    cloudinaryReady: Boolean(imageHost(settings)),
    hasPersonalStyle: styleState.active,
    personalStyleScopes: styleState.scopes,
    articles: state.articles.map(listMeta).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    current: view(current, pipeline, store, inlineCatalog.styles.map(withInlineStylePreviewUrl), inlineCatalog.warnings, settings, prepStore ? prepState : PREP_EMPTY, state.articles, ownerId),
    prepPlaceholders: buildPrepPlaceholders(prepState),
    model: info ? info.model : null, modelPinned: Boolean(modelOverride()), modelSlots: modelSlotOverrides(), modelOk: modelStatus.ok, modelError: modelStatus.error, modelSupportsImages,
    storageProblems: [...store.problems, ...(prepStore?.problems ?? [])].map(p => p.message),
    lastCollab: state.lastCollab ?? null,
    pendingAssetCleanupCount: mergePendingAssets(state.pendingAssetCleanup).length,
  }
}

/**
 * 按页面选择的公众号账号，返回一台「临时把 settings.mp 指向该账号」的设置副本。
 * 未传 accountId 时用默认账号（settings.mpDefaultId）。
 */
function mpAccountSettings(settings, accountId = '') {
  const key = typeof accountId === 'string' ? accountId.trim() : ''
  const account = findMpAccount(settings, key)
  if (key && !account) {
    throw Object.assign(new Error('找不到所选的公众号账号，请到「设置 → 公众号凭证」重新选择。'), { status: 400 })
  }
  return {
    settings: account ? settingsWithMpAccount(settings, account.id) : settings,
    account: account ?? null,
  }
}

function mustFind(state, id, selection = null) {
  const targetId = id ?? (selection ? selection.get(state) : state.currentId)
  const article = state.articles.find(a => a.id === targetId)
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  return article
}

function mustBlock(article, id) {
  const block = article.blocks.find(b => b.id === id)
  if (!block) throw Object.assign(new Error('这一段已经不在了'), { status: 404 })
  return block
}

function notBusy(pipeline, id) {
  const job = pipeline.job(id)
  if (job) {
    if (job.remote) throw Object.assign(new Error(busyLeaseMessage(job, job.label || '后台任务')), { status: 409, code: 'CROSS_HOST_JOB_BUSY' })
    throw Object.assign(new Error('这篇文章还有任务在跑，等它结束再试。'), { status: 409 })
  }
}

function scheduleTime(value) {
  try {
    return parseScheduleTime(value)
  } catch {
    throw Object.assign(new Error('请选择有效的发布时间。'), { status: 400 })
  }
}

function mustActive(article, message) {
  if (article.archivedAt) throw Object.assign(new Error(message), { status: 409 })
}

function mustArchived(article, message) {
  if (!article.archivedAt) throw Object.assign(new Error(message), { status: 409 })
}

function importConflict(message) {
  return Object.assign(new Error(message), { status: 409 })
}

function assertCanReimport(deps, article) {
  mustActive(article, '归档稿件不能重新导入，请先恢复。')
  if (article.publishedAt) throw importConflict('已发布稿件不能覆盖正文。')
  notBusy(deps.pipeline, article.id)
  if (activeCoverJob(deps.store, article.id, deps.ownerId) || activeImageJob(deps.store, article.id, deps.ownerId) || activeDiagramJob(deps.store, article.id, deps.ownerId)) {
    throw importConflict('请等封面生成、图片转存或插图任务完成后再重新导入。')
  }
}

function mustPastPublication(at) {
  if (new Date(at).getTime() > Date.now()) {
    throw Object.assign(new Error('实际发表时间不能晚于现在。'), { status: 400 })
  }
}

/**
 * 处理一个 /dsh-xiaoyue-write-flow/<path> 请求。鉴权在外层做完了。
 * @param {{ctx: object, store: Store, pipeline: Pipeline}} deps - 依赖。
 */
export async function route(deps, req, res) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const prepStore = getPrepStore(deps)
  const url = new URL(req.url, 'http://local')
  const path = url.pathname.replace(/^.*\/dsh-xiaoyue-write-flow\/?/, '')
  const snap = () => snapshotState(ctx, store, pipeline, prepStore, { selection, ownerId })
  const ok = async () => json(res, 200, await snap())
  const get = req.method === 'GET'
  const patch = req.method === 'PATCH'
  if (!get && req.method !== 'POST' && !patch) return json(res, 405, { error: '不支持的请求方法' })
  if (patch && path !== 'prep/notes/update' && path !== 'prep/bags/update') {
    return json(res, 405, { error: '不支持的请求方法' })
  }

  if (isLibraryPath(path)) {
    return routeLibrary({ ...deps, prepStore }, req, res, path, url, {
      json, readBuffer, readJson,
      guards: {
        isCoverBusy: articleId => Boolean(activeCoverJob(store, articleId, ownerId)),
        isDiagramBusy: articleId => Boolean(activeDiagramJob(store, articleId, ownerId)),
      },
    })
  }

  if (isStudioPath(path)) {
    return routeStudio({ ...deps, env: process.env }, req, res, path, url, {
      json, readBuffer, readJson,
      guards: {
        isCoverBusy: articleId => Boolean(activeCoverJob(store, articleId, ownerId)),
        isDiagramBusy: articleId => Boolean(activeDiagramJob(store, articleId, ownerId)),
      },
    })
  }

  // Workspace backup.
  if (path.startsWith('backup/') && req.method === 'POST') {
    try {
      const vfs = getDiskVfs(store)
      if (path === 'backup/export') {
        const { includeSecrets = false } = await readJson(req)
        const out = await exportWorkspaceBackup({ vfs, includeSecrets: includeSecrets === true, version: VERSION, host: hostLabel })
        const buffer = Buffer.from(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength)
        // 备份直接写到下载目录。
        if (deps.saveDownload) return json(res, 200, { saved: await deps.saveDownload(buffer, out.filename) })
        res.statusCode = 200
        res.setHeader('content-type', 'application/zip')
        res.setHeader('cache-control', 'no-store')
        res.setHeader('content-disposition', `attachment; filename="${out.filename}"`)
        return res.end(buffer)
      }
      const zip = await readBuffer(req, BACKUP_LIMITS.maxTotalBytes + 64 * 1024 * 1024)
      if (path === 'backup/inspect') return json(res, 200, await inspectWorkspaceBackup(zip))
      if (path === 'backup/restore') {
        const out = await restoreWorkspaceBackup(zip, {
          vfs, allowSecrets: url.searchParams.get('secrets') === '1', isBusy: () => hasAnyActiveJobLeaseSync(store.root),
        })
        if (typeof store.reset === 'function') store.reset()
        else store.cache = null
        if (typeof prepStore.reset === 'function') prepStore.reset()
        else prepStore.cache = null
        resetReviewCache(store)
        deps.legacyLessons?.reset()
        if (deps.insightsStore) {
          if (typeof deps.insightsStore.reset === 'function') deps.insightsStore.reset()
          else deps.insightsStore.cache = null
        }
        return json(res, 200, out)
      }
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || '备份操作失败' })
    }
  }

  // Cloud sync & snapshots.
  if (path.startsWith('cloud/')) {
    const cloudPath = path.slice('cloud/'.length)
    const knownCloudGet = cloudPath === 'config' || cloudPath === 'snapshots' || cloudPath === 'check'
    const knownCloudPost = cloudPath === 'config'
      || cloudPath === 'test'
      || cloudPath === 'sync'
      || cloudPath === 'recover'
      || cloudPath === 'gc'
      || cloudPath === 'repair'
      || cloudPath === 'secrets/sync'
      || cloudPath === 'secrets/reset'
      || cloudPath === 'snapshot/create'
      || cloudPath === 'snapshot/inspect'
      || cloudPath === 'snapshot/restore'
      || cloudPath === 'snapshot/delete'
      || cloudPath === 'gdrive/auth/start'
      || cloudPath === 'gdrive/disconnect'
    if (!knownCloudGet && !knownCloudPost) return json(res, 404, { error: '没有这个接口' })
    if ((get && !knownCloudGet) || (!get && (req.method !== 'POST' || !knownCloudPost))) {
      return json(res, 405, { error: '不支持的请求方法' })
    }
    try {
      const diskVfs = getDiskVfs(store)
      const cloudFetch = deps.fetchImpl ?? fetch
      const cloudApi = createCloudApi({
        vfs: diskVfs,
        readSettings: () => readSettings(store.root),
        host: hostLabel,
        version: VERSION,
        deviceName: hostname() || hostLabel,
        isBusy: () => hasAnyActiveJobLeaseSync(store.root) || Boolean(pipeline?.jobs?.size),
        fetchImpl: cloudFetch,
        createCloudBackend: deps.createCloudBackend,
        getGDriveAccessToken: (_config, opts) => (
          typeof deps.getGDriveAccessToken === 'function'
            ? deps.getGDriveAccessToken(_config, opts)
            : ensureDesktopGDriveAccessToken(store.root, {
              forceRefresh: Boolean(opts?.forceRefresh),
              fetchImpl: cloudFetch,
            })
        ),
        onDisconnectGDrive: async () => {
          await disposeDesktopGDriveOAuth().catch(() => {})
        },
        onRestored: () => {
          if (typeof store.reset === 'function') store.reset()
          else store.cache = null
          if (typeof prepStore.reset === 'function') prepStore.reset()
          else prepStore.cache = null
          resetReviewCache(store)
          deps.legacyLessons?.reset()
          if (deps.insightsStore) {
            if (typeof deps.insightsStore.reset === 'function') deps.insightsStore.reset()
            else deps.insightsStore.cache = null
          }
        },
      })
      if (get && cloudPath === 'config') {
        const rootKey = resolve(store.root)
        const authStatus = gdriveAuthSessions.get(rootKey) ?? { state: 'idle', error: '' }
        return json(res, 200, {
          ...(await cloudApi.getConfig()),
          gdriveAuthStatus: { state: authStatus.state, error: authStatus.error || '' },
        })
      }
      if (get && cloudPath === 'snapshots') return json(res, 200, await cloudApi.listSnapshots())
      if (get && cloudPath === 'check') {
        const silentParam = url.searchParams.get('silent')
        const silent = silentParam === '1' || silentParam === 'true'
        return json(res, 200, await cloudApi.checkUpdates({ silent }))
      }
      const body = await readJson(req)
      if (cloudPath === 'config') return json(res, 200, await cloudApi.saveConfig(body))
      if (cloudPath === 'test') return json(res, 200, await cloudApi.testConnection(body))
      if (cloudPath === 'sync') return json(res, 200, await cloudApi.sync(body))
      if (cloudPath === 'recover') return json(res, 200, await cloudApi.recover(body))
      if (cloudPath === 'gc') return json(res, 200, await cloudApi.gc())
      if (cloudPath === 'repair') return json(res, 200, await cloudApi.repair())
      if (cloudPath === 'secrets/sync') return json(res, 200, await cloudApi.syncSecrets(body))
      if (cloudPath === 'secrets/reset') return json(res, 200, await cloudApi.resetSecrets(body))
      if (cloudPath === 'snapshot/create') return json(res, 200, await cloudApi.createSnapshot())
      if (cloudPath === 'snapshot/inspect') return json(res, 200, await cloudApi.inspectSnapshot(body))
      if (cloudPath === 'snapshot/restore') return json(res, 200, await cloudApi.restoreSnapshot(body))
      if (cloudPath === 'snapshot/delete') return json(res, 200, await cloudApi.deleteSnapshot(body))
      if (cloudPath === 'gdrive/disconnect') {
        gdriveAuthSessions.delete(resolve(store.root))
        return json(res, 200, await cloudApi.disconnectGDrive())
      }
      if (cloudPath === 'gdrive/auth/start') {
        const rootKey = resolve(store.root)
        const existing = await readSyncConfig(diskVfs).catch(() => null)
        const prevGd = existing?.gdrive ?? {}
        const wantCustom = body?.mode === 'custom' || (typeof body?.customClientId === 'string' && body.customClientId.trim())
        const customClientId = wantCustom
          ? String(body?.customClientId ?? prevGd.customClientId ?? '').trim()
          : ''
        const typedSecret = typeof body?.customClientSecret === 'string' ? body.customClientSecret.trim() : ''
        const customClientSecret = customClientId
          ? (typedSecret || (prevGd.customClientId === customClientId ? String(prevGd.customClientSecret ?? '').trim() : ''))
          : ''
        const resolved = resolveDesktopGDriveClient({ customClientId, customClientSecret })
        const rootFolderName = typeof body?.rootFolderName === 'string' && body.rootFolderName.trim()
          ? body.rootFolderName.trim()
          : (prevGd.rootFolderName || 'Xiaoyue Write Flow Sync')
        const startOAuth = deps.startDesktopGDriveOAuth ?? startDesktopGDriveOAuth
        const sessionToken = Symbol('gdrive-auth')
        gdriveAuthSessions.set(rootKey, { token: sessionToken, state: 'pending', error: '', startedAt: Date.now() })
        let session
        try {
          session = await startOAuth({
            clientId: resolved.clientId,
            clientSecret: resolved.clientSecret,
            rootFolderName,
            fetchImpl: cloudFetch,
            onSuccess: async authData => {
              await cloudApi.saveConfig({
                backendKind: 'gdrive',
                ...(body?.encryptSecrets !== undefined ? { encryptSecrets: Boolean(body.encryptSecrets) } : {}),
                gdrive: {
                  mode: resolved.mode,
                  customClientId: resolved.mode === 'custom' ? resolved.clientId : '',
                  customClientSecret: resolved.mode === 'custom' ? resolved.clientSecret : '',
                  accountEmail: authData.accountEmail,
                  accountSub: authData.accountSub,
                  rootFolderId: authData.rootFolderId,
                  rootFolderName: authData.rootFolderName || rootFolderName,
                  ...(authData.refreshToken ? { refreshToken: authData.refreshToken } : {}),
                  accessToken: authData.accessToken,
                  accessTokenExpiresAt: authData.accessTokenExpiresAt,
                },
              })
            },
          })
        } catch (startErr) {
          gdriveAuthSessions.delete(rootKey)
          throw startErr
        }
        if (session?.waitForCompletion && typeof session.waitForCompletion.then === 'function') {
          void session.waitForCompletion.then(
            result => {
              const current = gdriveAuthSessions.get(rootKey)
              if (!current || current.token !== sessionToken) return
              if (result?.ok) {
                gdriveAuthSessions.set(rootKey, { token: sessionToken, state: 'succeeded', error: '' })
              } else if (result?.cancelled) {
                gdriveAuthSessions.delete(rootKey)
              } else {
                gdriveAuthSessions.set(rootKey, {
                  token: sessionToken,
                  state: 'error',
                  error: result?.error || 'Google Drive 授权失败，请重试。',
                })
              }
            },
            err => {
              const current = gdriveAuthSessions.get(rootKey)
              if (!current || current.token !== sessionToken) return
              gdriveAuthSessions.set(rootKey, {
                token: sessionToken,
                state: 'error',
                error: err?.message || 'Google Drive 授权失败，请重试。',
              })
            },
          )
        }
        return json(res, 200, {
          ok: true,
          status: 'pending',
          authUrl: session.authUrl,
          port: session.port,
          mode: resolved.mode,
        })
      }
    } catch (err) {
      return json(res, err.status || 500, {
        error: err.message || '云端同步操作失败',
        ...(err.code ? { code: err.code } : {}),
        ...(Array.isArray(err.affectedPaths) ? { affectedPaths: err.affectedPaths } : {}),
      })
    }
  }

  if (get) {
    if (path === 'state') return ok()
    if (path === 'prep') {
      if (!store.problems.length && !prepStore.problems.length) {
        await reconcilePrep(prepStore, store)
      }
      return json(res, 200, await prepView(prepStore, store))
    }
    if (path === 'prep/hot') {
      try {
        return json(res, 200, await resolveHotRequest(url, { fetchImpl: deps.fetchImpl }))
      } catch (err) {
        return json(res, err.status || 502, {
          error: err.message || '热点数据暂时读取失败，请稍后重试。',
          ...(err.code ? { code: err.code } : {}),
        })
      }
    }
    if (path === 'prep/assets') {
      try {
        const assetId = (url.searchParams.get('id') ?? '').trim().toLowerCase()
        let ext = (url.searchParams.get('ext') ?? '').trim().toLowerCase()
        if (!ext && PREP_ASSET_UUID_RE.test(assetId)) {
          const prepState = await prepStore.read()
          const matched = (prepState.notes ?? []).find(n => n?.image?.assetId?.toLowerCase() === assetId)
          if (matched?.image?.ext) ext = String(matched.image.ext).toLowerCase()
        }
        const { buffer, mimeType } = await readPrepAsset(store.root, assetId, ext)
        res.setHeader('content-type', mimeType)
        res.setHeader('cache-control', 'private, max-age=31536000, immutable')
        res.setHeader('x-content-type-options', 'nosniff')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '备稿图片不存在。' })
      }
    }
    if (path === 'version') return json(res, 200, await deps.versionChecker.check())
    if (path === 'settings') return json(res, 200, { ...(await readPublicSettings(store.root)), version: VERSION })
    if (path === 'chatgpt-sub/status') return json(res, 200, await readChatGPTSubStatus(store.root))
    if (path === 'models') return json(res, 200, { providers: await listModels(ctx), default: defaultSelection(ctx), current: modelOverride(), slots: modelSlotOverrides() })
    if (path === 'skills') {
      const dir = join(store.root, 'skills')
      return json(res, 200, { dir, skills: await skillSources(dir) })
    }
    if (path === 'style/profile') {
      const [styleState, library] = await Promise.all([readStyleState(store.root), readStyleLibrary(store.root)])
      return json(res, 200, {
        ...styleState,
        library,
        previewMarkdown: await renderStylePreviewMarkdown(store.root, styleState.profile),
      })
    }
    if (path === 'insights/data') return json(res, 200, await insightsView(deps, url.searchParams.get('range')))
    if (path === 'insights/growth-candidates') return json(res, 200, await listGrowthCandidates(deps))
    if (path === 'insights/month') {
      const monthKey = safeMonthKey(url.searchParams.get('month'))
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      return json(res, 200, buildMonthStats({ articles: state.articles, insights, monthKey }))
    }
    if (path === 'cover-styles') {
      const [{ styles, warnings }, visionSupport] = await Promise.all([
        listCoverStyles(store.root),
        modelVisionSupport(ctx, 'cover-style-analyze'),
      ])
      return json(res, 200, {
        styles: styles.map(withCoverStylePreviewUrl),
        warnings,
        visionSupport,
        activeTestJob: activeTestJobForSummary(store),
      })
    }
    if (path === 'cover-styles/item') {
      const id = url.searchParams.get('id')
      if (!isCustomStyleId(id)) return json(res, 400, { error: '无效的自定义封面风格 ID。' })
      const style = await readCustomCoverStyle(store.root, id)
      if (!style) return json(res, 404, { error: '自定义封面风格不存在。' })
      return json(res, 200, { style: withCoverStylePreviewUrl(style) })
    }
    if (path === 'cover-styles/preview') {
      try {
        const { buffer, contentType } = await readCustomStylePreview(store.root, url.searchParams.get('id'))
        res.setHeader('content-type', contentType)
        res.setHeader('cache-control', 'private, no-store')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '预览图不存在。' })
      }
    }
    if (path === 'cover-styles/draft-preview') {
      try {
        const { buffer, contentType } = await readDraftPreview(store.root, url.searchParams.get('token'))
        res.setHeader('content-type', contentType)
        res.setHeader('cache-control', 'private, no-store')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '试生成样图不存在。' })
      }
    }
    if (path === 'cover-styles/test-status') {
      pruneCoverStyleTestJobs(store)
      const reg = testJobRegistry(store)
      const requestedId = url.searchParams.get('jobId')
      if (requestedId) {
        const job = reg.jobs.get(requestedId)
        if (!job) return json(res, 404, { error: '试生成任务不存在或已过期。' })
        return json(res, 200, publicTestJob(job))
      }
      const running = findRunningTestJob(store, { prune: false })
      const job = running ?? (reg.latestId ? reg.jobs.get(reg.latestId) : null)
      return json(res, 200, publicTestJob(job))
    }
    if (path === 'inline-styles') {
      const [catalog, visionSupport] = await Promise.all([
        readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root }),
        modelVisionSupport(ctx, 'inline-style-analyze'),
      ])
      return json(res, 200, {
        styles: catalog.styles.map(withInlineStylePreviewUrl),
        warnings: catalog.warnings,
        visionSupport,
        activeTestJob: activeInlineTestJobForSummary(store),
      })
    }
    if (path === 'inline-styles/item') {
      const id = url.searchParams.get('id')
      if (!isCustomInlineStyleId(id)) return json(res, 400, { error: '无效的自定义插图风格 ID。' })
      const style = await readCustomInlineStyle(store.root, id)
      if (!style) return json(res, 404, { error: '自定义插图风格不存在。' })
      return json(res, 200, { style: withInlineStylePreviewUrl(style) })
    }
    if (path === 'inline-styles/preview') {
      try {
        const { buffer, contentType } = await readCustomInlineStylePreview(store.root, url.searchParams.get('id'))
        res.setHeader('content-type', contentType)
        res.setHeader('cache-control', 'private, no-store')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '预览图不存在。' })
      }
    }
    if (path === 'inline-styles/style-ref') {
      try {
        const { buffer, contentType } = await readCustomInlineStyleReference(store.root, url.searchParams.get('id'))
        res.setHeader('content-type', contentType)
        res.setHeader('cache-control', 'private, no-store')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '风格参考图不存在。' })
      }
    }
    if (path === 'inline-styles/draft-preview') {
      try {
        const { buffer, contentType } = await readInlineDraftPreview(store.root, url.searchParams.get('token'))
        res.setHeader('content-type', contentType)
        res.setHeader('cache-control', 'private, no-store')
        return res.end(buffer)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '试生成样图不存在。' })
      }
    }
    if (path === 'inline-styles/test-status') {
      pruneInlineStyleTestJobs(store)
      const reg = inlineTestJobRegistry(store)
      const requestedId = url.searchParams.get('jobId')
      if (requestedId) {
        const job = reg.jobs.get(requestedId)
        if (!job) return json(res, 404, { error: '试生成任务不存在或已过期。' })
        return json(res, 200, publicTestJob(job))
      }
      const running = findRunningInlineTestJob(store, { prune: false })
      const job = running ?? (reg.latestId ? reg.jobs.get(reg.latestId) : null)
      return json(res, 200, publicTestJob(job))
    }
    if (path === 'xhs-templates') {
      const { templates, warnings } = await listPersonalTemplates(store.root)
      return json(res, 200, {
        templates: templates.map(r => toTemplateSummary(r)),
        warnings,
      })
    }
    if (path === 'xhs-templates/item') {
      const id = url.searchParams.get('id') ?? ''
      if (!isPersonalXhsTemplateId(id)) return json(res, 400, { error: '无效的个人模板 ID。' })
      const record = await getPersonalTemplate(store.root, id)
      if (!record) return json(res, 404, { error: '个人模板不存在。', code: 'template_not_found' })
      return json(res, 200, {
        template: {
          ...toTemplateSummary(record),
          spec: record.spec,
        },
      })
    }
    if (path === 'xhs-templates/preview') {
      const id = url.searchParams.get('id') ?? ''
      const role = url.searchParams.get('role') ?? ''
      const preview = await readPersonalTemplatePreview(store.root, id, role)
      if (!preview) return json(res, 404, { error: '个人模板样张不存在。' })
      res.statusCode = 200
      res.setHeader('content-type', preview.contentType || 'image/svg+xml; charset=utf-8')
      res.setHeader('cache-control', 'private, no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('content-security-policy', PREVIEW_SVG_CSP)
      return res.end(Buffer.from(preview.svg, 'utf8'))
    }
    const article = mustFind(await store.read(), url.searchParams.get('id'))
    if (path === 'inline-diagrams/image') {
      if (article.archivedAt) return json(res, 409, { error: '归档稿件不能读取插图。' })
      try {
        const asset = url.searchParams.get('asset')
        const diagramId = url.searchParams.get('diagram') ?? article.inlineDiagrams?.find(item => item.assetId === asset || item.history?.some(h => h?.assetId === asset))?.id
        const image = await readInlineAsset(store.root, article, diagramId, asset)
        const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
        res.setHeader('content-type', 'image/png')
        res.setHeader('cache-control', 'private, max-age=31536000, immutable')
        if (url.searchParams.has('download')) {
          const title = String(diagram?.title ?? '正文插图').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || '正文插图'
          const filename = encodeURIComponent(`${title}.png`).replace(/'/g, '%27')
          res.setHeader('content-disposition', `attachment; filename="inline-diagram.png"; filename*=UTF-8''${filename}`)
        }
        return res.end(image)
      } catch (err) {
        return json(res, err.status || 404, { error: err.message || '插图文件不存在' })
      }
    }
    if (path === 'cover/image') {
      const id = url.searchParams.get('asset')
      const run = coverRuns(article).find(run => run.images.some(image => image.id === id))
      if (!run) return json(res, 404, { error: '未找到封面' })
      const format = run.format ?? 'png'
      let image
      try {
        image = await readCover(store.root, id, format)
      } catch {
        return json(res, 404, { error: '封面文件不存在' })
      }
      res.setHeader('content-type', `image/${format}`)
      res.setHeader('cache-control', 'private, no-store')
      if (url.searchParams.has('download')) {
        const liveStyle = await resolveCoverStyle(store.root, run.style)
        const filename = coverDownloadName(article, run, id, liveStyle?.name ?? '')
        const encoded = encodeURIComponent(filename).replace(/'/g, '%27')
        res.setHeader('content-disposition', `attachment; filename="cover.${format}"; filename*=UTF-8''${encoded}`)
      }
      return res.end(image)
    }
    if (path === 'revisions') {
      res.setHeader('cache-control', 'private, no-store')
      return json(res, 200, { revisions: revisionChanges(article) })
    }
    if (path === 'markdown') return json(res, 200, { markdown: toMarkdown(article) })
    if (path === 'derive/markdown') {
      const target = url.searchParams.get('target') || 'blog'
      const settings = await readSettings(store.root)
      return json(res, 200, { ...toPortableMarkdown(article, { target, fixedLines: settings.fixedLines }), target })
    }
    if (path === 'detection-text') {
      const settings = await readSettings(store.root)
      return json(res, 200, { text: await detectionText(toMarkdown(article), settings.fixedLines) })
    }
    if (path === 'layout') {
      const settings = await readSettings(store.root)
      const style = article.bannerStyle ?? DEFAULT_BANNER
      const banner = style === 'none' ? null : article.banners?.[style]?.spec ?? null
      const studioOptions = {
        banner: bannerView(article), followCard: article.followCard === true,
        endMark: normalizeEndMark(article.endMark, 'horizon'),
        imageFrame: normalizeImageFrame(article.imageFrame, 'window'),
        layoutPreferences: article.layoutPreferences ?? null,
      }
      const fingerprint = layoutFingerprint(article)
      const { html, report } = await renderLayout(toMarkdown(article), {
        ...resolveLayoutPreferences(settings, article), banner, followCard: studioOptions.followCard, endMark: studioOptions.endMark, imageFrame: studioOptions.imageFrame, brand: settings.brand, studioOptions,
      })
      return json(res, 200, { html, report, fingerprint })
    }
    return json(res, 404, { error: '没有这个接口' })
  }

  if (path === 'zhuque/report') {
    const state = await store.read()
    const article = mustFind(state, url.searchParams.get('id'))
    notBusy(pipeline, article.id)
    const text = await pdfToText(await readBuffer(req, MAX_PDF))
    pipeline.report(article.id, text)
    return ok()
  }

  if (path === 'prep/brief-file') {
    if (Number(req.headers['content-length']) > MAX_BRIEF_FILE_BYTES) {
      return json(res, 413, { error: '文件不能超过 10 MB。' })
    }
    const buffer = await readBuffer(req, MAX_BRIEF_FILE_BYTES)
    return json(res, 200, await readBriefFile(buffer, url.searchParams.get('name') ?? ''))
  }

  if (path === 'prep/assets') {
    let image
    try {
      image = await readBuffer(req, PREP_LIMITS.maxAssetBytes)
    } catch (err) {
      if (err.status === 413) return json(res, 400, { error: '本地图片不能超过 10 MB。' })
      throw err
    }
    const name = url.searchParams.get('name') ?? ''
    const asset = await savePrepAsset(store.root, image, name)
    return json(res, 200, {
      ...asset,
      url: `dsh-xiaoyue-write-flow/prep/assets?${new URLSearchParams({ id: asset.assetId, ext: asset.ext })}`,
    })
  }

  if (path === 'images/upload') {
    const article = mustFind(await store.read(), url.searchParams.get('id'))
    if (article.archivedAt) return json(res, 409, { error: '归档稿件不能上传图片，请先恢复。' })
    const image = await readBuffer(req, MAX_LOCAL_IMAGE)
    const settings = await readSettings(store.root)
    const publicUrl = await uploadLocalImage(image, imageHost(settings), deps.fetchImpl, { articleId: article.id })
    return json(res, 200, { url: publicUrl })
  }

  if (path === 'settings/portrait') {
    const image = await readBuffer(req, MAX_LOCAL_IMAGE)
    // 生图接口的参考图不收动图；uploadLocalImage 为正文图片保留了 GIF，这里单独挡掉
    if (['GIF87a', 'GIF89a'].includes(image.toString('ascii', 0, 6))) return json(res, 400, { error: '参考照片请用 PNG、JPEG 或 WebP。' })
    const settings = await readSettings(store.root)
    return json(res, 200, { url: await uploadLocalImage(image, imageHost(settings), deps.fetchImpl) })
  }

  if (path === 'wechat/newspic/start') {
    let zipBuffer
    try {
      zipBuffer = await readBuffer(req, MAX_NEWSPIC_ZIP)
    } catch (err) {
      if (err.status === 413) return json(res, 413, { error: '贴图打包体积超过 40 MB，请精简卡片内嵌图片后重试。' })
      throw err
    }
    const parsed = await parseNewspicZipPayload(zipBuffer)
    const state = await store.read()
    const article = mustFind(state, parsed.id || url.searchParams.get('id'), selection)
    const settings = await readSettings(store.root)
    const accountPick = mpAccountSettings(settings, url.searchParams.get('accountId') ?? '')
    const activeSettings = accountPick.settings
    const runs = xhsRunsView(article)
    const matchedRun = (parsed.runId ? runs.find(r => r.id === parsed.runId) : null)
      || runs.find(r => r.active)
      || runs.at(-1)
      || null
    const resolvedRunId = parsed.runId || matchedRun?.id || ''
    const resolvedTitle = parsed.title || matchedRun?.payload?.title || article.title || '未命名'
    const resolvedContent = parsed.content || xhsNewspicContent({
      body: matchedRun?.payload?.body ?? '',
      tags: matchedRun?.payload?.tags ?? [],
      fallbackTitle: resolvedTitle,
    })
    const savedNewspic = matchedRun?.wechatNewspic ?? null
    const sameAccount = Boolean(!savedNewspic?.appId || !activeSettings.mp?.appId || savedNewspic.appId === activeSettings.mp.appId)
    if (!sameAccount && parsed.images.some(item => item.reused)) {
      return json(res, 400, { error: '当前公众号账号已切换，请重新推送贴图以重新上传卡片素材。' })
    }
    const existingMediaId = !parsed.forceNew
      && savedNewspic?.mediaId
      && sameAccount
      ? savedNewspic.mediaId
      : null
    const job = await startWechatNewspicJob(deps, {
      article,
      runId: resolvedRunId,
      title: resolvedTitle,
      content: resolvedContent,
      images: parsed.images,
      settings: activeSettings,
      accountId: accountPick.account?.id ?? '',
      existingMediaId,
      clientWarnings: parsed.warnings,
    })
    return json(res, 200, { ...(await snap()), ok: true, jobId: job.id })
  }

  if (path === 'insights/import') {
    const fileName = String(url.searchParams.get('name') ?? '导出.xls').slice(0, 200)
    const parsed = importData(await readBuffer(req, MAX_IMPORT), fileName)
    let topicBackfills = null
    await deps.insightsStore.update(async state => {
      if (parsed.kind !== 'detail') {
        state[parsed.kind] = parsed
        if (parsed.kind === 'tendency' && (state.details ?? []).length) {
          topicBackfills = await syncDetailDraftTopics(store, state)
        }
        return
      }
      const existing = (state.details ?? []).find(detail => detail.key === parsed.key)
      if (existing?.articleKey !== undefined) parsed.articleKey = existing.articleKey
      if (existing?.topic) parsed.topic = existing.topic
      state.details = [...(state.details ?? []).filter(detail => detail.key !== parsed.key), parsed]
      topicBackfills = await syncDetailDraftTopics(store, state, new Set([parsed.key]))
    })
    await applyDraftTopicBackfills(store, topicBackfills)
    return json(res, 200, await insightsView(deps, url.searchParams.get('range')))
  }

  const body = await readJson(
    req,
    path === 'cover-styles/analyze' || path === 'cover-styles/test-generate' || path === 'cover-styles/save' ||
    path === 'inline-styles/analyze' || path === 'inline-styles/test-generate' || path === 'inline-styles/save'
      ? MAX_ANALYZE_JSON
      : MAX_JSON,
  )
  switch (path) {
    case 'inline-diagrams/analyze': {
      const article = activeInlineArticle(await store.read(), body.id)
      if (body.blockId) mustBlock(article, body.blockId)
      startInlineAnalysis(deps, article.id, body.blockId ?? null)
      return ok()
    }
    case 'inline-diagrams/create': {
      const createdDiagramId = await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const anchor = mustBlock(article, body.blockId)
        return createManualDiagram(article, anchor, body).id
      })
      return json(res, 200, { ...(await snap()), createdDiagramId })
    }
    case 'inline-diagrams/ignore':
    case 'inline-diagrams/restore': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (path.endsWith('/ignore')) {
          if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入的插图不能忽略，可以直接在正文中删除。'), { status: 409 })
          diagram.status = 'ignored'
        } else {
          if (inlineAnchorOccupied(article, diagram, diagram.anchorId)) throw Object.assign(new Error('这个段落已有插图候选，已保留原忽略状态。'), { status: 409 })
          diagram.status = diagram.insertedBlockId && article.blocks.some(block => block.id === diagram.insertedBlockId)
            ? 'inserted' : diagram.assetId ? 'generated' : 'suggested'
          diagram.error = null
        }
        article.inlineMessage = null
      })
      return ok()
    }
    case 'inline-diagrams/delete': {
      const removed = await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能直接删除，请先在正文中删除图片。'), { status: 409 })
        article.inlineDiagrams = article.inlineDiagrams.filter(item => item.id !== diagram.id)
        article.inlineMessage = null
        const remainingIds = new Set(inlineDiagramAssetEntries(article.inlineDiagrams).map(item => item.assetId))
        return inlineDiagramAssetEntries([diagram]).filter(item => !remainingIds.has(item.assetId))
      })
      if (removed.length) await removeInlineImages(store.root, removed).catch(() => {})
      return ok()
    }
    case 'inline-diagrams/select-version': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能直接切换版本，请先删除正文图片。'), { status: 409 })
        const version = (diagram.history ?? []).find(item => item?.assetId === body.assetId)
        if (!version) throw Object.assign(new Error('这个插图版本不存在。'), { status: 404 })
        Object.assign(diagram, {
          assetId: version.assetId,
          format: version.format ?? 'png',
          style: version.style,
          styleName: version.styleName,
          provider: version.provider,
          model: version.model,
          generatedAt: version.generatedAt ?? null,
          status: 'generated',
          error: null,
        })
        if (version.publicUrl) diagram.publicUrl = version.publicUrl
        else delete diagram.publicUrl
        delete diagram.insertedBlockId
        article.inlineMessage = null
      })
      return ok()
    }
    case 'inline-diagrams/generate': {
      const selectedStyle = await loadInlineStyle(body.style, join(store.root, 'skills'), { storeRoot: store.root })
      const article = activeInlineArticle(await store.read(), body.id)
      const diagram = inlineRecord(article, body.diagramId)
      if (!DIAGRAM_KINDS.includes(diagram.kind)) return json(res, 400, { error: '插图类型无效。' })
      if (article.blocks.some(block => block.id === diagram.insertedBlockId)) return json(res, 409, { error: '这张插图已插入正文；如需重画，请先删除正文图片。' })
      const anchor = mustBlock(article, diagram.anchorId)
      if (diagram.pendingAnalysis) return json(res, 409, { error: '换位置后需要按新段落重新分析，请先点击「刷新建议」。' })
      if (sourceHash(anchor.text) !== diagram.sourceHash) return json(res, 409, { error: '段落已改动；如需按新内容重画，请删除这条记录后用「指定段落」重新分析；插入旧图则需明确确认。' })
      const settings = await readSettings(store.root)
      const meta = providerMeta(settings.coverProvider)
      if (!(await hasImageProviderAuth(store.root, settings, settings.coverProvider))) return json(res, 400, { error: meta.missingKeyError })
      startInlineGeneration(deps, article.id, diagram.id, body.style, selectedStyle.name, settings)
      return ok()
    }
    case 'inline-diagrams/reanchor': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能换位置，请直接在正文中处理图片。'), { status: 409 })
        const target = mustBlock(article, body.blockId)
        if (inlineAnchorOccupied(article, diagram, target.id)) throw Object.assign(new Error('这个段落已有插图候选，一个段落只保留一条。'), { status: 409 })
        diagram.anchorId = target.id
        if (!diagram.assetId) {
          diagram.pendingAnalysis = true
          if (['failed', 'interrupted'].includes(diagram.status)) diagram.status = 'suggested'
          diagram.error = null
        }
        article.inlineMessage = {
          error: false,
          text: diagram.assetId ? '已更换插入位置；旧图仍按原段落生成，不会自动重画。' : '已更新插图位置；请点击「刷新建议」按新段落重新分析后再生图。',
          at: new Date().toISOString(),
        }
      })
      return ok()
    }
    case 'inline-diagrams/insert': {
      if (!/^[a-f0-9]{64}$/.test(body.expectedAnchorHash ?? '')) return json(res, 400, { error: '缺少目标段落版本，请重新打开插入确认。' })
      const article = activeInlineArticle(await store.read(), body.id)
      const diagram = inlineRecord(article, body.diagramId)
      if (!['generated', 'inserted'].includes(diagram.status)) return json(res, 409, { error: '这条建议当前不能插入，请先恢复或重新生成。' })
      if (!diagram.assetId || diagram.format !== 'png') return json(res, 409, { error: '请先生成插图。' })
      const settings = await readSettings(store.root)
      if (!diagram.publicUrl && !imageHost(settings)) {
        return json(res, 400, { error: '请先在设置中配置图床；已生成的插图会保留，配置后可直接插入。' })
      }
      startInlineInsertion(deps, article.id, diagram.id, body.expectedAnchorHash, body.acceptStale === true, imageHost(settings))
      return ok()
    }
    case 'insights/review-lessons':
      return json(res, 200, await reviewLessons(deps, body))
    case 'insights/review-link':
      return json(res, 200, await readPublicArticle(body.link, deps.fetchImpl))
    case 'insights/article-review':
      return json(res, 200, await reviewArticle(deps, body))
    case 'insights/growth-candidates':
      return json(res, 200, await listGrowthCandidates(deps, { preferredVersions: body?.preferredVersions }))
    case 'insights/group-propose': {
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        return json(res, 200, await proposeEvidenceGroups({ ...deps, signal: controller.signal }, body))
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'insights/growth': {
      const op = typeof body?.op === 'string' ? body.op : ''
      const payload = body?.payload && typeof body.payload === 'object' && !Array.isArray(body.payload) ? body.payload : null
      if (!payload) throw Object.assign(new Error('缺少操作参数'), { status: 400 })
      const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype'])
      if (op === 'reference.set') {
        const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
        const lessonId = typeof payload.lessonId === 'string' ? payload.lessonId.trim() : ''
        const nextState = payload.state
        if (!draftId || !lessonId || BAD_KEY.has(draftId) || BAD_KEY.has(lessonId) || !REFERENCE_STATES.includes(nextState)) {
          throw Object.assign(new Error('无效的引用参数'), { status: 400 })
        }
        const expectedRevision = payload.expectedRevision
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await ensureMigratedLessons(deps)
        await deps.insightsStore.update(async state => {
          const articles = (await store.read()).articles
          const draft = articles.find(a => a.id === draftId)
          if (!draft) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
          if (draft.publishedAt || draft.archivedAt) {
            throw Object.assign(new Error('只能为未发表且未归档的稿件设置参考'), { status: 400 })
          }
          const boundIds = new Set(enrichRows(state, articles).map(r => r.articleId).filter(Boolean))
          if (boundIds.has(draftId)) {
            throw Object.assign(new Error('该稿件已关联发表文章，请选择未发表的新稿'), { status: 400 })
          }
          if (!state.lessons || !Object.hasOwn(state.lessons, lessonId)) {
            throw Object.assign(new Error('找不到对应的收藏经验'), { status: 404 })
          }
          const key = referenceKey(draftId, lessonId)
          const refs = state.draftReferences ??= {}
          const existing = Object.hasOwn(refs, key) ? refs[key] : null
          const curRev = existing?.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('该引用已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          if (nextState === 'removed') {
            delete refs[key]
            return
          }
          if (existing && existing.state === nextState && expectedRevision === undefined) return
          refs[key] = { draftId, lessonId, state: nextState, revision: curRev + 1 }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'attempt.use') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        const adoption = payload.adoption
        const actual = payload.actual === undefined ? '' : payload.actual
        const expectedRevision = payload.expectedRevision
        if (!id || !['pending', 'used', 'skipped'].includes(adoption) || typeof actual !== 'string' || actual.trim().length > 300) {
          throw Object.assign(new Error('采用信息有误'), { status: 400 })
        }
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const items = state.experiments ?? []
          const idx = items.findIndex(e => e.id === id)
          if (idx === -1) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
          const exp = items[idx]
          if (!exp.draftId) throw Object.assign(new Error('请先为这条尝试关联目标稿件'), { status: 400 })
          if (payload.draftId && payload.draftId !== exp.draftId) {
            throw Object.assign(new Error('目标稿件不匹配'), { status: 400 })
          }
          if (exp.result) {
            throw Object.assign(new Error('这条尝试已有判断，请先重新打开后再修改采用记录'), { status: 409 })
          }
          const curRev = exp.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          items[idx] = recordUse(exp, adoption, actual)
          state.experiments = items
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'attempt.setPrimary') {
        const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
        const attemptId = typeof payload.attemptId === 'string' ? payload.attemptId.trim() : ''
        if (!draftId || !attemptId || BAD_KEY.has(draftId) || BAD_KEY.has(attemptId)) {
          throw Object.assign(new Error('无效的主尝试参数'), { status: 400 })
        }
        await deps.insightsStore.update(async state => {
          const articles = (await store.read()).articles
          if (!articles.some(a => a.id === draftId)) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
          const exp = (state.experiments ?? []).find(e => e.id === attemptId)
          if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
          if (exp.draftId !== draftId) throw Object.assign(new Error('该尝试不属于当前稿件'), { status: 400 })
          const primaries = state.primaryAttemptByDraft ??= {}
          primaries[draftId] = attemptId
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'decision.save') {
        const FORBIDDEN_NUM_KEYS = ['pair', 'before', 'after', 'delta', 'sourceWindow', 'targetWindow', 'reads', 'shares', 'shareRate']
        if (FORBIDDEN_NUM_KEYS.some(k => Object.hasOwn(payload, k))) {
          throw Object.assign(new Error('不允许客户端直接提交对照数值，请由服务端重新计算'), { status: 400 })
        }
        const experimentId = typeof payload.experimentId === 'string' ? payload.experimentId.trim() : ''
        const result = payload.result
        const reason = payload.reason === undefined ? '' : payload.reason
        const basisMode = payload.basis === undefined ? 'auto' : payload.basis
        const expectedRevision = payload.expectedRevision
        const previousId = payload.previousId === undefined ? undefined : (payload.previousId || null)
        const requestId = typeof payload.requestId === 'string' && payload.requestId.trim() ? payload.requestId.trim().slice(0, 80) : null
        const expectedPrimaryMetric = payload.expectedPrimaryMetric === undefined ? undefined : (payload.expectedPrimaryMetric || null)
        const expectedSignature = typeof payload.expectedEvidenceSignature === 'string' ? payload.expectedEvidenceSignature : null
        const expectedSourceVersion = payload.expectedSourceVersion === undefined ? undefined : (payload.expectedSourceVersion || null)
        const expectedTargetVersion = payload.expectedTargetVersion === undefined ? undefined : (payload.expectedTargetVersion || null)
        const otherChanges = Array.isArray(payload.otherChanges)
          ? payload.otherChanges.map(v => String(v ?? '').trim().slice(0, 60)).filter(Boolean).slice(0, 8)
          : []
        if (!experimentId || !['repeat', 'observe', 'stop'].includes(result) || typeof reason !== 'string' || reason.length > 500 || !['auto', 'data', 'self'].includes(basisMode)) {
          throw Object.assign(new Error('请检查本次判断参数'), { status: 400 })
        }
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(async state => {
          const decisions = state.reviewDecisions ??= {}
          if (requestId) {
            const dup = Object.values(decisions).find(d => d?.requestId === requestId)
            if (dup) {
              const same = dup.experimentId === experimentId
                && dup.result === result
                && dup.reason === reason.trim()
                && (basisMode === 'auto' || dup.basis === basisMode)
              if (!same) throw Object.assign(new Error('重复提交了不同内容的判断，请刷新后重试'), { status: 409 })
              return
            }
          }
          const items = state.experiments ?? []
          const exp = items.find(e => e.id === experimentId)
          if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
          if (exp.adoption !== 'used') {
            throw Object.assign(new Error('请先确认「我已采用」后再保存判断'), { status: 400 })
          }
          const curRev = exp.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          if (previousId !== undefined && previousId !== (exp.activeDecisionId ?? null)) {
            throw Object.assign(new Error('当前生效判断已变化，请刷新后再保存'), { status: 409 })
          }
          if (expectedPrimaryMetric !== undefined && expectedPrimaryMetric !== (exp.primaryMetric ?? null)) {
            throw Object.assign(new Error('主要观察指标已被修改，请刷新后核对再保存'), { status: 409 })
          }
          const articles = (await store.read()).articles
          const view = buildInsights(state, articles)
          const pairInfo = resolveExperimentPair({
            experiment: exp,
            details: view.details,
            drafts: view.drafts,
          })
          const curSourceVer = pairInfo.source?.importedAt ?? null
          const curTargetVer = pairInfo.targetDetail?.importedAt ?? null
          if (expectedSourceVersion !== undefined && expectedSourceVersion !== curSourceVer) {
            throw Object.assign(new Error('原稿明细已更新，请核对最新数字后再保存判断'), { status: 409 })
          }
          if (expectedTargetVersion !== undefined && expectedTargetVersion !== curTargetVer) {
            throw Object.assign(new Error('新稿明细已更新，请核对最新数字后再保存判断'), { status: 409 })
          }
          const metric = exp.primaryMetric ?? null
          const liveCmp = metric && Object.hasOwn(pairInfo.comparisons, metric) ? pairInfo.comparisons[metric] : null
          const livePair = basisMode === 'self'
            ? null
            : (liveCmp && Number.isFinite(liveCmp.delta)
              ? {
                metric,
                basis: liveCmp.basis,
                before: liveCmp.before,
                after: liveCmp.after,
                delta: liveCmp.delta,
                ...(liveCmp.basis === 'snapshot' ? { sourceAgeDays: liveCmp.sourceAgeDays, targetAgeDays: liveCmp.targetAgeDays } : {}),
              }
              : null)
          if (basisMode === 'data' && !livePair) {
            throw Object.assign(new Error('当前主指标尚不可比，可改选作者自评或补齐数据'), { status: 409 })
          }
          const sourceWindow = pairInfo.sourceWindow
            ? { ...pairInfo.sourceWindow, dates: pairInfo.sourceCheck?.dates ?? [] }
            : null
          const targetWindow = pairInfo.next?.score
            ? { ...pairInfo.next.score, dates: pairInfo.targetCheck?.dates ?? [] }
            : null
          if (expectedSignature !== null) {
            const liveSig = evidenceSignature({ primaryMetric: metric, pair: livePair, sourceWindow, targetWindow })
            if (liveSig !== expectedSignature) {
              throw Object.assign(new Error('对照数字已发生变化，请核对最新数据后再保存判断'), { status: 409 })
            }
          }
          const decisionId = randomUUID()
          const snapshot = decisionSnapshot(exp, livePair, result, reason, {
            id: decisionId,
            ...(requestId ? { requestId } : {}),
            sourceKey: pairInfo.source?.key ?? exp.sourceKey ?? null,
            sourceArticleKey: pairInfo.source?.articleKey ?? exp.sourceArticleKey ?? null,
            targetKey: pairInfo.targetDetail?.key ?? null,
            targetArticleKey: pairInfo.targetDetail?.articleKey ?? null,
            draftId: exp.draftId ?? null,
            topic: pairInfo.targetDetail?.topic || pairInfo.savedDraft?.reviewTopic || pairInfo.source?.topic || '',
            sourceWindow,
            targetWindow,
            otherChanges,
            decidedAt: new Date().toISOString(),
            previousId: exp.activeDecisionId ?? null,
          })
          decisions[decisionId] = snapshot
          exp.result = result
          exp.activeDecisionId = decisionId
          exp.revision = curRev + 1
          delete exp.decisionConflict
          delete exp.conflictingDecisionIds
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'decision.reopen') {
        const experimentId = typeof payload.experimentId === 'string' ? payload.experimentId.trim() : ''
        const expectedRevision = payload.expectedRevision
        if (!experimentId) throw Object.assign(new Error('缺少尝试标识'), { status: 400 })
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const exp = (state.experiments ?? []).find(e => e.id === experimentId)
          if (!exp) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
          const curRev = exp.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条尝试已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          exp.result = null
          exp.activeDecisionId = null
          exp.revision = curRev + 1
          delete exp.decisionConflict
          delete exp.conflictingDecisionIds
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'evidence.keep') {
        const articleKey = typeof payload.articleKey === 'string' ? payload.articleKey.trim() : ''
        const version = typeof payload.version === 'string' ? payload.version.trim() : ''
        const noteIndex = payload.noteIndex
        const side = payload.side === undefined ? 'support' : payload.side
        const label = typeof payload.label === 'string' ? payload.label.trim().slice(0, 80) : ''
        const excerpt = payload.excerpt === undefined ? null : payload.excerpt
        if (!articleKey || !EVIDENCE_SIDES.includes(side)) {
          throw Object.assign(new Error('无效的证据参数'), { status: 400 })
        }
        const resolved = await resolveReviewNoteExcerpt(deps, { articleKey, version: version || null, noteIndex, excerpt })
        await deps.insightsStore.update(state => {
          const dict = state.reviewEvidence ??= {}
          const existing = Object.hasOwn(dict, resolved.id) ? dict[resolved.id] : null
          const nextLabel = label || existing?.label || ''
          const nextSide = side
          const prevHistory = Array.isArray(existing?.groupingHistory) ? existing.groupingHistory : []
          const groupingChanged = Boolean(
            existing && (nextLabel !== (existing.label ?? '') || nextSide !== (existing.side ?? 'support')),
          )
          const groupingHistory = groupingChanged
            ? [...prevHistory, { label: existing.label ?? '', side: existing.side ?? 'support' }].slice(-10)
            : prevHistory
          dict[resolved.id] = {
            ...(existing ?? {}),
            ...resolved,
            label: nextLabel,
            side: nextSide,
            ...(groupingHistory.length ? { groupingHistory } : {}),
            createdAt: existing?.createdAt ?? new Date().toISOString(),
            revision: (existing?.revision ?? 0) + 1,
          }
          if (!groupingHistory.length) delete dict[resolved.id].groupingHistory
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'evidence.update') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        const expectedRevision = payload.expectedRevision
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
        if (payload.side !== undefined && !EVIDENCE_SIDES.includes(payload.side)) {
          throw Object.assign(new Error('无效的证据立场'), { status: 400 })
        }
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const dict = state.reviewEvidence ?? {}
          if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条证据'), { status: 404 })
          const cur = dict[id]
          const curRev = cur.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条证据已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          const nextLabel = payload.label !== undefined ? String(payload.label ?? '').trim().slice(0, 80) : (cur.label ?? '')
          const nextSide = payload.side !== undefined ? payload.side : (cur.side ?? 'support')
          if (nextLabel === (cur.label ?? '') && nextSide === (cur.side ?? 'support')) return
          const prevHistory = Array.isArray(cur.groupingHistory) ? cur.groupingHistory : []
          const groupingHistory = [...prevHistory, { label: cur.label ?? '', side: cur.side ?? 'support' }].slice(-10)
          dict[id] = {
            ...cur,
            label: nextLabel,
            side: nextSide,
            groupingHistory,
            revision: curRev + 1,
          }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'evidence.undo') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        const expectedRevision = payload.expectedRevision
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const dict = state.reviewEvidence ?? {}
          if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条证据'), { status: 404 })
          const cur = dict[id]
          const curRev = cur.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条证据已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          const history = Array.isArray(cur.groupingHistory) ? [...cur.groupingHistory] : []
          if (!history.length) throw Object.assign(new Error('没有可撤销的归组修改'), { status: 400 })
          const prev = history.pop()
          const next = {
            ...cur,
            label: String(prev?.label ?? '').trim().slice(0, 80),
            side: EVIDENCE_SIDES.includes(prev?.side) ? prev.side : 'support',
            revision: curRev + 1,
          }
          if (history.length) next.groupingHistory = history
          else delete next.groupingHistory
          dict[id] = next
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'evidence.delete') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
        await deps.insightsStore.update(state => {
          const dict = state.reviewEvidence ?? {}
          if (!Object.hasOwn(dict, id)) return
          delete dict[id]
          if (state.writingPrinciples && typeof state.writingPrinciples === 'object') {
            for (const p of Object.values(state.writingPrinciples)) {
              if (Array.isArray(p?.evidenceIds) && p.evidenceIds.includes(id)) {
                p.needsReview = true
                p.missingSource = true
              }
            }
          }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'principle.save') {
        const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : ''
        if (id && BAD_KEY.has(id)) throw Object.assign(new Error('无效的准则标识'), { status: 400 })
        const expectedRevision = payload.expectedRevision
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        let clean
        try {
          clean = normalizePrincipleInput({
            name: payload.name,
            scope: payload.scope,
            action: payload.action,
            exception: payload.exception ?? '',
            evidenceIds: payload.evidenceIds ?? [],
          })
        } catch (err) {
          throw Object.assign(new Error(err.message), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const dict = state.writingPrinciples ??= {}
          const existing = id ? (Object.hasOwn(dict, id) ? dict[id] : null) : null
          if (id && !existing) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
          const curRev = existing?.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条准则已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          const evDict = state.reviewEvidence ?? {}
          const finalEvidenceIds = payload.evidenceIds !== undefined
            ? clean.evidenceIds
            : (Array.isArray(existing?.evidenceIds) ? existing.evidenceIds : [])
          for (const evId of finalEvidenceIds) {
            if (!Object.hasOwn(evDict, evId)) {
              throw Object.assign(new Error('引用的证据不存在或已被删除'), { status: 404 })
            }
          }
          const nextId = existing?.id ?? `pri_${randomUUID().slice(0, 12)}`
          const nowIso = new Date().toISOString()
          dict[nextId] = {
            ...(existing ?? {}),
            id: nextId,
            name: clean.name,
            scope: clean.scope,
            action: clean.action,
            exception: clean.exception,
            evidenceIds: finalEvidenceIds,
            origin: existing?.origin ?? (finalEvidenceIds.length ? 'evidence' : 'manual'),
            enabled: existing ? Boolean(existing.enabled) : false,
            needsReview: existing ? Boolean(existing.needsReview) : false,
            createdAt: existing?.createdAt ?? nowIso,
            updatedAt: nowIso,
            revision: curRev + 1,
          }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'principle.toggle') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        const enabled = Boolean(payload.enabled)
        const confirmReview = payload.confirmReview === true
        const expectedRevision = payload.expectedRevision
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
        if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
          throw Object.assign(new Error('无效的版本号'), { status: 400 })
        }
        await deps.insightsStore.update(state => {
          const dict = state.writingPrinciples ?? {}
          if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
          const cur = dict[id]
          const curRev = cur.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== curRev) {
            throw Object.assign(new Error('这条准则已被其他操作更新，请刷新后重试'), { status: 409 })
          }
          const evDict = state.reviewEvidence ?? {}
          const hasMissing = Array.isArray(cur.evidenceIds) && cur.evidenceIds.some(evId => !Object.hasOwn(evDict, evId))
          const needsReview = Boolean(cur.needsReview || hasMissing)
          if (enabled && needsReview && !confirmReview) {
            throw Object.assign(new Error('该准则关联的来源证据已缺失，请人工复核确认后再恢复启用'), { status: 409 })
          }
          dict[id] = {
            ...cur,
            enabled,
            ...(confirmReview ? { needsReview: false, missingSource: hasMissing } : {}),
            updatedAt: new Date().toISOString(),
            revision: curRev + 1,
          }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'principle.delete') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
        const appliedMap = await readAppliedPrinciplesMap(join(store.root, 'skills'))
        const appliedTargets = ['writer', 'headline']
          .filter(t => (appliedMap[t] ?? []).includes(id))
          .map(t => `${t}.md`)
        if (appliedTargets.length) {
          throw Object.assign(
            new Error(`该准则已写入 ${appliedTargets.join('、')}，请先从对应技能文件撤回后再删除。`),
            { status: 409, code: 'PRINCIPLE_IN_SKILL' },
          )
        }
        await deps.insightsStore.update(state => {
          if (state.writingPrinciples && Object.hasOwn(state.writingPrinciples, id)) {
            delete state.writingPrinciples[id]
          }
          if (state.principleDismissals && typeof state.principleDismissals === 'object') {
            for (const [k, row] of Object.entries(state.principleDismissals)) {
              if (row?.principleId === id) delete state.principleDismissals[k]
            }
          }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'principle.dismiss') {
        const draftId = typeof payload.draftId === 'string' ? payload.draftId.trim() : ''
        const principleId = typeof payload.principleId === 'string' ? payload.principleId.trim() : ''
        const dismissed = payload.dismissed !== false
        if (!draftId || !principleId || BAD_KEY.has(draftId) || BAD_KEY.has(principleId)) {
          throw Object.assign(new Error('无效的隐藏参数'), { status: 400 })
        }
        await deps.insightsStore.update(async state => {
          const articles = (await store.read()).articles
          if (!articles.some(a => a.id === draftId)) throw Object.assign(new Error('找不到目标稿件'), { status: 404 })
          if (!state.writingPrinciples || !Object.hasOwn(state.writingPrinciples, principleId)) {
            throw Object.assign(new Error('找不到这条准则'), { status: 404 })
          }
          const key = dismissalKey(draftId, principleId)
          const dismissals = state.principleDismissals ??= {}
          if (!dismissed) {
            delete dismissals[key]
            return
          }
          const curRev = dismissals[key]?.revision ?? 0
          dismissals[key] = { draftId, principleId, dismissedAt: new Date().toISOString(), revision: curRev + 1 }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      if (op === 'principle.markUsed') {
        const id = typeof payload.id === 'string' ? payload.id.trim() : ''
        if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少准则标识'), { status: 400 })
        await deps.insightsStore.update(state => {
          const dict = state.writingPrinciples ?? {}
          if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条准则'), { status: 404 })
          dict[id] = { ...dict[id], lastUsedAt: new Date().toISOString() }
        })
        return json(res, 200, await insightsView(deps, body.range))
      }
      throw Object.assign(new Error(`不支持的复盘成长操作：${op}`), { status: 400 })
    }
    case 'insights/experiment':
      await deps.insightsStore.update(async state => {
        const items = state.experiments ?? []
        const existing = body.id ? items.find(item => item.id === body.id) : null
        if (body.id && !existing) throw Object.assign(new Error('找不到这条尝试'), { status: 404 })
        const sourceArticleKey = existing ? existing.sourceArticleKey : body.sourceArticleKey
        let lessonId = existing?.lessonId
        if (!existing && body.lessonId) {
          const lid = typeof body.lessonId === 'string' ? body.lessonId.trim() : ''
          if (!state.lessons || !Object.hasOwn(state.lessons, lid)) {
            throw Object.assign(new Error('找不到对应的收藏经验'), { status: 404 })
          }
          lessonId = lid
        }
        const linkedLesson = lessonId && state.lessons?.[lessonId] ? state.lessons[lessonId] : null
        const resolvedArticleKey = sourceArticleKey || linkedLesson?.key || null
        const article = resolvedArticleKey && state.tendency?.articles.find(a => a.key === resolvedArticleKey)
        const sourceKey = existing ? existing.sourceKey : resolvedArticleKey ? null : body.sourceKey
        const source = (state.details ?? []).find(detail => detail.key === sourceKey)
        const action = typeof body.action === 'string' ? body.action.trim() : ''
        if ((!source && !article && !existing?.sourceArticleKey && !linkedLesson) || !action || action.length > 300) {
          throw Object.assign(new Error('请选择来源文章，并填写 300 字以内的改法'), { status: 400 })
        }
        const draftId = body.draftId || null
        if (draftId && !(await store.read()).articles.some(draft => draft.id === draftId)) {
          throw Object.assign(new Error('找不到关联稿件'), { status: 404 })
        }
        let primaryMetric = existing?.primaryMetric ?? null
        if (body.primaryMetric !== undefined) {
          try { primaryMetric = normalizePrimaryMetric(body.primaryMetric) }
          catch (err) { throw Object.assign(new Error(err.message), { status: 400 }) }
        }
        let part = existing?.part ?? ''
        if (body.part !== undefined) {
          const cleanPart = typeof body.part === 'string' ? body.part.trim() : ''
          if (cleanPart && !REVIEW_PARTS.includes(cleanPart)) throw Object.assign(new Error('无效的写作环节'), { status: 400 })
          part = cleanPart
        }
        const requestId = !existing && typeof body.requestId === 'string' && body.requestId.trim() ? body.requestId.trim().slice(0, 80) : null
        if (!existing && requestId) {
          const dup = items.find(row => row.requestId === requestId)
          if (dup) {
            const same = dup.action === action
              && (dup.draftId ?? null) === draftId
              && (dup.sourceKey ?? null) === (sourceKey ?? null)
              && (dup.sourceArticleKey ?? null) === (resolvedArticleKey ?? null)
              && (dup.primaryMetric ?? null) === (primaryMetric ?? null)
              && (dup.part ?? '') === part
              && (dup.lessonId ?? null) === (lessonId ?? null)
            if (!same) throw Object.assign(new Error('重复提交了不同内容的写作尝试，请刷新后重试'), { status: 409 })
            return
          }
        }
        const draftChanged = Boolean(existing && (existing.draftId ?? null) !== draftId)
        const hasActiveDecision = Boolean(existing?.activeDecisionId)
        const requestedResult = body.result === undefined ? (existing?.result ?? null) : (body.result ?? null)
        if (hasActiveDecision) {
          const actionChanged = existing.action !== action
          const metricChanged = (existing.primaryMetric ?? null) !== primaryMetric
          const partChanged = (existing.part ?? '') !== part
          const resultChanged = requestedResult !== (existing.result ?? null)
          if (draftChanged || actionChanged || metricChanged || partChanged || resultChanged) {
            throw Object.assign(new Error('这条尝试已有生效判断，请先点击「重新打开判断」后再修改计划、关联稿件或结论'), { status: 409 })
          }
        }
        const result = hasActiveDecision
          ? existing.result
          : (existing && !draftChanged && existing.action === action ? requestedResult : null)
        if (result != null && !Object.hasOwn(EXPERIMENT_RESULTS, result)) {
          throw Object.assign(new Error('请选一个有效结论'), { status: 400 })
        }
        // 新实验不得绕过采用校验直接通过旧保存路径写结论
        if (result != null && existing && Object.hasOwn(existing, 'adoption') && existing.adoption !== 'used' && result !== existing.result) {
          throw Object.assign(new Error('请先确认「我已采用」后再保存判断'), { status: 400 })
        }
        let methodId = existing?.methodId
        let previousExperimentId = existing?.previousExperimentId
        if (!existing && body.previousExperimentId) {
          const prevId = String(body.previousExperimentId).trim()
          const byPrev = items.find(row => row.id === prevId)
          if (!byPrev) throw Object.assign(new Error('找不到要沿用的原写作尝试'), { status: 404 })
          if (!byPrev.methodId) byPrev.methodId = byPrev.id
          methodId = byPrev.methodId
          previousExperimentId = byPrev.id
        }
        if (!methodId) {
          const byLesson = lessonId ? items.find(row => row.lessonId === lessonId && row.methodId) : null
          methodId = byLesson?.methodId ?? randomUUID()
        }
        const nowIso = new Date().toISOString()
        const baseFields = existing
          ? {
            ...existing,
            updatedAt: nowIso,
            revision: (existing.revision ?? 0) + 1,
            ...(draftChanged ? { adoption: 'pending', actual: '', activeDecisionId: null } : {}),
          }
          : { ...newAttemptFields(methodId, primaryMetric), createdAt: nowIso, updatedAt: nowIso }
        const item = {
          ...baseFields,
          id: existing?.id ?? randomUUID(),
          sourceKey: sourceKey ?? null,
          action,
          draftId,
          result,
          methodId,
          primaryMetric,
          ...(part ? { part } : {}),
          ...(lessonId ? { lessonId } : {}),
          ...(requestId ? { requestId } : {}),
          ...(previousExperimentId ? { previousExperimentId } : {}),
          ...(resolvedArticleKey ? { sourceArticleKey: resolvedArticleKey, sourceTitle: article?.title ?? linkedLesson?.title ?? existing?.sourceTitle } : {}),
        }
        if (!part) delete item.part
        state.experiments = existing ? items.map(row => row.id === item.id ? item : row) : [item, ...items]
        const primaries = state.primaryAttemptByDraft ??= {}
        if (draftChanged && existing.draftId && primaries[existing.draftId] === existing.id) {
          delete primaries[existing.draftId]
        }
        if (draftId) {
          if (body.setPrimary === true || !primaries[draftId]) {
            primaries[draftId] = item.id
          }
        }
      })
      return json(res, 200, await insightsView(deps, body.range))
    case 'insights/detail-topic': {
      let matchedDraftId = null
      let nextTopic = ''
      await deps.insightsStore.update(async state => {
        const detail = (state.details ?? []).find(item => item.key === body.key)
        if (!detail) throw Object.assign(new Error('没有这份单篇明细'), { status: 404 })
        nextTopic = normalizeReviewTopic(body.topic)
        detail.topic = nextTopic
        if (nextTopic) {
          const articles = (await store.read()).articles
          const view = buildInsights(state, articles)
          matchedDraftId = view.details.find(d => d.key === detail.key)?.draftId ?? null
        }
      })
      if (matchedDraftId && nextTopic) {
        await store.update(state => {
          const draft = state.articles.find(a => a.id === matchedDraftId)
          if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = nextTopic
        })
      }
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/detail-match': {
      let topicBackfills = null
      await deps.insightsStore.update(async state => {
        const detail = (state.details ?? []).find(item => item.key === body.key)
        if (!detail) throw Object.assign(new Error('没有这份单篇明细'), { status: 404 })
        if (body.articleKey === 'auto') delete detail.articleKey
        else if (body.articleKey == null || state.tendency?.articles.some(row => row.key === body.articleKey)) detail.articleKey = body.articleKey
        else throw Object.assign(new Error('没有这篇数据趋势文章'), { status: 404 })
        topicBackfills = await syncDetailDraftTopics(store, state, new Set([detail.key]))
      })
      await applyDraftTopicBackfills(store, topicBackfills)
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'articles/reimport/preview': {
      const article = mustFind(await store.read(), body.id)
      assertCanReimport(deps, article)
      const plan = planMarkdownReimport(article, body.markdown, { updateTitle: body.updateTitle === true })
      return json(res, 200, {
        token: plan.token, currentTitle: article.title, incomingTitle: plan.incomingTitle, finalTitle: plan.finalTitle,
        changed: plan.changed, bodyChanged: plan.bodyChanged, kept: plan.kept, removed: plan.removed, added: plan.added,
        removedMedia: plan.removedMedia, transfers: plan.bodyChanged ? feishuImageUrls(plan.entries).length : 0,
        bannerReview: Boolean(article.banners?.[article.bannerStyle ?? DEFAULT_BANNER]),
      })
    }
    case 'articles/reimport': {
      const result = await store.update(state => {
        const article = mustFind(state, body.id)
        assertCanReimport(deps, article)
        const plan = planMarkdownReimport(article, body.markdown, { updateTitle: body.updateTitle === true })
        if (plan.token !== body.token) throw importConflict('稿件或导入选项已变化，请重新预检。')
        if (plan.removedMedia.length && body.acknowledgeRemovedMedia !== true) {
          throw importConflict('请先确认将移出的图片和动画卡。')
        }
        if (!plan.changed) throw importConflict('与当前稿件一致，无需覆盖。')
        const applied = applyMarkdownReimport(article, plan)
        if (applied.urls.length) {
          article.imageImport = { error: '图片转存中断，可以重试。', remaining: applied.urls.length }
        }
        article.notice = { text: '已覆盖正文，可在改稿对比查看，或用顶部撤销恢复。', at: new Date().toISOString() }
        return applied
      })
      startImageImport(deps, result.article, result.urls)
      return ok()
    }
    case 'articles/duplicate': {
      let cleanup = null
      let rollback = null
      const prepState = await prepStore.read()
      try {
        await store.update(async state => {
          const source = mustFind(state, body.id, selection)
          notBusy(pipeline, source.id)
          if (activeCoverJob(store, source.id, ownerId) || activeImageJob(store, source.id, ownerId) || activeDiagramJob(store, source.id, ownerId)) {
            throw Object.assign(new Error('请等封面生成、图片转存或插图任务完成后再创建副本。'), { status: 409 })
          }
          const latestBrief = resolveSponsoredBrief(source, prepState)
          const duplicated = await duplicateArticle(store.root, source, { sponsoredSnapshot: latestBrief, existingTitles: state.articles.map(article => article.title) })
          const prevCurrentId = state.currentId
          cleanup = duplicated.cleanup
          rollback = () => {
            const index = state.articles.indexOf(duplicated.article)
            if (index !== -1) state.articles.splice(index, 1)
            if (!selection) state.currentId = prevCurrentId
          }
          state.articles.push(duplicated.article)
          if (selection) {
            selection.set(duplicated.article.id)
            if (!state.currentId) state.currentId = duplicated.article.id
          } else {
            state.currentId = duplicated.article.id
          }
        })
      } catch (err) {
        rollback?.()
        await cleanup?.()
        throw err
      }
      return ok()
    }
    case 'articles/review-topic': {
      const nextTopic = normalizeReviewTopic(body.reviewTopic)
      let targetId = ''
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        mustActive(article, '归档稿件不能修改题材标签，请先恢复。')
        article.reviewTopic = nextTopic
        targetId = article.id
        touch(article)
      })
      if (targetId && nextTopic) {
        await deps.insightsStore.update(async ins => {
          const articles = (await store.read()).articles
          const view = buildInsights(ins, articles)
          for (const d of view.details) {
            if (d.draftId === targetId && !String(d.topic ?? '').trim()) {
              const raw = (ins.details ?? []).find(item => item.key === d.key)
              if (raw && !String(raw.topic ?? '').trim()) raw.topic = nextTopic
            }
          }
        })
      }
      return ok()
    }
    case 'articles/new': {
      const hasBody = typeof body.markdown === 'string' && body.markdown.trim()
      if (!hasBody && !String(body.topic ?? '').trim() && !String(body.material ?? '').trim()) throw Object.assign(new Error('写一句选题，或者贴入已有的文章。'), { status: 400 })
      // 从选题写需要模型生成正文；没有可用模型时直接拒绝，避免先建稿件再失败留下空壳。
      if (!hasBody && !modelInfo(deps.ctx)) throw Object.assign(new Error('还没有可用的模型，请先在 DeepSeek Harness 里配置好模型。'), { status: 400 })
      const markdown = hasBody ? cleanImportedMarkdown(body.markdown) : body.markdown
      const reviewTopic = normalizeReviewTopic(body.reviewTopic)
      const attemptNote = String(body.attemptNote ?? '').trim().slice(0, 400)
      const attemptId = typeof body.attemptId === 'string' && body.attemptId.trim() ? body.attemptId.trim() : ''
      const article = createArticle({ topic: body.topic, reviewTopic, material: body.material, markdown })
      const autoIntent = await normalizeAutoGenerate(store.root, body.auto)
      if (autoIntent) article.autoGenerate = autoIntent
      const urls = hasBody ? feishuImageUrls(article.blocks) : []
      if (urls.length) article.imageImport = { error: '图片转存中断，可以重试。', remaining: urls.length }
      let claimedAttemptRollback = null
      if (attemptId) {
        if (!deps.insightsStore) {
          throw Object.assign(new Error('找不到要带入的写作尝试，请刷新后重试。'), { status: 404 })
        }
        await deps.insightsStore.update(ins => {
          const exp = (ins.experiments ?? []).find(e => e.id === attemptId)
          if (!exp) {
            throw Object.assign(new Error('找不到要带入的写作尝试，可能已被删除，请刷新后重试。'), { status: 404 })
          }
          if (exp.draftId) {
            throw Object.assign(new Error('这条写作尝试已关联其他稿件，请刷新后重新选择。'), { status: 409 })
          }
          if (exp.result) {
            throw Object.assign(new Error('这条写作尝试已有结论，不能再关联到新稿。'), { status: 409 })
          }
          if (exp.adoption === 'skipped') {
            throw Object.assign(new Error('这条写作尝试已标记为本次没试，不能直接带入新稿。'), { status: 409 })
          }
          claimedAttemptRollback = {
            id: exp.id,
            draftId: exp.draftId ?? null,
            action: exp.action,
            revision: exp.revision ?? 0,
            hadPrimary: Boolean(ins.primaryAttemptByDraft && Object.hasOwn(ins.primaryAttemptByDraft, article.id)),
            prevPrimary: ins.primaryAttemptByDraft?.[article.id],
          }
          exp.draftId = article.id
          if (attemptNote && attemptNote.length <= 300) exp.action = attemptNote
          exp.revision = (exp.revision ?? 0) + 1
          const primaries = ins.primaryAttemptByDraft ??= {}
          primaries[article.id] = exp.id
        })
      }
      try {
        await store.update(state => {
          if (state.lastLayoutPreferences) article.layoutPreferences = { ...state.lastLayoutPreferences }
          if (state.lastEndMark) article.endMark = normalizeEndMark(state.lastEndMark, 'horizon')
          if (state.lastImageFrame) article.imageFrame = normalizeImageFrame(state.lastImageFrame, 'window')
          state.articles.push(article)
          if (selection) {
            selection.set(article.id)
            if (!state.currentId) state.currentId = article.id
          } else {
            state.currentId = article.id
          }
        })
      } catch (err) {
        if (claimedAttemptRollback && deps.insightsStore) {
          await deps.insightsStore.update(ins => {
            const exp = (ins.experiments ?? []).find(e => e.id === claimedAttemptRollback.id)
            if (exp && exp.draftId === article.id) {
              exp.draftId = claimedAttemptRollback.draftId
              exp.action = claimedAttemptRollback.action
              exp.revision = claimedAttemptRollback.revision
            }
            if (ins.primaryAttemptByDraft && ins.primaryAttemptByDraft[article.id] === claimedAttemptRollback.id) {
              if (claimedAttemptRollback.hadPrimary) ins.primaryAttemptByDraft[article.id] = claimedAttemptRollback.prevPrimary
              else delete ins.primaryAttemptByDraft[article.id]
            }
          }).catch(() => {})
        }
        throw err
      }
      startImageImport(deps, article, urls)
      if (!hasBody) pipeline.draft(article.id, { attemptNote, draftPlaceholders: body.draftPlaceholders === true, screenshotPlaceholders: body.screenshotPlaceholders === true })
      else if (!article.titles.length && body.titles !== false) pipeline.titles(article.id, { attemptNote })
      if (autoIntent) startAutoGenerate(deps, article.id)
      return ok()
    }
    case 'cover/select': {
      await store.update(async state => {
        const article = mustFind(state, body.id, selection)
        if (activeCoverJob(store, article.id, ownerId)) {
          throw Object.assign(new Error('请等当前封面生成结束后再切换。'), { status: 409 })
        }
        const runs = coverRuns(article)
        const run = runs.find(entry => entry.images.some(image => image.id === body.asset))
        if (!run) throw Object.assign(new Error('这篇文章没有这张封面。'), { status: 404 })
        const { title, prompt, style, styleName, model, createdAt, resolution, count, format, provider } = run
        try {
          await readCover(store.root, body.asset, format)
        } catch {
          throw Object.assign(new Error('封面文件不存在。'), { status: 404 })
        }
        article.coverRuns = runs
        article.cover = {
          id: body.asset, title, prompt, style,
          ...(styleName ? { styleName } : {}),
          model, createdAt, resolution, count, format, provider,
        }
        touch(article)
      })
      return ok()
    }
    case 'cover/square-focus': {
      const raw = body?.focus
      if (raw === undefined || raw === null || raw === '' || !Number.isFinite(Number(raw))) {
        return json(res, 400, { error: '请提供有效的 1:1 裁切位置（0 到 1 之间）。' })
      }
      const focus = normalizeCoverSquareFocus(Number(raw))
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        article.coverSquareFocus = focus
        touch(article)
      })
      return ok()
    }
    case 'cover/generate': {
      const resolved = await resolveCoverStyle(store.root, body.style)
      if (!resolved) return json(res, 400, { error: '请先选择封面风格。' })
      const article = mustFind(await store.read(), body.id, selection)
      mustActive(article, '归档稿件不能生成封面，请先恢复。')
      const remoteCover = readActiveJobLeaseSync(store.root, article.id, 'cover', ownerId)
      if (remoteCover) return json(res, 409, { error: busyLeaseMessage(remoteCover, '封面生成'), code: 'CROSS_HOST_JOB_BUSY' })
      if (!article.title?.trim() || !article.blocks.length) return json(res, 400, { error: '请先选定标题并填写正文。' })
      const { resolution = '2K', count = 1, format = 'png' } = body
      if (!COVER_RESOLUTIONS.includes(resolution) || !COVER_FORMATS.includes(format) ||
          !Number.isInteger(count) || count < 1 || count > MAX_COVER_COUNT) {
        return json(res, 400, { error: '请选择有效的分辨率、格式和生成张数（1 至 4）。' })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      if (!providerFormats(provider).includes(format)) return json(res, 400, { error: '当前封面提供方只支持 png 格式。' })
      const meta = providerMeta(provider)
      const { apiKey, model, baseUrl, compat } = imageProviderConfig(settings, provider)
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })
      const { referenceImage: resolvedRef, referenceKind } = await resolveCoverReferenceImage(store.root, resolved, settings, provider)
      const started = startCover(deps, article, apiKey, {
        style: resolved.id,
        styleName: resolved.name,
        resolution: meta.fixedResolution ? null : resolution,
        count,
        format,
        model,
        provider,
        baseUrl,
        compat,
        referenceImage: referenceKind === 'portrait' ? resolvedRef : null,
        runtimeReferenceImage: referenceKind === 'style' ? resolvedRef : null,
        referenceKind,
        persona: settings.persona,
        customStyle: resolved.source === 'custom' ? resolved : null,
      })
      return ok()
    }
    case 'cover-styles/analyze': {
      const result = await analyzeCustomCoverStyle(ctx, {
        referenceImages: body.referenceImages,
        requirement: body.requirement,
        draft: body.draft,
        adjustment: body.adjustment,
      })
      return json(res, 200, result)
    }
    case 'cover-styles/test-generate': {
      const runningBefore = findRunningTestJob(store)
      if (runningBefore) {
        return json(res, 409, { error: '当前已有样图正在试生成，请等待完成后再试。', activeJobId: runningBefore.jobId })
      }
      const resolution = body.resolution ?? '1K'
      if (!COVER_RESOLUTIONS.includes(resolution)) {
        return json(res, 400, { error: '请选择有效的试生成分辨率（1K、1.5K 或 2K）。' })
      }
      const template = typeof body.draft?.template === 'string' ? body.draft.template.replace(/\r\n?/g, '\n').trim() : ''
      if (!template || template.length > CUSTOM_COVER_STYLE_LIMITS.maxTemplate) {
        return json(res, 400, { error: `提示词模板不能为空，且不超过 ${CUSTOM_COVER_STYLE_LIMITS.maxTemplate} 字。` })
      }
      if (extractTemplateSlots(template).length < CUSTOM_COVER_STYLE_LIMITS.minSlots) {
        return json(res, 400, { error: `提示词模板至少需要包含 ${CUSTOM_COVER_STYLE_LIMITS.minSlots} 个 {{...}} 占位符。` })
      }
      const guidance = typeof body.draft?.guidance === 'string' ? body.draft.guidance.replace(/\r\n?/g, '\n').trim() : ''
      if (guidance.length > CUSTOM_COVER_STYLE_LIMITS.maxGuidance) {
        return json(res, 400, { error: `填空指引不能超过 ${CUSTOM_COVER_STYLE_LIMITS.maxGuidance} 字。` })
      }
      const blocked = findBlocked(await loadCoverBlocklist(), template)
      if (blocked) {
        return json(res, 400, { error: `提示词模板包含封面禁用词「${blocked}」，请修改后再试生成。` })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      const meta = Object.hasOwn(COVER_PROVIDER_META, provider) ? COVER_PROVIDER_META[provider] : null
      if (!meta) return json(res, 400, { error: '请选择有效的生图提供方。' })
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })

      // 异步校验完成后同步复查单活锁，消除 TOCTOU 并发双生图竞态
      const runningNow = findRunningTestJob(store)
      if (runningNow) {
        return json(res, 409, { error: '当前已有样图正在试生成，请等待完成后再试。', activeJobId: runningNow.jobId })
      }

      const reg = testJobRegistry(store)
      const jobId = randomUUID()
      const job = { jobId, status: 'running', stage: 'prompt', createdAt: Date.now(), finishedAt: null, result: null, error: null, consumed: false }
      reg.jobs.set(jobId, job)
      reg.latestId = jobId

      void (async () => {
        try {
          const preview = await previewCustomCoverStyle(ctx, store.root, settings, {
            draft: body.draft,
            testTitle: body.testTitle,
            testMarkdown: body.testMarkdown,
            resolution,
            styleReferenceImage: body.styleReferenceImage ?? null,
            onStage: stage => { job.stage = stage },
          }, deps.fetchImpl)
          job.result = {
            draftToken: preview.draftToken,
            previewUrl: `dsh-xiaoyue-write-flow/cover-styles/draft-preview?${new URLSearchParams({ token: preview.draftToken })}`,
            prompt: preview.prompt,
            format: preview.format,
            provider: preview.provider,
            model: preview.model,
          }
          job.status = 'succeeded'
        } catch (err) {
          const isMinimaxTimeout = provider === 'minimax' && (err.code === 'MINIMAX_TIMEOUT' || (job.stage === 'generating' && err.name === 'TimeoutError'))
          job.error = isMinimaxTimeout
            ? (err.code === 'MINIMAX_TIMEOUT' ? err.message : 'MiniMax 样例封面生成已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。')
            : (err.name === 'TimeoutError' ? '试生成样图超时，请重试。' : (err.message || '试生成样图失败。'))
          job.status = 'failed'
        } finally {
          job.finishedAt = Date.now()
          pruneCoverStyleTestJobs(store)
        }
      })()

      return json(res, 200, publicTestJob(job))
    }
    case 'cover-styles/save': {
      const saved = await saveCustomCoverStyle(store.root, body)
      coverTestStore.markConsumed(store, body.previewDraftToken)
      return json(res, 200, {
        style: withCoverStylePreviewUrl(saved.style),
        styles: saved.styles.map(withCoverStylePreviewUrl),
        warnings: saved.warnings,
      })
    }
    case 'cover-styles/delete': {
      const after = await deleteCustomCoverStyle(store.root, body.id)
      return json(res, 200, {
        styles: after.styles.map(withCoverStylePreviewUrl),
        warnings: after.warnings,
      })
    }
    case 'inline-styles/analyze': {
      const result = await analyzeCustomInlineStyle(ctx, {
        referenceImages: body.referenceImages,
        requirement: body.requirement,
        draft: body.draft,
        adjustment: body.adjustment,
      })
      return json(res, 200, result)
    }
    case 'inline-styles/test-generate': {
      const runningBefore = findRunningInlineTestJob(store)
      if (runningBefore) {
        return json(res, 409, { error: '当前已有插图样图正在试生成，请等待完成后再试。', activeJobId: runningBefore.jobId })
      }
      const validatedDraft = validateCustomInlineStylePreviewDraft(body.draft)
      if (validatedDraft.useStyleReference && body.styleReferenceImage) {
        prepareInlineStyleReferenceImage(body.styleReferenceImage)
      }
      const testMarkdown = typeof body.testMarkdown === 'string' ? body.testMarkdown.trim() : ''
      if (!testMarkdown) return json(res, 400, { error: '请填写一段测试正文。' })
      if (testMarkdown.length > CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown) {
        return json(res, 400, { error: `测试正文不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown} 字。` })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      const meta = Object.hasOwn(COVER_PROVIDER_META, provider) ? COVER_PROVIDER_META[provider] : null
      if (!meta) return json(res, 400, { error: '请选择有效的生图提供方。' })
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })
      const runningNow = findRunningInlineTestJob(store)
      if (runningNow) {
        return json(res, 409, { error: '当前已有插图样图正在试生成，请等待完成后再试。', activeJobId: runningNow.jobId })
      }
      const reg = inlineTestJobRegistry(store)
      const jobId = randomUUID()
      const job = { jobId, status: 'running', stage: 'analyzing', createdAt: Date.now(), finishedAt: null, result: null, error: null, consumed: false }
      reg.jobs.set(jobId, job)
      reg.latestId = jobId
      void (async () => {
        try {
          const preview = await previewCustomInlineStyle(ctx, store.root, settings, {
            draft: body.draft,
            testMarkdown,
            styleReferenceImage: body.styleReferenceImage ?? null,
            onStage: stage => { job.stage = stage },
          }, deps.fetchImpl)
          job.result = {
            draftToken: preview.draftToken,
            previewUrl: `dsh-xiaoyue-write-flow/inline-styles/draft-preview?${new URLSearchParams({ token: preview.draftToken })}`,
            prompt: preview.prompt,
            diagram: preview.diagram,
            format: preview.format,
            provider: preview.provider,
            model: preview.model,
          }
          job.status = 'succeeded'
        } catch (err) {
          const isMinimaxTimeout = provider === 'minimax' && (err.code === 'MINIMAX_TIMEOUT' || (job.stage === 'generating' && err.name === 'TimeoutError'))
          job.error = isMinimaxTimeout
            ? (err.code === 'MINIMAX_TIMEOUT' ? err.message : 'MiniMax 插图样图已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。')
            : (err.name === 'TimeoutError' ? '试生成插图样图超时，请重试。' : (err.message || '试生成插图样图失败。'))
          job.status = 'failed'
        } finally {
          job.finishedAt = Date.now()
          pruneInlineStyleTestJobs(store)
        }
      })()
      return json(res, 200, publicTestJob(job))
    }
    case 'inline-styles/save': {
      const saved = await saveCustomInlineStyle(store.root, body)
      inlineTestStore.markConsumed(store, body.previewDraftToken)
      const catalog = await readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root })
      return json(res, 200, {
        style: withInlineStylePreviewUrl(saved.style),
        styles: catalog.styles.map(withInlineStylePreviewUrl),
        warnings: catalog.warnings,
      })
    }
    case 'inline-styles/delete': {
      await deleteCustomInlineStyle(store.root, body.id)
      const catalog = await readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root })
      return json(res, 200, {
        styles: catalog.styles.map(withInlineStylePreviewUrl),
        warnings: catalog.warnings,
      })
    }
    case 'xhs-templates': {
      if (templateJsonBytes(body) > 512 * 1024) {
        return json(res, 413, { error: '模板收藏请求体积超出预算上限。' })
      }
      const articleId = typeof body?.source?.articleId === 'string' ? body.source.articleId.trim() : ''
      const runId = typeof body?.source?.runId === 'string' ? body.source.runId.trim() : ''
      if (!articleId || !runId) {
        return json(res, 400, { error: '缺少来源文章或版本标识。' })
      }
      const state = await store.read()
      const article = state.articles.find(a => a.id === articleId)
      if (!article) {
        return json(res, 404, { error: '未找到来源文章，无法收藏为个人模板。', code: 'source_not_found' })
      }
      const run = (Array.isArray(article.xhsRuns) ? article.xhsRuns.find(r => r && r.id === runId) : null)
        || (article.derivatives?.xhs && (article.derivatives.xhs.id === runId || runId === 'current') ? article.derivatives.xhs : null)
      if (!run) {
        return json(res, 404, { error: '未找到来源小红书版本，请刷新后重试。', code: 'source_not_found' })
      }
      // 'current' 随时间指向不同版本，落盘前换成真实 run.id，保证来源去重与冲突判断不串版
      if (runId === 'current' && typeof run.id === 'string' && run.id) {
        body.source = { ...body.source, runId: run.id }
      }
      const sourceMode = resolveMode(run.payload || {})
      if (sourceMode !== 'auto' && sourceMode !== 'personal') {
        return json(res, 400, { error: '首版仅支持收藏自由发挥或个人模板生成的作品。', code: 'unsupported_source_mode' })
      }
      const created = await createPersonalTemplate(store.root, body)
      return json(res, created.status, {
        ...created,
        ...(created.template ? { template: toTemplateSummary(created.template) } : {}),
      })
    }
    case 'xhs-templates/rename': {
      const updated = await withTemplateConflictBody(res, () => renamePersonalTemplate(store.root, {
        id: body?.id,
        name: body?.name,
        expectedRevision: body?.expectedRevision,
      }))
      if (!updated) return
      return json(res, 200, { template: toTemplateSummary(updated) })
    }
    case 'xhs-templates/delete': {
      const deleted = await withTemplateConflictBody(res, () => deletePersonalTemplate(store.root, {
        id: body?.id,
        expectedRevision: Number.isInteger(body?.expectedRevision) ? body.expectedRevision : null,
      }))
      if (!deleted) return
      return json(res, 200, deleted)
    }
    case 'images/retry': {
      const article = mustFind(await store.read(), body.id)
      const urls = feishuImageUrls(article.blocks)
      if (urls.length) startImageImport(deps, article, urls)
      else await store.update(() => { article.imageImport = null })
      return ok()
    }
    case 'articles/view': {
      if (body.view !== 'paper' && body.view !== 'layout') {
        return json(res, 400, { error: '请选择有效的稿件页面。' })
      }
      await store.update(state => { mustFind(state, body.id).lastView = body.view })
      return ok()
    }
    case 'svg-cards/draft':
      return json(res, 200, await draftSvgCard(ctx, store, body))
    case 'svg-cards/preview':
      return json(res, 200, await previewSvgCard(store, body, await readSettings(store.root)))
    case 'svg-cards/insert':
      await insertSvgCard(store, body)
      return ok()
    case 'schedule/set': {
      const at = scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能排期，请先恢复。')
        if (article.publishedAt) throw Object.assign(new Error('这篇已标记发布，不能改期。'), { status: 409 })
        setSchedule(article, at)
      })
      return ok()
    }
    case 'schedule/clear': {
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能取消排期，请先恢复。')
        if (article.publishedAt) throw Object.assign(new Error('这篇已标记发布，不能取消排期。'), { status: 409 })
        clearSchedule(article)
      })
      return ok()
    }
    case 'articles/publish': {
      const at = body.at == null ? new Date().toISOString() : scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能标记发布，请先恢复。')
        mustPastPublication(at)
        markPublished(article, at, new Date().toISOString())
      })
      return ok()
    }
    case 'articles/correct-publish': {
      const at = scheduleTime(body.at)
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能更正发表时间，请先恢复。')
        if (!article.publishedAt) throw Object.assign(new Error('这篇还没有发布记录。'), { status: 409 })
        mustPastPublication(at)
        correctPublishedAt(article, at)
      })
      return ok()
    }
    case 'articles/unpublish': {
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能撤销发布标记，请先恢复。')
        unpublish(article)
      })
      return ok()
    }
    case 'articles/archive':
    case 'articles/restore': {
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        if (path === 'articles/restore') {
          delete article.archivedAt
          return
        }
        notBusy(pipeline, article.id)
        if (
          activeCoverJob(store, article.id, ownerId)
          || activeImageJob(store, article.id, ownerId)
          || activeDiagramJob(store, article.id, ownerId)
          || activeXhsJob(store, article.id, ownerId)
          || isDraftJobRunning(store, article.id, ownerId)
          || isNewspicJobRunning(store, article.id, ownerId)
          || hasDeriveJob(store, article.id)
        ) {
          throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再归档。'), { status: 409 })
        }
        article.archivedAt ??= new Date().toISOString()
        selection?.clearIf(article.id)
        if (state.currentId === article.id) state.currentId = null
      })
      return ok()
    }
    case 'articles/select':
      if (selection) {
        const state = await store.read()
        const article = mustFind(state, body.id, selection)
        if (article.archivedAt) throw Object.assign(new Error('请先恢复这篇稿件。'), { status: 409 })
        selection.set(article.id)
      } else {
        await store.update(state => {
          const article = mustFind(state, body.id)
          if (article.archivedAt) throw Object.assign(new Error('请先恢复这篇稿件。'), { status: 409 })
          state.currentId = article.id
        })
      }
      return ok()
    case 'articles/delete': {
      const queued = await store.update(state => {
        const article = mustFind(state, body.id, selection)
        mustArchived(article, '未归档稿件不能直接删除，请先归档后再删除。')
        notBusy(pipeline, article.id)
        if (
          activeCoverJob(store, article.id, ownerId)
          || activeImageJob(store, article.id, ownerId)
          || activeDiagramJob(store, article.id, ownerId)
          || activeXhsJob(store, article.id, ownerId)
          || isDraftJobRunning(store, article.id, ownerId)
          || isNewspicJobRunning(store, article.id, ownerId)
          || hasDeriveJob(store, article.id)
        ) {
          throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再删除这篇文章。'), { status: 409 })
        }
        const remaining = state.articles.filter(a => a.id !== article.id)
        state.articles = remaining
        selection?.clearIf(article.id)
        if (state.currentId === article.id) state.currentId = remaining.findLast(a => !a.archivedAt)?.id ?? null
        const remainingDiagramIds = new Set(
          remaining.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams).map(item => item.assetId)),
        )
        const remainingCoverKeys = new Set(
          remaining.flatMap(a => coverAssetEntries(a).map(item => `${item.id}.${item.format}`)),
        )
        const additions = mergePendingAssets([], [
          ...inlineDiagramAssetEntries(article.inlineDiagrams)
            .filter(item => !remainingDiagramIds.has(item.assetId))
            .map(item => ({ kind: 'inline-image', assetId: item.assetId, format: item.format ?? 'png' })),
          ...coverAssetEntries(article)
            .filter(item => !remainingCoverKeys.has(`${item.id}.${item.format}`))
            .map(item => ({ kind: 'cover', id: item.id, format: item.format })),
          ...articlePrepAssetRefs(article)
            .map(item => ({ kind: 'prep-asset', assetId: item.assetId, ext: item.ext })),
        ])
        if (additions.length) {
          state.pendingAssetCleanup = mergePendingAssets(state.pendingAssetCleanup, additions)
        }
        return additions
      })
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const queuedKeys = new Set(queued.map(pendingAssetKey))
      const failedCount = flush.remaining.filter(item => queuedKeys.has(pendingAssetKey(item))).length
      const snapshot = await snap()
      const assetCleanup = { ok: failedCount === 0, failedCount, pendingCount: flush.remaining.length }
      const deleteWarning = failedCount > 0
        ? (flush.blockedByStorageProblems
          ? `稿件已删除，但工作区存在异常备份或损坏记录，已暂停清理 ${failedCount} 个附件文件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，已记录以便稍后重试。`
          : `稿件已删除，但有 ${failedCount} 个附件文件未能清理，已记录以便稍后重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        assetCleanup,
        ...(deleteWarning ? { warnings: [deleteWarning] } : {}),
      })
    }
    case 'articles/delete-batch': {
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).filter(id => typeof id === 'string' && id))]
      if (!ids.length) throw Object.assign(new Error('请选择要删除的归档稿件。'), { status: 400 })
      const queued = await store.update(state => {
        const articles = ids.map(id => mustFind(state, id, selection))
        for (const article of articles) {
          mustArchived(article, '未归档稿件不能直接删除，请先归档后再删除。')
          notBusy(pipeline, article.id)
          if (
            activeCoverJob(store, article.id, ownerId)
            || activeImageJob(store, article.id, ownerId)
            || activeDiagramJob(store, article.id, ownerId)
            || activeXhsJob(store, article.id, ownerId)
            || isDraftJobRunning(store, article.id, ownerId)
            || isNewspicJobRunning(store, article.id, ownerId)
            || hasDeriveJob(store, article.id)
          ) {
            throw Object.assign(new Error('请等封面生成、图片转存、插图、推送草稿箱或派生任务完成后再删除这篇文章。'), { status: 409 })
          }
        }
        const removing = new Set(ids)
        const remaining = state.articles.filter(a => !removing.has(a.id))
        state.articles = remaining
        for (const article of articles) selection?.clearIf(article.id)
        if (state.currentId && removing.has(state.currentId)) state.currentId = remaining.findLast(a => !a.archivedAt)?.id ?? null
        const remainingDiagramIds = new Set(
          remaining.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams).map(item => item.assetId)),
        )
        const remainingCoverKeys = new Set(
          remaining.flatMap(a => coverAssetEntries(a).map(item => `${item.id}.${item.format}`)),
        )
        const additions = mergePendingAssets([], [
          ...articles.flatMap(a => inlineDiagramAssetEntries(a.inlineDiagrams))
            .filter(item => !remainingDiagramIds.has(item.assetId))
            .map(item => ({ kind: 'inline-image', assetId: item.assetId, format: item.format ?? 'png' })),
          ...articles.flatMap(a => coverAssetEntries(a))
            .filter(item => !remainingCoverKeys.has(`${item.id}.${item.format}`))
            .map(item => ({ kind: 'cover', id: item.id, format: item.format })),
          ...articles.flatMap(a => articlePrepAssetRefs(a))
            .map(item => ({ kind: 'prep-asset', assetId: item.assetId, ext: item.ext })),
        ])
        if (additions.length) {
          state.pendingAssetCleanup = mergePendingAssets(state.pendingAssetCleanup, additions)
        }
        return { additions, deletedIds: articles.map(a => a.id) }
      })
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const queuedKeys = new Set(queued.additions.map(pendingAssetKey))
      const failedCount = flush.remaining.filter(item => queuedKeys.has(pendingAssetKey(item))).length
      const snapshot = await snap()
      const assetCleanup = { ok: failedCount === 0, failedCount, pendingCount: flush.remaining.length }
      const deleteWarning = failedCount > 0
        ? (flush.blockedByStorageProblems
          ? `稿件已删除，但工作区存在异常备份或损坏记录，已暂停清理 ${failedCount} 个附件文件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，已记录以便稍后重试。`
          : `稿件已删除，但有 ${failedCount} 个附件文件未能清理，已记录以便稍后重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        deletedIds: queued.deletedIds,
        assetCleanup,
        ...(deleteWarning ? { warnings: [deleteWarning] } : {}),
      })
    }
    case 'assets/cleanup': {
      const flush = await flushPendingAssetCleanup(store, prepStore)
      const snapshot = await snap()
      const remainingCount = flush.remaining.length
      const cleanupWarning = remainingCount > 0
        ? (flush.blockedByStorageProblems
          ? `工作区存在异常备份或损坏记录，已暂停清理 ${remainingCount} 个残留附件${flush.storageProblems?.[0] ? `（${flush.storageProblems[0]}）` : ''}，请先处理异常文件后再重试。`
          : `仍有 ${remainingCount} 个残留附件未能清理，请检查目录权限后再重试。`)
        : null
      return json(res, 200, {
        ...snapshot,
        assetCleanup: { ok: remainingCount === 0, remainingCount, pendingCount: remainingCount },
        ...(cleanupWarning ? { warnings: [cleanupWarning] } : {}),
      })
    }
    case 'chat': {
      const message = String(body.message ?? '').trim().slice(0, 4000)
      if (!message) throw Object.assign(new Error('消息为空'), { status: 400 })
      const id = await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        article.chat.push({ role: 'user', text: message })
        article.notice = null
        return article.id
      })
      pipeline.chat(id, message)
      return ok()
    }
    case 'titles/regen': {
      const article = mustFind(await store.read(), body.id)
      const attemptNote = String(body.attemptNote ?? '').trim().slice(0, 400)
      pipeline.titles(article.id, { attemptNote })
      return ok()
    }
    case 'headings/subtitles': {
      const article = mustFind(await store.read(), body.id)
      mustActive(article, '归档稿件不能修改小节副标题，请先恢复。')
      notBusy(pipeline, article.id)
      if (!extractH2Sections(article).length) {
        throw Object.assign(new Error('正文里还没有二级标题（##），先分好小节再生成。'), { status: 400 })
      }
      pipeline.sectionSubtitles(article.id)
      return ok()
    }
    case 'title/pick':
      await store.update(state => {
        const article = mustFind(state, body.id)
        const value = String(body.text ?? '').trim().slice(0, 80)
        if (!value || value === article.title) return
        snapshot(article, '换标题')
        article.title = value
        article.hook = article.titles.find(t => t.text === value)?.hook ?? null
        touch(article)
      })
      return ok()
    case 'summary/update':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能修改摘要，请先恢复。')
        notBusy(pipeline, article.id)
        const normalized = String(body.text ?? '').replace(/\s+/g, ' ').trim()
        const value = sliceUtf16Safe(normalized, MAX_DIGEST)
        if (value === (article.summary ?? '')) return
        article.summary = value
        touch(article)
      })
      return ok()
    case 'block/append':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能修改正文，请先恢复。')
        notBusy(pipeline, article.id)
        const value = String(body.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 20000)
        if (!value) throw Object.assign(new Error('请输入正文内容。'), { status: 400 })
        const pieces = splitMarkdown(value, { bodyOnly: true }).blocks
        const texts = pieces.length ? pieces : [value]
        const inserted = texts.map(text => ({ id: newId(), text, check: null }))
        if (body.afterBlockId) {
          const anchor = mustBlock(article, body.afterBlockId)
          const index = article.blocks.indexOf(anchor)
          snapshot(article, '插入段落')
          article.blocks.splice(index + 1, 0, ...inserted)
        } else {
          snapshot(article, '手写正文')
          article.blocks.push(...inserted)
        }
        touch(article)
      })
      return ok()
    case 'block/move':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能调整段落顺序，请先恢复。')
        notBusy(pipeline, article.id)
        const direction = body.direction
        if (direction !== 'up' && direction !== 'down') {
          throw Object.assign(new Error('请指定上移或下移方向。'), { status: 400 })
        }
        const block = mustBlock(article, body.blockId)
        const index = article.blocks.indexOf(block)
        const target = direction === 'up' ? index - 1 : index + 1
        if (target < 0 || target >= article.blocks.length) return
        snapshot(article, '调整段落顺序')
        ;[article.blocks[index], article.blocks[target]] = [article.blocks[target], article.blocks[index]]
        touch(article)
      })
      return ok()
    case 'block/replace-all': {
      const find = typeof body.find === 'string' ? body.find : ''
      if (!find) throw Object.assign(new Error('请输入要查找的内容。'), { status: 400 })
      const replacement = typeof body.replace === 'string' ? body.replace : ''
      const caseSensitive = body.caseSensitive === true
      const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi')
      let replacedCount = 0
      let replacedBlocks = 0
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能替换正文，请先恢复。')
        notBusy(pipeline, article.id)
        const targets = body.blockId ? [mustBlock(article, body.blockId)] : article.blocks
        const updates = []
        for (const block of targets) {
          let hits = 0
          const nextText = block.text.replace(regex, () => {
            hits += 1
            return replacement
          })
          if (!hits || nextText === block.text) continue
          if (nextText.length > 20000) {
            throw Object.assign(new Error('替换后部分段落超过 20000 字符上限，请缩短替换内容。'), { status: 400 })
          }
          updates.push({ block, nextText, hits })
          replacedCount += hits
          replacedBlocks += 1
        }
        if (!updates.length) return
        snapshot(article, body.blockId ? '段落替换' : '全文替换')
        for (const { block, nextText } of updates) {
          block.text = nextText.trim()
          block.check = null
        }
        article.blocks = article.blocks.filter(block => block.text)
        touch(article)
      })
      return json(res, 200, {
        ...(await snap()),
        replaced: { count: replacedCount, blocks: replacedBlocks },
      })
    }
    case 'block/update':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        if (typeof body.expectedText === 'string' && block.text !== body.expectedText) {
          throw Object.assign(new Error('这一段已有新版本，未保存的编辑已保留。'), { status: 409 })
        }
        const value = String(body.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 20000)
        if (value === block.text) return
        snapshot(article, '手动改稿')
        if (!value) article.blocks = article.blocks.filter(b => b !== block)
        else {
          const [first, ...rest] = splitMarkdown(value, { bodyOnly: true }).blocks
          block.text = first
          if (rest.length) article.blocks.splice(article.blocks.indexOf(block) + 1, 0,
            ...rest.map(text => ({ id: newId(), text, check: null })))
          // 自己动手改过的段落，旧的检测结论不再作数
          block.check = null
        }
        touch(article)
      })
      return ok()
    case 'layout/previewed': {
      // 旧 iframe 的就绪事件可能晚于正文保存。只接受渲染时对应的版本，不改变稿件排序。
      const current = mustFind(await store.read(), body.id, selection)
      const { fingerprint } = body
      if (!fingerprint || fingerprint !== layoutFingerprint(current)) return json(res, 200, { accepted: false })
      if (current.previewedLayout === fingerprint) return json(res, 200, { accepted: true })
      // 获得写锁后重新核对，防止读取与落盘之间发生改稿。
      let accepted = false
      await store.update(state => {
        const article = mustFind(state, current.id)
        if (fingerprint !== layoutFingerprint(article)) return
        article.previewedLayout = fingerprint
        accepted = true
      })
      return json(res, 200, { accepted })
    }
    case 'layout/preferences': {
      if (!STYLES.includes(body.style) || !(THEMES.includes(body.theme) || body.theme === 'custom')) {
        return json(res, 400, { error: '请选择有效的正文风格和配色。' })
      }
      const given = body.color === undefined || body.color === null ? null : normalizeHex(body.color)
      if (body.color !== undefined && body.color !== null && !given) return json(res, 400, { error: '请选择有效的自定义颜色。' })
      let badColor = false
      await store.update(state => {
        const article = mustFind(state, body.id)
        const color = given ?? normalizeHex(article.layoutPreferences?.color)
        if (body.theme === 'custom' && !color) { badColor = true; return }
        article.layoutPreferences = { style: body.style, theme: body.theme, ...(color ? { color } : {}) }
        state.lastLayoutPreferences = { ...article.layoutPreferences }
      })
      if (badColor) return json(res, 400, { error: '请选择有效的自定义颜色。' })
      return ok()
    }
    case 'layout/follow-card': {
      if (typeof body.enabled !== 'boolean') return json(res, 400, { error: '请指定是否显示文末关注卡。' })
      await store.update(state => { mustFind(state, body.id).followCard = body.enabled })
      return ok()
    }
    case 'layout/end-mark': {
      if (!END_MARK_STYLE_IDS.includes(body.style)) return json(res, 400, { error: '请选择有效的文末标识样式。' })
      await store.update(state => {
        const article = mustFind(state, body.id)
        article.endMark = body.style
        state.lastEndMark = body.style
      })
      return ok()
    }
    case 'layout/image-frame': {
      if (!IMAGE_FRAME_STYLE_IDS.includes(body.style)) return json(res, 400, { error: '请选择有效的配图外框样式。' })
      await store.update(state => {
        const article = mustFind(state, body.id)
        article.imageFrame = body.style
        state.lastImageFrame = body.style
      })
      return ok()
    }
    case 'banner/style': {
      if (!BANNER_CHOICES.includes(body.style)) throw Object.assign(new Error('没有这种横幅风格'), { status: 400 })
      const article = await store.update(state => {
        const target = mustFind(state, body.id)
        target.bannerStyle = body.style
        touch(target)
        return target
      })
      if (body.autoGenerate !== false && body.style !== 'none' && !article.banners?.[body.style] && !pipeline.job(article.id)) pipeline.banner(article.id)
      return ok()
    }
    case 'banner/generate': {
      const article = mustFind(await store.read(), body.id)
      if ((article.bannerStyle ?? DEFAULT_BANNER) === 'none') throw Object.assign(new Error('当前设置是不要横幅'), { status: 400 })
      if (!article.blocks.length) throw Object.assign(new Error('先有正文，才能做横幅'), { status: 400 })
      pipeline.banner(article.id)
      return ok()
    }
    case 'block/fix': {
      const article = mustFind(await store.read(), body.id)
      mustBlock(article, body.blockId)
      pipeline.fix(article.id, body.blockId)
      return ok()
    }
    case 'block/fix-all': {
      const article = mustFind(await store.read(), body.id)
      if (!fixPlan(article).picked.length) throw Object.assign(new Error('没有需要处理的标红段'), { status: 400 })
      pipeline.fixAll(article.id)
      return ok()
    }
    case 'job/stop':
      pipeline.stop(mustFind(await store.read(), body.id).id)
      return ok()
    case 'block/keep':
      await store.update(state => {
        const article = mustFind(state, body.id)
        const block = mustBlock(article, body.blockId)
        block.check = { ...(block.check ?? {}), status: 'kept' }
        touch(article)
      })
      return ok()
    case 'block/restore-revision':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        const previous = article.history.findLast(entry => entry.blocks.some(item => item.id === block.id && item.text !== block.text))
          ?.blocks.find(item => item.id === block.id)?.text ?? block.prev
        if (block.text !== body.expectedText || previous !== body.previousText || previous == null || previous === block.text) {
          throw Object.assign(new Error('这段文字或对比版本已变化，请关闭后重新打开对比。'), { status: 409 })
        }
        snapshot(article, '恢复段落上一版')
        block.text = previous
        block.prev = null
        block.check = null
        touch(article)
      })
      return ok()
    case 'block/revert':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        if (!block.prev) throw Object.assign(new Error('这一段没有上一版'), { status: 400 })
        snapshot(article, '退回上一版')
        block.text = block.prev
        block.prev = null
        block.check = { status: 'kept', round: block.check?.round }
        touch(article)
      })
      return ok()
    case 'undo':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        if (article.history.at(-1)?.reimportBefore && imageJobMap(store).has(article.id)) {
          throw importConflict('图片转存完成后可恢复覆盖前版本。')
        }
        const label = undo(article)
        if (label) article.notice = { text: `已撤销：${label}`, at: new Date().toISOString() }
      })
      return ok()
    case 'notice/clear':
      await store.update(state => { mustFind(state, body.id).notice = null })
      return ok()
    case 'settings': {
      const patch = deps.isolateModel ? (({ model: _ignored, modelSlots: _ignoredSlots, ...rest }) => rest)(body) : body
      const next = await updateSettings(store.root, patch)
      if (!deps.isolateModel) {
        setModelOverride(next.model)
        setModelSlotOverrides(next.modelSlots)
      }
      // 桌面端改了自定义接入配置时立即热生效（独立 CLI 上下文才有 setConfig）。
      if (typeof deps.ctx.get('llm')?.setConfig === 'function') {
        deps.ctx.get('llm').setConfig({ apiKey: next.llmApiKey, baseUrl: next.llmBaseUrl, model: next.llmModel })
      }
      return json(res, 200, { ...(await readPublicSettings(store.root, next)), version: VERSION })
    }
    case 'chatgpt-sub/login': {
      const started = await beginChatGPTSubLogin(store.root, { fetchImpl: deps.fetchImpl })
      return json(res, 200, { ok: true, url: started.url })
    }
    case 'chatgpt-sub/logout': {
      await logoutChatGPTSub(store.root)
      return json(res, 200, { ok: true, loggedIn: false, email: '' })
    }
    case 'chatgpt-sub/test': {
      const result = await testChatGPTSubConnection(store.root)
      return json(res, 200, result)
    }
    case 'image-compat/test':
    case 'image-compat/models': {
      // 草稿里填了就用草稿值，没填用已保存的；地址同样经过协议校验。
      const settings = await readSettings(store.root)
      const pick = (field) => typeof body[field] === 'string' && body[field].trim() ? body[field].trim() : settings[field]
      const baseUrl = pick('compatBaseUrl')
      const apiKey = pick('compatKey')
      if (!baseUrl || !apiKey) throw Object.assign(new Error('请先填写自定义生图接口的地址和 API Key。'), { status: 400 })
      const result = await listCompatModels({ baseUrl, apiKey, fetchImpl: deps.fetchImpl })
      if (path === 'image-compat/models') return json(res, 200, result)
      const model = pick('compatModel')
      return json(res, 200, {
        ok: true,
        count: result.count,
        unsupported: Boolean(result.unsupported),
        modelFound: result.unsupported || !model ? null : result.models.includes(model),
      })
    }
    case 'llm-compat/models': {
      // 桌面端自定义文本模型接入：草稿里填了就用草稿值，没填用已保存的。
      // 复用生图接口的连通性测试（同一个 /models 协议），但文案面向聊天模型。
      const settings = await readSettings(store.root)
      const pick = (field) => typeof body[field] === 'string' && body[field].trim() ? body[field].trim() : settings[field]
      const baseUrl = pick('llmBaseUrl')
      const apiKey = pick('llmApiKey')
      if (!baseUrl || !apiKey) throw Object.assign(new Error('请先填写自定义模型接口的地址和 API Key。'), { status: 400 })
      const result = await listCompatModels({ baseUrl, apiKey, fetchImpl: deps.fetchImpl, label: '自定义模型接口' })
      return json(res, 200, { ok: true, models: result.models, count: result.count, unsupported: Boolean(result.unsupported) })
    }
    case 'zhuque/test': {
      // 用一句固定的话试一次，确认密钥和接口地址能用。填了新密钥就试新的，没填就试已保存的。
      const settings = await readSettings(store.root)
      const key = typeof body.zhuqueKey === 'string' && body.zhuqueKey.trim() ? body.zhuqueKey.trim() : settings.zhuqueKey
      const endpoint = typeof body.zhuqueEndpoint === 'string' && body.zhuqueEndpoint.trim() ? body.zhuqueEndpoint.trim() : settings.zhuqueEndpoint
      const result = await detect('今天下楼取快递的时候，发现小区门口新开了一家面馆，排队的人不少，我就没进去。', { key, endpoint, fetchImpl: deps.fetchImpl })
      return json(res, 200, { ok: true, tokens: result.tokens })
    }
    case 'wechat/verify': {
      // 验证公众号凭证能不能换到 access_token。填了新的就用新的，没填就用已保存的。
      const settings = await readSettings(store.root)
      const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : ''
      const account = accountId ? (settings.mpAccounts ?? []).find(item => item.id === accountId) : null
      const appId = typeof body.mpAppId === 'string' && body.mpAppId.trim() ? body.mpAppId.trim() : (account?.appId || settings.mp.appId)
      const appSecret = typeof body.mpAppSecret === 'string' && body.mpAppSecret.trim() ? body.mpAppSecret.trim() : (account?.appSecret || settings.mp.appSecret)
      if (!appId || !appSecret) throw Object.assign(new Error('请先填写 AppID 和 AppSecret 再验证。'), { status: 400 })
      const { nickname, headImg } = await verifyCredentials(appId, appSecret, deps.fetchImpl)
      if (headImg) {
        await cacheMpHeadImg(store.root, appId, headImg)
      }
      return json(res, 200, { ok: true, nickname, headImg })
    }
    case 'wechat/draft/start': {
      const article = mustFind(await store.read(), body.id)
      if (typeof body.html !== 'string' || !body.html.trim()) throw Object.assign(new Error('没有要推送的正文，先回到排版预览再推送。'), { status: 400 })
      const settings = await readSettings(store.root)
      const accountPick = mpAccountSettings(settings, body.accountId)
      const cover = latestCover(article)
      let coverImage = null
      if (cover) {
        try {
          coverImage = { buffer: await readCover(store.root, cover.id, cover.format), format: cover.format }
        } catch {
          // 本地封面文件缺失时降级用占位图，推送照常进行
        }
      }
      const existingMediaId = typeof body.existingMediaId === 'string' && body.existingMediaId.trim()
        ? body.existingMediaId.trim()
        : null
      const job = await startWechatDraftJob(deps, {
        article,
        html: body.html,
        settings: accountPick.settings,
        cover: coverImage,
        existingMediaId,
        accountId: accountPick.account?.id ?? '',
      })
      return json(res, 200, { ...(await snap()), ok: true, jobId: job.id })
    }
    case 'wechat/draft/dismiss': {
      const articleId = String(body.id ?? '').trim()
      if (articleId) {
        const map = draftJobMap(store)
        const existing = map.get(articleId)
        if (existing && existing.status !== 'running' && (!body.jobId || existing.id === body.jobId)) {
          map.delete(articleId)
        }
      }
      return json(res, 200, { ...(await snap()), ok: true })
    }
    case 'wechat/newspic/dismiss': {
      const articleId = String(body.id ?? '').trim()
      if (articleId) {
        const map = newspicJobMap(store)
        const existing = map.get(articleId)
        if (existing && existing.status !== 'running' && (!body.jobId || existing.id === body.jobId)) {
          map.delete(articleId)
        }
      }
      return json(res, 200, { ...(await snap()), ok: true })
    }
    case 'wechat/draft': {
      // 页面把排版好的 HTML（横幅 + 正文，和复制到公众号的同一份）发上来，推到草稿箱。
      const article = mustFind(await store.read(), body.id)
      if (typeof body.html !== 'string' || !body.html.trim()) throw Object.assign(new Error('没有要推送的正文，先回到排版预览再推送。'), { status: 400 })
      const settings = await readSettings(store.root)
      const accountPick = mpAccountSettings(settings, body.accountId)
      const cover = latestCover(article)
      let coverImage = null
      if (cover) {
        try {
          coverImage = { buffer: await readCover(store.root, cover.id, cover.format), format: cover.format }
        } catch {
          // 本地封面文件缺失时降级用占位图，推送照常进行
        }
      }
      const result = await pushWechatDraft({ article, html: body.html, settings: accountPick.settings, cover: coverImage, fetchImpl: deps.fetchImpl })
      const warnings = Array.isArray(result.warnings) ? [...result.warnings] : []
      try {
        await store.update(state => {
          const current = state.articles.find(item => item.id === article.id)
          if (current) current.wechatDraftPushedAt = new Date().toISOString()
        })
      } catch {
        warnings.push('公众号草稿已成功推送，但本地未能记录推送状态。')
      }
      // 返回完整快照和其它 act 一样，warnings 让页面在推送成功后也能看到占位封面这类提醒
      return json(res, 200, { ...(await snap()), ok: true, mediaId: result.mediaId, warnings })
    }
    case 'zhuque/detect': {
      const article = mustFind(await store.read(), body.id)
      if (!article.blocks.length) throw Object.assign(new Error('这篇文章还没有正文'), { status: 400 })
      const settings = await readSettings(store.root)
      if (!settings.zhuqueKey) throw Object.assign(new Error('还没有设置朱雀 API Key，点右上角的齿轮去设置'), { status: 400 })
      pipeline.detect(article.id, { key: settings.zhuqueKey, endpoint: settings.zhuqueEndpoint, fixedLines: settings.fixedLines })
      return ok()
    }
    case 'insights/match': {
      const key = String(body.key ?? '')
      let syncedDraftId = null
      let detailTopic = ''
      await deps.insightsStore.update(async state => {
        if (!state.tendency?.articles.some(a => a.key === key)) throw Object.assign(new Error('没有这篇导出文章'), { status: 404 })
        if (body.articleId === 'auto') delete state.matches[key]
        else if (body.articleId == null) state.matches[key] = null
        else {
          const articles = (await store.read()).articles
          const draft = articles.find(a => a.id === body.articleId)
          if (!draft) throw Object.assign(new Error('没有这篇稿件'), { status: 404 })
          state.matches[key] = body.articleId
          syncedDraftId = draft.id
          const view = buildInsights(state, articles)
          for (const d of view.details) {
            if (d.articleKey !== key) continue
            const raw = (state.details ?? []).find(item => item.key === d.key)
            if (raw && !String(raw.topic ?? '').trim() && String(draft.reviewTopic ?? '').trim()) {
              raw.topic = normalizeReviewTopic(draft.reviewTopic)
            } else if (raw && String(raw.topic ?? '').trim() && !String(draft.reviewTopic ?? '').trim()) {
              detailTopic = normalizeReviewTopic(raw.topic)
            }
          }
        }
      })
      if (syncedDraftId && detailTopic) {
        await store.update(state => {
          const draft = state.articles.find(a => a.id === syncedDraftId)
          if (draft && !String(draft.reviewTopic ?? '').trim()) draft.reviewTopic = detailTopic
        })
      }
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/hook': {
      const key = String(body.key ?? '')
      const hook = body.hook == null ? null : String(body.hook)
      if (hook != null && !HOOK_IDS.includes(hook)) return json(res, 400, { error: '没有这种钩子类型' })
      await deps.insightsStore.update(state => {
        if (!state.tendency?.articles.some(a => a.key === key)) throw Object.assign(new Error('没有这篇导出文章'), { status: 404 })
        if (hook == null) delete state.hooks[key]
        else state.hooks[key] = hook
      })
      return json(res, 200, await insightsView(deps, body.range))
    }
    case 'insights/rule-preview': {
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      return json(res, 200, await previewRule(insights, state.articles, String(body.ruleId ?? ''), join(store.root, 'skills'), body.range))
    }
    case 'insights/rule-apply': {
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      try {
        const result = await applyRule(
          insights,
          state.articles,
          String(body.ruleId ?? ''),
          join(store.root, 'skills'),
          body.range,
          { expectedHash: body.expectedHash, confirmed: body.confirmed },
        )
        return json(res, 200, result)
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, { error: err.message, code: err.code || 'SKILL_HASH_CONFLICT', preview: err.preview })
        }
        throw err
      }
    }
    case 'insights/principle-skill-preview': {
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      const mode = body?.mode === 'withdraw' ? 'withdraw' : 'apply'
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      const principle = Object.hasOwn(dict, principleId) ? dict[principleId] : null
      if (mode === 'apply' && !principle) return json(res, 404, { error: '找不到这条个人准则' })
      if (deps.supportsManagedSkills === false) {
        return json(res, 200, {
          managedSupported: false,
          mode,
          principleId,
          target,
          copyText: principle ? renderPrincipleBlock(principle) : '',
          reason: '当前端不支持直接托管写入本地技能文件，请复制准则文本手动贴入，或继续使用稿面侧栏提醒。',
        })
      }
      const preview = await previewPrincipleSkill(join(store.root, 'skills'), principle ?? { id: principleId }, { target, mode })
      return json(res, 200, { managedSupported: true, ...preview })
    }
    case 'insights/principle-skill-apply': {
      if (deps.supportsManagedSkills === false) {
        return json(res, 400, { error: '当前端不支持托管写入本地技能文件，请复制准则文本或使用稿面提醒。' })
      }
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      const expectedRevision = body?.expectedRevision
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
        return json(res, 400, { error: '缺少或无效的准则版本号，请重新预览差异后再确认。' })
      }
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      if (!Object.hasOwn(dict, principleId)) return json(res, 404, { error: '找不到这条个人准则' })
      const principle = dict[principleId]
      try {
        const result = await applyPrincipleSkill(join(store.root, 'skills'), principle, {
          target,
          expectedHash: body?.expectedHash,
          expectedRevision,
          confirmed: body?.confirmed === true,
        })
        return json(res, 200, {
          ...result,
          appliedPrincipleSkills: await readAppliedPrinciplesMap(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, {
            error: err.message,
            code: err.code || 'SKILL_HASH_CONFLICT',
            preview: { managedSupported: true, ...err.preview },
          })
        }
        throw err
      }
    }
    case 'insights/principle-skill-withdraw': {
      if (deps.supportsManagedSkills === false) {
        return json(res, 400, { error: '当前端不支持托管写入本地技能文件。' })
      }
      const principleId = typeof body?.principleId === 'string' ? body.principleId.trim() : ''
      const target = typeof body?.target === 'string' && body.target.trim() ? body.target.trim() : 'writer'
      if (!principleId) return json(res, 400, { error: '缺少准则标识' })
      const insights = await deps.insightsStore.read()
      const dict = insights?.writingPrinciples && typeof insights.writingPrinciples === 'object' ? insights.writingPrinciples : {}
      const principle = Object.hasOwn(dict, principleId) ? dict[principleId] : { id: principleId }
      try {
        const result = await withdrawPrincipleSkill(join(store.root, 'skills'), principle, {
          target,
          expectedHash: body?.expectedHash,
          confirmed: body?.confirmed === true,
        })
        return json(res, 200, {
          ...result,
          appliedPrincipleSkills: await readAppliedPrinciplesMap(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 409 && err?.preview) {
          return json(res, 409, { error: err.message, code: err.code || 'SKILL_HASH_CONFLICT', preview: err.preview })
        }
        throw err
      }
    }
    case 'style/analyze': {
      const [state, settings] = await Promise.all([store.read(), readSettings(store.root)])
      const ids = Array.isArray(body.articleIds) ? body.articleIds : []
      const fromStore = ids
        .map(id => state.articles.find(a => a.id === id && !a.archivedAt))
        .filter(Boolean)
        .map(article => ({ title: article.title || article.topic || '未命名文章', text: toMarkdown(article) }))
      const pasted = (Array.isArray(body.pasted) ? body.pasted : [])
        .map(item => ({ title: String(item?.title ?? ''), text: String(item?.text ?? '') }))
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const result = await analyzeWritingStyle(ctx, [...fromStore, ...pasted], {
          userNote: body.userNote,
          fixedLines: settings.fixedLines,
          signal: controller.signal,
        })
        return json(res, 200, {
          ...result,
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.profile),
        })
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'style/render': {
      const profile = normalizeStyleProfile(body.profile)
      return json(res, 200, {
        profile,
        previewMarkdown: await renderStylePreviewMarkdown(store.root, profile),
      })
    }
    case 'style/preview': {
      const profile = normalizeStyleProfile(body.profile)
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const result = await previewWritingStyle(ctx, profile, body.topic, { signal: controller.signal })
        return json(res, 200, {
          ...result,
          previewMarkdown: await renderStylePreviewMarkdown(store.root, profile),
        })
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'style/apply': {
      const result = await applyWritingStyle(store.root, body.profile, {
        scopes: body.scopes,
        sampleTitles: body.sampleTitles,
        profileId: typeof body.profileId === 'string' ? body.profileId : '',
      })
      return json(res, 200, {
        ...result,
        library: await readStyleLibrary(store.root),
        previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
        skills: await skillSources(join(store.root, 'skills')),
      })
    }
    case 'style/switch': {
      try {
        const result = await switchWritingStyle(store.root, body.id, { scopes: body.scopes })
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 404) return json(res, 404, { error: err.message })
        throw err
      }
    }
    case 'style/library/save': {
      try {
        const result = await saveManualStyle(store.root, {
          id: typeof body.id === 'string' ? body.id : '',
          name: body.name,
          profile: body.profile,
          activate: body.activate === true,
          scopes: body.scopes,
        })
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: result.state.profile
            ? await renderStylePreviewMarkdown(store.root, result.state.profile)
            : await renderStylePreviewMarkdown(store.root, result.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 400 || err?.status === 404) return json(res, err.status, { error: err.message })
        throw err
      }
    }
    case 'style/library/delete': {
      try {
        const result = await deleteManualStyle(store.root, body.id)
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 400 || err?.status === 404) return json(res, err.status, { error: err.message })
        throw err
      }
    }
    case 'prep/radar': {
      const items = Array.isArray(body.items) ? body.items.filter(item => item && typeof item.title === 'string').slice(0, 30) : []
      const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
      const reportArticles = (insights?.tendency?.articles ?? []).map(row => ({ title: row.title, publishedAt: row.publishedAt, reads: row.reads ?? null }))
      return json(res, 200, { radar: buildRadar({ items, articles: state.articles, reportArticles }) })
    }
    case 'derive/generate': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (article.archivedAt) return json(res, 409, { error: '归档稿件不能派生，请先恢复。' })
      if (!DERIVE_PLATFORMS.includes(body.platform)) {
        return json(res, 400, { error: `不支持的派生平台：${body.platform}（可选：${DERIVE_PLATFORMS.join('、')}）。` })
      }
      if (body.platform !== 'xhs' && article.derivatives?.[body.platform]?.editedAt && body.confirmOverwrite !== true) {
        return json(res, 409, { error: '这份派生稿你手动改过，重新生成会覆盖。', code: 'edited' })
      }
      let designPrompt = ''
      let requestedMode = null
      let frozenTemplateSnapshot = null
      if (body.platform === 'xhs') {
        try {
          designPrompt = validateXhsPrompt(typeof body.designPrompt === 'string' ? body.designPrompt : '', {
            maxChars: DERIVE_LIMITS.xhs.designPrompt,
            label: '整套设计提示词',
            status: 400,
          })
        } catch (err) {
          return json(res, err.status || 400, { error: err.message, ...(err.code ? { code: err.code } : {}) })
        }
        const rawMode = typeof body.mode === 'string' ? body.mode.trim() : ''
        const templateId = typeof body.templateId === 'string' ? body.templateId.trim() : ''
        if (rawMode === 'personal' || templateId) {
          if (!templateId) {
            return json(res, 400, { error: '个人模板模式需要提供有效的 templateId。', code: 'invalid_template_id' })
          }
          requestedMode = 'personal'
          try {
            const resolvedTemplate = await resolveTemplateForGeneration(store.root, {
              templateId,
              templateRevision: body.templateRevision ?? null,
            })
            frozenTemplateSnapshot = compilePersonalTemplateSnapshot(resolvedTemplate)
          } catch (err) {
            return json(res, err.status || 400, {
              error: err.message,
              ...(err.code ? { code: err.code } : {}),
              ...(err.currentRevision != null ? { currentRevision: err.currentRevision } : {}),
              ...(err.template ? { template: err.template } : {}),
            })
          }
        } else if (rawMode === 'auto' || rawMode === 'kit') {
          requestedMode = rawMode
        }
      }
      const jobs = deriveJobSet(store)
      const lockKey = `${article.id}:${body.platform}`
      if (jobs.has(lockKey)) return json(res, 409, { error: '这个平台的派生正在生成，请稍候。' })
      // 确认真正开跑后才记最近使用，避免被拒的重复请求也刷新 lastUsedAt
      if (frozenTemplateSnapshot?.id) {
        await touchPersonalTemplateLastUsed(store.root, frozenTemplateSnapshot.id).catch(() => {})
      }
      const deriveScope = body.platform === 'xhs' ? 'xhs' : `derive_${body.platform}`
      const deriveLabel = body.platform === 'xhs' ? '小红书图文生成' : '一稿多发生成'
      const leaseHandle = store?.root
        ? acquireJobLeaseSync(store.root, article.id, deriveScope, { ownerId, host: hostLabel, label: deriveLabel, kind: deriveScope })
        : null

      if (body.platform === 'xhs' && body.async === true) {
        jobs.add(lockKey)
        const progressMap = xhsJobMap(store)
        const initialProgress = {
          stage: 'planning',
          totalCards: 0,
          completedCards: [],
          activeCardIndex: 0,
          message: '正在策划整套小红书笔记文案与每页版式蓝图…',
        }
        progressMap.set(article.id, initialProgress)
        const releaseAsyncXhs = () => {
          progressMap.delete(article.id)
          jobs.delete(lockKey)
          leaseHandle?.release()
        }
        try {
          await store.update(s => {
            const target = s.articles.find(a => a.id === article.id)
            if (target) {
              target.xhsError = null
              delete target.xhsCollabJob
            }
          })
        } catch (err) {
          releaseAsyncXhs()
          throw err
        }
        const run = async () => {
          try {
            await generateDerivative(ctx, store, {
              id: article.id,
              platform: 'xhs',
              variant: body.variant,
              target: typeof body.target === 'string' ? body.target : 'toutiao',
              mode: requestedMode,
              templateSnapshot: frozenTemplateSnapshot,
              designPrompt,
              referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
              confirmOverwrite: body.confirmOverwrite === true,
              progressive: true,
              onProgress: progress => {
                progressMap.set(article.id, progress)
              },
            })
            await store.update(s => {
              const target = s.articles.find(a => a.id === article.id)
              if (target) {
              target.xhsError = null
              delete target.xhsCollabJob
            }
            })
          } catch (err) {
            await store.update(s => {
              const target = s.articles.find(a => a.id === article.id)
              if (target) target.xhsError = err.message || '小红书图文生成失败，请重试。'
            }).catch(() => {})
          } finally {
            releaseAsyncXhs()
          }
        }
        void run()
        return ok()
      }

      jobs.add(lockKey)
      try {
        await generateDerivative(ctx, store, {
          id: article.id,
          platform: body.platform,
          variant: body.variant,
          mode: requestedMode,
          templateSnapshot: frozenTemplateSnapshot,
          designPrompt,
          referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
          confirmOverwrite: body.confirmOverwrite === true,
        })
      } catch (err) {
        if (err.code) return json(res, err.status || 409, { error: err.message, code: err.code })
        throw err
      } finally {
        jobs.delete(lockKey)
        leaseHandle?.release()
      }
      return ok()
    }
    case 'derive/redesign-card': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      const cardIndex = Number(body.cardIndex)
      if (!Number.isInteger(cardIndex) || cardIndex < 0) {
        return json(res, 400, { error: '无效的卡片页码。' })
      }
      let cardPrompt = ''
      try {
        cardPrompt = validateXhsPrompt(typeof body.cardPrompt === 'string' ? body.cardPrompt : '', {
          maxChars: DERIVE_LIMITS.xhs.cardPrompt,
          label: '单页重绘提示词',
          status: 400,
        })
      } catch (err) {
        return json(res, err.status || 400, { error: err.message, ...(err.code ? { code: err.code } : {}) })
      }
      const jobs = deriveJobSet(store)
      const lockKey = `${article.id}:xhs`
      if (jobs.has(lockKey)) return json(res, 409, { error: '小红书卡片正在生成或重设计，请稍候。' })
      const leaseHandle = store?.root
        ? acquireJobLeaseSync(store.root, article.id, 'xhs', { ownerId, host: hostLabel, label: '小红书卡片重设计', kind: 'xhs' })
        : null
      jobs.add(lockKey)
      try {
        await redesignXhsCard(ctx, store, {
          repairOnly: body.repairOnly === true,
          styleReferenceIndex: Number.isInteger(body.styleReferenceIndex) ? body.styleReferenceIndex : null,
          runId: typeof body.runId === 'string' ? body.runId : '',
          id: article.id,
          cardIndex,
          cardPrompt,
          referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : [],
          baseCardHash: typeof body.baseCardHash === 'string' ? body.baseCardHash : '',
        })
      } catch (err) {
        if (err.code) return json(res, err.status || 409, { error: err.message, code: err.code })
        throw err
      } finally {
        jobs.delete(lockKey)
        leaseHandle?.release()
      }
      return ok()
    }
    case 'derive/update': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      await updateDerivative(store, { id: article.id, platform: body.platform, payload: body.payload, runId: body.runId })
      return ok()
    }
    case 'derive/delete': {
      const state = await store.read()
      const article = mustFind(state, body.id, selection)
      if (body.platform === 'xhs' && (deriveJobSet(store).has(`${article.id}:xhs`) || activeXhsJob(store, article.id, ownerId) || isNewspicJobRunning(store, article.id, ownerId))) {
        return json(res, 409, { error: '图卡正在生成、重设计或推送贴图，请稍候。' })
      }
      await deleteDerivative(store, { id: article.id, platform: body.platform })
      return ok()
    }
    case 'derive/xhs/select': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (deriveJobSet(store).has(`${article.id}:xhs`)) {
        return json(res, 409, { error: '小红书卡片正在生成或重设计，请稍候。' })
      }
      await selectXhsRun(store, { id: article.id, runId: body.runId })
      return ok()
    }
    case 'derive/xhs/delete-run': {
      const state = await store.read()
      const article = mustFind(state, body.id)
      if (deriveJobSet(store).has(`${article.id}:xhs`) || isNewspicJobRunning(store, article.id, ownerId)) {
        return json(res, 409, { error: '图卡正在生成、重设计或推送贴图，请稍候。' })
      }
      await deleteXhsRun(store, { id: article.id, runId: body.runId })
      return ok()
    }
    case 'prep/notes': {
      let image = body.image ?? null
      if (!image && body.imageAssetId) {
        const assetId = String(body.imageAssetId).trim().toLowerCase()
        const candidates = body.ext ? [String(body.ext).trim().toLowerCase()] : ['png', 'jpg', 'gif', 'webp']
        let resolved = null
        for (const ext of candidates) {
          try {
            const { buffer, mimeType } = await readPrepAsset(store.root, assetId, ext)
            resolved = { assetId, ext, mimeType, bytes: buffer.length, ...(body.name ? { name: body.name } : {}) }
            break
          } catch (err) {
            if (err.status !== 404) throw err
          }
        }
        if (!resolved) throw Object.assign(new Error('备稿图片不存在。'), { status: 404 })
        image = resolved
      }
      const note = await prepStore.update(state => addNote(state, {
        text: body.text,
        bagId: body.bagId,
        image,
        pinned: body.pinned,
        included: body.included,
      }))
      return json(res, 200, { note, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/update': {
      const noteId = body.id ?? body.noteId
      const patch = {}
      for (const key of ['text', 'bagId', 'pinned', 'included']) {
        if (Object.hasOwn(body, key)) patch[key] = body[key]
      }
      const note = await prepStore.update(state => updateNote(state, noteId, patch))
      return json(res, 200, { note, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/delete': {
      const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : [])
      const { deleted, deletedIds } = await prepStore.update(state => deleteNotes(state, ids))
      const candidateImages = deleted.map(n => n.image).filter(Boolean)
      await cleanupUnreferencedPrepAssets(store, prepStore, candidateImages)
      return json(res, 200, { deletedIds, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/batch': {
      const result = await prepStore.update(state => batchNotes(state, {
        action: body.action,
        noteIds: body.noteIds,
        bagId: body.bagId,
        title: body.title,
        type: body.type,
        targetDate: body.targetDate,
        brief: body.brief,
        onlyFree: body.onlyFree,
        onlyLoose: body.onlyLoose,
      }))
      return json(res, 200, { ...result, ...(await prepView(prepStore, store)) })
    }
    case 'prep/notes/insert-to-article': {
      const articleId = body.articleId ?? body.id
      const noteId = body.noteId
      if (!noteId) throw Object.assign(new Error('请指定要插入的纸条。'), { status: 400 })
      const [articleState, prepState] = await Promise.all([store.read(), prepStore.read()])
      const article = mustFind(articleState, articleId)
      mustActive(article, '归档稿件不能插入素材，请先恢复。')
      notBusy(pipeline, article.id)
      const note = (prepState.notes ?? []).find(n => n.id === noteId)
      if (!note) throw Object.assign(new Error('纸条不存在。'), { status: 404 })

      let insertedText = ''
      let fallback = false
      let uploadedUrl = null

      if (note.kind === 'image' && note.image) {
        const caption = String(note.text || note.image.name || '截图').replace(/[\r\n]+/g, ' ').trim()
        const safeAlt = caption.replace(/([\\[\]])/g, '\\$1')
        const settings = await readSettings(store.root)
        const host = imageHost(settings)
        if (host) {
          if (note.image.cloudinaryUrl) {
            uploadedUrl = note.image.cloudinaryUrl
          } else {
            const { buffer } = await readPrepAsset(store.root, note.image.assetId, note.image.ext)
            uploadedUrl = await uploadLocalImage(buffer, host, deps.fetchImpl, { articleId: article.id })
            await prepStore.update(state => {
              const target = state.notes.find(n => n.id === note.id)
              if (target?.image) {
                target.image.cloudinaryUrl = uploadedUrl
                target.updatedAt = new Date().toISOString()
              }
            })
          }
          insertedText = `![${safeAlt}](${uploadedUrl})`
        } else {
          fallback = true
          insertedText = `[截图：${caption}]`
        }
      } else {
        insertedText = String(note.text ?? '').replace(/\r\n?/g, '\n').trim()
        if (!insertedText) throw Object.assign(new Error('纸条内容为空，无法插入。'), { status: 400 })
      }

      const insertedBlockIds = await store.update(state => {
        const target = mustFind(state, article.id)
        mustActive(target, '归档稿件不能插入素材，请先恢复。')
        notBusy(pipeline, target.id)
        snapshot(target, '插入备稿素材')
        const pieces = splitMarkdown(insertedText, { bodyOnly: true }).blocks
        const newBlocks = (pieces.length ? pieces : [insertedText]).map(text => ({ id: newId(), text, check: null }))
        target.blocks.push(...newBlocks)
        touch(target)
        return newBlocks.map(b => b.id)
      })

      const stateSnap = await snap()
      return json(res, 200, {
        ...stateSnap,
        fallback,
        insertedText,
        insertedBlockIds,
        ...(uploadedUrl ? { url: uploadedUrl } : {}),
        ...(fallback ? { warnings: ['未配置图床，已插入截图占位'] } : {}),
      })
    }
    case 'prep/bags': {
      const bag = await prepStore.update(state => addBag(state, {
        title: body.title,
        type: body.type,
        targetDate: body.targetDate,
        brief: body.brief,
      }))
      return json(res, 200, { bag, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/update': {
      const bagId = body.id ?? body.bagId
      const patch = {}
      for (const key of ['title', 'type', 'targetDate', 'brief', 'archived']) {
        if (Object.hasOwn(body, key)) patch[key] = body[key]
      }
      const bag = await prepStore.update(state => updateBag(state, bagId, patch))
      return json(res, 200, { bag, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/delete': {
      const bagId = body.id ?? body.bagId
      const result = await prepStore.update(state => deleteBag(state, bagId, { keepNotes: body.keepNotes !== false }))
      if (result.deletedNotes?.length) {
        const candidateImages = result.deletedNotes.map(n => n.image).filter(Boolean)
        await cleanupUnreferencedPrepAssets(store, prepStore, candidateImages)
      }
      return json(res, 200, {
        deletedBagId: result.bag.id,
        releasedNoteIds: result.releasedNoteIds,
        deletedNoteIds: result.deletedNotes.map(n => n.id),
        ...(await prepView(prepStore, store)),
      })
    }
    case 'prep/bags/reset-link': {
      const bagId = body.id ?? body.bagId
      const [prepState, articleState] = await Promise.all([prepStore.read(), store.read()])
      if (store.problems.length) {
        throw Object.assign(new Error('部分稿件读取异常，暂不允许重置关联。'), { status: 409 })
      }
      const bag = (prepState.bags ?? []).find(b => b.id === bagId)
      if (!bag) throw Object.assign(new Error('选题袋不存在。'), { status: 404 })
      const { status } = deriveLinkedArticleStatus(bag, articleState.articles)
      if (status === 'active' || status === 'archived') {
        throw Object.assign(new Error('关联稿件仍然存在，无法重置关联。'), { status: 409 })
      }
      const updated = await prepStore.update(state => resetDeletedBagLink(state, bagId))
      return json(res, 200, { bag: updated, ...(await prepView(prepStore, store)) })
    }
    case 'prep/bags/promote': {
      if (!store.problems.length && !prepStore.problems.length) {
        await reconcilePrep(prepStore, store)
      }
      const bagId = body.bagId ?? (body.noteIds ? undefined : body.id)
      const autoIntent = await normalizeAutoGenerate(store.root, body.auto)
      const promoted = await promoteBag({
        prepStore,
        store,
        bagId,
        noteIds: body.noteIds,
        title: body.title,
        mode: body.mode,
        markdown: body.markdown,
        operationId: body.operationId,
        scheduleTime: body.scheduleTime,
        preserveCurrentId: Boolean(selection),
        autoGenerate: autoIntent,
      })
      selection?.set(promoted.articleId)

      let imageTransfer = null
      let warnings = []
      const article = (await store.read()).articles.find(a => a.id === promoted.articleId)

      if (promoted.mode === 'import') {
        const settings = await readSettings(store.root)
        imageTransfer = await transferPromotedArticleImages({
          store,
          prepStore,
          articleId: promoted.articleId,
          feishuUrls: promoted.feishuUrls,
          prepAssetRefs: promoted.prepAssetRefs,
          settings,
          fetchImpl: deps.fetchImpl,
        })
        warnings = imageTransfer.warnings ?? []
        if (article && !article.titles.length && body.titles !== false && !pipeline.job(promoted.articleId)) {
          pipeline.titles?.(promoted.articleId)
        }
      } else if (promoted.mode === 'ai') {
        if (body.skipPipeline !== true && article && article.blocks.length === 0 && !pipeline.job(promoted.articleId)) {
          pipeline.draft?.(promoted.articleId, { draftPlaceholders: body.draftPlaceholders === true, screenshotPlaceholders: body.screenshotPlaceholders === true })
        }
      }
      if (promoted.created && article?.autoGenerate) startAutoGenerate(deps, promoted.articleId)

      const [stateSnap, prepSnap] = await Promise.all([
        snap(),
        prepView(prepStore, store),
      ])
      return json(res, 200, {
        ...stateSnap,
        prep: prepSnap,
        articleId: promoted.articleId,
        bagId: promoted.bagId,
        created: promoted.created,
        mode: promoted.mode,
        scheduledFor: promoted.scheduledFor,
        imageTransfer,
        warnings,
      })
    }
    case 'prep/bags/brief-markdown': {
      const bagId = body.id ?? body.bagId
      const prepState = await prepStore.read()
      const bag = (prepState.bags ?? []).find(b => b.id === bagId)
      if (!bag) throw Object.assign(new Error('选题袋不存在。'), { status: 404 })
      const bagNotes = (prepState.notes ?? []).filter(n => n.bagId === bag.id)
      return json(res, 200, {
        bagId: bag.id,
        markdown: formatBriefMarkdown(bag, bagNotes, { root: store.root }),
      })
    }
    case 'prep/ai/extract-brief': {
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const brief = await extractBriefFromRaw(ctx, body.rawText, { signal: controller.signal })
        return json(res, 200, brief)
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'prep/ai/cluster-notes': {
      const prepState = await prepStore.read()
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const clusters = await clusterFreeNotes(ctx, prepState.notes, { signal: controller.signal })
        return json(res, 200, { clusters })
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'style/restore': {
      const result = await restoreDefaultStyle(store.root, { restoreBackup: body.restoreBackup === true })
      return json(res, 200, {
        ...result,
        library: await readStyleLibrary(store.root),
        previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
        skills: await skillSources(join(store.root, 'skills')),
      })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

/**
 * 把 Node IncomingMessage 整理成 DSH 0.2.3+ `connection.admit` 期望的请求事实：
 * headers、socket 和绝对 url（原生的 req.url 只有路径，和宿主 webserver/authorize 对齐）。
 */
export function admissionFacts(req) {
  const headers = req?.headers ?? {}
  const host = headers.host ?? 'localhost'
  const scheme = req?.socket?.encrypted === true ? 'https' : 'http'
  let url
  try {
    url = new URL(req?.url ?? '/', `${scheme}://${host}`).href
  } catch {
    url = `${scheme}://localhost/`
  }
  return { method: req?.method ?? 'GET', headers, socket: req?.socket, url }
}

function validRejectionStatus(status) {
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 403
}

function isAuthorizedPeer(peer) {
  if (!peer || typeof peer !== 'object') return false
  if (peer.signal?.aborted === true) return false
  return peer.principal?.kind === 'owner'
}

/**
 * Web 服务不会替插件路由鉴权，每个请求都要自己过一遍 Host/Origin 和登录凭证检查。
 * 兼容 DSH 0.2.2+ 的 `connection.admit` 和旧版 DSH 的 `connection.requestRejection`。
 * 新版 Connection 分支仅在取得有效的 owner 会话身份时放行；空判定、无权身份、服务缺失或鉴权异常一律拒绝。
 */
export function requestRejection(ctx, req) {
  let connection
  try {
    connection = ctx?.get?.('connection')
  } catch {
    return 403
  }
  if (typeof connection?.admit === 'function') {
    try {
      const answer = connection.admit(admissionFacts(req))
      if (!answer || typeof answer !== 'object') return 403
      if ('rejection' in answer && answer.rejection !== undefined) {
        return validRejectionStatus(answer.rejection)
      }
      if (isAuthorizedPeer(answer.peer)) return undefined
      return 403
    } catch {
      return 403
    }
  }
  if (typeof connection?.requestRejection === 'function') {
    try {
      const status = connection.requestRejection({ headers: req?.headers ?? {} })
      if (status === undefined || status === null) return undefined
      return validRejectionStatus(status)
    } catch {
      return 403
    }
  }
  return 403
}

export function createHandler(ctx, {
  store = new Store(),
  prepStore = new JsonStore(store.root, { file: 'prep.json', empty: PREP_EMPTY }),
  fetchImpl = fetch,
  getAuthCtx,
  isolateSelection = false,
  selectionFile = null,
  isolateModel = false,
  hostLabel = 'dsh',
  saveDownload = null,
  createCloudBackend = null,
} = {}) {
  const ownerId = createJobOwner()
  const selection = createSelectionController({ isolateSelection, selectionFile })
  const pipeline = new Pipeline({ ctx, store, skillsDir: join(store.root, 'skills'), fetchImpl, hostLabel, ownerId })
  const insightsStore = new JsonStore(store.root, { file: 'insights.json', empty: INSIGHTS_EMPTY })
  const versionChecker = createVersionChecker({ currentVersion: VERSION, fetchImpl })
  const deps = { ctx, store, prepStore, pipeline, insightsStore, versionChecker, fetchImpl, selection, ownerId, hostLabel, isolateModel, saveDownload, createCloudBackend }
  const startupReady = (async () => {
    const [state] = await Promise.all([store.read(), prepStore.read()])
    for (const problem of [...store.problems, ...prepStore.problems]) {
      const warn = ctx.get('logger')?.warn
      if (typeof warn === 'function') warn(problem.message)
      else console.warn(problem.message)
    }
    // 其他宿主正在执行后台任务时，跳过启动期孤儿清理，避免误删进行中的素材。
    if (hasAnyActiveJobLeaseSync(store.root)) return
    // 画室：上次进程异常退出时遗留的 running 任务置为 interrupted，保留已完成图片。
    await recoverStudioJobs(store.root).catch(() => {})
    // 有稿件没加载出来时，无法判断哪些插图是孤儿，宁可不清。
    if (!store.problems.length) {
      await removeOrphanInlineImages(store.root, state.articles)
      await flushPendingAssetCleanup(store, prepStore)
    }
    if (!store.problems.length && !prepStore.problems.length) {
      await reconcilePrep(prepStore, store)
      const latestPrep = await prepStore.read()
      await removeOrphanPrepAssets(store.root, latestPrep, state.articles)
    }
  })().catch(() => {})
  // 启动时恢复用户在插件里选过的模型
  if (!isolateModel) {
    readSettings(store.root).then(saved => {
      setModelOverride(saved.model)
      setModelSlotOverrides(saved.modelSlots)
    }).catch(() => {})
  }
  // 桌面端自定义模型接入：把 settings.json 里保存的配置灌进独立 CLI 上下文。
  // 插件宿主模式（llm 服务来自宿主）时跳过，避免覆盖宿主自己的模型。
  const standaloneLlm = ctx.get('llm')
  const applyStandaloneLlmConfig = settings => {
    if (typeof standaloneLlm?.setConfig !== 'function') return
    standaloneLlm.setConfig({ apiKey: settings.llmApiKey, baseUrl: settings.llmBaseUrl, model: settings.llmModel })
  }
  readSettings(store.root).then(applyStandaloneLlmConfig).catch(() => {})
  const handler = async (req, res) => {
    await startupReady
    try {
      const rejection = requestRejection(getAuthCtx ? getAuthCtx() : ctx, req)
      if (rejection) return json(res, rejection, { error: '未授权' })
      await route(deps, req, res)
    } catch (err) {
      if (res.headersSent) return res.end()
      json(res, err.status || 500, { error: err.message, ...(err.code ? { code: err.code } : {}) })
    }
  }
  handler.resetReview = () => {
    insightsStore.reset()
    deps.legacyLessons?.reset()
    resetReviewCache(store)
  }
  handler.dispose = () => {
    disposeJobOwner(ownerId)
    gdriveAuthSessions.delete(resolve(store.root))
    void disposeChatGPTSubLogin().catch(() => {})
    void disposeDesktopGDriveOAuth().catch(() => {})
  }
  return handler
}

export const name = 'dsh-xiaoyue-write-flow'

export default {
  inject: ['webServer', 'connection'],
  apply(ctx) {
    // DSH 0.2.3+ 的 `connection.admit` 会经由调用方 ctx 读取 `connection.authentication`。
    // 用可选子作用域声明该依赖：旧宿主（< 0.2.3）没有此服务时不影响插件挂载，新宿主提供后自动切过去。
    let authCtx
    if (typeof ctx.inject === 'function') {
      ctx.effect(() => {
        const scope = ctx.inject(['connection', 'connection.authentication'], loginCtx => {
          authCtx = loginCtx
          return () => {
            if (authCtx === loginCtx) authCtx = undefined
          }
        })
        return () => {
          authCtx = undefined
          void Promise.resolve(scope?.dispose?.()).catch(() => {})
        }
      }, 'dsh-xiaoyue-write-flow: connection.authentication scope')
    }
    const handler = createHandler(ctx, { getAuthCtx: () => authCtx ?? ctx })
    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/dsh-xiaoyue-write-flow', handler }), 'dsh-xiaoyue-write-flow: /dsh-xiaoyue-write-flow routes')
  },
}

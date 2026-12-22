
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { blockKind, fixPlan, isCheckable, listMeta } from './article.js'
import { modelInfo, modelOverride, modelSlotOverrides, modelStatus, modelVisionSupport } from './ai.js'
import { coverRuns } from './duplicate-article.js'
import { derivativesView, extractArticleImages, xhsRunsView } from './derive.js'
import { imageHost } from './image-host.js'
import { readInlineStyleCatalog } from './inline-skill.js'
import { normalizeEndMark, normalizeImageFrame, resolveLayoutPreferences, themeColors } from './layout.js'
import { PREP_EMPTY, resolveSponsoredBrief } from './prep.js'
import { runPreflight } from './preflight.js'
import { summarizeH2Subtitles } from './section-subtitles.js'
import { readSettings } from './settings.js'
import { coverSquareFocusOf } from './wechat-meta.js'
import { readStyleState, renderHeadlineSkill, renderWriterSkill } from './writing-style.js'
import { activeCollabXhsJob, activeCoverJob, activeDiagramJob, activeImageJob, activeXhsJob } from './active-jobs.js'
import { activeDraftJob, activeNewspicJob } from './wechat-jobs.js'
import { withInlineStylePreviewUrl } from './test-jobs.js'
import { bannerView, buildPrepPlaceholders, buildSourceBagView } from './prep-view.js'
import { mergePendingAssets } from './asset-cleanup.js'
import { inlineDiagramView } from './inline-jobs.js'
import { listAllWorkSchedules } from './newspic-delivery.js'
import { migratedXhsWorkId } from './newspic-legacy-guard.js'

export function view(article, pipeline, store, inlineStyles = [], inlineStyleWarnings = [], settings = {}, prepState = PREP_EMPTY, articles = [], ownerId = null) {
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
    id: article.id, topic: article.topic, reviewTopic: article.reviewTopic ?? '', material: article.material ?? '', title: article.title, titles: article.titles, summary: article.summary,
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

export async function renderStylePreviewMarkdown(storeRoot, profile) {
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

const withXhsWorkId = (current, xhsWorkId) => (current ? { ...current, xhsWorkId } : current)

export async function snapshotState(ctx, store, pipeline, prepStore, { selection = null, ownerId = null, newspicStore = null } = {}) {
  const state = await store.read()
  const activeId = selection ? selection.get(state) : state.currentId
  const current = state.articles.find(a => a.id === activeId && !a.archivedAt) ?? null
  const info = modelInfo(ctx)
  const [settings, inlineCatalog, styleState, modelSupportsImages, prepState, newspicSchedules, xhsWorkId] = await Promise.all([
    readSettings(store.root),
    readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root }),
    readStyleState(store.root),
    modelVisionSupport(ctx, 'derive'),
    prepStore ? prepStore.read() : Promise.resolve(PREP_EMPTY),
    newspicStore ? listAllWorkSchedules(newspicStore).catch(() => []) : Promise.resolve([]),
    // 卡片已迁移到贴图作品时，文章页只给「在贴图中打开」
    current ? migratedXhsWorkId(store.root, current.id, newspicStore).catch(() => null) : Promise.resolve(null),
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
    articles: state.articles.map(a => ({ ...listMeta(a), writing: Boolean(pipeline.job(a.id)) })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    current: withXhsWorkId(view(current, pipeline, store, inlineCatalog.styles.map(withInlineStylePreviewUrl), inlineCatalog.warnings, settings, prepStore ? prepState : PREP_EMPTY, state.articles, ownerId), xhsWorkId),
    prepPlaceholders: buildPrepPlaceholders(prepState),
    newspicSchedules,
    model: info ? info.model : null, modelPinned: Boolean(modelOverride()), modelSlots: modelSlotOverrides(), modelOk: modelStatus.ok, modelError: modelStatus.error, modelSupportsImages,
    storageProblems: [...store.problems, ...(prepStore?.problems ?? [])].map(p => p.message),
    lastCollab: state.lastCollab ?? null,
    pendingAssetCleanupCount: mergePendingAssets(state.pendingAssetCleanup).length,
  }
}

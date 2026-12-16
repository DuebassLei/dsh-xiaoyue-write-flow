import { contentFingerprint } from '../src/content-fingerprint.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'
import { normalizePersonalTemplateSpec } from '../src/xhs-template-shared.js'
import {
  freezeRun,
  recordVersion,
  resolveXhsRunForCapture,
  xhsDraftRevisionSignature,
} from './derive-draft-model.js'
import { DEFAULT_XHS_TWEAKS, resolveXhsThemeVars } from './xhs-card-html.js'
import { measureOffscreenXhsCard } from './xhs-card-render.js'
import { deriveTemplateDeckStyle } from './xhs-deck-style.js'
import { readXhsProofPage } from './xhs-free-layout.js'
import { buildRedactedDeckCssAndExemplars, extractDomNodeTable } from './xhs-template-exemplars.js'
import { extractPageLayoutRegions, selectTemplateLayouts } from './xhs-template-layouts.js'

export { freezeRun, resolveXhsRunForCapture }

let captureOperationClock = 0

function nextOperationId() {
  if (globalThis.crypto?.randomUUID) return `op_${globalThis.crypto.randomUUID()}`
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function computeCaptureThemeKey({ deckStyle = 'tech', tweaks = null, palette = null } = {}) {
  const mergedTweaks = { ...DEFAULT_XHS_TWEAKS, ...(tweaks || {}) }
  const vars = resolveXhsThemeVars({ deckStyle, palette: palette || {}, tweaks: mergedTweaks })
  return contentFingerprint(JSON.stringify({
    deckStyle,
    preset: mergedTweaks.preset,
    vars,
  }))
}

export function buildCaptureMeasurementCacheKey({
  articleId = '',
  runId = '',
  revisionToken = '',
  fontEpoch = '',
  themeKey = '',
  referenceIndex = null,
} = {}) {
  return JSON.stringify([
    String(articleId ?? ''),
    String(runId ?? ''),
    String(revisionToken ?? ''),
    String(fontEpoch ?? ''),
    String(themeKey ?? ''),
    Number.isInteger(referenceIndex) ? referenceIndex : -1,
  ])
}

export function freezeXhsTemplateCapture({
  articleId = '',
  runId = '',
  xhsRuns = [],
  activeRecord = null,
  deriveDrafts = null,
  styleSource = null,
  palette = null,
  fontEpoch = '',
  operationId = '',
} = {}) {
  if (!articleId) throw new Error('缺少目标文章 ID')
  const { run, runId: resolvedRunId, draftEntry, dirty } = resolveXhsRunForCapture({
    articleId,
    runId,
    xhsRuns,
    activeRecord,
    deriveDrafts,
  })
  const payload = freezeRun(run, draftEntry)
  const frozenPalette = palette ? structuredClone(palette) : null
  const referenceIndex = (
    styleSource
    && styleSource.articleId === articleId
    && styleSource.run === resolvedRunId
    && Number.isInteger(styleSource.index)
    && styleSource.index >= 0
    && styleSource.index < (payload.cards?.length ?? 0)
  )
    ? styleSource.index
    : null
  const revisionToken = `${recordVersion(run)}:${xhsDraftRevisionSignature(payload)}`
  const themeKey = computeCaptureThemeKey({
    deckStyle: payload.deckStyle || 'tech',
    tweaks: payload.tweaks || null,
    palette: frozenPalette,
  })
  const resolvedOperationId = String(operationId || '').trim() || nextOperationId()
  const cacheKey = buildCaptureMeasurementCacheKey({
    articleId,
    runId: resolvedRunId,
    revisionToken,
    fontEpoch,
    themeKey,
    referenceIndex,
  })
  captureOperationClock += 1
  return {
    operationId: resolvedOperationId,
    epoch: captureOperationClock,
    articleId: String(articleId),
    runId: resolvedRunId,
    dirty,
    payload,
    palette: frozenPalette,
    referenceIndex,
    revisionToken,
    fontEpoch: String(fontEpoch ?? ''),
    themeKey,
    cacheKey,
  }
}

export async function measureFrozenXhsDeck(frozen, {
  liveMount = null,
  signal = null,
  imageTimeoutMs = 2500,
  onInspectCard = null,
} = {}) {
  const cards = Array.isArray(frozen?.payload?.cards) ? frozen.payload.cards : []
  const canReuseLive = Boolean(
    liveMount
    && liveMount.articleId === frozen.articleId
    && liveMount.runId === frozen.runId
    && liveMount.revisionToken === frozen.revisionToken
    && liveMount.themeKey === frozen.themeKey
    && Array.isArray(liveMount.roots)
    && liveMount.roots.length === cards.length
    && liveMount.roots.every(root => Boolean(root?.isConnected)),
  )

  const pages = []
  const reports = []
  const extractedByIndex = Array.from({ length: cards.length }, () => null)
  const nodeTablesByIndex = Array.from({ length: cards.length }, () => null)

  const wrapInspect = (index, card) => info => {
    extractedByIndex[index] = extractPageLayoutRegions(info)
    nodeTablesByIndex[index] = extractDomNodeTable(info.root)
    onInspectCard?.(index, card, info, extractedByIndex[index], nodeTablesByIndex[index])
  }

  if (canReuseLive) {
    for (let index = 0; index < cards.length; index++) {
      const card = cards[index]
      if (signal?.aborted) {
        const err = typeof DOMException === 'function'
          ? new DOMException('Aborted', 'AbortError')
          : Object.assign(new Error('Aborted'), { name: 'AbortError' })
        throw err
      }
      pages.push(readXhsProofPage(liveMount.roots[index], wrapInspect(index, card)))
      reports.push(null)
    }
    const layoutSelection = selectTemplateLayouts({
      cards,
      pages,
      extractedByIndex,
      reference: frozen?.referenceIndex ?? null,
    })
    return { pages, reports, extractedByIndex, nodeTablesByIndex, layoutSelection, usedLive: true }
  }

  const deckOpts = {
    mode: frozen?.payload?.mode,
    templateSnapshot: frozen?.payload?.templateSnapshot || null,
    deckStyle: frozen?.payload?.deckStyle || 'tech',
    palette: frozen?.palette || {},
    tweaks: frozen?.payload?.tweaks || null,
    customCss: frozen?.payload?.customCss || '',
    designPrompt: frozen?.payload?.designPrompt || '',
    artDirection: frozen?.payload?.artDirection || null,
    signal,
    imageTimeoutMs,
  }
  for (let index = 0; index < cards.length; index++) {
    const card = cards[index]
    const measured = await measureOffscreenXhsCard(card, {
      ...deckOpts,
      index,
      total: cards.length,
      onInspect: wrapInspect(index, card),
    })
    pages.push(measured?.page ?? null)
    reports.push(measured?.report ?? null)
  }
  const layoutSelection = selectTemplateLayouts({
    cards,
    pages,
    extractedByIndex,
    reference: frozen?.referenceIndex ?? null,
  })
  return { pages, reports, extractedByIndex, nodeTablesByIndex, layoutSelection, usedLive: false }
}

export function evaluateCapturedDeckStyle(frozen, measuredPages = []) {
  const cards = Array.isArray(frozen?.payload?.cards) ? frozen.payload.cards : []
  return deriveTemplateDeckStyle(cards, measuredPages, frozen?.referenceIndex ?? null)
}

export function buildCapturedTemplatePreviews(frozen, measured) {
  const payload = frozen?.payload || {}
  const cards = Array.isArray(payload.cards) ? payload.cards : []
  const pages = Array.isArray(measured?.pages) ? measured.pages : []
  const extractedByIndex = Array.isArray(measured?.extractedByIndex) ? measured.extractedByIndex : []
  const nodeTablesByIndex = Array.isArray(measured?.nodeTablesByIndex) ? measured.nodeTablesByIndex : []
  const layoutSelection = measured?.layoutSelection || selectTemplateLayouts({
    cards,
    pages,
    extractedByIndex,
    reference: frozen?.referenceIndex ?? null,
  })
  const { styleResult, layouts, exemplarSources, folio } = layoutSelection

  const exemplarItems = exemplarSources.map(src => {
    const card = cards[src.index] || {}
    return {
      role: src.role,
      kind: src.kind,
      pattern: src.pattern,
      topology: src.topology,
      requiresImage: src.requiresImage,
      capacity: src.capacity,
      regions: extractedByIndex[src.index]?.regions || [],
      nodeTable: nodeTablesByIndex[src.index] || null,
      rawHtml: nodeTablesByIndex[src.index] ? '' : (card.html || ''),
      pageCss: card.pageCss || '',
    }
  })

  const { sharedCss, exemplars } = buildRedactedDeckCssAndExemplars({
    sharedCss: payload.customCss || '',
    items: exemplarItems,
  })

  const palette = { ...(styleResult.palette || {}) }
  if (payload.tweaks?.surface && !palette.paper) palette.paper = payload.tweaks.surface
  if (payload.tweaks?.ink && !palette.ink) palette.ink = payload.tweaks.ink
  if (payload.tweaks?.accent && !palette.primary) palette.primary = payload.tweaks.accent
  if (payload.tweaks?.accent2 && !palette.accent) palette.accent = payload.tweaks.accent2

  const grid = { ...(styleResult.grid || {}) }
  if (folio && folio !== 'none' && !grid.folio) grid.folio = folio

  const spec = normalizePersonalTemplateSpec({
    deckStyle: payload.deckStyle || 'tech',
    ...(payload.tweaks ? { tweaks: payload.tweaks } : {}),
    ...(Object.keys(palette).length ? { palette } : {}),
    ...(styleResult.type && Object.keys(styleResult.type).length ? { type: styleResult.type } : {}),
    ...(Object.keys(grid).length ? { grid } : {}),
    ...(sharedCss ? { sharedCss } : {}),
    layouts,
    ...(exemplars.length ? { exemplars } : {}),
  })

  const previews = renderTemplatePreviews(spec)
  return {
    spec,
    previews,
    styleResult,
    layoutSelection,
    extraction: {
      status: 'basic',
      eligiblePages: Math.max(1, styleResult.eligiblePages || 0),
      totalPages: Math.max(1, styleResult.totalPages || cards.length),
      ...(Number.isInteger(styleResult.referencePage) ? { referencePage: styleResult.referencePage } : {}),
    },
  }
}

export function beginCaptureOperation(capturesMap = {}, frozen = {}) {
  const base = capturesMap && typeof capturesMap === 'object' ? capturesMap : {}
  const articleId = String(frozen.articleId ?? '')
  const runId = String(frozen.runId ?? '')
  const operationId = String(frozen.operationId ?? '')
  if (!articleId || !runId || !operationId) return base
  const slotKey = `${articleId}:${runId}`
  const existing = base[slotKey]
  if (Number.isInteger(existing?.epoch) && Number.isInteger(frozen.epoch) && frozen.epoch < existing.epoch) {
    return base
  }
  return {
    ...base,
    [slotKey]: {
      articleId,
      runId,
      operationId,
      ...(Number.isInteger(frozen.epoch) ? { epoch: frozen.epoch } : {}),
      inFlight: true,
      status: 'capturing',
    },
  }
}

export function applyAsyncCaptureResult(capturesMap = {}, update = {}) {
  const base = capturesMap && typeof capturesMap === 'object' ? capturesMap : {}
  const articleId = String(update.articleId ?? '')
  const runId = String(update.runId ?? '')
  const operationId = String(update.operationId ?? '')
  if (!articleId || !runId || !operationId) return base
  const slotKey = `${articleId}:${runId}`
  const existing = base[slotKey]
  if (existing?.operationId && existing.operationId !== operationId) {
    return base
  }
  return {
    ...base,
    [slotKey]: {
      ...(existing || {}),
      ...structuredClone(update),
      articleId,
      runId,
      operationId,
    },
  }
}

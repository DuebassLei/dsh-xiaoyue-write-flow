import { workKey } from '../src/newspic-model.js'
import { contentFingerprint } from '../src/content-fingerprint.js'
import { cardContentVersion } from '../src/derive-shared.js'

export function deriveDraftKey(articleId, platform, runId = '') {
  return platform === 'xhs' && runId ? `${articleId}:${platform}:${runId}` : `${articleId}:${platform}`
}

export function recordVersion(record) {
  return `${record?.id ?? ''}:${record?.createdAt ?? ''}:${record?.editedAt ?? ''}:${record?.variant ?? ''}`
}

export function xhsCardDraftSignature(card) {
  if (!card) return ''
  return `${cardContentVersion(card)}:${JSON.stringify(card.imageFraming ?? null)}`
}

export function hasUnsavedXhsCardDraft(record, draftEntry, cardIndex) {
  const localCard = draftEntry?.payload?.cards?.[cardIndex]
  if (!localCard) return false
  const serverCard = record?.payload?.cards?.[cardIndex]
  if (!serverCard) return true
  return xhsCardDraftSignature(localCard) !== xhsCardDraftSignature(serverCard)
}

export function mergeRedesignedXhsCardDraft({
  existingDraft,
  serverRecord,
  cardIndex,
  expectedDraftCardHash = '',
} = {}) {
  const serverCard = serverRecord?.payload?.cards?.[cardIndex] ?? null
  if (!existingDraft?.payload || !serverCard) {
    return { status: 'no-draft', nextDraft: null, serverCard }
  }
  const currentLocalCard = existingDraft.payload.cards?.[cardIndex] ?? null
  const currentLocalHash = xhsCardDraftSignature(currentLocalCard)
  if (expectedDraftCardHash && currentLocalHash && currentLocalHash !== expectedDraftCardHash) {
    return {
      status: 'local-changed',
      nextDraft: existingDraft,
      serverCard,
    }
  }
  const mergedCards = (existingDraft.payload.cards ?? []).map((card, idx) => (
    idx === cardIndex ? serverCard : card
  ))
  return {
    status: 'merged',
    nextDraft: {
      ...existingDraft,
      baseVersion: recordVersion(serverRecord),
      payload: {
        ...existingDraft.payload,
        ...(serverRecord.payload?.mode !== undefined ? { mode: serverRecord.payload.mode } : {}),
        ...(serverRecord.payload?.templateSnapshot !== undefined ? { templateSnapshot: serverRecord.payload.templateSnapshot } : {}),
        ...(serverRecord.payload?.templateOverrides !== undefined ? { templateOverrides: serverRecord.payload.templateOverrides } : {}),
        cards: mergedCards,
      },
    },
    serverCard,
  }
}

export function resolveThreadEditorState(record, draftEntry) {
  if (record && draftEntry?.payload) {
    return {
      variant: draftEntry.variant ?? record.variant ?? 'jike',
      posts: Array.isArray(draftEntry.payload.posts) ? draftEntry.payload.posts : [],
      dirty: true,
      baseChanged: draftEntry.baseVersion !== recordVersion(record),
    }
  }
  return {
    variant: record?.variant ?? 'jike',
    posts: Array.isArray(record?.payload?.posts) ? record.payload.posts : [],
    dirty: false,
    baseChanged: false,
  }
}

export function freezeRun(record, entry = null) {
  const { draft } = resolveXhsEditorState(record, entry)
  if (!draft) throw new Error('找不到要收藏的版本')
  return structuredClone(draft)
}

export function xhsDraftRevisionSignature(draft) {
  if (!draft || typeof draft !== 'object') return ''
  const cards = Array.isArray(draft.cards) ? draft.cards.map(xhsCardDraftSignature) : []
  return contentFingerprint(JSON.stringify({
    mode: draft.mode ?? '',
    deckStyle: draft.deckStyle ?? '',
    designPrompt: draft.designPrompt ?? '',
    customCss: draft.customCss ?? '',
    tweaks: draft.tweaks ?? null,
    artDirection: draft.artDirection ?? null,
    templateSnapshotId: draft.templateSnapshot?.id ?? '',
    templateSnapshotRev: draft.templateSnapshot?.revision ?? 0,
    cards,
  }))
}

export function resolveXhsRunForCapture({
  articleId = '',
  runId = '',
  xhsRuns = [],
  activeRecord = null,
  deriveDrafts = null,
} = {}) {
  const list = Array.isArray(xhsRuns) ? xhsRuns.filter(Boolean) : []
  const targetId = String(runId || activeRecord?.id || list.find(r => r.active)?.id || list.at(-1)?.id || '')
  const run = (targetId && list.find(r => r.id === targetId))
    || (activeRecord && (!targetId || activeRecord.id === targetId) ? activeRecord : null)
  if (!run) throw new Error('找不到要收藏的版本')
  const draftEntry = articleId && deriveDrafts && typeof deriveDrafts === 'object'
    ? (deriveDrafts[deriveDraftKey(articleId, 'xhs', run.id)] ?? null)
    : null
  return {
    run,
    runId: String(run.id ?? targetId),
    draftEntry,
    dirty: Boolean(draftEntry?.payload),
  }
}

export function resolveXhsEditorState(record, draftEntry) {
  if (record && draftEntry?.payload) {
    return {
      draft: draftEntry.payload,
      dirty: true,
      baseChanged: draftEntry.baseVersion !== recordVersion(record),
    }
  }
  return {
    draft: record?.payload ?? null,
    dirty: false,
    baseChanged: false,
  }
}

export function hasUnsavedDeriveDrafts(articleId, deriveDrafts) {
  if (!articleId || !deriveDrafts || typeof deriveDrafts !== 'object') return false
  const prefix = `${articleId}:`
  return Object.entries(deriveDrafts).some(([key, entry]) => key.startsWith(prefix) && Boolean(entry))
}

export function hasUnsavedPlatformDraft(articleId, platform, deriveDrafts) {
  if (!articleId || !platform || !deriveDrafts || typeof deriveDrafts !== 'object') return false
  const exact = `${articleId}:${platform}`
  const prefix = `${exact}:`
  return Object.entries(deriveDrafts).some(([key, entry]) => (key === exact || key.startsWith(prefix)) && Boolean(entry))
}

export function shouldConfirmDeriveAction({ action, platform = '', dirty, record }) {
  if (action !== 'generate' && action !== 'delete') return { confirm: false, reason: null }
  if (action === 'generate' && platform === 'xhs') {
    if (dirty) return { confirm: true, reason: 'unsaved-before-new-run' }
    return { confirm: false, reason: null }
  }
  if (dirty) return { confirm: true, reason: 'unsaved' }
  if (record?.editedAt) return { confirm: true, reason: 'edited' }
  return { confirm: false, reason: null }
}

export function resolveComparedXhsRuns(xhsRuns, selectedRunIds = null, maxCompare = 4) {
  const list = Array.isArray(xhsRuns) ? xhsRuns.filter(Boolean) : []
  if (!list.length) return []
  const limit = Math.max(1, Number(maxCompare) || 4)
  const newestFirst = [...list].reverse()
  if (Array.isArray(selectedRunIds) && selectedRunIds.length > 0) {
    const selectedSet = new Set(selectedRunIds)
    const picked = newestFirst.filter(run => selectedSet.has(run.id)).slice(0, limit)
    if (picked.length > 0) return picked
  }
  const active = newestFirst.find(run => run.active)
  const picked = newestFirst.slice(0, limit)
  if (active && !picked.some(run => run.id === active.id)) {
    return [active, ...picked.slice(0, limit - 1)]
  }
  return picked
}

export function buildMarkdownRefreshKey({ article, target = 'blog', fixedLines = [] } = {}) {
  const blocks = Array.isArray(article?.blocks) ? article.blocks.map(block => String(block?.text ?? '')) : []
  const normalizedFixed = Array.isArray(fixedLines) ? fixedLines.map(line => String(line ?? '')) : []
  return [
    String(article?.id ?? ''),
    String(article?.title ?? ''),
    String(target ?? 'blog'),
    JSON.stringify(normalizedFixed),
    ...blocks,
  ].join('\u0001')
}

export function canExportMarkdown({ loading, error, result } = {}) {
  return Boolean(!loading && !error && result?.markdown)
}

export function summarizeCardPreviews(settledResults) {
  const list = Array.isArray(settledResults) ? settledResults : []
  const items = list.map(entry => (
    entry?.status === 'fulfilled'
      ? { status: 'ok', url: entry.value?.url ?? '', overflow: Boolean(entry.value?.overflow) }
      : { status: 'error', error: entry?.reason?.message || '预览渲染失败' }
  ))
  const failedCount = items.filter(item => item.status === 'error').length
  if (items.length > 0 && failedCount === items.length) {
    return { status: 'error', items, failedCount, error: items[0].error }
  }
  if (failedCount > 0) {
    return {
      status: 'ready',
      items,
      failedCount,
      error: `有 ${failedCount} 张卡片预览渲染失败，可点击重试或直接下载图片。`,
    }
  }
  return { status: 'ready', items, failedCount: 0, error: null }
}

export function deriveWorkDraftKey(workId, runId = '') {
  return workKey(workId, runId)
}

export function migrateLegacyDeriveDraft(deriveDrafts, { workId, runId = '', legacyArticleId = '' } = {}) {
  const map = deriveDrafts && typeof deriveDrafts === 'object' ? deriveDrafts : {}
  const targetKey = deriveWorkDraftKey(workId, runId)
  if (!workId || map[targetKey]) {
    return { drafts: map, key: targetKey, migrated: false }
  }
  if (!legacyArticleId) {
    return { drafts: map, key: targetKey, migrated: false }
  }
  const candidates = runId
    ? [deriveDraftKey(legacyArticleId, 'xhs', runId), deriveDraftKey(legacyArticleId, 'xhs')]
    : [deriveDraftKey(legacyArticleId, 'xhs')]
  const matchedKey = candidates.find(candidate => Boolean(map[candidate]))
  if (!matchedKey) {
    return { drafts: map, key: targetKey, migrated: false }
  }
  const next = { ...map, [targetKey]: map[matchedKey] }
  delete next[matchedKey]
  return { drafts: next, key: targetKey, migrated: true, fromKey: matchedKey }
}

export function resolveWorkDraftEntry(deriveDrafts, { workId, runId = '', legacyArticleId = '' } = {}) {
  const { drafts, key, migrated } = migrateLegacyDeriveDraft(deriveDrafts, { workId, runId, legacyArticleId })
  return {
    key,
    entry: drafts[key] ?? null,
    drafts,
    migrated,
  }
}

export function hasUnsavedWorkDraft(workId, deriveDrafts) {
  if (!workId || !deriveDrafts || typeof deriveDrafts !== 'object') return false
  const prefix = `["newspic",${JSON.stringify(String(workId))},`
  return Object.entries(deriveDrafts).some(([key, entry]) => key.startsWith(prefix) && Boolean(entry))
}

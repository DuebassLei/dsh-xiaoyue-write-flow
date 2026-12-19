import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { removeCoverFiles } from './cover.js'
import { coverRuns } from './duplicate-article.js'
import { inlineDiagramAssetEntries, removeInlineImageFiles } from './inline-assets.js'
import { extractPrepAssetRefs, isPrepAssetReferenced } from './prep.js'

export const PREP_ASSET_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const PREP_ASSET_EXT_SET = new Set(['png', 'jpg', 'gif', 'webp'])

export async function cleanupUnreferencedPrepAssets(store, prepStore, candidateImages) {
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

export function coverAssetEntries(article) {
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

export function articlePrepAssetRefs(article) {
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

export function normalizePendingAssetItem(item) {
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

export function pendingAssetKey(item) {
  if (item.kind === 'cover') return `cover:${item.id}.${item.format}`
  if (item.kind === 'inline-image') return `inline-image:${item.assetId}.${item.format}`
  return `prep-asset:${item.assetId}.${item.ext}`
}

export function mergePendingAssets(existing, additions) {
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

export async function flushPendingAssetCleanup(store, prepStore) {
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

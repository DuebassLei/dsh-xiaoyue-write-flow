import { randomUUID } from 'node:crypto'
import { clearXhsNewspicCardReceipts, recordXhsNewspicPush } from './derive.js'
import { readInlineImage } from './inline-assets.js'
import { acquireJobLeaseSync, busyLeaseMessage, readActiveJobLeaseSync } from './job-lease.js'
import { MAX_NEWSPIC_IMAGES, contentImageUrls, pushWechatDraft, pushWechatNewspicDraft } from './wechat.js'
import { readZipEntries } from './zip-reader.js'
import { DRAFT_JOB_TTL_MS, MAX_WECHAT_MEDIA_CACHE, draftJobMap, newspicJobMap, wechatMediaCacheStore } from './job-stores.js'

export function buildLocalArticleImageMap(article) {
  const map = new Map()
  for (const diagram of article?.inlineDiagrams ?? []) {
    if (diagram?.publicUrl && diagram?.assetId) map.set(diagram.publicUrl, diagram.assetId)
    for (const ver of diagram?.versions ?? []) {
      if (ver?.publicUrl && ver?.assetId) map.set(ver.publicUrl, ver.assetId)
    }
  }
  return map
}

export function shortDraftImageLabel(url, index) {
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

export function publicDraftJob(job) {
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

export function activeDraftJob(store, articleId, ownerId = null) {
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

export function isDraftJobRunning(store, articleId, ownerId = null) {
  return activeDraftJob(store, articleId, ownerId)?.status === 'running'
}

// 独立作品推草稿与渲染共用作品级租约（newspic-work），两者原子互斥；文章推送仍用 newspic
export const NEWSPIC_WORK_LEASE = 'newspic-work'

export function activeNewspicJob(store, articleId, ownerId = null, scope = 'newspic') {
  const map = newspicJobMap(store)
  const local = map.get(articleId)
  if (local) {
    if (local.status !== 'running' && local.finishedAt && Date.now() - local.finishedAt > DRAFT_JOB_TTL_MS) {
      map.delete(articleId)
    } else {
      return publicDraftJob(local)
    }
  }
  const remote = readActiveJobLeaseSync(store?.root, articleId, scope, ownerId)
  // 作品级租约也可能是渲染任务持有：只把推送当成推送进度
  if (!remote || remote.kind !== 'newspic') return null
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

export function isNewspicJobRunning(store, articleId, ownerId = null, scope = 'newspic') {
  return activeNewspicJob(store, articleId, ownerId, scope)?.status === 'running'
}

export async function parseNewspicZipPayload(zipBuffer) {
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
    projectId: typeof manifest.projectId === 'string' ? manifest.projectId.trim().slice(0, 40) : '',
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

export async function startWechatNewspicJob(deps, {
  article = null,
  ownerKey = null,
  leaseScope = 'newspic',
  leaseKey = null,
  receiptWriter = null,
  receiptsCleaner = null,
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
  // 项目模式：article 为空，ownerKey 形如 project:<id>，回执由 receiptWriter 写入贴图项目存储。
  const mapKey = ownerKey || article?.id
  const leaseOwnerKey = leaseKey || mapKey
  const map = newspicJobMap(store)
  const existing = map.get(mapKey)
  if (existing?.status === 'running') return existing
  const remote = readActiveJobLeaseSync(store?.root, leaseOwnerKey, leaseScope, ownerId)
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
    ? acquireJobLeaseSync(store.root, leaseOwnerKey, leaseScope, {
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
  map.set(mapKey, job)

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
    if (typeof receiptWriter === 'function') {
      await receiptWriter({
        mediaId: result.mediaId,
        appId,
        pushedAt: new Date().toISOString(),
        cards: result.cardReceipts,
      }).catch(() => {})
    } else {
      await recordXhsNewspicPush(store, {
        id: article.id,
        runId: cleanRunId,
        mediaId: result.mediaId,
        appId,
        pushedAt: new Date().toISOString(),
        cards: result.cardReceipts,
      }).catch(() => {})
    }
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
      if (typeof receiptsCleaner === 'function') await receiptsCleaner().catch(() => {})
      else await clearXhsNewspicCardReceipts(store, { id: article.id, runId: cleanRunId }).catch(() => {})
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

export async function startWechatDraftJob(deps, { article, html, settings, cover = null, existingMediaId = null, accountId = '' }) {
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

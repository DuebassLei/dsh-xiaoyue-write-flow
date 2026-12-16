// M2 incremental cloud sync engine: streaming scan, .sync-staging/blobs/ cache,
// in-lock drift recheck, journal crash recovery, .sync-base/ rebuild, and first-sync strategies.
// Zero node: imports.

import { stageDuplicatedArticle } from './article-duplicate-core.js'
import {
  BACKUP_LIMITS,
  SECRET_FILES,
  isHostLocal,
  isSidecar,
  keepLocalSecrets,
  stripSecrets,
} from './backup.js'
import { CLOUD_ERROR_CODES, CloudError } from './cloud-backend.js'
import {
  SYNC_BASE_DIR,
  SYNC_JOURNAL_PATH,
  readSyncBaseJson,
  readSyncConfig,
  readSyncState,
  resetSyncBase,
  writeSyncBaseJson,
  writeSyncState,
} from './cloud-config.js'
import {
  MANIFEST_FORMAT,
  MANIFEST_SCHEMA_VERSION,
  canonicalManifestHash,
  canonicalStringify,
  sha256Hex,
  validateRemoteManifest,
  validateSyncRelPath,
} from './cloud-manifest.js'
import { planThreeWayMerge } from './cloud-merge.js'

const WS = '/workspace'
const STAGING_DIR = '/workspace/.sync-staging'
const STAGING_BLOBS_DIR = '/workspace/.sync-staging/blobs'
const STAGING_CONFLICTS_DIR = '/workspace/.sync-staging/conflicts'
const MANIFEST_KEY = 'sync/manifest.json'
const SECRETS_KEY = 'sync/secrets.enc.json'
const GC_LOCK_KEY = 'sync/gc.lock.json'

const SHARED_JSON_REL_PATHS = Object.freeze([
  'index.json',
  'images/index.json',
  'prep.json',
  'insights.json',
])
const FIRST_SYNC_STRATEGIES = new Set(['pull-overwrite', 'merge', 'push-overwrite'])

const TRANSFER_CONCURRENCY = 4
const BLOB_MULTIPART_THRESHOLD = 8 * 1024 * 1024
const TRANSFER_MAX_RETRIES = 2
const DEFAULT_TRANSFER_RETRY_DELAY_MS = 500
const MAX_DRIFT_RETRIES = 3
const MAX_CAS_RETRIES = 3
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000
const DEFAULT_GC_WAIT_MS = 50

const enc = new TextEncoder()
const dec = new TextDecoder()

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const conflict = message => Object.assign(new Error(message), { status: 409 })

class LocalDriftError extends Error {
  constructor(message = '工作区在同步传输期间发生变更') {
    super(message)
    this.name = 'LocalDriftError'
  }
}

function refuseIfBusy(isBusy, message = '有任务正在生成，请等待完成后再同步') {
  if (typeof isBusy === 'function' && isBusy()) {
    throw conflict(message)
  }
}

function isRetryableTransferError(err) {
  return (
    err?.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR
    && (err.status === 408 || err.status === 429 || err.status >= 500 || !Number.isFinite(err.status))
  )
}

async function withTransferRetry(fn, { maxRetries = TRANSFER_MAX_RETRIES, baseDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn()
    } catch (err) {
      if (!isRetryableTransferError(err) || attempt >= maxRetries) throw err
      const delay = baseDelayMs * (2 ** attempt)
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

async function uploadBlobBytes(backend, sha256, bytes, retryOpts) {
  const key = `blobs/${sha256}`
  const opts = { contentType: 'application/octet-stream' }
  return withTransferRetry(async () => {
    if (bytes.byteLength > BLOB_MULTIPART_THRESHOLD && typeof backend.putMultipart === 'function') {
      await backend.putMultipart(key, bytes, opts)
    } else {
      await backend.put(key, bytes, opts)
    }
  }, retryOpts)
}

function toBytes(raw) {
  if (raw instanceof Uint8Array && raw.constructor === Uint8Array) return raw
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  return new Uint8Array(raw)
}

function deepEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const keysA = Object.keys(a).filter(k => a[k] !== undefined)
  const keysB = Object.keys(b).filter(k => b[k] !== undefined)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || b[key] === undefined) return false
    if (!deepEqual(a[key], b[key])) return false
  }
  return true
}

function shortRandomToken() {
  const bytes = new Uint8Array(4)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function sanitizeToken(value, fallback = 'local', maxLen = 16) {
  const cleaned = String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen)
  return cleaned || fallback
}

function resolveDate(now) {
  const raw = typeof now === 'function' ? now() : now
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? new Date() : raw
  if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return new Date()
}

function parentDirOf(absPath) {
  const idx = absPath.lastIndexOf('/')
  return idx > 0 ? absPath.slice(0, idx) : ''
}

async function readOptionalFile(vfs, absPath) {
  try {
    return await vfs.readFile(absPath)
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

async function readOptionalJson(vfs, absPath, label, { objectOnly = true } = {}) {
  const bytes = await readOptionalFile(vfs, absPath)
  if (bytes === null) return null
  let parsed
  try {
    parsed = JSON.parse(dec.decode(bytes))
  } catch {
    throw bad(`${label} 已损坏，无法解析 JSON。`)
  }
  if (objectOnly && !isPlainObject(parsed)) {
    throw bad(`${label} 格式无效。`)
  }
  return parsed
}

async function writeVfsBytes(targetVfs, absPath, bytes) {
  const dir = parentDirOf(absPath)
  if (dir) await targetVfs.mkdir(dir, { recursive: true })
  await targetVfs.writeFile(absPath, toBytes(bytes))
}

async function writeVfsJson(targetVfs, absPath, value) {
  await writeVfsBytes(targetVfs, absPath, enc.encode(JSON.stringify(value, null, 2)))
}

async function cleanupEmptyParents(targetVfs, absPath) {
  let dir = parentDirOf(absPath)
  while (dir && dir.startsWith(`${WS}/`)) {
    const rel = dir.slice(WS.length + 1)
    if (!rel || isHostLocal(rel)) break
    const remaining = await targetVfs.listFiles(dir).catch(() => null)
    if (!remaining || remaining.length > 0) break
    await targetVfs.rm(dir, { recursive: true, force: true }).catch(() => {})
    dir = parentDirOf(dir)
  }
}

async function removeJsonBackupSidecar(targetVfs, relPath) {
  if (!relPath.endsWith('.json')) return
  await targetVfs.rm(`${WS}/${relPath}.bak`, { force: true }).catch(() => {})
}

async function cleanupStaleJsonBackups(targetVfs, { targetFiles, tombstones = {}, sweepAllMissing = false }) {
  const allFiles = await targetVfs.listFiles(WS).catch(() => [])
  for (const absPath of allFiles) {
    if (!absPath.startsWith(`${WS}/`) || !absPath.endsWith('.json.bak')) continue
    const relBak = absPath.slice(WS.length + 1)
    if (isHostLocal(relBak)) continue
    const mainRel = relBak.slice(0, -4)
    if (Object.hasOwn(targetFiles, mainRel)) continue
    if (!sweepAllMissing && !Object.hasOwn(tombstones, mainRel)) continue
    await targetVfs.rm(absPath, { force: true }).catch(() => {})
    await cleanupEmptyParents(targetVfs, absPath)
  }
}

function isMissingCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB || err?.status === 404
}

function isConflictCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR || err?.status === 412
}

async function runWithConcurrency(items, limit, worker) {
  const list = Array.isArray(items) ? items : [...items]
  if (list.length === 0) return []
  const results = new Array(list.length)
  let nextIdx = 0
  const count = Math.min(Math.max(1, limit), list.length)
  await Promise.all(Array.from({ length: count }, async () => {
    while (true) {
      const idx = nextIdx
      nextIdx += 1
      if (idx >= list.length) break
      results[idx] = await worker(list[idx], idx)
    }
  }))
  return results
}

function parseSettingsObject(bytes) {
  let parsed
  try {
    parsed = JSON.parse(dec.decode(bytes))
  } catch {
    throw bad('本地 settings.json 已损坏，无法解析 JSON，已中止同步以防密钥泄露。')
  }
  if (!isPlainObject(parsed)) {
    throw bad('本地 settings.json 格式无效，已中止同步以防密钥泄露。')
  }
  return parsed
}

function encodeSanitizedSettingsBytes(settingsObj) {
  return enc.encode(canonicalStringify(stripSecrets(settingsObj)))
}

function encodeUploadBytesForPath(relPath, rawBytes) {
  if (relPath === 'settings.json') {
    return encodeSanitizedSettingsBytes(parseSettingsObject(rawBytes))
  }
  return toBytes(rawBytes)
}

function listSyncableRelPaths(allPaths) {
  const rels = []
  for (const absPath of allPaths) {
    if (!absPath.startsWith(`${WS}/`)) continue
    const rel = absPath.slice(WS.length + 1)
    if (!rel || isHostLocal(rel) || isSidecar(rel) || Object.hasOwn(SECRET_FILES, rel)) continue
    validateSyncRelPath(rel, '工作区文件路径')
    rels.push(rel)
  }
  rels.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return rels
}

/**
 * Stream/sequential scan of local workspace: reads one file at a time, hashes it
 * (failing closed if settings.json is corrupt), and immediately releases file bytes.
 */
async function scanWorkspace(vfs) {
  const rels = listSyncableRelPaths(await vfs.listFiles(WS))
  if (rels.length > BACKUP_LIMITS.maxEntries) {
    throw bad(`工作区文件数（${rels.length}）超过同步上限 ${BACKUP_LIMITS.maxEntries}。`)
  }
  const snapshot = {}
  let totalBytes = 0
  for (const rel of rels) {
    const raw = await vfs.readFile(`${WS}/${rel}`)
    const effective = encodeUploadBytesForPath(rel, raw)
    const size = effective.byteLength
    if (size > BACKUP_LIMITS.maxFileBytes) {
      throw bad(`文件 ${rel} 大小超出单文件同步上限 64 MB。`)
    }
    totalBytes += size
    if (totalBytes > BACKUP_LIMITS.maxTotalBytes) {
      throw bad('工作区总大小超出同步上限。')
    }
    const sha256 = await sha256Hex(effective)
    Object.defineProperty(snapshot, rel, {
      value: { sha256, size },
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return { snapshot, fileCount: rels.length, totalBytes }
}

function snapshotsEqual(a, b) {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (!Object.hasOwn(b, k)) return false
    if (a[k].sha256 !== b[k].sha256 || a[k].size !== b[k].size) return false
  }
  return true
}

function sortFileRecord(mapObj) {
  const out = {}
  for (const k of Object.keys(mapObj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    Object.defineProperty(out, k, {
      value: { sha256: mapObj[k].sha256, size: mapObj[k].size },
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return out
}

async function readStagedBlobVerified(vfs, sha256, label) {
  const bytes = toBytes(await vfs.readFile(`${STAGING_BLOBS_DIR}/${sha256}`))
  if (await sha256Hex(bytes) !== sha256) {
    throw bad(`暂存文件校验失败（${label}）。`)
  }
  return bytes
}

async function fetchRemoteManifest(backend) {
  let obj = null
  try {
    obj = await backend.get(MANIFEST_KEY)
  } catch (err) {
    if (isMissingCloudError(err)) return { manifest: null, etag: null, hash: null }
    throw err
  }
  if (!obj) return { manifest: null, etag: null, hash: null }
  let parsed
  try {
    parsed = JSON.parse(dec.decode(obj.bytes))
  } catch {
    throw bad('云端同步清单（sync/manifest.json）已损坏，无法解析 JSON。')
  }
  const manifest = validateRemoteManifest(parsed)
  const hash = await canonicalManifestHash(manifest)
  return { manifest, etag: obj.etag ?? null, hash }
}

async function ensureStagedBlob(vfs, backend, sha256, {
  affectedPaths = [],
  expectedSize = null,
  localCandidatePaths = [],
  stagedCandidatePaths = [],
  returnBytes = true,
  transferRetryDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS,
} = {}) {
  const stagedBlobPath = `${STAGING_BLOBS_DIR}/${sha256}`
  const existing = await readOptionalFile(vfs, stagedBlobPath)
  if (existing !== null) {
    const existingBytes = toBytes(existing)
    if (await sha256Hex(existingBytes) === sha256 && (expectedSize == null || existingBytes.byteLength === expectedSize)) {
      return returnBytes ? existingBytes : null
    }
  }

  for (const candidatePath of stagedCandidatePaths) {
    const raw = await readOptionalFile(vfs, candidatePath)
    if (raw === null) continue
    const bytes = toBytes(raw)
    if (await sha256Hex(bytes) === sha256) {
      await writeVfsBytes(vfs, stagedBlobPath, bytes)
      return returnBytes ? bytes : null
    }
  }

  for (const relPath of localCandidatePaths) {
    const raw = await readOptionalFile(vfs, `${WS}/${relPath}`)
    if (raw === null) continue
    let bytes
    try {
      bytes = encodeUploadBytesForPath(relPath, raw)
    } catch {
      continue
    }
    if (await sha256Hex(bytes) === sha256) {
      await writeVfsBytes(vfs, stagedBlobPath, bytes)
      return returnBytes ? bytes : null
    }
  }

  let res = null
  try {
    res = await withTransferRetry(
      () => backend.get(`blobs/${sha256}`),
      { baseDelayMs: transferRetryDelayMs },
    )
  } catch (err) {
    if (!isMissingCloudError(err)) throw err
  }
  if (!res) {
    const affected = affectedPaths.length ? affectedPaths.join('、') : sha256
    const err = new CloudError(
      CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB,
      `云端缺失文件对象（blobs/${sha256}），受影响路径：${affected}`,
      404,
    )
    err.affectedPaths = [...affectedPaths]
    throw err
  }

  const downloaded = toBytes(res.bytes)
  const actualSha = await sha256Hex(downloaded)
  if (actualSha !== sha256) {
    throw bad(`云端文件对象校验失败（blobs/${sha256}）：SHA-256 不匹配。`)
  }
  if (expectedSize != null && downloaded.byteLength !== expectedSize) {
    throw bad(`云端文件对象大小不匹配（blobs/${sha256}）。`)
  }
  await writeVfsBytes(vfs, stagedBlobPath, downloaded)
  return returnBytes ? downloaded : null
}

async function checkGcLease(backend, { now, gcWaitMs = DEFAULT_GC_WAIT_MS } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let res = null
    try {
      res = await backend.get(GC_LOCK_KEY)
    } catch (err) {
      if (isMissingCloudError(err)) return
      throw err
    }
    if (!res) return
    let lease = null
    try {
      lease = JSON.parse(dec.decode(res.bytes))
    } catch {
      return
    }
    const rawExp = lease?.expiresAt
    const expMs = typeof rawExp === 'number' ? rawExp : Date.parse(String(rawExp ?? ''))
    const nowMs = resolveDate(now).getTime()
    if (!Number.isFinite(expMs) || expMs <= nowMs) return
    if (attempt === 0 && gcWaitMs > 0) {
      await new Promise(resolve => setTimeout(resolve, gcWaitMs))
      continue
    }
    throw conflict('云端正在清理冗余缓存，请稍后再试。')
  }
}

async function resolveDeviceMeta(vfs, { host = 'dsh', deviceName = '' } = {}) {
  let state = null
  try {
    state = await readSyncState(vfs)
  } catch {
    state = null
  }
  const deviceId = state?.deviceId || `d${shortRandomToken().slice(0, 7)}`
  const resolvedName = String(deviceName || state?.deviceName || host || 'local').trim()
  return { state, deviceId, deviceName: resolvedName, host: String(host || 'dsh') }
}

function buildTombstones({ existingTombstones = {}, pushDelete = [], revivedPaths = [], liveFiles = {}, revision, nowIso }) {
  const nowMs = Date.parse(nowIso)
  const out = {}
  for (const [rel, meta] of Object.entries(existingTombstones || {})) {
    if (Object.hasOwn(liveFiles, rel)) continue
    const delMs = Date.parse(meta?.deletedAt)
    if (Number.isFinite(delMs) && nowMs - delMs <= TOMBSTONE_TTL_MS) {
      Object.defineProperty(out, rel, {
        value: { ...meta },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  for (const rel of revivedPaths) {
    delete out[rel]
  }
  for (const rel of pushDelete) {
    if (Object.hasOwn(liveFiles, rel)) continue
    Object.defineProperty(out, rel, {
      value: { deletedAt: nowIso, revision },
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return out
}

async function collectExistingTitles(vfs, survivingArticleIds, readLocalJson, readRemoteJson, localFiles, remoteFiles) {
  const titles = new Set()
  for (const id of survivingArticleIds) {
    const rel = `articles/${id}/article.json`
    if (remoteFiles[rel]) {
      const rDoc = await readRemoteJson(rel).catch(() => null)
      if (rDoc?.title) titles.add(String(rDoc.title))
    }
    if (localFiles[rel]) {
      const lDoc = await readLocalJson(rel).catch(() => null)
      if (lDoc?.title) titles.add(String(lDoc.title))
    }
  }
  return titles
}

async function stageConflictsAndMerged({
  vfs,
  plan,
  scanSnapshot,
  remoteManifest,
  readLocalJson,
  readRemoteJson,
  newUuid,
  newId,
}) {
  await vfs.rm(STAGING_CONFLICTS_DIR, { recursive: true, force: true })

  const pushSet = new Set(plan.push)
  const pullMap = new Map(plan.pull.map(item => [item.path, item]))
  const pushDeleteSet = new Set(plan.pushDelete)
  const pullDeleteSet = new Set(plan.pullDelete)
  const revivedSet = new Set(plan.revivedTombstones)

  const stagedConflicts = new Map() // relPath -> stagedAbsPath
  const stagedMeta = new Map() // relPath -> { sha256, size }
  const mergedPushMeta = new Map() // relPath -> { sha256, size }

  const remoteFiles = remoteManifest?.files ?? {}
  const existingTitles = await collectExistingTitles(
    vfs,
    plan.survivingArticleIds ?? [],
    readLocalJson,
    readRemoteJson,
    scanSnapshot,
    remoteFiles,
  )

  for (const item of plan.pendingConflicts ?? []) {
    if (item.kind === 'article') {
      const { article: dupArticle, stagedFiles } = await stageDuplicatedArticle(vfs, vfs, item.localArticle, {
        stagingRoot: STAGING_CONFLICTS_DIR,
        titleSuffix: item.titleSuffix,
        existingTitles: [...existingTitles],
        ...(newUuid ? { newUuid } : {}),
        ...(newId ? { newId } : {}),
      })
      if (dupArticle.title) existingTitles.add(dupArticle.title)
      for (const summaryEntry of plan.summary?.conflicts ?? []) {
        if (summaryEntry.kind === 'article' && summaryEntry.articleId === item.articleId && !summaryEntry.conflictArticleId) {
          summaryEntry.conflictArticleId = dupArticle.id
          summaryEntry.conflictPath = `articles/${dupArticle.id}/article.json`
          summaryEntry.conflictTitle = dupArticle.title
        }
      }
      for (const { relPath, stagedPath } of stagedFiles) {
        validateSyncRelPath(relPath, '冲突副本路径')
        const bytes = toBytes(await vfs.readFile(stagedPath))
        const sha256 = await sha256Hex(bytes)
        await writeVfsBytes(vfs, `${STAGING_BLOBS_DIR}/${sha256}`, bytes)
        stagedConflicts.set(relPath, stagedPath)
        stagedMeta.set(relPath, { sha256, size: bytes.byteLength })
        pushSet.add(relPath)
        if (remoteManifest?.tombstones?.[relPath]) revivedSet.add(relPath)
      }
      let mergedIndex = plan.mergedJson.get('index.json')
      if (!mergedIndex) {
        const baseIndex = (remoteFiles['index.json'] ? await readRemoteJson('index.json') : null)
          ?? (scanSnapshot['index.json'] ? await readLocalJson('index.json') : null)
          ?? { format: 2, order: [], currentId: null }
        mergedIndex = structuredClone(baseIndex)
      }
      const order = Array.isArray(mergedIndex.order) ? [...mergedIndex.order] : []
      if (!order.includes(dupArticle.id)) order.push(dupArticle.id)
      mergedIndex.order = order
      if (!mergedIndex.currentId) mergedIndex.currentId = dupArticle.id
      plan.mergedJson.set('index.json', mergedIndex)
      pushSet.add('index.json')
      pullMap.delete('index.json')
      if (remoteManifest?.tombstones?.['index.json']) revivedSet.add('index.json')
    } else if (item.kind === 'library-asset') {
      const raw = await readOptionalFile(vfs, `${WS}/${item.sourceRelPath}`)
      if (raw !== null) {
        validateSyncRelPath(item.targetRelPath, '图库冲突副本路径')
        const bytes = toBytes(raw)
        const stagedPath = `${STAGING_CONFLICTS_DIR}/${item.targetRelPath}`
        await writeVfsBytes(vfs, stagedPath, bytes)
        const sha256 = await sha256Hex(bytes)
        await writeVfsBytes(vfs, `${STAGING_BLOBS_DIR}/${sha256}`, bytes)
        stagedConflicts.set(item.targetRelPath, stagedPath)
        stagedMeta.set(item.targetRelPath, { sha256, size: bytes.byteLength })
        pushSet.add(item.targetRelPath)
        if (remoteManifest?.tombstones?.[item.targetRelPath]) revivedSet.add(item.targetRelPath)
      }
    } else if (item.kind === 'file') {
      const raw = await readOptionalFile(vfs, `${WS}/${item.sourceRelPath}`)
      if (raw !== null) {
        validateSyncRelPath(item.conflictRelPath, '文件冲突副本路径')
        const bytes = encodeUploadBytesForPath(item.sourceRelPath, raw)
        const stagedPath = `${STAGING_CONFLICTS_DIR}/${item.conflictRelPath}`
        await writeVfsBytes(vfs, stagedPath, bytes)
        const sha256 = await sha256Hex(bytes)
        await writeVfsBytes(vfs, `${STAGING_BLOBS_DIR}/${sha256}`, bytes)
        stagedConflicts.set(item.conflictRelPath, stagedPath)
        stagedMeta.set(item.conflictRelPath, { sha256, size: bytes.byteLength })
        pushSet.add(item.conflictRelPath)
        if (remoteManifest?.tombstones?.[item.conflictRelPath]) revivedSet.add(item.conflictRelPath)
      }
    }
  }

  for (const [relPath, doc] of plan.mergedJson.entries()) {
    if (!pushSet.has(relPath) && pullMap.has(relPath)) continue
    if (!pushSet.has(relPath)) continue
    const bytes = enc.encode(JSON.stringify(doc, null, 2))
    const sha256 = await sha256Hex(bytes)
    await writeVfsBytes(vfs, `${STAGING_BLOBS_DIR}/${sha256}`, bytes)
    mergedPushMeta.set(relPath, { sha256, size: bytes.byteLength })
  }

  return {
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    stagedConflicts,
    stagedMeta,
    mergedPushMeta,
  }
}

async function applyLocalFileWritesAndDeletes({
  txVfs,
  targetFiles,
  targetTombstones = {},
  sweepMissingJsonBackups = false,
  pullMap,
  pushSet,
  mergedJson,
  mergedPushMeta,
  stagedConflicts,
  pullDeleteSet,
  onStage,
}) {
  const ops = []
  for (const item of pullMap.values()) {
    ops.push({ type: 'pull', path: item.path, sha256: item.sha256 })
  }
  for (const [relPath] of mergedJson.entries()) {
    if (pushSet.has(relPath) && !pullMap.has(relPath) && mergedPushMeta.has(relPath)) {
      ops.push({ type: 'merged', path: relPath, sha256: mergedPushMeta.get(relPath).sha256 })
    }
  }
  for (const [relPath, stagedPath] of stagedConflicts.entries()) {
    ops.push({ type: 'conflict', path: relPath, stagedPath, sha256: targetFiles[relPath]?.sha256 })
  }
  for (const relPath of pullDeleteSet) {
    ops.push({ type: 'delete', path: relPath })
  }

  const midIndex = ops.length > 0 ? Math.max(0, Math.floor(ops.length / 2) - 1) : -1
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    if (op.type === 'pull') {
      const blobBytes = await readStagedBlobVerified(txVfs, op.sha256, op.path)
      if (op.path === 'settings.json') {
        const incoming = parseSettingsObject(blobBytes)
        const existingLocal = await readOptionalJson(txVfs, `${WS}/settings.json`, '本地 settings.json')
        const finalSettings = existingLocal ? keepLocalSecrets(incoming, existingLocal) : stripSecrets(incoming)
        await writeVfsJson(txVfs, `${WS}/settings.json`, finalSettings)
      } else {
        await writeVfsBytes(txVfs, `${WS}/${op.path}`, blobBytes)
      }
      await removeJsonBackupSidecar(txVfs, op.path)
    } else if (op.type === 'merged') {
      const blobBytes = toBytes(await txVfs.readFile(`${STAGING_BLOBS_DIR}/${op.sha256}`))
      await writeVfsBytes(txVfs, `${WS}/${op.path}`, blobBytes)
      await removeJsonBackupSidecar(txVfs, op.path)
    } else if (op.type === 'conflict') {
      const conflictBytes = toBytes(await txVfs.readFile(op.stagedPath))
      await writeVfsBytes(txVfs, `${WS}/${op.path}`, conflictBytes)
      await removeJsonBackupSidecar(txVfs, op.path)
    } else if (op.type === 'delete') {
      const absPath = `${WS}/${op.path}`
      await txVfs.rm(absPath, { force: true })
      await removeJsonBackupSidecar(txVfs, op.path)
      await cleanupEmptyParents(txVfs, absPath)
    }

    if (i === midIndex) {
      await onStage?.('mid_applying_local', { applied: i + 1, total: ops.length, txVfs })
    }
  }
  await cleanupStaleJsonBackups(txVfs, {
    targetFiles,
    tombstones: targetTombstones,
    sweepAllMissing: sweepMissingJsonBackups,
  })
  // Sibling desktop Store instances cache on fileSig(index.json); rewrite index.json if article files mutated without updating index.json.
  const touchedArticle = ops.some(op => op.path.startsWith('articles/'))
  const wroteIndex = ops.some(op => op.path === 'index.json' && op.type !== 'delete')
  if (touchedArticle && !wroteIndex) {
    const existingIndex = await readOptionalFile(txVfs, `${WS}/index.json`)
    if (existingIndex !== null) {
      await writeVfsBytes(txVfs, `${WS}/index.json`, existingIndex)
    }
  }
  if (ops.length === 0) {
    await onStage?.('mid_applying_local', { applied: 0, total: 0, txVfs })
  }
}

async function rebuildSyncBaseFiles(txVfs, {
  targetFiles,
  mergedJson,
}) {
  for (const rel of SHARED_JSON_REL_PATHS) {
    if (!Object.hasOwn(targetFiles, rel)) {
      await txVfs.rm(`${SYNC_BASE_DIR}/${rel}`, { force: true })
      continue
    }
    let doc = mergedJson?.get(rel) ?? null
    if (!doc) {
      const sha = targetFiles[rel].sha256
      const staged = await readOptionalFile(txVfs, `${STAGING_BLOBS_DIR}/${sha}`)
      if (staged !== null && await sha256Hex(toBytes(staged)) === sha) {
        doc = JSON.parse(dec.decode(staged))
      } else {
        doc = await readOptionalJson(txVfs, `${WS}/${rel}`, `工作区 ${rel}`, { objectOnly: false })
      }
    }
    if (doc !== null) {
      await writeSyncBaseJson(txVfs, rel, doc)
    }
  }
}

async function executeSyncRound({
  vfs,
  backend,
  host,
  deviceName,
  deviceId,
  syncState,
  isBusy,
  firstSyncStrategy,
  onProgress,
  onStage,
  now,
  gcWaitMs,
  transferRetryDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS,
  newUuid,
  newId,
  forcePushOverwrite = false,
}) {
  onProgress?.({ stage: 'scanning' })
  const { manifest: remoteManifest, etag: remoteEtag } = await fetchRemoteManifest(backend)
  const { snapshot: scanSnapshot, fileCount: localFileCount } = await scanWorkspace(vfs)

  const hasBase = !forcePushOverwrite && syncState?.baseRevision != null && remoteManifest != null
  if (!forcePushOverwrite && !hasBase && remoteManifest != null) {
    const hasLocalData = localFileCount > 0
    if (hasLocalData && !firstSyncStrategy) {
      return {
        status: 'needs_first_sync',
        needsFirstSync: true,
        revision: null,
        remoteRevision: remoteManifest.revision,
        remoteUpdatedBy: remoteManifest.updatedBy ?? null,
        localFileCount,
        remoteFileCount: Object.keys(remoteManifest.files).length,
        pushedCount: 0,
        pulledCount: 0,
        pushDeletedCount: 0,
        pullDeletedCount: 0,
        conflictCount: 0,
        conflicts: [],
      }
    }
    if (firstSyncStrategy && !FIRST_SYNC_STRATEGIES.has(firstSyncStrategy)) {
      throw bad(`不支持的首次连接策略：${firstSyncStrategy}`)
    }
  }

  const effectiveStrategy = forcePushOverwrite
    ? 'push-overwrite'
    : (hasBase ? 'three-way' : (remoteManifest == null ? 'push-overwrite' : (firstSyncStrategy || 'pull-overwrite')))

  if (effectiveStrategy === 'push-overwrite' && remoteManifest == null && localFileCount === 0) {
    return {
      status: 'up-to-date',
      needsFirstSync: false,
      revision: null,
      remoteRevision: null,
      remoteUpdatedBy: null,
      pushedCount: 0,
      pulledCount: 0,
      pushDeletedCount: 0,
      pullDeletedCount: 0,
      conflictCount: 0,
      conflicts: [],
    }
  }

  onProgress?.({ stage: 'planning' })
  const baseFiles = effectiveStrategy === 'three-way' ? (syncState.baseFiles ?? {}) : {}
  const remoteFiles = remoteManifest?.files ?? {}
  const remoteTombstones = remoteManifest?.tombstones ?? {}

  const readLocalJson = rel => readOptionalJson(vfs, `${WS}/${rel}`, `本地 ${rel}`, { objectOnly: false })
  const readBaseJson = async rel => {
    if (effectiveStrategy !== 'three-way') return null
    const fromBase = await readSyncBaseJson(vfs, rel)
    if (fromBase !== null) return fromBase
    const bMeta = baseFiles[rel]
    if (!bMeta) return null
    if (scanSnapshot[rel]?.sha256 === bMeta.sha256) return readLocalJson(rel)
    if (remoteFiles[rel]?.sha256 === bMeta.sha256) return readRemoteJson(rel)
    return null
  }
  const readRemoteJson = async rel => {
    const rMeta = remoteFiles[rel]
    if (!rMeta) return null
    if (rel !== 'settings.json' && scanSnapshot[rel]?.sha256 === rMeta.sha256) {
      return readLocalJson(rel)
    }
    const bytes = await ensureStagedBlob(vfs, backend, rMeta.sha256, {
      affectedPaths: [rel],
      expectedSize: rMeta.size,
      transferRetryDelayMs,
    })
    try {
      return JSON.parse(dec.decode(bytes))
    } catch {
      throw bad(`云端文件 ${rel} 已损坏，无法解析 JSON。`)
    }
  }

  let plan
  const nowDate = resolveDate(now)

  if (effectiveStrategy === 'pull-overwrite') {
    const pull = []
    for (const [rel, meta] of Object.entries(remoteFiles)) {
      if (scanSnapshot[rel]?.sha256 !== meta.sha256) {
        pull.push({ path: rel, sha256: meta.sha256, size: meta.size })
      }
    }
    const pullDelete = Object.keys(scanSnapshot).filter(rel => !Object.hasOwn(remoteFiles, rel)).sort()
    plan = {
      push: [],
      pull,
      pushDelete: [],
      pullDelete,
      mergedJson: new Map(),
      pendingConflicts: [],
      revivedTombstones: [],
      survivingArticleIds: [],
      summary: { pushCount: 0, pullCount: pull.length, pushDeleteCount: 0, pullDeleteCount: pullDelete.length, conflictCount: 0, conflicts: [] },
    }
  } else if (effectiveStrategy === 'push-overwrite') {
    const push = Object.keys(scanSnapshot)
      .filter(rel => scanSnapshot[rel].sha256 !== remoteFiles[rel]?.sha256)
      .sort()
    const pushDelete = Object.keys(remoteFiles)
      .filter(rel => !Object.hasOwn(scanSnapshot, rel))
      .sort()
    const revivedTombstones = Object.keys(scanSnapshot)
      .filter(rel => Object.hasOwn(remoteTombstones, rel))
      .sort()
    plan = {
      push,
      pull: [],
      pushDelete,
      pullDelete: [],
      mergedJson: new Map(),
      pendingConflicts: [],
      revivedTombstones,
      survivingArticleIds: [],
      summary: { pushCount: push.length, pullCount: 0, pushDeleteCount: pushDelete.length, pullDeleteCount: 0, conflictCount: 0, conflicts: [] },
    }
  } else {
    // 'three-way' or first-sync 'merge' (Base = empty)
    plan = await planThreeWayMerge({
      baseFiles,
      localFiles: scanSnapshot,
      remoteFiles,
      remoteTombstones,
      readBaseJson,
      readLocalJson,
      readRemoteJson,
      deviceShortId: deviceId,
      deviceName,
      now: nowDate,
      ...(newUuid ? { newUuid } : {}),
      ...(newId ? { newId } : {}),
    })
  }

  const staged = await stageConflictsAndMerged({
    vfs,
    plan,
    scanSnapshot,
    remoteManifest,
    readLocalJson,
    readRemoteJson,
    newUuid,
    newId,
  })

  const {
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    stagedConflicts,
    stagedMeta,
    mergedPushMeta,
  } = staged

  const remoteCommit = effectiveStrategy === 'push-overwrite'
    ? (remoteManifest === null || pushSet.size > 0 || pushDeleteSet.size > 0 || revivedSet.size > 0)
    : (pushSet.size > 0 || pushDeleteSet.size > 0 || revivedSet.size > 0)

  const hasLocalChanges = pullMap.size > 0
    || pullDeleteSet.size > 0
    || stagedConflicts.size > 0
    || [...plan.mergedJson.keys()].some(rel => pushSet.has(rel))

  const needsBaseRefresh = !hasBase || (remoteManifest && syncState?.baseRevision !== remoteManifest.revision)

  if (!remoteCommit && !hasLocalChanges && !needsBaseRefresh) {
    await vfs.rm(STAGING_DIR, { recursive: true, force: true })
    return {
      status: 'up-to-date',
      needsFirstSync: false,
      revision: remoteManifest?.revision ?? null,
      remoteRevision: remoteManifest?.revision ?? null,
      remoteUpdatedBy: remoteManifest?.updatedBy ?? null,
      pushedCount: 0,
      pulledCount: 0,
      pushDeletedCount: 0,
      pullDeletedCount: 0,
      conflictCount: 0,
      conflicts: [],
    }
  }

  // Assemble target files map
  const targetFilesRaw = effectiveStrategy === 'push-overwrite'
    ? { ...scanSnapshot }
    : { ...remoteFiles }
  if (effectiveStrategy !== 'push-overwrite') {
    for (const delRel of pushDeleteSet) delete targetFilesRaw[delRel]
    for (const rel of pushSet) {
      const meta = mergedPushMeta.get(rel) ?? stagedMeta.get(rel) ?? scanSnapshot[rel]
      if (!meta) throw bad(`无法解析推送文件元数据：${rel}`)
      targetFilesRaw[rel] = meta
    }
  }
  const targetFiles = sortFileRecord(targetFilesRaw)

  // Upload needed blobs (bounded concurrency <= 4), skipping ONLY shas active in remoteManifest
  const activeRemoteShas = new Set(Object.values(remoteFiles).map(m => m.sha256))

  const uploadBySha = new Map()
  for (const rel of pushSet) {
    const meta = targetFiles[rel]
    if (!meta || activeRemoteShas.has(meta.sha256) || uploadBySha.has(meta.sha256)) continue
    if (mergedPushMeta.has(rel)) {
      uploadBySha.set(meta.sha256, { sha256: meta.sha256, stagedPath: `${STAGING_BLOBS_DIR}/${meta.sha256}` })
    } else if (stagedConflicts.has(rel)) {
      uploadBySha.set(meta.sha256, { sha256: meta.sha256, stagedPath: stagedConflicts.get(rel) })
    } else {
      uploadBySha.set(meta.sha256, { sha256: meta.sha256, workspaceRelPath: rel })
    }
  }
  const uploadEntries = [...uploadBySha.values()]
  if (uploadEntries.length > 0) {
    let completed = 0
    onProgress?.({ stage: 'uploading', completed: 0, total: uploadEntries.length })
    await runWithConcurrency(uploadEntries, TRANSFER_CONCURRENCY, async item => {
      let bytes
      if (item.stagedPath) {
        bytes = toBytes(await vfs.readFile(item.stagedPath))
      } else {
        const raw = await readOptionalFile(vfs, `${WS}/${item.workspaceRelPath}`)
        if (raw === null) throw new LocalDriftError(`文件 ${item.workspaceRelPath} 已被删除`)
        bytes = encodeUploadBytesForPath(item.workspaceRelPath, raw)
      }
      if (await sha256Hex(bytes) !== item.sha256) {
        throw new LocalDriftError(`文件 ${item.workspaceRelPath ?? item.stagedPath} 在上传前发生变更`)
      }
      await uploadBlobBytes(backend, item.sha256, bytes, { baseDelayMs: transferRetryDelayMs })
      completed += 1
      onProgress?.({ stage: 'uploading', completed, total: uploadEntries.length })
    })
  }

  // Download pull blobs into .sync-staging/blobs/<sha256> (reusing already-staged valid blobs)
  const pullBySha = new Map()
  for (const item of pullMap.values()) {
    if (!pullBySha.has(item.sha256)) {
      pullBySha.set(item.sha256, { sha256: item.sha256, size: item.size, affectedPaths: [] })
    }
    pullBySha.get(item.sha256).affectedPaths.push(item.path)
  }
  const downloadEntries = [...pullBySha.values()]
  if (downloadEntries.length > 0) {
    let completed = 0
    onProgress?.({ stage: 'downloading', completed: 0, total: downloadEntries.length })
    await runWithConcurrency(downloadEntries, TRANSFER_CONCURRENCY, async item => {
      await ensureStagedBlob(vfs, backend, item.sha256, {
        affectedPaths: item.affectedPaths,
        expectedSize: item.size,
        returnBytes: false,
        transferRetryDelayMs,
      })
      completed += 1
      onProgress?.({ stage: 'downloading', completed, total: downloadEntries.length })
    })
  }

  // Construct targetManifest
  const nextRevision = remoteCommit ? (remoteManifest ? remoteManifest.revision + 1 : 1) : remoteManifest.revision
  const nowIso = nowDate.toISOString()
  const targetManifest = remoteCommit
    ? validateRemoteManifest({
        format: MANIFEST_FORMAT,
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        revision: nextRevision,
        updatedAt: nowIso,
        updatedBy: { deviceId, deviceName, host },
        files: targetFiles,
        tombstones: buildTombstones({
          existingTombstones: remoteTombstones,
          pushDelete: [...pushDeleteSet],
          revivedPaths: [...revivedSet],
          liveFiles: targetFiles,
          revision: nextRevision,
          nowIso,
        }),
      })
    : remoteManifest

  const targetManifestHash = await canonicalManifestHash(targetManifest)

  // Critical section under exclusive workspace-write lock
  await vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy)

    const { snapshot: recheckSnapshot } = await scanWorkspace(txVfs)
    if (!snapshotsEqual(recheckSnapshot, scanSnapshot)) {
      throw new LocalDriftError()
    }
    if (remoteCommit) {
      await checkGcLease(backend, { now: nowDate, gcWaitMs })
    }

    const journal = {
      backendIdentity: backend.identity,
      remoteCommit,
      targetRevision: targetManifest.revision,
      targetManifestHash,
      targetRemoteEtag: remoteEtag ?? null,
      targetManifest,
      preApplyLocalHashes: scanSnapshot,
      stage: remoteCommit ? 'committing' : 'applying_local',
    }
    await writeVfsJson(txVfs, SYNC_JOURNAL_PATH, journal)

    await onStage?.('before_remote_commit', { journal, txVfs })

    if (remoteCommit) {
      onProgress?.({ stage: 'committing' })
      const putOpts = remoteManifest
        ? { ifMatch: remoteEtag, contentType: 'application/json' }
        : { ifNoneMatch: '*', contentType: 'application/json' }
      try {
        await backend.put(MANIFEST_KEY, enc.encode(JSON.stringify(targetManifest, null, 2)), putOpts)
      } catch (err) {
        if (isConflictCloudError(err)) {
          await txVfs.rm(SYNC_JOURNAL_PATH, { force: true }).catch(() => {})
        }
        throw err
      }
      await onStage?.('after_remote_commit', { journal, txVfs })
      journal.stage = 'applying_local'
      await writeVfsJson(txVfs, SYNC_JOURNAL_PATH, journal)
    }

    onProgress?.({ stage: 'applying' })
    await onStage?.('before_applying_local', { journal, txVfs })

    await applyLocalFileWritesAndDeletes({
      txVfs,
      targetFiles: targetManifest.files,
      targetTombstones: targetManifest.tombstones ?? {},
      sweepMissingJsonBackups: effectiveStrategy === 'pull-overwrite',
      pullMap,
      pushSet,
      mergedJson: plan.mergedJson,
      mergedPushMeta,
      stagedConflicts,
      pullDeleteSet,
      onStage,
    })

    await rebuildSyncBaseFiles(txVfs, {
      targetFiles: targetManifest.files,
      mergedJson: plan.mergedJson,
    })

    const latestState = (await readSyncState(txVfs).catch(() => null)) ?? syncState
    await writeSyncState(txVfs, {
      ...(latestState || {}),
      deviceId,
      deviceName,
      backendKind: backend.kind,
      backendIdentity: backend.identity,
      baseRevision: targetManifest.revision,
      baseFiles: targetManifest.files,
      lastSyncedAt: nowIso,
    })

    await onStage?.('before_delete_journal', { journal, txVfs })
    await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
    await txVfs.rm(STAGING_DIR, { recursive: true, force: true })
  })

  vfs.notifyChange?.({ synced: true })
  onProgress?.({ stage: 'done' })

  const allConflicts = [...(plan.summary?.conflicts ?? [])]

  return {
    status: 'synced',
    needsFirstSync: false,
    revision: targetManifest.revision,
    remoteRevision: targetManifest.revision,
    remoteUpdatedBy: targetManifest.updatedBy ?? null,
    pushedCount: pushSet.size,
    pulledCount: pullMap.size,
    pushDeletedCount: pushDeleteSet.size,
    pullDeletedCount: pullDeleteSet.size,
    conflictCount: allConflicts.length,
    conflicts: allConflicts,
  }
}

async function runSyncLoop({
  vfs,
  backend,
  host = 'dsh',
  deviceName = '',
  isBusy = () => false,
  firstSyncStrategy = null,
  onProgress = null,
  onStage = null,
  now = () => new Date(),
  gcWaitMs = DEFAULT_GC_WAIT_MS,
  transferRetryDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS,
  newUuid,
  newId,
  forcePushOverwrite = false,
}) {
  refuseIfBusy(isBusy)
  const deviceMeta = await resolveDeviceMeta(vfs, { host, deviceName })
  let syncState = deviceMeta.state

  if (syncState?.backendIdentity && syncState.backendIdentity !== backend.identity) {
    syncState = await vfs.withLock('workspace-write', async (txVfs = vfs) => {
      refuseIfBusy(isBusy)
      return resetSyncBase(txVfs, syncState, backend.identity)
    })
  }

  let driftRounds = 0
  let casRetries = 0
  while (true) {
    try {
      return await executeSyncRound({
        vfs,
        backend,
        host: deviceMeta.host,
        deviceName: deviceMeta.deviceName,
        deviceId: deviceMeta.deviceId,
        syncState,
        isBusy,
        firstSyncStrategy,
        onProgress,
        onStage,
        now,
        gcWaitMs,
        transferRetryDelayMs,
        newUuid,
        newId,
        forcePushOverwrite,
      })
    } catch (err) {
      if (err instanceof LocalDriftError) {
        if (driftRounds >= MAX_DRIFT_RETRIES) {
          throw conflict('工作区正在被修改，请稍后再试。')
        }
        driftRounds += 1
        continue
      }
      if (isConflictCloudError(err) && casRetries < MAX_CAS_RETRIES) {
        casRetries += 1
        continue
      }
      throw err
    }
  }
}

/**
 * Lightweight read-only cloud update check: detects pending journal, backend identity change,
 * first-sync need, newer remote manifest revision, and optional secrets envelope header update.
 */
export async function checkCloudUpdates({ vfs, backend, encryptSecrets } = {}) {
  const journal = await readOptionalJson(vfs, SYNC_JOURNAL_PATH, '同步日志（.sync-journal.json）').catch(() => ({ invalid: true }))
  const hasPendingJournal = Boolean(journal)
  const syncState = await readSyncState(vfs).catch(() => null)
  const syncConfig = await readSyncConfig(vfs).catch(() => null)

  if (!backend) {
    return {
      hasUpdate: false,
      needsFirstSync: false,
      hasPendingJournal,
      backendIdentityChanged: false,
      backendIdentity: null,
      localBaseRevision: syncState?.baseRevision ?? null,
      remoteRevision: null,
      remoteUpdatedBy: null,
      remoteUpdatedAt: null,
      localFileCount: 0,
      hasSecretsUpdate: false,
      remoteSecretsGenerationId: null,
      remoteSecretsRevision: null,
    }
  }

  const backendIdentityChanged = Boolean(syncState?.backendIdentity && syncState.backendIdentity !== backend.identity)
  const localBaseRevision = backendIdentityChanged ? null : (syncState?.baseRevision ?? null)
  const { manifest: remoteManifest } = await fetchRemoteManifest(backend)

  const localRelPaths = listSyncableRelPaths(await vfs.listFiles(WS))
  const localFileCount = localRelPaths.length

  const shouldCheckSecrets = encryptSecrets === true
    || (encryptSecrets !== false && (
      syncConfig?.encryptSecrets === true
      || (syncConfig === null && Boolean(syncState?.lastSecretsGenerationId || syncState?.lastSecretsRevision))
    ))

  let remoteSecretsGenerationId = null
  let remoteSecretsRevision = null
  let hasSecretsUpdate = false
  if (shouldCheckSecrets) {
    const secObj = await backend.get(SECRETS_KEY).catch(err => (isMissingCloudError(err) ? null : Promise.reject(err)))
    if (secObj) {
      try {
        const parsedSec = JSON.parse(dec.decode(secObj.bytes))
        remoteSecretsGenerationId = parsedSec?.generationId ?? null
        remoteSecretsRevision = Number.isFinite(parsedSec?.revision) ? parsedSec.revision : null
        const localGen = backendIdentityChanged ? null : (syncState?.lastSecretsGenerationId ?? null)
        const localRev = backendIdentityChanged ? 0 : Number(syncState?.lastSecretsRevision ?? 0)
        hasSecretsUpdate = Boolean(
          (remoteSecretsGenerationId && remoteSecretsGenerationId !== localGen)
          || (remoteSecretsRevision !== null && remoteSecretsRevision > localRev),
        )
      } catch {
        hasSecretsUpdate = false
      }
    }
  }

  const needsFirstSync = localBaseRevision == null && remoteManifest != null && localFileCount > 0
  const hasRemoteNewer = remoteManifest != null && (localBaseRevision == null || remoteManifest.revision > localBaseRevision)
  const hasUpdate = hasRemoteNewer || hasSecretsUpdate

  return {
    hasUpdate,
    needsFirstSync,
    hasPendingJournal,
    backendIdentityChanged,
    backendIdentity: backend.identity,
    localBaseRevision,
    remoteRevision: remoteManifest?.revision ?? null,
    remoteUpdatedBy: remoteManifest?.updatedBy ?? null,
    remoteUpdatedAt: remoteManifest?.updatedAt ?? null,
    localFileCount,
    hasSecretsUpdate,
    remoteSecretsGenerationId,
    remoteSecretsRevision,
  }
}

/**
 * Recover an interrupted `.sync-journal.json` transaction across Branch A / B / C and backendIdentity mismatch.
 */
export async function recoverSyncJournal({
  vfs,
  backend,
  host = 'dsh',
  deviceName = '',
  isBusy = () => false,
  firstSyncStrategy = null,
  onProgress = null,
  onStage = null,
  now = () => new Date(),
  gcWaitMs = DEFAULT_GC_WAIT_MS,
  transferRetryDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS,
  newUuid,
  newId,
} = {}) {
  refuseIfBusy(isBusy)

  const journal = await readOptionalJson(vfs, SYNC_JOURNAL_PATH, '同步日志（.sync-journal.json）')
  if (!journal) {
    return { status: 'no-journal', recovered: false, needsFirstSync: false }
  }

  const deviceMeta = await resolveDeviceMeta(vfs, { host, deviceName })
  let syncState = deviceMeta.state

  // 1. Backend identity mismatch -> refuse replay, clear journal & reset baselines
  if (journal.backendIdentity !== backend.identity) {
    syncState = await vfs.withLock('workspace-write', async (txVfs = vfs) => {
      refuseIfBusy(isBusy)
      await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
      await txVfs.rm(STAGING_DIR, { recursive: true, force: true })
      return resetSyncBase(txVfs, syncState, backend.identity)
    })
    const res = await runSyncLoop({
      vfs,
      backend,
      host: deviceMeta.host,
      deviceName: deviceMeta.deviceName,
      isBusy,
      firstSyncStrategy,
      onProgress,
      onStage,
      now,
      gcWaitMs,
      newUuid,
      newId,
    })
    return { ...res, recovered: true, discardedJournal: true }
  }

  // 2. Fetch R_now and classify Branch A / B / C
  const { manifest: rNow, hash: rNowHash } = await fetchRemoteManifest(backend)
  const targetManifest = validateRemoteManifest(journal.targetManifest)
  const targetManifestHash = journal.targetManifestHash || await canonicalManifestHash(targetManifest)

  const isBranchA = journal.remoteCommit === false
    || (rNow !== null && rNowHash === targetManifestHash)

  if (isBranchA) {
    const preApply = journal.preApplyLocalHashes ?? {}
    const { snapshot: lPre } = await scanWorkspace(vfs)

    // Deduplicate required target blobs (unapplied local files, settings.json, 4 shared JSONs)
    // and stage to .sync-staging/blobs/<sha256> with bounded concurrency <= 4 without retaining bytes in JS heap.
    const stageBySha = new Map()
    for (const [rel, tMeta] of Object.entries(targetManifest.files)) {
      const needLocal = lPre[rel]?.sha256 !== tMeta.sha256 || rel === 'settings.json'
      const needBase = SHARED_JSON_REL_PATHS.includes(rel)
      if (!needLocal && !needBase) continue
      let entry = stageBySha.get(tMeta.sha256)
      if (!entry) {
        entry = {
          sha256: tMeta.sha256,
          size: tMeta.size,
          affectedPaths: [],
          stagedCandidatePaths: [],
          localCandidatePaths: [],
        }
        stageBySha.set(tMeta.sha256, entry)
      }
      entry.affectedPaths.push(rel)
      entry.stagedCandidatePaths.push(`${STAGING_CONFLICTS_DIR}/${rel}`)
      if (rel !== 'settings.json') entry.localCandidatePaths.push(rel)
    }

    await runWithConcurrency([...stageBySha.values()], TRANSFER_CONCURRENCY, async item => {
      await ensureStagedBlob(vfs, backend, item.sha256, {
        affectedPaths: item.affectedPaths,
        expectedSize: item.size,
        stagedCandidatePaths: item.stagedCandidatePaths,
        localCandidatePaths: item.localCandidatePaths,
        returnBytes: false,
        transferRetryDelayMs,
      })
    })

    let hasPostCrashEdits = false
    const nowIso = resolveDate(now).toISOString()

    await vfs.withLock('workspace-write', async (txVfs = vfs) => {
      refuseIfBusy(isBusy)
      const { snapshot: lNow } = await scanWorkspace(txVfs)

      let touchedArticle = false
      let wroteIndex = false

      // Apply or preserve files one-by-one from .sync-staging/blobs/ based on preApplyLocalHashes vs targetManifest vs L_now
      for (const [rel, tMeta] of Object.entries(targetManifest.files)) {
        const lMeta = lNow[rel] ?? null
        const preMeta = preApply[rel] ?? null

        if (rel === 'settings.json') {
          const targetObj = parseSettingsObject(await readStagedBlobVerified(txVfs, tMeta.sha256, rel))
          const localObj = await readOptionalJson(txVfs, `${WS}/settings.json`, '本地 settings.json')
          if (localObj) {
            const expectedApplied = keepLocalSecrets(targetObj, localObj)
            if (deepEqual(localObj, expectedApplied)) continue
            if (preMeta && lMeta && lMeta.sha256 === preMeta.sha256) {
              await writeVfsJson(txVfs, `${WS}/settings.json`, expectedApplied)
              await removeJsonBackupSidecar(txVfs, rel)
            } else {
              hasPostCrashEdits = true
            }
          } else {
            if (!preMeta) {
              await writeVfsJson(txVfs, `${WS}/settings.json`, stripSecrets(targetObj))
              await removeJsonBackupSidecar(txVfs, rel)
            } else {
              hasPostCrashEdits = true
            }
          }
          continue
        }

        if (lMeta && lMeta.sha256 === tMeta.sha256) continue
        if ((lMeta?.sha256 ?? null) === (preMeta?.sha256 ?? null)) {
          const bytes = await readStagedBlobVerified(txVfs, tMeta.sha256, rel)
          await writeVfsBytes(txVfs, `${WS}/${rel}`, bytes)
          await removeJsonBackupSidecar(txVfs, rel)
          if (rel === 'index.json') wroteIndex = true
          if (rel.startsWith('articles/')) touchedArticle = true
        } else {
          hasPostCrashEdits = true
        }
      }

      // Apply target deletions (only when untouched since crash)
      for (const [rel, preMeta] of Object.entries(preApply)) {
        if (Object.hasOwn(targetManifest.files, rel)) continue
        const lMeta = lNow[rel] ?? null
        if (!lMeta) continue
        if (lMeta.sha256 === preMeta.sha256) {
          const absPath = `${WS}/${rel}`
          await txVfs.rm(absPath, { force: true })
          await removeJsonBackupSidecar(txVfs, rel)
          await cleanupEmptyParents(txVfs, absPath)
          if (rel.startsWith('articles/')) touchedArticle = true
        } else {
          hasPostCrashEdits = true
        }
      }

      await cleanupStaleJsonBackups(txVfs, {
        targetFiles: targetManifest.files,
        tombstones: targetManifest.tombstones ?? {},
        sweepAllMissing: false,
      })

      const articleMutatedInJournal = Object.entries(targetManifest.files).some(([rel, tMeta]) => (
        rel.startsWith('articles/') && preApply[rel]?.sha256 !== tMeta.sha256
      )) || Object.keys(preApply).some(rel => (
        rel.startsWith('articles/') && !Object.hasOwn(targetManifest.files, rel)
      ))
      if ((touchedArticle || articleMutatedInJournal) && !wroteIndex) {
        const existingIndex = await readOptionalFile(txVfs, `${WS}/index.json`)
        if (existingIndex !== null) {
          await writeVfsBytes(txVfs, `${WS}/index.json`, existingIndex)
        }
      }

      // Detect brand-new files created after the crash
      for (const rel of Object.keys(lNow)) {
        if (!Object.hasOwn(targetManifest.files, rel) && !Object.hasOwn(preApply, rel)) {
          hasPostCrashEdits = true
        }
      }

      // Rebuild .sync-base/ one JSON at a time from verified .sync-staging/blobs/ BEFORE deleting journal
      await rebuildSyncBaseFiles(txVfs, {
        targetFiles: targetManifest.files,
        mergedJson: null,
      })

      const latestState = (await readSyncState(txVfs).catch(() => null)) ?? syncState
      await writeSyncState(txVfs, {
        ...(latestState || {}),
        deviceId: deviceMeta.deviceId,
        deviceName: deviceMeta.deviceName,
        backendKind: backend.kind,
        backendIdentity: backend.identity,
        baseRevision: targetManifest.revision,
        baseFiles: targetManifest.files,
        lastSyncedAt: nowIso,
      })

      await onStage?.('recovery_before_delete_journal', { journal, txVfs })
      await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
      await txVfs.rm(STAGING_DIR, { recursive: true, force: true })
    })

    vfs.notifyChange?.({ synced: true })

    const remoteAdvanced = rNow !== null && rNow.revision > targetManifest.revision
    if (hasPostCrashEdits || remoteAdvanced) {
      const followUp = await runSyncLoop({
        vfs,
        backend,
        host: deviceMeta.host,
        deviceName: deviceMeta.deviceName,
        isBusy,
        firstSyncStrategy,
        onProgress,
        onStage,
        now,
        gcWaitMs,
        transferRetryDelayMs,
        newUuid,
        newId,
      })
      return { ...followUp, recovered: true, branch: 'A', hasPostCrashEdits }
    }

    return {
      status: 'recovered',
      needsFirstSync: false,
      recovered: true,
      branch: 'A',
      hasPostCrashEdits: false,
      revision: targetManifest.revision,
      remoteRevision: rNow?.revision ?? targetManifest.revision,
      remoteUpdatedBy: rNow?.updatedBy ?? targetManifest.updatedBy ?? null,
      pushedCount: 0,
      pulledCount: 0,
      pushDeletedCount: 0,
      pullDeletedCount: 0,
      conflictCount: 0,
      conflicts: [],
    }
  }

  // Branch B: remoteCommit === true && R_now.revision > targetRevision (MUST precede Branch C)
  const isBranchB = journal.remoteCommit === true && rNow !== null && rNow.revision > targetManifest.revision
  const branch = isBranchB ? 'B' : 'C'

  await vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy)
    await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
    await txVfs.rm(STAGING_DIR, { recursive: true, force: true })
  })

  const followUp = await runSyncLoop({
    vfs,
    backend,
    host: deviceMeta.host,
    deviceName: deviceMeta.deviceName,
    isBusy,
    firstSyncStrategy,
    onProgress,
    onStage,
    now,
    gcWaitMs,
    transferRetryDelayMs,
    newUuid,
    newId,
  })
  return { ...followUp, recovered: true, branch }
}

/**
 * Run incremental 3-way cloud sync (recovering any pending journal first).
 */
export async function runCloudSync({
  vfs,
  backend,
  host = 'dsh',
  deviceName = '',
  isBusy = () => false,
  firstSyncStrategy = null,
  onProgress = null,
  onStage = null,
  now = () => new Date(),
  gcWaitMs = DEFAULT_GC_WAIT_MS,
  transferRetryDelayMs = DEFAULT_TRANSFER_RETRY_DELAY_MS,
  newUuid,
  newId,
} = {}) {
  refuseIfBusy(isBusy)
  const hasJournal = await readOptionalFile(vfs, SYNC_JOURNAL_PATH)
  if (hasJournal !== null) {
    return recoverSyncJournal({
      vfs,
      backend,
      host,
      deviceName,
      isBusy,
      firstSyncStrategy,
      onProgress,
      onStage,
      now,
      gcWaitMs,
      transferRetryDelayMs,
      newUuid,
      newId,
    })
  }
  return runSyncLoop({
    vfs,
    backend,
    host,
    deviceName,
    isBusy,
    firstSyncStrategy,
    onProgress,
    onStage,
    now,
    gcWaitMs,
    transferRetryDelayMs,
    newUuid,
    newId,
  })
}

/**
 * Publish the current local workspace as the latest cloud manifest revision
 * (e.g. after M2 snapshot restore with "publish as latest" checked).
 */
export async function publishWorkspaceAsLatest({
  vfs,
  backend,
  host = 'dsh',
  deviceName = '',
  isBusy = () => false,
  onProgress = null,
  onStage = null,
  now = () => new Date(),
  gcWaitMs = DEFAULT_GC_WAIT_MS,
} = {}) {
  refuseIfBusy(isBusy)
  await vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy)
    await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
    await txVfs.rm(STAGING_DIR, { recursive: true, force: true })
  })
  return runSyncLoop({
    vfs,
    backend,
    host,
    deviceName,
    isBusy,
    firstSyncStrategy: 'push-overwrite',
    forcePushOverwrite: true,
    onProgress,
    onStage,
    now,
    gcWaitMs,
  })
}

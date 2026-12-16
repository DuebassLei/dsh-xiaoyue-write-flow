// Leased orphan blob garbage collection and MISSING_REMOTE_BLOB repair protocol.
// Zero node: imports.

import {
  SECRET_FILES,
  isHostLocal,
  isSidecar,
  stripSecrets,
} from './backup.js'
import { CLOUD_ERROR_CODES } from './cloud-backend.js'
import {
  canonicalStringify,
  sha256Hex,
  validateRemoteManifest,
  validateSyncRelPath,
} from './cloud-manifest.js'

const WS = '/workspace'
const MANIFEST_KEY = 'sync/manifest.json'
const GC_LOCK_KEY = 'sync/gc.lock.json'
const BLOB_PREFIX = 'blobs/'

const DEFAULT_GRACE_MS = 7 * 86400_000
const DEFAULT_LEASE_TTL_MS = 5 * 60_000
const TRANSFER_CONCURRENCY = 4
const LEASE_ACQUIRE_ATTEMPTS = 3

const enc = new TextEncoder()
const dec = new TextDecoder()

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const conflict = message => Object.assign(new Error(message), { status: 409 })

function toBytes(raw) {
  if (raw instanceof Uint8Array && raw.constructor === Uint8Array) return raw
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  return new Uint8Array(raw)
}

function shortRandomToken() {
  const bytes = new Uint8Array(4)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function resolveNowMs(now) {
  const raw = typeof now === 'function' ? now() : now
  if (raw instanceof Date) {
    const ms = raw.getTime()
    return Number.isFinite(ms) ? ms : Date.now()
  }
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Date.now()
  if (typeof raw === 'string') {
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? ms : Date.now()
  }
  return Date.now()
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

async function fetchRemoteManifest(backend) {
  let obj = null
  try {
    obj = await backend.get(MANIFEST_KEY)
  } catch (err) {
    if (isMissingCloudError(err)) return null
    throw err
  }
  if (!obj) return null
  let parsed
  try {
    parsed = JSON.parse(dec.decode(obj.bytes))
  } catch {
    throw bad('云端同步清单（sync/manifest.json）已损坏，无法解析 JSON。')
  }
  return validateRemoteManifest(parsed)
}

function parseLease(bytes) {
  try {
    const parsed = JSON.parse(dec.decode(bytes))
    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function isLeaseActive(lease, nowMs) {
  const rawExp = lease?.expiresAt
  const expMs = typeof rawExp === 'number' ? rawExp : Date.parse(String(rawExp ?? ''))
  return Number.isFinite(expMs) && expMs > nowMs
}

/**
 * Acquire the short-lived `sync/gc.lock.json` lease, taking over expired leases via ETag CAS.
 */
async function acquireGcLease(backend, { ownerId, leaseTtlMs, nowMs }) {
  const payload = {
    ownerId,
    acquiredAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + leaseTtlMs).toISOString(),
  }
  const lockBytes = enc.encode(JSON.stringify(payload, null, 2))

  for (let attempt = 0; attempt < LEASE_ACQUIRE_ATTEMPTS; attempt++) {
    try {
      await backend.put(GC_LOCK_KEY, lockBytes, {
        contentType: 'application/json',
        ifNoneMatch: '*',
      })
      return
    } catch (err) {
      if (!isConflictCloudError(err)) throw err
    }

    const existing = await backend.get(GC_LOCK_KEY).catch(err => (
      isMissingCloudError(err) ? null : Promise.reject(err)
    ))
    if (!existing) continue

    const parsed = parseLease(existing.bytes)
    if (parsed && isLeaseActive(parsed, nowMs)) {
      throw conflict('另一台设备正在清理云端冗余缓存，请稍后再试')
    }

    try {
      await backend.put(GC_LOCK_KEY, lockBytes, {
        contentType: 'application/json',
        ...(existing.etag ? { ifMatch: existing.etag } : {}),
      })
      return
    } catch (err) {
      if (!isConflictCloudError(err)) throw err
    }
  }

  throw conflict('另一台设备正在清理云端冗余缓存，请稍后再试')
}

/**
 * Best-effort release of `sync/gc.lock.json`, deleting it only if this owner still holds it.
 */
async function releaseGcLease(backend, ownerId) {
  try {
    const current = await backend.get(GC_LOCK_KEY).catch(err => (
      isMissingCloudError(err) ? null : Promise.reject(err)
    ))
    if (!current) return
    const parsed = parseLease(current.bytes)
    if (parsed?.ownerId === ownerId) {
      await backend.delete(GC_LOCK_KEY)
    }
  } catch {
    // Best-effort lease release; TTL provides eventual recovery.
  }
}

function collectActiveShas(manifest) {
  const active = new Set()
  for (const meta of Object.values(manifest.files)) {
    if (meta?.sha256) active.add(meta.sha256)
  }
  return active
}

function parseObjectTimestampMs(updatedAt) {
  if (typeof updatedAt === 'number') return Number.isFinite(updatedAt) ? updatedAt : NaN
  if (updatedAt instanceof Date) return updatedAt.getTime()
  if (typeof updatedAt === 'string' && updatedAt.trim()) return Date.parse(updatedAt)
  return NaN
}

/**
 * Run leased orphan blob GC: lists `blobs/`, selects unreferenced blobs strictly older than
 * `graceMs`, re-checks `sync/manifest.json` revision before deleting, and releases the lease.
 */
export async function runCloudGc({
  backend,
  graceMs = DEFAULT_GRACE_MS,
  leaseTtlMs = DEFAULT_LEASE_TTL_MS,
  now = () => Date.now(),
  ownerId,
  onBeforeRecheck = null,
} = {}) {
  if (!backend) throw bad('runCloudGc: backend is required')
  if (!Number.isFinite(graceMs) || graceMs < 0) throw bad('runCloudGc: graceMs must be non-negative')
  if (!Number.isFinite(leaseTtlMs) || leaseTtlMs <= 0) throw bad('runCloudGc: leaseTtlMs must be positive')

  const resolvedOwnerId = ownerId || `gc_${shortRandomToken()}`
  const startMs = resolveNowMs(now)

  await acquireGcLease(backend, {
    ownerId: resolvedOwnerId,
    leaseTtlMs,
    nowMs: startMs,
  })

  try {
    const manifest1 = await fetchRemoteManifest(backend)
    if (!manifest1) {
      return { deleted: 0, skipped: 0, aborted: false }
    }

    const activeShas = collectActiveShas(manifest1)
    const listed = await backend.list(BLOB_PREFIX)
    const cutoffMs = startMs - graceMs

    const candidates = []
    let skipped = 0

    for (const obj of listed) {
      const key = obj?.key
      if (typeof key !== 'string' || !key.startsWith(BLOB_PREFIX)) continue
      const sha = key.slice(BLOB_PREFIX.length)
      if (!sha || activeShas.has(sha)) {
        skipped += 1
        continue
      }
      const updatedMs = parseObjectTimestampMs(obj.updatedAt)
      if (!Number.isFinite(updatedMs) || updatedMs >= cutoffMs) {
        skipped += 1
        continue
      }
      candidates.push(key)
    }

    await onBeforeRecheck?.()

    const manifest2 = await fetchRemoteManifest(backend)
    if (!manifest2 || manifest2.revision !== manifest1.revision) {
      return {
        deleted: 0,
        skipped: skipped + candidates.length,
        aborted: true,
        reason: 'manifest_changed',
      }
    }

    let deleted = 0
    await runWithConcurrency(candidates, TRANSFER_CONCURRENCY, async key => {
      await backend.delete(key)
      deleted += 1
    })

    return { deleted, skipped, aborted: false }
  } finally {
    await releaseGcLease(backend, resolvedOwnerId)
  }
}

async function readOptionalFile(vfs, absPath) {
  try {
    return await vfs.readFile(absPath)
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

/**
 * Produce uploadable byte representations for a workspace relative path.
 * Enforces host-local, sidecar, SECRET_FILES exclusion and Fail-Closed sanitization for settings.json.
 */
async function getUploadCandidatesForRelPath(vfs, relPath) {
  if (!relPath || isHostLocal(relPath) || isSidecar(relPath) || Object.hasOwn(SECRET_FILES, relPath)) {
    return []
  }
  try {
    validateSyncRelPath(relPath, '工作区文件路径')
  } catch {
    return []
  }

  const raw = await readOptionalFile(vfs, `${WS}/${relPath}`)
  if (raw === null) return []

  if (relPath === 'settings.json') {
    let parsed
    try {
      parsed = JSON.parse(dec.decode(raw))
    } catch {
      return []
    }
    if (!isPlainObject(parsed)) return []
    const sanitized = stripSecrets(parsed)
    return [
      enc.encode(canonicalStringify(sanitized)),
      enc.encode(JSON.stringify(sanitized)),
    ]
  }

  return [toBytes(raw)]
}

function collectRequiredBlobs(manifest) {
  const requiredBySha = new Map()
  const addEntry = (sha256, relPath) => {
    let entry = requiredBySha.get(sha256)
    if (!entry) {
      entry = { sha256, paths: [], filePaths: [] }
      requiredBySha.set(sha256, entry)
    }
    if (!entry.paths.includes(relPath)) entry.paths.push(relPath)
    if (!entry.filePaths.includes(relPath)) entry.filePaths.push(relPath)
  }

  for (const [relPath, meta] of Object.entries(manifest.files)) {
    addEntry(meta.sha256, relPath)
  }
  return requiredBySha
}

async function tryRepairFromCandidates(backend, missingBySha, repairedBySha, candidates, sourcePath) {
  for (const bytes of candidates) {
    const actualSha = await sha256Hex(bytes)
    const matched = missingBySha.get(actualSha)
    if (!matched) continue
    if (bytes.byteLength > 8 * 1024 * 1024 && typeof backend.putMultipart === 'function') {
      await backend.putMultipart(`${BLOB_PREFIX}${actualSha}`, bytes, { contentType: 'application/octet-stream' })
    } else {
      await backend.put(`${BLOB_PREFIX}${actualSha}`, bytes, { contentType: 'application/octet-stream' })
    }
    repairedBySha.set(actualSha, {
      sha256: actualSha,
      paths: [...matched.paths],
      sourcePath,
    })
    missingBySha.delete(actualSha)
    return true
  }
  return false
}

/**
 * Scan remote manifest against `blobs/` and re-upload any missing blobs found locally
 * (respecting Fail-Closed secret sanitization for `settings.json`).
 */
export async function repairMissingRemoteBlobs({ vfs, backend } = {}) {
  if (!vfs) throw bad('repairMissingRemoteBlobs: vfs is required')
  if (!backend) throw bad('repairMissingRemoteBlobs: backend is required')

  const manifest = await fetchRemoteManifest(backend)
  if (!manifest) {
    return { repaired: [], stillMissing: [], totalChecked: 0 }
  }

  const requiredBySha = collectRequiredBlobs(manifest)
  const totalChecked = requiredBySha.size
  if (totalChecked === 0) {
    return { repaired: [], stillMissing: [], totalChecked: 0 }
  }

  const listed = await backend.list(BLOB_PREFIX)
  const existingSet = new Set()
  for (const obj of listed) {
    if (typeof obj?.key === 'string' && obj.key.startsWith(BLOB_PREFIX)) {
      existingSet.add(obj.key.slice(BLOB_PREFIX.length))
    }
  }

  const missingBySha = new Map()
  for (const [sha, entry] of requiredBySha.entries()) {
    if (!existingSet.has(sha)) missingBySha.set(sha, entry)
  }

  if (missingBySha.size === 0) {
    return { repaired: [], stillMissing: [], totalChecked }
  }

  const repairedBySha = new Map()
  const checkedPaths = new Set()

  // 1. Fast path: check the manifest-declared file paths one by one
  for (const entry of [...missingBySha.values()]) {
    for (const relPath of entry.filePaths) {
      if (checkedPaths.has(relPath)) continue
      checkedPaths.add(relPath)
      const candidates = await getUploadCandidatesForRelPath(vfs, relPath)
      await tryRepairFromCandidates(backend, missingBySha, repairedBySha, candidates, relPath)
      if (!missingBySha.has(entry.sha256)) break
    }
  }

  // 2. Fallback streaming scan of remaining syncable local files (e.g. locally moved/renamed files)
  if (missingBySha.size > 0) {
    const allPaths = await vfs.listFiles(WS)
    for (const absPath of allPaths) {
      if (missingBySha.size === 0) break
      if (!absPath.startsWith(`${WS}/`)) continue
      const relPath = absPath.slice(WS.length + 1)
      if (checkedPaths.has(relPath)) continue
      checkedPaths.add(relPath)
      const candidates = await getUploadCandidatesForRelPath(vfs, relPath)
      await tryRepairFromCandidates(backend, missingBySha, repairedBySha, candidates, relPath)
    }
  }

  const repaired = [...repairedBySha.values()]
  const stillMissing = [...missingBySha.values()].map(entry => ({
    sha256: entry.sha256,
    paths: [...entry.paths],
  }))

  return { repaired, stillMissing, totalChecked }
}

// M1 whole-workspace cloud snapshot service (export, list, inspect, restore, delete, rotate).
// Zero node: imports.
import {
  BACKUP_LIMITS,
  exportWorkspaceBackup,
  inspectWorkspaceBackup,
  restoreWorkspaceBackup,
} from './backup.js'
import { CLOUD_ERROR_CODES, CloudError } from './cloud-backend.js'

const MB = 1024 * 1024
const INDEX_KEY = 'snapshots/index.json'
const INDEX_FORMAT = 'dsh-xiaoyue-write-flow-snapshots'
const INDEX_SCHEMA_VERSION = 1
const MAX_INDEX_RETRIES = 3

const enc = new TextEncoder()
const dec = new TextDecoder()

export const SNAPSHOT_LIMITS = Object.freeze({
  desktop: 512 * MB,
  maxKeep: 10,
  multipartThreshold: 8 * MB,
})

function refuseIfBusy(isBusy, message) {
  if (typeof isBusy === 'function' && isBusy()) {
    throw Object.assign(new Error(message), { status: 409 })
  }
}

function defaultRandomId() {
  const bytes = new Uint8Array(2)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function sanitizeToken(value, fallback, maxLen = 16) {
  const cleaned = String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen)
  return cleaned || fallback
}

function formatTimestamp(date) {
  const p = n => String(n).padStart(2, '0')
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`
}

function isConflictError(err) {
  return err?.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR || err?.status === 412
}

function isMissingError(err) {
  return err?.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB || err?.status === 404
}

function parseIndexBytes(bytes) {
  let parsed
  try {
    parsed = JSON.parse(dec.decode(bytes))
  } catch {
    throw new Error('云端快照索引（snapshots/index.json）已损坏，无法解析 JSON。')
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.snapshots)) {
    throw new Error('云端快照索引（snapshots/index.json）格式无效。')
  }
  return parsed.snapshots
}

async function readIndexWithMeta(backend) {
  let res
  try {
    res = await backend.get(INDEX_KEY)
  } catch (err) {
    if (isMissingError(err)) return null
    throw err
  }
  if (!res) return null
  return { snapshots: parseIndexBytes(res.bytes), etag: res.etag }
}

async function updateSnapshotIndex(backend, transform) {
  for (let attempt = 0; attempt <= MAX_INDEX_RETRIES; attempt++) {
    const current = await readIndexWithMeta(backend)
    const existing = current ? current.snapshots : []
    const { snapshots, skipWrite = false, extra } = transform(existing, current !== null)
    if (skipWrite) return extra

    const payload = enc.encode(JSON.stringify({
      format: INDEX_FORMAT,
      schemaVersion: INDEX_SCHEMA_VERSION,
      snapshots,
    }, null, 2))

    const opts = current ? { ifMatch: current.etag } : { ifNoneMatch: '*' }
    try {
      await backend.put(INDEX_KEY, payload, opts)
      return extra
    } catch (err) {
      if (isConflictError(err) && attempt < MAX_INDEX_RETRIES) continue
      throw err
    }
  }
}

async function fetchSnapshotZip(backend, key) {
  let res = null
  try {
    res = await backend.get(key)
  } catch (err) {
    if (isMissingError(err)) {
      throw new CloudError(CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB, `云端快照不存在：${key}`, 404)
    }
    throw err
  }
  if (!res) {
    throw new CloudError(CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB, `云端快照不存在：${key}`, 404)
  }
  return res.bytes
}

/**
 * Create a key-less workspace snapshot under lock, upload it outside the lock,
 * update `snapshots/index.json` optimistically, and rotate to `SNAPSHOT_LIMITS.maxKeep`.
 */
export async function createCloudSnapshot({
  vfs,
  backend,
  host = 'dsh',
  version = '',
  deviceId = 'unknown',
  deviceName = '',
  isBusy = () => false,
  now = () => new Date(),
  randomId,
  onProgress,
  maxTotalBytes,
}) {
  refuseIfBusy(isBusy, '有任务正在生成，请等待完成后再创建云端快照')

  const capBytes = typeof maxTotalBytes === 'number'
    ? maxTotalBytes
    : SNAPSHOT_LIMITS.desktop

  const exported = await vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy, '有任务正在生成，请等待完成后再创建云端快照')
    return exportWorkspaceBackup({
      vfs: txVfs,
      includeSecrets: false,
      version,
      host,
      limits: { ...BACKUP_LIMITS, maxTotalBytes: capBytes },
    })
  })

  const rawNow = now()
  const createdAt = rawNow instanceof Date ? rawNow : new Date(rawNow)
  const exportedAt = createdAt.toISOString()
  const rand4 = sanitizeToken(typeof randomId === 'function' ? randomId() : defaultRandomId(), '0000', 16)
  const hostToken = sanitizeToken(host, 'dsh', 16)
  const deviceShortId = sanitizeToken(deviceId, 'unknown', 8)
  const id = `${formatTimestamp(createdAt)}-${hostToken}-${deviceShortId}-${rand4}`
  const key = `snapshots/${id}.zip`

  if (exported.bytes.byteLength > SNAPSHOT_LIMITS.multipartThreshold && typeof backend.putMultipart === 'function') {
    await backend.putMultipart(key, exported.bytes, typeof onProgress === 'function' ? { onProgress } : {})
  } else {
    await backend.put(key, exported.bytes, {})
    if (typeof onProgress === 'function') {
      onProgress(exported.bytes.byteLength, exported.bytes.byteLength)
    }
  }

  const record = {
    id,
    key,
    exportedAt,
    host: String(host),
    deviceId: String(deviceId),
    deviceName: String(deviceName ?? ''),
    appVersion: String(version ?? ''),
    fileCount: exported.fileCount,
    bytes: exported.bytes.byteLength,
  }

  let evicted = []
  try {
    evicted = await updateSnapshotIndex(backend, existing => {
      const updated = [record, ...existing]
      return {
        snapshots: updated.slice(0, SNAPSHOT_LIMITS.maxKeep),
        extra: updated.slice(SNAPSHOT_LIMITS.maxKeep),
      }
    })
  } catch (err) {
    await backend.delete(key).catch(() => {})
    throw err
  }

  for (const old of evicted) {
    if (old?.key && old.key !== key) {
      await backend.delete(old.key).catch(() => {})
    }
  }

  return record
}

/**
 * List cloud snapshots ordered newest-first from `snapshots/index.json` (empty array if absent).
 */
export async function listCloudSnapshots(backend) {
  const current = await readIndexWithMeta(backend)
  return current ? current.snapshots : []
}

/**
 * Download and inspect a cloud snapshot archive without mutating local workspace state.
 */
export async function inspectCloudSnapshot({ backend, key }) {
  const bytes = await fetchSnapshotZip(backend, key)
  return inspectWorkspaceBackup(bytes)
}

/**
 * Download a cloud snapshot archive and restore it locally (key-less, preserving host-local files).
 */
export async function restoreCloudSnapshot({ vfs, backend, key, isBusy = () => false }) {
  refuseIfBusy(isBusy, '有任务正在生成，请等待完成后再恢复')
  const bytes = await fetchSnapshotZip(backend, key)
  return restoreWorkspaceBackup(bytes, { vfs, allowSecrets: false, isBusy })
}

/**
 * Remove a snapshot entry from `snapshots/index.json` with optimistic locking, then delete its zip blob.
 */
export async function deleteCloudSnapshot({ backend, key }) {
  await updateSnapshotIndex(backend, (existing, exists) => {
    if (!exists) return { snapshots: existing, skipWrite: true }
    const filtered = existing.filter(entry => entry.key !== key)
    if (filtered.length === existing.length) return { snapshots: existing, skipWrite: true }
    return { snapshots: filtered }
  })
  await backend.delete(key)
  return { deleted: true, key }
}

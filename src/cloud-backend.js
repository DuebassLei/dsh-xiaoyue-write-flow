// Pluggable CloudBackend contract, standard errors, and in-memory test double.
// Zero node: imports.

export const CLOUD_ERROR_CODES = Object.freeze({
  CLOUD_AUTH_ERROR: 'CLOUD_AUTH_ERROR',
  CLOUD_CONFLICT_ERROR: 'CLOUD_CONFLICT_ERROR',
  CLOUD_NETWORK_ERROR: 'CLOUD_NETWORK_ERROR',
  MISSING_REMOTE_BLOB: 'MISSING_REMOTE_BLOB',
})

const DEFAULT_STATUS = {
  [CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR]: 401,
  [CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR]: 412,
  [CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR]: 502,
  [CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB]: 404,
}

/**
 * Normalized cloud storage error across all CloudBackend implementations.
 */
export class CloudError extends Error {
  constructor(code, message, status) {
    super(message)
    this.name = 'CloudError'
    this.code = code
    const resolved = status ?? DEFAULT_STATUS[code]
    if (resolved !== undefined) this.status = resolved
  }
}

const toBytes = bytes => (bytes instanceof Uint8Array ? Uint8Array.from(bytes) : new Uint8Array(bytes))

/** 远端对象已不存在（缺失或已被删除）。 */
export function isMissingCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB || err?.status === 404
}

/** 条件写失败：etag 不匹配，说明期间有人改过。 */
export function isConflictCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR || err?.status === 412
}

const toIsoTimestamp = value => {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number') return new Date(value).toISOString()
  return String(value)
}

/**
 * In-memory CloudBackend test double with conditional put (ifMatch / ifNoneMatch),
 * multipart progress simulation, and mutable clock/updatedAt helpers for GC and concurrency tests.
 */
export function createMemoryBackend(identity = 'mem:default', options = {}) {
  const objects = new Map()
  let nowFn = typeof options.now === 'function' ? options.now : () => Date.now()
  let seq = 0

  const nextEtag = () => `"mem-${++seq}"`

  const backend = {
    kind: 'memory',
    identity,

    async test() {
      return { ok: true, detail: `memory:${identity}` }
    },

    async list(prefix = '') {
      const items = []
      for (const entry of objects.values()) {
        if (!entry.key.startsWith(prefix)) continue
        items.push({
          key: entry.key,
          size: entry.size,
          etag: entry.etag,
          updatedAt: entry.updatedAt,
          ...(entry.metadata ? { metadata: { ...entry.metadata } } : {}),
        })
      }
      items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      return items
    },

    async get(key) {
      const entry = objects.get(key)
      if (!entry) return null
      return {
        bytes: Uint8Array.from(entry.bytes),
        etag: entry.etag,
        updatedAt: entry.updatedAt,
        ...(entry.metadata ? { metadata: { ...entry.metadata } } : {}),
      }
    },

    async put(key, bytes, opts = {}) {
      if (typeof key !== 'string' || !key) throw new Error('CloudBackend.put: key must be a non-empty string')
      const existing = objects.get(key)
      if (opts.ifNoneMatch === '*' && existing) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Object already exists: ${key}`, 412)
      }
      if (opts.ifMatch !== undefined && (!existing || existing.etag !== opts.ifMatch)) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `ETag mismatch for ${key}`, 412)
      }
      const copy = toBytes(bytes)
      const etag = nextEtag()
      const updatedAt = opts.updatedAt !== undefined ? toIsoTimestamp(opts.updatedAt) : new Date(nowFn()).toISOString()
      const metadata = opts.metadata ? { ...opts.metadata } : undefined
      objects.set(key, { key, bytes: copy, size: copy.byteLength, etag, updatedAt, metadata })
      return { etag }
    },

    async putMultipart(key, bytes, opts = {}) {
      const copy = toBytes(bytes)
      if (typeof opts.onProgress === 'function') {
        const partSize = Math.max(1, opts.partSize ?? 8 * 1024 * 1024)
        const total = copy.byteLength
        if (total === 0) {
          opts.onProgress(0, 0)
        } else {
          for (let sent = 0; sent < total;) {
            sent = Math.min(sent + partSize, total)
            opts.onProgress(sent, total)
          }
        }
      }
      return backend.put(key, copy, opts)
    },

    async delete(key) {
      objects.delete(key)
    },

    setNow(fnOrMs) {
      nowFn = typeof fnOrMs === 'function' ? fnOrMs : () => fnOrMs
    },

    setUpdatedAt(key, updatedAt) {
      const entry = objects.get(key)
      if (!entry) throw new Error(`MemoryBackend.setUpdatedAt: missing key ${key}`)
      entry.updatedAt = toIsoTimestamp(updatedAt)
    },
  }

  return backend
}

// Remote sync manifest validation and canonical SHA-256 hashing.
// Zero node: imports.
import { BACKUP_LIMITS, SECRET_FILES, isHostLocal, isSidecar } from './backup.js'

export const MANIFEST_FORMAT = 'dsh-xiaoyue-write-flow-sync'
export const MANIFEST_SCHEMA_VERSION = 1
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/

const enc = new TextEncoder()
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const isObj = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const bad = message => Object.assign(new Error(message), { status: 400 })

function toBytes(input) {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  return enc.encode(String(input ?? ''))
}

/**
 * Compute lowercase 64-char hex SHA-256 digest via Web Crypto.
 */
export async function sha256Hex(bytesOrText) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toBytes(bytesOrText))
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

/**
 * Deterministically serialize any JSON-compatible value with sorted object keys.
 */
export function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (typeof value.toJSON === 'function') {
    return canonicalStringify(value.toJSON())
  }
  if (Array.isArray(value)) {
    const items = value.map(item => (
      item === undefined || typeof item === 'function' || typeof item === 'symbol'
        ? 'null'
        : canonicalStringify(item)
    ))
    return `[${items.join(',')}]`
  }
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const parts = []
  for (const key of keys) {
    const prop = value[key]
    if (prop === undefined || typeof prop === 'function' || typeof prop === 'symbol') continue
    parts.push(`${JSON.stringify(key)}:${canonicalStringify(prop)}`)
  }
  return `{${parts.join(',')}}`
}

/**
 * Compute deterministic SHA-256 hex digest of a manifest JSON object.
 */
export async function canonicalManifestHash(manifest) {
  return sha256Hex(canonicalStringify(manifest))
}

/**
 * Validate a relative workspace path for remote manifest inclusion, blocking traversal and forbidden files.
 */
export function validateSyncRelPath(relPath, label = '同步路径') {
  if (typeof relPath !== 'string' || !relPath) {
    throw bad(`无效的${label}。`)
  }
  if (relPath.startsWith('/') || relPath.includes('\\') || CONTROL_CHAR_RE.test(relPath)) {
    throw bad(`无效的${label}：${relPath}`)
  }
  const segments = relPath.split('/')
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) {
    throw bad(`无效的${label}：${relPath}`)
  }
  if (isHostLocal(relPath) || isSidecar(relPath) || Object.hasOwn(SECRET_FILES, relPath)) {
    throw bad(`禁止同步受保护路径：${relPath}`)
  }
  return relPath
}

function validateFileEntry(meta, label) {
  if (!isObj(meta)) throw bad(`${label} 元数据无效。`)
  if (typeof meta.sha256 !== 'string' || !SHA256_HEX_RE.test(meta.sha256)) {
    throw bad(`${label} 的 sha256 格式无效。`)
  }
  if (!Number.isSafeInteger(meta.size) || meta.size < 0 || meta.size > BACKUP_LIMITS.maxFileBytes) {
    throw bad(`${label} 的文件大小超出安全限制。`)
  }
}

/**
 * Strictly validate a remote `sync/manifest.json` object before downloading blobs or mutating local state.
 */
export function validateRemoteManifest(manifest) {
  if (!isObj(manifest)) throw bad('远端同步清单格式无效。')
  if (manifest.format !== MANIFEST_FORMAT) {
    throw bad(`远端同步清单格式不匹配：${manifest.format}`)
  }
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw bad(`不支持的远端同步清单版本：${manifest.schemaVersion}`)
  }
  if (!Number.isSafeInteger(manifest.revision) || manifest.revision < 1) {
    throw bad(`远端同步清单版本号无效：${manifest.revision}`)
  }
  if (!isObj(manifest.files)) throw bad('远端同步清单缺少 files 映射。')
  if (manifest.tombstones !== undefined && !isObj(manifest.tombstones)) {
    throw bad('远端同步清单 tombstones 格式无效。')
  }

  const fileEntries = Object.entries(manifest.files)
  if (fileEntries.length > BACKUP_LIMITS.maxEntries) {
    throw bad(`远端文件数（${fileEntries.length}）超过同步上限 ${BACKUP_LIMITS.maxEntries}。`)
  }

  let totalBytes = 0
  const files = {}
  for (const [rel, meta] of fileEntries) {
    validateSyncRelPath(rel, '远端清单文件路径')
    validateFileEntry(meta, `文件 ${rel}`)
    totalBytes += meta.size
    if (totalBytes > BACKUP_LIMITS.maxTotalBytes) {
      throw bad('远端工作区总大小超出同步上限。')
    }
    Object.defineProperty(files, rel, {
      value: { sha256: meta.sha256, size: meta.size },
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }

  const tombstones = {}
  if (manifest.tombstones !== undefined) {
    for (const [rel, meta] of Object.entries(manifest.tombstones)) {
      validateSyncRelPath(rel, '远端墓碑路径')
      if (!isObj(meta)) throw bad(`墓碑条目 ${rel} 格式无效。`)
      Object.defineProperty(tombstones, rel, {
        value: { ...meta },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }

  return {
    ...manifest,
    files,
    tombstones,
  }
}

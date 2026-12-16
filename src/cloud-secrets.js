// Optional end-to-end encrypted API secrets envelope (PBKDF2-SHA256 + AES-256-GCM)
// and clock-independent 3-way hash merge across devices.
// Zero node: imports: uses standard Web Crypto API and pure-JS base64.

import { ENDPOINT_OF, SECRET_FILES, secretPaths } from './backup.js'
import { CLOUD_ERROR_CODES } from './cloud-backend.js'
import { readSyncState, resetSyncBase, writeSyncState } from './cloud-config.js'
import { canonicalStringify, sha256Hex } from './cloud-manifest.js'

export const SECRETS_ENVELOPE_KEY = 'sync/secrets.enc.json'
export const SECRETS_FORMAT = 'dsh-xiaoyue-write-flow-secrets'
export const SECRETS_SCHEMA_VERSION = 1
export const SECRETS_KDF_NAME = 'PBKDF2'
export const SECRETS_KDF_HASH = 'SHA-256'
export const SECRETS_KDF_ITERATIONS = 600_000
export const SECRETS_MIN_ITERATIONS = 100_000
export const SECRETS_MAX_ITERATIONS = 5_000_000
export const SECRETS_SALT_BYTES = 16
export const SECRETS_IV_BYTES = 12
export const SECRETS_MIN_PASSPHRASE_LENGTH = 8

const WS = '/workspace'
const SETTINGS_PATH = '/workspace/settings.json'
const MAX_CAS_RETRIES = 3

const enc = new TextEncoder()
const dec = new TextDecoder()

const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const FIXED_SECRET_PATHS = new Map(secretPaths({}).map(parts => [parts.join('.'), parts]))

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1)
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i
  }
  return table
})()

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const conflict = message => Object.assign(new Error(message), { status: 409 })

function toBytes(raw) {
  if (raw instanceof Uint8Array && raw.constructor === Uint8Array) return raw
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  return new Uint8Array(raw)
}

function refuseIfBusy(isBusy) {
  if (typeof isBusy === 'function' && isBusy()) {
    throw conflict('有任务正在生成，请等待完成后再同步密钥。')
  }
}

function isConflictCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR || err?.status === 412
}

function isMissingCloudError(err) {
  return err?.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB || err?.status === 404
}

/**
 * Pure-JS RFC 4648 base64 encoder safe for arbitrarily large Uint8Arrays.
 */
function encodeBase64(input) {
  const bytes = toBytes(input)
  if (bytes.length === 0) return ''
  const chunks = []
  const chunkLimit = 16384
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const hasB1 = i + 1 < bytes.length
    const hasB2 = i + 2 < bytes.length
    const b1 = hasB1 ? bytes[i + 1] : 0
    const b2 = hasB2 ? bytes[i + 2] : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += B64_ALPHABET[(triple >> 18) & 0x3f]
      + B64_ALPHABET[(triple >> 12) & 0x3f]
      + (hasB1 ? B64_ALPHABET[(triple >> 6) & 0x3f] : '=')
      + (hasB2 ? B64_ALPHABET[triple & 0x3f] : '=')
    if (out.length >= chunkLimit) {
      chunks.push(out)
      out = ''
    }
  }
  if (out) chunks.push(out)
  return chunks.join('')
}

/**
 * Pure-JS RFC 4648 base64 decoder with strict validation.
 */
function decodeBase64(str, errorMessage = '无效的 Base64 数据。') {
  if (typeof str !== 'string') throw bad(errorMessage)
  const clean = str.trim()
  if (clean.length === 0) return new Uint8Array(0)
  if (clean.length % 4 !== 0) throw bad(errorMessage)

  let padding = 0
  if (clean.endsWith('==')) padding = 2
  else if (clean.endsWith('=')) padding = 1

  const outLen = (clean.length / 4) * 3 - padding
  const out = new Uint8Array(outLen)
  let outIdx = 0

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i)
    const c1 = clean.charCodeAt(i + 1)
    const c2 = clean.charCodeAt(i + 2)
    const c3 = clean.charCodeAt(i + 3)

    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1
    if (v0 < 0 || v1 < 0) throw bad(errorMessage)

    const isLast = i + 4 === clean.length
    const pad2 = isLast && c2 === 61
    const pad3 = isLast && c3 === 61
    if (pad2 && !pad3) throw bad(errorMessage)

    const v2 = pad2 ? 0 : (c2 < 128 ? B64_LOOKUP[c2] : -1)
    const v3 = pad3 ? 0 : (c3 < 128 ? B64_LOOKUP[c3] : -1)
    if (v2 < 0 || v3 < 0) throw bad(errorMessage)

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    out[outIdx++] = (triple >> 16) & 0xff
    if (!pad2) out[outIdx++] = (triple >> 8) & 0xff
    if (!pad3) out[outIdx++] = triple & 0xff
  }
  return out
}

function validatePassphrase(passphrase) {
  if (
    typeof passphrase !== 'string'
    || passphrase.length < SECRETS_MIN_PASSPHRASE_LENGTH
    || !passphrase.trim()
  ) {
    throw bad(`同步口令至少需要 ${SECRETS_MIN_PASSPHRASE_LENGTH} 位字符。`)
  }
  return passphrase
}

function validateIterations(iterations) {
  if (
    !Number.isSafeInteger(iterations)
    || iterations < SECRETS_MIN_ITERATIONS
    || iterations > SECRETS_MAX_ITERATIONS
  ) {
    throw bad(`PBKDF2 迭代次数无效：${iterations}`)
  }
  return iterations
}

function isSafeSegment(seg) {
  return typeof seg === 'string' && seg.length > 0 && !UNSAFE_SEGMENTS.has(seg)
}

export function resolveSecretPath(dotKey) {
  if (typeof dotKey !== 'string' || !dotKey) return null
  if (FIXED_SECRET_PATHS.has(dotKey)) return FIXED_SECRET_PATHS.get(dotKey)
  const parts = dotKey.split('.')
  if (parts.length === 3 && parts[0] === 'image' && parts[1] !== 'provider' && parts[2] === 'key' && isSafeSegment(parts[1])) {
    return parts
  }
  // 多公众号：mpAccounts.<下标>.appSecret，只允许下标，不允许任意键名。
  if (parts.length === 3 && parts[0] === 'mpAccounts' && /^\d+$/.test(parts[1]) && parts[2] === 'appSecret') {
    return parts
  }
  return null
}

function endpointsOf(path) {
  const fixed = ENDPOINT_OF[path.join('.')]
  if (fixed) return fixed
  if (path[0] === 'image' && path.length === 3 && isSafeSegment(path[1])) {
    return [['image', path[1], 'baseUrl']]
  }
  // 多公众号：密钥跟着 AppID 走，避免下标漂移后把密钥写给另一个号。
  if (path[0] === 'mpAccounts' && path.length === 3 && isIndexSegment(path[1])) {
    return [['mpAccounts', path[1], 'appId']]
  }
  return []
}

// 路径遍历要同时穿过对象和数组（mpAccounts[i].appSecret 这类按账号存的密钥）。
const isContainer = v => Boolean(v) && typeof v === 'object'
const isIndexSegment = k => typeof k === 'string' && /^\d+$/.test(k)

function getAt(obj, path) {
  let cur = obj
  for (const k of path) {
    if (!isContainer(cur) || !Object.hasOwn(cur, k)) return undefined
    cur = cur[k]
  }
  return cur
}

function setAt(obj, path, value) {
  let cur = obj
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i]
    if (!isSafeSegment(k)) return
    if (!isContainer(cur[k]) || !Object.hasOwn(cur, k)) {
      Object.defineProperty(cur, k, {
        value: isIndexSegment(path[i + 1]) ? [] : {},
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    cur = cur[k]
  }
  const leaf = path[path.length - 1]
  if (!isSafeSegment(leaf)) return
  Object.defineProperty(cur, leaf, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

function deleteAt(obj, path) {
  const parent = getAt(obj, path.slice(0, -1))
  const leaf = path[path.length - 1]
  if (!isContainer(parent) || !isSafeSegment(leaf) || !Object.hasOwn(parent, leaf)) return
  if (Array.isArray(parent) && isIndexSegment(leaf)) {
    // 数组里删掉一个密钥只把该位置置空，保持其它账号的下标和顺序不变。
    parent[Number(leaf)] = undefined
    return
  }
  delete parent[leaf]
}

async function deriveAesGcmKey(passphrase, saltBytes, iterations, usages) {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    SECRETS_KDF_NAME,
    false,
    ['deriveKey'],
  )
  return globalThis.crypto.subtle.deriveKey(
    {
      name: SECRETS_KDF_NAME,
      salt: saltBytes,
      iterations,
      hash: SECRETS_KDF_HASH,
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  )
}

/**
 * Encrypt a secrets payload into a versioned `dsh-xiaoyue-write-flow-secrets` envelope
 * using PBKDF2-SHA256 (default 600,000 iterations) and AES-256-GCM.
 */
export async function encryptSecretsEnvelope(payload, passphrase, opts = {}) {
  validatePassphrase(passphrase)
  if (!isPlainObject(payload)) {
    throw bad('密钥信封载荷必须是对象。')
  }

  const generationId = opts.generationId === undefined
    ? globalThis.crypto.randomUUID()
    : String(opts.generationId).trim()
  if (!generationId) {
    throw bad('密钥信封 generationId 不能为空。')
  }

  const revision = opts.revision === undefined ? 1 : opts.revision
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw bad(`密钥信封 revision 无效：${revision}`)
  }

  const iterations = validateIterations(opts.iterations ?? SECRETS_KDF_ITERATIONS)
  const updatedAt = typeof opts.updatedAt === 'string' && opts.updatedAt
    ? opts.updatedAt
    : new Date().toISOString()

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SECRETS_SALT_BYTES))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(SECRETS_IV_BYTES))
  const aesKey = await deriveAesGcmKey(passphrase, salt, iterations, ['encrypt'])
  const plaintext = enc.encode(JSON.stringify(payload))
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plaintext,
  )

  return {
    format: SECRETS_FORMAT,
    schemaVersion: SECRETS_SCHEMA_VERSION,
    generationId,
    revision,
    updatedAt,
    kdf: {
      name: SECRETS_KDF_NAME,
      hash: SECRETS_KDF_HASH,
      iterations,
      salt: encodeBase64(salt),
    },
    cipher: {
      name: 'AES-GCM',
      iv: encodeBase64(iv),
    },
    ciphertext: encodeBase64(new Uint8Array(cipherBuffer)),
  }
}

/**
 * Validate and decrypt a `dsh-xiaoyue-write-flow-secrets` envelope using the provided passphrase.
 * Rejects wrong passphrases or tampered envelopes with status 400.
 */
export async function decryptSecretsEnvelope(envelope, passphrase) {
  validatePassphrase(passphrase)
  if (!isPlainObject(envelope)) {
    throw bad('云端密钥信封格式无效或已损坏。')
  }
  if (envelope.format !== SECRETS_FORMAT || envelope.schemaVersion !== SECRETS_SCHEMA_VERSION) {
    throw bad('云端密钥信封格式或版本不受支持。')
  }
  if (typeof envelope.generationId !== 'string' || !envelope.generationId.trim()) {
    throw bad('云端密钥信封缺少有效的 generationId。')
  }
  if (!Number.isSafeInteger(envelope.revision) || envelope.revision < 1) {
    throw bad('云端密钥信封版本号无效。')
  }

  const kdf = envelope.kdf
  if (!isPlainObject(kdf) || kdf.name !== SECRETS_KDF_NAME || kdf.hash !== SECRETS_KDF_HASH) {
    throw bad('云端密钥信封 KDF 参数不受支持。')
  }
  const iterations = validateIterations(kdf.iterations)
  const salt = decodeBase64(kdf.salt, '同步口令错误或云端密钥信封已损坏。')
  if (salt.byteLength < SECRETS_SALT_BYTES || salt.byteLength > 64) {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }

  const cipher = envelope.cipher
  if (!isPlainObject(cipher) || cipher.name !== 'AES-GCM') {
    throw bad('云端密钥信封加密算法不受支持。')
  }
  const iv = decodeBase64(cipher.iv, '同步口令错误或云端密钥信封已损坏。')
  if (iv.byteLength !== SECRETS_IV_BYTES) {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }

  if (typeof envelope.ciphertext !== 'string' || !envelope.ciphertext.trim()) {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }
  const ciphertext = decodeBase64(envelope.ciphertext, '同步口令错误或云端密钥信封已损坏。')
  if (ciphertext.byteLength < 16) {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }

  const aesKey = await deriveAesGcmKey(passphrase, salt, iterations, ['decrypt'])
  let plainBuffer
  try {
    plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      ciphertext,
    )
  } catch {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }

  let parsed
  try {
    parsed = JSON.parse(dec.decode(plainBuffer))
  } catch {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }
  if (!isPlainObject(parsed)) {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }
  return parsed
}

function normalizeSettingsEntry(dotKey, rawEntry) {
  const secretPath = resolveSecretPath(dotKey)
  if (!secretPath) {
    throw bad(`云端密钥信封包含无效的密钥字段：${dotKey}`)
  }
  if (!isPlainObject(rawEntry)) {
    throw bad(`云端密钥字段 ${dotKey} 格式无效。`)
  }
  if (rawEntry.value !== null && typeof rawEntry.value !== 'string') {
    throw bad(`云端密钥字段 ${dotKey} 值类型无效。`)
  }
  if (rawEntry.value === null || rawEntry.value === '') {
    return { value: null }
  }

  const allowedEndpoints = new Set(endpointsOf(secretPath).map(ep => ep.join('.')))
  let endpoints
  if (rawEntry.endpoints !== undefined) {
    if (!isPlainObject(rawEntry.endpoints)) {
      throw bad(`云端密钥字段 ${dotKey} 的 endpoints 格式无效。`)
    }
    const sorted = Object.keys(rawEntry.endpoints).sort()
    const cleanEndpoints = {}
    for (const epDot of sorted) {
      if (!allowedEndpoints.has(epDot)) {
        throw bad(`云端密钥字段 ${dotKey} 包含未授权端点：${epDot}`)
      }
      const epVal = rawEntry.endpoints[epDot]
      if (epVal === undefined) continue
      if (epVal !== null && typeof epVal !== 'string') {
        throw bad(`云端端点字段 ${epDot} 值类型无效。`)
      }
      Object.defineProperty(cleanEndpoints, epDot, {
        value: epVal,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    if (Object.keys(cleanEndpoints).length > 0) endpoints = cleanEndpoints
  }

  return endpoints ? { value: rawEntry.value, endpoints } : { value: rawEntry.value }
}

function normalizeSecretFileEntry(filename, rawEntry) {
  if (!Object.hasOwn(SECRET_FILES, filename)) {
    throw bad(`云端密钥信封包含禁止同步的敏感文件：${filename}`)
  }
  if (!isPlainObject(rawEntry)) {
    throw bad(`云端敏感文件 ${filename} 格式无效。`)
  }
  if (rawEntry.base64 !== null && typeof rawEntry.base64 !== 'string') {
    throw bad(`云端敏感文件 ${filename} 数据类型无效。`)
  }
  if (rawEntry.base64 === null) {
    return { base64: null }
  }
  // Validate strict base64 syntax without retaining decoded buffer.
  decodeBase64(rawEntry.base64, `云端敏感文件 ${filename} 的 Base64 内容损坏。`)
  return { base64: rawEntry.base64.trim() }
}

function validateAndNormalizeRemotePayload(rawPayload) {
  if (!isPlainObject(rawPayload)) {
    throw bad('云端密钥信封载荷格式无效。')
  }
  if (rawPayload.v !== undefined && rawPayload.v !== 1) {
    throw bad(`不支持的云端密钥信封载荷版本：${rawPayload.v}`)
  }

  const settingsSecrets = {}
  if (rawPayload.settingsSecrets !== undefined) {
    if (!isPlainObject(rawPayload.settingsSecrets)) {
      throw bad('云端密钥信封 settingsSecrets 格式无效。')
    }
    for (const [k, v] of Object.entries(rawPayload.settingsSecrets)) {
      const normalized = normalizeSettingsEntry(k, v)
      Object.defineProperty(settingsSecrets, k, {
        value: normalized,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }

  const secretFiles = {}
  if (rawPayload.secretFiles !== undefined) {
    if (!isPlainObject(rawPayload.secretFiles)) {
      throw bad('云端密钥信封 secretFiles 格式无效。')
    }
    for (const [name, v] of Object.entries(rawPayload.secretFiles)) {
      const normalized = normalizeSecretFileEntry(name, v)
      Object.defineProperty(secretFiles, name, {
        value: normalized,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }

  return {
    v: 1,
    settingsSecrets,
    secretFiles,
  }
}

async function hashEntry(entry) {
  return sha256Hex(canonicalStringify(entry))
}

async function readLocalSettings(txVfs) {
  let bytes
  try {
    bytes = await txVfs.readFile(SETTINGS_PATH)
  } catch (err) {
    if (err?.code === 'ENOENT') return { exists: false, settings: {} }
    throw err
  }
  let parsed
  try {
    parsed = JSON.parse(dec.decode(bytes))
  } catch {
    throw bad('本地 settings.json 已损坏，无法解析 JSON。')
  }
  if (!isPlainObject(parsed)) {
    throw bad('本地 settings.json 格式无效。')
  }
  return { exists: true, settings: parsed }
}

function extractLocalSettingsEntry(settingsObj, dotKey) {
  const path = resolveSecretPath(dotKey)
  if (!path) return null
  const val = getAt(settingsObj, path)
  if (typeof val !== 'string' || val.length === 0) return null

  const cleanEndpoints = {}
  for (const ep of endpointsOf(path)) {
    const epVal = getAt(settingsObj, ep)
    if (epVal === undefined) continue
    Object.defineProperty(cleanEndpoints, ep.join('.'), {
      value: epVal,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return Object.keys(cleanEndpoints).length > 0
    ? { value: val, endpoints: cleanEndpoints }
    : { value: val }
}

async function extractLocalSecrets(txVfs) {
  const { exists: settingsExists, settings: localSettings } = await readLocalSettings(txVfs)

  const settingsSecrets = {}
  const candidateKeys = new Set()
  for (const parts of secretPaths(localSettings)) {
    const dotKey = parts.join('.')
    if (resolveSecretPath(dotKey)) candidateKeys.add(dotKey)
  }
  for (const dotKey of candidateKeys) {
    const entry = extractLocalSettingsEntry(localSettings, dotKey)
    if (entry) {
      Object.defineProperty(settingsSecrets, dotKey, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }

  const secretFiles = {}
  for (const filename of Object.keys(SECRET_FILES)) {
    try {
      const raw = await txVfs.readFile(`${WS}/${filename}`)
      Object.defineProperty(secretFiles, filename, {
        value: { base64: encodeBase64(toBytes(raw)) },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
  }

  return {
    settingsExists,
    localSettings,
    settingsSecrets,
    secretFiles,
  }
}

function applySettingsEntry(targetSettings, dotKey, entry) {
  const path = resolveSecretPath(dotKey)
  if (!path) return
  if (path[0] === 'mpAccounts') {
    applyMpAccountSecret(targetSettings, path, entry)
    return
  }
  if (entry.value === null) {
    deleteAt(targetSettings, path)
    return
  }
  setAt(targetSettings, path, entry.value)
  const incomingEndpoints = isPlainObject(entry.endpoints) ? entry.endpoints : null
  for (const ep of endpointsOf(path)) {
    const epDot = ep.join('.')
    if (!incomingEndpoints || !Object.hasOwn(incomingEndpoints, epDot)) {
      deleteAt(targetSettings, ep)
      continue
    }
    const epVal = incomingEndpoints[epDot]
    if (epVal === null || epVal === undefined) {
      deleteAt(targetSettings, ep)
    } else {
      setAt(targetSettings, ep, epVal)
    }
  }
}

/**
 * 多公众号的密钥按数组下标同步。下标可能因为另一台设备增删账号而漂移，
 * 所以先用 AppID 核对是不是同一个号：对不上就不写，绝不把 A 的密钥塞进 B。
 * AppID 本身不在这里删除，它随 settings.json 一起同步。
 */
function applyMpAccountSecret(targetSettings, path, entry) {
  const accounts = Array.isArray(targetSettings.mpAccounts) ? targetSettings.mpAccounts : null
  const index = Number(path[1])
  if (!accounts || !Number.isInteger(index) || index < 0 || index >= accounts.length) return
  const account = accounts[index]
  if (!isPlainObject(account)) return
  const appIdKey = `mpAccounts.${path[1]}.appId`
  const incomingAppId = isPlainObject(entry.endpoints) && typeof entry.endpoints[appIdKey] === 'string'
    ? entry.endpoints[appIdKey]
    : null
  const localAppId = typeof account.appId === 'string' ? account.appId : ''
  if (incomingAppId && localAppId && localAppId !== incomingAppId) return
  if (entry.value === null) {
    delete account.appSecret
    return
  }
  if (incomingAppId && !localAppId) account.appId = incomingAppId
  account.appSecret = entry.value
}

async function computeAllFieldHashes(payload) {
  const hashes = {}
  for (const [k, entry] of Object.entries(payload.settingsSecrets ?? {})) {
    hashes[k] = await hashEntry(entry)
  }
  for (const [name, entry] of Object.entries(payload.secretFiles ?? {})) {
    hashes[name] = await hashEntry(entry)
  }
  return hashes
}

/**
 * 3-way hash merge for keyed entries (`settingsSecrets` or `secretFiles`).
 * Explicit `{ value: null }` / `{ base64: null }` deletes across devices;
 * an omitted/missing remote key NOT in Base preserves the local value.
 */
async function mergeKeyedEntries({
  allKeys,
  localMap,
  remoteMap,
  baseHashes,
  nullEntry,
  nullHash,
}) {
  const merged = {}
  const nextHashes = {}
  const toApplyLocal = []
  const toDeleteLocal = []
  const pushedKeys = []
  const conflicts = []
  let needRemotePush = false

  for (const key of allKeys) {
    const baseHash = typeof baseHashes[key] === 'string' ? baseHashes[key] : undefined
    const localEntry = Object.hasOwn(localMap, key) ? localMap[key] : null
    const hasRemote = remoteMap !== null && Object.hasOwn(remoteMap, key)
    const remoteEntry = hasRemote ? remoteMap[key] : undefined

    const localHash = localEntry !== null ? await hashEntry(localEntry) : nullHash

    if (!hasRemote) {
      if (localEntry !== null) {
        merged[key] = localEntry
        nextHashes[key] = localHash
        pushedKeys.push(key)
        needRemotePush = true
      } else if (baseHash !== undefined && baseHash !== nullHash) {
        merged[key] = nullEntry
        nextHashes[key] = nullHash
        pushedKeys.push(key)
        needRemotePush = true
      }
      continue
    }

    const remoteHash = await hashEntry(remoteEntry)
    const remoteIsNull = remoteHash === nullHash

    if (baseHash === undefined) {
      if (localEntry === null) {
        merged[key] = remoteEntry
        nextHashes[key] = remoteHash
        if (!remoteIsNull) {
          toApplyLocal.push({ key, entry: remoteEntry })
        }
      } else if (localHash === remoteHash) {
        merged[key] = remoteEntry
        nextHashes[key] = remoteHash
      } else {
        // Both sides differ from empty Base -> Remote wins and warn via conflicts
        conflicts.push(key)
        merged[key] = remoteEntry
        nextHashes[key] = remoteHash
        if (remoteIsNull) toDeleteLocal.push(key)
        else toApplyLocal.push({ key, entry: remoteEntry })
      }
      continue
    }

    const localChanged = localHash !== baseHash
    const remoteChanged = remoteHash !== baseHash

    if (!localChanged && !remoteChanged) {
      merged[key] = remoteEntry
      nextHashes[key] = remoteHash
    } else if (localHash === remoteHash) {
      merged[key] = remoteEntry
      nextHashes[key] = remoteHash
    } else if (localChanged && !remoteChanged) {
      const pushedEntry = localEntry !== null ? localEntry : nullEntry
      merged[key] = pushedEntry
      nextHashes[key] = localHash
      pushedKeys.push(key)
      needRemotePush = true
    } else if (!localChanged && remoteChanged) {
      merged[key] = remoteEntry
      nextHashes[key] = remoteHash
      if (remoteIsNull) toDeleteLocal.push(key)
      else toApplyLocal.push({ key, entry: remoteEntry })
    } else {
      conflicts.push(key)
      merged[key] = remoteEntry
      nextHashes[key] = remoteHash
      if (remoteIsNull) toDeleteLocal.push(key)
      else toApplyLocal.push({ key, entry: remoteEntry })
    }
  }

  return {
    merged,
    nextHashes,
    toApplyLocal,
    toDeleteLocal,
    pushedKeys,
    conflicts,
    needRemotePush,
  }
}

function buildNextSyncState({
  syncState,
  backend,
  generationId,
  revision,
  fieldHashes,
}) {
  const identityMismatch = Boolean(syncState?.backendIdentity && syncState.backendIdentity !== backend.identity)
  const base = identityMismatch
    ? {
        ...(isPlainObject(syncState) ? syncState : {}),
        baseRevision: null,
        baseFiles: {},
      }
    : (isPlainObject(syncState) ? syncState : {})

  return {
    ...base,
    backendKind: backend.kind,
    backendIdentity: backend.identity,
    lastSecretsGenerationId: generationId,
    lastSecretsRevision: revision,
    lastSecretsFieldHashes: fieldHashes,
  }
}

function hashesEqual(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (!Object.hasOwn(b, k) || a[k] !== b[k]) return false
  }
  return true
}

function resolveIsoTimestamp(now) {
  const raw = typeof now === 'function' ? now() : now
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString()
  if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }
  return new Date().toISOString()
}

async function fetchRemoteSecretsEnvelope(backend, passphrase) {
  let obj = null
  try {
    obj = await backend.get(SECRETS_ENVELOPE_KEY)
  } catch (err) {
    if (isMissingCloudError(err)) return null
    throw err
  }
  if (!obj) return null

  let parsedEnvelope
  try {
    parsedEnvelope = JSON.parse(dec.decode(obj.bytes))
  } catch {
    throw bad('同步口令错误或云端密钥信封已损坏。')
  }
  const rawPayload = await decryptSecretsEnvelope(parsedEnvelope, passphrase)
  const payload = validateAndNormalizeRemotePayload(rawPayload)
  return {
    envelope: parsedEnvelope,
    payload,
    etag: obj.etag,
  }
}

/**
 * Execute one locked merge-and-commit pass for `syncEncryptedSecrets`.
 */
async function runSecretsSyncAttempt({
  vfs,
  backend,
  passphrase,
  isBusy,
  now,
}) {
  const remote = await fetchRemoteSecretsEnvelope(backend, passphrase)

  return vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy)

    const syncState = await readSyncState(txVfs)
    const identityMismatch = Boolean(syncState?.backendIdentity && syncState.backendIdentity !== backend.identity)
    const sameGeneration = Boolean(
      remote
      && !identityMismatch
      && syncState?.lastSecretsGenerationId
      && remote.envelope.generationId === syncState.lastSecretsGenerationId,
    )
    const baseHashes = sameGeneration && isPlainObject(syncState?.lastSecretsFieldHashes)
      ? syncState.lastSecretsFieldHashes
      : {}

    const local = await extractLocalSecrets(txVfs)

    const settingsKeys = new Set([
      ...Object.keys(local.settingsSecrets),
      ...Object.keys(remote?.payload.settingsSecrets ?? {}),
    ])
    for (const k of Object.keys(baseHashes)) {
      if (resolveSecretPath(k)) settingsKeys.add(k)
    }

    const fileKeys = new Set([
      ...Object.keys(local.secretFiles),
      ...Object.keys(remote?.payload.secretFiles ?? {}),
    ])
    for (const k of Object.keys(baseHashes)) {
      if (Object.hasOwn(SECRET_FILES, k)) fileKeys.add(k)
    }

    const settingsNullHash = await hashEntry({ value: null })
    const fileNullHash = await hashEntry({ base64: null })

    const settingsPlan = await mergeKeyedEntries({
      allKeys: [...settingsKeys].sort(),
      localMap: local.settingsSecrets,
      remoteMap: remote ? remote.payload.settingsSecrets : null,
      baseHashes,
      nullEntry: { value: null },
      nullHash: settingsNullHash,
    })

    const filesPlan = await mergeKeyedEntries({
      allKeys: [...fileKeys].sort(),
      localMap: local.secretFiles,
      remoteMap: remote ? remote.payload.secretFiles : null,
      baseHashes,
      nullEntry: { base64: null },
      nullHash: fileNullHash,
    })

    const needRemotePush = !remote
      || settingsPlan.needRemotePush
      || filesPlan.needRemotePush

    const generationId = remote ? remote.envelope.generationId : globalThis.crypto.randomUUID()
    const targetRevision = !remote
      ? 1
      : needRemotePush
        ? remote.envelope.revision + 1
        : remote.envelope.revision

    const nextFieldHashes = {
      ...settingsPlan.nextHashes,
      ...filesPlan.nextHashes,
    }

    // Push remote envelope BEFORE mutating local state so 412 retries start from clean local files.
    if (needRemotePush) {
      const mergedPayload = {
        v: 1,
        settingsSecrets: settingsPlan.merged,
        secretFiles: filesPlan.merged,
      }

      const nextEnvelope = await encryptSecretsEnvelope(mergedPayload, passphrase, {
        generationId,
        revision: targetRevision,
        updatedAt: resolveIsoTimestamp(now),
      })
      const putOpts = { contentType: 'application/json' }
      if (!remote) {
        putOpts.ifNoneMatch = '*'
      } else if (remote.etag !== undefined && remote.etag !== null) {
        putOpts.ifMatch = remote.etag
      }
      await backend.put(SECRETS_ENVELOPE_KEY, enc.encode(JSON.stringify(nextEnvelope)), putOpts)
    }

    // Apply local settings mutations
    const needSettingsWrite = settingsPlan.toApplyLocal.length > 0 || settingsPlan.toDeleteLocal.length > 0
    if (needSettingsWrite) {
      const nextSettings = structuredClone(local.localSettings)
      for (const { key, entry } of settingsPlan.toApplyLocal) {
        applySettingsEntry(nextSettings, key, entry)
      }
      for (const key of settingsPlan.toDeleteLocal) {
        applySettingsEntry(nextSettings, key, { value: null })
      }
      await txVfs.writeFile(SETTINGS_PATH, enc.encode(JSON.stringify(nextSettings, null, 2)))
    }

    // Apply local secretFiles mutations
    for (const { key, entry } of filesPlan.toApplyLocal) {
      const bytes = decodeBase64(entry.base64, `云端敏感文件 ${key} 的 Base64 内容损坏。`)
      await txVfs.writeFile(`${WS}/${key}`, bytes)
    }
    for (const key of filesPlan.toDeleteLocal) {
      await txVfs.rm(`${WS}/${key}`, { force: true })
    }

    const pulled = settingsPlan.toApplyLocal.length > 0
      || settingsPlan.toDeleteLocal.length > 0
      || filesPlan.toApplyLocal.length > 0
      || filesPlan.toDeleteLocal.length > 0

    const stateNeedsWrite = !syncState
      || identityMismatch
      || syncState.lastSecretsGenerationId !== generationId
      || syncState.lastSecretsRevision !== targetRevision
      || !hashesEqual(syncState.lastSecretsFieldHashes, nextFieldHashes)

    if (stateNeedsWrite) {
      if (identityMismatch) {
        await resetSyncBase(txVfs, syncState, backend.identity)
      }
      const latestState = identityMismatch ? await readSyncState(txVfs) : syncState
      await writeSyncState(txVfs, buildNextSyncState({
        syncState: latestState,
        backend,
        generationId,
        revision: targetRevision,
        fieldHashes: nextFieldHashes,
      }))
    }

    const conflicts = [
      ...settingsPlan.conflicts,
      ...filesPlan.conflicts,
    ]
    const pushedFields = [
      ...settingsPlan.pushedKeys,
      ...filesPlan.pushedKeys,
    ]
    const pulledFields = [
      ...settingsPlan.toApplyLocal.map(item => item.key),
      ...filesPlan.toApplyLocal.map(item => item.key),
    ]
    const deletedFields = [
      ...settingsPlan.toDeleteLocal,
      ...filesPlan.toDeleteLocal,
    ]

    return {
      status: needRemotePush || pulled || !sameGeneration ? 'synced' : 'up-to-date',
      generationId,
      revision: targetRevision,
      pushed: needRemotePush,
      pulled,
      pushedFields,
      pulledFields,
      deletedFields,
      conflicts,
      conflictCount: conflicts.length,
      fieldHashes: nextFieldHashes,
    }
  })
}

/**
 * Bidirectional 3-way hash-merged sync for `sync/secrets.enc.json` using optimistic CAS
 * locking (`ifMatch` / `ifNoneMatch: '*'`, up to 3 retries on `CLOUD_CONFLICT_ERROR`).
 */
export async function syncEncryptedSecrets({
  vfs,
  backend,
  passphrase,
  isBusy = () => false,
  now = () => new Date(),
} = {}) {
  refuseIfBusy(isBusy)
  validatePassphrase(passphrase)
  if (!vfs || !backend) {
    throw bad('缺少工作区 VFS 或云端存储后端。')
  }

  let casRetries = 0
  while (true) {
    try {
      const result = await runSecretsSyncAttempt({
        vfs,
        backend,
        passphrase,
        isBusy,
        now,
      })
      vfs.notifyChange?.({ secretsSynced: true })
      return result
    } catch (err) {
      if (isConflictCloudError(err) && casRetries < MAX_CAS_RETRIES) {
        casRetries += 1
        continue
      }
      throw err
    }
  }
}

/**
 * Reset the remote encrypted secrets envelope with a brand-new `generationId` (`revision = 1`)
 * and `newPassphrase`, unconditionally overwriting `sync/secrets.enc.json` and updating local `.sync-state.json`.
 */
export async function resetEncryptedSecrets({
  vfs,
  backend,
  newPassphrase,
  isBusy = () => false,
  now = () => new Date(),
} = {}) {
  refuseIfBusy(isBusy)
  validatePassphrase(newPassphrase)
  if (!vfs || !backend) {
    throw bad('缺少工作区 VFS 或云端存储后端。')
  }

  const result = await vfs.withLock('workspace-write', async (txVfs = vfs) => {
    refuseIfBusy(isBusy)

    const syncState = await readSyncState(txVfs)
    const identityMismatch = Boolean(syncState?.backendIdentity && syncState.backendIdentity !== backend.identity)
    const local = await extractLocalSecrets(txVfs)

    const payload = {
      v: 1,
      settingsSecrets: local.settingsSecrets,
      secretFiles: local.secretFiles,
    }

    const generationId = globalThis.crypto.randomUUID()
    const revision = 1
    const envelope = await encryptSecretsEnvelope(payload, newPassphrase, {
      generationId,
      revision,
      updatedAt: resolveIsoTimestamp(now),
    })

    await backend.put(SECRETS_ENVELOPE_KEY, enc.encode(JSON.stringify(envelope)), {
      contentType: 'application/json',
    })

    const fieldHashes = await computeAllFieldHashes(payload)
    if (identityMismatch) {
      await resetSyncBase(txVfs, syncState, backend.identity)
    }
    const latestState = identityMismatch ? await readSyncState(txVfs) : syncState
    await writeSyncState(txVfs, buildNextSyncState({
      syncState: latestState,
      backend,
      generationId,
      revision,
      fieldHashes,
    }))

    return {
      status: 'reset',
      generationId,
      revision,
      fieldHashes,
    }
  })

  vfs.notifyChange?.({ secretsReset: true })
  return result
}

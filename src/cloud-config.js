// Host-local cloud sync configuration, state, and .sync-base/ snapshot store.
// Zero node: imports.
import { isHostLocal } from './backup.js'

const WS = '/workspace'
export const SYNC_CONFIG_PATH = '/workspace/.sync-config.json'
export const SYNC_STATE_PATH = '/workspace/.sync-state.json'
export const SYNC_JOURNAL_PATH = '/workspace/.sync-journal.json'
export const SYNC_BASE_DIR = '/workspace/.sync-base'

const DEFAULT_R2_PREFIX = 'dsh-xiaoyue-write-flow-sync'
const BACKEND_KINDS = new Set(['r2', 'gdrive'])
const enc = new TextEncoder()
const dec = new TextDecoder()

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const hasControlChars = s => /[\x00-\x1f\x7f]/.test(s)

for (const path of [SYNC_CONFIG_PATH, SYNC_STATE_PATH, SYNC_JOURNAL_PATH, SYNC_BASE_DIR]) {
  if (!isHostLocal(path.slice(WS.length + 1))) {
    throw new Error(`Sync path must be host-local: ${path}`)
  }
}

function validateSafeRelPath(relPath, label = '路径') {
  if (typeof relPath !== 'string' || !relPath) throw bad(`无效的${label}。`)
  if (relPath.startsWith('/') || relPath.includes('\\') || hasControlChars(relPath)) {
    throw bad(`无效的${label}：${relPath}`)
  }
  const segs = relPath.split('/')
  if (segs.some(s => !s || s === '.' || s === '..')) {
    throw bad(`无效的${label}：${relPath}`)
  }
  return relPath
}

function normalizeR2Prefix(rawPrefix) {
  if (rawPrefix === undefined || rawPrefix === null || rawPrefix === '') return DEFAULT_R2_PREFIX
  if (typeof rawPrefix !== 'string') throw bad('R2 Prefix 必须是字符串。')
  if (hasControlChars(rawPrefix)) throw bad('R2 Prefix 包含非法控制字符。')
  const trimmed = rawPrefix.trim()
  if (!trimmed) return DEFAULT_R2_PREFIX
  return validateSafeRelPath(trimmed, 'R2 Prefix')
}

function requireNonEmptyString(val, label) {
  if (typeof val !== 'string' || !val.trim()) throw bad(`请填写 ${label}。`)
  return val.trim()
}

async function readJsonFile(vfs, path, label, { objectOnly = true } = {}) {
  let bytes
  try {
    bytes = await vfs.readFile(path)
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
  let parsed
  try {
    parsed = JSON.parse(dec.decode(bytes))
  } catch {
    throw bad(`${label} 已损坏，无法解析 JSON。`)
  }
  if (objectOnly && !isObj(parsed)) throw bad(`${label} 格式无效。`)
  return parsed
}

async function writeJsonFile(vfs, path, value) {
  const slash = path.lastIndexOf('/')
  if (slash > 0) {
    await vfs.mkdir(path.slice(0, slash), { recursive: true })
  }
  await vfs.writeFile(path, enc.encode(JSON.stringify(value, null, 2)))
  return value
}

function validateSyncConfig(config, { imageR2Bucket } = {}) {
  if (!isObj(config)) throw bad('云端同步配置格式无效。')
  const backendKind = config.backendKind ?? null
  if (backendKind !== null && !BACKEND_KINDS.has(backendKind)) {
    throw bad(`不支持的云端后端类型：${backendKind}`)
  }

  const out = {
    ...config,
    backendKind,
    encryptSecrets: Boolean(config.encryptSecrets),
  }

  if (backendKind === 'r2') {
    if (!isObj(config.r2)) throw bad('缺少 R2 配置对象。')
    const accountId = requireNonEmptyString(config.r2.accountId, 'R2 Account ID')
    const accessKeyId = requireNonEmptyString(config.r2.accessKeyId, 'R2 Access Key ID')
    const secretAccessKey = requireNonEmptyString(config.r2.secretAccessKey, 'R2 Secret Access Key')
    const bucket = requireNonEmptyString(config.r2.bucket, 'R2 Bucket')
    const prefix = normalizeR2Prefix(config.r2.prefix)
    const imgBucket = typeof imageR2Bucket === 'string' ? imageR2Bucket.trim() : ''
    if (imgBucket && bucket === imgBucket) {
      throw bad('同步桶不能与公网图床 R2 Bucket 同名，请使用独立的私有 Bucket。')
    }
    if (config.r2.privateConfirmed !== true) {
      throw bad('请先确认该 R2 Bucket 为私有且未开启公网访问。')
    }
    out.r2 = {
      ...config.r2,
      accountId,
      accessKeyId,
      secretAccessKey,
      bucket,
      prefix,
      privateConfirmed: true,
    }
  } else if (backendKind === 'gdrive') {
    if (!isObj(config.gdrive)) throw bad('请先点击「连接 Google Drive」完成授权。')
    const mode = config.gdrive.mode === 'custom' ? 'custom' : 'official'
    const customClientId = typeof config.gdrive.customClientId === 'string' ? config.gdrive.customClientId.trim() : ''
    const customClientSecret = typeof config.gdrive.customClientSecret === 'string' ? config.gdrive.customClientSecret.trim() : ''
    if (mode === 'custom' && !customClientId) {
      throw bad('自定义 OAuth 模式请填写 Google OAuth Client ID。')
    }
    const accountSub = requireNonEmptyString(config.gdrive.accountSub, 'Google 账号标识')
    const rootFolderId = requireNonEmptyString(config.gdrive.rootFolderId, 'Google Drive 同步目录 ID')
    const accountEmail = typeof config.gdrive.accountEmail === 'string' ? config.gdrive.accountEmail.trim() : ''
    const rootFolderName = typeof config.gdrive.rootFolderName === 'string' && config.gdrive.rootFolderName.trim()
      ? config.gdrive.rootFolderName.trim()
      : 'Xiaoyue Write Flow Sync'
    const refreshToken = typeof config.gdrive.refreshToken === 'string' ? config.gdrive.refreshToken.trim() : ''
    const accessToken = typeof config.gdrive.accessToken === 'string' ? config.gdrive.accessToken.trim() : ''
    const accessTokenExpiresAt = Number(config.gdrive.accessTokenExpiresAt) || 0

    out.gdrive = {
      ...config.gdrive,
      mode,
      customClientId: mode === 'custom' ? customClientId : '',
      customClientSecret: mode === 'custom' ? customClientSecret : '',
      accountEmail,
      accountSub,
      rootFolderId,
      rootFolderName,
      refreshToken,
      accessToken,
      accessTokenExpiresAt,
    }
  }

  return out
}

/**
 * Read `.sync-config.json` from VFS; returns `null` when not configured yet.
 */
export async function readSyncConfig(vfs) {
  return readJsonFile(vfs, SYNC_CONFIG_PATH, '云端同步配置（.sync-config.json）')
}

/**
 * Validate and persist `.sync-config.json`, enforcing R2 private-bucket isolation.
 */
export async function writeSyncConfig(vfs, config, { imageR2Bucket } = {}) {
  const validated = validateSyncConfig(config, { imageR2Bucket })
  return writeJsonFile(vfs, SYNC_CONFIG_PATH, validated)
}

/**
 * Read `.sync-state.json` from VFS; returns `null` when absent.
 */
export async function readSyncState(vfs) {
  return readJsonFile(vfs, SYNC_STATE_PATH, '云端同步状态（.sync-state.json）')
}

/**
 * Persist `.sync-state.json` to VFS.
 */
export async function writeSyncState(vfs, state) {
  if (!isObj(state)) throw bad('云端同步状态格式无效。')
  return writeJsonFile(vfs, SYNC_STATE_PATH, state)
}

/**
 * Read a JSON baseline snapshot under `/workspace/.sync-base/<relPath>`; returns `null` if absent.
 */
export async function readSyncBaseJson(vfs, relPath) {
  const safeRel = validateSafeRelPath(relPath, 'Base 快照路径')
  return readJsonFile(vfs, `${SYNC_BASE_DIR}/${safeRel}`, `Base 快照（${safeRel}）`, { objectOnly: false })
}

/**
 * Write a JSON baseline snapshot under `/workspace/.sync-base/<relPath>`, creating parent directories as needed.
 */
export async function writeSyncBaseJson(vfs, relPath, value) {
  const safeRel = validateSafeRelPath(relPath, 'Base 快照路径')
  return writeJsonFile(vfs, `${SYNC_BASE_DIR}/${safeRel}`, value)
}

/**
 * Clear `/workspace/.sync-base/` and reset sync & secrets baselines for `nextIdentity`,
 * persisting the updated `.sync-state.json`.
 */
export async function resetSyncBase(vfs, state, nextIdentity) {
  await vfs.rm(SYNC_BASE_DIR, { recursive: true, force: true })
  const next = {
    ...(isObj(state) ? state : {}),
    backendIdentity: nextIdentity ?? null,
    baseRevision: null,
    baseFiles: {},
    lastSecretsGenerationId: null,
    lastSecretsRevision: 0,
    lastSecretsFieldHashes: {},
  }
  await writeSyncState(vfs, next)
  return next
}

// Google Drive CloudBackend (drive.file scope, 3 fixed folders) and pure Web Crypto PKCE helpers.
// Zero node: imports.
import { CLOUD_ERROR_CODES, CloudError } from './cloud-backend.js'

export const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const GDRIVE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GDRIVE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER_MIME = 'application/vnd.google-apps.folder'
const FIXED_DIRS = Object.freeze(['snapshots', 'blobs', 'sync'])
const FIXED_DIR_SET = new Set(FIXED_DIRS)

const DEFAULT_ROOT_FOLDER = 'Xiaoyue Write Flow Sync'
const DEFAULT_TIMEOUT_MS = 30_000
const GET_TIMEOUT_MS = 120_000
const PUT_TIMEOUT_MS = 120_000
const PART_TIMEOUT_MS = 120_000
const DEFAULT_PART_SIZE = 8 * 1024 * 1024
export const GDRIVE_RESUMABLE_CHUNK_GRANULARITY = 256 * 1024

const FILE_FIELDS = 'id,name,size,createdTime,modifiedTime,headRevisionId,version,appProperties,trashed'
const FOLDER_FIELDS = 'id,name,createdTime,parents,trashed'

const enc = new TextEncoder()
const dec = new TextDecoder()

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

function toBytes(input) {
  if (input === undefined || input === null) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (typeof input === 'string') return enc.encode(input)
  return new Uint8Array(input)
}

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function encodeBase64Url(input) {
  const bytes = toBytes(input)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const has1 = i + 1 < bytes.length
    const has2 = i + 2 < bytes.length
    const b1 = has1 ? bytes[i + 1] : 0
    const b2 = has2 ? bytes[i + 2] : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += B64URL_ALPHABET[(triple >> 18) & 0x3f]
    out += B64URL_ALPHABET[(triple >> 12) & 0x3f]
    if (has1) out += B64URL_ALPHABET[(triple >> 6) & 0x3f]
    if (has2) out += B64URL_ALPHABET[triple & 0x3f]
  }
  return out
}

function randomTokenHex(byteLen = 12) {
  const bytes = new Uint8Array(byteLen)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

/**
 * Generate a PKCE verifier/challenge pair (S256) and CSRF state using standard Web Crypto.
 */
export async function createPkcePair() {
  const verifierBytes = new Uint8Array(48)
  globalThis.crypto.getRandomValues(verifierBytes)
  const codeVerifier = encodeBase64Url(verifierBytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(codeVerifier))
  const codeChallenge = encodeBase64Url(new Uint8Array(digest))
  const stateBytes = new Uint8Array(18)
  globalThis.crypto.getRandomValues(stateBytes)
  const state = encodeBase64Url(stateBytes)
  return { codeVerifier, codeChallenge, state }
}

/**
 * Build a Google OAuth 2.0 authorization URL restricted to the `drive.file` scope.
 */
export function buildGDriveAuthUrl({
  clientId,
  redirectUri,
  codeChallenge,
  state,
  scope = GDRIVE_SCOPE,
  loginHint = '',
} = {}) {
  const cleanClientId = String(clientId ?? '').trim()
  const cleanRedirectUri = String(redirectUri ?? '').trim()
  const cleanChallenge = String(codeChallenge ?? '').trim()
  const cleanState = String(state ?? '').trim()
  if (!cleanClientId) throw new Error('缺少 Google OAuth Client ID。')
  if (!cleanRedirectUri) throw new Error('缺少 Google OAuth Redirect URI。')
  if (!cleanChallenge || !cleanState) throw new Error('缺少 PKCE codeChallenge 或 state。')

  const url = new URL(GDRIVE_AUTH_URL)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', cleanClientId)
  url.searchParams.set('redirect_uri', cleanRedirectUri)
  url.searchParams.set('scope', scope)
  url.searchParams.set('code_challenge', cleanChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', cleanState)
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent select_account')
  if (loginHint && String(loginHint).trim()) {
    url.searchParams.set('login_hint', String(loginHint).trim())
  }
  return url.toString()
}

function redactOAuthText(text, secrets = []) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  for (const s of secrets) {
    if (typeof s === 'string' && s.length > 0) {
      out = out.split(s).join('[已隐藏]')
    }
  }
  return out.slice(0, 240)
}

async function postOAuthToken(params, fetchImpl = fetch) {
  const bodyParams = new URLSearchParams()
  const secrets = []
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    const str = String(v)
    bodyParams.set(k, str)
    if (['client_secret', 'code', 'code_verifier', 'refresh_token'].includes(k)) {
      secrets.push(str)
    }
  }

  let res
  try {
    res = await fetchImpl(GDRIVE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: bodyParams.toString(),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (err) {
    throw toNetworkCloudError(err)
  }

  let rawText = ''
  try {
    rawText = await res.text()
  } catch (err) {
    throw toNetworkCloudError(err)
  }

  let parsed = null
  try {
    parsed = rawText ? JSON.parse(rawText) : null
  } catch {
    parsed = null
  }

  if (!res.ok) {
    const errCode = parsed?.error || ''
    const desc = parsed?.error_description || rawText
    const detail = redactOAuthText(errCode && desc && errCode !== desc ? `${errCode}: ${desc}` : (desc || errCode), secrets)
    const isAuth = res.status === 400 || res.status === 401 || res.status === 403
    throw new CloudError(
      isAuth ? CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR : CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
      `Google OAuth 令牌请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
      res.status === 400 ? 401 : res.status,
    )
  }

  const accessToken = typeof parsed?.access_token === 'string' ? parsed.access_token.trim() : ''
  if (!accessToken) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google OAuth 未返回有效的 access_token。', 401)
  }
  const expiresIn = Number(parsed?.expires_in) || 3600
  return {
    accessToken,
    refreshToken: typeof parsed?.refresh_token === 'string' ? parsed.refresh_token.trim() : '',
    expiresIn,
    accessTokenExpiresAt: Date.now() + expiresIn * 1000,
    scope: typeof parsed?.scope === 'string' ? parsed.scope : '',
    tokenType: typeof parsed?.token_type === 'string' ? parsed.token_type : 'Bearer',
  }
}

/**
 * Exchange a Google OAuth authorization code + PKCE verifier for access and refresh tokens.
 */
export async function exchangeGDriveCode({
  code,
  clientId,
  clientSecret = '',
  redirectUri,
  codeVerifier,
} = {}, fetchImpl = fetch) {
  const cleanCode = String(code ?? '').trim()
  const cleanClientId = String(clientId ?? '').trim()
  const cleanRedirectUri = String(redirectUri ?? '').trim()
  const cleanVerifier = String(codeVerifier ?? '').trim()
  if (!cleanCode || !cleanClientId || !cleanRedirectUri || !cleanVerifier) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google OAuth 授权码交换参数不完整。', 400)
  }
  return postOAuthToken({
    grant_type: 'authorization_code',
    client_id: cleanClientId,
    ...(clientSecret && String(clientSecret).trim() ? { client_secret: String(clientSecret).trim() } : {}),
    code: cleanCode,
    redirect_uri: cleanRedirectUri,
    code_verifier: cleanVerifier,
  }, fetchImpl)
}

/**
 * Refresh a Google OAuth access token using a stored refresh token.
 */
export async function refreshGDriveToken({
  clientId,
  clientSecret = '',
  refreshToken,
} = {}, fetchImpl = fetch) {
  const cleanClientId = String(clientId ?? '').trim()
  const cleanRefreshToken = String(refreshToken ?? '').trim()
  if (!cleanClientId || !cleanRefreshToken) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 刷新凭证缺失，请重新授权。', 401)
  }
  return postOAuthToken({
    grant_type: 'refresh_token',
    client_id: cleanClientId,
    ...(clientSecret && String(clientSecret).trim() ? { client_secret: String(clientSecret).trim() } : {}),
    refresh_token: cleanRefreshToken,
  }, fetchImpl)
}

function toNetworkCloudError(err) {
  if (err instanceof CloudError || err?.code === 'HOST_PERMISSION_REQUIRED') return err
  return new CloudError(
    CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
    `连接 Google Drive 失败或超时：${err?.message || '网络错误'}`,
    502,
  )
}

async function readBodyText(res) {
  try {
    return await res.text()
  } catch (err) {
    throw toNetworkCloudError(err)
  }
}

async function readBodyBytes(res) {
  try {
    return new Uint8Array(await res.arrayBuffer())
  } catch (err) {
    throw toNetworkCloudError(err)
  }
}

async function readBodyJson(res) {
  const text = await readBodyText(res)
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'Google Drive 返回了无法解析的 JSON 响应。', 502)
  }
}

function parseDriveErrorDetail(text) {
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    const msg = parsed?.error?.message || parsed?.error_description || parsed?.error
    if (typeof msg === 'string' && msg.trim()) return msg.trim()
  } catch {
    // plain text fallback
  }
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 200)
}

async function throwDriveHttpError(res) {
  const text = await res.text().catch(() => '')
  const detail = parseDriveErrorDetail(text)
  if (res.status === 401 || res.status === 403) {
    throw new CloudError(
      CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
      `Google Drive 鉴权失败或权限不足（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
      res.status,
    )
  }
  if (res.status === 412 || res.status === 409) {
    throw new CloudError(
      CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
      `Google Drive 条件写入冲突（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
      412,
    )
  }
  throw new CloudError(
    CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
    `Google Drive 请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
    res.status,
  )
}

function escapeDriveQuery(val) {
  return String(val).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function compareDriveFilesOldestFirst(a, b) {
  const ta = String(a?.createdTime ?? '')
  const tb = String(b?.createdTime ?? '')
  if (ta < tb) return -1
  if (ta > tb) return 1
  const ia = String(a?.id ?? '')
  const ib = String(b?.id ?? '')
  return ia < ib ? -1 : ia > ib ? 1 : 0
}

function sortOldestFirst(files) {
  return (Array.isArray(files) ? files : []).slice().sort(compareDriveFilesOldestFirst)
}

function computeDriveEtag(file) {
  if (!file || typeof file !== 'object') return undefined
  const parts = [
    file.appProperties?.syncEtag ? `s:${file.appProperties.syncEtag}` : '',
    file.headRevisionId ? `r:${file.headRevisionId}` : '',
    file.version !== undefined && file.version !== null ? `v:${file.version}` : '',
  ].filter(Boolean)
  if (parts.length > 0) return parts.join('|')
  return file.modifiedTime ? `m:${file.modifiedTime}` : undefined
}

function buildAppProperties(metadata, syncEtag) {
  const out = { syncEtag }
  if (metadata && typeof metadata === 'object') {
    for (const [k, v] of Object.entries(metadata)) {
      if (v === undefined || v === null || k === 'syncEtag') continue
      out[String(k)] = String(v)
    }
  }
  return out
}

function extractUserMetadata(appProperties) {
  if (!appProperties || typeof appProperties !== 'object') return undefined
  const out = {}
  let count = 0
  for (const [k, v] of Object.entries(appProperties)) {
    if (k === 'syncEtag' || v === undefined || v === null) continue
    out[k] = String(v)
    count += 1
  }
  return count > 0 ? out : undefined
}

function parseLogicalKey(key) {
  if (typeof key !== 'string' || !key) throw new Error('CloudBackend: key must be a non-empty string')
  if (key.startsWith('/') || key.includes('\\') || CONTROL_CHAR_RE.test(key)) {
    throw new Error(`CloudBackend: invalid key ${key}`)
  }
  const segs = key.split('/')
  if (segs.length !== 2 || segs.some(s => !s || s === '.' || s === '..')) {
    throw new Error(`CloudBackend: invalid Google Drive object key ${key}`)
  }
  const [dir, name] = segs
  if (!FIXED_DIR_SET.has(dir)) {
    throw new Error(`CloudBackend: unsupported Google Drive folder prefix "${dir}" in key ${key}`)
  }
  return { dir, name, key }
}

function parseListPrefix(prefix = '') {
  if (prefix === undefined || prefix === null || prefix === '') {
    return { dirs: [...FIXED_DIRS], matchPrefix: '' }
  }
  if (typeof prefix !== 'string') throw new Error('CloudBackend: prefix must be a string')
  if (CONTROL_CHAR_RE.test(prefix) || prefix.includes('\\')) {
    throw new Error(`CloudBackend: invalid prefix ${prefix}`)
  }
  const clean = prefix.replace(/^\/+/, '')
  if (!clean) return { dirs: [...FIXED_DIRS], matchPrefix: '' }
  const trimmedTrailing = clean.replace(/\/+$/, '')
  const segs = trimmedTrailing.split('/')
  if (segs.length > 2 || segs.some(s => !s || s === '.' || s === '..')) {
    throw new Error(`CloudBackend: invalid prefix ${prefix}`)
  }
  const [dir] = segs
  if (!FIXED_DIR_SET.has(dir)) {
    throw new Error(`CloudBackend: unsupported Google Drive prefix "${dir}"`)
  }
  return { dirs: [dir], matchPrefix: clean }
}

function buildMultipartRelatedBody(metadata, contentType, bodyBytes) {
  const boundary = `----ws_gdrive_${randomTokenHex(12)}`
  const metaJson = JSON.stringify(metadata)
  const headPart = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
  )
  const tailPart = enc.encode(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(headPart.byteLength + bodyBytes.byteLength + tailPart.byteLength)
  body.set(headPart, 0)
  body.set(bodyBytes, headPart.byteLength)
  body.set(tailPart, headPart.byteLength + bodyBytes.byteLength)
  return {
    contentTypeHeader: `multipart/related; boundary=${boundary}`,
    body,
  }
}

/**
 * Fetch the authenticated Google user's Drive `about` profile (`permissionId`, `emailAddress`, `displayName`).
 */
export async function fetchGDriveUserProfile(accessToken, fetchImpl = fetch) {
  const clean = String(accessToken ?? '').trim()
  if (!clean) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '缺少 Google Drive 访问令牌。', 401)
  }
  const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(permissionId,emailAddress,displayName)')}`
  let res
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${clean}` },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (err) {
    throw toNetworkCloudError(err)
  }
  if (!res.ok) await throwDriveHttpError(res)
  const data = await readBodyJson(res)
  const user = data?.user
  const accountSub = String(user?.permissionId || user?.emailAddress || '').trim()
  if (!accountSub) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '无法识别 Google Drive 账号身份。', 401)
  }
  return {
    accountSub,
    emailAddress: String(user?.emailAddress ?? '').trim(),
    displayName: String(user?.displayName ?? '').trim(),
  }
}

/**
 * Create a Google Drive `CloudBackend` constrained to `drive.file` and 3 fixed folders (`snapshots`, `blobs`, `sync`).
 */
export async function createGDriveBackend(
  { getAccessToken, rootFolderName = DEFAULT_ROOT_FOLDER } = {},
  fetchImpl = fetch,
) {
  if (typeof getAccessToken !== 'function') {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'createGDriveBackend: 需要提供 getAccessToken 回调。', 400)
  }
  const cleanRootName = String(rootFolderName ?? DEFAULT_ROOT_FOLDER).trim() || DEFAULT_ROOT_FOLDER

  let currentToken = ''
  let refreshPromise = null

  async function resolveToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && currentToken) return currentToken
    if (!refreshPromise) {
      refreshPromise = Promise.resolve(getAccessToken({ forceRefresh }))
        .then(res => {
          const tok = typeof res === 'string' ? res.trim() : String(res?.accessToken ?? '').trim()
          if (!tok) {
            throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 访问令牌为空，请重新授权。', 401)
          }
          currentToken = tok
          return tok
        })
        .catch(err => {
          if (err instanceof CloudError || err?.code === 'HOST_PERMISSION_REQUIRED') throw err
          throw new CloudError(
            CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
            err?.message || '获取 Google Drive 访问令牌失败，请重新授权。',
            err?.status || 401,
          )
        })
        .finally(() => {
          refreshPromise = null
        })
    }
    return refreshPromise
  }

  async function requestDrive(
    url,
    init = {},
    { retryAuth = true, timeoutMs = DEFAULT_TIMEOUT_MS, skipAuth = false, redirect = 'error' } = {},
  ) {
    const sendOnce = async forceRefresh => {
      const headers = new Headers(init.headers || {})
      if (!skipAuth) {
        const token = await resolveToken({ forceRefresh })
        headers.set('authorization', `Bearer ${token}`)
      }
      try {
        return await fetchImpl(url, {
          ...init,
          headers,
          signal: init.signal ?? AbortSignal.timeout(timeoutMs),
          redirect: init.redirect ?? redirect,
        })
      } catch (err) {
        throw toNetworkCloudError(err)
      }
    }

    let res = await sendOnce(false)
    if (res.status === 401 && retryAuth && !skipAuth) {
      await res.body?.cancel().catch(() => {})
      res = await sendOnce(true)
    }
    return res
  }

  async function fetchAbout() {
    const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(permissionId,emailAddress,displayName)')}`
    const res = await requestDrive(url, { method: 'GET' })
    if (!res.ok) await throwDriveHttpError(res)
    const data = await readBodyJson(res)
    const user = data?.user
    const accountSub = String(user?.permissionId || user?.emailAddress || '').trim()
    if (!accountSub) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '无法读取 Google Drive 用户标识。', 401)
    }
    return {
      accountSub,
      emailAddress: String(user?.emailAddress ?? '').trim(),
      displayName: String(user?.displayName ?? '').trim(),
    }
  }

  async function listDriveQuery(q, fields) {
    const out = []
    const seenTokens = new Set()
    let pageToken = null

    while (true) {
      const params = new URLSearchParams({
        q,
        pageSize: '1000',
        spaces: 'drive',
        orderBy: 'createdTime',
        fields: `nextPageToken,files(${fields})`,
      })
      if (pageToken) params.set('pageToken', pageToken)

      const res = await requestDrive(`${DRIVE_API_BASE}/files?${params.toString()}`, { method: 'GET' })
      if (!res.ok) await throwDriveHttpError(res)
      const data = await readBodyJson(res)
      if (Array.isArray(data?.files)) {
        out.push(...data.files)
      }
      const next = data?.nextPageToken ? String(data.nextPageToken) : ''
      if (!next) break
      if (seenTokens.has(next)) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'Google Drive 分页游标重复，中止列表读取。', 502)
      }
      seenTokens.add(next)
      pageToken = next
    }
    return out
  }

  async function ensureFolder(name, parentId) {
    const q = `name = '${escapeDriveQuery(name)}' and mimeType = '${FOLDER_MIME}' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`
    const existing = sortOldestFirst(await listDriveQuery(q, FOLDER_FIELDS))
    if (existing.length > 0) return existing[0]

    const createRes = await requestDrive(`${DRIVE_API_BASE}/files?fields=${encodeURIComponent(FOLDER_FIELDS)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        name,
        mimeType: FOLDER_MIME,
        parents: [parentId],
      }),
    })
    if (!createRes.ok) await throwDriveHttpError(createRes)
    const created = await readBodyJson(createRes)

    // Post-create deterministic winner selection in case concurrent first init raced.
    const after = sortOldestFirst(await listDriveQuery(q, FOLDER_FIELDS))
    if (after.length > 0) return after[0]
    return created
  }

  async function listFilesByNameInFolder(folderId, name) {
    const q = `name = '${escapeDriveQuery(name)}' and mimeType != '${FOLDER_MIME}' and '${escapeDriveQuery(folderId)}' in parents and trashed = false`
    return sortOldestFirst(await listDriveQuery(q, FILE_FIELDS))
  }

  async function deleteFileById(fileId) {
    const res = await requestDrive(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' })
    if (res.status === 204 || res.status === 200 || res.status === 404) {
      await res.body?.cancel().catch(() => {})
      return
    }
    await throwDriveHttpError(res)
  }

  async function fetchFileMetadataWithEtag(fileId) {
    const res = await requestDrive(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`,
      { method: 'GET' },
    )
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {})
      return null
    }
    if (!res.ok) await throwDriveHttpError(res)
    const httpEtag = res.headers.get('etag') || ''
    const file = await readBodyJson(res)
    if (!file || file.trashed) return null
    return { file, httpEtag }
  }

  async function verifyPostUpdateSyncEtag(fileId, newTag, key) {
    const res = await requestDrive(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent('id,headRevisionId,version,appProperties')}`,
      { method: 'GET' },
    )
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {})
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Google Drive 并发写入冲突（${key}）。`, 412)
    }
    if (!res.ok) await throwDriveHttpError(res)
    const verified = await readBodyJson(res)
    if (!verified || verified.appProperties?.syncEtag !== newTag) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Google Drive 并发写入冲突（${key}）。`, 412)
    }
    return verified
  }

  async function verifyFolderAccessible(folderId, label) {
    const res = await requestDrive(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=${encodeURIComponent('id,name,mimeType,trashed')}`,
      { method: 'GET' },
    )
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {})
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, `Google Drive 同步目录 ${label} 不存在或已被移除。`, 404)
    }
    if (!res.ok) await throwDriveHttpError(res)
    const meta = await readBodyJson(res)
    if (!meta || meta.trashed || meta.mimeType !== FOLDER_MIME) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, `Google Drive 同步目录 ${label} 状态异常。`, 404)
    }
    return meta
  }

  async function reconcilePostCreate({ created, folderId, name, isConditionalCreate }) {
    const after = await listFilesByNameInFolder(folderId, name)
    if (after.length <= 1) return created
    const winner = after[0]
    if (created?.id && created.id !== winner.id) {
      await deleteFileById(created.id).catch(() => {})
      if (isConditionalCreate) {
        throw new CloudError(
          CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
          `Google Drive 并发创建冲突：${name} 已被其他设备抢先创建。`,
          412,
        )
      }
      return winner
    }
    return created
  }

  async function prepareConditionalTarget({ folderId, name, opts }) {
    const hasIfNoneMatch = opts?.ifNoneMatch === '*'
    const hasIfMatch = opts?.ifMatch !== undefined && opts?.ifMatch !== null
    const matches = await listFilesByNameInFolder(folderId, name)

    if (hasIfNoneMatch) {
      if (matches.length > 0) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Object already exists: ${name}`, 412)
      }
      return { mode: 'create', isConditionalCreate: true, target: null, httpEtag: '' }
    }

    if (hasIfMatch) {
      if (matches.length === 0) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `ETag mismatch (missing): ${name}`, 412)
      }
      const canonical = matches[0]
      const current = await fetchFileMetadataWithEtag(canonical.id)
      if (!current) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `ETag mismatch (missing): ${name}`, 412)
      }
      const currentEtag = computeDriveEtag(current.file)
      if (currentEtag !== opts.ifMatch) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `ETag mismatch for ${name}`, 412)
      }
      return { mode: 'update', isConditionalCreate: false, target: current.file, httpEtag: current.httpEtag }
    }

    if (matches.length > 0) {
      return { mode: 'update', isConditionalCreate: false, target: matches[0], httpEtag: '' }
    }
    return { mode: 'create', isConditionalCreate: false, target: null, httpEtag: '' }
  }

  const about = await fetchAbout()
  const rootFolder = await ensureFolder(cleanRootName, 'root')
  const folderIds = {}
  for (const dir of FIXED_DIRS) {
    const child = await ensureFolder(dir, rootFolder.id)
    folderIds[dir] = child.id
  }

  const identity = `gdrive:${about.accountSub}:${rootFolder.id}`

  const backend = {
    kind: 'gdrive',
    identity,
    rootFolderId: rootFolder.id,

    async test() {
      const latestAbout = await fetchAbout()
      await verifyFolderAccessible(rootFolder.id, cleanRootName)
      for (const dir of FIXED_DIRS) {
        await verifyFolderAccessible(folderIds[dir], `${cleanRootName}/${dir}`)
      }
      return { ok: true, detail: latestAbout.emailAddress || latestAbout.accountSub }
    },

    async list(prefix = '') {
      const { dirs, matchPrefix } = parseListPrefix(prefix)
      const items = []

      for (const dir of dirs) {
        const folderId = folderIds[dir]
        const q = `mimeType != '${FOLDER_MIME}' and '${escapeDriveQuery(folderId)}' in parents and trashed = false`
        const rawFiles = sortOldestFirst(await listDriveQuery(q, FILE_FIELDS))
        const canonicalByName = new Map()
        for (const file of rawFiles) {
          if (!file?.name || canonicalByName.has(file.name)) continue
          canonicalByName.set(file.name, file)
        }
        for (const file of canonicalByName.values()) {
          const key = `${dir}/${file.name}`
          if (matchPrefix && !key.startsWith(matchPrefix)) continue
          const sizeNum = Number(file.size ?? 0)
          const etag = computeDriveEtag(file)
          const metadata = extractUserMetadata(file.appProperties)
          items.push({
            key,
            size: Number.isFinite(sizeNum) ? sizeNum : 0,
            ...(etag ? { etag } : {}),
            ...(file.modifiedTime ? { updatedAt: file.modifiedTime } : {}),
            ...(metadata ? { metadata } : {}),
          })
        }
      }

      items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      return items
    },

    async get(key, opts = {}) {
      const { dir, name } = parseLogicalKey(key)
      const folderId = folderIds[dir]
      const matches = await listFilesByNameInFolder(folderId, name)
      if (matches.length === 0) return null
      const file = matches[0]
      const timeoutMs = Number.isFinite(opts?.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : GET_TIMEOUT_MS
      const res = await requestDrive(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`,
        { method: 'GET' },
        { timeoutMs },
      )
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {})
        return null
      }
      if (!res.ok) await throwDriveHttpError(res)
      const bytes = await readBodyBytes(res)
      const etag = computeDriveEtag(file)
      const metadata = extractUserMetadata(file.appProperties)
      return {
        bytes,
        ...(etag ? { etag } : {}),
        ...(file.modifiedTime ? { updatedAt: file.modifiedTime } : {}),
        ...(metadata ? { metadata } : {}),
      }
    },

    async put(key, bytes, opts = {}) {
      const { dir, name } = parseLogicalKey(key)
      const folderId = folderIds[dir]
      const bodyBytes = toBytes(bytes)
      const contentType = opts.contentType || 'application/octet-stream'
      const newTag = randomTokenHex(12)
      const appProperties = buildAppProperties(opts.metadata, newTag)
      const hasIfMatch = opts.ifMatch !== undefined && opts.ifMatch !== null

      const prep = await prepareConditionalTarget({ folderId, name, opts })
      const timeoutMs = Number.isFinite(opts?.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : PUT_TIMEOUT_MS

      if (prep.mode === 'create') {
        const { contentTypeHeader, body } = buildMultipartRelatedBody(
          { name, parents: [folderId], appProperties },
          contentType,
          bodyBytes,
        )
        const res = await requestDrive(
          `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
          {
            method: 'POST',
            headers: { 'content-type': contentTypeHeader },
            body,
          },
          { timeoutMs },
        )
        if (!res.ok) await throwDriveHttpError(res)
        const created = await readBodyJson(res)
        const canonical = await reconcilePostCreate({
          created,
          folderId,
          name,
          isConditionalCreate: prep.isConditionalCreate,
        })
        return { etag: computeDriveEtag(canonical) }
      }

      const headers = {}
      const { contentTypeHeader, body } = buildMultipartRelatedBody({ appProperties }, contentType, bodyBytes)
      headers['content-type'] = contentTypeHeader
      if (hasIfMatch && prep.httpEtag) {
        headers['if-match'] = prep.httpEtag
      }

      const res = await requestDrive(
        `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(prep.target.id)}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
        { method: 'PATCH', headers, body },
        { timeoutMs },
      )
      if (!res.ok) await throwDriveHttpError(res)
      const updated = await readBodyJson(res)
      if (hasIfMatch) {
        if (updated?.appProperties?.syncEtag !== newTag) {
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Google Drive 并发写入冲突（${key}）。`, 412)
        }
        const verified = await verifyPostUpdateSyncEtag(prep.target.id, newTag, key)
        return { etag: computeDriveEtag({ ...updated, ...verified }) }
      }
      return { etag: computeDriveEtag(updated) }
    },

    async putMultipart(key, bytes, opts = {}) {
      const { dir, name } = parseLogicalKey(key)
      const folderId = folderIds[dir]
      const bodyBytes = toBytes(bytes)
      const partSize = opts.partSize ?? DEFAULT_PART_SIZE
      if (!Number.isFinite(partSize) || partSize < 1) {
        throw new Error(`Invalid multipart partSize: ${partSize}`)
      }
      const total = bodyBytes.byteLength
      if (total > partSize && partSize % GDRIVE_RESUMABLE_CHUNK_GRANULARITY !== 0) {
        throw new Error(
          `Invalid Google Drive putMultipart partSize (${partSize}): multi-chunk uploads require a multiple of ${GDRIVE_RESUMABLE_CHUNK_GRANULARITY} bytes (256 KiB)`,
        )
      }
      if (total === 0) {
        const res = await backend.put(key, bodyBytes, opts)
        opts.onProgress?.(0, 0)
        return res
      }

      const contentType = opts.contentType || 'application/octet-stream'
      const newTag = randomTokenHex(12)
      const appProperties = buildAppProperties(opts.metadata, newTag)
      const hasIfMatch = opts.ifMatch !== undefined && opts.ifMatch !== null

      const prep = await prepareConditionalTarget({ folderId, name, opts })

      const initHeaders = {
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-type': contentType,
        'x-upload-content-length': String(total),
      }
      if (prep.mode === 'update' && hasIfMatch && prep.httpEtag) {
        initHeaders['if-match'] = prep.httpEtag
      }

      const initUrl = prep.mode === 'create'
        ? `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`
        : `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(prep.target.id)}?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`
      const initBody = prep.mode === 'create'
        ? JSON.stringify({ name, parents: [folderId], appProperties })
        : JSON.stringify({ appProperties })

      const initRes = await requestDrive(initUrl, {
        method: prep.mode === 'create' ? 'POST' : 'PATCH',
        headers: initHeaders,
        body: initBody,
      })
      if (!initRes.ok) await throwDriveHttpError(initRes)
      const rawLocation = initRes.headers.get('location')
      await initRes.body?.cancel().catch(() => {})
      if (!rawLocation) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'Google Drive 未返回 Resumable Upload 会话地址。', 502)
      }
      let sessionUri
      try {
        const parsedSession = new URL(rawLocation, initUrl)
        if (parsedSession.protocol !== 'https:' && parsedSession.protocol !== 'http:') {
          throw new Error('Invalid scheme')
        }
        sessionUri = parsedSession.toString()
      } catch {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'Google Drive 返回了无效的 Resumable Upload 会话地址。', 502)
      }

      let finalFile = null
      for (let offset = 0; offset < total;) {
        const end = Math.min(offset + partSize, total)
        const chunk = bodyBytes.subarray(offset, end)
        const chunkRes = await requestDrive(
          sessionUri,
          {
            method: 'PUT',
            headers: {
              'content-type': contentType,
              'content-range': `bytes ${offset}-${end - 1}/${total}`,
            },
            body: chunk,
          },
          { skipAuth: true, retryAuth: false, timeoutMs: PART_TIMEOUT_MS, redirect: 'manual' },
        )

        if (chunkRes.type === 'opaqueredirect' || chunkRes.status === 0) {
          await chunkRes.body?.cancel().catch(() => {})
          throw new CloudError(
            CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
            'Google Drive Resumable Upload 收到未预期的重定向（opaqueredirect / HTTP 0），无法读取分片上传进度。',
            502,
          )
        }

        if (chunkRes.status === 308) {
          const rangeHeader = chunkRes.headers.get('range') || ''
          const rangeMatch = /^bytes=0-(\d+)$/i.exec(rangeHeader.trim())
          const nextLocHeader = chunkRes.headers.get('location')
          await chunkRes.body?.cancel().catch(() => {})
          if (!rangeMatch) {
            throw new CloudError(
              CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
              'Google Drive Resumable Upload 308 响应缺少有效的 Range 头。',
              502,
            )
          }
          const ackEnd = Number(rangeMatch[1])
          const nextOffset = ackEnd + 1
          if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset || nextOffset > end || nextOffset >= total) {
            throw new CloudError(
              CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
              `Google Drive Resumable Upload 308 Range 异常：${rangeHeader}`,
              502,
            )
          }
          if (nextLocHeader) {
            try {
              const parsedNext = new URL(nextLocHeader, sessionUri)
              if (parsedNext.protocol === 'https:' || parsedNext.protocol === 'http:') {
                sessionUri = parsedNext.toString()
              }
            } catch {
              // ignore invalid location header and keep current sessionUri
            }
          }
          offset = nextOffset
          opts.onProgress?.(offset, total)
          continue
        }

        if (chunkRes.ok) {
          finalFile = await readBodyJson(chunkRes)
          offset = total
          opts.onProgress?.(total, total)
          break
        }

        await throwDriveHttpError(chunkRes)
      }

      if (prep.mode === 'create') {
        const canonical = await reconcilePostCreate({
          created: finalFile,
          folderId,
          name,
          isConditionalCreate: prep.isConditionalCreate,
        })
        return { etag: computeDriveEtag(canonical) }
      }

      if (hasIfMatch) {
        if (finalFile?.appProperties?.syncEtag !== newTag) {
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, `Google Drive 并发写入冲突（${key}）。`, 412)
        }
        const verified = await verifyPostUpdateSyncEtag(prep.target.id, newTag, key)
        return { etag: computeDriveEtag({ ...finalFile, ...verified }) }
      }
      return { etag: computeDriveEtag(finalFile) }
    },

    async delete(key) {
      const { dir, name } = parseLogicalKey(key)
      const folderId = folderIds[dir]
      const matches = await listFilesByNameInFolder(folderId, name)
      for (const file of matches) {
        await deleteFileById(file.id)
      }
    },
  }

  return backend
}

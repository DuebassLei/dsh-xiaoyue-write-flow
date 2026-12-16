// ChatGPT 订阅（Codex OAuth PKCE）授权、本地独立凭证存储与单飞令牌刷新。
// 凭证独立存放在 <dataDir>/chatgpt-sub-auth.json（0600），登录/退出/刷新均不触碰 settings.json，
// 也不共享外部工具的刷新令牌，避免 OpenAI refresh_token 轮换导致跨工具互相失效。
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { CHATGPT_SUB_MODEL } from './cover-options.js'
import { writeJsonAtomic } from './fs-json.js'
import { withFileLock } from './store.js'

export const CODEX_AUTH = 'https://auth.openai.com/oauth/authorize'
export const CODEX_TOKEN = 'https://auth.openai.com/oauth/token'
export const CODEX_SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke'
export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
export const CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback'
export const CODEX_IMAGE_URL = 'https://chatgpt.com/backend-api/codex/images/generations'
export const CODEX_IMAGE_EDIT_URL = 'https://chatgpt.com/backend-api/codex/images/edits'
export const CODEX_IMAGE_MODEL = CHATGPT_SUB_MODEL
export const CHATGPT_SUB_AUTH_FILE = 'chatgpt-sub-auth.json'

const TOKEN_TIMEOUT_MS = 25_000
const REFRESH_LOCK_TIMEOUT_MS = 30_000
const REFRESH_LOCK_STALE_MS = 35_000
const AUTH_LOCK_OPTIONS = { timeoutMs: REFRESH_LOCK_TIMEOUT_MS, staleMs: REFRESH_LOCK_STALE_MS }
const REFRESH_SKEW_MS = 60_000
const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60 * 1000
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

const OK_HTML = '<!doctype html><meta charset="utf-8"><title>小钥写作工作流</title><p lang="zh-CN">ChatGPT 订阅登录成功，可以关闭此页返回设置。</p><p lang="en">ChatGPT Subscription sign-in successful. You can close this page and return to settings.</p>'
const ERR_HTML = '<!doctype html><meta charset="utf-8"><title>小钥写作工作流</title><p lang="zh-CN">ChatGPT 订阅登录失败，请返回设置重试。</p><p lang="en">ChatGPT Subscription sign-in failed. Return to settings and try again.</p><p lang="zh-CN">需要代理时，请在重新登录前开启代理软件的 TUN（虚拟网卡）模式。普通系统代理可能无法覆盖后端请求，导致网页授权后登录失败。</p><p lang="en">If you need a proxy, enable TUN (virtual network adapter) mode before trying again. A system proxy alone may not cover backend requests, causing sign-in to fail after browser authorization.</p>'

const refreshLocks = new Map()
let activeLoopback = null
let loopbackOp = Promise.resolve()

function serializeLoopback(fn) {
  const run = loopbackOp.then(fn, fn)
  loopbackOp = run.then(() => {}, () => {})
  return run
}

function asString(value) {
  return value === null || value === undefined ? '' : String(value)
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)
}

export function createPkce() {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest().toString('base64url')
  const state = randomBytes(16).toString('base64url')
  return { verifier, challenge, state }
}

export function buildCodexAuthorizeUrl(pkce, { redirectUri = CODEX_REDIRECT_URI, clientId = CODEX_CLIENT_ID } = {}) {
  const url = new URL(CODEX_AUTH)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('code_challenge', pkce.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', pkce.state)
  url.searchParams.set('scope', CODEX_SCOPE)
  url.searchParams.set('id_token_add_organizations', 'true')
  url.searchParams.set('codex_cli_simplified_flow', 'true')
  url.searchParams.set('originator', 'codex_cli_rs')
  return url.toString()
}

export function decodeJwtPayload(token) {
  const parts = String(token ?? '').split('.')
  if (parts.length < 2) return null
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function extractChatGPTAccountId(token) {
  const payload = decodeJwtPayload(token)
  if (!payload) return ''
  if (typeof payload.chatgpt_account_id === 'string' && payload.chatgpt_account_id) return payload.chatgpt_account_id
  const nested = payload['https://api.openai.com/auth']
  if (nested && typeof nested === 'object' && typeof nested.chatgpt_account_id === 'string' && nested.chatgpt_account_id) {
    return nested.chatgpt_account_id
  }
  const orgs = payload.organizations
  if (Array.isArray(orgs) && orgs[0] && typeof orgs[0] === 'object' && typeof orgs[0].id === 'string') {
    return orgs[0].id
  }
  return ''
}

export function extractEmailFromToken(token) {
  const payload = decodeJwtPayload(token)
  if (!payload) return ''
  if (typeof payload.email === 'string' && payload.email) return payload.email
  if (typeof payload.preferred_username === 'string' && payload.preferred_username) return payload.preferred_username
  return ''
}

export function redactChatGPTSubSecrets(text, blob = null, extraSecrets = []) {
  if (typeof text !== 'string') return ''
  let out = text.replace(/\s+/g, ' ').trim()
  const secrets = [
    blob?.accessToken,
    blob?.refreshToken,
    blob?.accountId,
    blob?.email,
    ...extraSecrets,
  ].filter(v => typeof v === 'string' && v.length > 0)
  for (const secret of secrets) {
    out = out.split(secret).join('[已隐藏]')
  }
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
}

export function codexIdentityHeaders(blob) {
  return {
    authorization: `Bearer ${blob.accessToken}`,
    'chatgpt-account-id': blob.accountId,
    originator: 'codex_cli_rs',
    'content-type': 'application/json',
    accept: 'application/json',
  }
}

function normalizeBlob(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const accessToken = asString(obj.accessToken).trim()
  const refreshToken = asString(obj.refreshToken).trim()
  if (!accessToken && !refreshToken) return null
  return {
    accessToken,
    refreshToken,
    expiresAt: Number(obj.expiresAt) || 0,
    label: asString(obj.label).trim(),
    email: asString(obj.email).trim(),
    accountId: asString(obj.accountId).trim(),
  }
}

function authFile(root) {
  return join(root, CHATGPT_SUB_AUTH_FILE)
}

async function parseAuthFile(file) {
  try {
    return normalizeBlob(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return null
  }
}

export async function readChatGPTSubBlob(root) {
  if (!root) return null
  const file = authFile(root)
  const main = await parseAuthFile(file)
  if (main) return main
  return parseAuthFile(`${file}.bak`)
}

export async function readChatGPTSubStatus(root) {
  const blob = await readChatGPTSubBlob(root)
  if (!blob) return { loggedIn: false, email: '' }
  return { loggedIn: true, email: blob.email || blob.label || '' }
}

export async function saveChatGPTSubBlob(root, blob) {
  const normalized = normalizeBlob(blob)
  if (!normalized) throw new Error('无效的 ChatGPT 订阅授权凭证。')
  const file = authFile(root)
  await mkdir(root, { recursive: true, mode: 0o700 })
  return withFileLock(`${file}.lock`, async () => {
    await writeJsonAtomic(file, normalized)
    return normalized
  }, AUTH_LOCK_OPTIONS)
}

export async function logoutChatGPTSub(root) {
  if (!root) return
  const file = authFile(root)
  await mkdir(root, { recursive: true, mode: 0o700 }).catch(() => {})
  await withFileLock(`${file}.lock`, async () => {
    await Promise.all([
      rm(file, { force: true }),
      rm(`${file}.bak`, { force: true }),
    ])
  }, AUTH_LOCK_OPTIONS)
}

async function formTokenRequest(url, params, fetchImpl = fetch, redactBlob = null) {
  const res = await fetchImpl(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const secrets = Object.entries(params).flatMap(([key, value]) =>
      (['access_token', 'refresh_token', 'id_token', 'code', 'code_verifier', 'client_secret'].includes(key) ? [value] : []))
    const detail = redactChatGPTSubSecrets(text, redactBlob, secrets).slice(0, 200)
    throw Object.assign(
      new Error(`ChatGPT 订阅令牌请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}`),
      { status: res.status === 401 || res.status === 400 ? 401 : 502 },
    )
  }
  const parsed = await res.json().catch(() => null)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

function tokenBlobFromOAuth(json) {
  const accessToken = typeof json.access_token === 'string' ? json.access_token : ''
  const refreshToken = typeof json.refresh_token === 'string' ? json.refresh_token : ''
  const idToken = typeof json.id_token === 'string' ? json.id_token : ''
  const email = extractEmailFromToken(idToken) || extractEmailFromToken(accessToken)
  const accountId = extractChatGPTAccountId(idToken) || extractChatGPTAccountId(accessToken)
  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    email,
    label: email || 'ChatGPT',
    accountId,
  }
}

async function exchangeCodexCode(pkce, code, redirectUri, fetchImpl = fetch) {
  const json = await formTokenRequest(CODEX_TOKEN, {
    grant_type: 'authorization_code',
    client_id: CODEX_CLIENT_ID,
    code,
    redirect_uri: redirectUri,
    code_verifier: pkce.verifier,
  }, fetchImpl)
  return normalizeBlob(tokenBlobFromOAuth(json))
}

async function refreshCodexBlob(blob, fetchImpl = fetch) {
  const json = await formTokenRequest(CODEX_TOKEN, {
    grant_type: 'refresh_token',
    client_id: CODEX_CLIENT_ID,
    refresh_token: blob.refreshToken,
  }, fetchImpl, blob)
  const next = tokenBlobFromOAuth(json)
  if (!next.accessToken) return null
  return normalizeBlob({
    accessToken: next.accessToken,
    refreshToken: next.refreshToken || blob.refreshToken,
    expiresAt: next.expiresAt,
    email: blob.email || next.email,
    label: blob.label || next.label,
    accountId: blob.accountId || next.accountId,
  })
}

async function closeActiveLoopback() {
  const current = activeLoopback
  activeLoopback = null
  if (!current) return
  await current.close()
}

export async function disposeChatGPTSubLogin() {
  return serializeLoopback(() => closeActiveLoopback())
}

export async function beginChatGPTSubLogin(root, {
  fetchImpl = fetch,
  redirectUri = CODEX_REDIRECT_URI,
  timeoutMs = DEFAULT_LOGIN_TIMEOUT_MS,
} = {}) {
  return serializeLoopback(async () => {
    const parsed = new URL(redirectUri)
    if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      throw Object.assign(new Error('回环回调地址必须使用 localhost 或 127.0.0.1。'), { status: 400 })
    }
    const requestedPort = parsed.port === '' ? 80 : Number(parsed.port)
    const callbackPath = parsed.pathname || '/auth/callback'

    // 同进程重复点击登录时先串行关闭旧监听，避免并发竞态或自触发 EADDRINUSE。
    await closeActiveLoopback()

    const pkce = createPkce()
    let settled = false
    let resolveDone
    const done = new Promise(resolve => { resolveDone = resolve })
    let timer = null
    let effectiveRedirectUri = redirectUri

    const closeServer = server => new Promise(resolve => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      try {
        server.close(() => resolve())
        server.closeAllConnections?.()
      } catch {
        resolve()
      }
    })

    const server = http.createServer((req, res) => {
      const remote = req.socket?.remoteAddress ?? ''
      if (!LOOPBACK_ADDRESSES.has(remote)) {
        res.writeHead(403)
        res.end()
        return
      }
      let reqUrl
      try {
        reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${server.address()?.port ?? requestedPort}`)
      } catch {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Bad Request')
        return
      }
      if (!reqUrl.pathname.startsWith(callbackPath)) {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
        res.end(ERR_HTML)
        return
      }
      if (settled) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(ERR_HTML)
        return
      }
      settled = true
      const code = reqUrl.searchParams.get('code') ?? ''
      const state = reqUrl.searchParams.get('state') ?? ''

      ;(async () => {
        if (!code || state !== pkce.state) {
          throw new Error('invalid state or missing code')
        }
        const blob = await exchangeCodexCode(pkce, code, effectiveRedirectUri, fetchImpl)
        if (!blob) throw new Error('empty token response')
        await saveChatGPTSubBlob(root, blob)
        const emailPart = blob.email ? `（${escapeHtml(blob.email)}）` : ''
        const enEmailPart = blob.email ? ` (${escapeHtml(blob.email)})` : ''
        return `<!doctype html><meta charset="utf-8"><title>小钥写作工作流</title><p lang="zh-CN">ChatGPT 订阅登录成功${emailPart}，可以关闭此页返回设置。</p><p lang="en">ChatGPT Subscription sign-in successful${enEmailPart}. You can close this page and return to settings.</p>`
      })()
        .then(html => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          res.end(html || OK_HTML)
        })
        .catch(() => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          res.end(ERR_HTML)
        })
        .finally(async () => {
          if (activeLoopback?.server === server) activeLoopback = null
          await closeServer(server)
          resolveDone()
        })
    })

    await new Promise((resolveListen, rejectListen) => {
      const onError = err => {
        server.off('listening', onListening)
        if (err?.code === 'EADDRINUSE') {
          rejectListen(Object.assign(
            new Error(`端口 ${requestedPort} 已被其他登录流程占用，请关闭正在进行的授权窗口或稍后重试。`),
            { status: 409, code: 'OAUTH_PORT_BUSY' },
          ))
          return
        }
        rejectListen(Object.assign(new Error(`启动本地授权回调服务失败：${err?.message || '未知错误'}`), { status: 502 }))
      }
      const onListening = () => {
        server.off('error', onError)
        resolveListen()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(requestedPort)
    })

    const boundPort = server.address().port
    if (requestedPort === 0) {
      const updated = new URL(redirectUri)
      updated.port = String(boundPort)
      effectiveRedirectUri = updated.toString()
    }

    timer = setTimeout(() => {
      if (settled) return
      settled = true
      if (activeLoopback?.server === server) activeLoopback = null
      void closeServer(server).then(() => resolveDone())
    }, timeoutMs)
    timer.unref?.()

    activeLoopback = {
      server,
      close: async () => {
        if (!settled) settled = true
        await closeServer(server)
        resolveDone()
      },
    }

    const url = buildCodexAuthorizeUrl(pkce, { redirectUri: effectiveRedirectUri })
    return { url, port: boundPort, done }
  })
}

export async function ensureFreshChatGPTSubAuth(root, {
  forceRefresh = false,
  failedAccessToken = '',
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const isFresh = blob => Boolean(blob.accessToken) && blob.expiresAt !== 0 && blob.expiresAt - REFRESH_SKEW_MS > now()
  const alreadyRotated = blob => Boolean(
    forceRefresh && failedAccessToken && blob.accessToken && blob.accessToken !== failedAccessToken && (blob.expiresAt === 0 || blob.expiresAt - REFRESH_SKEW_MS > now()),
  )
  const initial = await readChatGPTSubBlob(root)
  if (!initial) {
    throw Object.assign(new Error('请先在设置中登录 ChatGPT 订阅账号。'), { status: 400 })
  }
  if (!initial.refreshToken) return initial
  if ((!forceRefresh && isFresh(initial)) || alreadyRotated(initial)) {
    return initial
  }

  const key = resolve(root)
  const inflight = refreshLocks.get(key)
  if (inflight) return inflight

  const file = authFile(root)
  const task = (async () => {
    await mkdir(root, { recursive: true, mode: 0o700 })
    return withFileLock(`${file}.lock`, async () => {
      const latest = await readChatGPTSubBlob(root)
      if (!latest) {
        throw Object.assign(new Error('请先在设置中登录 ChatGPT 订阅账号。'), { status: 400 })
      }
      if (!latest.refreshToken) return latest
      if ((!forceRefresh && isFresh(latest)) || alreadyRotated(latest)) {
        return latest
      }
      let next
      try {
        next = await refreshCodexBlob(latest, fetchImpl)
      } catch (err) {
        if (err?.status === 401) {
          throw Object.assign(
            new Error('ChatGPT 订阅授权已失效，请在「设置 → 生图模型」重新登录 ChatGPT 账号。'),
            { status: 401, nonRetryable: true, cause: err },
          )
        }
        throw err
      }
      if (!next) {
        throw Object.assign(
          new Error('ChatGPT 订阅授权已失效，请在「设置 → 生图模型」重新登录 ChatGPT 账号。'),
          { status: 401, nonRetryable: true },
        )
      }
      await writeJsonAtomic(file, next)
      return next
    }, AUTH_LOCK_OPTIONS)
  })().finally(() => {
    if (refreshLocks.get(key) === task) refreshLocks.delete(key)
  })

  refreshLocks.set(key, task)
  return task
}

export async function testChatGPTSubConnection(root) {
  const status = await readChatGPTSubStatus(root)
  if (!status.loggedIn) {
    throw Object.assign(new Error('请先在设置中登录 ChatGPT 订阅账号。'), { status: 400 })
  }
  return { ok: true, email: status.email }
}

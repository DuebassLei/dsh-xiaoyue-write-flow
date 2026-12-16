// Desktop Google Drive OAuth 2.0 PKCE loopback flow and token refresh.
// Node-only (uses node:http / node:fs / node:path); only runs on the DSH host.
import http from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { CLOUD_ERROR_CODES, CloudError } from './cloud-backend.js'
import {
  GDRIVE_AUTH_URL,
  GDRIVE_SCOPE,
  GDRIVE_TOKEN_URL,
  buildGDriveAuthUrl,
  createGDriveBackend,
  createPkcePair,
  exchangeGDriveCode,
  fetchGDriveUserProfile,
  refreshGDriveToken,
} from './cloud-gdrive.js'
import { writeFileAtomicReplace } from './fs-json.js'
import { withFileLock } from './store.js'

export {
  GDRIVE_AUTH_URL,
  GDRIVE_SCOPE,
  GDRIVE_TOKEN_URL,
  buildGDriveAuthUrl,
  createPkcePair,
  exchangeGDriveCode,
  fetchGDriveUserProfile,
  refreshGDriveToken,
}

export const OFFICIAL_GDRIVE_DESKTOP_CLIENT_ID = ''
export const OFFICIAL_GDRIVE_DESKTOP_CLIENT_SECRET = ''

const DEFAULT_REDIRECT_TIMEOUT_MS = 5 * 60 * 1000
const REFRESH_SKEW_MS = 60_000
const CONFIG_LOCK_OPTIONS = { timeoutMs: 30_000, staleMs: 35_000 }
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const CALLBACK_PATH = '/oauth2/callback'

const refreshLocks = new Map()
let activeLoopback = null
let loopbackOp = Promise.resolve()

function serializeLoopback(fn) {
  const run = loopbackOp.then(fn, fn)
  loopbackOp = run.then(() => {}, () => {})
  return run
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch
  ))
}

const ERR_HTML = message => (
  `<!doctype html><meta charset="utf-8"><title>小钥写作工作流 · Google Drive 授权</title>` +
  `<p lang="zh-CN">Google Drive 授权失败：${escapeHtml(message)}。请返回工作台重试。</p>` +
  `<p lang="en">Google Drive authorization failed: ${escapeHtml(message)}. Return to Xiaoyue Write Flow and try again.</p>`
)

const OK_HTML = email => {
  const zhPart = email ? `（${escapeHtml(email)}）` : ''
  const enPart = email ? ` (${escapeHtml(email)})` : ''
  return (
    `<!doctype html><meta charset="utf-8"><title>小钥写作工作流 · Google Drive 授权</title>` +
    `<p lang="zh-CN">Google Drive 授权成功${zhPart}，现在可以关闭此标签页并返回小钥写作工作流。</p>` +
    `<p lang="en">Google Drive connected${enPart}. You can close this tab and return to Xiaoyue Write Flow.</p>`
  )
}

/**
 * Resolve desktop Google OAuth Client credentials from optional user overrides or official env/constants.
 */
export function resolveDesktopGDriveClient({
  customClientId = '',
  customClientSecret = '',
  env = process.env,
} = {}) {
  const cleanCustomId = String(customClientId ?? '').trim()
  if (cleanCustomId) {
    return {
      mode: 'custom',
      clientId: cleanCustomId,
      clientSecret: String(customClientSecret ?? '').trim(),
    }
  }
  const officialId = String(env?.XIAOYUE_WRITE_FLOW_GDRIVE_CLIENT_ID ?? OFFICIAL_GDRIVE_DESKTOP_CLIENT_ID).trim()
  const officialSecret = String(env?.XIAOYUE_WRITE_FLOW_GDRIVE_CLIENT_SECRET ?? OFFICIAL_GDRIVE_DESKTOP_CLIENT_SECRET).trim()
  return {
    mode: 'official',
    clientId: officialId,
    clientSecret: officialSecret,
  }
}

async function closeActiveLoopback() {
  const current = activeLoopback
  activeLoopback = null
  if (!current) return
  await current.close()
}

/**
 * Close any pending desktop Google Drive loopback OAuth HTTP server.
 */
export async function disposeDesktopGDriveOAuth() {
  return serializeLoopback(() => closeActiveLoopback())
}

/**
 * Start a loopback HTTP OAuth 2.0 PKCE authorization flow on `http://127.0.0.1:<ephemeral_port>`.
 */
export async function startDesktopGDriveOAuth({
  clientId,
  clientSecret = '',
  redirectTimeoutMs = DEFAULT_REDIRECT_TIMEOUT_MS,
  rootFolderName = 'Xiaoyue Write Flow Sync',
  loginHint = '',
  fetchImpl = fetch,
  onSuccess = null,
} = {}) {
  const cleanClientId = String(clientId ?? '').trim()
  if (!cleanClientId) {
    throw Object.assign(
      new Error('当前构建未内置官方 Google OAuth Client ID，请展开「高级选项：自定义 OAuth Client ID」填写自建桌面客户端 ID。'),
      { status: 400 },
    )
  }
  const cleanSecret = String(clientSecret ?? '').trim()
  const timeoutMs = Number.isFinite(redirectTimeoutMs) && redirectTimeoutMs > 0
    ? redirectTimeoutMs
    : DEFAULT_REDIRECT_TIMEOUT_MS

  return serializeLoopback(async () => {
    await closeActiveLoopback()

    const pkce = await createPkcePair()
    let settled = false
    let resolveDone
    const waitForCompletion = new Promise(r => { resolveDone = r })
    let timer = null
    let effectiveRedirectUri = ''

    const closeServer = server => new Promise(r => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      try {
        server.close(() => r())
        server.closeAllConnections?.()
      } catch {
        r()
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
        reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${server.address()?.port ?? 80}`)
      } catch {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Bad Request')
        return
      }
      if (reqUrl.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
        res.end(ERR_HTML('未知回调路径'))
        return
      }
      if (settled) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(ERR_HTML('本次授权链接已处理或已过期'))
        return
      }
      settled = true

      const oauthError = reqUrl.searchParams.get('error') ?? ''
      const code = reqUrl.searchParams.get('code') ?? ''
      const state = reqUrl.searchParams.get('state') ?? ''

      let completionResult = { ok: false, error: '授权失败' }
      ;(async () => {
        if (oauthError) {
          throw new Error(`Google 拒绝或取消授权（${oauthError}）`)
        }
        if (!code || state !== pkce.state) {
          throw new Error('授权状态校验失败或缺少授权码')
        }
        const tokens = await exchangeGDriveCode({
          code,
          clientId: cleanClientId,
          clientSecret: cleanSecret,
          redirectUri: effectiveRedirectUri,
          codeVerifier: pkce.codeVerifier,
        }, fetchImpl)
        const profile = await fetchGDriveUserProfile(tokens.accessToken, fetchImpl)
        const backend = await createGDriveBackend({
          getAccessToken: async () => tokens.accessToken,
          rootFolderName,
        }, fetchImpl)
        const payload = {
          ...tokens,
          accountSub: profile.accountSub,
          accountEmail: profile.emailAddress,
          displayName: profile.displayName,
          rootFolderId: backend.rootFolderId,
          rootFolderName,
        }
        await onSuccess?.(payload)
        completionResult = { ok: true, ...payload }
        return OK_HTML(profile.emailAddress)
      })()
        .then(html => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          res.end(html)
        })
        .catch(err => {
          completionResult = { ok: false, error: err?.message || 'Google Drive 授权失败' }
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' })
          res.end(ERR_HTML(completionResult.error))
        })
        .finally(async () => {
          if (activeLoopback?.server === server) activeLoopback = null
          await closeServer(server)
          resolveDone(completionResult)
        })
    })

    await new Promise((resolveListen, rejectListen) => {
      const onError = err => {
        server.off('listening', onListening)
        rejectListen(Object.assign(
          new Error(`启动本地 Google 授权回调服务失败：${err?.message || '未知错误'}`),
          { status: 502 },
        ))
      }
      const onListening = () => {
        server.off('error', onError)
        resolveListen()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    })

    const boundPort = server.address().port
    effectiveRedirectUri = `http://127.0.0.1:${boundPort}${CALLBACK_PATH}`

    timer = setTimeout(() => {
      if (settled) return
      settled = true
      if (activeLoopback?.server === server) activeLoopback = null
      void closeServer(server).then(() => resolveDone({ ok: false, cancelled: false, error: 'Google Drive 授权等待超时，请重试。' }))
    }, timeoutMs)
    timer.unref?.()

    const close = async () => {
      const wasSettled = settled
      if (!settled) settled = true
      if (activeLoopback?.server === server) activeLoopback = null
      await closeServer(server)
      if (!wasSettled) {
        resolveDone({ ok: false, cancelled: true, error: '已取消 Google Drive 授权。' })
      }
    }

    activeLoopback = { server, close }

    const authUrl = buildGDriveAuthUrl({
      clientId: cleanClientId,
      redirectUri: effectiveRedirectUri,
      codeChallenge: pkce.codeChallenge,
      state: pkce.state,
      loginHint,
    })

    return {
      authUrl,
      redirectUri: effectiveRedirectUri,
      port: boundPort,
      waitForCompletion,
      close,
    }
  })
}

async function readSyncConfigDisk(configFile) {
  try {
    return JSON.parse(await readFile(configFile, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Single-flight Google Drive access token resolver and refresher for desktop hosts,
 * persisting refreshed tokens under `.sync-config.json.lock` (never `workspace-write`).
 */
export async function ensureDesktopGDriveAccessToken(
  root,
  { forceRefresh = false, fetchImpl = fetch, env = process.env, now = () => Date.now() } = {},
) {
  const resolvedRoot = resolve(root)
  const configFile = join(resolvedRoot, '.sync-config.json')
  const isFresh = gd => Boolean(gd?.accessToken) && Number(gd.accessTokenExpiresAt || 0) - REFRESH_SKEW_MS > now()

  const initial = await readSyncConfigDisk(configFile)
  if (!initial || initial.backendKind !== 'gdrive' || !initial.gdrive) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '请先连接 Google Drive 账号。', 401)
  }
  if (!forceRefresh && isFresh(initial.gdrive)) {
    return initial.gdrive.accessToken
  }
  if (!initial.gdrive.refreshToken) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 授权已过期且缺少刷新令牌，请重新连接。', 401)
  }

  const inflight = refreshLocks.get(resolvedRoot)
  if (inflight) return inflight

  const task = (async () => {
    await mkdir(resolvedRoot, { recursive: true })
    return withFileLock(`${configFile}.lock`, async () => {
      const latest = await readSyncConfigDisk(configFile)
      if (!latest || latest.backendKind !== 'gdrive' || !latest.gdrive) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '请先连接 Google Drive 账号。', 401)
      }
      if (!forceRefresh && isFresh(latest.gdrive)) {
        return latest.gdrive.accessToken
      }
      if (!latest.gdrive.refreshToken) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 授权已过期且缺少刷新令牌，请重新连接。', 401)
      }

      const gd = latest.gdrive
      const { clientId, clientSecret } = resolveDesktopGDriveClient({
        customClientId: gd.mode === 'custom' ? gd.customClientId : '',
        customClientSecret: gd.mode === 'custom' ? gd.customClientSecret : '',
        env,
      })
      if (!clientId) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '缺少 Google OAuth Client ID，请重新配置或连接 Google Drive。', 401)
      }

      const refreshed = await refreshGDriveToken({
        clientId,
        clientSecret,
        refreshToken: gd.refreshToken,
      }, fetchImpl)

      const updated = {
        ...latest,
        gdrive: {
          ...gd,
          accessToken: refreshed.accessToken,
          accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
          ...(refreshed.refreshToken ? { refreshToken: refreshed.refreshToken } : {}),
        },
      }
      await writeFileAtomicReplace(configFile, JSON.stringify(updated, null, 2), { mode: 0o600 })
      return refreshed.accessToken
    }, CONFIG_LOCK_OPTIONS)
  })().finally(() => {
    if (refreshLocks.get(resolvedRoot) === task) {
      refreshLocks.delete(resolvedRoot)
    }
  })

  refreshLocks.set(resolvedRoot, task)
  return task
}

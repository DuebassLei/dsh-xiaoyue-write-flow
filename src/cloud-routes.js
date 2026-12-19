// src/cloud-routes.js
// /dsh-xiaoyue-write-flow/cloud/* 接口。host.js 在 route() 里分流到这里。
import { createCloudApi } from './cloud-api.js'
import { disposeDesktopGDriveOAuth, ensureDesktopGDriveAccessToken, resolveDesktopGDriveClient, startDesktopGDriveOAuth } from './cloud-gdrive-oauth.js'
import { hasAnyActiveJobLeaseSync } from './job-lease.js'
import { hostname } from 'node:os'
import { readSettings } from './settings.js'
import { readSyncConfig } from './cloud-config.js'
import { resolve } from 'node:path'
import { json, readJson } from './http-utils.js'
import { VERSION } from './plugin-meta.js'
import { getDiskVfs, resetWorkspaceStores } from './workspace-reset.js'

const gdriveAuthSessions = new Map()

export function clearGDriveAuthSession(root) {
  gdriveAuthSessions.delete(resolve(root))
}

export function isCloudPath(path) {
  return path.startsWith('cloud/')
}

export async function routeCloud(deps, req, res, path, url, helpers) {
  const { store, pipeline, hostLabel } = deps
  const get = req.method === 'GET'

  const cloudPath = path.slice('cloud/'.length)
  const knownCloudGet = cloudPath === 'config' || cloudPath === 'snapshots' || cloudPath === 'check'
  const knownCloudPost = cloudPath === 'config'
    || cloudPath === 'test'
    || cloudPath === 'sync'
    || cloudPath === 'recover'
    || cloudPath === 'gc'
    || cloudPath === 'repair'
    || cloudPath === 'secrets/sync'
    || cloudPath === 'secrets/reset'
    || cloudPath === 'snapshot/create'
    || cloudPath === 'snapshot/inspect'
    || cloudPath === 'snapshot/restore'
    || cloudPath === 'snapshot/delete'
    || cloudPath === 'gdrive/auth/start'
    || cloudPath === 'gdrive/disconnect'
  if (!knownCloudGet && !knownCloudPost) return json(res, 404, { error: '没有这个接口' })
  if ((get && !knownCloudGet) || (!get && (req.method !== 'POST' || !knownCloudPost))) {
    return json(res, 405, { error: '不支持的请求方法' })
  }
  try {
    const diskVfs = getDiskVfs(store)
    const cloudFetch = deps.fetchImpl ?? fetch
    const cloudApi = createCloudApi({
      vfs: diskVfs,
      readSettings: () => readSettings(store.root),
      host: hostLabel,
      version: VERSION,
      deviceName: hostname() || hostLabel,
      isBusy: () => hasAnyActiveJobLeaseSync(store.root) || Boolean(pipeline?.jobs?.size),
      fetchImpl: cloudFetch,
      createCloudBackend: deps.createCloudBackend,
      getGDriveAccessToken: (_config, opts) => (
        typeof deps.getGDriveAccessToken === 'function'
          ? deps.getGDriveAccessToken(_config, opts)
          : ensureDesktopGDriveAccessToken(store.root, {
            forceRefresh: Boolean(opts?.forceRefresh),
            fetchImpl: cloudFetch,
          })
      ),
      onDisconnectGDrive: async () => {
        await disposeDesktopGDriveOAuth().catch(() => {})
      },
      onRestored: () => {
        resetWorkspaceStores(deps)
      },
    })
    if (get && cloudPath === 'config') {
      const rootKey = resolve(store.root)
      const authStatus = gdriveAuthSessions.get(rootKey) ?? { state: 'idle', error: '' }
      return json(res, 200, {
        ...(await cloudApi.getConfig()),
        gdriveAuthStatus: { state: authStatus.state, error: authStatus.error || '' },
      })
    }
    if (get && cloudPath === 'snapshots') return json(res, 200, await cloudApi.listSnapshots())
    if (get && cloudPath === 'check') {
      const silentParam = url.searchParams.get('silent')
      const silent = silentParam === '1' || silentParam === 'true'
      return json(res, 200, await cloudApi.checkUpdates({ silent }))
    }
    const body = await readJson(req)
    if (cloudPath === 'config') return json(res, 200, await cloudApi.saveConfig(body))
    if (cloudPath === 'test') return json(res, 200, await cloudApi.testConnection(body))
    if (cloudPath === 'sync') return json(res, 200, await cloudApi.sync(body))
    if (cloudPath === 'recover') return json(res, 200, await cloudApi.recover(body))
    if (cloudPath === 'gc') return json(res, 200, await cloudApi.gc())
    if (cloudPath === 'repair') return json(res, 200, await cloudApi.repair())
    if (cloudPath === 'secrets/sync') return json(res, 200, await cloudApi.syncSecrets(body))
    if (cloudPath === 'secrets/reset') return json(res, 200, await cloudApi.resetSecrets(body))
    if (cloudPath === 'snapshot/create') return json(res, 200, await cloudApi.createSnapshot())
    if (cloudPath === 'snapshot/inspect') return json(res, 200, await cloudApi.inspectSnapshot(body))
    if (cloudPath === 'snapshot/restore') return json(res, 200, await cloudApi.restoreSnapshot(body))
    if (cloudPath === 'snapshot/delete') return json(res, 200, await cloudApi.deleteSnapshot(body))
    if (cloudPath === 'gdrive/disconnect') {
      gdriveAuthSessions.delete(resolve(store.root))
      return json(res, 200, await cloudApi.disconnectGDrive())
    }
    if (cloudPath === 'gdrive/auth/start') {
      const rootKey = resolve(store.root)
      const existing = await readSyncConfig(diskVfs).catch(() => null)
      const prevGd = existing?.gdrive ?? {}
      const wantCustom = body?.mode === 'custom' || (typeof body?.customClientId === 'string' && body.customClientId.trim())
      const customClientId = wantCustom
        ? String(body?.customClientId ?? prevGd.customClientId ?? '').trim()
        : ''
      const typedSecret = typeof body?.customClientSecret === 'string' ? body.customClientSecret.trim() : ''
      const customClientSecret = customClientId
        ? (typedSecret || (prevGd.customClientId === customClientId ? String(prevGd.customClientSecret ?? '').trim() : ''))
        : ''
      const resolved = resolveDesktopGDriveClient({ customClientId, customClientSecret })
      const rootFolderName = typeof body?.rootFolderName === 'string' && body.rootFolderName.trim()
        ? body.rootFolderName.trim()
        : (prevGd.rootFolderName || 'Xiaoyue Write Flow Sync')
      const startOAuth = deps.startDesktopGDriveOAuth ?? startDesktopGDriveOAuth
      const sessionToken = Symbol('gdrive-auth')
      gdriveAuthSessions.set(rootKey, { token: sessionToken, state: 'pending', error: '', startedAt: Date.now() })
      let session
      try {
        session = await startOAuth({
          clientId: resolved.clientId,
          clientSecret: resolved.clientSecret,
          rootFolderName,
          fetchImpl: cloudFetch,
          onSuccess: async authData => {
            await cloudApi.saveConfig({
              backendKind: 'gdrive',
              ...(body?.encryptSecrets !== undefined ? { encryptSecrets: Boolean(body.encryptSecrets) } : {}),
              gdrive: {
                mode: resolved.mode,
                customClientId: resolved.mode === 'custom' ? resolved.clientId : '',
                customClientSecret: resolved.mode === 'custom' ? resolved.clientSecret : '',
                accountEmail: authData.accountEmail,
                accountSub: authData.accountSub,
                rootFolderId: authData.rootFolderId,
                rootFolderName: authData.rootFolderName || rootFolderName,
                ...(authData.refreshToken ? { refreshToken: authData.refreshToken } : {}),
                accessToken: authData.accessToken,
                accessTokenExpiresAt: authData.accessTokenExpiresAt,
              },
            })
          },
        })
      } catch (startErr) {
        gdriveAuthSessions.delete(rootKey)
        throw startErr
      }
      if (session?.waitForCompletion && typeof session.waitForCompletion.then === 'function') {
        void session.waitForCompletion.then(
          result => {
            const current = gdriveAuthSessions.get(rootKey)
            if (!current || current.token !== sessionToken) return
            if (result?.ok) {
              gdriveAuthSessions.set(rootKey, { token: sessionToken, state: 'succeeded', error: '' })
            } else if (result?.cancelled) {
              gdriveAuthSessions.delete(rootKey)
            } else {
              gdriveAuthSessions.set(rootKey, {
                token: sessionToken,
                state: 'error',
                error: result?.error || 'Google Drive 授权失败，请重试。',
              })
            }
          },
          err => {
            const current = gdriveAuthSessions.get(rootKey)
            if (!current || current.token !== sessionToken) return
            gdriveAuthSessions.set(rootKey, {
              token: sessionToken,
              state: 'error',
              error: err?.message || 'Google Drive 授权失败，请重试。',
            })
          },
        )
      }
      return json(res, 200, {
        ok: true,
        status: 'pending',
        authUrl: session.authUrl,
        port: session.port,
        mode: resolved.mode,
      })
    }
  } catch (err) {
    return json(res, err.status || 500, {
      error: err.message || '云端同步操作失败',
      ...(err.code ? { code: err.code } : {}),
      ...(Array.isArray(err.affectedPaths) ? { affectedPaths: err.affectedPaths } : {}),
    })
  }
  return json(res, 404, { error: '没有这个接口' })
}

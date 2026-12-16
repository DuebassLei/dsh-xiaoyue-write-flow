// Pure state & action controller for CloudSyncCard and startup cloud sync banner
// (zero React/DOM dependencies, testable in Node).
import { apiUrl, getApiTransport } from './runtime.js'

export const HOST_LABELS = { dsh: 'DSH' }

export const BACKEND_OPTIONS = [
  { id: 'none', label: '未启用', disabled: false },
  { id: 'r2', label: 'Cloudflare R2 私有桶', disabled: false },
  { id: 'gdrive', label: 'Google Drive', disabled: false },
]

export const FIRST_SYNC_OPTIONS = [
  {
    id: 'pull-overwrite',
    label: '拉取云端覆盖本机（推荐）',
    description: '用云端最新版本替换当前工作区的稿件、备稿与图库，本机 API 密钥与云端连接配置完整保留。',
  },
  {
    id: 'merge',
    label: '合并两边数据',
    description: '保留两边新增与修改；若同一篇稿件或图库素材双端均修改，将保留云端并把本机另存为独立冲突副本。',
  },
  {
    id: 'push-overwrite',
    label: '用本机覆盖云端',
    description: '以本机当前工作区发布为云端最新版本，仅存于云端的旧路径将标记为已删除。',
  },
]

export async function requestCloudJson(path, body) {
  const options = body === undefined
    ? { method: 'GET' }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const transport = getApiTransport()
  if (transport) return transport(path, options)
  const res = await fetch(apiUrl(path), options)
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败（${res.status}）`)
    err.status = res.status
    if (data?.code) err.code = data.code
    if (Array.isArray(data?.affectedPaths)) err.affectedPaths = data.affectedPaths
    throw err
  }
  return data
}

export const desktopCloudApi = {
  getConfig: () => requestCloudJson('cloud/config'),
  saveConfig: payload => requestCloudJson('cloud/config', payload),
  startGDriveAuth: payload => requestCloudJson('cloud/gdrive/auth/start', payload ?? {}),
  disconnectGDrive: () => requestCloudJson('cloud/gdrive/disconnect', {}),
  testConnection: payload => requestCloudJson('cloud/test', payload ?? {}),
  check: opts => requestCloudJson(opts?.silent ? 'cloud/check?silent=1' : 'cloud/check'),
  sync: payload => requestCloudJson('cloud/sync', payload ?? {}),
  recover: payload => requestCloudJson('cloud/recover', payload ?? {}),
  gc: payload => requestCloudJson('cloud/gc', payload ?? {}),
  repair: payload => requestCloudJson('cloud/repair', payload ?? {}),
  syncSecrets: payload => requestCloudJson('cloud/secrets/sync', payload ?? {}),
  resetSecrets: payload => requestCloudJson('cloud/secrets/reset', payload ?? {}),
  listSnapshots: () => requestCloudJson('cloud/snapshots'),
  createSnapshot: () => requestCloudJson('cloud/snapshot/create', {}),
  inspectSnapshot: payload => requestCloudJson('cloud/snapshot/inspect', payload),
  restoreSnapshot: payload => requestCloudJson('cloud/snapshot/restore', payload),
  deleteSnapshot: payload => requestCloudJson('cloud/snapshot/delete', payload),
}

export function getActiveCloudApi() {
  return desktopCloudApi
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function formatSnapshotTime(iso) {
  if (!iso) return '未知时间'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString()
}

export function formFromConfig(cfg) {
  return {
    backendKind: cfg?.backendKind ?? null,
    encryptSecrets: Boolean(cfg?.encryptSecrets),
    accountId: cfg?.r2?.accountId ?? '',
    accessKeyId: cfg?.r2?.accessKeyId ?? '',
    secretAccessKey: '',
    bucket: cfg?.r2?.bucket ?? '',
    prefix: cfg?.r2?.prefix ?? 'dsh-xiaoyue-write-flow-sync',
    privateConfirmed: Boolean(cfg?.r2?.privateConfirmed),
    reuseImageR2Credentials: false,
    gdriveCustomClientId: cfg?.gdrive?.customClientId ?? '',
    gdriveCustomClientSecret: '',
  }
}

export function buildCloudConfigPayload(form, config) {
  if (form.backendKind === 'gdrive') {
    const customId = String(form.gdriveCustomClientId ?? '').trim()
    const customSecret = String(form.gdriveCustomClientSecret ?? '').trim()
    return {
      backendKind: 'gdrive',
      encryptSecrets: Boolean(form.encryptSecrets ?? config?.encryptSecrets),
      gdrive: {
        mode: customId ? 'custom' : 'official',
        customClientId: customId,
        ...(customSecret ? { customClientSecret: customSecret } : {}),
      },
    }
  }
  if (form.backendKind !== 'r2') {
    return { backendKind: null, encryptSecrets: false }
  }
  const typedSecret = form.secretAccessKey.trim()
  return {
    backendKind: 'r2',
    encryptSecrets: Boolean(form.encryptSecrets ?? config?.encryptSecrets),
    reuseImageR2Credentials: form.reuseImageR2Credentials,
    r2: {
      accountId: form.accountId.trim(),
      accessKeyId: form.accessKeyId.trim(),
      ...(typedSecret ? { secretAccessKey: typedSecret } : {}),
      bucket: form.bucket.trim(),
      prefix: form.prefix.trim(),
      privateConfirmed: form.privateConfirmed,
    },
  }
}

export function r2OriginUrl(accountId) {
  const clean = String(accountId ?? '').trim()
  return /^[a-z0-9-]+$/i.test(clean) ? `https://${clean}.r2.cloudflarestorage.com/` : null
}

export function r2OriginPattern(accountId) {
  const url = r2OriginUrl(accountId)
  return url ? `${url}*` : null
}

export function permissionRequiredError(origin) {
  return Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
    code: 'HOST_PERMISSION_REQUIRED',
    origin,
    status: 403,
  })
}

export function describeCloudBanner(banner) {
  if (!banner) return null
  if (banner.hasPendingJournal) {
    return {
      kind: 'journal',
      text: '检测到上次同步中断',
      actionLabel: '完成恢复',
      deviceName: '',
    }
  }
  const deviceName = banner.remoteUpdatedBy?.deviceName
    || HOST_LABELS[banner.remoteUpdatedBy?.host]
    || banner.remoteUpdatedBy?.deviceId
    || '其他设备'
  const hasRemoteNewer = banner.remoteRevision != null
    && (banner.localBaseRevision == null || banner.remoteRevision > banner.localBaseRevision)
  if (banner.needsFirstSync) {
    return {
      kind: 'first-sync',
      text: `云端有来自 ${deviceName} 的新改动（首次同步需选择处理方式）`,
      actionLabel: '立即同步',
      deviceName,
    }
  }
  if (!hasRemoteNewer && banner.hasSecretsUpdate) {
    return {
      kind: 'secrets',
      text: '云端有加密 API 密钥更新',
      actionLabel: '立即同步',
      deviceName,
    }
  }
  if (banner.hasUpdate || hasRemoteNewer) {
    return {
      kind: 'update',
      text: `云端有来自 ${deviceName} 的新改动`,
      actionLabel: '立即同步',
      deviceName,
    }
  }
  return null
}

export async function checkStartupCloudStatus(cloudApi) {
  const checkFn = cloudApi?.check ?? cloudApi?.checkUpdates
  if (typeof checkFn !== 'function') return null
  try {
    const res = await checkFn({ silent: true })
    if (!res || res.configured === false) return null
    if (res.hasPendingJournal) return res
    if (res.offline || res.permissionRequired) return null
    if (res.hasUpdate || res.needsFirstSync || res.hasSecretsUpdate) return res
    return null
  } catch {
    return null
  }
}

export async function executeCloudBannerAction({
  banner,
  cloudApi,
  refreshWorkspace = async () => {},
  onSyncResult = () => {},
  onNeedsSettings = () => {},
  setBannerState = () => {},
  setBannerBusy = () => {},
  toast = () => {},
}) {
  if (!banner || !cloudApi) return null
  const info = describeCloudBanner(banner)
  if (!info) return null

  if (info.kind === 'first-sync') {
    onNeedsSettings({ needsFirstSync: banner })
    return null
  }
  if (info.kind === 'secrets') {
    onNeedsSettings({ focusSecrets: true })
    return null
  }

  setBannerBusy(true)
  try {
    const res = info.kind === 'journal'
      ? await cloudApi.recover({})
      : await cloudApi.sync({})
    if (res?.needsFirstSync) {
      onNeedsSettings({ needsFirstSync: res })
      return res
    }
    onSyncResult(res)
    setBannerState(null)
    await refreshWorkspace()
    if (info.kind === 'journal') {
      if (res?.conflictCount > 0) {
        toast(`已完成中断同步恢复，产生 ${res.conflictCount} 项冲突副本，请在「设置 → 工作区备份与恢复」查看`)
      } else {
        toast('已完成上次中断同步恢复')
      }
    } else if (banner.hasSecretsUpdate) {
      toast('云端工作区已同步；云端另有加密密钥更新，请在设置中输入口令同步密钥。')
    } else if (res?.conflictCount > 0) {
      toast(`同步完成，发现 ${res.conflictCount} 项冲突并生成独立副本，可在「设置 → 工作区备份与恢复」查看`)
    } else if (res?.status === 'up-to-date') {
      toast('云端已是最新状态')
    } else {
      toast(`已同步云端改动（拉取 ${res?.pulledCount ?? 0} 项，推送 ${res?.pushedCount ?? 0} 项）`)
    }
    return res
  } catch (err) {
    toast(err?.message || String(err || '同步失败'), true)
    if (err?.code === 'HOST_PERMISSION_REQUIRED' || err?.code === 'MISSING_REMOTE_BLOB') {
      onNeedsSettings({ error: err, actionKind: info.kind })
    }
    return null
  } finally {
    setBannerBusy(false)
  }
}

export function resolveBannerPermissionRetry(actionKind, { controller, config }) {
  if (actionKind === 'journal') {
    return () => controller.recoverJournal({ config }, { skipPermissionRequest: true })
  }
  return () => controller.runSync({ config }, { skipPermissionRequest: true })
}

export function createCloudSyncController({
  cloudApi,
  bridge = null,
  confirmAction,
  promptRestoreConfirm = null,
  refreshWorkspace = async () => {},
  onWorkspaceRestored = null,
  onSyncStateChange = null,
  toast = () => {},
  isMounted = () => true,
  setBusy = () => {},
  setConfig = () => {},
  setForm = () => {},
  setSnapshots = () => {},
  setSnapshotsLoading = () => {},
  setTestState = () => {},
  setSnapError = () => {},
  setPermPrompt = () => {},
  setSyncStatus = () => {},
  setSyncResult = () => {},
  setFirstSyncPrompt = () => {},
  setSyncError = () => {},
  setMissingBlobError = () => {},
  setSecretsResult = () => {},
  setMaintenanceResult = () => {},
  setGDriveAuthState = () => {},
}) {
  let currentSyncStatus = null
  let gdrivePollTimer = null
  let gdrivePollGen = 0
  const stopGDrivePolling = () => {
    gdrivePollGen += 1
    if (gdrivePollTimer) {
      clearTimeout(gdrivePollTimer)
      gdrivePollTimer = null
    }
  }
  const updateSyncStatus = nextOrUpdater => {
    currentSyncStatus = typeof nextOrUpdater === 'function'
      ? nextOrUpdater(currentSyncStatus)
      : nextOrUpdater
    setSyncStatus(currentSyncStatus)
    return currentSyncStatus
  }

  const captureError = (err, retryFn = null, target = 'toast') => {
    // 需要额外授权的域名：由宿主桥接层授权后重试，不把错误当成失败弹出去。
    if (err?.code === 'HOST_PERMISSION_REQUIRED' && err.origin) {
      setPermPrompt({ origin: String(err.origin), retry: retryFn })
    }
    if (err?.code === 'MISSING_REMOTE_BLOB') {
      setMissingBlobError({
        message: err?.message || '云端缺失文件对象，请在原修改设备修复或从快照恢复。',
        affectedPaths: Array.isArray(err?.affectedPaths) ? err.affectedPaths : [],
      })
    }
    const message = err?.message || String(err || '操作失败')
    if (target === 'test') {
      setTestState({ ok: false, error: message })
    } else if (target === 'snapshots') {
      setSnapError(message)
    } else if (target === 'sync') {
      setSyncError(message)
      toast(message, true)
    } else {
      toast(message, true)
    }
  }

  const requestR2PermSync = accountId => {
    if (typeof bridge?.requestHostPermission !== 'function') return null
    const url = r2OriginUrl(accountId)
    return url ? bridge.requestHostPermission(url) : null
  }

  const ensurePermBeforeCall = async (accountId, skipPermissionRequest, permPromise) => {
    if (skipPermissionRequest || !permPromise) return
    if (!(await permPromise.catch(() => false))) {
      throw permissionRequiredError(r2OriginPattern(accountId) || `https://${String(accountId ?? '').trim()}.r2.cloudflarestorage.com/*`)
    }
  }

  const refreshConfigOnly = async () => {
    if (typeof cloudApi?.getConfig !== 'function') return null
    try {
      const cfg = await cloudApi.getConfig()
      if (!isMounted()) return null
      setConfig(cfg)
      return cfg
    } catch {
      return null
    }
  }

  const r2AccountIdOf = cfg => (cfg?.backendKind === 'r2' ? cfg?.r2?.accountId : null)

  const checkUpdates = async ({ config } = {}, { skipPermissionRequest = false, silent = false } = {}) => {
    const checkFn = cloudApi?.check ?? cloudApi?.checkUpdates
    if (typeof checkFn !== 'function') return null
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !silent && !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    if (!silent) {
      setBusy('check')
      setSyncError('')
      setMissingBlobError(null)
      setPermPrompt(null)
    }
    try {
      if (!silent && r2Acct) {
        await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      }
      const res = await checkFn({ silent, ...(skipPermissionRequest ? { skipPermissionRequest: true } : {}) })
      if (!isMounted()) return null
      updateSyncStatus(res)
      onSyncStateChange?.(res)
      if (!silent && !res?.offline) {
        if (res?.hasPendingJournal) toast('检测到上次同步中断，请先完成恢复')
        else if (res?.needsFirstSync) toast('本机与云端尚未建立同步基线，请点击「立即同步」选择策略')
        else if (res?.hasUpdate) toast('发现云端新改动，可以点击「立即同步」')
        else toast('云端与本机已是最新状态')
      }
      return res
    } catch (err) {
      if (!silent && isMounted()) {
        captureError(err, () => checkUpdates({ config }, { skipPermissionRequest: true, silent: false }), 'sync')
      }
      return null
    } finally {
      if (!silent && isMounted()) setBusy(null)
    }
  }

  const handleSyncCompletion = async (res, { isRecover = false } = {}) => {
    if (!isMounted()) return res
    if (res?.needsFirstSync) {
      setFirstSyncPrompt(res)
      return res
    }
    setFirstSyncPrompt(null)
    setSyncResult(res)
    setMissingBlobError(null)
    await refreshWorkspace()
    await onWorkspaceRestored?.()
    const latestCfg = await refreshConfigOnly()
    const nextStatus = updateSyncStatus(prev => ({
      ...(prev || {}),
      hasPendingJournal: false,
      hasUpdate: Boolean(prev?.hasSecretsUpdate),
      needsFirstSync: false,
      localBaseRevision: res?.revision ?? latestCfg?.sync?.baseRevision ?? null,
      baseRevision: res?.revision ?? latestCfg?.sync?.baseRevision ?? null,
      remoteRevision: res?.remoteRevision ?? res?.revision ?? null,
      remoteUpdatedBy: res?.remoteUpdatedBy ?? null,
      lastSyncedAt: latestCfg?.sync?.lastSyncedAt ?? new Date().toISOString(),
      deviceName: latestCfg?.sync?.deviceName ?? '',
    }))
    onSyncStateChange?.(nextStatus, res)
    if (isRecover) {
      if (res?.conflictCount > 0) {
        toast(`已完成中断同步恢复，产生 ${res.conflictCount} 项冲突副本`)
      } else {
        toast('已完成上次中断同步恢复')
      }
    } else if (res?.status === 'up-to-date') {
      toast('云端与本机已是最新状态')
    } else if (res?.conflictCount > 0) {
      toast(`同步完成，产生 ${res.conflictCount} 项冲突并生成独立副本`)
    } else {
      toast(`同步完成：推送 ${res?.pushedCount ?? 0} 项，拉取 ${res?.pulledCount ?? 0} 项`)
    }
    return res
  }

  const runSync = async ({ config, firstSyncStrategy = null } = {}, { skipPermissionRequest = false } = {}) => {
    if (typeof cloudApi?.sync !== 'function') return null
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('sync')
    setSyncError('')
    setMissingBlobError(null)
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.sync(
        firstSyncStrategy ? { firstSyncStrategy } : {},
        { skipPermissionRequest },
      )
      return await handleSyncCompletion(res, { isRecover: false })
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => runSync({ config, firstSyncStrategy }, { skipPermissionRequest: true }), 'sync')
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const recoverJournal = async ({ config, firstSyncStrategy = null } = {}, { skipPermissionRequest = false } = {}) => {
    if (typeof cloudApi?.recover !== 'function') return null
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('recover')
    setSyncError('')
    setMissingBlobError(null)
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.recover(
        firstSyncStrategy ? { firstSyncStrategy } : {},
        { skipPermissionRequest },
      )
      return await handleSyncCompletion(res, { isRecover: true })
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => recoverJournal({ config, firstSyncStrategy }, { skipPermissionRequest: true }), 'sync')
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const toggleEncryptSecrets = async (enabled, { config } = {}) => {
    setBusy('save')
    setSyncError('')
    try {
      const saved = await cloudApi.saveConfig({ encryptSecrets: Boolean(enabled) })
      if (!isMounted()) return null
      setConfig(saved)
      setForm(prev => ({ ...prev, encryptSecrets: Boolean(saved?.encryptSecrets) }))
      toast(saved?.encryptSecrets ? '已启用端到端加密同步 API 密钥' : '已关闭加密同步 API 密钥')
      return saved
    } catch (err) {
      if (isMounted()) captureError(err, null, 'sync')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const syncSecrets = async ({ passphrase, config } = {}, { skipPermissionRequest = false } = {}) => {
    if (typeof cloudApi?.syncSecrets !== 'function') return null
    if (typeof passphrase !== 'string' || passphrase.length < 8 || !passphrase.trim()) {
      const msg = '同步口令至少需要 8 位字符。'
      setSyncError(msg)
      toast(msg, true)
      return null
    }
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('secrets-sync')
    setSyncError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.syncSecrets({ passphrase }, { skipPermissionRequest })
      if (!isMounted()) return null
      setSecretsResult(res)
      await refreshWorkspace()
      await onWorkspaceRestored?.()
      await refreshConfigOnly()
      const nextStatus = updateSyncStatus(prev => {
        const hasRemoteNewer = prev?.remoteRevision != null
          && (prev?.localBaseRevision == null || prev.remoteRevision > prev.localBaseRevision)
        return {
          ...(prev || {}),
          hasSecretsUpdate: false,
          hasUpdate: Boolean(hasRemoteNewer),
          lastSecretsGenerationId: res?.generationId ?? prev?.lastSecretsGenerationId ?? null,
          lastSecretsRevision: res?.revision ?? prev?.lastSecretsRevision ?? 0,
        }
      })
      onSyncStateChange?.(nextStatus)
      if (res?.conflictCount > 0) {
        toast(`密钥已同步，${res.conflictCount} 项冲突已保留云端最新值`)
      } else if (res?.pushed || res?.pulled) {
        toast(`加密密钥同步完成（第 ${res?.revision ?? 1} 版）`)
      } else {
        toast('加密密钥已是最新状态')
      }
      return res
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => syncSecrets({ passphrase, config }, { skipPermissionRequest: true }), 'sync')
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const resetSecrets = async ({ newPassphrase, config } = {}, { skipPermissionRequest = false, confirmed = true } = {}) => {
    if (typeof cloudApi?.resetSecrets !== 'function') return null
    if (typeof newPassphrase !== 'string' || newPassphrase.length < 8 || !newPassphrase.trim()) {
      const msg = '新同步口令至少需要 8 位字符。'
      setSyncError(msg)
      toast(msg, true)
      return null
    }
    if (!confirmed && typeof confirmAction === 'function') {
      const ok = await confirmAction(
        '确定用新口令重置云端加密密钥信封？此操作会生成新世代并覆盖云端密钥（不影响任何稿件正文）。',
        { title: '重置云端加密密钥', confirmText: '确认重置', danger: true },
      )
      if (!ok) return null
    }
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('secrets-reset')
    setSyncError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.resetSecrets({ newPassphrase }, { skipPermissionRequest })
      if (!isMounted()) return null
      setSecretsResult(res)
      await refreshConfigOnly()
      const nextStatus = updateSyncStatus(prev => {
        const hasRemoteNewer = prev?.remoteRevision != null
          && (prev?.localBaseRevision == null || prev.remoteRevision > prev.localBaseRevision)
        return {
          ...(prev || {}),
          hasSecretsUpdate: false,
          hasUpdate: Boolean(hasRemoteNewer),
          lastSecretsGenerationId: res?.generationId ?? null,
          lastSecretsRevision: res?.revision ?? 1,
        }
      })
      onSyncStateChange?.(nextStatus)
      toast('已重置云端加密密钥（新世代第 1 版）')
      return res
    } catch (err) {
      if (isMounted()) {
        captureError(
          err,
          () => resetSecrets({ newPassphrase, config }, { skipPermissionRequest: true, confirmed: true }),
          'sync',
        )
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const runGc = async ({ config } = {}, { skipPermissionRequest = false } = {}) => {
    if (typeof cloudApi?.gc !== 'function') return null
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('gc')
    setSyncError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.gc({ skipPermissionRequest })
      if (!isMounted()) return null
      setMaintenanceResult({ kind: 'gc', ...res })
      if (res?.aborted) {
        toast('云端清单已变化，本轮冗余缓存清理已安全中止（未删除任何对象）')
      } else {
        toast(`已清理 ${res?.deleted ?? 0} 个过期冗余对象（跳过 ${res?.skipped ?? 0} 个）`)
      }
      return res
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => runGc({ config }, { skipPermissionRequest: true }), 'sync')
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const repairBlobs = async ({ config } = {}, { skipPermissionRequest = false } = {}) => {
    if (typeof cloudApi?.repair !== 'function') return null
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('repair')
    setSyncError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.repair({ skipPermissionRequest })
      if (!isMounted()) return null
      setMaintenanceResult({ kind: 'repair', ...res })
      if (!res?.stillMissing?.length) {
        setMissingBlobError(null)
      }
      if (res?.repaired?.length && !res?.stillMissing?.length) {
        toast(`已修复并补传 ${res.repaired.length} 个云端缺失对象`)
      } else if (res?.stillMissing?.length) {
        toast(`已修复 ${res?.repaired?.length ?? 0} 个，仍有 ${res.stillMissing.length} 个对象本机也不存在`, true)
      } else {
        toast(`云端对象完整，无需修复（共检查 ${res?.totalChecked ?? 0} 个）`)
      }
      return res
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => repairBlobs({ config }, { skipPermissionRequest: true }), 'sync')
      }
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const loadSnapshots = async () => {
    if (!cloudApi) return
    setSnapshotsLoading(true)
    setSnapError('')
    try {
      const res = await cloudApi.listSnapshots()
      if (!isMounted()) return
      setSnapshots(Array.isArray(res?.snapshots) ? res.snapshots : [])
      setPermPrompt(prev => (prev?.origin ? null : prev))
    } catch (err) {
      if (!isMounted()) return
      captureError(err, () => loadSnapshots(), 'snapshots')
    } finally {
      if (isMounted()) setSnapshotsLoading(false)
    }
  }

  const authorizeAndRetry = async permPrompt => {
    if (!permPrompt) return false
    const { origin, retry } = permPrompt
    // 授权必须在点击手势里同步发起，之后的 await 不能再弹一次。
    const permPromise = typeof bridge?.requestHostPermission === 'function'
      ? bridge.requestHostPermission(origin)
      : null
    setBusy('perm')
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        toast(`未获得访问 ${origin} 的授权，无法连接 R2。`, true)
        return false
      }
      setPermPrompt(null)
      if (typeof retry === 'function') await retry()
      return true
    } catch (err) {
      toast(err?.message || String(err), true)
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const runTest = async ({ form, config }, { skipPermissionRequest = false } = {}) => {
    const payload = buildCloudConfigPayload(form, config)
    const permPromise = !skipPermissionRequest && form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('test')
    setTestState({ running: true })
    setPermPrompt(null)
    try {
      if (form.backendKind === 'r2') {
        await ensurePermBeforeCall(form.accountId, skipPermissionRequest, permPromise)
      }
      const res = await cloudApi.testConnection(payload, { skipPermissionRequest })
      if (!isMounted()) return false
      setTestState({ ok: true, detail: res?.detail || '' })
      return true
    } catch (err) {
      if (isMounted()) captureError(err, () => runTest({ form, config }, { skipPermissionRequest: true }), 'test')
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const saveConfig = async ({ form, config }) => {
    const payload = buildCloudConfigPayload(form, config)
    const permPromise = form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('save')
    setTestState(null)
    setPermPrompt(null)
    try {
      const saved = await cloudApi.saveConfig(payload)
      const permGranted = permPromise ? await permPromise.catch(() => false) : true
      if (!isMounted()) return null
      setConfig(saved)
      setForm(formFromConfig(saved))
      if (!permGranted) {
        toast('已保存配置，但未获得 R2 域名授权；测试、同步或备份前需先授权。', true)
      } else {
        toast(saved.backendKind ? '已保存云端存储配置' : '已停用云端同步与快照')
      }
      if (saved.backendKind === 'r2' || (saved.backendKind === 'gdrive' && saved.gdrive?.connected)) {
        await loadSnapshots()
        if (permGranted) {
          await checkUpdates({ config: saved }, { silent: true })
        }
      } else {
        setSnapshots([])
        setSnapError('')
        updateSyncStatus(null)
        setSyncResult(null)
        setSyncError('')
        setMissingBlobError(null)
        onSyncStateChange?.(null, null)
      }
      return saved
    } catch (err) {
      if (isMounted()) captureError(err, null, 'toast')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const cancelGDriveAuth = () => {
    stopGDrivePolling()
    setGDriveAuthState(null)
  }

  const connectGDrive = async ({ form, config } = {}) => {
    const identityPermPromise = typeof bridge?.requestIdentityPermission === 'function'
      ? bridge.requestIdentityPermission()
      : null
    const customId = String(form?.gdriveCustomClientId ?? '').trim()
    const customSecret = String(form?.gdriveCustomClientSecret ?? '').trim()
    const payload = {
      mode: customId ? 'custom' : 'official',
      customClientId: customId,
      ...(customSecret ? { customClientSecret: customSecret } : {}),
      encryptSecrets: Boolean(form?.encryptSecrets ?? config?.encryptSecrets),
    }

    stopGDrivePolling()
    setBusy('gdrive-connect')
    setTestState(null)
    setSyncError('')
    setPermPrompt(null)
    try {
      if (identityPermPromise && !(await identityPermPromise.catch(() => false))) {
        throw new Error('需要授予浏览器身份认证（identity）权限才能连接 Google Drive。')
      }
      if (typeof cloudApi?.connectGDrive === 'function') {
        const saved = await cloudApi.connectGDrive(payload)
        if (!isMounted()) return null
        setGDriveAuthState(null)
        setConfig(saved)
        setForm(formFromConfig(saved))
        toast(`已连接 Google Drive（${saved?.gdrive?.accountEmail || saved?.gdrive?.accountSub || '已授权'}）`)
        await loadSnapshots()
        await checkUpdates({ config: saved }, { silent: true })
        return saved
      }

      if (typeof cloudApi?.startGDriveAuth !== 'function') {
        throw new Error('当前宿主不支持 Google Drive 授权连接。')
      }
      const started = await cloudApi.startGDriveAuth(payload)
      if (!isMounted()) return null

      let opened = false
      if (typeof bridge?.openExternalUrl === 'function') {
        try {
          await bridge.openExternalUrl(started.authUrl)
          opened = true
        } catch {
          opened = typeof window !== 'undefined' && Boolean(window.open?.(started.authUrl, '_blank', 'noopener'))
        }
      } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
        opened = Boolean(window.open(started.authUrl, '_blank', 'noopener'))
      }

      setGDriveAuthState({
        waiting: true,
        authUrl: started.authUrl,
        opened,
        since: Date.now(),
      })
      toast(opened ? '已在浏览器打开 Google 授权页，请完成授权后返回。' : '请点击下方授权链接在浏览器中完成 Google Drive 授权。')

      const pollGen = ++gdrivePollGen
      const deadline = Date.now() + 5 * 60 * 1000
      const pollOnce = async () => {
        if (!isMounted() || pollGen !== gdrivePollGen || Date.now() > deadline) {
          if (pollGen === gdrivePollGen && isMounted() && Date.now() > deadline) {
            setGDriveAuthState(null)
          }
          return
        }
        try {
          const latest = await cloudApi.getConfig()
          if (!isMounted() || pollGen !== gdrivePollGen) return
          if (latest?.backendKind === 'gdrive' && latest?.gdrive?.connected) {
            stopGDrivePolling()
            setGDriveAuthState(null)
            setConfig(latest)
            setForm(formFromConfig(latest))
            toast(`已连接 Google Drive（${latest.gdrive.accountEmail || latest.gdrive.accountSub || '已授权'}）`)
            await loadSnapshots()
            await checkUpdates({ config: latest }, { silent: true })
            return
          }
          if (latest?.gdriveAuthStatus?.state === 'error') {
            stopGDrivePolling()
            setGDriveAuthState(null)
            const errMsg = latest.gdriveAuthStatus.error || 'Google Drive 授权失败，请重试。'
            setSyncError(errMsg)
            toast(errMsg, true)
            return
          }
        } catch {
          // ignore transient poll error while user completes browser OAuth
        }
        if (isMounted() && pollGen === gdrivePollGen) {
          gdrivePollTimer = setTimeout(() => { void pollOnce() }, 1500)
        }
      }
      gdrivePollTimer = setTimeout(() => { void pollOnce() }, 1500)
      return started
    } catch (err) {
      if (isMounted()) captureError(err, null, 'toast')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const disconnectGDrive = async ({ config } = {}, { confirmed = false } = {}) => {
    if (typeof cloudApi?.disconnectGDrive !== 'function') return null
    if (!confirmed && typeof confirmAction === 'function') {
      const ok = await confirmAction(
        '确定断开 Google Drive 连接？本地稿件、备稿与图库数据会完整保留。',
        { title: '断开 Google Drive', confirmText: '断开连接', danger: true },
      )
      if (!ok) return null
    }
    stopGDrivePolling()
    setGDriveAuthState(null)
    setBusy('gdrive-disconnect')
    setTestState(null)
    setSyncError('')
    try {
      const saved = await cloudApi.disconnectGDrive()
      if (!isMounted()) return null
      setConfig(saved)
      setForm(formFromConfig(saved))
      setSnapshots([])
      setSnapError('')
      updateSyncStatus(null)
      setSyncResult(null)
      setMissingBlobError(null)
      onSyncStateChange?.(null, null)
      toast('已断开 Google Drive 连接')
      return saved
    } catch (err) {
      if (isMounted()) captureError(err, null, 'toast')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const refreshSnapshots = async ({ config }) => {
    const r2Acct = r2AccountIdOf(config)
    const permPromise = r2Acct ? requestR2PermSync(r2Acct) : null
    if (permPromise) await permPromise.catch(() => false)
    await loadSnapshots()
  }

  const createSnapshot = async ({ config }, { skipPermissionRequest = false } = {}) => {
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy('create')
    setSnapError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      const res = await cloudApi.createSnapshot({ skipPermissionRequest })
      if (!isMounted()) return null
      toast(`已备份云端快照（${res?.snapshot?.fileCount ?? 0} 个文件）`)
      await loadSnapshots()
      return res
    } catch (err) {
      if (isMounted()) captureError(err, () => createSnapshot({ config }, { skipPermissionRequest: true }), 'snapshots')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const restoreSnapshot = async (
    snap,
    { config, syncStatus } = {},
    { skipPermissionRequest = false, confirmed = false, publishLatest } = {},
  ) => {
    let hasConfirmed = confirmed
    let resolvedPublishLatest = publishLatest
    const r2Acct = r2AccountIdOf(config)
    const permPromise = !skipPermissionRequest && r2Acct ? requestR2PermSync(r2Acct) : null
    setBusy(hasConfirmed ? `restore:${snap.key}` : `inspect:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      if (r2Acct) await ensurePermBeforeCall(r2Acct, skipPermissionRequest, permPromise)
      if (!hasConfirmed) {
        const info = await cloudApi.inspectSnapshot({ key: snap.key }, { skipPermissionRequest })
        if (!isMounted()) return false
        const from = HOST_LABELS[info.host] || snap.host
        const lines = [
          `快照时间：${formatSnapshotTime(info.exportedAt || snap.exportedAt)}${info.version ? `（v${info.version}）` : ''}${from ? `，来自 ${from}` : ''}`,
          `文件：${info.fileCount} 个（${formatBytes(snap.bytes)}）`,
          '不含 API 密钥：本机已保存的 API 密钥与云端连接配置（.sync-config.json）会完整保留。',
          '恢复会用该云端快照替换当前工作区的稿件与资产，此操作无法撤销。',
        ]
        const syncActive = Boolean(
          syncStatus?.baseRevision != null
          || syncStatus?.remoteRevision != null
          || syncStatus?.localBaseRevision != null
          || config?.sync?.baseRevision != null,
        )
        const defaultPublishLatest = publishLatest !== undefined ? Boolean(publishLatest) : syncActive
        if (isMounted()) setBusy(null)
        if (typeof promptRestoreConfirm === 'function') {
          const decision = await promptRestoreConfirm({ snap, info, lines, defaultPublishLatest })
          if (!decision?.confirmed) return false
          resolvedPublishLatest = Boolean(decision.publishLatest)
        } else {
          if (!(await confirmAction(lines.join('\n'), { title: '从云端快照恢复', confirmText: '恢复', danger: true }))) {
            return false
          }
          resolvedPublishLatest = Boolean(publishLatest)
        }
        hasConfirmed = true
        if (isMounted()) setBusy(`restore:${snap.key}`)
      }
      const out = await cloudApi.restoreSnapshot(
        { key: snap.key, publishLatest: Boolean(resolvedPublishLatest) },
        { skipPermissionRequest },
      )
      if (!isMounted()) return false
      await refreshWorkspace()
      await onWorkspaceRestored?.()
      const latestCfg = await refreshConfigOnly()
      const prevStatus = syncStatus ?? currentSyncStatus ?? null
      const nextStatus = out.publishLatest
        ? updateSyncStatus({
            ...(prevStatus || {}),
            hasPendingJournal: false,
            hasUpdate: Boolean(prevStatus?.hasSecretsUpdate),
            needsFirstSync: false,
            localBaseRevision: out.syncResult?.revision ?? latestCfg?.sync?.baseRevision ?? prevStatus?.localBaseRevision ?? null,
            baseRevision: out.syncResult?.revision ?? latestCfg?.sync?.baseRevision ?? prevStatus?.baseRevision ?? null,
            remoteRevision: out.syncResult?.revision ?? latestCfg?.sync?.baseRevision ?? prevStatus?.remoteRevision ?? null,
            remoteUpdatedBy: out.syncResult?.remoteUpdatedBy ?? prevStatus?.remoteUpdatedBy ?? null,
            lastSyncedAt: latestCfg?.sync?.lastSyncedAt ?? new Date().toISOString(),
            deviceName: latestCfg?.sync?.deviceName ?? prevStatus?.deviceName ?? '',
            lastSecretsGenerationId: latestCfg?.sync?.lastSecretsGenerationId ?? prevStatus?.lastSecretsGenerationId ?? null,
            lastSecretsRevision: latestCfg?.sync?.lastSecretsRevision ?? prevStatus?.lastSecretsRevision ?? 0,
          })
        : updateSyncStatus({
            ...(prevStatus || {}),
            hasPendingJournal: false,
            localBaseRevision: null,
            baseRevision: null,
            needsFirstSync: prevStatus?.remoteRevision != null,
            hasUpdate: Boolean(prevStatus?.remoteRevision != null || prevStatus?.hasSecretsUpdate),
            lastSyncedAt: latestCfg?.sync?.lastSyncedAt ?? prevStatus?.lastSyncedAt ?? null,
            deviceName: latestCfg?.sync?.deviceName ?? prevStatus?.deviceName ?? '',
            lastSecretsGenerationId: null,
            lastSecretsRevision: 0,
          })
      onSyncStateChange?.(nextStatus, out.publishLatest ? (out.syncResult ?? null) : null)
      setSyncResult(out.publishLatest ? (out.syncResult ?? null) : null)
      toast(
        out.publishLatest
          ? `已从云端快照恢复 ${out.restoredFiles} 个文件，并已发布为云端最新状态`
          : `已从云端快照恢复 ${out.restoredFiles} 个文件（本机密钥与云端连接已保留）`,
      )
      return true
    } catch (err) {
      if (isMounted()) {
        captureError(
          err,
          () => restoreSnapshot(
            snap,
            { config, syncStatus },
            { skipPermissionRequest: true, confirmed: hasConfirmed, publishLatest: resolvedPublishLatest },
          ),
          'snapshots',
        )
      }
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const deleteSnapshot = async (snap, { config }, { confirmed = false } = {}) => {
    if (!confirmed) {
      const ok = await confirmAction(
        `确定删除 ${formatSnapshotTime(snap.exportedAt)} 的云端快照？删除后无法恢复。`,
        { title: '删除云端快照', confirmText: '删除', danger: true },
      )
      if (!ok) return false
    }
    setBusy(`delete:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      await cloudApi.deleteSnapshot({ key: snap.key }, { skipPermissionRequest: true })
      if (!isMounted()) return false
      toast('已删除云端快照')
      await loadSnapshots()
      return true
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => deleteSnapshot(snap, { config }, { confirmed: true }), 'snapshots')
      }
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  return {
    loadSnapshots,
    checkUpdates,
    runSync,
    recoverJournal,
    toggleEncryptSecrets,
    syncSecrets,
    resetSecrets,
    runGc,
    repairBlobs,
    authorizeAndRetry,
    runTest,
    saveConfig,
    connectGDrive,
    cancelGDriveAuth,
    disconnectGDrive,
    refreshSnapshots,
    createSnapshot,
    restoreSnapshot,
    deleteSnapshot,
  }
}

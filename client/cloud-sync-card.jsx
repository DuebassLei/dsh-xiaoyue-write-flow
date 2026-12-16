// 「设置 → 工作区备份与恢复」下的云端同步与快照区块（M1 + M2：R2 私有桶配置、增量同步、崩溃恢复、加密密钥、GC 与快照管理）。
// 走 /dsh-xiaoyue-write-flow/cloud/* 接口。
import React from 'react'
import {
  BACKEND_OPTIONS,
  FIRST_SYNC_OPTIONS,
  HOST_LABELS,
  createCloudSyncController,
  desktopCloudApi,
  formFromConfig,
  formatBytes,
  formatSnapshotTime,
  resolveBannerPermissionRetry,
} from './cloud-sync-model.js'
import { DialogIcon } from './model-dialog.jsx'
import { SlidingTabs } from './motion.jsx'
import { confirmAction, copyText, refresh, setState, toast, useStudio } from './state.js'
import { getHostBridge } from './runtime.js'

function CloudSecretInput({ value, placeholder, onChange, onEnter, disabled, inputRef, autoComplete = 'off' }) {
  const [revealed, setRevealed] = React.useState(false)
  const canToggle = Boolean(value)
  return (
    <div className="ws-st-secret">
      <input
        ref={inputRef}
        type={revealed && canToggle ? 'text' : 'password'}
        autoComplete={autoComplete}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={onChange}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            onEnter?.()
          }
        }}
      />
      {canToggle ? (
        <button
          type="button"
          className="ws-st-secret-toggle"
          disabled={disabled}
          aria-label={revealed ? '隐藏内容' : '显示内容'}
          title={revealed ? '隐藏' : '显示'}
          onClick={() => setRevealed(v => !v)}
        >
          <DialogIcon name={revealed ? 'eyeOff' : 'eye'} size={14} />
        </button>
      ) : null}
    </div>
  )
}

function ConflictSummaryPanel({ conflicts, secretsConflicts = [], onDismiss }) {
  const list = Array.isArray(conflicts) ? conflicts : []
  const secList = Array.isArray(secretsConflicts) ? secretsConflicts : []
  if (!list.length && !secList.length) return null
  return (
    <div className="ws-cloud-conflicts" role="region" aria-label="冲突副本摘要">
      <div className="ws-cloud-conflicts-head">
        <strong>本次同步共产生 {list.length + secList.length} 项冲突</strong>
        <button type="button" className="ws-link" onClick={onDismiss}>收起</button>
      </div>
      <p className="ws-st-note">原路径已保留云端最新内容，本机冲突改动已完整保存为独立副本，不会静默丢稿：</p>
      {list.length ? (
        <ul className="ws-cloud-conflict-list">
          {list.map((item, idx) => {
            const title = item.conflictTitle || item.name || item.detail || item.sourcePath || `冲突项 #${idx + 1}`
            const path = item.conflictPath || item.sourcePath || (item.conflictId ? `provider:${item.conflictId}` : '')
            return (
              <li key={`${item.kind || 'c'}-${path}-${idx}`} className="ws-cloud-conflict-item">
                <strong>{title}</strong>
                {item.detail && item.detail !== title ? <span className="ws-st-note">{item.detail}</span> : null}
                {path ? <code>{path}</code> : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {secList.length ? (
        <p className="ws-st-note">密钥字段冲突（已采用云端最新值）：{secList.join('、')}</p>
      ) : null}
    </div>
  )
}

function FirstSyncModal({ prompt, choice, onChoice, busy, onConfirm, onCancel }) {
  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !busy) {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  if (!prompt) return null
  const fromDevice = prompt.remoteUpdatedBy?.deviceName
    || HOST_LABELS[prompt.remoteUpdatedBy?.host]
    || prompt.remoteUpdatedBy?.deviceId
    || '云端设备'
  return (
    <div
      className="ws-scrim"
      style={{ zIndex: 92 }}
      data-ws-nested-modal="true"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel() }}
    >
      <div className="ws-dialog ws-cloud-modal" role="dialog" aria-modal="true" aria-label="选择首次同步方式">
        <div className="ws-dialog-head">
          <h2 className="ws-dialog-title">首次连接云端同步策略</h2>
          <button type="button" className="ws-icon-btn" aria-label="关闭" disabled={busy} onClick={onCancel}>
            <DialogIcon name="close" />
          </button>
        </div>
        <p className="ws-st-note" style={{ marginTop: 4 }}>
          本机共有 <strong>{prompt.localFileCount ?? 0}</strong> 个工作区文件，云端已有第 <strong>{prompt.remoteRevision ?? 1}</strong> 版
          （<strong>{prompt.remoteFileCount ?? 0}</strong> 个文件，来自 {fromDevice}），且本机暂无上次同步基线。请选择本次同步方式：
        </p>
        <div className="ws-cloud-choice-list" role="radiogroup" aria-label="首次连接同步策略">
          {FIRST_SYNC_OPTIONS.map(opt => {
            const selected = choice === opt.id
            return (
              <label key={opt.id} className={`ws-cloud-choice${selected ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="first-sync-strategy"
                  value={opt.id}
                  checked={selected}
                  disabled={busy}
                  onChange={() => onChoice(opt.id)}
                />
                <div className="ws-cloud-choice-copy">
                  <strong>{opt.label}</strong>
                  <span>{opt.description}</span>
                </div>
              </label>
            )
          })}
        </div>
        <div className="ws-dialog-foot">
          <button type="button" className="ws-btn" disabled={busy} onClick={onCancel}>取消</button>
          <button type="button" className="ws-btn is-primary" disabled={busy} onClick={() => onConfirm(choice)}>
            {busy ? '正在同步…' : '确认并开始同步'}
          </button>
        </div>
      </div>
    </div>
  )
}

function SnapshotRestoreModal({ modal, busy, onTogglePublishLatest, onConfirm, onCancel }) {
  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !busy) {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  if (!modal) return null
  return (
    <div
      className="ws-scrim"
      style={{ zIndex: 92 }}
      data-ws-nested-modal="true"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel() }}
    >
      <div className="ws-dialog ws-cloud-modal" role="alertdialog" aria-modal="true" aria-label="从云端快照恢复">
        <div className="ws-dialog-head">
          <h2 className="ws-dialog-title">从云端快照恢复</h2>
          <button type="button" className="ws-icon-btn" aria-label="关闭" disabled={busy} onClick={onCancel}>
            <DialogIcon name="close" />
          </button>
        </div>
        <p className="ws-cloud-restore-lines">{modal.lines.join('\n')}</p>
        <div className="ws-cloud-restore-publish">
          <label className="ws-backup-check">
            <input
              type="checkbox"
              checked={modal.publishLatest}
              disabled={busy}
              onChange={e => onTogglePublishLatest(e.target.checked)}
            />
            <span>同时将此快照发布为云端最新状态</span>
          </label>
          <p className="ws-st-note">
            {modal.publishLatest
              ? '勾选后：恢复完成立即以该快照发布新的云端增量清单，其他设备同步时将一并回滚到此状态。'
              : '不勾选：仅恢复本机工作区并清空本机同步基线；下次点击「立即同步」时将由你选择合并策略。'}
          </p>
        </div>
        <div className="ws-dialog-foot">
          <button type="button" className="ws-btn" disabled={busy} onClick={onCancel}>取消</button>
          <button type="button" className="ws-btn is-danger-solid" disabled={busy} onClick={onConfirm}>
            {busy ? '正在恢复…' : '确认恢复'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function CloudSyncCard({ onWorkspaceRestored } = {}) {
  const bridge = getHostBridge()
  const cloudApi = desktopCloudApi

  const storedSyncResult = useStudio(s => s.cloudSyncResult)
  const storedCloudStatus = useStudio(s => s.cloudStatus)
  const cloudPendingAction = useStudio(s => s.cloudPendingAction)

  const [loading, setLoading] = React.useState(true)
  const [config, setConfig] = React.useState(null)
  const [form, setForm] = React.useState(() => formFromConfig(null))
  const [snapshots, setSnapshots] = React.useState([])
  const [snapshotsLoading, setSnapshotsLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(null)
  const [testState, setTestState] = React.useState(null)
  const [snapError, setSnapError] = React.useState('')
  const [permPrompt, setPermPrompt] = React.useState(null)

  // M2 incremental sync, conflict summary, maintenance, and memory-only passphrase states
  const [syncStatus, setSyncStatus] = React.useState(null)
  const [localSyncResult, setLocalSyncResult] = React.useState(null)
  const [conflictsDismissed, setConflictsDismissed] = React.useState(false)
  const [firstSyncPrompt, setFirstSyncPrompt] = React.useState(null)
  const [firstSyncChoice, setFirstSyncChoice] = React.useState('pull-overwrite')
  const [syncError, setSyncError] = React.useState('')
  const [missingBlobError, setMissingBlobError] = React.useState(null)
  const [passphrase, setPassphrase] = React.useState('')
  const [resetOpen, setResetOpen] = React.useState(false)
  const [newPassphrase, setNewPassphrase] = React.useState('')
  const [secretsResult, setSecretsResult] = React.useState(null)
  const [maintenanceResult, setMaintenanceResult] = React.useState(null)
  const [restoreModal, setRestoreModal] = React.useState(null)
  const [gdriveAuthState, setGDriveAuthState] = React.useState(null)

  const mountedRef = React.useRef(true)
  const passphraseRef = React.useRef(null)
  const restoreModalRef = React.useRef(null)
  restoreModalRef.current = restoreModal
  const onWorkspaceRestoredRef = React.useRef(onWorkspaceRestored)
  onWorkspaceRestoredRef.current = onWorkspaceRestored

  const controller = React.useMemo(() => createCloudSyncController({
    cloudApi,
    bridge,
    confirmAction,
    promptRestoreConfirm: ({ snap, info, lines, defaultPublishLatest }) => new Promise(resolve => {
      setRestoreModal({ snap, info, lines, publishLatest: defaultPublishLatest, resolve })
    }),
    refreshWorkspace: refresh,
    onWorkspaceRestored: () => onWorkspaceRestoredRef.current?.(),
    onSyncStateChange: (nextCheck, syncRes) => {
      if (nextCheck === null && syncRes === null) {
        setState({ cloudBanner: null, cloudStatus: null, cloudSyncResult: null })
        return
      }
      const patch = {}
      if (syncRes !== undefined) {
        patch.cloudSyncResult = syncRes
        setConflictsDismissed(false)
      }
      if (nextCheck) {
        const needsBanner = Boolean(
          nextCheck.hasPendingJournal
          || (!nextCheck.offline && !nextCheck.permissionRequired && (nextCheck.hasUpdate || nextCheck.needsFirstSync || nextCheck.hasSecretsUpdate)),
        )
        patch.cloudStatus = nextCheck
        patch.cloudBanner = needsBanner ? nextCheck : null
        if (needsBanner) patch.cloudBannerDismissed = false
      }
      if (Object.keys(patch).length > 0) setState(patch)
    },
    toast,
    isMounted: () => mountedRef.current,
    setBusy,
    setConfig,
    setForm,
    setSnapshots,
    setSnapshotsLoading,
    setTestState,
    setSnapError,
    setPermPrompt,
    setSyncStatus,
    setSyncResult: res => {
      setLocalSyncResult(res)
      setConflictsDismissed(false)
    },
    setFirstSyncPrompt: p => {
      setFirstSyncPrompt(p)
      if (p) setFirstSyncChoice('pull-overwrite')
    },
    setSyncError,
    setMissingBlobError,
    setSecretsResult,
    setMaintenanceResult,
    setGDriveAuthState,
  }), [bridge, cloudApi])

  React.useEffect(() => {
    mountedRef.current = true
    if (!cloudApi) {
      setLoading(false)
      return () => { mountedRef.current = false }
    }
    ;(async () => {
      try {
        const cfg = await cloudApi.getConfig()
        if (!mountedRef.current) return
        setConfig(cfg)
        setForm(formFromConfig(cfg))
        if (cfg?.backendKind === 'r2' || (cfg?.backendKind === 'gdrive' && cfg?.gdrive?.connected)) {
          await Promise.all([
            controller.loadSnapshots(),
            controller.checkUpdates({ config: cfg }, { silent: true }),
          ])
        }
      } catch (err) {
        if (mountedRef.current) toast(err?.message || '读取云端同步配置失败', true)
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    })()
    return () => {
      mountedRef.current = false
      controller.cancelGDriveAuth()
      restoreModalRef.current?.resolve?.({ confirmed: false, publishLatest: false })
    }
  }, [cloudApi, controller])

  React.useEffect(() => {
    if (loading || !cloudPendingAction || !config?.backendKind) return
    if (cloudPendingAction.type === 'first-sync') {
      setFirstSyncPrompt(cloudPendingAction.data)
      setFirstSyncChoice('pull-overwrite')
      setState({ cloudPendingAction: null })
    } else if (cloudPendingAction.type === 'secrets') {
      setState({ cloudPendingAction: null })
      requestAnimationFrame(() => passphraseRef.current?.focus())
    } else if (cloudPendingAction.type === 'error') {
      const err = cloudPendingAction.error
      if (err?.code === 'MISSING_REMOTE_BLOB') {
        setMissingBlobError({ message: err.message, affectedPaths: err.affectedPaths || [] })
      } else if (err?.code === 'HOST_PERMISSION_REQUIRED') {
        setPermPrompt({
          origin: err.origin,
          retry: resolveBannerPermissionRetry(cloudPendingAction.actionKind, { controller, config }),
        })
      }
      setState({ cloudPendingAction: null })
    }
  }, [loading, cloudPendingAction, config, controller])

  if (!cloudApi) return null

  const activeMode = form.backendKind === 'r2' ? 'r2' : form.backendKind === 'gdrive' ? 'gdrive' : 'none'
  const savedR2 = config?.r2 ?? {}
  const savedGDrive = config?.gdrive ?? {}
  const imageR2 = config?.imageHostR2 ?? {}
  const sameBucketConflict = Boolean(
    form.backendKind === 'r2'
    && imageR2.bucket
    && form.bucket.trim()
    && form.bucket.trim() === imageR2.bucket,
  )
  const keepsSavedSecret = Boolean(
    savedR2.hasSecretAccessKey
    && !form.reuseImageR2Credentials
    && form.accountId.trim() === savedR2.accountId
    && form.accessKeyId.trim() === savedR2.accessKeyId,
  )
  const keepsSavedGDriveSecret = Boolean(
    savedGDrive.hasCustomClientSecret
    && form.gdriveCustomClientId.trim() === (savedGDrive.customClientId ?? ''),
  )

  const isDirty = Boolean(config) && (
    (form.backendKind ?? null) !== (config.backendKind ?? null)
    || (form.backendKind === 'r2' && (
      form.accountId.trim() !== (savedR2.accountId ?? '')
      || form.accessKeyId.trim() !== (savedR2.accessKeyId ?? '')
      || Boolean(form.secretAccessKey.trim())
      || form.reuseImageR2Credentials
      || form.bucket.trim() !== (savedR2.bucket ?? '')
      || (form.prefix.trim() || 'dsh-xiaoyue-write-flow-sync') !== (savedR2.prefix || 'dsh-xiaoyue-write-flow-sync')
      || form.privateConfirmed !== Boolean(savedR2.privateConfirmed)
    ))
    || (form.backendKind === 'gdrive' && (
      !savedGDrive.connected
      || form.gdriveCustomClientId.trim() !== (savedGDrive.customClientId ?? '')
      || Boolean(form.gdriveCustomClientSecret.trim())
    ))
  )

  const updateR2Field = (field, value) => {
    setTestState(null)
    setForm(prev => {
      const next = { ...prev, [field]: value }
      if (field === 'secretAccessKey' && value.trim()) {
        next.reuseImageR2Credentials = false
      }
      if (field === 'accountId' && value.trim() !== imageR2.accountId) {
        next.reuseImageR2Credentials = false
      }
      if (field === 'accessKeyId' && value.trim() !== imageR2.accessKeyId) {
        next.reuseImageR2Credentials = false
      }
      return next
    })
  }

  const reuseImageR2 = () => {
    if (!imageR2.available) return
    setTestState(null)
    setForm(prev => ({
      ...prev,
      backendKind: 'r2',
      accountId: imageR2.accountId,
      accessKeyId: imageR2.accessKeyId,
      secretAccessKey: '',
      reuseImageR2Credentials: true,
    }))
  }

  const isSavedR2 = config?.backendKind === 'r2'
  const isSavedGDrive = config?.backendKind === 'gdrive' && Boolean(savedGDrive.connected)
  const isConnectedBackend = isSavedR2 || isSavedGDrive
  const limitMb = Math.round((config?.limits?.maxTotalBytes || 512 * 1024 * 1024) / 1024 / 1024)
  const maxKeep = config?.limits?.maxKeep || 10

  const effectiveSyncStatus = syncStatus ?? storedCloudStatus
  const syncMeta = config?.sync ?? {}
  const baseRevision = effectiveSyncStatus?.localBaseRevision ?? syncMeta.baseRevision ?? null
  const remoteRevision = effectiveSyncStatus?.remoteRevision ?? null
  const hasPendingJournal = Boolean(effectiveSyncStatus?.hasPendingJournal ?? syncMeta.hasPendingJournal)
  const lastSyncedAt = effectiveSyncStatus?.lastSyncedAt ?? syncMeta.lastSyncedAt ?? null
  const deviceName = effectiveSyncStatus?.deviceName || syncMeta.deviceName || HOST_LABELS.dsh
  const secretsRevision = effectiveSyncStatus?.lastSecretsRevision ?? syncMeta.lastSecretsRevision ?? 0
  const syncResult = localSyncResult ?? storedSyncResult
  const hasConflicts = !conflictsDismissed && Boolean(syncResult?.conflicts?.length)

  return (
    <div className="ws-st-section ws-cloud-sync">
      <div className="ws-cloud-head">
        <div>
          <strong>云端增量同步与快照</strong>
          <p className="ws-st-note">按文件哈希增量同步稿件、备稿与图库（大图只传一次），并支持整包云端快照备份与可选端到端加密密钥同步。</p>
        </div>
        <span className={`ws-st-pill ${isDirty ? 'is-pending' : isConnectedBackend ? 'is-ok' : 'is-muted'}`}>
          <i className={`ws-md-dot ${isDirty ? 'is-pinned' : isConnectedBackend ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
          <span>{isDirty ? '有未保存修改' : isSavedR2 ? '已连接 R2 私有桶' : isSavedGDrive ? '已连接 Google Drive' : '未启用'}</span>
        </span>
      </div>

      {loading ? (
        <p className="ws-st-note">正在读取云端存储配置…</p>
      ) : (
        <>
          <div className="ws-st-field">
            <span className="ws-st-label"><span>云端存储后端</span></span>
            <SlidingTabs activeKey={activeMode} className="ws-st-seg" role="radiogroup" aria-label="云端存储后端">
              {BACKEND_OPTIONS.map(opt => {
                const selected = activeMode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={opt.disabled || Boolean(busy)}
                    title={opt.title}
                    className={selected ? 'is-on' : ''}
                    onClick={() => {
                      if (opt.disabled) return
                      setTestState(null)
                      setForm(prev => ({ ...prev, backendKind: opt.id === 'none' ? null : opt.id }))
                    }}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </SlidingTabs>
          </div>

          {form.backendKind === 'r2' ? (
            <div className="ws-st-section">
              {imageR2.available ? (
                <div className="ws-cloud-reuse-bar">
                  <span className="ws-st-note">
                    图床已配置 R2（{imageR2.bucket || '已设账号'}），可复用同一套 Account ID 与 API Key。
                  </span>
                  <button
                    type="button"
                    className="ws-btn ws-st-btn"
                    disabled={Boolean(busy)}
                    onClick={reuseImageR2}
                  >
                    复用图床 R2 Account / Key
                  </button>
                </div>
              ) : null}

              <div className="ws-st-grid-2">
                <label className="ws-st-field">
                  <span className="ws-st-label"><span>Account ID</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="32 位 Cloudflare 账户 ID"
                    value={form.accountId}
                    onChange={e => updateR2Field('accountId', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>Access Key ID</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="在 R2 API 令牌页创建"
                    value={form.accessKeyId}
                    onChange={e => updateR2Field('accessKeyId', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>私有 Bucket</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="例如 dsh-xiaoyue-write-flow-private"
                    value={form.bucket}
                    onChange={e => updateR2Field('bucket', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>目录前缀 Prefix</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="dsh-xiaoyue-write-flow-sync"
                    value={form.prefix}
                    onChange={e => updateR2Field('prefix', e.target.value)}
                  />
                </label>
              </div>

              <label className="ws-st-field">
                <span className="ws-st-label">
                  <span>Secret Access Key</span>
                  {form.reuseImageR2Credentials ? (
                    <span className="ws-st-saved-tag">将复用图床 R2 密钥</span>
                  ) : keepsSavedSecret ? (
                    <span className="ws-st-saved-tag">已保存 {savedR2.secretAccessKeyMask}</span>
                  ) : null}
                </span>
                <CloudSecretInput
                  value={form.secretAccessKey}
                  disabled={Boolean(busy)}
                  placeholder={
                    form.reuseImageR2Credentials
                      ? '将复用图床 R2 Secret Access Key（或输入新密钥覆盖）'
                      : keepsSavedSecret
                        ? '已保存，留空保持不变'
                        : '粘贴 R2 Secret Access Key'
                  }
                  onChange={e => updateR2Field('secretAccessKey', e.target.value)}
                />
              </label>

              {sameBucketConflict ? (
                <p className="ws-st-text-bad">
                  同步桶不能与公网图床 R2 Bucket（{imageR2.bucket}）同名，请单独新建一个私有 Bucket。
                </p>
              ) : null}

              <div className="ws-st-callout ws-cloud-risk">
                <strong>私有桶安全确认</strong>
                <p>云端同步与快照包含全部文章、草稿与备稿素材。客户端无法自动验证 Bucket 是否绑定了公网域名或开启 r2.dev，请务必仅使用未公开访问的私有 Bucket。</p>
                <label className="ws-backup-check">
                  <input
                    type="checkbox"
                    checked={form.privateConfirmed}
                    disabled={Boolean(busy)}
                    onChange={e => updateR2Field('privateConfirmed', e.target.checked)}
                  />
                  <span>我已确认该 Bucket 为私有且未开启公网访问</span>
                </label>
              </div>

              <div className="ws-st-action-bar">
                <button
                  type="button"
                  className="ws-btn ws-st-btn"
                  disabled={Boolean(busy) || sameBucketConflict}
                  onClick={() => void controller.runTest({ form, config })}
                >
                  {busy === 'test' || testState?.running ? '正在测试…' : '测试连接'}
                </button>
                <button
                  type="button"
                  className="ws-btn is-primary ws-st-btn"
                  disabled={Boolean(busy) || sameBucketConflict || !form.privateConfirmed}
                  onClick={() => void controller.saveConfig({ form, config })}
                >
                  {busy === 'save' ? '正在保存…' : '保存配置'}
                </button>
                {testState?.ok ? (
                  <span className="ws-st-receipt is-ok">
                    <DialogIcon name="check" size={13} />
                    <span>连接可用</span>
                  </span>
                ) : null}
              </div>

              {testState?.error ? <p className="ws-st-text-bad">{testState.error}</p> : null}
            </div>
          ) : form.backendKind === 'gdrive' ? (
            <div className="ws-st-section">
              <div className={`ws-st-sub-pass${isSavedGDrive ? ' is-ready' : ''}`}>
                <div className="ws-st-sub-pass-head">
                  <span className={`ws-st-sub-seal${isSavedGDrive ? ' is-on' : ''}`} aria-hidden="true">
                    {isSavedGDrive
                      ? String(savedGDrive.accountEmail || savedGDrive.accountSub || 'G').slice(0, 1).toUpperCase()
                      : <DialogIcon name="user" size={16} />}
                  </span>
                  <div className="ws-st-sub-ident">
                    <strong>
                      {isSavedGDrive
                        ? (savedGDrive.accountEmail || savedGDrive.accountSub)
                        : 'Google Drive 私有同步目录'}
                    </strong>
                    <span>
                      {isSavedGDrive
                        ? `目录：${savedGDrive.rootFolderName || 'Xiaoyue Write Flow Sync'}（${savedGDrive.mode === 'custom' ? '自定义 Client ID' : '官方授权'}）`
                        : '仅申请最小权限 drive.file，只读写「Xiaoyue Write Flow Sync」目录，不访问其他云盘文件。'}
                    </span>
                  </div>
                  <span className={`ws-st-pill ${isSavedGDrive ? 'is-ok' : 'is-muted'}`}>
                    <i className={`ws-md-dot ${isSavedGDrive ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
                    <span>{isSavedGDrive ? '已连接' : '未连接'}</span>
                  </span>
                </div>

                <div className="ws-st-sub-pass-foot">
                  <div className="ws-st-action-bar">
                    <button
                      type="button"
                      className={`ws-btn${isSavedGDrive ? '' : ' is-primary'} ws-st-btn`}
                      disabled={Boolean(busy)}
                      onClick={() => void controller.connectGDrive({ form, config })}
                    >
                      {busy === 'gdrive-connect'
                        ? '正在授权…'
                        : isSavedGDrive
                          ? '重新授权'
                          : '连接 Google Drive'}
                    </button>
                    {isSavedGDrive ? (
                      <button
                        type="button"
                        className="ws-btn ws-st-btn"
                        disabled={Boolean(busy)}
                        onClick={() => void controller.runTest({ form, config })}
                      >
                        {busy === 'test' || testState?.running ? '正在测试…' : '测试连接'}
                      </button>
                    ) : null}
                    {testState?.ok ? (
                      <span className="ws-st-receipt is-ok">
                        <DialogIcon name="check" size={13} />
                        <span>连接可用{testState.detail ? `（${testState.detail}）` : ''}</span>
                      </span>
                    ) : null}
                  </div>
                  {isSavedGDrive ? (
                    <button
                      type="button"
                      className="ws-st-ghost-btn is-bad"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.disconnectGDrive({ config })}
                    >
                      {busy === 'gdrive-disconnect' ? '正在断开…' : '断开连接'}
                    </button>
                  ) : null}
                </div>

                {gdriveAuthState?.waiting ? (
                  <div className="ws-st-sub-feedback">
                    <p className="ws-st-note" role="status">
                      正在等待浏览器完成 Google Drive 授权…授权成功后本页面会自动刷新连接状态。
                    </p>
                    <div className="ws-st-action-bar">
                      <a className="ws-st-ext-link" href={gdriveAuthState.authUrl} target="_blank" rel="noreferrer">
                        <span>打开授权页</span>
                        <DialogIcon name="arrowUpRight" size={12} />
                      </a>
                      <button
                        type="button"
                        className="ws-st-ghost-btn"
                        onClick={() => void copyText(gdriveAuthState.authUrl, '已复制 Google 授权链接')}
                      >
                        复制授权链接
                      </button>
                      <button
                        type="button"
                        className="ws-st-ghost-btn"
                        onClick={() => controller.cancelGDriveAuth()}
                      >
                        取消等待
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {testState?.error ? <p className="ws-st-text-bad">{testState.error}</p> : null}

              <details
                className="ws-st-fold"
                open={Boolean(form.gdriveCustomClientId.trim() || savedGDrive.hasCustomClientSecret)}
              >
                <summary>高级选项：自定义 OAuth Client ID（可选）</summary>
                <div className="ws-st-fold-body">
                  <p className="ws-st-note">
                    默认使用内置官方 OAuth 客户端；如需在自建 Google Cloud 项目中运行（须开启 Google Drive API 并配置 <code>drive.file</code> scope），可在此填写你自己的 OAuth Client ID。
                    桌面端使用本地回环地址 http://127.0.0.1:&lt;port&gt;/oauth2/callback（GCP 选「桌面应用」类型）。
                  </p>
                  <div className="ws-st-grid-2">
                    <label className="ws-st-field">
                      <span className="ws-st-label"><span>自定义 OAuth Client ID</span></span>
                      <input
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={Boolean(busy)}
                        placeholder="例如 123456-abc.apps.googleusercontent.com"
                        value={form.gdriveCustomClientId}
                        onChange={e => {
                          setTestState(null)
                          setForm(prev => ({ ...prev, gdriveCustomClientId: e.target.value }))
                        }}
                      />
                    </label>
                    <label className="ws-st-field">
                      <span className="ws-st-label">
                        <span>Client Secret（桌面应用可选）</span>
                        {keepsSavedGDriveSecret ? (
                          <span className="ws-st-saved-tag">已保存 {savedGDrive.customClientSecretMask}</span>
                        ) : null}
                      </span>
                      <CloudSecretInput
                        value={form.gdriveCustomClientSecret}
                        disabled={Boolean(busy)}
                        placeholder={keepsSavedGDriveSecret ? '已保存，留空保持不变' : '按需填写 Google Client Secret'}
                        onChange={e => {
                          setTestState(null)
                          setForm(prev => ({ ...prev, gdriveCustomClientSecret: e.target.value }))
                        }}
                      />
                    </label>
                  </div>
                </div>
              </details>
            </div>
          ) : (
            <>
              <p className="ws-st-note">选择「Cloudflare R2 私有桶」或「Google Drive」即可开启文件级增量同步与整包云端快照备份，凭证仅保存在本机 `.sync-config.json` 中。</p>
              {config?.backendKind ? (
                <div className="ws-st-action-bar">
                  <button
                    type="button"
                    className="ws-btn is-primary ws-st-btn"
                    disabled={Boolean(busy)}
                    onClick={() => void controller.saveConfig({ form, config })}
                  >
                    {busy === 'save' ? '正在保存…' : '保存停用设置'}
                  </button>
                </div>
              ) : null}
            </>
          )}

          {permPrompt ? (
            <div className="ws-cloud-perm" role="alert">
              <span>需要授权访问 <code>{permPrompt.origin}</code> 才能连接你的 R2 存储桶。</span>
              <button
                type="button"
                className="ws-btn is-primary ws-st-btn"
                disabled={Boolean(busy)}
                onClick={() => void controller.authorizeAndRetry(permPrompt)}
              >
                {busy === 'perm' ? '正在授权…' : '授权访问并重试'}
              </button>
            </div>
          ) : null}

          {isConnectedBackend ? (
            <>
              <div className="ws-cloud-snapshots ws-cloud-sync-panel">
                <div className="ws-cloud-snap-head">
                  <div>
                    <strong>增量同步状态</strong>
                    <p className="ws-st-note">
                      设备：{deviceName} · 版本：{baseRevision != null ? `第 ${baseRevision} 版` : '未建立基线'}
                      {remoteRevision != null ? `（云端第 ${remoteRevision} 版）` : ''}
                      {` · 上次同步：${lastSyncedAt ? formatSnapshotTime(lastSyncedAt) : '尚未同步'}`}
                    </p>
                  </div>
                  <div className="ws-st-action-bar">
                    <button
                      type="button"
                      className="ws-btn ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.checkUpdates({ config })}
                    >
                      {busy === 'check' ? '检查中…' : '检查更新'}
                    </button>
                    <button
                      type="button"
                      className="ws-btn is-primary ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.runSync({ config })}
                    >
                      {busy === 'sync' ? '正在同步…' : '立即同步'}
                    </button>
                  </div>
                </div>

                {hasPendingJournal ? (
                  <div className="ws-cloud-callout is-warn" role="status">
                    <div>
                      <strong>检测到上次同步中断</strong>
                      <p className="ws-st-note">存在未完成的同步恢复日志（.sync-journal.json），建议立即完成恢复以确保本地与云端状态一致。</p>
                    </div>
                    <button
                      type="button"
                      className="ws-btn is-primary ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.recoverJournal({ config })}
                    >
                      {busy === 'recover' ? '正在恢复…' : '完成上次中断同步恢复'}
                    </button>
                  </div>
                ) : effectiveSyncStatus?.needsFirstSync ? (
                  <p className="ws-st-note">本机暂无同步基线而云端已有数据，点击「立即同步」后可选择覆盖或合并方式。</p>
                ) : effectiveSyncStatus?.hasUpdate ? (
                  <p className="ws-st-note">
                    云端有来自 {effectiveSyncStatus.remoteUpdatedBy?.deviceName || '其他设备'} 的新改动，点击「立即同步」即可拉取并合并。
                  </p>
                ) : null}

                {missingBlobError ? (
                  <div className="ws-cloud-callout is-bad" role="alert">
                    <div>
                      <strong>云端缺失文件对象（MISSING_REMOTE_BLOB）</strong>
                      <p className="ws-st-note">{missingBlobError.message}</p>
                      {missingBlobError.affectedPaths?.length ? (
                        <p className="ws-st-note">受影响路径：{missingBlobError.affectedPaths.join('、')}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="ws-btn is-primary ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.repairBlobs({ config })}
                    >
                      {busy === 'repair' ? '正在修复…' : '修复云端缺失对象'}
                    </button>
                  </div>
                ) : null}

                {syncError && !missingBlobError ? <p className="ws-st-text-bad">{syncError}</p> : null}

                {hasConflicts ? (
                  <ConflictSummaryPanel
                    conflicts={syncResult.conflicts}
                    onDismiss={() => setConflictsDismissed(true)}
                  />
                ) : null}
              </div>

              <div className="ws-cloud-snapshots ws-cloud-secrets-panel">
                <div className="ws-cloud-snap-head">
                  <div>
                    <strong>API 密钥端到端加密同步（可选）</strong>
                    <p className="ws-st-note">
                      默认关闭（密钥永不上传）。开启后通过 PBKDF2-SHA256 + AES-256-GCM 加密写入云端 <code>sync/secrets.enc.json</code>；同步口令仅存当前页面会话内存，绝不落盘或上传。
                    </p>
                  </div>
                </div>

                <label className="ws-backup-check">
                  <input
                    type="checkbox"
                    checked={Boolean(config.encryptSecrets)}
                    disabled={Boolean(busy)}
                    onChange={e => void controller.toggleEncryptSecrets(e.target.checked, { config })}
                  />
                  <span>启用端到端加密同步 API 密钥（encryptSecrets）</span>
                </label>

                {config.encryptSecrets ? (
                  <div className="ws-st-section">
                    <div className="ws-st-field">
                      <span className="ws-st-label">
                        <span>同步口令（仅存当前会话内存）</span>
                        <span className="ws-st-saved-tag">
                          {secretsRevision > 0 ? `已同步第 ${secretsRevision} 版` : '尚未同步密钥'}
                          {effectiveSyncStatus?.hasSecretsUpdate ? ' · 云端有新密钥' : ''}
                        </span>
                      </span>
                      <CloudSecretInput
                        inputRef={passphraseRef}
                        value={passphrase}
                        disabled={Boolean(busy)}
                        autoComplete="new-password"
                        placeholder="输入至少 8 位同步口令（仅驻留内存，关闭页面即清除）"
                        onChange={e => setPassphrase(e.target.value)}
                        onEnter={() => void controller.syncSecrets({ passphrase, config })}
                      />
                    </div>

                    <div className="ws-st-action-bar">
                      <button
                        type="button"
                        className="ws-btn is-primary ws-st-btn"
                        disabled={Boolean(busy)}
                        onClick={() => void controller.syncSecrets({ passphrase, config })}
                      >
                        {busy === 'secrets-sync' ? '正在同步密钥…' : '同步加密密钥'}
                      </button>
                      <button
                        type="button"
                        className="ws-st-ghost-btn"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setResetOpen(v => !v)
                          setNewPassphrase('')
                        }}
                      >
                        忘记口令 · 重置云端加密密钥
                      </button>
                    </div>

                    {secretsResult?.conflicts?.length ? (
                      <p className="ws-st-note">
                        密钥冲突已按云端最新值覆盖：{secretsResult.conflicts.join('、')}
                      </p>
                    ) : null}

                    {resetOpen ? (
                      <div className="ws-st-callout ws-cloud-reset-box">
                        <strong>重置云端加密密钥</strong>
                        <p>此操作将使用新口令生成全新密钥世代（不影响任何稿件正文与图库），并覆盖云端 <code>sync/secrets.enc.json</code>。其他设备下次需输入新口令。</p>
                        <CloudSecretInput
                          value={newPassphrase}
                          disabled={Boolean(busy)}
                          autoComplete="new-password"
                          placeholder="输入新的同步口令（至少 8 位）"
                          onChange={e => setNewPassphrase(e.target.value)}
                        />
                        <div className="ws-st-action-bar">
                          <button
                            type="button"
                            className="ws-btn ws-st-btn"
                            disabled={Boolean(busy)}
                            onClick={() => { setResetOpen(false); setNewPassphrase('') }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="ws-btn is-danger-solid ws-st-btn"
                            disabled={Boolean(busy)}
                            onClick={async () => {
                              const res = await controller.resetSecrets({ newPassphrase, config }, { confirmed: true })
                              if (res) {
                                setPassphrase(newPassphrase)
                                setNewPassphrase('')
                                setResetOpen(false)
                              }
                            }}
                          >
                            {busy === 'secrets-reset' ? '正在重置…' : '确认重置云端加密密钥'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="ws-cloud-snapshots">
                <div className="ws-cloud-snap-head">
                  <div>
                    <strong>云端快照列表</strong>
                    <p className="ws-st-note">不含 API 密钥；单包上限 {limitMb} MB，最多保留最近 {maxKeep} 份并自动轮转。</p>
                  </div>
                  <div className="ws-st-action-bar">
                    <button
                      type="button"
                      className="ws-btn ws-st-btn"
                      disabled={Boolean(busy) || snapshotsLoading}
                      onClick={() => void controller.refreshSnapshots({ config })}
                    >
                      {snapshotsLoading ? '刷新中…' : '刷新'}
                    </button>
                    <button
                      type="button"
                      className="ws-btn is-primary ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.createSnapshot({ config })}
                    >
                      {busy === 'create' ? '正在备份…' : '立即备份快照到云端'}
                    </button>
                  </div>
                </div>

                {snapError ? <p className="ws-st-text-bad">{snapError}</p> : null}

                {snapshotsLoading && !snapshots.length ? (
                  <p className="ws-st-note">正在加载云端快照列表…</p>
                ) : !snapshots.length ? (
                  <p className="ws-st-note">云端暂无快照，点击右上角「立即备份快照到云端」即可创建第一份。</p>
                ) : (
                  <div className="ws-cloud-snap-list" role="list">
                    {snapshots.map(snap => {
                      const hostLabel = HOST_LABELS[snap.host] || snap.host || '未知来源'
                      const deviceInfo = snap.deviceName && snap.deviceName !== hostLabel && snap.deviceName !== snap.host
                        ? `${hostLabel} · ${snap.deviceName}`
                        : hostLabel
                      const isRestoringThis = busy === `restore:${snap.key}` || busy === `inspect:${snap.key}`
                      const isDeletingThis = busy === `delete:${snap.key}`
                      return (
                        <div key={snap.key} className="ws-cloud-snap-row" role="listitem">
                          <div className="ws-cloud-snap-meta">
                            <strong>{formatSnapshotTime(snap.exportedAt)}</strong>
                            <span className="ws-st-note">
                              {deviceInfo}
                              {snap.appVersion ? ` · v${snap.appVersion}` : ''}
                              {` · ${snap.fileCount ?? 0} 个文件 · ${formatBytes(snap.bytes)}`}
                            </span>
                          </div>
                          <div className="ws-cloud-snap-acts">
                            <button
                              type="button"
                              className="ws-btn ws-st-btn"
                              disabled={Boolean(busy)}
                              onClick={() => void controller.restoreSnapshot(snap, { config, syncStatus: effectiveSyncStatus })}
                            >
                              {isRestoringThis ? '正在恢复…' : '恢复'}
                            </button>
                            <button
                              type="button"
                              className="ws-st-ghost-btn is-bad"
                              disabled={Boolean(busy)}
                              onClick={() => void controller.deleteSnapshot(snap, { config })}
                            >
                              {isDeletingThis ? '删除中…' : '删除'}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="ws-cloud-snapshots ws-cloud-maint">
                <div className="ws-cloud-snap-head">
                  <div>
                    <strong>云端存储维护</strong>
                    <p className="ws-st-note">安全清理超过 7 天宽限期的孤儿历史文件，或在发生对象缺失时从本机补传修复。</p>
                  </div>
                  <div className="ws-st-action-bar">
                    <button
                      type="button"
                      className="ws-btn ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.runGc({ config })}
                    >
                      {busy === 'gc' ? '清理中…' : '清理云端冗余缓存 (GC)'}
                    </button>
                    <button
                      type="button"
                      className="ws-btn ws-st-btn"
                      disabled={Boolean(busy)}
                      onClick={() => void controller.repairBlobs({ config })}
                    >
                      {busy === 'repair' ? '修复中…' : '修复云端缺失对象'}
                    </button>
                  </div>
                </div>
                {maintenanceResult?.kind === 'gc' ? (
                  <p className="ws-st-note">
                    {maintenanceResult.aborted
                      ? '上次 GC 检测到云端清单在清理前已更新，已安全中止（删除 0 个对象）。'
                      : `上次 GC 结果：删除 ${maintenanceResult.deleted ?? 0} 个过期对象，保留 ${maintenanceResult.skipped ?? 0} 个活跃或宽限期内对象。`}
                  </p>
                ) : maintenanceResult?.kind === 'repair' ? (
                  <p className="ws-st-note">
                    {`上次修复检查 ${maintenanceResult.totalChecked ?? 0} 个对象：已修复 ${maintenanceResult.repaired?.length ?? 0} 个，仍缺失 ${maintenanceResult.stillMissing?.length ?? 0} 个。`}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      )}

      <FirstSyncModal
        prompt={firstSyncPrompt}
        choice={firstSyncChoice}
        onChoice={setFirstSyncChoice}
        busy={busy === 'sync' || busy === 'recover'}
        onCancel={() => setFirstSyncPrompt(null)}
        onConfirm={strategy => {
          void controller.runSync({ config, firstSyncStrategy: strategy })
        }}
      />

      <SnapshotRestoreModal
        modal={restoreModal}
        busy={Boolean(busy && String(busy).startsWith('restore:'))}
        onTogglePublishLatest={checked => setRestoreModal(prev => (prev ? { ...prev, publishLatest: checked } : prev))}
        onCancel={() => {
          const current = restoreModal
          setRestoreModal(null)
          current?.resolve?.({ confirmed: false, publishLatest: false })
        }}
        onConfirm={() => {
          const current = restoreModal
          setRestoreModal(null)
          current?.resolve?.({ confirmed: true, publishLatest: Boolean(current.publishLatest) })
        }}
      />
    </div>
  )
}

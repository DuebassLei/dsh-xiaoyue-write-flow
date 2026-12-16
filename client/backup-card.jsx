// 「设置 → 工作区备份与恢复」：.zip 导出（默认不含密钥）、导入前预检与确认，备份可跨端恢复。
// 走 /dsh-xiaoyue-write-flow/backup/* 接口。
import React from 'react'
import { CloudSyncCard } from './cloud-sync-card.jsx'
import { apiUrl, getHostBridge } from './runtime.js'
import { confirmAction, refresh, toast } from './state.js'

const mb = bytes => `${(Number(bytes || 0) / 1024 / 1024).toFixed(1)} MB`
const HOST_LABELS = { dsh: 'DSH' }

async function call(path, init) {
  const res = await fetch(apiUrl(path), init)
  if (res.ok) return res
  const body = await res.json().catch(() => null)
  throw Object.assign(new Error(body?.error || `请求失败（${res.status}）`), { status: res.status })
}

const serverBackup = {
  async exportBackup({ includeSecrets }) {
    const res = await call('backup/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ includeSecrets }) })
    if (/json/.test(res.headers.get('content-type') || '')) return (await res.json())
    const filename = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'dsh-xiaoyue-write-flow-backup.zip'
    return { bytes: await res.arrayBuffer(), filename }
  },
  inspectBackup: async file => (await call('backup/inspect', { method: 'POST', body: file })).json(),
  restoreBackup: async (file, { allowSecrets }) => (await call(`backup/restore${allowSecrets ? '?secrets=1' : ''}`, { method: 'POST', body: file })).json(),
}

function download(bridge, blob, filename) {
  if (typeof bridge?.downloadBlob === 'function') return bridge.downloadBlob(blob, filename)
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function BackupCard() {
  const bridge = getHostBridge()
  const api = serverBackup
  const [includeSecrets, setIncludeSecrets] = React.useState(false)
  const [busy, setBusy] = React.useState(null)
  const fileRef = React.useRef(null)

  const exportZip = async () => {
    if (includeSecrets && !(await confirmAction('备份将包含朱雀、生图、图床、公众号与模型服务商的 API 密钥。仅用于个人换机迁移，请妥善保管这个文件。继续导出？', { title: '导出含密钥的备份', confirmText: '导出' }))) return
    setBusy('export')
    try {
      const { bytes, filename, saved } = await api.exportBackup({ includeSecrets })
      if (saved) toast(`已导出到 ${saved.displayPath || saved.path}`)
      else {
        await download(bridge, new Blob([bytes], { type: 'application/zip' }), filename)
        toast(`已导出 ${filename}`)
      }
    } catch (err) {
      toast(err?.message || String(err), true)
    } finally {
      setBusy(null)
    }
  }

  const importZip = async file => {
    if (!file) return
    setBusy('import')
    try {
      const info = await api.inspectBackup(file)
      const from = HOST_LABELS[info.host]
      const lines = [
        `备份时间：${info.exportedAt ? new Date(info.exportedAt).toLocaleString() : '未知'}${info.version ? `（v${info.version}）` : ''}${from ? `，来自 ${from}` : ''}`,
        `文件：${info.fileCount} 个`,
        info.includesSecrets
          ? `包含密钥：${info.secretLabels.join('、') || '无'}。恢复后将覆盖本机对应密钥。`
          : '不含密钥：本机已保存的密钥会保留。',
        '恢复会用备份替换当前工作区的稿件与资产，此操作无法撤销。',
      ]
      if (!(await confirmAction(lines.join('\n'), { title: '从备份恢复', confirmText: '恢复', danger: true }))) return
      const out = await api.restoreBackup(file, { allowSecrets: info.includesSecrets })
      await refresh()
      toast(`已恢复 ${out.restoredFiles} 个文件${out.restoredSecrets ? '（含密钥）' : ''}`)
    } catch (err) {
      toast(err?.message || String(err), true)
    } finally {
      setBusy(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="ws-st-section ws-backup">
      <div className="ws-backup-row">
        <div>
          <strong>导出备份（.zip）</strong>
          <p className="ws-st-note">稿件、备稿、图库、封面插图、自定义风格、排期、复盘与非密钥设置。</p>
          <label className="ws-backup-check">
            <input type="checkbox" checked={includeSecrets} disabled={Boolean(busy)} onChange={e => setIncludeSecrets(e.target.checked)} />
            <span>同时包含 API 密钥（仅用于个人换机迁移，请妥善保管）</span>
          </label>
        </div>
        <button type="button" className="ws-btn ws-st-btn" disabled={Boolean(busy)} onClick={() => void exportZip()}>{busy === 'export' ? '正在导出…' : '导出'}</button>
      </div>
      <div className="ws-backup-row">
        <div>
          <strong>从备份恢复</strong>
          <p className="ws-st-note">先校验备份内容并给出摘要，确认后才会替换当前工作区。</p>
        </div>
        <button type="button" className="ws-btn ws-st-btn" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>{busy === 'import' ? '正在恢复…' : '选择 .zip'}</button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={e => void importZip(e.target.files?.[0])} />
      </div>
      <div className="ws-st-divider" />
      <CloudSyncCard
        onWorkspaceRestored={() => {}}
      />
    </div>
  )
}

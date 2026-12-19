// src/backup-routes.js
// /dsh-xiaoyue-write-flow/backup/* 接口。host.js 在 route() 里分流到这里。
import { BACKUP_LIMITS, exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from './backup.js'
import { hasAnyActiveJobLeaseSync } from './job-lease.js'
import { json, readBuffer, readJson } from './http-utils.js'
import { VERSION } from './plugin-meta.js'
import { getDiskVfs, resetWorkspaceStores } from './workspace-reset.js'

export function isBackupPath(path) {
  return path.startsWith('backup/')
}

export async function routeBackup(deps, req, res, path, url, helpers) {
  const { store, hostLabel } = deps

  try {
    const vfs = getDiskVfs(store)
    if (path === 'backup/export') {
      const { includeSecrets = false } = await readJson(req)
      const out = await exportWorkspaceBackup({ vfs, includeSecrets: includeSecrets === true, version: VERSION, host: hostLabel })
      const buffer = Buffer.from(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength)
      // 备份直接写到下载目录。
      if (deps.saveDownload) return json(res, 200, { saved: await deps.saveDownload(buffer, out.filename) })
      res.statusCode = 200
      res.setHeader('content-type', 'application/zip')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('content-disposition', `attachment; filename="${out.filename}"`)
      return res.end(buffer)
    }
    const zip = await readBuffer(req, BACKUP_LIMITS.maxTotalBytes + 64 * 1024 * 1024)
    if (path === 'backup/inspect') return json(res, 200, await inspectWorkspaceBackup(zip))
    if (path === 'backup/restore') {
      const out = await restoreWorkspaceBackup(zip, {
        vfs, allowSecrets: url.searchParams.get('secrets') === '1', isBusy: () => hasAnyActiveJobLeaseSync(store.root),
      })
      resetWorkspaceStores(deps)
      return json(res, 200, out)
    }
  } catch (err) {
    return json(res, err.status || 500, { error: err.message || '备份操作失败' })
  }
  return json(res, 404, { error: '没有这个接口' })
}

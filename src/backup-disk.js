// Disk half of workspace backup: the vfs shape src/backup.js expects, over a real directory.
// Virtual '/workspace/<rel>' maps to '<root>/<rel>'.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomicReplace } from './fs-json.js'
import { withFileLock } from './store.js'

const WS = '/workspace'
const SYNC_CONFIG_VFS_PATH = `${WS}/.sync-config.json`
const WORKSPACE_LOCK_OPTIONS = { timeoutMs: 30_000, staleMs: 35_000 }
const SYNC_CONFIG_LOCK_OPTIONS = { timeoutMs: 30_000, staleMs: 35_000 }
const STAGING = '.restore-staging'
const WIN_TRANSIENT_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

async function readFileWithWindowsRetry(filePath, maxAttempts = 10) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readFile(filePath)
    } catch (err) {
      if (process.platform !== 'win32' || !WIN_TRANSIENT_CODES.has(err?.code) || attempt >= maxAttempts - 1) throw err
      await new Promise(resolve => setTimeout(resolve, Math.min(5 * (attempt + 1), 30)))
    }
  }
}
// Stays in place across a swap: per-machine state (see isHostLocal in backup.js) and lock files other processes hold.
const keepInPlace = name => /^\.(?:jobs|restore-|sync-)/.test(name) || name.endsWith('.lock')

export function createDiskVfs(root) {
  const real = p => {
    if (p !== WS && !p.startsWith(`${WS}/`)) throw new Error(`非工作区路径：${p}`)
    return join(root, p.slice(WS.length))
  }
  async function walk(dir, out) {
    const items = await readdir(real(dir), { withFileTypes: true }).catch(err => { if (err.code === 'ENOENT') return []; throw err })
    for (const item of items) {
      const p = `${dir}/${item.name}`
      if (item.isDirectory()) await walk(p, out)
      else if (item.isFile()) out.push(p) // symlinks and specials never travel
    }
    return out
  }
  const queues = new Map()
  const serializeInProcess = (key, fn) => {
    const prev = queues.get(key) ?? Promise.resolve()
    const run = prev.then(fn, fn)
    const tail = run.catch(() => {}).then(() => {
      if (queues.get(key) === tail) queues.delete(key)
    })
    queues.set(key, tail)
    return run
  }
  const writeFileDirect = (p, data) => {
    const target = real(p)
    if (p === SYNC_CONFIG_VFS_PATH || p.endsWith('.json')) {
      return writeFileAtomicReplace(target, data, { mode: 0o600 })
    }
    return writeFile(target, data)
  }
  let configTxVfs
  const diskVfs = {
    listFiles: dir => walk(dir, []),
    readFile: p => readFileWithWindowsRetry(real(p)),
    writeFile: (p, data) => {
      if (p === SYNC_CONFIG_VFS_PATH) {
        return diskVfs.withLock('sync-config', txVfs => txVfs.writeFile(p, data))
      }
      return writeFileDirect(p, data)
    },
    mkdir: (p, opts) => mkdir(real(p), opts),
    rm: (p, opts) => rm(real(p), opts),
    // Serialize in-process per lock key, and enforce cross-process file locks for workspace-write and sync-config.
    withLock(key, fn) {
      return serializeInProcess(key, async () => {
        if (key === 'workspace-write') {
          await mkdir(root, { recursive: true })
          return withFileLock(join(root, '.sync-workspace.lock'), () => fn(diskVfs), WORKSPACE_LOCK_OPTIONS)
        }
        if (key === 'sync-config') {
          await mkdir(root, { recursive: true })
          return withFileLock(join(root, '.sync-config.json.lock'), () => fn(configTxVfs), SYNC_CONFIG_LOCK_OPTIONS)
        }
        return fn(diskVfs)
      })
    },
    // Swap '<root>/.restore-staging' in for the workspace with renames only, under the store lock.
    // Any failure moves everything back; a leftover .restore-old-* dir is never exported or touched again.
    async replaceTree(from, to, { keep } = {}) {
      if (from !== `${WS}/${STAGING}` || to !== WS) throw new Error('replaceTree: 只支持整体替换工作区')
      const staging = join(root, STAGING)
      const old = join(root, `.restore-old-${Date.now()}`)
      await withFileLock(join(root, '.store.lock'), async () => {
        await mkdir(old)
        const movedOut = []
        const movedIn = []
        try {
          for (const name of await readdir(root)) {
            if (keepInPlace(name) || keep?.(name)) continue
            await rename(join(root, name), join(old, name))
            movedOut.push(name)
          }
          for (const name of await readdir(staging)) {
            await rename(join(staging, name), join(root, name))
            movedIn.push(name)
          }
        } catch (err) {
          for (const name of movedIn) await rename(join(root, name), join(staging, name)).catch(() => {})
          for (const name of movedOut) await rename(join(old, name), join(root, name)).catch(() => {})
          throw err // old dir kept: if a move-back failed, it holds the only copy
        }
      })
      await rm(staging, { recursive: true, force: true })
      await rm(old, { recursive: true, force: true })
    },
    notifyChange() {},
  }
  configTxVfs = { ...diskVfs, writeFile: writeFileDirect }
  return diskVfs
}

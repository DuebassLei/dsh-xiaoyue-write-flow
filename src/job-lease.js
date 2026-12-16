// 跨进程任务互斥租约：存在 <storeRoot>/.jobs/<articleId>.<scope>.json。
// 核心保障：
// 1. 每个 (articleId, scope) 的建锁、过期回收、心跳与释放均由短生命周期 .mutex 串行化，消除 TOCTOU 竞争窗口；
// 2. 完整 JSON 经临时文件 + renameSync/linkSync 原子可见，绝不产生空文件或截断窗口；
// 3. 同机租约优先以持有进程存活（isPidAlive）判定有效性，避免电脑休眠恢复或进程短暂停顿触发心跳超时误抢锁；
//    持有进程一旦崩溃退出（ESRCH）即可被立即安全回收，不死锁。
import { randomUUID } from 'node:crypto'
import { closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

const HOSTNAME = hostname()
const REMOTE_HOST_TTL_MS = 90_000
const SAME_HOST_MAX_AGE_MS = 12 * 60 * 60 * 1000 // 防极端情况下系统重启/PID 回绕的兜底上限
const HEARTBEAT_MS = 15_000
const MUTEX_STALE_MS = 5_000
const MUTEX_TIMEOUT_MS = 5_000
const CORRUPT_GRACE_MS = 5_000
const ID_SAFE_RE = /^[A-Za-z0-9_.:-]{1,120}$/
// Windows 上刚被 unlink 的互斥文件会短暂处于 delete-pending 状态，此时独占创建返回 EPERM/EACCES/EBUSY 而不是 EEXIST。
// 这与「别人正持锁」等价，按竞争退避重试；目录真的不可写时由 assertDirWritableSync 原样抛出权限错误。
const MUTEX_CONTENTION_CODES = process.platform === 'win32'
  ? new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])
  : new Set(['EEXIST'])

const SLEEP_VIEW = new Int32Array(new SharedArrayBuffer(4))
const liveOwners = new Set()
const ownedFiles = new Map() // leaseFile -> { dir, key, ownerId, jobId, timer }
let exitHookRegistered = false

function sleepSync(ms) {
  Atomics.wait(SLEEP_VIEW, 0, 0, Math.max(1, ms))
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

function assertDirWritableSync(dir, originalError) {
  const probe = join(dir, `.probe-${process.pid}-${randomUUID()}`)
  try {
    const fd = openSync(probe, 'wx', 0o600)
    closeSync(fd)
  } catch {
    throw originalError
  } finally {
    try { unlinkSync(probe) } catch {}
  }
}

function jobsDir(storeRoot) {
  return join(storeRoot, '.jobs')
}

function leaseKey(articleId, scope) {
  const safeId = String(articleId ?? '').replace(/[^A-Za-z0-9_-]/g, '_')
  const safeScope = String(scope ?? '').replace(/[^A-Za-z0-9_.-]/g, '_')
  if (!safeId || !safeScope || !ID_SAFE_RE.test(safeId) || !ID_SAFE_RE.test(safeScope)) {
    throw new Error(`非法的任务租约标识：${articleId}/${scope}`)
  }
  return `${safeId}.${safeScope}`
}

function leasePath(dir, key) {
  return join(dir, `${key}.json`)
}

function mutexPath(dir, key) {
  return join(dir, `.${key}.mutex`)
}

function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    return { corrupt: true }
  }
}

function isMutexStale(file) {
  let st
  try {
    st = statSync(file)
  } catch {
    return false
  }
  const age = Date.now() - st.mtimeMs
  if (age > MUTEX_STALE_MS) return true
  const info = readJsonFile(file)
  if (!info) return false
  if (info.corrupt) return age > 1000
  if ((!info.hostname || info.hostname === HOSTNAME) && info.pid && !isPidAlive(info.pid)) {
    return true
  }
  return false
}

function withLeaseMutexSync(dir, key, fn) {
  mkdirSync(dir, { recursive: true })
  const mfile = mutexPath(dir, key)
  const token = randomUUID()
  const payload = JSON.stringify({ pid: process.pid, hostname: HOSTNAME, token, at: Date.now() })
  const deadline = Date.now() + MUTEX_TIMEOUT_MS
  let acquired = false

  while (!acquired) {
    try {
      const fd = openSync(mfile, 'wx', 0o600)
      try {
        writeSync(fd, payload)
      } finally {
        closeSync(fd)
      }
      acquired = true
    } catch (err) {
      if (!MUTEX_CONTENTION_CODES.has(err?.code)) throw err
      if (err.code !== 'EEXIST') assertDirWritableSync(dir, err)
      if (isMutexStale(mfile)) {
        try { unlinkSync(mfile) } catch {}
        continue
      }
      if (Date.now() >= deadline) {
        throw Object.assign(new Error('等待任务互斥锁超时，请稍后重试。'), { status: 409 })
      }
      sleepSync(5 + Math.floor(Math.random() * 10))
    }
  }

  try {
    return fn()
  } finally {
    const cur = readJsonFile(mfile)
    if (cur && !cur.corrupt && cur.token === token && cur.pid === process.pid) {
      try { unlinkSync(mfile) } catch {}
    }
  }
}

function isLeaseLive(record, now = Date.now()) {
  if (!record || typeof record !== 'object') return false
  if (record.pid === process.pid) {
    return Boolean(record.ownerId && liveOwners.has(record.ownerId))
  }
  const heartbeatAt = Number(record.heartbeatAt || 0)
  if (!heartbeatAt) return false

  const sameMachine = !record.hostname || record.hostname === HOSTNAME
  if (sameMachine) {
    // 同机优先核查进程存活：休眠恢复或短暂停顿导致心跳滞后时，只要持有进程仍存活就保持互斥；
    // 一旦进程崩溃（isPidAlive 为 false）则立即回收。
    if (!isPidAlive(record.pid)) return false
    return now - heartbeatAt <= SAME_HOST_MAX_AGE_MS
  }
  return now - heartbeatAt <= REMOTE_HOST_TTL_MS
}

// 必须在持有同一 key 的 withLeaseMutexSync 内调用
function inspectOrReclaimUnderMutex(file) {
  let st
  try {
    st = statSync(file)
  } catch {
    return null
  }
  const record = readJsonFile(file)
  if (!record) return null
  if (record.corrupt) {
    if (Date.now() - st.mtimeMs < CORRUPT_GRACE_MS) {
      return { busy: true, label: '后台任务', host: 'other' }
    }
    try { unlinkSync(file) } catch {}
    return null
  }
  if (!isLeaseLive(record)) {
    try { unlinkSync(file) } catch {}
    return null
  }
  return record
}

function atomicWriteFile(dir, file, payload, { exclusive = false } = {}) {
  const tmpFile = join(dir, `.tmp-${process.pid}-${randomUUID()}.json`)
  writeFileSync(tmpFile, payload, { mode: 0o600 })
  try {
    if (exclusive) {
      try {
        linkSync(tmpFile, file)
      } catch (err) {
        if (err?.code === 'EPERM' || err?.code === 'EXDEV' || err?.code === 'ENOSYS') {
          const fd = openSync(file, 'wx', 0o600)
          try {
            writeSync(fd, payload)
          } finally {
            closeSync(fd)
          }
        } else {
          throw err
        }
      }
    } else {
      renameSync(tmpFile, file)
      return
    }
  } finally {
    try { unlinkSync(tmpFile) } catch {}
  }
}

function releaseUnderMutex(dir, key, file, ownerId, jobId) {
  try {
    withLeaseMutexSync(dir, key, () => {
      const current = readJsonFile(file)
      if (
        current &&
        !current.corrupt &&
        current.pid === process.pid &&
        current.ownerId === ownerId &&
        current.jobId === jobId
      ) {
        try { unlinkSync(file) } catch {}
      }
    })
  } catch {
    // 退出或极端异常时尽力核对后再删
    const current = readJsonFile(file)
    if (
      current &&
      !current.corrupt &&
      current.pid === process.pid &&
      current.ownerId === ownerId &&
      current.jobId === jobId
    ) {
      try { unlinkSync(file) } catch {}
    }
  }
}

function ensureExitHook() {
  if (exitHookRegistered) return
  exitHookRegistered = true
  process.once('exit', () => {
    for (const [file, entry] of ownedFiles.entries()) {
      clearInterval(entry.timer)
      releaseUnderMutex(entry.dir, entry.key, file, entry.ownerId, entry.jobId)
    }
    ownedFiles.clear()
  })
}

export function createJobOwner() {
  const ownerId = randomUUID()
  liveOwners.add(ownerId)
  return ownerId
}

export function disposeJobOwner(ownerId) {
  if (!ownerId) return
  liveOwners.delete(ownerId)
  for (const [file, entry] of ownedFiles.entries()) {
    if (entry.ownerId !== ownerId) continue
    clearInterval(entry.timer)
    ownedFiles.delete(file)
    releaseUnderMutex(entry.dir, entry.key, file, entry.ownerId, entry.jobId)
  }
}

function readOrReclaim(dir, key) {
  const file = leasePath(dir, key)
  const record = readJsonFile(file)
  if (!record) return null
  if (!record.corrupt && isLeaseLive(record)) return record
  return withLeaseMutexSync(dir, key, () => inspectOrReclaimUnderMutex(file))
}

export function readActiveJobLeaseSync(storeRoot, articleId, scope, excludeOwnerId = null) {
  if (!storeRoot || !articleId || !scope) return null
  const dir = jobsDir(storeRoot)
  const key = leaseKey(articleId, scope)
  const record = readOrReclaim(dir, key)
  if (!record) return null
  if (excludeOwnerId && record.ownerId === excludeOwnerId) return null
  return record
}

export function hasAnyActiveJobLeaseSync(storeRoot) {
  if (!storeRoot) return false
  const dir = jobsDir(storeRoot)
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return false
  }
  for (const name of entries) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue
    const key = name.slice(0, -'.json'.length)
    if (readOrReclaim(dir, key)) return true
  }
  return false
}

export function busyLeaseMessage(lease, fallbackLabel = '后台任务') {
  const label = lease?.label || fallbackLabel
  const hostName = lease?.host === 'dsh' ? 'DSH' : '另一个窗口'
  return `这篇稿件正在 ${hostName} 执行「${label}」，请等待完成后再试。`
}

export function acquireJobLeaseSync(storeRoot, articleId, scope, {
  ownerId = null,
  host = 'dsh',
  label = '后台任务',
  kind = scope,
  jobId = randomUUID(),
  heartbeatMs = HEARTBEAT_MS,
} = {}) {
  const dir = jobsDir(storeRoot)
  const key = leaseKey(articleId, scope)
  const file = leasePath(dir, key)
  mkdirSync(dir, { recursive: true })
  ensureExitHook()
  const effectiveOwner = ownerId || createJobOwner()
  const record = {
    articleId,
    scope,
    kind,
    jobId,
    label,
    host,
    hostname: HOSTNAME,
    ownerId: effectiveOwner,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    heartbeatAt: Date.now(),
  }

  // 在同一个 per-key mutex 内完成「检查/回收过期锁 + 原子建新锁」，彻底消除双进程同时接管旧锁时的误删竞争
  withLeaseMutexSync(dir, key, () => {
    const active = inspectOrReclaimUnderMutex(file)
    if (active) {
      throw Object.assign(new Error(busyLeaseMessage(active, label)), {
        status: 409,
        code: 'CROSS_HOST_JOB_BUSY',
        activeLease: active,
      })
    }
    atomicWriteFile(dir, file, JSON.stringify(record), { exclusive: true })
  })

  const intervalMs = Math.max(50, Number(heartbeatMs) || HEARTBEAT_MS)
  const timer = setInterval(() => {
    if (!ownedFiles.has(file)) return
    try {
      withLeaseMutexSync(dir, key, () => {
        const current = readJsonFile(file)
        if (
          !current ||
          current.corrupt ||
          current.pid !== process.pid ||
          current.ownerId !== effectiveOwner ||
          current.jobId !== jobId
        ) {
          return
        }
        record.heartbeatAt = Date.now()
        atomicWriteFile(dir, file, JSON.stringify(record), { exclusive: false })
      })
    } catch {}
  }, intervalMs)
  timer.unref?.()
  ownedFiles.set(file, { dir, key, ownerId: effectiveOwner, jobId, timer })

  let released = false
  return {
    lease: record,
    release() {
      if (released) return
      released = true
      const entry = ownedFiles.get(file)
      if (entry && entry.ownerId === effectiveOwner && entry.jobId === jobId) {
        clearInterval(entry.timer)
        ownedFiles.delete(file)
      } else {
        clearInterval(timer)
      }
      releaseUnderMutex(dir, key, file, effectiveOwner, jobId)
    },
  }
}

// JSON 文件的可靠读写：先 fsync 临时文件再替换，并保留上一版；读坏文件时回退备份或隔离，绝不当成空文件。
import { randomBytes } from 'node:crypto'
import { access, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'

const WIN_TRANSIENT_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/**
 * Windows NTFS 在目标文件被并发读取（或安全软件扫描）短暂占用时，rename 可能返回 EPERM/EACCES/EBUSY。
 * 短退避重试可平滑吸收该瞬时句柄竞争，同时保持 POSIX 零额外开销。
 */
export async function renameWithRetry(from, to, { renameImpl = rename, retry = process.platform === 'win32', maxAttempts = 15 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      await renameImpl(from, to)
      return
    } catch (err) {
      if (!retry || !WIN_TRANSIENT_CODES.has(err?.code) || attempt >= maxAttempts - 1) throw err
      await new Promise(resolve => setTimeout(resolve, Math.min(5 * (attempt + 1), 40)))
    }
  }
}

/**
 * Atomically replace a file via temp write + fsync + single rename (zero ENOENT gap on POSIX).
 */
export async function writeFileAtomicReplace(file, data, { mode = 0o600 } = {}) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const handle = await open(tmp, 'w', mode)
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await renameWithRetry(tmp, file)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

export async function writeJsonAtomic(file, value, { indent = 1 } = {}) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const handle = await open(tmp, 'w', 0o600)
  try {
    await handle.writeFile(JSON.stringify(value, null, indent))
    await handle.sync()
  } finally {
    await handle.close()
  }
  // 两次 rename 之间主文件短暂不存在，读取方会落到 .bak，因此任何时刻至少有一份完整数据。
  // 先确认主文件存在再备份，兼容部分 Agent 沙箱 FS shim 将不存在源文件的 rename ENOENT 错映射为 EIO。
  if (await access(file).then(() => true, () => false)) {
    await renameWithRetry(file, `${file}.bak`).catch(err => { if (err.code !== 'ENOENT') throw err })
  }
  await renameWithRetry(tmp, file)
}

async function parseFile(file) {
  try {
    return { ok: true, value: JSON.parse(await readFile(file, 'utf8')) }
  } catch (err) {
    if (err.code === 'ENOENT') return { ok: false, missing: true }
    if (err instanceof SyntaxError) return { ok: false, missing: false }
    throw err
  }
}

/** @returns {Promise<{status: 'ok'|'backup'|'missing'|'corrupt', value: any}>} */
export async function readJsonSafe(file) {
  const main = await parseFile(file)
  if (main.ok) return { status: 'ok', value: main.value }
  const backup = await parseFile(`${file}.bak`)
  if (backup.ok) return { status: 'backup', value: backup.value }
  if (main.missing) return { status: backup.missing ? 'missing' : 'corrupt', value: undefined }
  await rename(file, `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  return { status: 'corrupt', value: undefined }
}

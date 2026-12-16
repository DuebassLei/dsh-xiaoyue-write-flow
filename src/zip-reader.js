import { crc32 } from './zip.js'

const MAX_FILE = 50 * 1024 * 1024
const MAX_TOTAL = 100 * 1024 * 1024

const fail = msg => Object.assign(new Error(msg), { status: 400 })
const corrupt = () => fail('ZIP 文件损坏或无效')

function safeName(name) {
  if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0') ||
      /^[a-zA-Z]:/.test(name) || name.split('/').includes('..')) {
    throw fail(`ZIP 条目路径不安全: ${name}`)
  }
}

async function inflate(data, limit) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await reader.cancel()
        throw fail('ZIP 条目解压后超过大小上限')
      }
      chunks.push(value)
    }
  } catch (err) {
    throw err.status ? err : corrupt()
  }
  const out = new Uint8Array(size)
  let pos = 0
  for (const c of chunks) { out.set(c, pos); pos += c.length }
  return out
}

export async function readZipEntries(bytes, {
  maxEntries = 5000, maxFileBytes = MAX_FILE, maxTotalBytes = MAX_TOTAL, include,
} = {}) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const decoder = new TextDecoder('utf-8', { fatal: true })

  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw corrupt()
  const count = view.getUint16(eocd + 10, true)
  let pos = view.getUint32(eocd + 16, true)
  if (count > maxEntries) throw fail('ZIP 条目数超过上限')

  // Validate every central directory record before decompressing anything.
  const plan = []
  let declaredTotal = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || view.getUint32(pos, true) !== 0x02014b50) throw corrupt()
    const flags = view.getUint16(pos + 8, true)
    const method = view.getUint16(pos + 10, true)
    const crc = view.getUint32(pos + 16, true)
    const csize = view.getUint32(pos + 20, true)
    const usize = view.getUint32(pos + 24, true)
    const nameLen = view.getUint16(pos + 28, true)
    const next = pos + 46 + nameLen + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true)
    const local = view.getUint32(pos + 42, true)
    if (next > buf.length) throw corrupt()
    let name
    try { name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen)) } catch { throw corrupt() }
    if (include && !include(name)) { pos = next; continue }
    safeName(name)
    if (plan.some(p => p.name === name)) throw fail(`ZIP 条目重复: ${name}`)
    if (flags & 1) throw fail('不支持加密的 ZIP 条目')
    if (method !== 0 && method !== 8) throw fail('不支持的 ZIP 压缩方式')
    if (usize > maxFileBytes) throw fail('ZIP 条目超过单文件大小上限')
    declaredTotal += usize
    if (declaredTotal > maxTotalBytes) throw fail('ZIP 解压总大小超过上限')
    plan.push({ name, method, crc, csize, usize, local })
    pos = next
  }

  const entries = new Map()
  let total = 0
  for (const { name, method, crc, csize, usize, local } of plan) {
    if (local + 30 > buf.length || view.getUint32(local, true) !== 0x04034b50) throw corrupt()
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (start + csize > buf.length) throw corrupt()
    if (name.endsWith('/')) continue
    const raw = buf.subarray(start, start + csize)
    const data = method === 0 ? raw.slice() : await inflate(raw, Math.min(maxFileBytes, maxTotalBytes - total))
    if (data.length !== usize || crc32(data) !== crc) throw corrupt()
    total += data.length
    entries.set(name, data)
  }
  return entries
}

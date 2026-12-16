// IndexedDB-backed virtual filesystem exposing the subset of node:fs/promises that src/ uses.
import { Buffer } from 'node:buffer'
import { dirname, resolve } from './shims/path.js'
import { fileURLToPath } from './shims/url.js'

const DB_NAME = 'dsh-xiaoyue-write-flow-vfs'
const STORE = 'entries'
const TEXT = new TextEncoder()

function fsError(code, syscall, path) {
  return Object.assign(new Error(`${code}: ${syscall} '${path}'`), { code, syscall, path, errno: code })
}

export function createMemoryIdbBackend() {
  const map = new Map()
  return {
    async get(path) { return map.get(path) },
    async put(entry) { map.set(entry.path, entry) },
    async add(entry) {
      if (map.has(entry.path)) throw fsError('EEXIST', 'open', entry.path)
      map.set(entry.path, entry)
    },
    async del(path) { map.delete(path) },
    async batch({ put = [], del = [] }) {
      del.forEach(path => map.delete(path))
      put.forEach(entry => map.set(entry.path, entry))
    },
    async list(prefix) { return [...map.values()].filter(e => e.path.startsWith(prefix)) },
    async clear() { map.clear() },
  }
}

export function createIdbBackend(indexedDB = globalThis.indexedDB, KeyRange = globalThis.IDBKeyRange) {
  let dbPromise
  const db = () => dbPromise ??= new Promise((ok, fail) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'path' })
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = undefined }
      ok(req.result)
    }
    req.onerror = () => fail(req.error)
  }).catch(err => { dbPromise = undefined; throw err })
  // Resolve only once the transaction has committed, so abort/quota failures surface.
  const run = async (mode, fn) => {
    const tx = (await db()).transaction(STORE, mode)
    return new Promise((ok, fail) => {
      let req
      let reqError
      tx.oncomplete = () => ok(req?.result)
      tx.onabort = () => fail(reqError ?? tx.error ?? new Error('IndexedDB transaction aborted'))
      tx.onerror = ev => { reqError = ev.target?.error ?? tx.error }
      req = fn(tx.objectStore(STORE))
    })
  }
  return {
    get: path => run('readonly', s => s.get(path)),
    put: entry => run('readwrite', s => s.put(entry)),
    add: entry => run('readwrite', s => s.add(entry)).catch(err => {
      throw err?.name === 'ConstraintError' ? fsError('EEXIST', 'open', entry.path) : err
    }),
    del: path => run('readwrite', s => s.delete(path)),
    batch: ({ put = [], del = [] }) => run('readwrite', s => {
      del.forEach(path => s.delete(path))
      put.forEach(entry => s.put(entry))
    }),
    list: prefix => run('readonly', s => s.getAll(KeyRange.bound(prefix, `${prefix}\uffff`))),
    clear: () => run('readwrite', s => s.clear()),
  }
}

function makeStats(entry) {
  const dir = entry.kind === 'dir'
  return {
    ino: entry.ino, size: dir ? 0 : entry.size, mtimeMs: entry.mtimeMs, ctimeMs: entry.mtimeMs, mode: dir ? 0o40755 : 0o100644,
    isFile: () => !dir, isDirectory: () => dir, isSymbolicLink: () => false,
  }
}

const isUnder = (path, root) => path === root || path.startsWith(`${root}/`)

export function createVfs({ backend = createIdbBackend(), bundledFiles = {}, locks, channel, rootDir = '/' } = {}) {
  const tmp = createMemoryIdbBackend()
  const bundled = new Map(Object.entries(bundledFiles).map(([p, data], i) => {
    const bytes = typeof data === 'string' ? TEXT.encode(data) : data
    return [p, { path: p, kind: 'file', data: bytes, size: bytes.length, mtimeMs: 0, ino: i + 1 }]
  }))
  const bundledLayer = { get: async p => bundled.get(p), list: async prefix => [...bundled.values()].filter(e => e.path.startsWith(prefix)) }
  const layerOf = p => (isUnder(p, '/tmp') ? tmp : backend)
  const abs = p => resolve(rootDir, (p instanceof URL || /^file:/.test(p) ? fileURLToPath(p) : String(p)).replaceAll('\\', '/'))
  const ROOTS = new Set(['/', '/workspace', '/tmp', '/bundled', '/bundled/skills'])
  const guard = (p, syscall) => {
    const writable = isUnder(p, '/workspace') || isUnder(p, '/tmp')
    if (!writable || bundled.has(p) || [...bundled.keys()].some(k => k.startsWith(`${p}/`))) throw fsError('EACCES', syscall, p)
  }

  // Workspace writes hold the 'workspace-write' lock shared; backup restore holds it exclusive (vfs.withLock), so an edit
  // from another window waits for the restore instead of being overwritten by it. Restore's own staging writes skip it.
  const STAGING = '/workspace/.restore-staging'
  const lockRequest = (name, mode, fn) => {
    const l = locks ?? globalThis.navigator?.locks
    if (l) return l.request(name, { mode }, fn)
    // In-process fallback (tests, no Web Locks): exclusive waits for all before it, shared only for exclusives.
    const q = queues.get(name) ?? { all: Promise.resolve(), excl: Promise.resolve() }
    const run = (mode === 'shared' ? q.excl : q.all).then(fn)
    const settled = run.catch(() => {})
    queues.set(name, mode === 'shared' ? { all: Promise.all([q.all, settled]), excl: q.excl } : { all: settled, excl: settled })
    return run
  }
  const WS_LOCK = 'dsh-xiaoyue-write-flow:workspace-write'
  const inWorkspace = p => isUnder(p, '/workspace') && !isUnder(p, STAGING)
  // A src/ update transaction (withFileLock: create *.lock 'wx' → read → modify → write → unlink) must not have a
  // restore land in the middle, so this window holds the lock shared from lock-file creation to its unlink.
  // One refcounted hold per window: while it is held, this window's writes skip re-requesting (a fresh shared
  // request queued behind a waiting restore would deadlock the transaction holding it).
  let holders = 0
  let holdP = null
  let dropHold = null
  const acquireHold = async () => {
    holders += 1
    holdP ??= new Promise(granted => {
      lockRequest(WS_LOCK, 'shared', () => new Promise(release => { dropHold = release; granted() }))
    })
    await holdP
  }
  const releaseHold = () => {
    holders -= 1
    if (holders === 0) { dropHold(); dropHold = null; holdP = null }
  }
  const txLocks = new Set()
  const isTxLock = p => inWorkspace(p) && p.endsWith('.lock')
  const gated = (paths, fn) => (dropHold || !paths.some(inWorkspace) ? fn() : lockRequest(WS_LOCK, 'shared', fn))

  let lastIno = 0
  const nextIno = () => (lastIno = Math.max(lastIno + 1, Date.now() * 1000))
  const queues = new Map()
  const listeners = new Set()
  const ch = channel === undefined ? (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('dsh-xiaoyue-write-flow-sync')) : channel
  ch?.unref?.()
  ch?.addEventListener('message', ev => listeners.forEach(fn => fn(ev.data)))

  const getEntry = async p => bundled.get(p) ?? await layerOf(p).get(p)
  const descendants = async p => (await Promise.all([backend, tmp, bundledLayer].map(l => l.list(`${p.replace(/\/$/, '')}/`)))).flat()
  async function statEntry(p, syscall) {
    const entry = await getEntry(p)
    if (entry) return entry
    if (ROOTS.has(p) || (await descendants(p)).length) return { kind: 'dir', ino: 0, mtimeMs: 0, size: 0 }
    throw fsError('ENOENT', syscall, p)
  }
  const requireParent = async (p, syscall) => {
    const parent = dirname(p)
    if (ROOTS.has(parent)) return
    if ((await statEntry(parent, syscall)).kind !== 'dir') throw fsError('ENOTDIR', syscall, p)
  }
  const fresh = (path, entry) => ({ path, ino: nextIno(), mtimeMs: Date.now(), ...entry })
  const create = (p, data, exclusive) => gated([p], () => createNow(p, data, exclusive))
  async function createNow(p, data, exclusive) {
    guard(p, 'open')
    await requireParent(p, 'open')
    const existing = await getEntry(p)
    if (existing?.kind === 'dir' || (!existing && (await descendants(p)).length)) throw fsError(exclusive ? 'EEXIST' : 'EISDIR', 'open', p)
    const entry = fresh(p, { kind: 'file', data, size: data.length })
    await layerOf(p)[exclusive ? 'add' : 'put'](entry)
    vfs.notifyChange({ path: p })
  }
  const toBytes = (data, options) => {
    const enc = typeof options === 'string' ? options : options?.encoding
    return typeof data === 'string' ? Uint8Array.from(Buffer.from(data, enc)) : Uint8Array.from(data)
  }
  async function copyFileWith(from, to, mode, createFn) {
    const src = await statEntry(abs(from), 'copyfile')
    if (src.kind === 'dir') throw fsError('EISDIR', 'copyfile', abs(from))
    await createFn(abs(to), Uint8Array.from(src.data), Boolean(mode & 1))
  }
  async function openWith(path, flags, createFn, targetVfs, trackTxLock) {
    const p = abs(path)
    if (trackTxLock && flags.includes('x') && isTxLock(p) && !txLocks.has(p)) {
      await acquireHold()
      try { await createFn(p, new Uint8Array(), true) } catch (err) { releaseHold(); throw err }
      txLocks.add(p)
    } else if (flags.includes('x')) await createFn(p, new Uint8Array(), true)
    else if (flags.includes('a')) await createFn(p, (await getEntry(p))?.data ?? new Uint8Array(), false)
    else if (flags.includes('w')) await createFn(p, new Uint8Array(), false)
    else await statEntry(p, 'open')
    return {
      readFile: options => targetVfs.readFile(p, options),
      writeFile: data => targetVfs.writeFile(p, data),
      sync: async () => {},
      close: async () => {},
    }
  }
  async function mkdtempWith(prefix, targetVfs) {
    const p = abs(`${prefix}${Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(3))).toString('hex')}`)
    await targetVfs.mkdir(p, { recursive: true })
    return p
  }

  // Raw VFS bypasses gated() for exclusive 'workspace-write' transactions; public vfs wraps mutating ops in gated().
  const rawVfs = {
    async init() {},
    async readFile(path, options) {
      const p = abs(path)
      const entry = await statEntry(p, 'open')
      if (entry.kind === 'dir') throw fsError('EISDIR', 'read', p)
      const buf = Buffer.from(entry.data)
      const enc = typeof options === 'string' ? options : options?.encoding
      return enc ? buf.toString(enc) : buf
    },
    writeFile: (path, data, options) => createNow(abs(path), toBytes(data, options), false),
    async mkdir(path, options) {
      const p = abs(path)
      const recursive = options?.recursive
      if (recursive && (p === '/' || p === '/bundled' || p === '/bundled/skills')) return undefined
      guard(p, 'mkdir')
      if (!recursive) {
        await requireParent(p, 'mkdir')
        if (await getEntry(p) || (await descendants(p)).length) throw fsError('EEXIST', 'mkdir', p)
      }
      const chain = []
      for (let a = p; !ROOTS.has(a); a = dirname(a)) chain.unshift(a)
      const put = []
      for (const a of chain) {
        const entry = await getEntry(a)
        if (entry?.kind === 'file') throw fsError(a === p ? 'EEXIST' : 'ENOTDIR', 'mkdir', a)
        if (!entry) put.push(fresh(a, { kind: 'dir', size: 0 }))
      }
      if (put.length) {
        await layerOf(p).batch({ put })
        vfs.notifyChange({ path: p })
      }
      return recursive ? put[0]?.path : undefined
    },
    async readdir(path, options) {
      const p = abs(path)
      if ((await statEntry(p, 'scandir')).kind !== 'dir') throw fsError('ENOTDIR', 'scandir', p)
      const prefix = `${p.replace(/\/$/, '')}/`
      const children = new Map()
      for (const e of await descendants(p)) {
        const rest = e.path.slice(prefix.length)
        const name = rest.split('/')[0]
        if (name && (rest !== name || !children.has(name))) children.set(name, rest === name ? e.kind : 'dir')
      }
      const names = [...children.keys()].sort()
      if (!options?.withFileTypes) return names
      return names.map(name => ({
        name, parentPath: p, path: p,
        isFile: () => children.get(name) === 'file', isDirectory: () => children.get(name) === 'dir', isSymbolicLink: () => false,
      }))
    },
    async stat(path) { return makeStats(await statEntry(abs(path), 'stat')) },
    async lstat(path) { return makeStats(await statEntry(abs(path), 'lstat')) },
    async realpath(path) { const p = abs(path); await statEntry(p, 'realpath'); return p },
    async access(path) { await statEntry(abs(path), 'access') },
    async rename(from, to) {
      const src = abs(from)
      const dst = abs(to)
      guard(src, 'rename'); guard(dst, 'rename')
      if (src === dst) return
      if (layerOf(src) !== layerOf(dst)) throw fsError('EXDEV', 'rename', dst)
      const entry = await getEntry(src)
      const kids = entry?.kind === 'file' ? [] : await descendants(src)
      if (!entry && !kids.length) throw fsError('ENOENT', 'rename', src)
      const srcIsDir = !entry || entry.kind === 'dir'
      if (srcIsDir && isUnder(dst, src)) throw fsError('EINVAL', 'rename', dst)
      await requireParent(dst, 'rename')
      const dstEntry = await getEntry(dst)
      const dstKids = dstEntry?.kind === 'file' ? [] : await descendants(dst)
      if (srcIsDir && dstEntry?.kind === 'file') throw fsError('ENOTDIR', 'rename', dst)
      if (srcIsDir && dstKids.length) throw fsError('ENOTEMPTY', 'rename', dst)
      if (!srcIsDir && (dstEntry?.kind === 'dir' || dstKids.length)) throw fsError('EISDIR', 'rename', dst)
      const moved = [...(entry ? [entry] : []), ...kids]
      await layerOf(dst).batch({
        del: moved.map(e => e.path),
        put: moved.map(e => ({ ...e, path: dst + e.path.slice(src.length) })),
      })
      vfs.notifyChange({ path: dst })
    },
    // Atomically make `to` hold exactly the subtree of `from` (which may live inside `to`, e.g. a staging dir):
    // one backend.batch, i.e. one IndexedDB transaction. No change notification: the caller sends one when done.
    async replaceTree(from, to, { keep } = {}) {
      const src = abs(from)
      const dst = abs(to)
      guard(src, 'rename'); guard(dst, 'rename')
      const layer = layerOf(dst)
      if (layerOf(src) !== layer) throw fsError('EXDEV', 'rename', dst)
      if (src === dst || isUnder(dst, src)) throw fsError('EINVAL', 'rename', dst)
      if ((await getEntry(src))?.kind === 'file' || (await getEntry(dst))?.kind === 'file') throw fsError('ENOTDIR', 'rename', dst)
      const kids = await layer.list(`${src}/`)
      const delDst = (await layer.list(`${dst}/`))
        .map(e => e.path)
        .filter(p => !isUnder(p, src) && !keep?.(p.slice(dst.length + 1)))
      await layer.batch({
        del: [...new Set([...delDst, src, ...kids.map(e => e.path)])],
        put: kids.map(e => ({ ...e, path: dst + e.path.slice(src.length) })),
      })
    },
    async unlink(path) {
      const p = abs(path)
      try {
        guard(p, 'unlink')
        const entry = await getEntry(p)
        if (!entry) throw fsError('ENOENT', 'unlink', p)
        if (entry.kind === 'dir') throw fsError('EISDIR', 'unlink', p)
        await layerOf(p).del(p)
        vfs.notifyChange({ path: p })
      } finally {
        if (txLocks.delete(p)) releaseHold()
      }
    },
    async rm(path, options) {
      const p = abs(path)
      guard(p, 'rm')
      const entry = await getEntry(p)
      const kids = await descendants(p)
      if (!entry && !kids.length) {
        if (options?.force) return
        throw fsError('ENOENT', 'rm', p)
      }
      if ((entry?.kind === 'dir' || kids.length) && !options?.recursive) throw fsError('EISDIR', 'rm', p)
      await layerOf(p).batch({ del: [...kids, ...(entry ? [entry] : [])].map(e => e.path) })
      vfs.notifyChange({ path: p })
    },
    copyFile: (from, to, mode = 0) => copyFileWith(from, to, mode, createNow),
    open: (path, flags = 'r') => openWith(path, flags, createNow, rawVfs, false),
    mkdtemp: prefix => mkdtempWith(prefix, rawVfs),
    async listFiles(prefix = '/') {
      const entries = (await descendants(abs(prefix))).filter(e => e.kind === 'file')
      return entries.map(e => e.path).sort()
    },
    withLock: (key, fn) => lockRequest(`dsh-xiaoyue-write-flow:${key}`, 'exclusive', () => fn(key === 'workspace-write' ? rawVfs : vfs)),
    notifyChange(detail) { ch?.postMessage(detail ?? {}) },
    subscribeChanges(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async resetWorkspace() {
      await Promise.all([backend.clear(), tmp.clear()])
      vfs.notifyChange({ reset: true })
    },
  }
  const vfs = {
    ...rawVfs,
    writeFile: (path, data, options) => create(abs(path), toBytes(data, options), false),
    copyFile: (from, to, mode = 0) => copyFileWith(from, to, mode, create),
    open: (path, flags = 'r') => openWith(path, flags, create, vfs, true),
    mkdtemp: prefix => mkdtempWith(prefix, vfs),
  }
  for (const [name, arity] of [['mkdir', 1], ['rename', 2], ['replaceTree', 2], ['unlink', 1], ['rm', 1]]) {
    const fn = rawVfs[name]
    vfs[name] = (...args) => gated(args.slice(0, arity).map(abs), () => fn(...args))
  }
  return vfs
}

let defaultVfs
export const getDefaultVfs = () => defaultVfs ??= createVfs()
export const setDefaultVfs = vfs => { defaultVfs = vfs }

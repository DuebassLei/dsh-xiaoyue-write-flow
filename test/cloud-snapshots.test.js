import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import {
  SNAPSHOT_LIMITS,
  createCloudSnapshot,
  deleteCloudSnapshot,
  inspectCloudSnapshot,
  listCloudSnapshots,
  restoreCloudSnapshot,
} from '../src/cloud-snapshots.js'

const enc = s => new TextEncoder().encode(s)
const dec = b => new TextDecoder().decode(b)

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

function incompressibleBytes(size, seed = 0x12345678) {
  const out = new Uint8Array(size)
  let x = seed >>> 0
  for (let i = 0; i < size; i += 4) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    out[i] = x & 0xff
    if (i + 1 < size) out[i + 1] = (x >>> 8) & 0xff
    if (i + 2 < size) out[i + 2] = (x >>> 16) & 0xff
    if (i + 3 < size) out[i + 3] = (x >>> 24) & 0xff
  }
  return out
}

test('SNAPSHOT_LIMITS exposes expected byte caps, maxKeep, and multipart threshold', () => {
  assert.equal(SNAPSHOT_LIMITS.desktop, 512 * 1024 * 1024)
  assert.equal(SNAPSHOT_LIMITS.maxKeep, 10)
  assert.equal(SNAPSHOT_LIMITS.multipartThreshold, 8 * 1024 * 1024)
})

test('createCloudSnapshot checks isBusy before and inside lock, and exports via txVfs', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:busy')
  await vfs.writeFile('/workspace/index.json', enc('{"format":2,"order":[]}'))

  // Busy before acquiring lock -> 409 without entering withLock
  let lockEntered = 0
  const spyVfsBefore = {
    ...vfs,
    withLock(key, fn) {
      lockEntered++
      return vfs.withLock(key, fn)
    },
  }
  await assert.rejects(
    () => createCloudSnapshot({ vfs: spyVfsBefore, backend, host: 'dsh', deviceId: 'd1', isBusy: () => true }),
    err => err.status === 409,
  )
  assert.equal(lockEntered, 0)

  // Busy inside lock -> 409 after 2nd check
  let busyChecks = 0
  await assert.rejects(
    () => createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1', isBusy: () => (++busyChecks === 2) }),
    err => err.status === 409,
  )
  assert.equal(busyChecks, 2)
  assert.deepEqual(await backend.list('snapshots/'), [])

  // Export uses txVfs passed by withLock rather than outer vfs
  let readViaTx = 0
  let readViaOuter = 0
  const txWrappedVfs = {
    ...vfs,
    async listFiles(dir) { readViaOuter++; return vfs.listFiles(dir) },
    async readFile(p) { readViaOuter++; return vfs.readFile(p) },
    withLock(key, fn) {
      return vfs.withLock(key, txVfs => fn({
        ...txVfs,
        async listFiles(dir) { readViaTx++; return txVfs.listFiles(dir) },
        async readFile(p) { readViaTx++; return txVfs.readFile(p) },
      }))
    },
  }
  const snap = await createCloudSnapshot({ vfs: txWrappedVfs, backend, host: 'dsh', deviceId: 'd1' })
  assert.ok(snap.key.startsWith('snapshots/'))
  assert.ok(readViaTx >= 2)
  assert.equal(readViaOuter, 0)
})

test('createCloudSnapshot enforces size limits and dispatches >8MB uploads via putMultipart', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:limits')
  await vfs.writeFile('/workspace/small.bin', incompressibleBytes(4096))

  await assert.rejects(
    () => createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1', maxTotalBytes: 2048 }),
    err => err.status === 400 && /上限/.test(err.message),
  )
  assert.deepEqual(await backend.list('snapshots/'), [])

  // Small upload uses put (not putMultipart)
  const calls = []
  const trackedBackend = {
    ...backend,
    async put(key, bytes, opts) {
      calls.push(['put', key, bytes.byteLength])
      return backend.put(key, bytes, opts)
    },
    async putMultipart(key, bytes, opts) {
      calls.push(['putMultipart', key, bytes.byteLength])
      return backend.putMultipart(key, bytes, opts)
    },
  }
  await createCloudSnapshot({ vfs, backend: trackedBackend, host: 'dsh', deviceId: 'd1' })
  assert.equal(calls[0][0], 'put')
  assert.ok(calls[0][1].endsWith('.zip'))
  assert.equal(calls[1][0], 'put')
  assert.equal(calls[1][1], 'snapshots/index.json')

  // > 8MB payload uses putMultipart and emits progress
  calls.length = 0
  await vfs.writeFile('/workspace/big.bin', incompressibleBytes(8 * 1024 * 1024 + 512 * 1024))
  const progressEvents = []
  const bigSnap = await createCloudSnapshot({
    vfs,
    backend: trackedBackend,
    host: 'dsh',
    deviceId: 'desktop-1',
    onProgress: (sent, total) => progressEvents.push([sent, total]),
  })
  assert.equal(calls[0][0], 'putMultipart')
  assert.equal(calls[0][1], bigSnap.key)
  assert.ok(calls[0][2] > SNAPSHOT_LIMITS.multipartThreshold)
  assert.ok(progressEvents.length >= 1)
  assert.equal(progressEvents.at(-1)[0], progressEvents.at(-1)[1])
})

test('createCloudSnapshot creates non-colliding keys in same second and rotates 12 -> 10 deleting evicted blobs', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:rotate')
  await vfs.writeFile('/workspace/index.json', enc('{"format":2,"order":[]}'))

  // Same second without custom randomId -> must not collide
  const sameSecond = new Date('2026-12-11T06:18:00.000Z')
  const a = await createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'dev123456', now: () => sameSecond })
  const b = await createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'dev123456', now: () => sameSecond })
  assert.notEqual(a.key, b.key)
  assert.match(a.key, /^snapshots\/20261211-061800-dsh-dev12345-[0-9a-f]{4}\.zip$/)

  // Create 10 more (total 12) -> oldest 2 must be evicted from both index.json and backend storage
  const created = [a, b]
  for (let i = 2; i < 12; i++) {
    const t = new Date(Date.UTC(2026, 11, 11, 6, 18, i))
    created.push(await createCloudSnapshot({
      vfs,
      backend,
      host: 'dsh',
      deviceId: 'dev123456',
      deviceName: 'DSH Mac',
      version: '0.4.9',
      now: () => t,
      randomId: () => String(i).padStart(4, '0'),
    }))
  }

  const list = await listCloudSnapshots(backend)
  assert.equal(list.length, 10)
  assert.equal(list[0].key, created[11].key)
  assert.equal(list[9].key, created[2].key)
  assert.equal(list[0].deviceName, 'DSH Mac')
  assert.equal(list[0].appVersion, '0.4.9')
  assert.equal(list[0].fileCount, 1)
  assert.ok(list[0].bytes > 0)

  // Verify evicted zip files were deleted from backend
  assert.equal(await backend.get(created[0].key), null)
  assert.equal(await backend.get(created[1].key), null)
  assert.notEqual(await backend.get(created[2].key), null)

  const allObjects = await backend.list('snapshots/')
  const zipKeys = allObjects.map(o => o.key).filter(k => k.endsWith('.zip'))
  assert.equal(zipKeys.length, 10)
})

test('createCloudSnapshot retries snapshots/index.json up to 3 times on 412 conflict', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:retry')
  await vfs.writeFile('/workspace/index.json', enc('{"v":1}'))

  // Seed initial snapshot so index.json exists
  await createCloudSnapshot({
    vfs,
    backend,
    host: 'dsh',
    deviceId: 'd1',
    now: () => new Date('2026-12-11T06:00:00.000Z'),
    randomId: () => '0001',
  })

  let conflictRemaining = 3
  const flakyBackend = {
    ...backend,
    async put(key, bytes, opts) {
      if (key === 'snapshots/index.json' && conflictRemaining > 0) {
        conflictRemaining--
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'simulated 412', 412)
      }
      return backend.put(key, bytes, opts)
    },
  }

  const snap2 = await createCloudSnapshot({
    vfs,
    backend: flakyBackend,
    host: 'dsh',
    deviceId: 'd2',
    now: () => new Date('2026-12-11T06:01:00.000Z'),
    randomId: () => '0002',
  })
  assert.equal(conflictRemaining, 0)
  const list = await listCloudSnapshots(backend)
  assert.equal(list.length, 2)
  assert.equal(list[0].key, snap2.key)

  // 4 consecutive conflicts (> 3 retries) must fail and clean up uploaded zip
  let alwaysConflict = 4
  const deadlockedBackend = {
    ...backend,
    async put(key, bytes, opts) {
      if (key === 'snapshots/index.json' && alwaysConflict > 0) {
        alwaysConflict--
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'persistent 412', 412)
      }
      return backend.put(key, bytes, opts)
    },
  }
  await assert.rejects(
    () => createCloudSnapshot({
      vfs,
      backend: deadlockedBackend,
      host: 'dsh',
      deviceId: 'd3',
      now: () => new Date('2026-12-11T06:02:00.000Z'),
      randomId: () => '0003',
    }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR && err.status === 412,
  )
  assert.equal(await backend.get('snapshots/20261211-060200-dsh-d3-0003.zip'), null)
})

test('inspectCloudSnapshot and deleteCloudSnapshot work and throw 404 on missing key', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:inspect-del')
  assert.deepEqual(await listCloudSnapshots(backend), [])

  await vfs.writeFile('/workspace/index.json', enc('{"format":2,"order":["a1"]}'))
  await vfs.writeFile('/workspace/settings.json', enc(JSON.stringify({ zhuqueKey: 'secret-val', brand: { author: 'LQ' } })))

  const snap = await createCloudSnapshot({
    vfs,
    backend,
    host: 'dsh',
    deviceId: 'd1',
    version: '0.4.9',
    now: () => new Date('2026-12-11T07:00:00.000Z'),
    randomId: () => 'abcd',
  })

  const info = await inspectCloudSnapshot({ backend, key: snap.key })
  assert.equal(info.host, 'dsh')
  assert.equal(info.version, '0.4.9')
  assert.equal(info.includesSecrets, false)
  assert.equal(info.fileCount, 2)
  assert.deepEqual(info.secretLabels, [])

  await assert.rejects(
    () => inspectCloudSnapshot({ backend, key: 'snapshots/missing.zip' }),
    err => err.status === 404 && err.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB,
  )

  await deleteCloudSnapshot({ backend, key: snap.key })
  assert.deepEqual(await listCloudSnapshots(backend), [])
  assert.equal(await backend.get(snap.key), null)
})

test('restoreCloudSnapshot restores workspace while preserving .sync-config.json, .sync-state.json, and local secrets', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:restore')
  await vfs.writeFile('/workspace/index.json', enc('{"format":2,"order":["a1"]}'))
  await vfs.writeFile('/workspace/settings.json', enc(JSON.stringify({ zhuqueKey: 'snap-secret', brand: { author: 'Orig' } })))
  await vfs.writeFile('/workspace/.sync-config.json', enc('{"backendKind":"r2"}'))
  await vfs.writeFile('/workspace/.sync-state.json', enc('{"baseRevision":5}'))

  const snap = await createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1' })

  await vfs.writeFile('/workspace/index.json', enc('{"format":2,"order":["a2"]}'))
  await vfs.writeFile('/workspace/settings.json', enc(JSON.stringify({ zhuqueKey: 'local-secret', brand: { author: 'Changed' } })))
  await vfs.writeFile('/workspace/.sync-config.json', enc('{"backendKind":"r2","updated":true}'))
  await vfs.writeFile('/workspace/.sync-state.json', enc('{"baseRevision":9}'))

  await assert.rejects(
    () => restoreCloudSnapshot({ vfs, backend, key: snap.key, isBusy: () => true }),
    err => err.status === 409,
  )

  await restoreCloudSnapshot({ vfs, backend, key: snap.key, isBusy: () => false })
  assert.equal(dec(await vfs.readFile('/workspace/index.json')), '{"format":2,"order":["a1"]}')
  assert.equal(dec(await vfs.readFile('/workspace/.sync-config.json')), '{"backendKind":"r2","updated":true}')
  assert.equal(dec(await vfs.readFile('/workspace/.sync-state.json')), '{"baseRevision":9}')

  const restoredSettings = JSON.parse(dec(await vfs.readFile('/workspace/settings.json')))
  assert.equal(restoredSettings.brand.author, 'Orig')
  assert.equal(restoredSettings.zhuqueKey, 'local-secret')

  await assert.rejects(
    () => restoreCloudSnapshot({ vfs, backend, key: 'snapshots/nope.zip' }),
    err => err.status === 404 && err.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB,
  )
})

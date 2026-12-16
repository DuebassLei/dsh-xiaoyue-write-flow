import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import {
  SYNC_BASE_DIR,
  SYNC_CONFIG_PATH,
  SYNC_JOURNAL_PATH,
  SYNC_STATE_PATH,
  readSyncBaseJson,
  readSyncConfig,
  readSyncState,
  resetSyncBase,
  writeSyncBaseJson,
  writeSyncConfig,
  writeSyncState,
} from '../src/cloud-config.js'

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

test('writeSyncConfig rejects R2 bucket matching public image host bucket or missing private confirmation', async () => {
  const vfs = memVfs()
  const base = {
    backendKind: 'r2',
    r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'pub', prefix: 'p' },
  }
  await assert.rejects(
    () => writeSyncConfig(vfs, { ...base, r2: { ...base.r2, privateConfirmed: true } }, { imageR2Bucket: 'pub' }),
    /公网图床/,
  )
  await assert.rejects(
    () => writeSyncConfig(vfs, base, { imageR2Bucket: 'other' }),
    /确认.*私有/,
  )
  await writeSyncConfig(vfs, { ...base, r2: { ...base.r2, privateConfirmed: true } }, { imageR2Bucket: 'other' })
  assert.equal((await readSyncConfig(vfs)).r2.bucket, 'pub')
})

test('writeSyncConfig defaults prefix, validates invalid prefix/fields, and allows disabling sync', async () => {
  const vfs = memVfs()
  assert.equal(await readSyncConfig(vfs), null)

  await writeSyncConfig(vfs, {
    backendKind: 'r2',
    r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'priv', privateConfirmed: true },
  })
  const saved = await readSyncConfig(vfs)
  assert.equal(saved.r2.prefix, 'dsh-xiaoyue-write-flow-sync')

  for (const badPrefix of ['../evil', '/abs', 'a//b', 'a\\b', 'bad\n']) {
    await assert.rejects(
      () => writeSyncConfig(vfs, {
        backendKind: 'r2',
        r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'priv', prefix: badPrefix, privateConfirmed: true },
      }),
      err => err.status === 400,
    )
  }

  await assert.rejects(
    () => writeSyncConfig(vfs, {
      backendKind: 'r2',
      r2: { accountId: '', accessKeyId: 'k', secretAccessKey: 's', bucket: 'priv', privateConfirmed: true },
    }),
    err => err.status === 400,
  )

  await writeSyncConfig(vfs, { backendKind: null, encryptSecrets: false })
  assert.equal((await readSyncConfig(vfs)).backendKind, null)
})

test('readSyncState / writeSyncState and readSyncBaseJson / writeSyncBaseJson round-trip and guard traversal', async () => {
  const vfs = memVfs()
  assert.equal(SYNC_CONFIG_PATH, '/workspace/.sync-config.json')
  assert.equal(SYNC_STATE_PATH, '/workspace/.sync-state.json')
  assert.equal(SYNC_JOURNAL_PATH, '/workspace/.sync-journal.json')
  assert.equal(SYNC_BASE_DIR, '/workspace/.sync-base')

  assert.equal(await readSyncState(vfs), null)
  const state = {
    deviceId: 'd1',
    deviceName: 'Mac',
    backendKind: 'r2',
    backendIdentity: 'r2:a:priv:p',
    baseRevision: 3,
    baseFiles: { 'index.json': { sha256: 'abc', size: 12 } },
    lastSecretsGenerationId: null,
    lastSecretsRevision: 0,
    lastSecretsFieldHashes: {},
  }
  await writeSyncState(vfs, state)
  assert.deepEqual(await readSyncState(vfs), state)

  assert.equal(await readSyncBaseJson(vfs, 'images/index.json'), null)
  await writeSyncBaseJson(vfs, 'images/index.json', { v: 1, assets: [] })
  assert.deepEqual(await readSyncBaseJson(vfs, 'images/index.json'), { v: 1, assets: [] })

  for (const badRel of ['', '../escape.json', '/abs.json', 'a//b.json', 'a\\b.json']) {
    await assert.rejects(() => writeSyncBaseJson(vfs, badRel, {}), err => err.status === 400)
    await assert.rejects(() => readSyncBaseJson(vfs, badRel), err => err.status === 400)
  }
})

test('resetSyncBase clears baseRevision, baseFiles, secrets baselines, and .sync-base/', async () => {
  const vfs = memVfs()
  await vfs.mkdir('/workspace/.sync-base', { recursive: true })
  await vfs.writeFile('/workspace/.sync-base/prep.json', new TextEncoder().encode('{"v":1}'))
  const next = await resetSyncBase(vfs, {
    deviceId: 'd1',
    deviceName: 'Mac',
    backendIdentity: 'r2:a:b:p',
    baseRevision: 10,
    baseFiles: { a: { sha256: 'x', size: 1 } },
    lastSecretsGenerationId: 'g1',
    lastSecretsRevision: 2,
    lastSecretsFieldHashes: { 'zhuque.key': 'h' },
  }, 'r2:a:b2:p')
  assert.equal(next.backendIdentity, 'r2:a:b2:p')
  assert.equal(next.baseRevision, null)
  assert.deepEqual(next.baseFiles, {})
  assert.equal(next.lastSecretsGenerationId, null)
  assert.equal(next.lastSecretsRevision, 0)
  assert.deepEqual(next.lastSecretsFieldHashes, {})
  await assert.rejects(() => vfs.readFile('/workspace/.sync-base/prep.json'))
  assert.deepEqual(await readSyncState(vfs), next)
})

test('MemoryCloudBackend enforces ifMatch and ifNoneMatch preconditions', async () => {
  const b = createMemoryBackend('mem:test')
  const { etag } = await b.put('sync/manifest.json', new TextEncoder().encode('{}'), { ifNoneMatch: '*' })
  await assert.rejects(
    () => b.put('sync/manifest.json', new Uint8Array(), { ifNoneMatch: '*' }),
    err => err.code === 'CLOUD_CONFLICT_ERROR',
  )
  await assert.rejects(
    () => b.put('sync/manifest.json', new Uint8Array(), { ifMatch: 'stale' }),
    err => err.code === 'CLOUD_CONFLICT_ERROR',
  )
  await assert.rejects(
    () => b.put('sync/missing.json', new Uint8Array(), { ifMatch: 'any' }),
    err => err.code === 'CLOUD_CONFLICT_ERROR',
  )
  const r2 = await b.put('sync/manifest.json', new TextEncoder().encode('{"v":2}'), { ifMatch: etag })
  assert.notEqual(r2.etag, etag)
})

test('MemoryCloudBackend supports test, list, get, putMultipart, delete, and timestamp helpers', async () => {
  assert.deepEqual(Object.keys(CLOUD_ERROR_CODES).sort(), [
    'CLOUD_AUTH_ERROR',
    'CLOUD_CONFLICT_ERROR',
    'CLOUD_NETWORK_ERROR',
    'MISSING_REMOTE_BLOB',
  ])
  const ce = new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'bad key')
  assert.equal(ce.code, 'CLOUD_AUTH_ERROR')
  assert.equal(ce.status, 401)

  let nowMs = Date.UTC(2026, 11, 11, 10, 0, 0)
  const b = createMemoryBackend('mem:gc', { now: () => nowMs })
  assert.equal(b.kind, 'memory')
  assert.equal(b.identity, 'mem:gc')
  assert.equal((await b.test()).ok, true)
  assert.equal(await b.get('blobs/none'), null)

  const progress = []
  await b.putMultipart('snapshots/s1.zip', new Uint8Array([1, 2, 3, 4, 5]), {
    partSize: 2,
    onProgress: (sent, total) => progress.push([sent, total]),
  })
  assert.deepEqual(progress, [[2, 5], [4, 5], [5, 5]])

  await b.put('blobs/b', new Uint8Array([9]))
  await b.put('blobs/a', new Uint8Array([7, 8]), { metadata: { kind: 'img' } })
  b.setUpdatedAt('blobs/a', new Date(nowMs - 8 * 86400_000).toISOString())

  const listed = await b.list('blobs/')
  assert.deepEqual(listed.map(o => o.key), ['blobs/a', 'blobs/b'])
  assert.equal(listed[0].updatedAt, new Date(nowMs - 8 * 86400_000).toISOString())
  assert.deepEqual(listed[0].metadata, { kind: 'img' })

  const got = await b.get('blobs/a')
  got.bytes[0] = 99
  assert.deepEqual((await b.get('blobs/a')).bytes, new Uint8Array([7, 8]))

  b.setNow(() => nowMs + 1000)
  await b.put('blobs/c', new Uint8Array([3]))
  assert.equal((await b.get('blobs/c')).updatedAt, new Date(nowMs + 1000).toISOString())

  await b.delete('blobs/b')
  assert.equal(await b.get('blobs/b'), null)
})

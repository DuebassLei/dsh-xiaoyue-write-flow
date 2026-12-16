import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import {
  MANIFEST_FORMAT,
  MANIFEST_SCHEMA_VERSION,
  canonicalStringify,
} from '../src/cloud-manifest.js'
import { runCloudSync } from '../src/cloud-sync.js'
import { repairMissingRemoteBlobs, runCloudGc } from '../src/cloud-gc.js'

const DAY_MS = 86400_000
const MIN_MS = 60_000

const enc = s => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s, null, 2))
const dec = b => new TextDecoder().decode(b)
const sha256Of = data => createHash('sha256').update(typeof data === 'string' ? data : Buffer.from(data)).digest('hex')

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

async function writeWsBytes(vfs, relPath, bytes) {
  const abs = `/workspace/${relPath}`
  const dir = abs.slice(0, abs.lastIndexOf('/'))
  if (dir) await vfs.mkdir(dir, { recursive: true })
  await vfs.writeFile(abs, bytes)
}

async function writeWsJson(vfs, relPath, value) {
  await writeWsBytes(vfs, relPath, enc(value))
}

function makeManifest({ revision = 1, files = {}, tombstones = {}, updatedAt = '2026-12-01T00:00:00.000Z' } = {}) {
  return {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision,
    updatedAt,
    updatedBy: { deviceId: 'dev_a', deviceName: 'DevA', host: 'dsh' },
    files,
    tombstones,
  }
}

test('src/cloud-gc.js has zero node: imports', () => {
  const code = readFileSync(new URL('../src/cloud-gc.js', import.meta.url), 'utf8')
  assert.equal(/['"]node:/.test(code), false, 'src/cloud-gc.js must not import node: modules')
})

test('runCloudGc enforces 7-day grace period, protects active manifest blobs, skips invalid updatedAt, and deletes 8-day orphans', async () => {
  const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0)
  const backend = createMemoryBackend('mem:gc-grace', { now: () => nowMs })

  const activeBytes = enc('active-article-bytes')
  const activeSha = sha256Of(activeBytes)
  const orphan6dBytes = enc('orphan-6-days')
  const orphan6dSha = sha256Of(orphan6dBytes)
  const orphan7dExactBytes = enc('orphan-7-days-exact')
  const orphan7dExactSha = sha256Of(orphan7dExactBytes)
  const orphan8dBytes = enc('orphan-8-days')
  const orphan8dSha = sha256Of(orphan8dBytes)
  const orphanBadTsBytes = enc('orphan-bad-ts')
  const orphanBadTsSha = sha256Of(orphanBadTsBytes)

  await backend.put(`blobs/${activeSha}`, activeBytes, { updatedAt: nowMs - 30 * DAY_MS })
  await backend.put(`blobs/${orphan6dSha}`, orphan6dBytes, { updatedAt: nowMs - 6 * DAY_MS })
  await backend.put(`blobs/${orphan7dExactSha}`, orphan7dExactBytes, { updatedAt: nowMs - 7 * DAY_MS })
  await backend.put(`blobs/${orphan8dSha}`, orphan8dBytes, { updatedAt: nowMs - 8 * DAY_MS })
  await backend.put(`blobs/${orphanBadTsSha}`, orphanBadTsBytes, { updatedAt: 'not-a-valid-date' })

  await backend.put('sync/manifest.json', enc(makeManifest({
    revision: 3,
    files: { 'articles/a1/article.json': { sha256: activeSha, size: activeBytes.byteLength } },
  })))

  const res = await runCloudGc({ backend, now: () => nowMs })
  assert.equal(res.aborted, false)
  assert.equal(res.deleted, 1)
  assert.equal(res.skipped, 4)

  assert.ok(await backend.get(`blobs/${activeSha}`), 'active manifest blob must never be deleted')
  assert.ok(await backend.get(`blobs/${orphan6dSha}`), '6-day orphan blob must be kept')
  assert.ok(await backend.get(`blobs/${orphan7dExactSha}`), 'exact 7-day boundary orphan blob must be kept')
  assert.ok(await backend.get(`blobs/${orphanBadTsSha}`), 'unparseable updatedAt blob must be conservatively skipped')
  assert.equal(await backend.get(`blobs/${orphan8dSha}`), null, '8-day orphan blob must be deleted')
  assert.equal(await backend.get('sync/gc.lock.json'), null, 'gc.lock.json must be released after GC')
})

test('runCloudGc returns cleanly when sync/manifest.json is missing and releases lease', async () => {
  const backend = createMemoryBackend('mem:gc-no-manifest')
  await backend.put('blobs/' + 'a'.repeat(64), enc('stale'), { updatedAt: Date.now() - 20 * DAY_MS })

  const res = await runCloudGc({ backend })
  assert.deepEqual(res, { deleted: 0, skipped: 0, aborted: false })
  assert.equal(await backend.get('sync/gc.lock.json'), null)
  assert.ok(await backend.get('blobs/' + 'a'.repeat(64)), 'no blobs deleted when manifest missing')
})

test('runCloudGc aborts with 0 deletions when manifest revision changes before delete recheck', async () => {
  const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0)
  const backend = createMemoryBackend('mem:gc-abort', { now: () => nowMs })

  const activeBytes = enc('v1')
  const activeSha = sha256Of(activeBytes)
  const oldOrphanBytes = enc('old-orphan')
  const oldOrphanSha = sha256Of(oldOrphanBytes)

  await backend.put(`blobs/${activeSha}`, activeBytes, { updatedAt: nowMs - 20 * DAY_MS })
  await backend.put(`blobs/${oldOrphanSha}`, oldOrphanBytes, { updatedAt: nowMs - 10 * DAY_MS })

  const rev1Res = await backend.put('sync/manifest.json', enc(makeManifest({
    revision: 1,
    files: { 'a.txt': { sha256: activeSha, size: activeBytes.byteLength } },
  })))

  const res = await runCloudGc({
    backend,
    now: () => nowMs,
    onBeforeRecheck: async () => {
      // Simulate concurrent device advancing manifest revision (e.g. reviving oldOrphanSha)
      await backend.put('sync/manifest.json', enc(makeManifest({
        revision: 2,
        files: {
          'a.txt': { sha256: activeSha, size: activeBytes.byteLength },
          'revived.txt': { sha256: oldOrphanSha, size: oldOrphanBytes.byteLength },
        },
      })), { ifMatch: rev1Res.etag })
    },
  })

  assert.equal(res.aborted, true)
  assert.equal(res.reason, 'manifest_changed')
  assert.equal(res.deleted, 0)
  assert.equal(res.skipped, 2)
  assert.ok(await backend.get(`blobs/${oldOrphanSha}`), 'aborted GC must not delete candidate blob')
  assert.equal(await backend.get('sync/gc.lock.json'), null, 'aborted GC must release lease')
})

test('runCloudGc rejects active unexpired lease with 409 and takes over expired (> 5 min) lease without deleting another owner lock', async () => {
  const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0)
  const backend = createMemoryBackend('mem:gc-lease', { now: () => nowMs })

  const oldBytes = enc('orphan-lease-test')
  const oldSha = sha256Of(oldBytes)
  await backend.put(`blobs/${oldSha}`, oldBytes, { updatedAt: nowMs - 10 * DAY_MS })
  await backend.put('sync/manifest.json', enc(makeManifest({ revision: 1, files: {} })))

  // 1. Unexpired lease held by another device -> 409
  await backend.put('sync/gc.lock.json', enc({
    ownerId: 'other-device',
    acquiredAt: new Date(nowMs - 60_000).toISOString(),
    expiresAt: new Date(nowMs + 4 * MIN_MS).toISOString(),
  }))

  await assert.rejects(
    () => runCloudGc({ backend, now: () => nowMs, ownerId: 'our-device' }),
    err => err?.status === 409 && /另一台设备正在清理云端冗余缓存/.test(err.message),
  )
  assert.ok(await backend.get(`blobs/${oldSha}`), 'rejected GC must not delete blobs')
  assert.ok(await backend.get('sync/gc.lock.json'), 'rejected GC must not delete active lease')

  // 2. Expired lease (> 5 min old) -> taken over and cleaned up
  await backend.put('sync/gc.lock.json', enc({
    ownerId: 'crashed-device',
    acquiredAt: new Date(nowMs - 10 * MIN_MS).toISOString(),
    expiresAt: new Date(nowMs - 5 * MIN_MS - 1).toISOString(),
  }))

  let observedOwner = null
  const takeoverRes = await runCloudGc({
    backend,
    now: () => nowMs,
    ownerId: 'our-device',
    onBeforeRecheck: async () => {
      const lockObj = await backend.get('sync/gc.lock.json')
      observedOwner = JSON.parse(dec(lockObj.bytes)).ownerId
    },
  })
  assert.equal(observedOwner, 'our-device')
  assert.equal(takeoverRes.deleted, 1)
  assert.equal(await backend.get('sync/gc.lock.json'), null)

  // 3. If our lease gets superseded before finally, our finally must NOT delete the new owner's lock
  await backend.put('sync/gc.lock.json', enc({
    ownerId: 'crashed-2',
    acquiredAt: new Date(nowMs - 10 * MIN_MS).toISOString(),
    expiresAt: new Date(nowMs - 1000).toISOString(),
  }))
  await runCloudGc({
    backend,
    now: () => nowMs,
    ownerId: 'slow-gc',
    onBeforeRecheck: async () => {
      await backend.put('sync/gc.lock.json', enc({
        ownerId: 'newer-gc',
        acquiredAt: new Date(nowMs + 10 * MIN_MS).toISOString(),
        expiresAt: new Date(nowMs + 15 * MIN_MS).toISOString(),
      }))
    },
  })
  const remainingLock = await backend.get('sync/gc.lock.json')
  assert.ok(remainingLock, 'finally must not delete a lock now owned by another device')
  assert.equal(JSON.parse(dec(remainingLock.bytes)).ownerId, 'newer-gc')
})

test('repairMissingRemoteBlobs repairs matching local blobs, sanitizes settings, never leaks secrets, and reports stillMissing', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:repair')
  const articleBytes = enc({ id: 'a1', title: 'Hello' })
  const articleSha = sha256Of(articleBytes)
  const missingAnywhereBytes = enc('only-on-lost-device')
  const missingAnywhereSha = sha256Of(missingAnywhereBytes)

  const sanitizedSettings = { theme: 'warm', zhuque: {} }
  const settingsCanonicalBytes = enc(canonicalStringify(sanitizedSettings))
  const settingsSha = sha256Of(settingsCanonicalBytes)

  // Local workspace has article, settings WITH secret, SECRET_FILES, host-local file
  await writeWsBytes(vfs, 'articles/a1/article.json', articleBytes)
  await writeWsJson(vfs, 'settings.json', { theme: 'warm', zhuque: { key: 'zhuque-secret-xyz' } })
  const secretFileBytes = enc({ accessToken: 'oauth-secret-token' })
  const secretFileSha = sha256Of(secretFileBytes)
  await writeWsBytes(vfs, 'chatgpt-sub-auth.json', secretFileBytes)
  const hostLocalBytes = enc({ r2: { secretAccessKey: 'r2-secret' } })
  const hostLocalSha = sha256Of(hostLocalBytes)
  await writeWsBytes(vfs, '.sync-config.json', hostLocalBytes)

  // Put manifest referencing article, settings, and an unrecoverable blob
  // (plus test that SECRET_FILES / host-local never match even if referenced)
  await backend.put('sync/manifest.json', enc(makeManifest({
    revision: 5,
    files: {
      'articles/a1/article.json': { sha256: articleSha, size: articleBytes.byteLength },
      'settings.json': { sha256: settingsSha, size: settingsCanonicalBytes.byteLength },
      'lost/deleted.txt': { sha256: missingAnywhereSha, size: missingAnywhereBytes.byteLength },
    },
  })))

  const res = await repairMissingRemoteBlobs({ vfs, backend })
  assert.equal(res.totalChecked, 3)
  assert.equal(res.repaired.length, 2)
  assert.deepEqual(res.stillMissing, [
    { sha256: missingAnywhereSha, paths: ['lost/deleted.txt'] },
  ])

  const uploadedSettings = await backend.get(`blobs/${settingsSha}`)
  assert.ok(uploadedSettings)
  assert.equal(dec(uploadedSettings.bytes).includes('zhuque-secret-xyz'), false, 'must never upload plaintext secrets from settings.json')

  assert.equal(await backend.get(`blobs/${secretFileSha}`), null, 'SECRET_FILES must never be uploaded')
  assert.equal(await backend.get(`blobs/${hostLocalSha}`), null, 'host-local files must never be uploaded')

  // Fail-Closed: corrupt settings.json must NOT fall back to uploading raw bytes
  const badBackend = createMemoryBackend('mem:repair-corrupt-settings')
  const corruptRaw = enc('{bad-json')
  const corruptSha = sha256Of(corruptRaw)
  await writeWsBytes(vfs, 'settings.json', corruptRaw)
  await badBackend.put('sync/manifest.json', enc(makeManifest({
    revision: 1,
    files: { 'settings.json': { sha256: corruptSha, size: corruptRaw.byteLength } },
  })))

  const corruptRes = await repairMissingRemoteBlobs({ vfs, backend: badBackend })
  assert.equal(corruptRes.repaired.length, 0)
  assert.deepEqual(corruptRes.stillMissing, [{ sha256: corruptSha, paths: ['settings.json'] }])
  assert.equal(await badBackend.get(`blobs/${corruptSha}`), null)
})

test('interleaving race & self-heal: sync checks no GC lease -> GC deletes old blob -> sync commits manifest -> Device B Pull throws MISSING_REMOTE_BLOB -> Device A repairs -> Device B Pull succeeds', async () => {
  let clockMs = Date.UTC(2026, 11, 1, 10, 0, 0)
  const backend = createMemoryBackend('mem:interleave-heal', { now: () => clockMs })
  const devA = memVfs()
  const devB = memVfs()

  const oldImgBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1])
  const oldImgSha = sha256Of(oldImgBytes)

  // Step 1: Device A pushes rev 1 with articles/a1 + images/old.png
  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a1/article.json', {
    id: 'a1',
    title: 'Interleave Test',
    blocks: [{ id: 'b1', text: 'hello' }],
    coverRuns: [],
    cover: null,
    inlineDiagrams: [],
    derivatives: {},
  })
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await writeWsBytes(devA, 'images/old.png', oldImgBytes)
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA', now: () => new Date(clockMs) })

  // Step 2: Device A deletes images/old.png and pushes rev 2 (oldImgSha becomes unreferenced)
  clockMs += 1000
  await devA.rm('/workspace/images/old.png')
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA', now: () => new Date(clockMs) })

  // Step 3: Device A re-creates images/old.png locally and runs sync.
  // After DevA checks no GC lease (before_remote_commit), clock advances 8 days and GC runs,
  // deleting blobs/<oldImgSha> while manifest is still at rev 2; then DevA commits rev 3 referencing oldImgSha!
  clockMs += 1000
  await writeWsBytes(devA, 'images/old.png', oldImgBytes)
  let gcResultDuringRace = null
  const syncRev3 = await runCloudSync({
    vfs: devA,
    backend,
    host: 'dsh',
    deviceName: 'DevA',
    now: () => new Date(clockMs),
    onStage: async stage => {
      if (stage === 'before_remote_commit') {
        clockMs += 8 * DAY_MS
        gcResultDuringRace = await runCloudGc({ backend, now: () => clockMs })
      }
    },
  })
  assert.equal(syncRev3.revision, 3)
  assert.equal(gcResultDuringRace.aborted, false)
  assert.equal(gcResultDuringRace.deleted, 1)
  assert.equal(await backend.get(`blobs/${oldImgSha}`), null, 'GC deleted old blob before rev 3 commit')

  // Step 4: Device B attempts Pull -> must fail with MISSING_REMOTE_BLOB (404)
  await assert.rejects(
    () => runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB', now: () => new Date(clockMs) }),
    err => err instanceof CloudError
      && err.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB
      && err.status === 404
      && Array.isArray(err.affectedPaths)
      && err.affectedPaths.includes('images/old.png'),
  )

  // Step 5: Device A (holding the local file) runs repairMissingRemoteBlobs
  const repairRes = await repairMissingRemoteBlobs({ vfs: devA, backend })
  assert.equal(repairRes.repaired.length, 1)
  assert.equal(repairRes.repaired[0].sha256, oldImgSha)
  assert.deepEqual(repairRes.repaired[0].paths, ['images/old.png'])
  assert.deepEqual(repairRes.stillMissing, [])

  // Step 6: Device B retries Pull -> succeeds and receives exact images/old.png bytes!
  const pullRes = await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB', now: () => new Date(clockMs) })
  assert.equal(pullRes.status, 'synced')
  assert.equal(pullRes.revision, 3)
  const devBBytes = new Uint8Array(await devB.readFile('/workspace/images/old.png'))
  assert.deepEqual(devBBytes, oldImgBytes)
})

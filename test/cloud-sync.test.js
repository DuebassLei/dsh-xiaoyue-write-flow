import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { createArticle } from '../src/article.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { syncEncryptedSecrets } from '../src/cloud-secrets.js'
import { Store } from '../src/store.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import {
  SYNC_BASE_DIR,
  SYNC_CONFIG_PATH,
  SYNC_JOURNAL_PATH,
  SYNC_STATE_PATH,
  readSyncBaseJson,
  readSyncState,
  writeSyncConfig,
  writeSyncState,
} from '../src/cloud-config.js'
import {
  MANIFEST_FORMAT,
  MANIFEST_SCHEMA_VERSION,
  canonicalManifestHash,
} from '../src/cloud-manifest.js'
import { createCloudSnapshot, restoreCloudSnapshot } from '../src/cloud-snapshots.js'
import {
  checkCloudUpdates,
  publishWorkspaceAsLatest,
  recoverSyncJournal,
  runCloudSync,
} from '../src/cloud-sync.js'

const enc = s => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s, null, 2))
const dec = b => new TextDecoder().decode(b)
const sha256Of = data => createHash('sha256').update(typeof data === 'string' ? data : Buffer.from(data)).digest('hex')

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

async function writeWsJson(vfs, relPath, value) {
  const abs = `/workspace/${relPath}`
  const dir = abs.slice(0, abs.lastIndexOf('/'))
  if (dir) await vfs.mkdir(dir, { recursive: true })
  await vfs.writeFile(abs, enc(value))
}

async function writeWsBytes(vfs, relPath, bytes) {
  const abs = `/workspace/${relPath}`
  const dir = abs.slice(0, abs.lastIndexOf('/'))
  if (dir) await vfs.mkdir(dir, { recursive: true })
  await vfs.writeFile(abs, bytes)
}

async function readWsJson(vfs, relPath) {
  return JSON.parse(await vfs.readFile(`/workspace/${relPath}`, 'utf8'))
}

async function readRemoteManifest(backend) {
  const res = await backend.get('sync/manifest.json')
  return res ? { manifest: JSON.parse(dec(res.bytes)), etag: res.etag } : null
}

function makeArticle(id, title, bodyText, extra = {}) {
  return {
    id,
    title,
    createdAt: '2026-12-11T08:00:00.000Z',
    updatedAt: '2026-12-11T08:00:00.000Z',
    blocks: [{ id: `b_${id}_1`, text: bodyText }],
    coverRuns: [],
    cover: null,
    inlineDiagrams: [],
    derivatives: {},
    ...extra,
  }
}

test('src/cloud-sync.js has zero node: imports', () => {
  const code = readFileSync(new URL('../src/cloud-sync.js', import.meta.url), 'utf8')
  assert.equal(/['"]node:/.test(code), false, 'src/cloud-sync.js must not import node: modules')
})

test('streaming scan, .sync-staging/blobs/ reuse, corrupted staging re-fetch, active-ref-only upload dedup, bounded concurrency, and missing blob 404', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const rawBackend = createMemoryBackend('mem:staging-reuse')

  // Seed Device A and push initial revision 1 with an article + binary image
  const imgBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '第一篇', '初始内容'))
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await writeWsBytes(devA, 'images/11111111-1111-4111-8111-111111111111.png', imgBytes)
  await writeWsJson(devA, 'images/index.json', {
    v: 1,
    assets: [{ id: '11111111-1111-4111-8111-111111111111', format: 'png', title: '图1', bindings: [] }],
  })
  await runCloudSync({ vfs: devA, backend: rawBackend, host: 'dsh', deviceName: 'DevA' })

  // Also add an unreferenced orphan blob on backend whose sha matches a new local file (must NOT be skipped!)
  const orphanBytes = enc('re-created-orphan-content')
  const orphanSha = sha256Of(orphanBytes)
  await rawBackend.put(`blobs/${orphanSha}`, orphanBytes)

  // Track get/put calls & concurrency on Device B sync
  const getBlobCalls = []
  const putBlobCalls = []
  let activePuts = 0
  let maxConcurrentPuts = 0
  let driftTriggered = false

  // Prepare Device B with 6 new local files (so concurrency cap <= 4 is exercised) + 1 orphan-matching file
  await writeWsBytes(devB, 'custom/orphan-revived.txt', orphanBytes)
  for (let i = 0; i < 6; i++) {
    await writeWsBytes(devB, `custom/f_${i}.txt`, enc(`local-file-${i}`))
  }

  const trackedBackend = {
    ...rawBackend,
    async get(key) {
      if (key.startsWith('blobs/')) getBlobCalls.push(key)
      return rawBackend.get(key)
    },
    async put(key, bytes, opts) {
      if (key.startsWith('blobs/')) {
        putBlobCalls.push(key)
        activePuts += 1
        maxConcurrentPuts = Math.max(maxConcurrentPuts, activePuts)
        await new Promise(r => setTimeout(r, 10))
        activePuts -= 1
      }
      if (!driftTriggered && key === `blobs/${orphanSha}`) {
        driftTriggered = true
        // Modify a local file while uploading blobs -> triggers lock recheck drift & rerun!
        await writeWsBytes(devB, 'custom/f_0.txt', enc('local-file-0-edited-during-put'))
      }
      return rawBackend.put(key, bytes, opts)
    },
  }

  const imgSha = sha256Of(imgBytes)
  const syncRes = await runCloudSync({
    vfs: devB,
    backend: trackedBackend,
    host: 'dsh',
    deviceName: 'DevB',
    firstSyncStrategy: 'merge',
  })
  assert.equal(syncRes.status, 'synced')
  assert.equal(driftTriggered, true)
  assert.ok(maxConcurrentPuts <= 4, `expected upload concurrency <= 4, got ${maxConcurrentPuts}`)

  // Image blob from remote was downloaded ONLY ONCE in round 0, reused from .sync-staging/blobs/ in round 1!
  const imgGetCount = getBlobCalls.filter(k => k === `blobs/${imgSha}`).length
  assert.equal(imgGetCount, 1, 'remote blob must be fetched once and reused from .sync-staging/blobs/ on rerun')

  // Orphan blob NOT in remoteManifest.files MUST still be PUT to refresh LastModified
  assert.ok(putBlobCalls.includes(`blobs/${orphanSha}`), 'blobs not actively referenced in remoteManifest must be uploaded')

  // .sync-staging/ must be completely cleaned up after success
  const stagingRemaining = (await devB.listFiles('/workspace')).filter(p => p.startsWith('/workspace/.sync-staging'))
  assert.deepEqual(stagingRemaining, [])

  // New edit during drift survived and was pushed
  assert.equal(dec(await devB.readFile('/workspace/custom/f_0.txt')), 'local-file-0-edited-during-put')

  // Corrupted .sync-staging/blobs/<sha> is rejected and re-downloaded from backend
  const devC = memVfs()
  await writeWsBytes(devC, `.sync-staging/blobs/${imgSha}`, enc('corrupt-bytes'))
  const cGetCalls = []
  const trackedC = {
    ...rawBackend,
    async get(key) {
      if (key.startsWith('blobs/')) cGetCalls.push(key)
      return rawBackend.get(key)
    },
  }
  await runCloudSync({ vfs: devC, backend: trackedC, host: 'dsh', deviceName: 'DevC' })
  assert.ok(cGetCalls.includes(`blobs/${imgSha}`), 'corrupted staged blob must trigger re-download')
  assert.deepEqual(new Uint8Array(await devC.readFile('/workspace/images/11111111-1111-4111-8111-111111111111.png')), imgBytes)

  // Missing remote blob -> MISSING_REMOTE_BLOB (404) listing affected paths
  const devD = memVfs()
  await rawBackend.delete(`blobs/${imgSha}`)
  await assert.rejects(
    () => runCloudSync({ vfs: devD, backend: rawBackend, host: 'dsh', deviceName: 'DevD' }),
    err => err instanceof CloudError
      && err.code === CLOUD_ERROR_CODES.MISSING_REMOTE_BLOB
      && err.status === 404
      && err.message.includes('images/11111111-1111-4111-8111-111111111111.png'),
  )
})

test('lock recheck handles drift, aborts with 409 after >3 drift rounds, checks isBusy twice, and respects active gc.lock.json', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:drift-409')

  await writeWsJson(vfs, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(vfs, 'articles/a1/article.json', makeArticle('a1', '稿1', 'v0'))
  await writeWsJson(vfs, 'articles/a1/history.json', [])

  // 1. isBusy check before lock and inside lock
  await assert.rejects(
    () => runCloudSync({ vfs, backend, host: 'dsh', isBusy: () => true }),
    err => err.status === 409,
  )
  let busyChecks = 0
  await assert.rejects(
    () => runCloudSync({ vfs, backend, host: 'dsh', isBusy: () => (++busyChecks === 2) }),
    err => err.status === 409,
  )
  assert.equal(busyChecks, 2)

  // 2. Unexpired sync/gc.lock.json blocks remote commit with 409; expired lease is ignored
  await backend.put('sync/gc.lock.json', enc({ ownerId: 'gc-1', expiresAt: new Date(Date.now() + 60_000).toISOString() }))
  await assert.rejects(
    () => runCloudSync({ vfs, backend, host: 'dsh', gcWaitMs: 0 }),
    err => err.status === 409 && /清理/.test(err.message),
  )
  assert.equal(await backend.get('sync/manifest.json'), null)

  // Expired GC lease does not block sync
  await backend.put('sync/gc.lock.json', enc({ ownerId: 'gc-old', expiresAt: new Date(Date.now() - 10_000).toISOString() }))
  await runCloudSync({ vfs, backend, host: 'dsh', deviceName: 'DevA' })
  assert.notEqual(await backend.get('sync/manifest.json'), null)

  // 3. Continuous drift across >3 rounds (4 drifts) fails with 409 and does NOT commit stale data
  let putRound = 0
  const driftingBackend = {
    ...backend,
    async put(key, bytes, opts) {
      if (key.startsWith('blobs/')) {
        putRound += 1
        await writeWsJson(vfs, 'articles/a1/article.json', makeArticle('a1', '稿1', `drift-${putRound}`))
      }
      return backend.put(key, bytes, opts)
    },
  }
  await writeWsJson(vfs, 'articles/a1/article.json', makeArticle('a1', '稿1', 'v1'))
  await assert.rejects(
    () => runCloudSync({ vfs, backend: driftingBackend, host: 'dsh', deviceName: 'DevA' }),
    err => err.status === 409 && /工作区正在被修改/.test(err.message),
  )
  assert.equal(putRound, 4, 'initial attempt + 3 retries = 4 drifts before returning 409')
  const { manifest } = await readRemoteManifest(backend)
  assert.equal(manifest.revision, 1, 'manifest must stay at revision 1 when drift aborts')
})

test('secret leakage defenses: settings.json keys, keepLocalSecrets + ENDPOINT_OF, SECRET_FILES exclusion, and Fail-Closed corrupt settings.json', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:secrets')

  await writeWsJson(devA, 'index.json', { format: 2, order: [] })
  await writeWsJson(devA, 'settings.json', {
    brand: { author: 'AuthorRemote' },
    zhuque: { key: 'zq-secret-aaa', endpoint: 'https://zq-remote.example/api' },
    mp: { appId: 'wx-remote', appSecret: 'mp-secret-aaa' },
    r2: { accountId: 'acc-remote', accessKeyId: 'ak-remote', secretAccessKey: 'r2-secret-aaa', bucket: 'img-a' },
    image: { custom: { key: 'img-secret-aaa', baseUrl: 'https://img-remote.example/v1', model: 'm-remote' } },
  })
  await writeWsJson(devA, 'chatgpt-sub-auth.json', { accessToken: 'sub-oauth-secret-aaa' })
  await writeWsJson(devA, 'settings.json.bak', { zhuque: { key: 'sidecar-secret-aaa' } })

  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  // Assert ZERO plaintext secrets anywhere on backend (all blobs/* and sync/manifest.json)
  const allObjects = await backend.list('')
  for (const obj of allObjects) {
    const got = await backend.get(obj.key)
    const text = dec(got.bytes)
    for (const secret of ['zq-secret-aaa', 'mp-secret-aaa', 'r2-secret-aaa', 'img-secret-aaa', 'sub-oauth-secret-aaa', 'sidecar-secret-aaa']) {
      assert.equal(text.includes(secret), false, `remote object ${obj.key} leaked secret ${secret}`)
    }
  }
  assert.equal((await readRemoteManifest(backend)).manifest.files['chatgpt-sub-auth.json'], undefined)
  assert.equal((await readRemoteManifest(backend)).manifest.files['settings.json.bak'], undefined)

  // Device B has its own local secrets, paired endpoints (ENDPOINT_OF), SECRET_FILES
  await writeWsJson(devB, 'settings.json', {
    brand: { author: 'AuthorLocal' },
    zhuque: { key: 'zq-secret-bbb', endpoint: 'https://zq-local.example/api' },
    mp: { appId: 'wx-local', appSecret: 'mp-secret-bbb' },
    r2: { accountId: 'acc-local', accessKeyId: 'ak-local', secretAccessKey: 'r2-secret-bbb' },
    image: { custom: { key: 'img-secret-bbb', baseUrl: 'https://img-local.example/v1' } },
  })
  await writeWsJson(devB, 'chatgpt-sub-auth.json', { accessToken: 'sub-oauth-secret-bbb' })

  await runCloudSync({
    vfs: devB,
    backend,
    host: 'dsh',
    deviceName: 'DevB',
    firstSyncStrategy: 'pull-overwrite',
  })

  // Device B received remote non-secret settings while preserving ALL local keys & ENDPOINT_OF endpoints
  const settingsB = await readWsJson(devB, 'settings.json')
  assert.equal(settingsB.brand.author, 'AuthorRemote')
  assert.equal(settingsB.mp.appId, 'wx-remote')
  assert.equal(settingsB.mp.appSecret, 'mp-secret-bbb')
  assert.equal(settingsB.zhuque.key, 'zq-secret-bbb')
  assert.equal(settingsB.zhuque.endpoint, 'https://zq-local.example/api')
  assert.equal(settingsB.r2.secretAccessKey, 'r2-secret-bbb')
  assert.equal(settingsB.r2.accountId, 'acc-local')
  assert.equal(settingsB.r2.accessKeyId, 'ak-local')
  assert.equal(settingsB.image.custom.key, 'img-secret-bbb')
  assert.equal(settingsB.image.custom.baseUrl, 'https://img-local.example/v1')
  assert.equal(settingsB.image.custom.model, 'm-remote')

  // SECRET_FILES preserved even on pull-overwrite
  assert.deepEqual(await readWsJson(devB, 'chatgpt-sub-auth.json'), { accessToken: 'sub-oauth-secret-bbb' })

  // Fail-Closed: corrupt local settings.json aborts immediately (status 400) and uploads NOTHING
  const devCorrupt = memVfs()
  const corruptBackend = createMemoryBackend('mem:fail-closed')
  let putCalled = 0
  const spyCorruptBackend = {
    ...corruptBackend,
    async put(k, b, o) { putCalled += 1; return corruptBackend.put(k, b, o) },
  }
  await writeWsBytes(devCorrupt, 'settings.json', enc('{corrupt-json!! "zhuque":{"key":"leak-risk"}'))
  await writeWsJson(devCorrupt, 'index.json', { format: 2, order: [] })
  await assert.rejects(
    () => runCloudSync({ vfs: devCorrupt, backend: spyCorruptBackend, host: 'dsh' }),
    err => err.status === 400 && /settings\.json/.test(err.message),
  )
  assert.equal(putCalled, 0, 'corrupt settings.json must upload ZERO bytes')

  // Non-object settings.json (e.g. array) also fails closed
  await writeWsJson(devCorrupt, 'settings.json', ['not-an-object'])
  await assert.rejects(
    () => runCloudSync({ vfs: devCorrupt, backend: spyCorruptBackend, host: 'dsh' }),
    err => err.status === 400,
  )
  assert.equal(putCalled, 0)
})

test('journal crash recovery Branch A: pull-only mid_applying_local crash + post-crash edits + remote advanced + .sync-base/ consistency', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:crash-branch-a')

  // Rev 1: initial shared baseline
  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1', 'a2'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '稿1', 'v1'))
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await writeWsJson(devA, 'articles/a2/article.json', makeArticle('a2', '稿2', 'v1'))
  await writeWsJson(devA, 'articles/a2/history.json', [])
  await writeWsJson(devA, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_1', title: 'BaseBag', type: 'topic', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB' })

  // DevA pushes Rev 2 updating a1, a2, and prep.json
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '稿1', 'v2-from-A'))
  await writeWsJson(devA, 'articles/a2/article.json', makeArticle('a2', '稿2', 'v2-from-A'))
  await writeWsJson(devA, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_1', title: 'Rev2Bag', type: 'topic', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  // DevB crashes mid_applying_local while pulling Rev 2!
  await assert.rejects(
    () => runCloudSync({
      vfs: devB,
      backend,
      host: 'dsh',
      deviceName: 'DevB',
      onStage(stage) {
        if (stage === 'mid_applying_local') throw new Error('SIMULATED_CRASH_MID_APPLY')
      },
    }),
    /SIMULATED_CRASH_MID_APPLY/,
  )

  // Verify checkCloudUpdates detects pending journal without mutating anything
  const check = await checkCloudUpdates({ vfs: devB, backend })
  assert.equal(check.hasPendingJournal, true)

  // Post-crash: user edits articles/a1/article.json and creates a new file on DevB!
  await writeWsJson(devB, 'articles/a1/article.json', makeArticle('a1', '稿1', 'post-crash-user-edit'))
  await writeWsBytes(devB, 'notes/post-crash.md', enc('# Post crash note'))

  // Meanwhile DevA advances remote to Rev 3 (adds a3)
  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1', 'a2', 'a3'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a3/article.json', makeArticle('a3', '稿3', 'v3-from-A'))
  await writeWsJson(devA, 'articles/a3/history.json', [])
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  // Recover DevB: verify .sync-base/prep.json is rebuilt to Rev 2 BEFORE journal deletion!
  let basePrepAtBeforeDelete = null
  let journalExistsAtBeforeDelete = false
  const rec = await recoverSyncJournal({
    vfs: devB,
    backend,
    host: 'dsh',
    deviceName: 'DevB',
    async onStage(stage, { txVfs }) {
      if (stage === 'recovery_before_delete_journal') {
        basePrepAtBeforeDelete = await readSyncBaseJson(txVfs, 'prep.json')
        journalExistsAtBeforeDelete = await txVfs.readFile(SYNC_JOURNAL_PATH).then(() => true, () => false)
      }
    },
  })
  assert.equal(rec.recovered, true)
  assert.equal(rec.branch, 'A')
  assert.equal(rec.hasPostCrashEdits, true)
  assert.equal(journalExistsAtBeforeDelete, true)
  assert.equal(basePrepAtBeforeDelete.bags[0].title, 'Rev2Bag', '.sync-base/prep.json must be rebuilt to Rev2 BEFORE deleting journal')

  // Verify post-crash user edits preserved, a2 & a3 pulled, and journal removed
  assert.equal((await readWsJson(devB, 'articles/a1/article.json')).blocks[0].text, 'post-crash-user-edit')
  assert.equal((await readWsJson(devB, 'articles/a2/article.json')).blocks[0].text, 'v2-from-A')
  assert.equal((await readWsJson(devB, 'articles/a3/article.json')).blocks[0].text, 'v3-from-A')
  assert.equal(dec(await devB.readFile('/workspace/notes/post-crash.md')), '# Post crash note')
  await assert.rejects(() => devB.readFile(SYNC_JOURNAL_PATH), { code: 'ENOENT' })

  // Verify .sync-base/ consistency: now BOTH DevA and DevB modify disjoint fields of bag_1 -> NO conflict!
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' }) // DevA pulls Rev4 (post-crash edits)
  await writeWsJson(devA, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_1', title: 'Rev2Bag', type: 'sponsored', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  await writeWsJson(devB, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_1', title: 'DevBDisjointTitle', type: 'topic', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  const disjointMergeRes = await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB' })
  assert.equal(disjointMergeRes.conflictCount, 0, 'rebuilt .sync-base/ must enable clean 3-way disjoint field merge')
  const mergedPrepB = await readWsJson(devB, 'prep.json')
  assert.equal(mergedPrepB.bags.length, 1)
  assert.equal(mergedPrepB.bags[0].title, 'DevBDisjointTitle')
  assert.equal(mergedPrepB.bags[0].type, 'sponsored')
})

test('journal crash recovery Branch A (push idempotency), Branch B (remote advanced > targetRevision), Branch C (remote uncommitted), and backendIdentity mismatch', async () => {
  // --- 1. Push crash AFTER remote commit (R_now === targetManifestHash) -> idempotent Branch A without duplicate conflict ---
  const devA = memVfs()
  const devB = memVfs()
  const backend1 = createMemoryBackend('mem:push-idempotent')

  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '共同稿', 'base'))
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await runCloudSync({ vfs: devA, backend: backend1, host: 'dsh', deviceName: 'DevA' })
  await runCloudSync({ vfs: devB, backend: backend1, host: 'dsh', deviceName: 'DevB' })

  // Both modify a1 -> conflict!
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '共同稿', 'edit-A'))
  await runCloudSync({ vfs: devA, backend: backend1, host: 'dsh', deviceName: 'DevA' })

  await writeWsJson(devB, 'articles/a1/article.json', makeArticle('a1', '共同稿', 'edit-B'))
  await assert.rejects(
    () => runCloudSync({
      vfs: devB,
      backend: backend1,
      host: 'dsh',
      deviceName: 'DevB',
      onStage(stage) {
        if (stage === 'after_remote_commit') throw new Error('CRASH_AFTER_COMMIT')
      },
    }),
    /CRASH_AFTER_COMMIT/,
  )

  const recIdempotent = await recoverSyncJournal({ vfs: devB, backend: backend1, host: 'dsh', deviceName: 'DevB' })
  assert.equal(recIdempotent.recovered, true)
  assert.equal(recIdempotent.branch, 'A')
  const idxAfter = await readWsJson(devB, 'index.json')
  assert.equal(idxAfter.order.length, 2, 'must finish applying exact 1 conflict copy without creating a duplicate')
  assert.equal((await readWsJson(devB, 'articles/a1/article.json')).blocks[0].text, 'edit-A')
  const copyId = idxAfter.order.find(id => id !== 'a1')
  assert.equal((await readWsJson(devB, `articles/${copyId}/article.json`)).blocks[0].text, 'edit-B')
  assert.equal((await readSyncState(devB)).baseRevision, 3)

  // --- 2. Push crash with remote advanced (R_now.revision > targetRevision) -> Branch B keeps old Base & old .sync-base/ ---
  const devC = memVfs()
  const devD = memVfs()
  const backend2 = createMemoryBackend('mem:branch-b')

  await writeWsJson(devC, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(devC, 'articles/a1/article.json', makeArticle('a1', '原稿', 'base'))
  await writeWsJson(devC, 'articles/a1/history.json', [])
  await writeWsJson(devC, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_b', title: 'OldTitle', type: 'topic', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await runCloudSync({ vfs: devC, backend: backend2, host: 'dsh', deviceName: 'DevC' })
  await runCloudSync({ vfs: devD, backend: backend2, host: 'dsh', deviceName: 'DevD' })

  // DevD modifies prep.json bag_b.title and crashes BEFORE remote commit (targetRevision: 2)
  await writeWsJson(devD, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_b', title: 'DevDTitle', type: 'topic', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await assert.rejects(
    () => runCloudSync({
      vfs: devD,
      backend: backend2,
      host: 'dsh',
      deviceName: 'DevD',
      onStage(stage) {
        if (stage === 'before_remote_commit') throw new Error('CRASH_BEFORE_COMMIT')
      },
    }),
    /CRASH_BEFORE_COMMIT/,
  )

  // Meanwhile DevC advances remote past targetRevision=2 -> Rev 2 and Rev 3 (modifying disjoint field type: 'sponsored'!)
  await writeWsJson(devC, 'prep.json', {
    v: 1,
    bags: [{ id: 'bag_b', title: 'OldTitle', type: 'sponsored', targetDate: null, brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [],
  })
  await runCloudSync({ vfs: devC, backend: backend2, host: 'dsh', deviceName: 'DevC' })
  await writeWsJson(devC, 'articles/a1/article.json', makeArticle('a1', '原稿', 'rev3-text'))
  await runCloudSync({ vfs: devC, backend: backend2, host: 'dsh', deviceName: 'DevC' })

  const recBranchB = await recoverSyncJournal({ vfs: devD, backend: backend2, host: 'dsh', deviceName: 'DevD' })
  assert.equal(recBranchB.recovered, true)
  assert.equal(recBranchB.branch, 'B')
  // Because Branch B preserved old Base & old .sync-base/, disjoint merge succeeds cleanly!
  const prepD = await readWsJson(devD, 'prep.json')
  assert.equal(prepD.bags.length, 1)
  assert.equal(prepD.bags[0].title, 'DevDTitle')
  assert.equal(prepD.bags[0].type, 'sponsored')
  assert.equal((await readWsJson(devD, 'articles/a1/article.json')).blocks[0].text, 'rev3-text')

  // --- 3. Push crash with remote NOT committed (R_now.revision < targetRevision) -> Branch C ---
  const devE = memVfs()
  const backend3 = createMemoryBackend('mem:branch-c')
  await writeWsJson(devE, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(devE, 'articles/a1/article.json', makeArticle('a1', 'C', 'base'))
  await writeWsJson(devE, 'articles/a1/history.json', [])
  await runCloudSync({ vfs: devE, backend: backend3, host: 'dsh', deviceName: 'DevE' })

  await writeWsJson(devE, 'articles/a1/article.json', makeArticle('a1', 'C', 'new-c'))
  await assert.rejects(
    () => runCloudSync({
      vfs: devE,
      backend: backend3,
      host: 'dsh',
      deviceName: 'DevE',
      onStage(stage) {
        if (stage === 'before_remote_commit') throw new Error('CRASH_C')
      },
    }),
    /CRASH_C/,
  )
  const recBranchC = await recoverSyncJournal({ vfs: devE, backend: backend3, host: 'dsh', deviceName: 'DevE' })
  assert.equal(recBranchC.recovered, true)
  assert.equal(recBranchC.branch, 'C')
  assert.equal((await readRemoteManifest(backend3)).manifest.revision, 2)
  assert.equal((await readSyncState(devE)).baseRevision, 2)

  // --- 4. Journal backendIdentity !== backend.identity -> refuse replay, delete journal, trigger first-sync ---
  const devMismatch = memVfs()
  const oldBackend = createMemoryBackend('mem:old-id')
  const newBackend = createMemoryBackend('mem:new-id')
  await writeWsJson(devMismatch, 'index.json', { format: 2, order: ['n1'], currentId: 'n1' })
  await writeWsJson(devMismatch, 'articles/n1/article.json', makeArticle('n1', 'NewCloud', 'from-new-cloud'))
  await writeWsJson(devMismatch, 'articles/n1/history.json', [])
  await runCloudSync({ vfs: devMismatch, backend: newBackend, host: 'dsh', deviceName: 'SeedNew' })

  // Set local workspace with local article + a stale journal pointing to oldBackend
  const devUser = memVfs()
  await writeWsJson(devUser, 'index.json', { format: 2, order: ['l1'], currentId: 'l1' })
  await writeWsJson(devUser, 'articles/l1/article.json', makeArticle('l1', 'LocalOnly', 'local'))
  await writeWsJson(devUser, 'articles/l1/history.json', [])
  await writeSyncState(devUser, {
    deviceId: 'd_u',
    deviceName: 'U',
    backendKind: 'memory',
    backendIdentity: oldBackend.identity,
    baseRevision: 10,
    baseFiles: { 'index.json': { sha256: 'a'.repeat(64), size: 10 } },
  })
  await devUser.writeFile(SYNC_JOURNAL_PATH, enc({
    backendIdentity: oldBackend.identity,
    remoteCommit: true,
    targetRevision: 11,
    targetManifestHash: 'b'.repeat(64),
    targetManifest: {
      format: MANIFEST_FORMAT,
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      revision: 11,
      files: {},
      tombstones: {},
    },
    preApplyLocalHashes: {},
    stage: 'committing',
  }))

  const recMismatch = await recoverSyncJournal({ vfs: devUser, backend: newBackend, host: 'dsh', deviceName: 'User' })
  assert.equal(recMismatch.needsFirstSync, true)
  assert.equal(recMismatch.discardedJournal, true)
  await assert.rejects(() => devUser.readFile(SYNC_JOURNAL_PATH), { code: 'ENOENT' })
  assert.equal((await readSyncState(devUser)).baseRevision, null, 'backendIdentity mismatch must reset baseRevision')
  assert.equal((await readWsJson(devUser, 'articles/l1/article.json')).title, 'LocalOnly', 'must not blindly overwrite local before strategy chosen')
})

test('first-sync 3 strategies (pull-overwrite / merge / push-overwrite) and backendIdentity change resets all baselines', async () => {
  const backendA = createMemoryBackend('mem:bucket-A')
  const backendB = createMemoryBackend('mem:bucket-B')

  // Seed backendA with r1 + tombstone for old_revived.txt
  const seed = memVfs()
  await writeWsJson(seed, 'index.json', { format: 2, order: ['r1'], currentId: 'r1' })
  await writeWsJson(seed, 'articles/r1/article.json', makeArticle('r1', '云端稿', 'remote'))
  await writeWsJson(seed, 'articles/r1/history.json', [])
  await writeWsBytes(seed, 'custom/deleted-on-cloud.txt', enc('old'))
  await runCloudSync({ vfs: seed, backend: backendA, host: 'dsh', deviceName: 'Seed' })
  await seed.rm('/workspace/custom/deleted-on-cloud.txt')
  await runCloudSync({ vfs: seed, backend: backendA, host: 'dsh', deviceName: 'Seed' })
  assert.ok((await readRemoteManifest(backendA)).manifest.tombstones['custom/deleted-on-cloud.txt'])

  // Local device has l1 + local copy of custom/deleted-on-cloud.txt (tombstoned on cloud!)
  const makeLocal = async () => {
    const v = memVfs()
    await writeWsJson(v, 'index.json', { format: 2, order: ['l1'], currentId: 'l1' })
    await writeWsJson(v, 'articles/l1/article.json', makeArticle('l1', '本地稿', 'local'))
    await writeWsJson(v, 'articles/l1/history.json', [])
    await writeWsBytes(v, 'custom/deleted-on-cloud.txt', enc('keep-local-version'))
    return v
  }

  // 0. Without firstSyncStrategy -> returns needsFirstSync without mutating
  const devPrompt = await makeLocal()
  const chk = await checkCloudUpdates({ vfs: devPrompt, backend: backendA })
  assert.equal(chk.needsFirstSync, true)
  const promptRes = await runCloudSync({ vfs: devPrompt, backend: backendA, host: 'dsh', deviceName: 'P' })
  assert.equal(promptRes.needsFirstSync, true)
  assert.equal(promptRes.remoteRevision, 2)
  assert.equal(promptRes.localFileCount, 4)
  assert.equal(promptRes.remoteFileCount, 3)
  assert.equal((await readWsJson(devPrompt, 'index.json')).order[0], 'l1')

  // 1. pull-overwrite
  const devPull = await makeLocal()
  await runCloudSync({ vfs: devPull, backend: backendA, host: 'dsh', deviceName: 'Pull', firstSyncStrategy: 'pull-overwrite' })
  assert.deepEqual((await readWsJson(devPull, 'index.json')).order, ['r1'])
  await assert.rejects(() => devPull.readFile('/workspace/articles/l1/article.json'), { code: 'ENOENT' })
  await assert.rejects(() => devPull.readFile('/workspace/custom/deleted-on-cloud.txt'), { code: 'ENOENT' })

  // 2. merge (Base = empty -> revives local file even if in remote tombstones, keeps both r1 and l1)
  const backendMerge = createMemoryBackend('mem:merge-first')
  for (const item of await backendA.list('')) {
    const g = await backendA.get(item.key)
    await backendMerge.put(item.key, g.bytes)
  }
  const devMerge = await makeLocal()
  await runCloudSync({ vfs: devMerge, backend: backendMerge, host: 'dsh', deviceName: 'Merge', firstSyncStrategy: 'merge' })
  const mergedIdx = await readWsJson(devMerge, 'index.json')
  assert.deepEqual(new Set(mergedIdx.order), new Set(['r1', 'l1']))
  assert.equal(dec(await devMerge.readFile('/workspace/custom/deleted-on-cloud.txt')), 'keep-local-version')
  const mergedManifest = (await readRemoteManifest(backendMerge)).manifest
  assert.equal(mergedManifest.tombstones['custom/deleted-on-cloud.txt'], undefined, 'revived path must clear tombstone')

  // 3. push-overwrite -> remote-only paths go into tombstones
  const backendPush = createMemoryBackend('mem:push-first')
  for (const item of await backendA.list('')) {
    const g = await backendA.get(item.key)
    await backendPush.put(item.key, g.bytes)
  }
  const devPush = await makeLocal()
  await runCloudSync({ vfs: devPush, backend: backendPush, host: 'dsh', deviceName: 'Push', firstSyncStrategy: 'push-overwrite' })
  const pushedManifest = (await readRemoteManifest(backendPush)).manifest
  assert.equal(pushedManifest.files['articles/r1/article.json'], undefined)
  assert.ok(pushedManifest.tombstones['articles/r1/article.json'], 'remote-only file must be tombstoned on push-overwrite')
  assert.ok(pushedManifest.files['articles/l1/article.json'])

  // 4. Switching backendIdentity automatically clears ALL baselines (including secrets baselines & .sync-base/)
  await writeSyncState(devPull, {
    ...(await readSyncState(devPull)),
    lastSecretsGenerationId: 'gen_1',
    lastSecretsRevision: 5,
    lastSecretsFieldHashes: { 'zhuque.key': 'abc' },
  })
  await writeWsJson(backendB.kind ? devPull : devPull, 'index.json', { format: 2, order: ['r1'], currentId: 'r1' })
  // Seed backendB
  const seedB = memVfs()
  await writeWsJson(seedB, 'index.json', { format: 2, order: ['b1'], currentId: 'b1' })
  await writeWsJson(seedB, 'articles/b1/article.json', makeArticle('b1', 'BackendB', 'b'))
  await writeWsJson(seedB, 'articles/b1/history.json', [])
  await runCloudSync({ vfs: seedB, backend: backendB, host: 'dsh', deviceName: 'SeedB' })

  const switchRes = await runCloudSync({ vfs: devPull, backend: backendB, host: 'dsh', deviceName: 'Pull' })
  assert.equal(switchRes.needsFirstSync, true)
  const stateAfterSwitch = await readSyncState(devPull)
  assert.equal(stateAfterSwitch.backendIdentity, backendB.identity)
  assert.equal(stateAfterSwitch.baseRevision, null)
  assert.deepEqual(stateAfterSwitch.baseFiles, {})
  assert.equal(stateAfterSwitch.lastSecretsGenerationId, null)
  assert.equal(stateAfterSwitch.lastSecretsRevision, 0)
  assert.deepEqual(stateAfterSwitch.lastSecretsFieldHashes, {})
  assert.equal(await readSyncBaseJson(devPull, 'index.json'), null)
})

test('publishWorkspaceAsLatest after snapshot restore + checkCloudUpdates read-only secrets check + disk VFS compatibility', async t => {
  const rootA = mkdtempSync(join(tmpdir(), 'ws-cloud-sync-a-'))
  t.after(() => rmSync(rootA, { recursive: true, force: true }))
  const diskA = createDiskVfs(rootA)
  const devB = memVfs()
  const backend = createMemoryBackend('mem:snap-publish')

  // Rev 1 on Disk A + create M1 cloud snapshot
  await writeWsJson(diskA, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsJson(diskA, 'articles/a1/article.json', makeArticle('a1', '快照原稿', 'snap-v1'))
  await writeWsJson(diskA, 'articles/a1/history.json', [])
  await writeWsJson(diskA, 'settings.json', { zhuque: { key: 'disk-secret' }, brand: { author: 'Orig' } })
  const snap = await createCloudSnapshot({ vfs: diskA, backend, host: 'dsh', deviceId: 'disk1' })
  await runCloudSync({ vfs: diskA, backend, host: 'dsh', deviceName: 'DiskA' })
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'BrowserB' })

  // Advance to Rev 2: delete a1 (creates tombstone) and create a2
  await diskA.rm('/workspace/articles/a1', { recursive: true, force: true })
  await writeWsJson(diskA, 'index.json', { format: 2, order: ['a2'], currentId: 'a2' })
  await writeWsJson(diskA, 'articles/a2/article.json', makeArticle('a2', '后续新稿', 'later-v2'))
  await writeWsJson(diskA, 'articles/a2/history.json', [])
  await runCloudSync({ vfs: diskA, backend, host: 'dsh', deviceName: 'DiskA' })
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'BrowserB' })
  assert.ok((await readRemoteManifest(backend)).manifest.tombstones['articles/a1/article.json'])

  // Disk A restores Rev 1 snapshot locally AND publishes workspace as cloud latest (Rev 3)
  await restoreCloudSnapshot({ vfs: diskA, backend, key: snap.key })
  const pubRes = await publishWorkspaceAsLatest({ vfs: diskA, backend, host: 'dsh', deviceName: 'DiskA' })
  assert.equal(pubRes.revision, 3)

  const pubManifest = (await readRemoteManifest(backend)).manifest
  assert.ok(pubManifest.files['articles/a1/article.json'])
  assert.equal(pubManifest.tombstones['articles/a1/article.json'], undefined, 'restored path tombstone must be cleared')
  assert.equal(pubManifest.files['articles/a2/article.json'], undefined)
  assert.ok(pubManifest.tombstones['articles/a2/article.json'], 'removed cloud path must be added to tombstones')

  // Device B runs read-only checkCloudUpdates (with optional secrets.enc.json header check) without reading blobs/
  await writeSyncConfig(devB, {
    backendKind: 'r2',
    encryptSecrets: true,
    r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'priv', privateConfirmed: true },
  })
  await backend.put('sync/secrets.enc.json', enc({
    format: 'dsh-xiaoyue-write-flow-secrets',
    schemaVersion: 1,
    generationId: 'gen_new',
    revision: 1,
    kdf: {},
    cipher: {},
    ciphertext: 'abc',
  }))

  const bGetKeys = []
  const trackedCheckBackend = {
    ...backend,
    async get(key) {
      bGetKeys.push(key)
      return backend.get(key)
    },
  }
  const updateInfo = await checkCloudUpdates({ vfs: devB, backend: trackedCheckBackend })
  assert.equal(updateInfo.hasUpdate, true)
  assert.equal(updateInfo.remoteRevision, 3)
  assert.equal(updateInfo.hasSecretsUpdate, true)
  assert.equal(updateInfo.remoteSecretsGenerationId, 'gen_new')
  assert.equal(bGetKeys.some(k => k.startsWith('blobs/')), false, 'checkCloudUpdates must never download blobs')

  // Device B syncs -> rolls back consistently to Rev 1 snapshot state (a1 restored, a2 deleted)
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'BrowserB' })
  assert.deepEqual((await readWsJson(devB, 'index.json')).order, ['a1'])
  assert.equal((await readWsJson(devB, 'articles/a1/article.json')).title, '快照原稿')
  await assert.rejects(() => devB.readFile('/workspace/articles/a2/article.json'), { code: 'ENOENT' })
})

test('library-asset & ordinary file conflict copies stage in .sync-staging/conflicts/ and 412 CAS retries up to 3 times', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:conflicts-412')
  const assetId = '22222222-2222-4222-8222-222222222222'

  await writeWsJson(devA, 'index.json', { format: 2, order: [] })
  await writeWsBytes(devA, `images/${assetId}.png`, new Uint8Array([1, 1, 1]))
  await writeWsJson(devA, 'images/index.json', {
    v: 1,
    assets: [{ id: assetId, format: 'png', title: 'BaseImg', bindings: [] }],
  })
  await writeWsBytes(devA, 'themes/custom.json', enc('{"color":"base"}'))
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB' })

  // Both modify the same library asset title & same custom theme file -> conflicts!
  await writeWsJson(devA, 'images/index.json', {
    v: 1,
    assets: [{ id: assetId, format: 'png', title: 'RemoteTitle', bindings: [] }],
  })
  await writeWsBytes(devA, 'themes/custom.json', enc('{"color":"remote"}'))
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  await writeWsJson(devB, 'images/index.json', {
    v: 1,
    assets: [{ id: assetId, format: 'png', title: 'LocalTitle', bindings: [] }],
  })
  await writeWsBytes(devB, 'themes/custom.json', enc('{"color":"local"}'))

  // Simulate 2 transient 412 conflicts on manifest.json -> succeeds on 3rd attempt!
  let casConflicts = 2
  const casBackend = {
    ...backend,
    async put(key, bytes, opts) {
      if (key === 'sync/manifest.json' && casConflicts > 0) {
        casConflicts -= 1
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'simulated 412', 412)
      }
      return backend.put(key, bytes, opts)
    },
  }

  const res = await runCloudSync({ vfs: devB, backend: casBackend, host: 'dsh', deviceName: 'DevB' })
  assert.equal(casConflicts, 0)
  assert.equal(res.status, 'synced')
  assert.equal(res.conflictCount, 2)

  // Verify library asset conflict copy + file conflict copy exist locally and remotely
  const imgIdxB = await readWsJson(devB, 'images/index.json')
  assert.equal(imgIdxB.assets.length, 2)
  const copyAsset = imgIdxB.assets.find(a => a.id !== assetId)
  assert.ok(copyAsset)
  assert.deepEqual(new Uint8Array(await devB.readFile(`/workspace/images/${copyAsset.id}.png`)), new Uint8Array([1, 1, 1]))

  assert.equal(dec(await devB.readFile('/workspace/themes/custom.json')), '{"color":"remote"}')
  const themeCopyPath = res.conflicts.find(c => c.sourcePath === 'themes/custom.json')?.conflictPath
  assert.ok(themeCopyPath)
  assert.equal(dec(await devB.readFile(`/workspace/${themeCopyPath}`)), '{"color":"local"}')

  // 4 consecutive 412s (> 3 retries) must fail with 412 and clean up journal
  let always412 = 4
  const deadlocked = {
    ...backend,
    async put(key, bytes, opts) {
      if (key === 'sync/manifest.json' && always412 > 0) {
        always412 -= 1
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'persistent 412', 412)
      }
      return backend.put(key, bytes, opts)
    },
  }
  await writeWsBytes(devB, 'themes/custom.json', enc('{"color":"local-2"}'))
  await assert.rejects(
    () => runCloudSync({ vfs: devB, backend: deadlocked, host: 'dsh', deviceName: 'DevB' }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR && err.status === 412,
  )
  await assert.rejects(() => devB.readFile(SYNC_JOURNAL_PATH), { code: 'ENOENT' })
})

test('settings.json conflict strips secrets from conflict copy and article conflict duplicates cover/inline-images cleanly', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:settings-article-conflict')
  const covId = '33333333-3333-4333-8333-333333333333'
  const diagId = '44444444-4444-4444-8444-444444444444'

  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1'], currentId: 'a1' })
  await writeWsBytes(devA, `covers/${covId}.png`, new Uint8Array([9, 8, 7]))
  await writeWsBytes(devA, `inline-images/${diagId}.png`, new Uint8Array([6, 5, 4]))
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '图文稿', 'base', {
    cover: { id: covId },
    coverRuns: [{ id: 'run1', format: 'png', count: 1, images: [{ id: covId }], status: 'succeeded' }],
    inlineDiagrams: [{ id: 'd1', assetId: diagId, format: 'png', anchorId: 'b_a1_1', insertedBlockId: 'b_a1_1', history: [] }],
  }))
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await writeWsJson(devA, 'settings.json', {
    brand: { author: 'BaseAuthor' },
    zhuque: { key: 'zq-a-secret' },
  })
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })
  await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB' })

  // Set local secret on DevB and modify both brand.author + article on both sides
  await writeWsJson(devA, 'settings.json', {
    brand: { author: 'RemoteAuthor' },
    zhuque: { key: 'zq-a-secret' },
  })
  await writeWsJson(devA, 'articles/a1/article.json', makeArticle('a1', '图文稿', 'remote-edit', {
    cover: { id: covId },
    coverRuns: [{ id: 'run1', format: 'png', count: 1, images: [{ id: covId }], status: 'succeeded' }],
    inlineDiagrams: [{ id: 'd1', assetId: diagId, format: 'png', anchorId: 'b_a1_1', insertedBlockId: 'b_a1_1', history: [] }],
  }))
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  await writeWsJson(devB, 'settings.json', {
    brand: { author: 'LocalAuthor' },
    zhuque: { key: 'zq-b-secret-never-leak' },
  })
  await writeWsJson(devB, 'articles/a1/article.json', makeArticle('a1', '图文稿', 'local-edit', {
    cover: { id: covId },
    coverRuns: [{ id: 'run1', format: 'png', count: 1, images: [{ id: covId }], status: 'succeeded' }],
    inlineDiagrams: [{ id: 'd1', assetId: diagId, format: 'png', anchorId: 'b_a1_1', insertedBlockId: 'b_a1_1', history: [] }],
  }))

  const res = await runCloudSync({ vfs: devB, backend, host: 'dsh', deviceName: 'DevB' })
  assert.equal(res.conflictCount, 2)

  // Verify settings conflict copy has NO secret anywhere (neither local copy nor backend blobs)
  const settingsConflict = res.conflicts.find(c => c.kind === 'settings-conflict')
  assert.ok(settingsConflict?.conflictPath)
  const localConflictSettings = await readWsJson(devB, settingsConflict.conflictPath)
  assert.equal(localConflictSettings.brand.author, 'LocalAuthor')
  assert.equal(localConflictSettings.zhuque?.key, undefined)
  assert.equal((await readWsJson(devB, 'settings.json')).brand.author, 'RemoteAuthor')
  assert.equal((await readWsJson(devB, 'settings.json')).zhuque.key, 'zq-b-secret-never-leak')

  for (const obj of await backend.list('')) {
    const got = await backend.get(obj.key)
    assert.equal(dec(got.bytes).includes('zq-b-secret-never-leak'), false, `leaked in ${obj.key}`)
  }

  // Verify duplicated conflict article has independent cloned cover & inline-image
  const articleConflict = res.conflicts.find(c => c.kind === 'article')
  assert.ok(articleConflict?.conflictArticleId)
  const copyArticle = await readWsJson(devB, `articles/${articleConflict.conflictArticleId}/article.json`)
  assert.notEqual(copyArticle.cover.id, covId)
  assert.notEqual(copyArticle.inlineDiagrams[0].assetId, diagId)
  assert.deepEqual(new Uint8Array(await devB.readFile(`/workspace/covers/${copyArticle.cover.id}.png`)), new Uint8Array([9, 8, 7]))
  assert.deepEqual(new Uint8Array(await devB.readFile(`/workspace/inline-images/${copyArticle.inlineDiagrams[0].assetId}.png`)), new Uint8Array([6, 5, 4]))
})

test('recoverSyncJournal Branch A deduplicates shared sha256 staging (get count === 1) and applies from .sync-staging/blobs/ without heap buffering', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:branch-a-dedup')

  const sharedBytes = new Uint8Array([10, 20, 30, 40, 50])
  const sharedSha = sha256Of(sharedBytes)
  const idxBytes = enc({ format: 2, order: [] })
  const idxSha = sha256Of(idxBytes)

  await backend.put(`blobs/${sharedSha}`, sharedBytes)
  await backend.put(`blobs/${idxSha}`, idxBytes)

  const targetManifest = {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision: 2,
    updatedAt: '2026-12-11T10:00:00.000Z',
    updatedBy: { deviceId: 'dev_a', deviceName: 'DevA', host: 'dsh' },
    files: {
      'index.json': { sha256: idxSha, size: idxBytes.byteLength },
      'media/dup1.bin': { sha256: sharedSha, size: sharedBytes.byteLength },
      'media/dup2.bin': { sha256: sharedSha, size: sharedBytes.byteLength },
      'media/dup3.bin': { sha256: sharedSha, size: sharedBytes.byteLength },
    },
    tombstones: {},
  }
  const targetManifestHash = await canonicalManifestHash(targetManifest)
  await backend.put('sync/manifest.json', enc(targetManifest))

  // Seed interrupted pull-only journal (staging wiped or missing -> must fetch sharedSha ONCE)
  await writeSyncState(vfs, {
    deviceId: 'dev_b',
    deviceName: 'DevB',
    backendKind: 'memory',
    backendIdentity: backend.identity,
    baseRevision: 1,
    baseFiles: {},
  })
  await vfs.writeFile(SYNC_JOURNAL_PATH, enc({
    backendIdentity: backend.identity,
    remoteCommit: false,
    targetRevision: 2,
    targetManifestHash,
    targetManifest,
    preApplyLocalHashes: {},
    stage: 'applying_local',
  }))

  let sharedGetCount = 0
  let activeGets = 0
  let maxConcurrentGets = 0
  const trackedBackend = {
    ...backend,
    async get(key) {
      if (key.startsWith('blobs/')) {
        activeGets += 1
        maxConcurrentGets = Math.max(maxConcurrentGets, activeGets)
        await new Promise(r => setTimeout(r, 10))
        activeGets -= 1
      }
      if (key === `blobs/${sharedSha}`) sharedGetCount += 1
      return backend.get(key)
    },
  }

  const txReadStagingPaths = []
  const trackedVfs = {
    ...vfs,
    withLock(key, fn) {
      return vfs.withLock(key, txVfs => fn({
        ...txVfs,
        async readFile(path, opts) {
          if (path.startsWith('/workspace/.sync-staging/blobs/')) {
            txReadStagingPaths.push(path)
          }
          return txVfs.readFile(path, opts)
        },
      }))
    },
  }

  const res = await recoverSyncJournal({ vfs: trackedVfs, backend: trackedBackend, host: 'dsh', deviceName: 'DevB' })
  assert.equal(res.recovered, true)
  assert.equal(res.branch, 'A')
  assert.equal(sharedGetCount, 1, 'shared sha256 across 3 files must be downloaded exactly once')
  assert.ok(maxConcurrentGets <= 4, `expected bounded concurrency <= 4, got ${maxConcurrentGets}`)
  assert.equal(
    txReadStagingPaths.filter(p => p === `/workspace/.sync-staging/blobs/${sharedSha}`).length,
    3,
    'each target file must be read from .sync-staging/blobs/ inside txVfs rather than buffered in JS heap',
  )

  for (const rel of ['media/dup1.bin', 'media/dup2.bin', 'media/dup3.bin']) {
    assert.deepEqual(new Uint8Array(await vfs.readFile(`/workspace/${rel}`)), sharedBytes)
  }
})

test('Final Fix Wave (2 & 6): sibling Store invalidates cache via index.json touch when only article.json mutates or deletes, and runCloudSync preserves mid-sync secrets baseline updates', async t => {
  // 2. Sibling Store cache invalidation when index.json content is unchanged
  const diskRoot = mkdtempSync(join(tmpdir(), 'ws-sibling-store-'))
  t.after(() => rmSync(diskRoot, { recursive: true, force: true }))
  const diskB = createDiskVfs(diskRoot)
  const devA = memVfs()
  const backend = createMemoryBackend('mem:sibling-store')

  await writeWsJson(devA, 'index.json', { format: 2, order: ['a1', 'a2'], currentId: 'a1' })
  await writeWsJson(devA, 'articles/a1/article.json', createArticle({ id: 'a1', markdown: '# 标题V1\n\n第一版内容。' }))
  await writeWsJson(devA, 'articles/a1/history.json', [])
  await writeWsJson(devA, 'articles/a2/article.json', createArticle({ id: 'a2', markdown: '# 第二篇\n\n待删除。' }))
  await writeWsJson(devA, 'articles/a2/history.json', [])
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  await runCloudSync({ vfs: diskB, backend, host: 'dsh', deviceName: 'DiskB' })
  const siblingStore = new Store(diskRoot)
  const warm1 = await siblingStore.read()
  assert.equal(warm1.articles.find(a => a.id === 'a1').title, '标题V1')

  // DevA modifies ONLY articles/a1/article.json (index.json untouched!)
  await writeWsJson(devA, 'articles/a1/article.json', createArticle({ id: 'a1', markdown: '# 标题V2\n\n远端已更新。' }))
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })

  const pullUpdate = await runCloudSync({ vfs: diskB, backend, host: 'dsh', deviceName: 'DiskB' })
  assert.equal(pullUpdate.pulledCount, 1)
  const afterUpdate = await siblingStore.read()
  assert.equal(afterUpdate.articles.find(a => a.id === 'a1').title, '标题V2', 'sibling Store must invalidate cache even when index.json bytes did not change')

  // DevA deletes articles/a2/article.json without touching index.json
  await devA.rm('/workspace/articles/a2', { recursive: true, force: true })
  await runCloudSync({ vfs: devA, backend, host: 'dsh', deviceName: 'DevA' })
  const pullDelete = await runCloudSync({ vfs: diskB, backend, host: 'dsh', deviceName: 'DiskB' })
  assert.equal(pullDelete.pullDeletedCount, 2)
  const afterDelete = await siblingStore.read()
  assert.equal(afterDelete.articles.find(a => a.id === 'a2'), undefined, 'sibling Store must invalidate cache when article is deleted')

  // 6. runCloudSync re-reads syncState inside withLock so concurrent syncEncryptedSecrets updates are never clobbered
  const vfsSec = memVfs()
  const secBackend = createMemoryBackend('mem:mid-sync-secrets')
  await writeWsJson(vfsSec, 'index.json', { format: 2, order: ['s1'], currentId: 's1' })
  await writeWsJson(vfsSec, 'articles/s1/article.json', createArticle({ id: 's1', markdown: '# 密钥基线测试\n\n初始。' }))
  await writeWsJson(vfsSec, 'articles/s1/history.json', [])
  await writeWsJson(vfsSec, 'settings.json', { zhuque: { key: 'zq-secret-sync' } })
  await runCloudSync({ vfs: vfsSec, backend: secBackend, host: 'dsh', deviceName: 'SecDev' })

  // Trigger another sync after modifying article, and inject a concurrent syncEncryptedSecrets during blob upload (before withLock)
  await writeWsJson(vfsSec, 'articles/s1/article.json', createArticle({ id: 's1', markdown: '# 密钥基线测试\n\n第二次同步。' }))
  let injectedSecrets = false
  let secResult = null
  const raceBackend = {
    ...secBackend,
    async put(key, bytes, opts) {
      if (!injectedSecrets && key.startsWith('blobs/')) {
        injectedSecrets = true
        secResult = await syncEncryptedSecrets({
          vfs: vfsSec,
          backend: secBackend,
          passphrase: 'mid-sync-passphrase-123',
        })
      }
      return secBackend.put(key, bytes, opts)
    },
  }
  const syncAfterSec = await runCloudSync({ vfs: vfsSec, backend: raceBackend, host: 'dsh', deviceName: 'SecDev' })
  assert.equal(syncAfterSec.status, 'synced')
  assert.ok(secResult?.generationId)
  const finalState = await readSyncState(vfsSec)
  assert.equal(finalState.lastSecretsGenerationId, secResult.generationId)
  assert.equal(finalState.lastSecretsRevision, secResult.revision)
  assert.deepEqual(finalState.lastSecretsFieldHashes, secResult.fieldHashes)
})

test('runCloudSync retries transient blob upload/download network timeouts, skips retry on auth errors, and uses putMultipart for >8MB blobs', async () => {
  // 1. Transient upload & download timeout retries succeed
  const devA = memVfs()
  const devB = memVfs()
  const baseBackend = createMemoryBackend('mem:retry-blobs')
  await writeWsJson(devA, 'index.json', { format: 2, order: ['r1'], currentId: 'r1' })
  await writeWsJson(devA, 'articles/r1/article.json', createArticle({ id: 'r1', markdown: '# 重试测试\n\n内容。' }))
  await writeWsJson(devA, 'articles/r1/history.json', [])
  await writeWsBytes(devA, 'images/img-big.bin', new Uint8Array(8 * 1024 * 1024 + 64).fill(7))

  const uploadFailures = new Map()
  const multipartKeys = []
  const flakyUploadBackend = {
    ...baseBackend,
    async put(key, bytes, opts) {
      if (key.startsWith('blobs/')) {
        const count = uploadFailures.get(key) ?? 0
        if (count < 1) {
          uploadFailures.set(key, count + 1)
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, '连接 R2 失败或超时：The operation was aborted due to timeout', 502)
        }
      }
      return baseBackend.put(key, bytes, opts)
    },
    async putMultipart(key, bytes, opts) {
      multipartKeys.push(key)
      const count = uploadFailures.get(key) ?? 0
      if (count < 1) {
        uploadFailures.set(key, count + 1)
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, '连接 R2 失败或超时：The operation was aborted due to timeout', 502)
      }
      return baseBackend.putMultipart(key, bytes, opts)
    },
  }

  const pushRes = await runCloudSync({
    vfs: devA,
    backend: flakyUploadBackend,
    host: 'dsh',
    deviceName: 'DevA',
    transferRetryDelayMs: 0,
  })
  assert.equal(pushRes.status, 'synced')
  assert.equal(new Set(multipartKeys).size, 1, '>8MB blob must use putMultipart')
  assert.equal(multipartKeys.length, 2, 'timed-out >8MB blob must be retried via putMultipart')

  // 2. Transient download timeout retries succeed on DevB
  const downloadFailures = new Map()
  const flakyDownloadBackend = {
    ...baseBackend,
    async get(key, opts) {
      if (key.startsWith('blobs/')) {
        const count = downloadFailures.get(key) ?? 0
        if (count < 1) {
          downloadFailures.set(key, count + 1)
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, '连接 R2 失败或超时：The operation was aborted due to timeout', 502)
        }
      }
      return baseBackend.get(key, opts)
    },
  }
  const pullRes = await runCloudSync({
    vfs: devB,
    backend: flakyDownloadBackend,
    host: 'dsh',
    deviceName: 'DevB',
    transferRetryDelayMs: 0,
  })
  assert.equal(pullRes.status, 'synced')
  const pulledBig = await devB.readFile('/workspace/images/img-big.bin')
  assert.equal(pulledBig.byteLength, 8 * 1024 * 1024 + 64)

  // 3. Non-retryable CLOUD_AUTH_ERROR fails immediately (1 attempt)
  const devC = memVfs()
  await writeWsJson(devC, 'index.json', { format: 2, order: ['c1'], currentId: 'c1' })
  await writeWsJson(devC, 'articles/c1/article.json', createArticle({ id: 'c1', markdown: '# 鉴权失败\n\n测试。' }))
  await writeWsJson(devC, 'articles/c1/history.json', [])
  let authPutAttempts = 0
  const authFailBackend = {
    ...createMemoryBackend('mem:auth-fail'),
    async put(key, bytes, opts) {
      if (key.startsWith('blobs/')) {
        authPutAttempts += 1
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'R2 鉴权失败（HTTP 403）', 403)
      }
      return { etag: '"e"' }
    },
  }
  await assert.rejects(
    () => runCloudSync({ vfs: devC, backend: authFailBackend, host: 'dsh', deviceName: 'DevC', transferRetryDelayMs: 0 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
  )
  assert.ok(authPutAttempts <= 4, 'auth errors must not be retried per blob')
})


import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import {
  checkStartupCloudStatus,
  createCloudSyncController,
  describeCloudBanner,
  executeCloudBannerAction,
  formFromConfig,
  resolveBannerPermissionRetry,
} from '../client/cloud-sync-model.js'
import { createArticle } from '../src/article.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import { createCloudApi } from '../src/cloud-api.js'
import { SYNC_JOURNAL_PATH, readSyncBaseJson, readSyncConfig, readSyncState } from '../src/cloud-config.js'
import { canonicalManifestHash, MANIFEST_FORMAT, MANIFEST_SCHEMA_VERSION, sha256Hex } from '../src/cloud-manifest.js'
import { decryptSecretsEnvelope } from '../src/cloud-secrets.js'
import { route } from '../src/host.js'
import { acquireJobLeaseSync, createJobOwner, disposeJobOwner } from '../src/job-lease.js'
import { PREP_EMPTY } from '../src/prep.js'
import { readSettings, updateSettings } from '../src/settings.js'
import { JsonStore, Store } from '../src/store.js'

const enc = s => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s, null, 2))
const dec = b => new TextDecoder().decode(b)

function setupHost(t, { hostLabel = 'dsh', createCloudBackend, pipeline } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ws-cloud-host-m2-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
  const insightsStore = new JsonStore(root, { file: 'insights.json', empty: { v: 1 } })
  const deps = {
    ctx: { get: () => null },
    store,
    prepStore,
    insightsStore,
    pipeline: pipeline ?? { job: () => null, jobs: new Map() },
    hostLabel,
    createCloudBackend,
  }

  async function request(path, { method, body } = {}) {
    const reqMethod = method ?? (body !== undefined ? 'POST' : 'GET')
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: reqMethod,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    let ended
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      setHeader(name, value) { this.headers[name.toLowerCase()] = value },
      end(value) {
        this.headersSent = true
        const ct = this.headers['content-type'] ?? ''
        ended = ct.startsWith('application/json') ? JSON.parse(String(value ?? 'null')) : value
      },
    }
    await route(deps, req, res)
    return { status: res.statusCode, headers: res.headers, body: ended }
  }

  return { root, store, prepStore, insightsStore, deps, request }
}

async function configureR2(request, { accountId = 'a'.repeat(32), bucket = 'priv-sync', encryptSecrets = false } = {}) {
  const res = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      encryptSecrets,
      r2: {
        accountId,
        accessKeyId: 'ak-m2',
        secretAccessKey: 'sk-m2-secret',
        bucket,
        prefix: 'ws-sync',
        privateConfirmed: true,
      },
    },
  })
  assert.equal(res.status, 200)
  return res.body
}

test('desktop M2 /dsh-xiaoyue-write-flow/cloud/check detects updates, pending journal, and silent offline degradation', async t => {
  let failGet = false
  const mem = createMemoryBackend('mem:m2-check')
  const backend = {
    ...mem,
    async get(key) {
      if (failGet) throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'network timeout', 503)
      return mem.get(key)
    },
  }
  const { root, store, request } = setupHost(t, {
    hostLabel: 'dsh',
    createCloudBackend: () => backend,
  })

  // HTTP method validation
  assert.equal((await request('cloud/check', { method: 'POST', body: {} })).status, 405)
  assert.equal((await request('cloud/sync', { method: 'GET' })).status, 405)

  // Unconfigured check -> configured: false
  const unconf = await request('cloud/check')
  assert.equal(unconf.status, 200)
  assert.equal(unconf.body.configured, false)

  await configureR2(request)

  // Offline silent check degrades gracefully without throwing
  failGet = true
  const offlineSilent = await request('cloud/check?silent=1')
  assert.equal(offlineSilent.status, 200)
  assert.equal(offlineSilent.body.configured, true)
  assert.equal(offlineSilent.body.offline, true)
  assert.ok(offlineSilent.body.error)

  // Non-silent check surfaces network error
  const offlineLoud = await request('cloud/check')
  assert.equal(offlineLoud.status, 503)
  failGet = false

  // Upload a remote manifest from another device
  const remoteArticle = createArticle({ id: 'art_remote', markdown: '# 云端新稿\n\n来自另一台设备。' })
  const artBytes = enc(remoteArticle)
  const artSha = await sha256Hex(artBytes)
  const idxBytes = enc({ format: 2, order: ['art_remote'], currentId: 'art_remote' })
  const idxSha = await sha256Hex(idxBytes)
  await mem.put(`blobs/${artSha}`, artBytes)
  await mem.put(`blobs/${idxSha}`, idxBytes)
  const manifest = {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision: 3,
    updatedAt: '2026-12-11T09:00:00.000Z',
    updatedBy: { deviceId: 'dev_mac', deviceName: 'Mac Studio', host: 'dsh' },
    files: {
      'index.json': { sha256: idxSha, size: idxBytes.byteLength },
      'articles/art_remote/article.json': { sha256: artSha, size: artBytes.byteLength },
    },
    tombstones: {},
  }
  await mem.put('sync/manifest.json', enc(manifest))

  const hasUpdate = await request('cloud/check?silent=1')
  assert.equal(hasUpdate.status, 200)
  assert.equal(hasUpdate.body.configured, true)
  assert.equal(hasUpdate.body.offline, false)
  assert.equal(hasUpdate.body.hasUpdate, true)
  assert.equal(hasUpdate.body.remoteRevision, 3)
  assert.equal(hasUpdate.body.remoteUpdatedBy.deviceName, 'Mac Studio')
  assert.equal(hasUpdate.body.hasPendingJournal, false)

  // Pending journal detected even when offline
  await store.read()
  writeFileSync(join(root, '.sync-journal.json'), JSON.stringify({ backendIdentity: mem.identity, stage: 'applying_local' }))
  failGet = true
  const offlineJournal = await request('cloud/check?silent=1')
  assert.equal(offlineJournal.status, 200)
  assert.equal(offlineJournal.body.offline, true)
  assert.equal(offlineJournal.body.hasPendingJournal, true)
})

test('desktop M2 /dsh-xiaoyue-write-flow/cloud/sync handles first-sync strategies, conflict copies, busy 409, and cache invalidation', async t => {
  const mem = createMemoryBackend('mem:m2-sync')
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })

  await configureR2(hostA.request, { bucket: 'sync-ab' })
  await configureR2(hostB.request, { bucket: 'sync-ab' })

  // Host A creates an article and pushes initial revision
  const artA = createArticle({ id: 'art_shared', markdown: '# 初始标题\n\n第一版正文。' })
  await hostA.store.update(s => {
    s.articles.push(artA)
    s.currentId = artA.id
  })
  const push1 = await hostA.request('cloud/sync', { body: {} })
  assert.equal(push1.status, 200)
  assert.equal(push1.body.status, 'synced')
  assert.equal(push1.body.revision, 1)

  // Host B already has local data and no base -> needsFirstSync
  const artBLocal = createArticle({ id: 'art_b_only', markdown: '# B 本地草稿\n\n本地内容。' })
  await hostB.store.update(s => {
    s.articles.push(artBLocal)
    s.currentId = artBLocal.id
  })
  const firstCheck = await hostB.request('cloud/sync', { body: {} })
  assert.equal(firstCheck.status, 200)
  assert.equal(firstCheck.body.needsFirstSync, true)
  assert.equal(firstCheck.body.remoteRevision, 1)

  // Host B chooses 'merge' -> receives art_shared AND keeps art_b_only, invalidating store cache
  const merged = await hostB.request('cloud/sync', { body: { firstSyncStrategy: 'merge' } })
  assert.equal(merged.status, 200)
  assert.equal(merged.body.needsFirstSync, false)
  assert.equal(merged.body.status, 'synced')
  const bState = await hostB.request('state')
  assert.equal(bState.status, 200)
  assert.equal(bState.body.articles.some(a => a.id === 'art_shared'), true)
  assert.equal(bState.body.articles.some(a => a.id === 'art_b_only'), true)

  // Host A syncs to pick up art_b_only
  const aSync2 = await hostA.request('cloud/sync', { body: {} })
  assert.equal(aSync2.status, 200)
  const aState2 = await hostA.request('state')
  assert.equal(aState2.body.articles.some(a => a.id === 'art_b_only'), true)

  // Both A and B edit art_shared independently -> conflict copy created on B sync
  await hostA.store.update(s => {
    const a = s.articles.find(x => x.id === 'art_shared')
    a.title = 'A 修改后的标题'
    a.blocks[0].text = 'A 修改后的正文。'
  })
  await hostA.request('cloud/sync', { body: {} })

  await hostB.store.update(s => {
    const b = s.articles.find(x => x.id === 'art_shared')
    b.title = 'B 修改后的标题'
    b.blocks[0].text = 'B 修改后的正文。'
  })

  // Busy job lease blocks sync with 409
  const owner = createJobOwner()
  acquireJobLeaseSync(hostB.root, 'art_shared', 'cover', { ownerId: owner, host: 'dsh', label: '生成封面' })
  try {
    const busySync = await hostB.request('cloud/sync', { body: {} })
    assert.equal(busySync.status, 409)
  } finally {
    disposeJobOwner(owner)
  }

  const conflictSync = await hostB.request('cloud/sync', { body: {} })
  assert.equal(conflictSync.status, 200)
  assert.equal(conflictSync.body.status, 'synced')
  assert.equal(conflictSync.body.conflictCount, 1)
  assert.equal(conflictSync.body.conflicts.length, 1)
  assert.equal(conflictSync.body.conflicts[0].kind, 'article')
  assert.match(conflictSync.body.conflicts[0].conflictTitle, /冲突副本/)

  const bStateAfter = await hostB.request('state')
  assert.equal(bStateAfter.body.articles.find(a => a.id === 'art_shared').title, 'A 修改后的标题')
  assert.equal(bStateAfter.body.articles.some(a => /冲突副本/.test(a.title)), true)
})

test('desktop M2 /dsh-xiaoyue-write-flow/cloud/recover completes interrupted journal and invalidates caches', async t => {
  const mem = createMemoryBackend('mem:m2-recover')
  const { root, store, request } = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(request)

  // Warm store cache with stale local state
  const oldArt = createArticle({ id: 'art_old', markdown: '# 崩溃前旧标题\n\n崩溃前正文。' })
  await store.update(s => {
    s.articles.push(oldArt)
    s.currentId = oldArt.id
  })
  await request('state')

  // Prepare remote manifest rev 1 with updated article and write pull-only .sync-journal.json
  const newArt = { ...structuredClone(oldArt), title: '恢复后新标题' }
  const newBytes = enc(newArt)
  const newSha = await sha256Hex(newBytes)
  const oldBytes = readFileSync(join(root, 'articles', 'art_old', 'article.json'))
  const oldSha = await sha256Hex(oldBytes)
  const idxBytes = readFileSync(join(root, 'index.json'))
  const idxSha = await sha256Hex(idxBytes)
  await mem.put(`blobs/${newSha}`, newBytes)
  await mem.put(`blobs/${idxSha}`, idxBytes)

  const targetManifest = {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision: 2,
    updatedAt: '2026-12-11T09:10:00.000Z',
    updatedBy: { deviceId: 'dev_a', deviceName: 'DevA', host: 'dsh' },
    files: {
      'index.json': { sha256: idxSha, size: idxBytes.byteLength },
      'articles/art_old/article.json': { sha256: newSha, size: newBytes.byteLength },
    },
    tombstones: {},
  }
  await mem.put('sync/manifest.json', enc(targetManifest))

  const journal = {
    backendIdentity: mem.identity,
    remoteCommit: false,
    targetRevision: 2,
    targetManifestHash: await canonicalManifestHash(targetManifest),
    targetManifest,
    preApplyLocalHashes: {
      'index.json': { sha256: idxSha, size: idxBytes.byteLength },
      'articles/art_old/article.json': { sha256: oldSha, size: oldBytes.byteLength },
    },
    stage: 'applying_local',
  }
  writeFileSync(join(root, '.sync-journal.json'), JSON.stringify(journal, null, 2))

  const recovered = await request('cloud/recover', { body: {} })
  assert.equal(recovered.status, 200)
  assert.equal(recovered.body.recovered, true)
  assert.equal(recovered.body.branch, 'A')
  assert.equal(existsSync(join(root, '.sync-journal.json')), false)

  const stateAfter = await request('state')
  assert.equal(stateAfter.body.current.title, '恢复后新标题')
})

test('desktop M2 /dsh-xiaoyue-write-flow/cloud/gc and /dsh-xiaoyue-write-flow/cloud/repair handle orphan cleanup and MISSING_REMOTE_BLOB self-heal', async t => {
  const mem = createMemoryBackend('mem:m2-gc-repair')
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(hostA.request, { bucket: 'gc-repair' })
  await configureR2(hostB.request, { bucket: 'gc-repair' })

  const art = createArticle({ id: 'art_1', markdown: '# 完整对象\n\n第一段。' })
  await hostA.store.update(s => {
    s.articles.push(art)
    s.currentId = art.id
  })
  await hostA.request('cloud/sync', { body: {} })

  // Upload an 8-day-old orphan blob and verify GC deletes it while preserving active blobs
  const orphanSha = await sha256Hex(enc('orphan-blob'))
  await mem.put(`blobs/${orphanSha}`, enc('orphan-blob'))
  mem.setUpdatedAt(`blobs/${orphanSha}`, new Date(Date.now() - 8 * 86400_000).toISOString())

  const gcRes = await hostA.request('cloud/gc', { body: {} })
  assert.equal(gcRes.status, 200)
  assert.equal(gcRes.body.deleted, 1)
  assert.equal(await mem.get(`blobs/${orphanSha}`), null)

  // Delete one active blob remotely -> host B sync fails with MISSING_REMOTE_BLOB -> host A repairs -> host B sync succeeds
  const manifestObj = JSON.parse(dec((await mem.get('sync/manifest.json')).bytes))
  const artSha = manifestObj.files['articles/art_1/article.json'].sha256
  await mem.delete(`blobs/${artSha}`)

  const failedPull = await hostB.request('cloud/sync', { body: {} })
  assert.equal(failedPull.status, 404)
  assert.equal(failedPull.body.code, 'MISSING_REMOTE_BLOB')
  assert.equal(failedPull.body.affectedPaths.includes('articles/art_1/article.json'), true)

  const repairRes = await hostA.request('cloud/repair', { body: {} })
  assert.equal(repairRes.status, 200)
  assert.equal(repairRes.body.repaired.length, 1)
  assert.deepEqual(repairRes.body.stillMissing, [])

  const repairedPull = await hostB.request('cloud/sync', { body: {} })
  assert.equal(repairedPull.status, 200)
  assert.equal(repairedPull.body.status, 'synced')
})

test('desktop M2 /dsh-xiaoyue-write-flow/cloud/secrets/sync & /secrets/reset keep passphrase off disk and rotate generationId', async t => {
  const mem = createMemoryBackend('mem:m2-secrets')
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(hostA.request, { bucket: 'sec-bucket', encryptSecrets: true })
  await configureR2(hostB.request, { bucket: 'sec-bucket', encryptSecrets: true })

  await updateSettings(hostA.root, { zhuqueKey: 'zq-secret-a', mp: { appId: 'wx1234567890abcdef', appSecret: 'a'.repeat(32) } })

  // Weak passphrase rejected
  const weak = await hostA.request('cloud/secrets/sync', { body: { passphrase: 'short' } })
  assert.equal(weak.status, 400)

  const syncedA = await hostA.request('cloud/secrets/sync', { body: { passphrase: 'passphrase-one-123' } })
  assert.equal(syncedA.status, 200)
  assert.equal(syncedA.body.revision, 1)

  // Verify passphrase never persisted to disk files
  const configText = readFileSync(join(hostA.root, '.sync-config.json'), 'utf8')
  const stateText = readFileSync(join(hostA.root, '.sync-state.json'), 'utf8')
  const settingsText = readFileSync(join(hostA.root, 'settings.json'), 'utf8')
  for (const text of [configText, stateText, settingsText]) {
    assert.equal(text.includes('passphrase-one-123'), false)
  }

  // Host B checks -> sees secrets update, syncs with passphrase
  const checkB1 = await hostB.request('cloud/check?silent=1')
  assert.equal(checkB1.body.hasSecretsUpdate, true)
  const syncedB = await hostB.request('cloud/secrets/sync', { body: { passphrase: 'passphrase-one-123' } })
  assert.equal(syncedB.status, 200)
  assert.equal((await readSettings(hostB.root)).zhuqueKey, 'zq-secret-a')

  // Reset secrets on A with a new passphrase -> new generationId, revision = 1
  const resetRes = await hostA.request('cloud/secrets/reset', { body: { newPassphrase: 'brand-new-pass-456' } })
  assert.equal(resetRes.status, 200)
  assert.equal(resetRes.body.status, 'reset')
  assert.equal(resetRes.body.revision, 1)
  assert.notEqual(resetRes.body.generationId, syncedA.body.generationId)

  // Verify encrypted envelope uses new passphrase and still never persists passphrase on disk
  const envObj = JSON.parse(dec((await mem.get('sync/secrets.enc.json')).bytes))
  const decrypted = await decryptSecretsEnvelope(envObj, 'brand-new-pass-456')
  assert.equal(decrypted.settingsSecrets['zhuque.key'].value, 'zq-secret-a')
  assert.equal(readFileSync(join(hostA.root, '.sync-config.json'), 'utf8').includes('brand-new-pass-456'), false)

  // Host B detects generationId change even though revision is 1
  const checkB2 = await hostB.request('cloud/check?silent=1')
  assert.equal(checkB2.body.hasSecretsUpdate, true)
  assert.equal(checkB2.body.remoteSecretsGenerationId, resetRes.body.generationId)
})

test('desktop M2 snapshot restore honors publishLatest: true vs false', async t => {
  const mem = createMemoryBackend('mem:m2-snap-pub')
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(hostA.request, { bucket: 'snap-pub' })
  await configureR2(hostB.request, { bucket: 'snap-pub' })

  const artV1 = createArticle({ id: 'art_1', markdown: '# 快照版本一\n\n原始正文。' })
  await hostA.store.update(s => {
    s.articles.push(artV1)
    s.currentId = artV1.id
  })
  const snapRes = await hostA.request('cloud/snapshot/create', { body: {} })
  assert.equal(snapRes.status, 200)
  const snapKey = snapRes.body.snapshot.key

  // Mutate workspace and sync v2 to cloud + host B
  await hostA.store.update(s => {
    s.articles[0].title = '后来改坏的版本'
  })
  await hostA.request('cloud/sync', { body: {} })
  await hostB.request('cloud/sync', { body: {} })
  assert.equal((await hostB.request('state')).body.current.title, '后来改坏的版本')

  // 1. Restore with publishLatest: false -> resets local sync base so next sync triggers needsFirstSync
  const restoreLocalOnly = await hostA.request('cloud/snapshot/restore', {
    body: { key: snapKey, publishLatest: false },
  })
  assert.equal(restoreLocalOnly.status, 200)
  assert.equal(restoreLocalOnly.body.publishLatest, false)
  assert.equal((await hostA.request('state')).body.current.title, '快照版本一')
  const stateAfterReset = JSON.parse(readFileSync(join(hostA.root, '.sync-state.json'), 'utf8'))
  assert.equal(stateAfterReset.baseRevision, null)
  const syncAfterLocalOnly = await hostA.request('cloud/sync', { body: {} })
  assert.equal(syncAfterLocalOnly.body.needsFirstSync, true)

  // 2. Restore with publishLatest: true -> publishes new cloud revision so host B rolls back on sync
  const restoreAndPub = await hostA.request('cloud/snapshot/restore', {
    body: { key: snapKey, publishLatest: true },
  })
  assert.equal(restoreAndPub.status, 200)
  assert.equal(restoreAndPub.body.publishLatest, true)
  assert.ok(restoreAndPub.body.syncResult.revision > 1)

  const syncB = await hostB.request('cloud/sync', { body: {} })
  assert.equal(syncB.status, 200)
  assert.equal((await hostB.request('state')).body.current.title, '快照版本一')
})

test('createCloudApi M2 (memory VFS) supports full sync, secrets, gc, repair, and publishLatest', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.init()
  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['c1'], currentId: 'c1' }))
  await vfs.mkdir('/workspace/articles/c1', { recursive: true })
  await vfs.writeFile('/workspace/articles/c1/article.json', JSON.stringify(createArticle({ id: 'c1', markdown: '# M2\n\n内容。' })))

  const mem = createMemoryBackend('mem:m2')
  let refreshCount = 0
  const cloud = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'dsh',
    version: '0.4.10',
    deviceName: 'DSH',
    createCloudBackend: () => mem,
    onRestored: async () => { refreshCount += 1 },
  })

  await cloud.saveConfig({
    backendKind: 'r2',
    encryptSecrets: true,
    r2: { accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'dsh-m2', privateConfirmed: true },
  })

  const chk1 = await cloud.checkUpdates({ silent: true })
  assert.equal(chk1.configured, true)
  assert.equal(chk1.offline, false)
  assert.equal(chk1.hasUpdate, false)

  const synced = await cloud.sync({})
  assert.equal(synced.status, 'synced')
  assert.equal(synced.revision, 1)
  assert.equal(refreshCount >= 1, true)

  const sec = await cloud.syncSecrets({ passphrase: 'dsh-pass-1234' })
  assert.equal(sec.revision, 1)
  const gcOut = await cloud.gc({})
  assert.equal(gcOut.deleted, 0)
  const repOut = await cloud.repair({})
  assert.deepEqual(repOut.stillMissing, [])
})

test('cloud-sync-model M2: startup silent offline check, banner actions, first-sync choice, restore checkbox & authorizeAndRetry, memory-only passphrase', async () => {
  // 1. Startup silent check: offline returns null; pending journal still surfaces even offline; update surfaces device name
  assert.equal(await checkStartupCloudStatus({
    check: async () => ({ configured: true, offline: true, hasPendingJournal: false, hasUpdate: false, error: 'offline' }),
  }), null)
  assert.equal(await checkStartupCloudStatus({
    check: async () => { throw new Error('boom') },
  }), null)
  const offlineJournal = await checkStartupCloudStatus({
    check: async () => ({ configured: true, offline: true, hasPendingJournal: true }),
  })
  assert.equal(offlineJournal.hasPendingJournal, true)

  // Banner action: recover vs sync vs needsFirstSync vs secrets
  const calls = []
  const toasts = []
  await executeCloudBannerAction({
    banner: { hasPendingJournal: true },
    cloudApi: { recover: async () => { calls.push('recover'); return { status: 'recovered', recovered: true, conflictCount: 0 } } },
    refreshWorkspace: async () => calls.push('refresh'),
    onSyncResult: r => calls.push(`result:${r.status}`),
    onNeedsSettings: opts => calls.push(`settings:${JSON.stringify(opts)}`),
    setBannerState: b => calls.push(`banner:${b}`),
    toast: (msg, err) => toasts.push({ msg, err: Boolean(err) }),
  })
  assert.deepEqual(calls, ['recover', 'result:recovered', 'banner:null', 'refresh'])
  assert.equal(toasts[0].err, false)

  const settingsRedirects = []
  await executeCloudBannerAction({
    banner: { needsFirstSync: true, remoteUpdatedBy: { deviceName: 'Office Mac' } },
    cloudApi: {},
    onNeedsSettings: opts => settingsRedirects.push(opts),
  })
  assert.equal(settingsRedirects[0].needsFirstSync.remoteUpdatedBy.deviceName, 'Office Mac')

  // 2. Controller M2 flows with strict user-gesture permissions mock
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.init()
  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['a1'], currentId: 'a1' }))
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify(createArticle({ id: 'a1', markdown: '# 同步测试\n\n本地正文。' })))

  const mem = createMemoryBackend('mem:model-m2')
  // Seed remote manifest rev 1 so first sync prompts 3-way choice
  const remoteArt = createArticle({ id: 'a1', markdown: '# 同步测试\n\n远端正文。' })
  const rArtBytes = enc(remoteArt)
  const rArtSha = await sha256Hex(rArtBytes)
  const rIdxBytes = enc({ format: 2, order: ['a1'], currentId: 'a1' })
  const rIdxSha = await sha256Hex(rIdxBytes)
  await mem.put(`blobs/${rArtSha}`, rArtBytes)
  await mem.put(`blobs/${rIdxSha}`, rIdxBytes)
  await mem.put('sync/manifest.json', enc({
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision: 1,
    updatedAt: '2026-12-11T08:00:00.000Z',
    updatedBy: { deviceId: 'dev_r', deviceName: 'RemoteMac', host: 'dsh' },
    files: {
      'index.json': { sha256: rIdxSha, size: rIdxBytes.byteLength },
      'articles/a1/article.json': { sha256: rArtSha, size: rArtBytes.byteLength },
    },
    tombstones: {},
  }))

  const grantedOrigins = new Set()
  let gestureActive = false
  let requestCalls = 0
  let grantNextRequest = true
  const permsApi = {
    async contains(origins) { return origins.every(o => grantedOrigins.has(o)) },
    request(origins) {
      requestCalls += 1
      if (!gestureActive) return Promise.reject(new Error('must be inside user gesture'))
      if (grantNextRequest) {
        for (const o of origins) grantedOrigins.add(o)
        return Promise.resolve(true)
      }
      return Promise.resolve(false)
    },
  }
  const bridge = {
    requestHostPermission(target) {
      const origins = [].concat(target).map(t => (/\/\*$/.test(t) ? t : `https://${String(t).replace(/^https?:\/\//, '').replace(/\/+$/, '')}/*`)).filter(Boolean)
      if (!origins.length) return Promise.resolve(true)
      return permsApi.request(origins)
    },
  }
  const cloudApi = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'dsh',
    version: '0.4.10',
    createCloudBackend: () => mem,
    ensurePermission: async (accountId, { interactive = false } = {}) => {
      const origin = `https://${accountId}.r2.cloudflarestorage.com/*`
      if (await permsApi.contains([origin])) return true
      if (interactive) {
        let granted = false
        try { granted = await permsApi.request([origin]) } catch { granted = false }
        if (granted) return true
      }
      throw Object.assign(new Error(`需要授权访问 ${origin}`), { code: 'HOST_PERMISSION_REQUIRED', origin, status: 403 })
    },
  })

  const runInClickGesture = fn => {
    gestureActive = true
    try { return fn() } finally { gestureActive = false }
  }

  let currentConfig = await runInClickGesture(() => cloudApi.saveConfig({
    backendKind: 'r2',
    encryptSecrets: true,
    r2: { accountId: 'accctrl1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'ctrl-b', privateConfirmed: true },
  }))

  let firstSyncPrompt = null
  let syncResult = null
  let syncError = ''
  let missingBlobError = null
  let permPrompt = null
  let restoreModalCount = 0
  let seenDefaultPublishLatest = null

  const controller = createCloudSyncController({
    cloudApi,
    bridge,
    confirmAction: async () => true,
    promptRestoreConfirm: async ({ defaultPublishLatest }) => {
      restoreModalCount += 1
      seenDefaultPublishLatest = defaultPublishLatest
      return { confirmed: true, publishLatest: false }
    },
    setConfig: c => { currentConfig = c },
    setFirstSyncPrompt: p => { firstSyncPrompt = p },
    setSyncResult: r => { syncResult = r },
    setSyncError: e => { syncError = e },
    setMissingBlobError: e => { missingBlobError = e },
    setPermPrompt: fn => { permPrompt = typeof fn === 'function' ? fn(permPrompt) : fn },
  })

  // First sync triggers 3-way modal state
  await runInClickGesture(() => controller.runSync({ config: currentConfig }))
  assert.equal(firstSyncPrompt?.needsFirstSync, true)

  // Choose 'merge' -> creates conflict copy and clears firstSyncPrompt
  await runInClickGesture(() => controller.runSync({ config: currentConfig, firstSyncStrategy: 'merge' }))
  assert.equal(firstSyncPrompt, null)
  assert.equal(syncResult?.status, 'synced')
  assert.equal(syncResult?.conflictCount, 1)

  // Snapshot restore modal receives defaultPublishLatest = true when sync is active, and retry preserves confirmed + publishLatest
  const snapCreated = await runInClickGesture(() => controller.createSnapshot({ config: currentConfig }))
  const origRestore = cloudApi.restoreSnapshot.bind(cloudApi)
  let dropPermOnce = true
  cloudApi.restoreSnapshot = async (payload, opts) => {
    if (dropPermOnce) {
      dropPermOnce = false
      grantedOrigins.clear()
    }
    return origRestore(payload, opts)
  }
  grantNextRequest = true
  requestCalls = 0
  await runInClickGesture(() => controller.restoreSnapshot(snapCreated.snapshot, {
    config: currentConfig,
    syncStatus: { remoteRevision: syncResult.revision },
  }))
  assert.equal(restoreModalCount, 1)
  assert.equal(seenDefaultPublishLatest, true)
  assert.equal(permPrompt?.origin, 'https://accctrl1.r2.cloudflarestorage.com/*')

  grantNextRequest = true
  requestCalls = 0
  await runInClickGesture(() => controller.authorizeAndRetry(permPrompt))
  assert.equal(requestCalls, 1)
  assert.equal(restoreModalCount, 1, 'restore retry must not re-open restore confirmation modal')
  assert.equal(permPrompt, null)
  cloudApi.restoreSnapshot = origRestore

  // Passphrase stays memory-only (never written to .sync-config.json or form)
  const form = formFromConfig(currentConfig)
  assert.equal('passphrase' in form, false)
  const secRes = await runInClickGesture(() => controller.syncSecrets({ passphrase: 'my-secret-passphrase', config: currentConfig }))
  assert.equal(secRes?.revision, 1)
  const resetSecRes = await runInClickGesture(() => controller.resetSecrets({ newPassphrase: 'updated-passphrase-99', config: currentConfig }))
  assert.equal(resetSecRes?.revision, 1)
  assert.notEqual(resetSecRes?.generationId, secRes?.generationId)
  const rawCfg = dec(await vfs.readFile('/workspace/.sync-config.json'))
  assert.equal(rawCfg.includes('my-secret-passphrase'), false)
  assert.equal(rawCfg.includes('updated-passphrase-99'), false)

  // MISSING_REMOTE_BLOB surfaces missingBlobError, and repairBlobs heals & clears it
  const curManifest = JSON.parse(dec((await mem.get('sync/manifest.json')).bytes))
  const brokenSha = curManifest.files['articles/a1/article.json'].sha256
  // Delete local file and force a pull by removing local a1 and clearing baseRevision so sync tries to pull missing blob
  await mem.delete(`blobs/${brokenSha}`)
  await vfs.rm('/workspace/articles/a1/article.json', { force: true })
  const badSync = await runInClickGesture(() => controller.runSync({ config: currentConfig, firstSyncStrategy: 'pull-overwrite' }))
  assert.equal(badSync, null)
  assert.ok(missingBlobError?.affectedPaths?.includes('articles/a1/article.json'))
  assert.match(syncError, /缺失|MISSING_REMOTE_BLOB/)

  // Restore local file on another copy / write back and repair, or test runGc + repairBlobs cleanly
  await vfs.writeFile('/workspace/articles/a1/article.json', rArtBytes)
  const repaired = await runInClickGesture(() => controller.repairBlobs({ config: currentConfig }))
  assert.equal(repaired?.repaired?.length, 1)
  assert.equal(missingBlobError, null)
  const gcRes = await runInClickGesture(() => controller.runGc({ config: currentConfig }))
  assert.equal(gcRes?.deleted, 0)
})

test('cloud-api & client cloud-sync modules have zero node: or localStorage passphrase leaks and describeCloudBanner covers all banner variants', async () => {
  const apiSrc = readFileSync(new URL('../src/cloud-api.js', import.meta.url), 'utf8')
  const modelSrc = readFileSync(new URL('../client/cloud-sync-model.js', import.meta.url), 'utf8')
  const cardSrc = readFileSync(new URL('../client/cloud-sync-card.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(apiSrc, /from\s*["']node:/)
  assert.doesNotMatch(modelSrc, /from\s*["']node:/)
  assert.doesNotMatch(modelSrc, /localStorage|sessionStorage/)
  assert.doesNotMatch(cardSrc, /localStorage|sessionStorage/)

  assert.deepEqual(describeCloudBanner({ hasPendingJournal: true }), {
    kind: 'journal',
    text: '检测到上次同步中断',
    actionLabel: '完成恢复',
    deviceName: '',
  })
  assert.deepEqual(describeCloudBanner({
    hasUpdate: true,
    localBaseRevision: 2,
    remoteRevision: 4,
    remoteUpdatedBy: { deviceName: 'Mac Studio', host: 'dsh' },
  }), {
    kind: 'update',
    text: '云端有来自 Mac Studio 的新改动',
    actionLabel: '立即同步',
    deviceName: 'Mac Studio',
  })
  assert.equal(describeCloudBanner({
    hasUpdate: true,
    hasSecretsUpdate: true,
    localBaseRevision: 4,
    remoteRevision: 4,
  }).kind, 'secrets')

  const syncCalls = []
  await executeCloudBannerAction({
    banner: { hasUpdate: true, localBaseRevision: 1, remoteRevision: 2, remoteUpdatedBy: { deviceName: 'Laptop' } },
    cloudApi: { sync: async () => { syncCalls.push('sync'); return { status: 'synced', pulledCount: 2, pushedCount: 0, conflictCount: 0 } } },
    refreshWorkspace: async () => syncCalls.push('refresh'),
    onSyncResult: r => syncCalls.push(`res:${r.pulledCount}`),
    setBannerState: b => syncCalls.push(`banner:${b}`),
    toast: msg => syncCalls.push(`toast:${msg}`),
  })
  assert.equal(syncCalls[0], 'sync')
  assert.equal(syncCalls[1], 'res:2')
  assert.equal(syncCalls[2], 'banner:null')
  assert.equal(syncCalls[3], 'refresh')
  assert.match(syncCalls[4], /拉取 2 项/)

  // When sync has never been activated (baseRevision & remoteRevision both null), defaultPublishLatest is false
  let seenInactiveDefault = null
  const inactiveCtrl = createCloudSyncController({
    cloudApi: {
      inspectSnapshot: async () => ({ fileCount: 1, host: 'dsh' }),
      restoreSnapshot: async payload => ({ restoredFiles: 1, publishLatest: payload.publishLatest }),
    },
    promptRestoreConfirm: async ({ defaultPublishLatest }) => {
      seenInactiveDefault = defaultPublishLatest
      return { confirmed: false, publishLatest: false }
    },
  })
  await inactiveCtrl.restoreSnapshot({ key: 'snapshots/a.zip', bytes: 10 }, { config: { backendKind: 'r2', sync: { baseRevision: null } }, syncStatus: null })
  assert.equal(seenInactiveDefault, false)
})

test('Fix Round 1 regressions: restore busy unlock + syncStatus reset, recover->needsFirstSync->runSync, no minLength on passphrase', async () => {
  // 1. CloudSyncCard omits native minLength on passphrase inputs
  const cardSrc = readFileSync(new URL('../client/cloud-sync-card.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(cardSrc, /\bminLength\b/)

  // 2. Shared strict user-gesture mock setup
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.init()
  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['a1'], currentId: 'a1' }))
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify(createArticle({ id: 'a1', markdown: '# Fix1\n\n本地正文。' })))

  const mem = createMemoryBackend('mem:fix-round-1')
  const grantedOrigins = new Set()
  let gestureActive = false
  let requestCalls = 0
  let grantNextRequest = true
  const permsApi = {
    async contains(origins) { return origins.every(o => grantedOrigins.has(o)) },
    request(origins) {
      requestCalls += 1
      if (!gestureActive) return Promise.reject(new Error('must be inside user gesture'))
      if (grantNextRequest) {
        for (const o of origins) grantedOrigins.add(o)
        return Promise.resolve(true)
      }
      return Promise.resolve(false)
    },
  }
  const bridge = {
    requestHostPermission(target) {
      const origins = [].concat(target).map(t => (/\/\*$/.test(t) ? t : `https://${String(t).replace(/^https?:\/\//, '').replace(/\/+$/, '')}/*`)).filter(Boolean)
      if (!origins.length) return Promise.resolve(true)
      return permsApi.request(origins)
    },
  }
  const cloudApi = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'dsh',
    version: '0.4.10',
    createCloudBackend: () => mem,
    ensurePermission: async (accountId, { interactive = false } = {}) => {
      const origin = `https://${accountId}.r2.cloudflarestorage.com/*`
      if (await permsApi.contains([origin])) return true
      if (interactive) {
        let granted = false
        try { granted = await permsApi.request([origin]) } catch { granted = false }
        if (granted) return true
      }
      throw Object.assign(new Error(`需要授权访问 ${origin}`), { code: 'HOST_PERMISSION_REQUIRED', origin, status: 403 })
    },
  })
  const runInClickGesture = fn => {
    gestureActive = true
    try { return fn() } finally { gestureActive = false }
  }

  let currentConfig = await runInClickGesture(() => cloudApi.saveConfig({
    backendKind: 'r2',
    encryptSecrets: true,
    r2: { accountId: 'accfix1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'fix1-b', privateConfirmed: true },
  }))

  const busyHistory = []
  let currentBusy = null
  let syncStatus = null
  let firstSyncPrompt = null
  let _syncResult = null
  let permPrompt = null
  const stateChanges = []

  const controller = createCloudSyncController({
    cloudApi,
    bridge,
    confirmAction: async () => true,
    promptRestoreConfirm: async () => {
      // Critical #1: busy MUST be null while modal awaits user confirmation!
      assert.equal(currentBusy, null, 'busy must be cleared while restore confirmation modal is open')
      return { confirmed: true, publishLatest: false }
    },
    onSyncStateChange: (nextCheck, syncRes) => stateChanges.push({ nextCheck, syncRes }),
    setBusy: b => {
      currentBusy = b
      busyHistory.push(b)
    },
    setConfig: c => { currentConfig = c },
    setSyncStatus: next => {
      syncStatus = typeof next === 'function' ? next(syncStatus) : next
    },
    setFirstSyncPrompt: p => { firstSyncPrompt = p },
    setSyncResult: r => { _syncResult = r },
    setPermPrompt: fn => { permPrompt = typeof fn === 'function' ? fn(permPrompt) : fn },
  })

  // Initial sync + secrets sync + snapshot creation
  grantNextRequest = true
  await runInClickGesture(() => controller.runSync({ config: currentConfig }))
  await runInClickGesture(() => controller.syncSecrets({ passphrase: 'fix1-passphrase-abc', config: currentConfig }))
  const createdSnap = await runInClickGesture(() => controller.createSnapshot({ config: currentConfig }))
  assert.equal(syncStatus.lastSecretsRevision, 1)
  assert.ok(syncStatus.lastSecretsGenerationId)

  // Critical #1 & Important #6: restoreSnapshot with publishLatest: false unlocks modal (busy=null during prompt, 'restore:...' after),
  // AND resets lastSecretsRevision / lastSecretsGenerationId / localBaseRevision + fires onSyncStateChange
  busyHistory.length = 0
  stateChanges.length = 0
  const okRestore = await runInClickGesture(() => controller.restoreSnapshot(createdSnap.snapshot, {
    config: currentConfig,
    syncStatus,
  }))
  assert.equal(okRestore, true)
  const inspectIdx = busyHistory.indexOf(`inspect:${createdSnap.snapshot.key}`)
  const nullIdx = busyHistory.indexOf(null)
  const restoreIdx = busyHistory.indexOf(`restore:${createdSnap.snapshot.key}`)
  assert.ok(inspectIdx >= 0 && nullIdx > inspectIdx && restoreIdx > nullIdx, `unexpected busy transitions: ${JSON.stringify(busyHistory)}`)
  assert.equal(syncStatus.localBaseRevision, null)
  assert.equal(syncStatus.baseRevision, null)
  assert.equal(syncStatus.lastSecretsRevision, 0)
  assert.equal(syncStatus.lastSecretsGenerationId, null)
  assert.equal(syncStatus.needsFirstSync, true)
  assert.equal(stateChanges.at(-1).nextCheck.lastSecretsRevision, 0)
  assert.equal(stateChanges.at(-1).syncRes, null)

  // Critical #3: recoverJournal returning needsFirstSync sets firstSyncPrompt without blocking follow-up runSync
  // Write a mismatched-identity journal while remote has rev 1 and local has files
  await vfs.writeFile('/workspace/.sync-journal.json', JSON.stringify({
    backendIdentity: 'r2:old:bucket:prefix',
    remoteCommit: false,
    targetRevision: 1,
    targetManifest: {},
    preApplyLocalHashes: {},
    stage: 'applying_local',
  }))
  const recOut = await runInClickGesture(() => controller.recoverJournal({ config: currentConfig }))
  assert.equal(recOut?.needsFirstSync, true)
  assert.equal(firstSyncPrompt?.needsFirstSync, true)
  assert.equal(firstSyncPrompt?.fromRecover, undefined)
  // Follow-up strategy selection executes runSync (not a no-op recoverJournal)
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify(createArticle({ id: 'a1', markdown: '# Fix1\n\n本地新修改。' })))
  const applied = await runInClickGesture(() => controller.runSync({ config: currentConfig, firstSyncStrategy: 'merge' }))
  assert.equal(applied?.status, 'synced')
  assert.equal(applied?.needsFirstSync, false)
  assert.equal(firstSyncPrompt, null)

  // Critical #2 & Important #7: authorizeAndRetry succeeds in 1 request call (no infinite loop) across ALL M2 operations + banner pending action
  const m2Ops = [
    ['runSync', () => controller.runSync({ config: currentConfig })],
    ['recoverJournal', async () => {
      await vfs.writeFile('/workspace/.sync-journal.json', JSON.stringify({
        backendIdentity: mem.identity,
        remoteCommit: false,
        targetRevision: applied.revision,
        targetManifestHash: await canonicalManifestHash(JSON.parse(dec((await mem.get('sync/manifest.json')).bytes))),
        targetManifest: JSON.parse(dec((await mem.get('sync/manifest.json')).bytes)),
        preApplyLocalHashes: {},
        stage: 'applying_local',
      }))
      return controller.recoverJournal({ config: currentConfig })
    }],
    ['runGc', () => controller.runGc({ config: currentConfig })],
    ['repairBlobs', () => controller.repairBlobs({ config: currentConfig })],
    ['syncSecrets', () => controller.syncSecrets({ passphrase: 'fix1-passphrase-abc', config: currentConfig })],
    ['resetSecrets', () => controller.resetSecrets({ newPassphrase: 'fix1-newpass-xyz', config: currentConfig })],
  ]

  for (const [label, op] of m2Ops) {
    grantedOrigins.clear()
    grantNextRequest = false
    requestCalls = 0
    await runInClickGesture(op)
    assert.equal(permPrompt?.origin, 'https://accfix1.r2.cloudflarestorage.com/*', `${label} must trigger permPrompt`)

    grantNextRequest = true
    requestCalls = 0
    const retried = await runInClickGesture(() => controller.authorizeAndRetry(permPrompt))
    assert.equal(retried, true, `${label} retry must succeed`)
    assert.equal(requestCalls, 1, `${label} authorizeAndRetry must call permissions.request exactly once`)
    assert.equal(permPrompt, null, `${label} retry must clear permPrompt`)
  }

  // Top-banner permission retry path (`cloudPendingAction` for both 'update' and 'journal')
  for (const [actionKind, banner] of [
    ['update', { hasUpdate: true, localBaseRevision: 1, remoteRevision: 2 }],
    ['journal', { hasPendingJournal: true }],
  ]) {
    grantedOrigins.clear()
    grantNextRequest = false
    let capturedNeedsSettings = null
    await runInClickGesture(() => executeCloudBannerAction({
      banner,
      cloudApi,
      onNeedsSettings: opts => { capturedNeedsSettings = opts },
    }))
    assert.equal(capturedNeedsSettings?.error?.code, 'HOST_PERMISSION_REQUIRED')
    assert.equal(capturedNeedsSettings?.actionKind, actionKind)

    const bannerPermPrompt = {
      origin: capturedNeedsSettings.error.origin,
      retry: resolveBannerPermissionRetry(capturedNeedsSettings.actionKind, { controller, config: currentConfig }),
    }
    grantNextRequest = true
    requestCalls = 0
    const bannerRetried = await runInClickGesture(() => controller.authorizeAndRetry(bannerPermPrompt))
    assert.equal(bannerRetried, true, `banner ${actionKind} retry must succeed`)
    assert.equal(requestCalls, 1, `banner ${actionKind} retry must call permissions.request once without looping`)
    assert.equal(permPrompt, null, `banner ${actionKind} retry must not re-set permPrompt`)
  }
})

test('Final Fix Wave (3 & 4): restoreSnapshot resets stale Base even when publishLatest fails, and saveConfig preserves both r2 & gdrive & encryptSecrets across switches', async () => {
  // 3. restoreSnapshot({ key, publishLatest: true }) when publishWorkspaceAsLatest fails MUST clear pre-restore Base & journal
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.init()
  const mem = createMemoryBackend('mem:restore-fail-pub')
  let failManifestPublish = false
  const flakeyBackend = {
    ...mem,
    async put(key, bytes, opts) {
      if (failManifestPublish && key === 'sync/manifest.json') {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'simulated 412 publish failure', 412)
      }
      return mem.put(key, bytes, opts)
    },
  }

  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['a1'], currentId: 'a1' }))
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify(createArticle({ id: 'a1', markdown: '# 快照V1\n\n第一版。' })))

  const cloud = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'dsh',
    version: '0.4.10',
    createCloudBackend: () => flakeyBackend,
  })
  await cloud.saveConfig({
    backendKind: 'r2',
    encryptSecrets: true,
    r2: { accountId: 'acc-res', accessKeyId: 'ak-res', secretAccessKey: 'sk-res', bucket: 'res-b', privateConfirmed: true },
  })
  const snap = await cloud.createSnapshot()
  await cloud.sync({})

  // Advance to rev 2 with a post-snapshot article a2
  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['a1', 'a2'], currentId: 'a2' }))
  await vfs.mkdir('/workspace/articles/a2', { recursive: true })
  await vfs.writeFile('/workspace/articles/a2/article.json', JSON.stringify(createArticle({ id: 'a2', markdown: '# 快照后新稿\n\n第二版。' })))
  await cloud.sync({})

  // Plant a stale journal & staging artifact and fail publishWorkspaceAsLatest during restoreSnapshot(publishLatest: true)
  await vfs.writeFile(SYNC_JOURNAL_PATH, JSON.stringify({ backendIdentity: mem.identity, stage: 'committing' }))
  await vfs.mkdir('/workspace/.sync-staging', { recursive: true })
  await vfs.writeFile('/workspace/.sync-staging/stale.bin', 'old')

  failManifestPublish = true
  await assert.rejects(
    () => cloud.restoreSnapshot({ key: snap.snapshot.key, publishLatest: true }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR && err.status === 412,
  )
  failManifestPublish = false

  // Local workspace must hold rev 1 AND have NO stale pre-restore Base / journal / staging!
  await assert.rejects(() => vfs.readFile('/workspace/articles/a2/article.json'), { code: 'ENOENT' })
  await assert.rejects(() => vfs.readFile(SYNC_JOURNAL_PATH), { code: 'ENOENT' })
  assert.equal((await vfs.listFiles('/workspace')).some(p => p.startsWith('/workspace/.sync-staging')), false)
  assert.equal(await readSyncBaseJson(vfs, 'index.json'), null)
  const stateAfterFailedPub = await readSyncState(vfs)
  assert.equal(stateAfterFailedPub.baseRevision, null)
  assert.deepEqual(stateAfterFailedPub.baseFiles, {})

  // Subsequent sync must ask needsFirstSync instead of silently deleting post-snapshot remote a2!
  const nextSync = await cloud.sync({})
  assert.equal(nextSync.needsFirstSync, true)
  const remoteManifest = JSON.parse(dec((await mem.get('sync/manifest.json')).bytes))
  assert.ok(remoteManifest.files['articles/a2/article.json'], 'post-snapshot remote article must NOT be silently deleted')

  // 4. Symmetric backend credential & encryptSecrets preservation across r2 <-> gdrive <-> null switches
  await cloud.saveConfig({
    backendKind: 'r2',
    encryptSecrets: true,
    r2: {
      accountId: 'acc-sym-1',
      accessKeyId: 'ak-sym-1',
      secretAccessKey: 'sk-sym-1',
      bucket: 'sym-bucket',
      prefix: 'sym-prefix',
      privateConfirmed: true,
    },
  })
  await cloud.saveConfig({
    backendKind: 'gdrive',
    gdrive: {
      mode: 'custom',
      customClientId: 'gd-cid-1',
      customClientSecret: 'gd-csec-1',
      accountEmail: 'sym@example.com',
      accountSub: 'sub_sym_1',
      rootFolderId: 'rf_sym_1',
      rootFolderName: 'SymFolder',
      refreshToken: 'gd-rt-1',
      accessToken: 'gd-at-1',
      accessTokenExpiresAt: 9999999999999,
    },
  })
  let rawCfg = await readSyncConfig(vfs)
  assert.equal(rawCfg.encryptSecrets, true)
  assert.equal(rawCfg.r2.secretAccessKey, 'sk-sym-1')
  assert.equal(rawCfg.gdrive.refreshToken, 'gd-rt-1')

  // Pause sync (backendKind: null, omitting encryptSecrets) -> preserves BOTH r2 and gdrive AND encryptSecrets!
  const paused = await cloud.saveConfig({ backendKind: null })
  assert.equal(paused.backendKind, null)
  assert.equal(paused.encryptSecrets, true)
  rawCfg = await readSyncConfig(vfs)
  assert.equal(rawCfg.encryptSecrets, true)
  assert.equal(rawCfg.r2.secretAccessKey, 'sk-sym-1')
  assert.equal(rawCfg.gdrive.refreshToken, 'gd-rt-1')

  // Switch back to r2 (without retyping secrets, omitting encryptSecrets) -> keeps gdrive + r2 + encryptSecrets
  const backToR2 = await cloud.saveConfig({ backendKind: 'r2' })
  assert.equal(backToR2.backendKind, 'r2')
  assert.equal(backToR2.encryptSecrets, true)
  assert.equal(backToR2.r2.bucket, 'sym-bucket')
  rawCfg = await readSyncConfig(vfs)
  assert.equal(rawCfg.r2.secretAccessKey, 'sk-sym-1')
  assert.equal(rawCfg.gdrive.refreshToken, 'gd-rt-1')

  // Switch to gdrive (omitting gdrive fields and encryptSecrets) -> keeps r2 + gdrive + encryptSecrets
  const backToGd = await cloud.saveConfig({ backendKind: 'gdrive' })
  assert.equal(backToGd.backendKind, 'gdrive')
  assert.equal(backToGd.encryptSecrets, true)
  assert.equal(backToGd.gdrive.accountSub, 'sub_sym_1')
  rawCfg = await readSyncConfig(vfs)
  assert.equal(rawCfg.r2.secretAccessKey, 'sk-sym-1')
  assert.equal(rawCfg.gdrive.refreshToken, 'gd-rt-1')

  // Explicit encryptSecrets: false turns it off even when switching to null
  const disabledEnc = await cloud.saveConfig({ backendKind: null, encryptSecrets: false })
  assert.equal(disabledEnc.encryptSecrets, false)
  rawCfg = await readSyncConfig(vfs)
  assert.equal(rawCfg.encryptSecrets, false)
  assert.equal(rawCfg.r2.secretAccessKey, 'sk-sym-1')
  assert.equal(rawCfg.gdrive.refreshToken, 'gd-rt-1')
})

test('cloud sync pull-overwrite cleans local .bak sidecars so deleting synced articles removes attachments cleanly', async t => {
  const mem = createMemoryBackend('mem:m2-bak-pull-overwrite')
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(hostB.request, { bucket: 'bak-pull' })
  await configureR2(hostA.request, { bucket: 'bak-pull' })

  const coverId = '11111111-1111-4111-8111-111111111111'
  const diagramId = '22222222-2222-4222-8222-222222222222'
  mkdirSync(join(hostB.root, 'covers'), { recursive: true })
  mkdirSync(join(hostB.root, 'inline-images'), { recursive: true })
  writeFileSync(join(hostB.root, 'covers', `${coverId}.png`), Buffer.from('cover-bytes'))
  writeFileSync(join(hostB.root, 'inline-images', `${diagramId}.png`), Buffer.from('diagram-bytes'))

  const cloudArt = createArticle({ id: 'art_cloud', markdown: '# 云端归档稿\n\n带封面和插图。' })
  cloudArt.archivedAt = new Date().toISOString()
  cloudArt.cover = { id: coverId, format: 'png' }
  cloudArt.coverRuns = [{ id: 'run-1', format: 'png', status: 'succeeded', images: [{ id: coverId }] }]
  cloudArt.inlineDiagrams = [{ id: 'diag-1', assetId: diagramId, format: 'png', status: 'generated' }]
  await hostB.store.update(s => {
    s.articles.push(cloudArt)
    s.currentId = cloudArt.id
  })
  const pushB = await hostB.request('cloud/sync', { body: {} })
  assert.equal(pushB.status, 200)
  assert.equal(pushB.body.status, 'synced')

  // Host A has local old article + prep.json written twice (producing .bak files), plus a pre-existing orphan .bak
  const oldArt = createArticle({ id: 'art_local_old', markdown: '# 本地旧稿\n\n第一版。' })
  await hostA.store.update(s => {
    s.articles.push(oldArt)
    s.currentId = oldArt.id
  })
  await hostA.store.update(s => {
    s.articles[0].title = '本地旧稿 v2'
    s.articles[0].history.push({ at: new Date().toISOString(), label: '改一版', blocks: s.articles[0].blocks })
  })
  await hostA.prepStore.update(p => { p.notes.push({ id: 'n1', text: 'note 1', createdAt: new Date().toISOString() }) })
  await hostA.prepStore.update(p => { p.notes.push({ id: 'n2', text: 'note 2', createdAt: new Date().toISOString() }) })
  mkdirSync(join(hostA.root, 'articles', 'art_orphan_bak'), { recursive: true })
  writeFileSync(join(hostA.root, 'articles', 'art_orphan_bak', 'article.json.bak'), JSON.stringify({ id: 'art_orphan_bak', title: '幽灵稿', blocks: [] }))

  assert.equal(existsSync(join(hostA.root, 'prep.json.bak')), true)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_local_old', 'article.json.bak')), true)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_local_old', 'history.json.bak')), true)

  // First sync on Host A with pull-overwrite
  const syncA = await hostA.request('cloud/sync', { body: { firstSyncStrategy: 'pull-overwrite' } })
  assert.equal(syncA.status, 200)
  assert.equal(syncA.body.status, 'synced')

  // Stale .bak sidecars and old article dirs must be gone
  assert.equal(existsSync(join(hostA.root, 'prep.json.bak')), false)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_local_old')), false)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_orphan_bak')), false)

  const stateA = await hostA.request('state')
  assert.equal(stateA.status, 200)
  assert.deepEqual(stateA.body.storageProblems, [])
  assert.deepEqual(stateA.body.articles.map(a => a.id), ['art_cloud'])

  // Deleting the synced archived article on Host A must remove both attachments with no warning
  const delA = await hostA.request('articles/delete', { body: { id: 'art_cloud' } })
  assert.equal(delA.status, 200)
  assert.deepEqual(delA.body.assetCleanup, { ok: true, failedCount: 0, pendingCount: 0 })
  assert.equal(delA.body.warnings, undefined)
  assert.equal(existsSync(join(hostA.root, 'covers', `${coverId}.png`)), false)
  assert.equal(existsSync(join(hostA.root, 'inline-images', `${diagramId}.png`)), false)
})

test('three-way cloud sync deletes .bak sidecars with deleted articles and storage-problem delete warning explains cause', async t => {
  const mem = createMemoryBackend('mem:m2-bak-three-way')
  const hostB = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  const hostA = setupHost(t, { hostLabel: 'dsh', createCloudBackend: () => mem })
  await configureR2(hostB.request, { bucket: 'bak-3way' })
  await configureR2(hostA.request, { bucket: 'bak-3way' })

  const art1 = createArticle({ id: 'art_del_me', markdown: '# 待删稿\n\n内容。' })
  art1.archivedAt = new Date().toISOString()
  const art2 = createArticle({ id: 'art_keep', markdown: '# 保留稿\n\n内容。' })
  art2.archivedAt = new Date().toISOString()
  const coverId = '33333333-3333-4333-8333-333333333333'
  mkdirSync(join(hostB.root, 'covers'), { recursive: true })
  writeFileSync(join(hostB.root, 'covers', `${coverId}.png`), Buffer.from('keep-cover'))
  art2.cover = { id: coverId, format: 'png' }
  art2.coverRuns = [{ id: 'run-k', format: 'png', status: 'succeeded', images: [{ id: coverId }] }]

  await hostB.store.update(s => {
    s.articles.push(art1, art2)
    s.currentId = art2.id
  })
  await hostB.request('cloud/sync', { body: {} })
  await hostA.request('cloud/sync', { body: { firstSyncStrategy: 'pull-overwrite' } })

  // Touch art_del_me on Host A so local .bak sidecars exist, then sync it up
  await hostA.store.update(s => {
    const target = s.articles.find(a => a.id === 'art_del_me')
    target.title = '待删稿 v2'
    target.history.push({ at: new Date().toISOString(), label: 'h1', blocks: target.blocks })
    target.xhsRuns = [{ id: 'xr1', styleId: 'alpine', payload: { title: 't1', cards: [] } }]
  })
  await hostA.store.update(s => {
    const target = s.articles.find(a => a.id === 'art_del_me')
    target.title = '待删稿 v3'
    target.history.push({ at: new Date().toISOString(), label: 'h2', blocks: target.blocks })
    target.xhsRuns = [{ id: 'xr2', styleId: 'alpine', payload: { title: 't2', cards: [] } }]
  })
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_del_me', 'article.json.bak')), true)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_del_me', 'history.json.bak')), true)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_del_me', 'xhs-runs.json.bak')), true)

  await hostA.request('cloud/sync', { body: {} })
  await hostB.request('cloud/sync', { body: {} })

  // Host B deletes art_del_me and syncs
  const delB = await hostB.request('articles/delete', { body: { id: 'art_del_me' } })
  assert.equal(delB.status, 200)
  await hostB.request('cloud/sync', { body: {} })

  // Host A pulls deletion -> .bak sidecars & directory must be cleaned, no resurrection, no storageProblems
  const pullA = await hostA.request('cloud/sync', { body: {} })
  assert.equal(pullA.status, 200)
  assert.equal(existsSync(join(hostA.root, 'articles', 'art_del_me')), false)
  const stateA = await hostA.request('state')
  assert.deepEqual(stateA.body.storageProblems, [])
  assert.deepEqual(stateA.body.articles.map(a => a.id), ['art_keep'])

  // When a genuine storage problem exists, deleting an article surfaces the real reason instead of blaming permissions
  mkdirSync(join(hostA.root, 'articles', 'art_broken'), { recursive: true })
  writeFileSync(join(hostA.root, 'articles', 'art_broken', 'article.json'), '{broken json')
  hostA.store.reset()
  const delBlocked = await hostA.request('articles/delete', { body: { id: 'art_keep' } })
  assert.equal(delBlocked.status, 200)
  assert.equal(delBlocked.body.assetCleanup.ok, false)
  assert.equal(delBlocked.body.assetCleanup.failedCount, 1)
  assert.match(delBlocked.body.warnings?.[0] ?? '', /稿件已删除.*工作区存在异常备份或损坏记录.*暂停清理 1 个附件文件/)
  const retryBlocked = await hostA.request('assets/cleanup', { body: {} })
  assert.equal(retryBlocked.status, 200)
  assert.match(retryBlocked.body.warnings?.[0] ?? '', /工作区存在异常备份或损坏记录.*暂停清理 1 个残留附件/)
})

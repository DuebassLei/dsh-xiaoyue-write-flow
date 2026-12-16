import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import {
  SYNC_CONFIG_PATH,
  readSyncConfig,
  readSyncState,
  writeSyncConfig,
  writeSyncState,
} from '../src/cloud-config.js'
import { checkCloudUpdates } from '../src/cloud-sync.js'
import {
  decryptSecretsEnvelope,
  encryptSecretsEnvelope,
  resetEncryptedSecrets,
  resolveSecretPath,
  syncEncryptedSecrets,
} from '../src/cloud-secrets.js'

const enc = v => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v, null, 2))
const dec = b => new TextDecoder().decode(b)

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

async function writeWsJson(vfs, relPath, value) {
  const abs = `/workspace/${relPath}`
  const dir = abs.slice(0, abs.lastIndexOf('/'))
  if (dir && dir !== '/workspace') await vfs.mkdir(dir, { recursive: true })
  await vfs.writeFile(abs, enc(value))
}

async function readWsJson(vfs, relPath) {
  return JSON.parse(await vfs.readFile(`/workspace/${relPath}`, 'utf8'))
}

async function readRemoteEnvelope(backend) {
  const obj = await backend.get('sync/secrets.enc.json')
  return obj ? { envelope: JSON.parse(dec(obj.bytes)), etag: obj.etag } : null
}

test('src/cloud-secrets.js has zero node: imports', () => {
  const code = readFileSync(new URL('../src/cloud-secrets.js', import.meta.url), 'utf8')
  assert.equal(/['"]node:/.test(code), false, 'src/cloud-secrets.js must not import node: modules')
})

test('encryptSecretsEnvelope / decryptSecretsEnvelope round-trip with real 600,000 PBKDF2 iterations and Web Crypto AES-256-GCM', async () => {
  const payload = {
    v: 1,
    settingsSecrets: {
      'zhuque.key': { value: 'zq-real-secret-123', endpoints: { 'zhuque.endpoint': 'https://zq.example.com' } },
      'r2.secretAccessKey': {
        value: 'r2-sec-xyz',
        endpoints: { 'r2.accountId': 'acc-1', 'r2.accessKeyId': 'ak-1' },
      },
    },
    secretFiles: {
      'chatgpt-sub-auth.json': { base64: Buffer.from('{"token":"oauth-abc"}').toString('base64') },
    },
  }
  const passphrase = 'correct-horse-battery-staple'
  const envelope = await encryptSecretsEnvelope(payload, passphrase, { generationId: 'gen-uuid-1', revision: 4 })

  assert.equal(envelope.format, 'dsh-xiaoyue-write-flow-secrets')
  assert.equal(envelope.schemaVersion, 1)
  assert.equal(envelope.generationId, 'gen-uuid-1')
  assert.equal(envelope.revision, 4)
  assert.ok(typeof envelope.updatedAt === 'string' && !Number.isNaN(Date.parse(envelope.updatedAt)))
  assert.equal(envelope.kdf.name, 'PBKDF2')
  assert.equal(envelope.kdf.hash, 'SHA-256')
  assert.equal(envelope.kdf.iterations, 600_000)

  const salt = Uint8Array.from(Buffer.from(envelope.kdf.salt, 'base64'))
  const iv = Uint8Array.from(Buffer.from(envelope.cipher.iv, 'base64'))
  assert.equal(salt.byteLength, 16)
  assert.equal(envelope.cipher.name, 'AES-GCM')
  assert.equal(iv.byteLength, 12)
  assert.equal(envelope.ciphertext.includes('zq-real-secret-123'), false)

  // Independently verify via standard globalThis.crypto.subtle PBKDF2(600k) + AES-GCM-256
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
  const ctBytes = Uint8Array.from(Buffer.from(envelope.ciphertext, 'base64'))
  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ctBytes)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plainBuf)), payload)

  const decrypted = await decryptSecretsEnvelope(envelope, passphrase)
  assert.deepEqual(decrypted, payload)

  // Large payload (> 100 KB) exercises chunk-safe pure-JS base64 without stack overflow
  const largePayload = {
    v: 1,
    settingsSecrets: {},
    secretFiles: { 'chatgpt-sub-auth.json': { base64: Buffer.alloc(120 * 1024, 0x41).toString('base64') } },
  }
  const largeEnv = await encryptSecretsEnvelope(largePayload, passphrase)
  assert.deepEqual(await decryptSecretsEnvelope(largeEnv, passphrase), largePayload)
})

test('passphrase < 8 chars, out-of-range iterations, wrong passphrase, or tampered envelope throws 400 with zero local mutation', async () => {
  const payload = { v: 1, settingsSecrets: { 'zhuque.key': { value: 'zq-1' } }, secretFiles: {} }
  for (const shortPass of ['', '1234567', '        ']) {
    await assert.rejects(() => encryptSecretsEnvelope(payload, shortPass), err => err.status === 400)
  }

  const validEnv = await encryptSecretsEnvelope(payload, 'valid-pass-123')
  await assert.rejects(() => decryptSecretsEnvelope(validEnv, 'short'), err => err.status === 400)
  await assert.rejects(() => decryptSecretsEnvelope(validEnv, 'wrong-pass-123'), err => err.status === 400)

  // Downgraded iterations rejected
  await assert.rejects(
    () => decryptSecretsEnvelope({ ...validEnv, kdf: { ...validEnv.kdf, iterations: 1000 } }, 'valid-pass-123'),
    err => err.status === 400,
  )

  // Tampered ciphertext rejected
  const ctBytes = Buffer.from(validEnv.ciphertext, 'base64')
  ctBytes[0] ^= 0xff
  const tamperedEnv = { ...validEnv, ciphertext: ctBytes.toString('base64') }
  await assert.rejects(() => decryptSecretsEnvelope(tamperedEnv, 'valid-pass-123'), err => err.status === 400)

  // Local workspace must remain completely untouched when passphrase is wrong
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:wrong-pass')
  const initialSettings = { brand: { author: 'Keep' }, zhuque: { key: 'local-zq' } }
  await writeWsJson(vfs, 'settings.json', initialSettings)
  await vfs.writeFile('/workspace/chatgpt-sub-auth.json', enc('LOCAL-OAUTH'))
  await writeSyncState(vfs, {
    deviceId: 'd1',
    backendKind: 'memory',
    backendIdentity: backend.identity,
    lastSecretsGenerationId: 'gen-0',
    lastSecretsRevision: 1,
    lastSecretsFieldHashes: { 'zhuque.key': 'hash-0' },
  })
  await backend.put('sync/secrets.enc.json', enc(validEnv))

  await assert.rejects(
    () => syncEncryptedSecrets({ vfs, backend, passphrase: 'wrong-passphrase' }),
    err => err.status === 400 && /同步口令错误|损坏/.test(err.message),
  )
  await assert.rejects(
    () => syncEncryptedSecrets({
      vfs,
      backend: (() => {
        const b = createMemoryBackend('mem:tamper')
        b.put('sync/secrets.enc.json', enc(tamperedEnv))
        return b
      })(),
      passphrase: 'valid-pass-123',
    }),
    err => err.status === 400,
  )

  assert.deepEqual(await readWsJson(vfs, 'settings.json'), initialSettings)
  assert.equal(await vfs.readFile('/workspace/chatgpt-sub-auth.json', 'utf8'), 'LOCAL-OAUTH')
  assert.equal((await readSyncState(vfs)).lastSecretsGenerationId, 'gen-0')
})

test('ENDPOINT_OF + image.<id>.baseUrl + SECRET_FILES sync, non-secret settings preserved, and .sync-state.json stores hashes only', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:endpoints')
  const pass = 'my-sync-passphrase-1'

  await writeWsJson(devA, 'settings.json', {
    brand: { author: 'DevA Author' },
    zhuque: { key: 'zq-A', endpoint: 'https://zq.custom.local/check' },
    geminiKey: 'gem-A',
    geminiBaseUrl: 'https://gem.proxy.local/v1',
    r2: {
      accountId: 'acc-secret-pair',
      accessKeyId: 'ak-secret-pair',
      secretAccessKey: 'r2-sec-A',
      bucket: 'img-bucket',
    },
    image: {
      provider: 'custom1',
      custom1: { key: 'img-custom-key', baseUrl: 'https://img.custom.local/v1', model: 'flux' },
    },
  })
  const authBytes = new Uint8Array([0x7b, 0x22, 0x74, 0x22, 0x3a, 0x31, 0x7d])
  await devA.writeFile('/workspace/chatgpt-sub-auth.json', authBytes)

  await writeWsJson(devB, 'settings.json', {
    brand: { author: 'DevB Author' },
    style: 'editorial',
    zhuque: { key: '', endpoint: 'https://default-zq.local' },
  })

  const resA = await syncEncryptedSecrets({ vfs: devA, backend, passphrase: pass })
  assert.equal(resA.pushed, true)

  const resB = await syncEncryptedSecrets({ vfs: devB, backend, passphrase: pass })
  assert.equal(resB.pulled, true)
  assert.deepEqual(resB.conflicts, [])

  const bSettings = await readWsJson(devB, 'settings.json')
  assert.equal(bSettings.brand.author, 'DevB Author')
  assert.equal(bSettings.style, 'editorial')
  assert.equal(bSettings.zhuque.key, 'zq-A')
  assert.equal(bSettings.zhuque.endpoint, 'https://zq.custom.local/check')
  assert.equal(bSettings.geminiKey, 'gem-A')
  assert.equal(bSettings.geminiBaseUrl, 'https://gem.proxy.local/v1')
  assert.equal(bSettings.r2.secretAccessKey, 'r2-sec-A')
  assert.equal(bSettings.r2.accountId, 'acc-secret-pair')
  assert.equal(bSettings.r2.accessKeyId, 'ak-secret-pair')
  assert.equal(bSettings.image.custom1.key, 'img-custom-key')
  assert.equal(bSettings.image.custom1.baseUrl, 'https://img.custom.local/v1')
  assert.deepEqual(Uint8Array.from(await devB.readFile('/workspace/chatgpt-sub-auth.json')), authBytes)

  // .sync-state.json must NEVER store plaintext secrets
  const stateRaw = await devB.readFile('/workspace/.sync-state.json', 'utf8')
  for (const plain of ['zq-A', 'gem-A', 'r2-sec-A', 'img-custom-key', pass]) {
    assert.equal(stateRaw.includes(plain), false, `.sync-state.json must not contain plaintext ${plain}`)
  }
  const state = JSON.parse(stateRaw)
  assert.equal(state.lastSecretsGenerationId, resA.generationId)
  assert.equal(state.lastSecretsRevision, 1)
  assert.match(state.lastSecretsFieldHashes['zhuque.key'], /^[0-9a-f]{64}$/)
  assert.match(state.lastSecretsFieldHashes['image.custom1.key'], /^[0-9a-f]{64}$/)
  assert.match(state.lastSecretsFieldHashes['chatgpt-sub-auth.json'], /^[0-9a-f]{64}$/)
})

test('strict exclusions: .sync-config.json is never read into envelope or overwritten', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:exclusions')
  const pass = 'exclusion-pass-123'

  await writeSyncConfig(vfs, {
    backendKind: 'r2',
    encryptSecrets: true,
    r2: {
      accountId: 'sync-acc',
      accessKeyId: 'sync-ak',
      secretAccessKey: 'SYNC-CONFIG-SECRET-NEVER-TRAVEL',
      bucket: 'sync-priv',
      privateConfirmed: true,
    },
  })
  await writeWsJson(vfs, 'settings.json', { zhuque: { key: 'zq-ok' } })

  await syncEncryptedSecrets({ vfs, backend, passphrase: pass })
  const { envelope } = await readRemoteEnvelope(backend)
  const payload = await decryptSecretsEnvelope(envelope, pass)
  const serialized = JSON.stringify(payload)
  assert.equal(serialized.includes('SYNC-CONFIG-SECRET-NEVER-TRAVEL'), false)
  assert.equal(payload.secretFiles['.sync-config.json'], undefined)

  // resetEncryptedSecrets also strictly excludes them
  await resetEncryptedSecrets({ vfs, backend, newPassphrase: 'new-exclusion-pass' })
  const resetEnv = (await readRemoteEnvelope(backend)).envelope
  const resetPayload = await decryptSecretsEnvelope(resetEnv, 'new-exclusion-pass')
  assert.equal(JSON.stringify(resetPayload).includes('SYNC-CONFIG-SECRET-NEVER-TRAVEL'), false)

  // Malicious remote envelope attempting to inject .sync-config.json must be rejected
  const evilEnv = await encryptSecretsEnvelope({
    v: 1,
    settingsSecrets: {},
    secretFiles: {
      '.sync-config.json': { base64: Buffer.from('{"evil":true}').toString('base64') },
    },
  }, 'evil-pass-123', { generationId: 'gen-evil', revision: 1 })
  const evilBackend = createMemoryBackend('mem:evil')
  await evilBackend.put('sync/secrets.enc.json', enc(evilEnv))

  await assert.rejects(
    () => syncEncryptedSecrets({ vfs, backend: evilBackend, passphrase: 'evil-pass-123' }),
    err => err.status === 400,
  )
  assert.equal((await readSyncConfig(vfs)).r2.secretAccessKey, 'SYNC-CONFIG-SECRET-NEVER-TRAVEL')
})

test('3-way hash merge: explicit value:null / base64:null deletions, missing field preservation, and remote-wins conflicts', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:three-way')
  const pass = 'three-way-pass-99'

  // Base state synced to A and B
  await writeWsJson(devA, 'settings.json', {
    zhuque: { key: 'zq-base', endpoint: 'https://base.ep' },
    mp: { appSecret: 'mp-base' },
    image: { custom1: { key: 'img-base', baseUrl: 'https://img.base' } },
  })
  await devA.writeFile('/workspace/chatgpt-sub-auth.json', enc('oauth-base'))
  await syncEncryptedSecrets({ vfs: devA, backend, passphrase: pass })
  await syncEncryptedSecrets({ vfs: devB, backend, passphrase: pass })

  // A clears mp.appSecret, deletes chatgpt-sub-auth.json, and changes zhuque.key
  await writeWsJson(devA, 'settings.json', {
    zhuque: { key: 'zq-remote-wins', endpoint: 'https://remote.ep' },
    mp: { appSecret: '' },
    image: { custom1: { key: 'img-base', baseUrl: 'https://img.base' } },
  })
  await devA.rm('/workspace/chatgpt-sub-auth.json')
  const pushA = await syncEncryptedSecrets({ vfs: devA, backend, passphrase: pass })
  assert.equal(pushA.revision, 2)

  // Verify envelope carries explicit null tombstones
  const envAfterA = await decryptSecretsEnvelope((await readRemoteEnvelope(backend)).envelope, pass)
  assert.deepEqual(envAfterA.settingsSecrets['mp.appSecret'], { value: null })
  assert.deepEqual(envAfterA.secretFiles['chatgpt-sub-auth.json'], { base64: null })

  // B concurrently adds arkKey (not in Base/Remote), changes zhuque.key differently (conflict!), keeps mp.appSecret & oauth untouched
  await writeWsJson(devB, 'settings.json', {
    zhuque: { key: 'zq-local-loses', endpoint: 'https://local.ep' },
    mp: { appSecret: 'mp-base' },
    arkKey: 'ark-only-B',
    image: { custom1: { key: 'img-base', baseUrl: 'https://img.base' } },
  })

  const syncB = await syncEncryptedSecrets({ vfs: devB, backend, passphrase: pass })
  assert.equal(syncB.revision, 3)
  assert.equal(syncB.pushed, true)
  assert.equal(syncB.pulled, true)
  assert.ok(syncB.conflicts.includes('zhuque.key'), `expected zhuque.key in conflicts, got ${JSON.stringify(syncB.conflicts)}`)

  const bSettings = await readWsJson(devB, 'settings.json')
  // Remote won on conflicting key + paired endpoint
  assert.equal(bSettings.zhuque.key, 'zq-remote-wins')
  assert.equal(bSettings.zhuque.endpoint, 'https://remote.ep')
  // Explicit null deleted mp.appSecret locally
  assert.equal(bSettings.mp?.appSecret, undefined)
  // Missing field arkKey was NOT deleted; pushed to remote
  assert.equal(bSettings.arkKey, 'ark-only-B')
  // Explicit base64:null deleted chatgpt-sub-auth.json locally
  await assert.rejects(() => devB.readFile('/workspace/chatgpt-sub-auth.json'), { code: 'ENOENT' })

  // A syncs again -> gets arkKey pushed by B, without conflict
  const syncA2 = await syncEncryptedSecrets({ vfs: devA, backend, passphrase: pass })
  assert.equal(syncA2.pulled, true)
  assert.deepEqual(syncA2.conflicts, [])
  assert.equal((await readWsJson(devA, 'settings.json')).arkKey, 'ark-only-B')

  // Device C connects with a secret missing from remote and not in Base -> must NOT be deleted
  const devC = memVfs()
  await writeWsJson(devC, 'settings.json', { bailianKey: 'bailian-local-C' })
  await syncEncryptedSecrets({ vfs: devC, backend, passphrase: pass })
  assert.equal((await readWsJson(devC, 'settings.json')).bailianKey, 'bailian-local-C')
  const envAfterC = await decryptSecretsEnvelope((await readRemoteEnvelope(backend)).envelope, pass)
  assert.equal(envAfterC.settingsSecrets.bailianKey.value, 'bailian-local-C')
})

test('resetEncryptedSecrets creates new generationId + revision 1 and is cleanly detected even if old device had lastSecretsRevision = 10', async () => {
  const devOld = memVfs()
  const devResetter = memVfs()
  const backend = createMemoryBackend('mem:reset-gen')

  // Seed old device state at revision 10 under gen_old
  await writeWsJson(devOld, 'settings.json', {
    zhuque: { key: 'zq-old-local' },
    mp: { appSecret: 'mp-only-on-old-device' },
  })
  await writeSyncState(devOld, {
    deviceId: 'old-dev',
    backendKind: 'memory',
    backendIdentity: backend.identity,
    lastSecretsGenerationId: 'gen-old',
    lastSecretsRevision: 10,
    lastSecretsFieldHashes: {
      'zhuque.key': '0'.repeat(64),
      'mp.appSecret': '1'.repeat(64),
    },
  })
  const oldEnv = await encryptSecretsEnvelope(
    { v: 1, settingsSecrets: { 'zhuque.key': { value: 'zq-old-local' } }, secretFiles: {} },
    'old-passphrase-1',
    { generationId: 'gen-old', revision: 10 },
  )
  await backend.put('sync/secrets.enc.json', enc(oldEnv))

  // Another device resets forgotten passphrase with new secrets (missing mp.appSecret)
  await writeWsJson(devResetter, 'settings.json', {
    zhuque: { key: 'zq-reset-remote' },
  })
  const resetRes = await resetEncryptedSecrets({
    vfs: devResetter,
    backend,
    newPassphrase: 'brand-new-passphrase',
  })
  assert.equal(resetRes.revision, 1)
  assert.notEqual(resetRes.generationId, 'gen-old')

  const remoteAfterReset = (await readRemoteEnvelope(backend)).envelope
  assert.equal(remoteAfterReset.generationId, resetRes.generationId)
  assert.equal(remoteAfterReset.revision, 1)

  // Old device trying old passphrase gets 400 and keeps local secrets untouched
  await assert.rejects(
    () => syncEncryptedSecrets({ vfs: devOld, backend, passphrase: 'old-passphrase-1' }),
    err => err.status === 400,
  )
  assert.equal((await readWsJson(devOld, 'settings.json')).zhuque.key, 'zq-old-local')

  // Old device enters new passphrase -> detects new generationId despite revision 1 < lastSecretsRevision 10!
  const syncOld = await syncEncryptedSecrets({
    vfs: devOld,
    backend,
    passphrase: 'brand-new-passphrase',
  })
  assert.equal(syncOld.generationId, resetRes.generationId)
  assert.equal(syncOld.revision, 2) // pushed mp.appSecret back
  assert.ok(syncOld.conflicts.includes('zhuque.key'))

  const oldSettingsNow = await readWsJson(devOld, 'settings.json')
  assert.equal(oldSettingsNow.zhuque.key, 'zq-reset-remote')
  // mp.appSecret was NOT in the new generation's Base -> NOT mis-deleted!
  assert.equal(oldSettingsNow.mp.appSecret, 'mp-only-on-old-device')

  const oldStateNow = await readSyncState(devOld)
  assert.equal(oldStateNow.lastSecretsGenerationId, resetRes.generationId)
  assert.equal(oldStateNow.lastSecretsRevision, 2)
})

test('isBusy returns 409 before and inside lock, withLock blocks concurrent writes, and 412 CAS retries up to 3 times', async () => {
  const vfs = memVfs()
  const backend = createMemoryBackend('mem:busy-cas')
  const pass = 'busy-cas-passphrase'

  await writeWsJson(vfs, 'settings.json', { zhuque: { key: 'zq-init' } })

  // 1. isBusy true upfront -> 409
  await assert.rejects(
    () => syncEncryptedSecrets({ vfs, backend, passphrase: pass, isBusy: () => true }),
    err => err.status === 409,
  )
  await assert.rejects(
    () => resetEncryptedSecrets({ vfs, backend, newPassphrase: pass, isBusy: () => true }),
    err => err.status === 409,
  )

  // 2. isBusy becomes true after pre-check (checked again inside lock) -> 409 without remote put
  let busyCalls = 0
  let putCalled = false
  const trackedBackend = {
    ...backend,
    async put(...args) {
      putCalled = true
      return backend.put(...args)
    },
  }
  await assert.rejects(
    () => syncEncryptedSecrets({
      vfs,
      backend: trackedBackend,
      passphrase: pass,
      isBusy: () => (++busyCalls >= 2),
    }),
    err => err.status === 409,
  )
  assert.equal(putCalled, false)

  // 3. Concurrent vfs.writeFile is blocked while syncEncryptedSecrets holds workspace-write lock
  await syncEncryptedSecrets({ vfs, backend, passphrase: pass })
  await writeWsJson(vfs, 'settings.json', { zhuque: { key: 'zq-from-sync' } })
  let releasePut
  const slowBackend = {
    ...backend,
    async put(key, bytes, opts) {
      await new Promise(resolve => {
        releasePut = resolve
      })
      return backend.put(key, bytes, opts)
    },
  }
  const syncPromise = syncEncryptedSecrets({ vfs, backend: slowBackend, passphrase: pass })
  // Wait until slowBackend.put is entered inside lock
  while (!releasePut) await new Promise(r => setTimeout(r, 5))

  let concurrentWriteFinished = false
  const concurrentWrite = vfs.writeFile('/workspace/settings.json', enc({ zhuque: { key: 'zq-interloper' } }))
    .then(() => { concurrentWriteFinished = true })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(concurrentWriteFinished, false, 'concurrent vfs.writeFile must block while workspace-write lock is held')
  releasePut()
  await syncPromise
  await concurrentWrite
  assert.equal(concurrentWriteFinished, true)
  assert.equal((await readWsJson(vfs, 'settings.json')).zhuque.key, 'zq-interloper')

  // 4. 412 CAS conflict retries up to 3 times and succeeds on 3rd attempt (2 conflicts)
  let putAttempts = 0
  const casBackend = {
    ...backend,
    async put(key, bytes, opts) {
      putAttempts += 1
      if (putAttempts <= 2) {
        // Simulate another device bumping the envelope right before our put
        const prev = await readRemoteEnvelope(backend)
        const prevPayload = await decryptSecretsEnvelope(prev.envelope, pass)
        const bumped = await encryptSecretsEnvelope(
          prevPayload,
          pass,
          { generationId: prev.envelope.generationId, revision: prev.envelope.revision + 1 },
        )
        await backend.put(key, enc(bumped), { ifMatch: prev.etag })
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'Simulated 412 conflict', 412)
      }
      return backend.put(key, bytes, opts)
    },
  }
  const casRes = await syncEncryptedSecrets({ vfs, backend: casBackend, passphrase: pass })
  assert.equal(putAttempts, 3)
  assert.equal(casRes.pushed, true)

  // 5. Exhausting > 3 CAS retries throws CLOUD_CONFLICT_ERROR
  let alwaysConflictAttempts = 0
  const failingCasBackend = {
    ...backend,
    async put() {
      alwaysConflictAttempts += 1
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR, 'Always 412', 412)
    },
  }
  await writeWsJson(vfs, 'settings.json', { zhuque: { key: 'zq-unsaved-if-412' } })
  const stateBeforeFail = await readSyncState(vfs)
  await assert.rejects(
    () => syncEncryptedSecrets({ vfs, backend: failingCasBackend, passphrase: pass }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )
  assert.equal(alwaysConflictAttempts, 4) // 1 initial + 3 retries
  assert.deepEqual(await readSyncState(vfs), stateBeforeFail)
})

test('cross-host DiskVFS <-> memory VFS secrets sync and checkCloudUpdates integration', async () => {
  const diskDir = mkdtempSync(join(tmpdir(), 'ws-secrets-disk-'))
  try {
    const diskVfs = createDiskVfs(diskDir)
    const memVfs2 = memVfs()
    const backend = createMemoryBackend('mem:cross-host-secrets')
    const pass = 'cross-host-pass-2026'

    await writeWsJson(diskVfs, 'settings.json', {
      brand: { author: 'DiskAuthor' },
      zhuque: { key: 'zq-disk-1', endpoint: 'https://zq.disk.local' },
    })
    await diskVfs.writeFile('/workspace/chatgpt-sub-auth.json', enc('{"disk":"oauth"}'))

    const diskRes = await syncEncryptedSecrets({ vfs: diskVfs, backend, passphrase: pass })
    assert.equal(diskRes.revision, 1)

    // 另一侧在同步前先检测到密钥更新
    const preCheck = await checkCloudUpdates({ vfs: memVfs2, backend, encryptSecrets: true })
    assert.equal(preCheck.hasSecretsUpdate, true)
    assert.equal(preCheck.remoteSecretsGenerationId, diskRes.generationId)
    assert.equal(preCheck.remoteSecretsRevision, 1)

    // 另一侧同步后拉取磁盘侧密钥，再次检查为干净状态
    await syncEncryptedSecrets({ vfs: memVfs2, backend, passphrase: pass })
    assert.equal((await readWsJson(memVfs2, 'settings.json')).zhuque.key, 'zq-disk-1')
    assert.equal(await memVfs2.readFile('/workspace/chatgpt-sub-auth.json', 'utf8'), '{"disk":"oauth"}')

    const postCheck = await checkCloudUpdates({ vfs: memVfs2, backend, encryptSecrets: true })
    assert.equal(postCheck.hasSecretsUpdate, false)

    // 磁盘侧重置口令后，即使 revision 仍为 1，另一侧也能通过新 generationId 立即检测到更新
    const resetRes = await resetEncryptedSecrets({
      vfs: diskVfs,
      backend,
      newPassphrase: 'cross-host-reset-pass',
    })
    const postResetCheck = await checkCloudUpdates({ vfs: memVfs2, backend, encryptSecrets: true })
    assert.equal(postResetCheck.hasSecretsUpdate, true)
    assert.equal(postResetCheck.remoteSecretsGenerationId, resetRes.generationId)
    assert.equal(postResetCheck.remoteSecretsRevision, 1)
  } finally {
    rmSync(diskDir, { recursive: true, force: true })
  }
})

test('applySettingsEntry deletes stale local endpoints when remote entry omits them and next sync is a clean no-op', async () => {
  const devA = memVfs()
  const devB = memVfs()
  const backend = createMemoryBackend('mem:stale-endpoint')
  const pass = 'stale-endpoint-pass-1'

  // Device A has zhuque.key without custom endpoint, plus r2.secretAccessKey with only r2.accountId
  await writeWsJson(devA, 'settings.json', {
    brand: { author: 'DevA' },
    zhuque: { key: 'zq-A' },
    r2: { accountId: 'acc-A', secretAccessKey: 'r2-sec-A' },
  })
  // Device B has no zhuque.key yet, but has a stale zhuque.endpoint and stale r2.accessKeyId
  await writeWsJson(devB, 'settings.json', {
    brand: { author: 'DevB' },
    zhuque: { key: '', endpoint: 'https://old-zq.local' },
    r2: { accountId: 'acc-old', accessKeyId: 'ak-stale', secretAccessKey: '' },
  })

  const pushA = await syncEncryptedSecrets({ vfs: devA, backend, passphrase: pass })
  assert.equal(pushA.revision, 1)

  const pullB = await syncEncryptedSecrets({ vfs: devB, backend, passphrase: pass })
  assert.equal(pullB.pulled, true)
  assert.equal(pullB.pushed, false)
  assert.deepEqual(pullB.conflicts, [])

  const bSettings = await readWsJson(devB, 'settings.json')
  assert.equal(bSettings.brand.author, 'DevB')
  assert.equal(bSettings.zhuque.key, 'zq-A')
  assert.equal(Object.hasOwn(bSettings.zhuque, 'endpoint'), false)
  assert.equal(bSettings.r2.secretAccessKey, 'r2-sec-A')
  assert.equal(bSettings.r2.accountId, 'acc-A')
  assert.equal(Object.hasOwn(bSettings.r2, 'accessKeyId'), false)

  // Subsequent sync on Device B must be a clean no-op (no stale endpoint pushed back, revision stays 1)
  const secondB = await syncEncryptedSecrets({ vfs: devB, backend, passphrase: pass })
  assert.equal(secondB.status, 'up-to-date')
  assert.equal(secondB.pushed, false)
  assert.equal(secondB.pulled, false)
  assert.equal(secondB.revision, 1)
  assert.deepEqual(secondB.conflicts, [])
  assert.equal((await readRemoteEnvelope(backend)).envelope.revision, 1)
})

test('Final Fix Wave (5): resolveSecretPath rejects image.provider.key so settings.image.provider string is never corrupted', async () => {
  assert.equal(resolveSecretPath('image.provider.key'), null)
  assert.notEqual(resolveSecretPath('image.custom1.key'), null)

  const vfs = memVfs()
  const backend = createMemoryBackend('mem:evil-image-provider')
  const pass = 'provider-guard-pass-123'
  await writeWsJson(vfs, 'settings.json', {
    image: {
      provider: 'custom1',
      custom1: { key: 'real-img-key', baseUrl: 'https://img.example/v1' },
    },
  })

  const craftedEnv = await encryptSecretsEnvelope({
    v: 1,
    settingsSecrets: {
      'image.provider.key': { value: 'corrupt-provider-key' },
    },
    secretFiles: {},
  }, pass, { generationId: 'gen-evil-img', revision: 1 })
  await backend.put('sync/secrets.enc.json', enc(craftedEnv))

  await assert.rejects(
    () => syncEncryptedSecrets({ vfs, backend, passphrase: pass }),
    err => err.status === 400 && /image\.provider\.key/.test(err.message),
  )

  const settingsAfter = await readWsJson(vfs, 'settings.json')
  assert.equal(settingsAfter.image.provider, 'custom1', 'settings.image.provider must remain a string')
  assert.equal(settingsAfter.image.custom1.key, 'real-img-key')
})




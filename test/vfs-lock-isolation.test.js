import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import {
  ENDPOINT_OF,
  SECRET_FILES,
  exportWorkspaceBackup,
  isHostLocal,
  isSidecar,
  keepLocalSecrets,
  restoreWorkspaceBackup,
  secretPaths,
  stripSecrets,
} from '../src/backup.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { withFileLock } from '../src/store.js'

test('isHostLocal matches .DS_Store, nested .DS_Store, and .sync-* but not ..DS_Store', () => {
  assert.equal(isHostLocal('.DS_Store'), true)
  assert.equal(isHostLocal('articles/.DS_Store'), true)
  assert.equal(isHostLocal('.sync-config.json'), true)
  assert.equal(isHostLocal('.sync-staging/blobs/abc'), true)
  assert.equal(isHostLocal('..DS_Store'), false)
})

test('src/backup.js exports helper constants and functions', () => {
  assert.equal(typeof isSidecar, 'function')
  assert.equal(isSidecar('settings.json.bak'), true)
  assert.equal(typeof SECRET_FILES, 'object')
  assert.equal(typeof ENDPOINT_OF, 'object')
  assert.equal(typeof secretPaths, 'function')
  assert.equal(typeof stripSecrets, 'function')
  assert.equal(typeof keepLocalSecrets, 'function')
})

test('Chrome withLock passes txVfs without deadlock while blocking concurrent public writes', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend(), channel: null })
  const events = []
  let releaseNet
  const netDelay = new Promise(r => { releaseNet = r })

  const lockTask = vfs.withLock('workspace-write', async txVfs => {
    await txVfs.writeFile('/workspace/.sync-journal.json', new TextEncoder().encode('{"stage":"committing"}'))
    events.push('tx-before-net')
    await netDelay
    await txVfs.writeFile('/workspace/a.txt', new TextEncoder().encode('from-sync'))
    events.push('tx-after-net')
  })

  await new Promise(r => setTimeout(r, 20))
  const publicWrite = vfs.writeFile('/workspace/a.txt', new TextEncoder().encode('from-user')).then(() => {
    events.push('public-write')
  })
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(events, ['tx-before-net']) // 同页普通写入必须被阻塞在临界区外

  releaseNet()
  await Promise.all([lockTask, publicWrite])
  assert.deepEqual(events, ['tx-before-net', 'tx-after-net', 'public-write'])
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/a.txt')), 'from-user')
})

test('Chrome withLock passes ungated txVfs for all VFS ops on workspace-write and gated vfs for other keys', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend(), channel: null })
  await vfs.withLock('workspace-write', async txVfs => {
    assert.notEqual(txVfs, vfs)
    await txVfs.mkdir('/workspace/sub', { recursive: true })
    await txVfs.writeFile('/workspace/sub/1.txt', 'one')
    await txVfs.rename('/workspace/sub/1.txt', '/workspace/sub/2.txt')
    const h = await txVfs.open('/workspace/sub/3.txt', 'w')
    await h.writeFile('three')
    await h.close()
    await txVfs.copyFile('/workspace/sub/3.txt', '/workspace/sub/4.txt')
    assert.deepEqual(await txVfs.listFiles('/workspace/sub'), [
      '/workspace/sub/2.txt',
      '/workspace/sub/3.txt',
      '/workspace/sub/4.txt',
    ])
    await txVfs.unlink('/workspace/sub/4.txt')
    await txVfs.rm('/workspace/sub', { recursive: true })
    assert.deepEqual(await txVfs.listFiles('/workspace'), [])
  })

  await vfs.withLock('other-key', async handle => {
    assert.equal(handle, vfs)
  })
})

test('Chrome withLock blocks concurrent public replaceTree while txVfs.replaceTree succeeds inside lock', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend(), channel: null })
  await vfs.mkdir('/workspace/.sync-staging', { recursive: true })
  await vfs.writeFile('/workspace/.sync-staging/a.txt', 'staged')
  await vfs.mkdir('/workspace/.sync-staging-2', { recursive: true })
  await vfs.writeFile('/workspace/.sync-staging-2/b.txt', 'other')
  await vfs.writeFile('/workspace/.sync-config.json', '{"backendKind":"r2"}')

  const events = []
  let releaseLock
  const delay = new Promise(r => { releaseLock = r })

  const lockTask = vfs.withLock('workspace-write', async txVfs => {
    await txVfs.replaceTree('/workspace/.sync-staging', '/workspace', { keep: isHostLocal })
    events.push('tx-replaced')
    await delay
  })

  await new Promise(r => setTimeout(r, 20))
  const pubReplace = vfs.replaceTree('/workspace/.sync-staging-2', '/workspace', { keep: isHostLocal }).then(() => {
    events.push('public-replaced')
  })
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(events, ['tx-replaced'])

  releaseLock()
  await Promise.all([lockTask, pubReplace])
  assert.deepEqual(events, ['tx-replaced', 'public-replaced'])
  assert.equal(await vfs.readFile('/workspace/b.txt', 'utf8'), 'other')
  assert.equal(await vfs.readFile('/workspace/.sync-config.json', 'utf8'), '{"backendKind":"r2"}')
})

test('restoreWorkspaceBackup preserves .sync-config.json, .sync-state.json, and .DS_Store', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend(), channel: null })
  await vfs.writeFile('/workspace/index.json', new TextEncoder().encode('{"format":2,"order":[]}'))
  const { bytes } = await exportWorkspaceBackup({ vfs, host: 'dsh' })
  await vfs.writeFile('/workspace/.sync-config.json', new TextEncoder().encode('{"backendKind":"r2"}'))
  await vfs.writeFile('/workspace/.sync-state.json', new TextEncoder().encode('{"baseRevision":5}'))
  await vfs.writeFile('/workspace/.DS_Store', new TextEncoder().encode('ds'))
  await vfs.mkdir('/workspace/articles', { recursive: true })
  await vfs.writeFile('/workspace/articles/.DS_Store', new TextEncoder().encode('nested-ds'))

  await restoreWorkspaceBackup(bytes, { vfs })
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.sync-config.json')), '{"backendKind":"r2"}')
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.sync-state.json')), '{"baseRevision":5}')
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.DS_Store')), 'ds')
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/articles/.DS_Store')), 'nested-ds')
})

test('Disk createDiskVfs passes diskVfs to withLock and preserves .sync-* on restore', async () => {
  const srcRoot = await mkdtemp(join(tmpdir(), 'ws-sync-src-'))
  await writeFile(join(srcRoot, 'index.json'), '{"format":2,"order":["a1"]}')
  const { bytes } = await exportWorkspaceBackup({ vfs: createDiskVfs(srcRoot), host: 'dsh' })

  const dstRoot = await mkdtemp(join(tmpdir(), 'ws-sync-dst-'))
  await writeFile(join(dstRoot, 'index.json'), '{"format":2,"order":[]}')
  await writeFile(join(dstRoot, '.sync-config.json'), '{"backendKind":"r2"}')
  await writeFile(join(dstRoot, '.sync-state.json'), '{"baseRevision":7}')
  await mkdir(join(dstRoot, '.sync-staging'), { recursive: true })
  await writeFile(join(dstRoot, '.sync-staging', 'tmp'), 'keep')

  const diskVfs = createDiskVfs(dstRoot)
  let receivedTx
  await diskVfs.withLock('workspace-write', async txVfs => {
    receivedTx = txVfs
  })
  assert.equal(receivedTx, diskVfs)

  await restoreWorkspaceBackup(bytes, { vfs: diskVfs })
  assert.equal(await readFile(join(dstRoot, '.sync-config.json'), 'utf8'), '{"backendKind":"r2"}')
  assert.equal(await readFile(join(dstRoot, '.sync-state.json'), 'utf8'), '{"baseRevision":7}')
  assert.equal(await readFile(join(dstRoot, '.sync-staging', 'tmp'), 'utf8'), 'keep')
  assert.equal(await readFile(join(dstRoot, 'index.json'), 'utf8'), '{"format":2,"order":["a1"]}')
})

test('Final Fix Wave (2): diskVfs withLock(workspace-write / sync-config) enforces cross-process locks, atomic JSON writes, and zero self-deadlock', async () => {
  const freshBase = await mkdtemp(join(tmpdir(), 'ws-disk-lock-'))
  const freshRoot = join(freshBase, 'nested-root')
  const diskVfs = createDiskVfs(freshRoot)

  // 1. workspace-write creates root if missing, holds .sync-workspace.lock, and allows replaceTree (.store.lock) without self-deadlock
  let releaseWsLock
  let wsLockEntered
  const wsEntered = new Promise(r => { wsLockEntered = r })
  const wsTask = diskVfs.withLock('workspace-write', async txVfs => {
    assert.equal(txVfs, diskVfs)
    wsLockEntered()
    await new Promise(r => { releaseWsLock = r })
    await txVfs.mkdir('/workspace/.restore-staging', { recursive: true })
    await txVfs.writeFile('/workspace/.restore-staging/index.json', '{"format":2,"order":["restored"]}')
    await txVfs.replaceTree('/workspace/.restore-staging', '/workspace')
  })
  await wsEntered
  let externalWsEntered = false
  const externalWsLock = withFileLock(join(freshRoot, '.sync-workspace.lock'), async () => {
    externalWsEntered = true
  })
  await new Promise(r => setTimeout(r, 40))
  assert.equal(externalWsEntered, false, '.sync-workspace.lock must block competing cross-process lock holders')
  releaseWsLock()
  await Promise.all([wsTask, externalWsLock])
  assert.equal(externalWsEntered, true)
  assert.equal(await readFile(join(freshRoot, 'index.json'), 'utf8'), '{"format":2,"order":["restored"]}')

  // 2. sync-config holds .sync-config.json.lock and passes unlocked txVfs so writing .sync-config.json inside lock never self-deadlocks
  let releaseCfgLock
  let cfgLockEntered
  const cfgEntered = new Promise(r => { cfgLockEntered = r })
  const cfgTask = diskVfs.withLock('sync-config', async txVfs => {
    assert.notEqual(txVfs, diskVfs)
    cfgLockEntered()
    await new Promise(r => { releaseCfgLock = r })
    await txVfs.writeFile('/workspace/.sync-config.json', '{"backendKind":"r2"}')
  })
  await cfgEntered
  let externalCfgEntered = false
  const externalCfgLock = withFileLock(join(freshRoot, '.sync-config.json.lock'), async () => {
    externalCfgEntered = true
  })
  await new Promise(r => setTimeout(r, 40))
  assert.equal(externalCfgEntered, false, '.sync-config.json.lock must block competing config writers')
  releaseCfgLock()
  await Promise.all([cfgTask, externalCfgLock])
  assert.equal(externalCfgEntered, true)
  assert.equal(await readFile(join(freshRoot, '.sync-config.json'), 'utf8'), '{"backendKind":"r2"}')

  // 3. writeFile on workspace JSON files uses atomic temp+rename (inode changes, zero ENOENT/corrupt gap)
  const idxPath = join(freshRoot, 'index.json')
  const stBefore = await stat(idxPath)
  await diskVfs.writeFile('/workspace/index.json', '{"format":2,"order":["restored"]}')
  const stAfter = await stat(idxPath)
  assert.notEqual(stAfter.ino, stBefore.ino, 'atomic replace must create a new inode')
})


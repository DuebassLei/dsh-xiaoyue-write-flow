import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from '../src/backup.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { createZip } from '../src/zip.js'

const has = (bytes, s) => Buffer.from(bytes).includes(s)
async function diskRoot(files) {
  const root = await mkdtemp(join(tmpdir(), 'ws-backup-'))
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(join(root, rel, '..'), { recursive: true })
    await writeFile(join(root, rel), text)
  }
  return root
}
async function memorySide() {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  return { vfs }
}

test('disk export: host-local files never travel, secret files only with secrets', async () => {
  const root = await diskRoot({
    'index.json': '{"format":2,"order":["a1"]}',
    'articles/a1/article.json': '{"id":"a1","title":"磁盘稿"}',
    'settings.json': JSON.stringify({ zhuqueKey: 'zq-disk', brand: { author: 'A' } }),
    'chatgpt-sub-auth.json': '{"access":"OAUTH-TOKEN"}',
    '.sync-config.json': '{"r2":{"secretAccessKey":"SYNC-KEY"}}',
    '.jobs/a1-cover.json': '{}',
    '.store.lock': 'x',
  })
  const vfs = createDiskVfs(root)
  const plain = await exportWorkspaceBackup({ vfs, host: 'dsh' })
  for (const s of ['SYNC-KEY', 'OAUTH-TOKEN', 'zq-disk', '.jobs/']) assert.ok(!has(plain.bytes, s), s)
  const info = await inspectWorkspaceBackup(plain.bytes)
  assert.equal(info.host, 'dsh')
  assert.equal(info.fileCount, 3)

  const full = await exportWorkspaceBackup({ vfs, host: 'dsh', includeSecrets: true })
  assert.ok(has(full.bytes, 'OAUTH-TOKEN'))
  assert.ok(!has(full.bytes, 'SYNC-KEY'))
  assert.ok((await inspectWorkspaceBackup(full.bytes)).secretLabels.includes('ChatGPT 订阅登录'))
})

test('memory backup restores onto disk: workspace swapped, host-local and local secrets kept', async () => {
  const c = await memorySide()
  await c.vfs.mkdir('/workspace/articles/c1', { recursive: true })
  await c.vfs.writeFile('/workspace/articles/c1/article.json', '{"id":"c1","title":"内存稿"}')
  await c.vfs.writeFile('/workspace/index.json', '{"format":2,"order":["c1"]}')
  await c.vfs.writeFile('/workspace/settings.json', JSON.stringify({ brand: { author: '内存作者' } }))
  const { bytes } = await exportWorkspaceBackup({ ...c, host: 'dsh' })

  const root = await diskRoot({
    'index.json': '{"format":2,"order":["old"]}',
    'articles/old/article.json': '{"id":"old"}',
    'settings.json': JSON.stringify({ zhuqueKey: 'zq-local', brand: { author: '本机' } }),
    'chatgpt-sub-auth.json': 'LOCAL-OAUTH',
    '.sync-config.json': 'SYNC-LOCAL',
  })
  const out = await restoreWorkspaceBackup(bytes, { vfs: createDiskVfs(root) })
  assert.equal(out.restoredFiles, 4)
  assert.deepEqual((await readdir(join(root, 'articles'))).sort(), ['c1'])
  const settings = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
  assert.equal(settings.brand.author, '内存作者')
  assert.equal(settings.zhuqueKey, 'zq-local')
  assert.equal(await readFile(join(root, 'chatgpt-sub-auth.json'), 'utf8'), 'LOCAL-OAUTH')
  assert.equal(await readFile(join(root, '.sync-config.json'), 'utf8'), 'SYNC-LOCAL')
  assert.deepEqual((await readdir(root)).filter(n => n.startsWith('.restore')), [])
})

test('disk backup restores into memory workspace', async () => {
  const root = await diskRoot({ 'index.json': '{"format":2,"order":["d1"]}', 'articles/d1/article.json': '{"id":"d1"}' })
  const { bytes } = await exportWorkspaceBackup({ vfs: createDiskVfs(root), host: 'dsh' })
  const c = await memorySide()
  await restoreWorkspaceBackup(bytes, c)
  assert.equal(await c.vfs.readFile('/workspace/articles/d1/article.json', 'utf8'), '{"id":"d1"}')
})

test('legacy Chrome-only backup format is rejected', async () => {
  const legacy = createZip([
    { name: 'backup-manifest.json', data: new TextEncoder().encode(JSON.stringify({ format: 'dsh-xiaoyue-write-flow-chrome-backup', schemaVersion: 1 })) },
    { name: 'workspace/index.json', data: new TextEncoder().encode('{}') },
  ])
  await assert.rejects(() => inspectWorkspaceBackup(legacy), /格式不匹配/)
})

test('disk restore failure rolls back to the old workspace', async () => {
  const root = await diskRoot({ 'index.json': 'OLD', 'articles/a/article.json': 'OLD-A', '.jobs/lease.json': '{}' })
  const src = await diskRoot({ 'index.json': 'NEW' })
  const { bytes } = await exportWorkspaceBackup({ vfs: createDiskVfs(src), host: 'dsh' })
  const vfs = createDiskVfs(root)
  const real = vfs.replaceTree
  // A staged dir that collides with a kept non-empty one makes the last rename fail mid-swap.
  vfs.replaceTree = async (from, to) => { await mkdir(join(root, '.restore-staging', '.jobs', 'x'), { recursive: true }); return real(from, to) }
  await assert.rejects(() => restoreWorkspaceBackup(bytes, { vfs }))
  assert.equal(await readFile(join(root, 'index.json'), 'utf8'), 'OLD')
  assert.equal(await readFile(join(root, 'articles/a/article.json'), 'utf8'), 'OLD-A')
})

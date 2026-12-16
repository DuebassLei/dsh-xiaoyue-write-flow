// test/image-library.test.js
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { addAssetRecord, addBinding, LIBRARY_EMPTY, readLibraryFile, removeAssetRecord, removeLibraryFile, saveLibraryFile } from '../src/image-library.js'

const png = PNG.sync.write({ width: 4, height: 2, data: Buffer.alloc(32, 200) })
const root = () => mkdtempSync(join(tmpdir(), 'ws-image-library-'))

test('saveLibraryFile 校验格式并原子写入，返回尺寸', async () => {
  const dir = root()
  const saved = await saveLibraryFile(dir, png)
  assert.equal(saved.format, 'png')
  assert.deepEqual([saved.width, saved.height], [4, 2])
  assert.deepEqual(await readLibraryFile(dir, saved.id, 'png'), png)
  const files = await readdir(join(dir, 'images'))
  assert.deepEqual(files, [`${saved.id}.png`])
  await assert.rejects(saveLibraryFile(dir, Buffer.from('GIF89a……')), /只支持 PNG 或 JPEG/)
  await removeLibraryFile(dir, saved.id, 'png')
  await assert.rejects(readLibraryFile(dir, saved.id, 'png'), /素材文件不存在/)
})

test('addAssetRecord 计算 chainKey', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const file = { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 4, height: 2, bytes: 10 }
  const free = addAssetRecord(state, { file, origin: 'generate', prompt: '鲸鱼' })
  assert.equal(free.chainKey, `asset:${file.id}`)
  const refined = addAssetRecord(state, {
    file: { ...file, id: '22222222-2222-4222-8222-222222222222' }, origin: 'refine',
    parentRef: { kind: 'cover', articleId: 'a1', imageId: 'c1' },
  })
  assert.equal(refined.chainKey, 'cover:a1:c1')
  const again = addAssetRecord(state, {
    file: { ...file, id: '33333333-3333-4333-8333-333333333333' }, origin: 'refine',
    parentRef: { kind: 'asset', assetId: refined.id },
  })
  assert.equal(again.chainKey, 'cover:a1:c1')
})

test('addAssetRecord 拒绝非法来源与超长提示词', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const file = { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 1, height: 1, bytes: 1 }
  assert.throws(() => addAssetRecord(state, { file, origin: 'hack' }), /来源无效/)
  assert.throws(() => addAssetRecord(state, { file, origin: 'generate', prompt: 'x'.repeat(4001) }), /提示词/)
})

test('removeAssetRecord 让子版本接到祖父，链不断', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const mk = (n, parentRef) => addAssetRecord(state, { file: { id: `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${n.repeat(12)}`, format: 'png', width: 1, height: 1, bytes: 1 }, origin: 'refine', parentRef })
  const v1 = mk('1', { kind: 'inline', articleId: 'a', diagramId: 'd' })
  const v2 = mk('2', { kind: 'asset', assetId: v1.id })
  const v3 = mk('3', { kind: 'asset', assetId: v2.id })
  removeAssetRecord(state, v2.id)
  assert.deepEqual(state.assets.find(item => item.id === v3.id).parentRef, { kind: 'asset', assetId: v1.id })
  assert.equal(state.assets.length, 2)
})

test('addBinding 记录绑定去重', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const asset = addAssetRecord(state, { file: { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 1, height: 1, bytes: 1 }, origin: 'generate' })
  addBinding(state, asset.id, { target: 'cover', articleId: 'a1', at: '2026-12-06T00:00:00.000Z' })
  addBinding(state, asset.id, { target: 'cover', articleId: 'a1', at: '2026-12-07T00:00:00.000Z' })
  assert.equal(state.assets[0].bindings.length, 1)
  assert.equal(state.assets[0].bindings[0].at, '2026-12-07T00:00:00.000Z')
})

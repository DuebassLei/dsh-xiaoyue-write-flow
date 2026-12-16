// test/library-bind.test.js
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { removeOrphanInlineImages } from '../src/inline-assets.js'
import { updateSettings } from '../src/settings.js'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 470, height: 300, data: Buffer.alloc(470 * 300 * 4, 150) })
const arkOk = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: png.toString('base64') }] }) })

async function withAsset(opts) {
  const ctx = await setupLibrary(opts)
  const { body } = await ctx.request('library/upload?origin=upload', png)
  return { ...ctx, assetId: body.items.find(item => item.kind === 'asset').ref.assetId }
}

test('绑定为封面候选并可设为当前封面，裁成 47:20', async () => {
  const { request, store, article, assetId } = await withAsset()
  const res = await request('library/bind', { assetId, target: 'cover', articleId: article.id, select: true })
  assert.equal(res.status, 200, res.body.error)
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  const run = saved.coverRuns.at(-1)
  assert.equal(run.style, 'library')
  assert.equal(saved.cover.id, run.images[0].id)
  const asset = res.body.items.find(item => item.ref.assetId === assetId)
  assert.equal(asset.bindings[0].target, 'cover')
  const coverItem = res.body.items.find(item => item.kind === 'cover' && item.inUse)
  assert.equal(coverItem.chainKey, `asset:${assetId}`)
})

test('绑定为插图：生成 manual 记录，不改正文', async () => {
  const { request, store, article, assetId } = await withAsset()
  const before = article.blocks.map(block => block.text).join('\n')
  const res = await request('library/bind', { assetId, target: 'inline', articleId: article.id, blockId: article.blocks[0].id })
  assert.equal(res.status, 200, res.body.error)
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  const diagram = saved.inlineDiagrams.at(-1)
  assert.equal(diagram.manual, true)
  assert.equal(diagram.status, 'generated')
  assert.equal(diagram.source, 'library')
  assert.equal(saved.blocks.map(block => block.text).join('\n'), before)
  const again = await request('library/bind', { assetId, target: 'inline', articleId: article.id, blockId: article.blocks[0].id })
  assert.equal(again.status, 409)
})

test('绑定到选题袋：新建带图纸条', async () => {
  const { request, assetId } = await withAsset()
  const created = await request('prep/bags', { title: '图库测试袋' })
  assert.equal(created.status, 200, created.body.error)
  const bagId = created.body.bag.id
  const res = await request('library/bind', { assetId, target: 'bag', bagId })
  assert.equal(res.status, 200, res.body.error)
  const prep = (await request('prep')).body
  const notes = prep.notes.filter(note => note.bagId === bagId)
  assert.equal(notes.length, 1)
  assert.ok(notes[0].image, '纸条应带图')
})

test('归档稿件不能绑定', async () => {
  const { request, store, article, assetId } = await withAsset()
  await store.update(state => { state.articles.find(item => item.id === article.id).archivedAt = new Date().toISOString() })
  const res = await request('library/bind', { assetId, target: 'cover', articleId: article.id })
  assert.equal(res.status, 409)
})

test('孤儿插图清理不会碰素材库目录', async () => {
  const { store, assetId } = await withAsset()
  await removeOrphanInlineImages(store.root, (await store.read()).articles)
  const files = await readdir(join(store.root, 'images'))
  assert.ok(files.some(name => name.startsWith(assetId)))
})

test('生图预选 bindTo: cover 完成后自动绑定为封面候选', async () => {
  const { request, store, article } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const started = await request('library/generate', {
    prompt: '蓝鲸', aspect: 'cover', count: 1,
    bindTo: { target: 'cover', articleId: article.id },
  })
  assert.equal(started.status, 200, started.body.error)
  for (let i = 0; i < 200; i++) {
    const { body } = await request('library')
    if (!body.jobs.some(job => job.status === 'running')) break
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  assert.ok(saved.coverRuns?.some(run => run.style === 'library'))
})

test('绑定插图或选题袋失败时不会留下孤儿文件', async () => {
  const { request, store, article, assetId } = await withAsset()
  const badInline = await request('library/bind', { assetId, target: 'inline', articleId: article.id, blockId: 'non-existent-block' })
  assert.equal(badInline.status, 409)
  const inlineFiles = await readdir(join(store.root, 'inline-images')).catch(() => [])
  assert.equal(inlineFiles.length, 0)

  const badBag = await request('library/bind', { assetId, target: 'bag', bagId: 'non-existent-bag' })
  assert.equal(badBag.status, 404)
  const prepFiles = await readdir(join(store.root, 'prep-assets')).catch(() => [])
  assert.equal(prepFiles.length, 0)
})

test('未插入插图并发 library/apply：后者返回 409 且不留孤儿文件', async () => {
  const { saveInlineImage } = await import('../src/inline-assets.js')
  const { request, store, article } = await setupLibrary()
  const oldId = await saveInlineImage(store.root, png)
  await store.update(state => {
    state.articles[0].inlineDiagrams = [{
      id: 'd1', anchorId: article.blocks[0].id, status: 'generated',
      assetId: oldId, format: 'png', title: '概念图',
    }]
  })
  const ref = { kind: 'inline', articleId: article.id, diagramId: 'd1' }
  const { body: imp } = await request('library/import', { ref })
  const parent = encodeURIComponent(JSON.stringify({ kind: 'asset', assetId: imp.assetId }))
  const { body: v2 } = await request(`library/upload?origin=refine&parent=${parent}`, png)
  const { body: v3 } = await request(`library/upload?origin=refine&parent=${parent}`, png)
  const [r1, r2] = await Promise.all([
    request('library/apply', { assetId: v2.uploadedAssetId }),
    request('library/apply', { assetId: v3.uploadedAssetId }),
  ])
  const statuses = [r1.status, r2.status].sort()
  assert.deepEqual(statuses, [200, 409])
  const winner = r1.status === 200 ? { res: r1, id: v2.uploadedAssetId } : { res: r2, id: v3.uploadedAssetId }
  const savedInline = (await store.read()).articles[0].inlineDiagrams[0]
  const winnerAsset = winner.res.body.items.find(item => item.ref.assetId === winner.id)
  assert.equal(winnerAsset.bindings.find(b => b.target === 'apply')?.appliedAssetId, savedInline.assetId)
  const inlineFiles = await readdir(join(store.root, 'inline-images'))
  // 原文件 oldId + 成功写入的 1 个新文件 = 2 个，绝不多留孤儿文件
  assert.equal(inlineFiles.length, 2)
})

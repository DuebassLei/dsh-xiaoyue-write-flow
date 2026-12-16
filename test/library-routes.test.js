// test/library-routes.test.js
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { route } from '../src/host.js'
import { Store } from '../src/store.js'

export async function setupLibrary({ fetchImpl = async () => { throw new Error('unexpected fetch') }, prepare } = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-library-')))
  const article = createArticle({ markdown: '# 图库\n\n第一段。\n\n![截图](https://img.example.com/a.png)' })
  article.title = '图库测试稿'
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  if (prepare) await prepare({ store, article })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null }, fetchImpl }
  const request = async (path, payload, { contentType } = {}) => {
    const binary = Buffer.isBuffer(payload)
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`, method: payload === undefined ? 'GET' : 'POST',
      headers: binary ? { 'content-type': contentType ?? 'image/png' } : {},
      async *[Symbol.asyncIterator]() { if (payload !== undefined) yield binary ? payload : Buffer.from(JSON.stringify(payload)) },
    }
    let result
    let status = 200
    const res = {
      headers: {},
      set statusCode(value) { status = value },
      get statusCode() { return status },
      setHeader(name, value) { this.headers[name] = value },
      end(value) { result = this.headers['content-type']?.startsWith('application/json') ? JSON.parse(value) : value },
    }
    await route(deps, req, res)
    return { status, body: result }
  }
  return { store, article, request, deps }
}

test('GET library 返回正文图，空素材库也能读', async () => {
  const { request, article } = await setupLibrary()
  const { status, body } = await request('library')
  assert.equal(status, 200)
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].kind, 'body')
  assert.equal(body.items[0].articleId, article.id)
  assert.equal(body.counts.asset, 0)
  assert.deepEqual(body.jobs, [])
})

test('GET library/file 拒绝非法 ID', async () => {
  const { request } = await setupLibrary()
  const { status, body } = await request('library/file?id=../../etc/passwd')
  assert.equal(status, 400)
  assert.match(body.error, /无效的素材/)
})

test('failedArticles 只统计未加载的损坏稿件，不把历史恢复等非加载问题算进去', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { store, article, request } = await setupLibrary()
  // 模拟改稿历史损坏（文章本身正常加载）以及一篇真正损坏未加载的稿件
  writeFileSync(join(store.dir, article.id, 'history.json'), '{bad json')
  const badId = 'corrupt-article-1'
  mkdirSync(join(store.dir, badId), { recursive: true })
  writeFileSync(join(store.dir, badId, 'article.json'), '{bad json')
  // 重新打开 Store 触发磁盘加载
  const reloaded = new Store(store.root)
  const deps = { ctx: { get: () => null }, store: reloaded, pipeline: { job: () => null }, fetchImpl: async () => { throw new Error('unexpected') } }
  const req = { url: '/dsh-xiaoyue-write-flow/library', method: 'GET', headers: {}, async *[Symbol.asyncIterator]() {} }
  let body
  let status = 200
  await route(deps, req, {
    headers: {},
    set statusCode(v) { status = v },
    get statusCode() { return status },
    setHeader(k, v) { this.headers[k] = v },
    end(v) { body = JSON.parse(v) },
  })
  assert.equal(status, 200)
  assert.equal(reloaded.problems.length, 2)
  assert.equal(body.failedArticles, 1)

  // 仅有历史损坏（无未加载稿件）时 failedArticles 为 0
  const cleanRoot = mkdtempSync(join(tmpdir(), 'ws-library-hist-'))
  const s2 = new Store(cleanRoot)
  await s2.update(state => { state.articles.push(article); state.currentId = article.id })
  writeFileSync(join(s2.dir, article.id, 'history.json'), '{bad json')
  const r2 = new Store(cleanRoot)
  let body2
  await route({ ctx: { get: () => null }, store: r2, pipeline: { job: () => null } }, req, {
    headers: {},
    set statusCode(_) {},
    setHeader(k, v) { this.headers[k] = v },
    end(v) { body2 = JSON.parse(v) },
  })
  assert.equal(r2.problems.length, 1)
  assert.equal(body2.failedArticles, 0)
  void request
})

test('library/import 把正文远程图复制成 snapshot 素材并复用', async () => {
  const { PNG } = await import('pngjs')
  const png = PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 1) })
  const { request, article } = await setupLibrary({ fetchImpl: async () => new Response(png, { headers: { 'content-type': 'image/png' } }) })
  const ref = { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }
  const first = await request('library/import', { ref })
  assert.equal(first.status, 200, first.body.error)
  const second = await request('library/import', { ref })
  assert.equal(first.body.assetId, second.body.assetId)
  const snapshot = second.body.library.items.find(item => item.ref.assetId === first.body.assetId)
  assert.equal(snapshot.origin, 'snapshot')
  assert.equal(snapshot.chainKey, `body:${article.id}:${ref.blockId}:0`)
})

test('library/annotate 通过 JSON body 保存最多 200 个标注与 baseAssetId', async () => {
  const { PNG } = await import('pngjs')
  const png = PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 1) })
  const { request } = await setupLibrary()
  const base = await request('library/upload?origin=upload', png)
  const refined = await request(`library/upload?origin=refine&parent=${encodeURIComponent(JSON.stringify({ kind: 'asset', assetId: base.body.uploadedAssetId }))}`, png)
  const layers = Array.from({ length: 200 }, (_, i) => ({ id: `l_${i}`, type: 'rect', x: i, y: i, w: 10, h: 10, color: '#C9643E', stroke: 3 }))
  const res = await request('library/annotate', {
    assetId: refined.body.uploadedAssetId,
    baseAssetId: base.body.uploadedAssetId,
    annotations: layers,
  })
  assert.equal(res.status, 200, res.body.error)
  const item = res.body.items.find(x => x.ref.assetId === refined.body.uploadedAssetId)
  assert.equal(item.annotations.length, 200)
  assert.equal(item.baseAssetId, base.body.uploadedAssetId)
})

test('library/import 对 WebP 远程正文图返回 needsTranscode，snapshot 上传去重并被后续 import 复用', async () => {
  const { PNG } = await import('pngjs')
  const png = PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 120) })
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16)])
  const { request, article } = await setupLibrary({
    fetchImpl: async () => new Response(webp, { headers: { 'content-type': 'image/webp' } }),
  })
  const ref = { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }

  const imported = await request('library/import', { ref })
  assert.equal(imported.status, 200, imported.body.error)
  assert.equal(imported.body.needsTranscode, true)
  assert.equal(imported.body.mimeType, 'image/webp')
  assert.equal(imported.body.dataUrl, `data:image/webp;base64,${webp.toString('base64')}`)

  const badNoParent = await request('library/upload?origin=snapshot', png)
  assert.equal(badNoParent.status, 400)

  const q = new URLSearchParams({ origin: 'snapshot', parent: JSON.stringify(ref) })
  const firstUpload = await request(`library/upload?${q}`, png)
  assert.equal(firstUpload.status, 200, firstUpload.body.error)
  assert.ok(firstUpload.body.uploadedAssetId)

  const duplicateUpload = await request(`library/upload?${q}`, png)
  assert.equal(duplicateUpload.status, 200, duplicateUpload.body.error)
  assert.equal(duplicateUpload.body.uploadedAssetId, firstUpload.body.uploadedAssetId)

  const reused = await request('library/import', { ref })
  assert.equal(reused.status, 200, reused.body.error)
  assert.equal(reused.body.assetId, firstUpload.body.uploadedAssetId)
  assert.equal(reused.body.needsTranscode, undefined)
})

test('library/upload 延续上传图片的原始文件名，并过滤扩展名与剪贴板默认名', async () => {
  const { PNG } = await import('pngjs')
  const png = PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 1) })
  const { request } = await setupLibrary()

  const named = await request(`library/upload?${new URLSearchParams({ origin: 'upload', title: 'HappyWan 首发实测封面.PNG' })}`, png)
  assert.equal(named.status, 200, named.body.error)
  const namedItem = named.body.items.find(item => item.ref.assetId === named.body.uploadedAssetId)
  assert.equal(namedItem.title, 'HappyWan 首发实测封面')

  const generic = await request(`library/upload?${new URLSearchParams({ origin: 'upload', title: 'image.png' })}`, png)
  assert.equal(generic.status, 200, generic.body.error)
  const genericItem = generic.body.items.find(item => item.ref.assetId === generic.body.uploadedAssetId)
  assert.equal(genericItem.title, '')

  const longName = `${'长'.repeat(150)}.jpeg`
  const truncated = await request(`library/upload?${new URLSearchParams({ origin: 'upload', title: longName })}`, png)
  assert.equal(truncated.status, 200, truncated.body.error)
  const truncatedItem = truncated.body.items.find(item => item.ref.assetId === truncated.body.uploadedAssetId)
  assert.equal(truncatedItem.title.length, 120)
})

test('library/apply 替换已有 history 的正文插图时同步记录历史并执行 5 版淘汰', async () => {
  const { readdir } = await import('node:fs/promises')
  const { PNG } = await import('pngjs')
  const { saveInlineImage } = await import('../src/inline-assets.js')
  const { sourceHash } = await import('../src/inline-diagrams.js')
  const png = PNG.sync.write({ width: 4, height: 4, data: Buffer.alloc(64, 200) })

  const seededIds = []
  const { store, article, request } = await setupLibrary({
    prepare: async ({ store, article }) => {
      for (let i = 0; i < 5; i++) {
        seededIds.push(await saveInlineImage(store.root, png))
      }
      await store.update(() => {
        article.inlineDiagrams = [{
          id: 'diagram-hist-1',
          anchorId: article.blocks[0].id,
          sourceHash: sourceHash(article.blocks[0].text),
          kind: 'concept',
          title: '已有历史的插图',
          reason: '验证图库替换联动历史',
          brief: '节点关系',
          status: 'generated',
          style: 'notebook',
          styleName: '网格笔记本手绘风',
          provider: 'ark',
          model: 'm',
          assetId: seededIds[4],
          format: 'png',
          history: seededIds.map((assetId, idx) => ({
            assetId,
            format: 'png',
            style: idx % 2 === 0 ? 'notebook' : 'infographic',
            styleName: idx % 2 === 0 ? '网格笔记本手绘风' : '专业扁平信息图',
            provider: 'ark',
            model: 'm',
            generatedAt: new Date(Date.now() - (5 - idx) * 1000).toISOString(),
          })),
        }]
      })
    },
  })

  const parentRef = { kind: 'inline', articleId: article.id, diagramId: 'diagram-hist-1' }
  const uploaded = await request(`library/upload?${new URLSearchParams({ origin: 'refine', parent: JSON.stringify(parentRef) })}`, png)
  assert.equal(uploaded.status, 200, uploaded.body.error)

  const applied = await request('library/apply', { assetId: uploaded.body.uploadedAssetId })
  assert.equal(applied.status, 200, applied.body.error)

  const stateRes = await request('state')
  const diagram = stateRes.body.current.inlineDiagrams[0]
  assert.equal(diagram.history.length, 5)
  assert.ok(diagram.history.some(item => item.assetId === diagram.assetId), '替换后的当前图必须在 history 中')
  assert.equal(diagram.history.at(-1).assetId, diagram.assetId)
  assert.deepEqual(diagram.history.map(item => item.assetId), [...seededIds.slice(1), diagram.assetId])

  // 第 1 版旧图已被淘汰并从磁盘清理，替换后的新图可正常读取
  const diskFiles = (await readdir(join(store.root, 'inline-images'))).sort()
  assert.deepEqual(diskFiles, [...seededIds.slice(1), diagram.assetId].map(id => `${id}.png`).sort())
  const imgRes = await request(`inline-diagrams/image?id=${article.id}&asset=${diagram.assetId}`)
  assert.equal(imgRes.status, 200)
  assert.ok(Buffer.isBuffer(imgRes.body))
})

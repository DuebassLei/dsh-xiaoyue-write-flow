// test/library-aggregate.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { bodyImageUrl, buildLibraryView, collectArticleImages, refKey } from '../src/library-aggregate.js'

function sample() {
  const article = createArticle({ markdown: '# 标题\n\n第一段，讲概念。\n\n![截图一](https://img.example.com/a.png)\n\n第三段。' })
  article.title = '剪辑提示词我一直写不好'
  article.coverRuns = [
    { id: 'run-1', format: 'png', provider: 'ark', model: 'm', prompt: 'p1', createdAt: '2026-11-16T00:00:00.000Z', images: [{ id: '11111111-1111-4111-8111-111111111111' }], status: 'succeeded' },
    { id: 'run-2', format: 'jpeg', provider: 'ark', model: 'm', prompt: 'p2', createdAt: '2026-11-17T00:00:00.000Z', images: [{ id: '22222222-2222-4222-8222-222222222222' }], status: 'succeeded' },
  ]
  article.cover = { id: '22222222-2222-4222-8222-222222222222', format: 'jpeg' }
  article.inlineDiagrams = [
    { id: 'd-1', anchorId: article.blocks[0].id, status: 'generated', assetId: '33333333-3333-4333-8333-333333333333', format: 'png', title: '概念图', brief: '中心与节点', createdAt: '2026-11-18T00:00:00.000Z' },
    { id: 'd-2', anchorId: article.blocks[2].id, status: 'suggested', title: '还没生成' },
    { id: 'd-3', anchorId: article.blocks[2].id, status: 'ignored', assetId: '44444444-4444-4444-8444-444444444444', format: 'png' },
  ]
  return article
}

test('refKey 为四类引用生成稳定键，正文图按段内序号而非 src', () => {
  assert.equal(refKey({ kind: 'cover', articleId: 'a', imageId: 'i' }), 'cover:a:i')
  assert.equal(refKey({ kind: 'inline', articleId: 'a', diagramId: 'd' }), 'inline:a:d')
  assert.equal(refKey({ kind: 'body', articleId: 'a', blockId: 'b', index: 0, src: 'x' }), 'body:a:b:0')
  assert.equal(refKey({ kind: 'asset', assetId: 'z' }), 'asset:z')
  assert.throws(() => refKey({ kind: 'nope' }), /无效的图片引用/)
})

test('收录全部封面历史并标出在用封面', () => {
  const covers = collectArticleImages(sample()).filter(item => item.kind === 'cover')
  assert.equal(covers.length, 2)
  assert.deepEqual(covers.map(item => item.inUse), [false, true])
  assert.match(covers[1].url, /^dsh-xiaoyue-write-flow\/cover\/image\?/)
  assert.equal(covers[1].articleTitle, '剪辑提示词我一直写不好')
})

test('只收已生成且未忽略的插图，附锚点段落摘要', () => {
  const inline = collectArticleImages(sample()).filter(item => item.kind === 'inline')
  assert.equal(inline.length, 1)
  assert.equal(inline[0].ref.diagramId, 'd-1')
  assert.equal(inline[0].anchorText, '第一段，讲概念。')
  assert.equal(inline[0].inUse, false)
})

test('正文图收录远程链接；已插入正文的插图不重复算作正文图', () => {
  const article = sample()
  const url = 'https://res.cloudinary.com/demo/inline.png'
  article.inlineDiagrams[0].publicUrl = url
  article.blocks.splice(1, 0, { id: 'b_inserted', text: `![概念图](${url})`, check: null })
  article.inlineDiagrams[0].insertedBlockId = 'b_inserted'
  const items = collectArticleImages(article)
  const body = items.filter(item => item.kind === 'body')
  assert.equal(body.length, 1)
  assert.equal(body[0].url, 'https://img.example.com/a.png')
  assert.equal(items.find(item => item.kind === 'inline').inUse, true)
})

test('同一插图 URL 在其他段落复用时仍收录为正文图', () => {
  const article = sample()
  const url = 'https://res.cloudinary.com/demo/inline.png'
  article.inlineDiagrams[0].publicUrl = url
  article.blocks.splice(1, 0, { id: 'b_inserted', text: `![概念图](${url})`, check: null })
  article.inlineDiagrams[0].insertedBlockId = 'b_inserted'
  article.blocks.push({ id: 'b_reused', text: `![复用概念图](${url})`, check: null })
  const items = collectArticleImages(article)
  const inline = items.filter(item => item.kind === 'inline')
  const body = items.filter(item => item.kind === 'body')
  assert.equal(inline.length, 1)
  assert.equal(inline[0].inUse, true)
  assert.equal(body.length, 2)
  assert.ok(body.some(item => item.ref.blockId === 'b_reused' && item.url === url))
})

test('归档稿件不进入图库', () => {
  const article = sample()
  article.archivedAt = '2026-12-01T00:00:00.000Z'
  assert.deepEqual(collectArticleImages(article), [])
})

test('bodyImageUrl 处理远程、备稿本地图与无法解析的路径', () => {
  assert.equal(bodyImageUrl('https://a.com/x.png'), 'https://a.com/x.png')
  assert.equal(
    bodyImageUrl('prep-assets/55555555-5555-4555-8555-555555555555.png'),
    'dsh-xiaoyue-write-flow/prep/assets?id=55555555-5555-4555-8555-555555555555&ext=png',
  )
  assert.equal(bodyImageUrl('./local/x.png'), '')
})

test('buildLibraryView 合并多篇稿件与素材，素材继承版本链所属文章', () => {
  const article = sample()
  const assets = [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format: 'png', origin: 'generate', prompt: '一只鲸鱼', createdAt: '2026-12-01T00:00:00.000Z', parentRef: null, chainKey: 'asset:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', bindings: [] },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format: 'png', origin: 'refine', createdAt: '2026-12-02T00:00:00.000Z',
      parentRef: { kind: 'cover', articleId: article.id, imageId: '22222222-2222-4222-8222-222222222222' },
      chainKey: `cover:${article.id}:22222222-2222-4222-8222-222222222222`, bindings: [],
    },
  ]
  const view = buildLibraryView({ articles: [article], assets, jobs: [], problems: 0 })
  const free = view.items.find(item => item.ref.assetId === assets[0].id)
  const refined = view.items.find(item => item.ref.assetId === assets[1].id)
  assert.equal(free.articleId, null)
  assert.equal(free.kind, 'asset')
  assert.equal(refined.articleId, article.id)
  assert.equal(refined.chainKey, assets[1].chainKey)
  assert.equal(refined.url, `dsh-xiaoyue-write-flow/library/file?id=${assets[1].id}`)
  assert.equal(view.counts.cover, 2)
  assert.equal(view.counts.asset, 2)
  assert.equal(view.failedArticles, 0)
})

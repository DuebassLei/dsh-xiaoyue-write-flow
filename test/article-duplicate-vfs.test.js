import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { remapDuplicatedArticle, stageDuplicatedArticle } from '../src/article-duplicate-core.js'

test('src/article-duplicate-core.js has zero node: imports', () => {
  const code = readFileSync(new URL('../src/article-duplicate-core.js', import.meta.url), 'utf8')
  assert.equal(/['"]node:/.test(code), false)
})

test('remapDuplicatedArticle remaps IDs, resets state, and applies explicit title/now/id generators', () => {
  const coverId = '11111111-1111-4111-8111-111111111111'
  const newCoverId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const diagId = '22222222-2222-4222-8222-222222222222'
  const newDiagId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  let idSeq = 0
  let uuidSeq = 0
  const src = {
    id: 'a_orig',
    title: '原稿',
    blocks: [
      { id: 'b1', text: '第一段', check: { status: 'flag' }, prev: '旧' },
      { id: 'b2', text: '![图](x)' },
    ],
    cover: { id: coverId },
    coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [{ id: 'd1', anchorId: 'b1', insertedBlockId: 'b2', assetId: diagId, format: 'png', history: [{ assetId: diagId }] }],
    publishedAt: '2026-12-01T00:00:00Z',
    history: [{ label: 'edit' }],
    revisionCount: 3,
    chat: [{ role: 'user', text: 'hi' }],
    derivatives: { thread: {} },
  }

  const out = remapDuplicatedArticle(src, {
    coverIdMap: new Map([[coverId, newCoverId]]),
    diagramIdMap: new Map([[diagId, newDiagId]]),
    title: '原稿（自定义标题）',
    now: '2026-12-11T00:00:00.000Z',
    newId: (prefix = 'b') => `${prefix}_${++idSeq}`,
    newUuid: () => `uuid-${++uuidSeq}`,
  })

  assert.equal(out.id, 'a_3')
  assert.equal(out.title, '原稿（自定义标题）')
  assert.equal(out.createdAt, '2026-12-11T00:00:00.000Z')
  assert.equal(out.updatedAt, '2026-12-11T00:00:00.000Z')
  assert.deepEqual(out.blocks, [
    { id: 'b_1', text: '第一段', check: null },
    { id: 'b_2', text: '![图](x)', check: null },
  ])
  assert.equal(out.cover.id, newCoverId)
  assert.equal(out.coverRuns[0].id, 'uuid-1')
  assert.equal(out.coverRuns[0].images[0].id, newCoverId)
  assert.equal(out.inlineDiagrams[0].id, 'uuid-2')
  assert.equal(out.inlineDiagrams[0].anchorId, 'b_1')
  assert.equal(out.inlineDiagrams[0].insertedBlockId, 'b_2')
  assert.equal(out.inlineDiagrams[0].assetId, newDiagId)
  assert.equal(out.inlineDiagrams[0].history[0].assetId, newDiagId)
  assert.equal(out.publishedAt, undefined)
  assert.deepEqual(out.history, [])
  assert.equal(out.revisionCount, 0)
  assert.deepEqual(out.chat, [])
  assert.deepEqual(out.derivatives, {})
})

test('stageDuplicatedArticle clones covers and inline-images into .sync-staging without mutating workspace', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const coverId = '11111111-1111-4111-8111-111111111111'
  const diagId = '22222222-2222-4222-8222-222222222222'
  await vfs.mkdir('/workspace/covers', { recursive: true })
  await vfs.mkdir('/workspace/inline-images', { recursive: true })
  await vfs.writeFile(`/workspace/covers/${coverId}.png`, new Uint8Array([1, 2, 3]))
  await vfs.writeFile(`/workspace/inline-images/${diagId}.png`, new Uint8Array([4, 5, 6]))

  const src = {
    id: 'a_orig', title: '原稿', blocks: [{ id: 'b1', text: 'hi' }],
    cover: { id: coverId }, coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [{ id: 'd1', anchorId: 'b1', assetId: diagId, format: 'png', history: [] }],
    publishedAt: '2026-12-01T00:00:00Z',
  }
  const { article, stagedFiles } = await stageDuplicatedArticle(vfs, vfs, src, { titleSuffix: '（冲突副本 · Mac）' })
  assert.notEqual(article.id, 'a_orig')
  assert.equal(article.title, '原稿（冲突副本 · Mac）')
  assert.notEqual(article.cover.id, coverId)
  assert.notEqual(article.inlineDiagrams[0].assetId, diagId)
  assert.equal(article.publishedAt, undefined)
  // 正式工作区尚未被写入，副本全部落在 .sync-staging/
  await assert.rejects(() => vfs.readFile(`/workspace/articles/${article.id}/article.json`))
  await assert.rejects(() => vfs.readFile(`/workspace/covers/${article.cover.id}.png`))
  await assert.rejects(() => vfs.readFile(`/workspace/inline-images/${article.inlineDiagrams[0].assetId}.png`))

  const coverStaged = stagedFiles.find(f => f.relPath === `covers/${article.cover.id}.png`)
  const diagStaged = stagedFiles.find(f => f.relPath === `inline-images/${article.inlineDiagrams[0].assetId}.png`)
  const articleStaged = stagedFiles.find(f => f.relPath === `articles/${article.id}/article.json`)
  const historyStaged = stagedFiles.find(f => f.relPath === `articles/${article.id}/history.json`)
  assert.ok(coverStaged && coverStaged.stagedPath.startsWith('/workspace/.sync-staging/conflicts/'))
  assert.ok(diagStaged && diagStaged.stagedPath.startsWith('/workspace/.sync-staging/conflicts/'))
  assert.ok(articleStaged && articleStaged.stagedPath.startsWith('/workspace/.sync-staging/conflicts/'))
  assert.ok(historyStaged && historyStaged.stagedPath.startsWith('/workspace/.sync-staging/conflicts/'))

  assert.deepEqual(Uint8Array.from(await vfs.readFile(coverStaged.stagedPath)), new Uint8Array([1, 2, 3]))
  assert.deepEqual(Uint8Array.from(await vfs.readFile(diagStaged.stagedPath)), new Uint8Array([4, 5, 6]))
  const stagedArticleJson = JSON.parse(await vfs.readFile(articleStaged.stagedPath, 'utf8'))
  assert.equal(stagedArticleJson.id, article.id)
  assert.equal(stagedArticleJson.title, '原稿（冲突副本 · Mac）')
  assert.equal(stagedArticleJson.history, undefined)
  assert.deepEqual(JSON.parse(await vfs.readFile(historyStaged.stagedPath, 'utf8')), [])
})

test('stageDuplicatedArticle cleans up partial staged files on missing asset error', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const coverId = '11111111-1111-4111-8111-111111111111'
  const missingDiagId = '22222222-2222-4222-8222-222222222222'
  await vfs.mkdir('/workspace/covers', { recursive: true })
  await vfs.writeFile(`/workspace/covers/${coverId}.png`, new Uint8Array([1, 2, 3]))

  const src = {
    id: 'a_orig', title: '原稿', blocks: [{ id: 'b1', text: 'hi' }],
    cover: { id: coverId }, coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [{ id: 'd1', anchorId: 'b1', assetId: missingDiagId, format: 'png', history: [] }],
  }
  await assert.rejects(
    () => stageDuplicatedArticle(vfs, vfs, src, { titleSuffix: '（冲突副本 · Mac）' }),
    err => err.status === 409 && /资源文件缺失/.test(err.message),
  )
  const leftover = await vfs.listFiles('/workspace/.sync-staging/conflicts')
  assert.deepEqual(leftover, [])
})


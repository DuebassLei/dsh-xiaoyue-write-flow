import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { route } from '../src/host.js'
import { PREP_EMPTY } from '../src/prep.js'
import { JsonStore, Store } from '../src/store.js'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'ws-paper-edit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
  const deps = {
    ctx: { get: () => null },
    store,
    prepStore,
    pipeline: { job: () => null },
  }

  async function request(path, { method, body } = {}) {
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: {},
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
    try {
      await route(deps, req, res)
    } catch (err) {
      res.statusCode = err.status || 500
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: err.message }))
    }
    return { status: res.statusCode, body: ended }
  }

  return { store, request }
}

test('summary/update：保存、折叠空白、按 120 码元安全截断并支持清空', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '# 测试稿\n\n第一段正文。' })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })

  const r1 = await request('summary/update', { body: { id: article.id, text: '  这是一条\n自定义   摘要  ' } })
  assert.equal(r1.status, 200)
  assert.equal(r1.body.current.summary, '这是一条 自定义 摘要')

  const longEmoji = '字'.repeat(119) + '🚀'
  const r2 = await request('summary/update', { body: { id: article.id, text: longEmoji } })
  assert.equal(r2.status, 200)
  assert.equal(r2.body.current.summary, '字'.repeat(119))

  const r3 = await request('summary/update', { body: { id: article.id, text: '   ' } })
  assert.equal(r3.status, 200)
  assert.equal(r3.body.current.summary, '')
})

test('block/append 与 block/move：支持任意位置插段、文末续写、上下移段与撤销', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '# 标题\n\n第一段\n\n第二段' })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })

  const firstId = article.blocks[0].id
  const ins = await request('block/append', {
    body: { id: article.id, afterBlockId: firstId, text: '中间段A\n\n中间段B' },
  })
  assert.equal(ins.status, 200)
  assert.deepEqual(ins.body.current.blocks.map(b => b.text), ['第一段', '中间段A', '中间段B', '第二段'])

  const midBId = ins.body.current.blocks[2].id
  const movedUp = await request('block/move', { body: { id: article.id, blockId: midBId, direction: 'up' } })
  assert.equal(movedUp.status, 200)
  assert.deepEqual(movedUp.body.current.blocks.map(b => b.text), ['第一段', '中间段B', '中间段A', '第二段'])

  // 边界不越界、非法方向报 400
  const badDir = await request('block/move', { body: { id: article.id, blockId: midBId, direction: 'sideways' } })
  assert.equal(badDir.status, 400)

  const topNoop = await request('block/move', { body: { id: article.id, blockId: firstId, direction: 'up' } })
  assert.equal(topNoop.status, 200)
  assert.deepEqual(topNoop.body.current.blocks.map(b => b.text), ['第一段', '中间段B', '中间段A', '第二段'])

  // 撤销恢复上一次顺序
  const undone = await request('undo', { body: { id: article.id } })
  assert.equal(undone.status, 200)
  assert.deepEqual(undone.body.current.blocks.map(b => b.text), ['第一段', '中间段A', '中间段B', '第二段'])
})

test('block/full-edit：预检返回 token、媒体损失并按块保存与撤销', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '# 标题\n\n第一段\n\n![图](https://example.com/a.png)\n\n第三段' })
  article.inlineDiagrams = [{ id: 'd1', anchorId: article.blocks[1].id, status: 'suggested' }]
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '第一段\n\n第三段', expectedBlocks } })
  assert.equal(preview.status, 200)
  assert.equal(typeof preview.body.token, 'string')
  assert.ok(Array.isArray(preview.body.removedMedia))
  assert.ok(Array.isArray(preview.body.lostDiagrams))
  assert.equal(preview.body.lostDiagrams.length, 1)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '第一段\n\n第三段', expectedBlocks, token: preview.body.token, acknowledgeLoss: true } })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.current.blocks.map(b => b.text), ['第一段', '第三段'])
  assert.equal(saved.body.current.blocks[0].id, article.blocks[0].id)
  const undone = await request('undo', { body: { id: article.id } })
  assert.equal(undone.status, 200)
  assert.equal(undone.body.current.blocks.length, 3)
})

test('block/full-edit：保留明确一对一改动 ID、重复块按索引保留，且撤销保留插图', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '首段\n\n重复\n\n重复\n\n尾段' })
  article.blocks[1].check = { status: 'flag' }
  article.blocks[1].prev = '旧重复'
  article.inlineDiagrams = [
    { id: 'anchor-loss', anchorId: article.blocks[1].id, status: 'suggested' },
    { id: 'insert-loss', anchorId: article.blocks[0].id, insertedBlockId: article.blocks[1].id, status: 'inserted' },
  ]
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const markdown = '首段\n\n重复改过\n\n重复\n\n尾段'
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown, expectedBlocks } })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.kept, 2)
  assert.equal(preview.body.updated, 0)
  assert.equal(preview.body.lostDiagrams.length, 2)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown, expectedBlocks, token: preview.body.token, acknowledgeLoss: true } })
  assert.equal(saved.status, 200)
  assert.notEqual(saved.body.current.blocks[1].id, expectedBlocks[1].id)
  assert.deepEqual(saved.body.current.inlineDiagrams.map(item => item.id), ['anchor-loss', 'insert-loss'])
  assert.equal(saved.body.current.blocks[1].check, null)
  const undone = await request('undo', { body: { id: article.id } })
  assert.equal(undone.status, 200)
  assert.deepEqual(undone.body.current.blocks.map(item => item.id), article.blocks.map(item => item.id))
  assert.deepEqual(undone.body.current.inlineDiagrams.map(item => item.id), ['anchor-loss', 'insert-loss'])
})

test('block/full-edit：SVG 媒体损失、单边插图关联与图片确认都不能漏报', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '正文\n\n```svg-card\n标题\n```\n\n末段' })
  article.inlineDiagrams = [
    { id: 'lost-anchor', anchorId: article.blocks[1].id, status: 'suggested' },
    { id: 'lost-inserted', anchorId: article.blocks[0].id, insertedBlockId: article.blocks[1].id, status: 'inserted' },
  ]
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '正文\n\n末段', expectedBlocks } })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.removedMedia.length, 1)
  assert.equal(preview.body.removedMedia[0].kind, 'svg')
  assert.equal(preview.body.lostDiagrams.length, 2)
  const denied = await request('block/full-edit', { body: { id: article.id, markdown: '正文\n\n末段', expectedBlocks, token: preview.body.token } })
  assert.equal(denied.status, 409)
})

test('block/full-edit：完整重复正文按索引保留 ID', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '相同\n\n相同' })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '相同\n\n相同', expectedBlocks } })
  assert.equal(preview.body.kept, 2)
  assert.equal(preview.body.updated, 0)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '相同\n\n相同', expectedBlocks, token: preview.body.token } })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.current.blocks.map(item => item.id), article.blocks.map(item => item.id))
})

test('block/full-edit：重复文本增删不重复复用 ID，移动修改保持唯一匹配', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '甲\n\n乙\n\n丙' })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '乙\n\n乙\n\n丙', expectedBlocks } })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.kept, 1)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '乙\n\n乙\n\n丙', expectedBlocks, token: preview.body.token } })
  assert.equal(saved.status, 200)
  assert.notEqual(saved.body.current.blocks[0].id, article.blocks[1].id)
  assert.notEqual(saved.body.current.blocks[1].id, expectedBlocks[1].id)
  assert.equal(saved.body.current.blocks[2].id, expectedBlocks[2].id)

  const moved = createArticle({ markdown: 'A\n\nB\n\nC' })
  await store.update(state => { state.articles.push(moved); state.currentId = moved.id })
  const movedExpected = moved.blocks.map(({ id, text }) => ({ id, text }))
  const movedPreview = await request('block/full-edit/preview', { body: { id: moved.id, markdown: 'B\n\nC 改\n\nA', expectedBlocks: movedExpected } })
  const movedSaved = await request('block/full-edit', { body: { id: moved.id, markdown: 'B\n\nC 改\n\nA', expectedBlocks: movedExpected, token: movedPreview.body.token } })
  assert.equal(movedSaved.status, 200)
  const movedBlocks = (await store.read()).articles.find(item => item.id === moved.id).blocks
  assert.deepEqual(movedBlocks.map(item => item.text), ['B', 'C 改', 'A'])
  assert.equal(movedBlocks[0].id, movedExpected[1].id)
  assert.notEqual(movedBlocks[1].id, movedExpected[2].id)
  assert.equal(movedBlocks[2].id, movedExpected[0].id)
})

test('block/full-edit：多个不相邻的唯一一对一改动分别保留原 ID', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '头\n\n旧一\n\n锚点\n\n旧二\n\n尾' })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '头\n\n新一\n\n锚点\n\n新二\n\n尾', expectedBlocks } })
  assert.equal(preview.body.updated, 2)
  assert.equal(preview.body.kept, 3)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '头\n\n新一\n\n锚点\n\n新二\n\n尾', expectedBlocks, token: preview.body.token } })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.current.blocks[1].id, article.blocks[1].id)
  assert.equal(saved.body.current.blocks[3].id, article.blocks[3].id)
})

test('block/full-edit：重复映射有歧义时不猜测', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: 'A\n\nB\n\nA' })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: 'B\n\nB\n\nA', expectedBlocks } })
  assert.equal(preview.body.kept, 0)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: 'B\n\nB\n\nA', expectedBlocks, token: preview.body.token } })
  assert.equal(saved.status, 200)
  assert.ok(saved.body.current.blocks.every(block => !expectedBlocks.some(old => old.id === block.id)))
})

test('block/full-edit：快照记录 reimportBefore，撤销恢复 imageImport 状态', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '原正文' })
  article.summary = '旧摘要'
  article.zhuque = { round: 3, lastAt: 'old' }
  article.imageImport = { error: '待转存', remaining: 1 }
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '新正文', expectedBlocks } })
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '新正文', expectedBlocks, token: preview.body.token } })
  assert.equal(saved.status, 200)
  const changed = (await store.read()).articles.find(item => item.id === article.id)
  assert.deepEqual(changed.history.at(-1).reimportBefore, {
    summary: '旧摘要', zhuque: { round: 3, lastAt: 'old' }, imageImport: { error: '待转存', remaining: 1 },
  })
  const undone = await request('undo', { body: { id: article.id } })
  assert.equal(undone.status, 200)
  assert.deepEqual(undone.body.current.imageImport, { error: '待转存', remaining: 1 })
  assert.equal(undone.body.current.summary, '旧摘要')
  assert.deepEqual(undone.body.current.zhuque, { round: 3, lastAt: 'old' })
})

test('block/full-edit：按新正文重算图片转存状态，飞书图全部移出后清除中断记录', async t => {
  const { store, request } = setup(t)
  const feishu = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=full-edit'
  const article = createArticle({ markdown: `原正文\n\n![图](${feishu})` })
  article.imageImport = { error: '图片转存中断，可以重试。', remaining: 1 }
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const expectedBlocks = article.blocks.map(({ id, text }) => ({ id, text }))
  // 移除飞书图后保存：过期的转存中断记录应当随新正文清除
  const preview = await request('block/full-edit/preview', { body: { id: article.id, markdown: '原正文\n\n补充段', expectedBlocks } })
  assert.equal(preview.status, 200)
  const saved = await request('block/full-edit', { body: { id: article.id, markdown: '原正文\n\n补充段', expectedBlocks, token: preview.body.token, acknowledgeLoss: true } })
  assert.equal(saved.status, 200)
  const changed = (await store.read()).articles.find(item => item.id === article.id)
  assert.deepEqual(changed.imageImport, null)
  // 反向：新正文仍含飞书图时，重新登记中断并恢复快照前的记录
  const restored = await request('undo', { body: { id: article.id } })
  assert.equal(restored.status, 200)
  assert.deepEqual(restored.body.current.imageImport, { error: '图片转存中断，可以重试。', remaining: 1 })
})

test('block/replace-all：支持单段与全文替换、大小写敏感、清理空段与一键撤销', async t => {
  const { store, request } = setup(t)
  const article = createArticle({ markdown: '# 标题\n\nDeepSeek 很好用，deepseek 很快。\n\n另一段也有 DeepSeek。\n\n仅含 deepseek' })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })

  // 单段区分大小写替换
  const firstId = article.blocks[0].id
  const one = await request('block/replace-all', {
    body: { id: article.id, blockId: firstId, find: 'DeepSeek', replace: 'DS', caseSensitive: true },
  })
  assert.equal(one.status, 200)
  assert.deepEqual(one.body.replaced, { count: 1, blocks: 1 })
  assert.equal(one.body.current.blocks[0].text, 'DS 很好用，deepseek 很快。')
  assert.equal(one.body.current.blocks[1].text, '另一段也有 DeepSeek。')

  // 全文不区分大小写替换
  const all = await request('block/replace-all', {
    body: { id: article.id, find: 'deepseek', replace: 'DS', caseSensitive: false },
  })
  assert.equal(all.status, 200)
  assert.deepEqual(all.body.replaced, { count: 3, blocks: 3 })
  assert.deepEqual(all.body.current.blocks.map(b => b.text), ['DS 很好用，DS 很快。', '另一段也有 DS。', '仅含 DS'])

  // 一键撤销全文替换
  const undone = await request('undo', { body: { id: article.id } })
  assert.equal(undone.status, 200)
  assert.equal(undone.body.current.blocks[1].text, '另一段也有 DeepSeek。')

  // 空查找词报错
  const empty = await request('block/replace-all', { body: { id: article.id, find: '', replace: 'x' } })
  assert.equal(empty.status, 400)
})

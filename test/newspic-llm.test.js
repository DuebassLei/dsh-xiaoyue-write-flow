// P0-1：独立贴图的策划与逐页渲染必须真正调用模型；没有模型时如实报错，不再悄悄产出拼凑的假大纲。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { createDefaultPageRenderer } from '../src/newspic-jobs.js'
import { createDefaultOutlinePlanner } from '../src/newspic-plan.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

const channels = {
  userRequest: '讲清楚番茄工作法的三个步骤',
  facts: [{ id: 'f1', name: '笔记.txt', text: '番茄钟 25 分钟，休息 5 分钟，四轮后长休。' }],
  originals: [{ id: 'ref_o', name: '实拍.png' }],
  styleRefs: [],
  sourceText: '',
  factGuardrail: '所有数据仅来自事实资料',
}
const work = { id: 'nw_test', title: '', input: { prompt: channels.userRequest, pageCount: 3, style: 'auto', refs: [] } }

const outlineReply = JSON.stringify({
  title: '番茄工作法三步走',
  publishCopy: '三步把专注找回来',
  tags: ['效率'],
  pages: [
    { kind: 'cover', heading: '番茄工作法', body: '三步找回专注', assetIds: ['ref_o', 'ref_fake'] },
    { kind: 'list', heading: '25 分钟专注', body: '一次只做一件事' },
    { kind: 'end', heading: '四轮后长休', body: '给大脑充电' },
  ],
})

test('策划器调用模型：提示词带上诉求、事实、护栏与页数，模型大纲补齐稳定页 ID', async () => {
  const calls = []
  const planner = createDefaultOutlinePlanner({
    ctx: mockCtx(),
    callModelFn: async (_ctx, req) => { calls.push(req); return `好的\n\`\`\`json\n${outlineReply}\n\`\`\`` },
  })
  const outline = await planner({ work, channels, mode: 'review' })
  assert.equal(calls.length, 1)
  const prompt = calls[0].system + calls[0].user
  for (const needle of [channels.userRequest, '番茄钟 25 分钟', channels.factGuardrail, 'ref_o', '3']) {
    assert.ok(prompt.includes(needle), `提示词缺少：${needle}`)
  }
  assert.equal(outline.title, '番茄工作法三步走')
  assert.deepEqual(outline.pages.map(p => p.id), ['p1', 'p2', 'p3'])
  assert.equal(outline.pages[1].heading, '25 分钟专注')
})

test('策划器：模型返回无法解析的内容时报错，不退回本地拼凑大纲', async () => {
  const planner = createDefaultOutlinePlanner({ ctx: mockCtx(), callModelFn: async () => '抱歉我无法完成' })
  await assert.rejects(() => planner({ work, channels }), { status: 502 })
})

test('渲染器调用模型：单页卡片来自模型输出并经清洗，受控原图仍被注入', async () => {
  const calls = []
  const renderPage = createDefaultPageRenderer({
    ctx: mockCtx(),
    callModelFn: async (_ctx, req) => {
      calls.push(req)
      return '<xhs-page-style page="1">.hero{color:var(--xhs-dark)}</xhs-page-style><xhs-card page="1" kind="cover"><div class="hero"><h1>番茄工作法</h1><p>三步找回专注</p><script>alert(1)</script></div></xhs-card>'
    },
  })
  const outline = {
    title: '番茄工作法三步走',
    pages: [
      { id: 'p1', kind: 'cover', heading: '番茄工作法', body: '三步找回专注', assetIds: ['ref_o'] },
      { id: 'p2', kind: 'list', heading: '25 分钟专注', body: '一次只做一件事', assetIds: [] },
    ],
  }
  const boundWork = { ...work, input: { ...work.input, refs: [{ id: 'ref_o', hash: 'a'.repeat(64), originalName: '实拍.png', roles: ['original'] }] } }
  const card = await renderPage({ work: boundWork, outline, page: outline.pages[0], index: 0, total: 2 })
  assert.equal(calls.length, 1)
  assert.ok((calls[0].system + calls[0].user).includes('三步找回专注'))
  assert.match(card.html, /<h1>番茄工作法<\/h1>/)
  assert.doesNotMatch(card.html, /<script/i)
  assert.match(card.html, /data-trusted-original="1"/)
  assert.match(card.pageCss, /\.hero/)
  assert.equal(card.id, 'p1')
  assert.equal(card.kind, 'cover')
})

test('渲染器：模型连续两次给不出合法卡片时本页失败（交给任务标记为失败页）', async () => {
  const renderPage = createDefaultPageRenderer({ ctx: mockCtx(), callModelFn: async () => '' })
  const outline = { title: 't', pages: [{ id: 'p1', kind: 'cover', heading: 'h', body: 'b', assetIds: [] }] }
  await assert.rejects(() => renderPage({ work, outline, page: outline.pages[0], index: 0, total: 1 }), { status: 502 })
})

test('宿主未配置模型：newspic/plan 如实返回 NO_MODEL，而不是假大纲', async () => {
  const root = tmp('ws-np-llm-nomodel-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const handler = createHandler(mockCtx(), { store, newspicStore })
  const created = await newspicStore.create({ input: { prompt: '写一套番茄工作法贴图', refs: [] } })

  const body = Buffer.from(JSON.stringify({ workId: created.id, expectedRev: created.rev, mode: 'review' }))
  const chunks = []
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader() {},
    writeHead(s) { res.statusCode = s; res.headersSent = true },
    write(c) { chunks.push(Buffer.from(c)) },
    end(c) { if (c) chunks.push(Buffer.from(c)); res.ended = true },
  }
  await handler({
    method: 'POST',
    url: '/dsh-xiaoyue-write-flow/newspic/plan',
    headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
    async *[Symbol.asyncIterator]() { yield body },
  }, res)
  const json = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  assert.equal(res.statusCode, 400)
  assert.equal(json.code, 'NO_MODEL')
  assert.equal((await newspicStore.get(created.id)).outline, null)
})

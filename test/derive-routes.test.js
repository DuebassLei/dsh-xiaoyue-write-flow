import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { setModelSlotOverrides } from '../src/ai.js'
import { route } from '../src/host.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'
import {
  createPersonalTemplate,
  deletePersonalTemplate,
  resetPersonalTemplateCaches,
} from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

async function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-derive-routes-')))
  const article = createArticle({
    markdown: '# 测试标题\n\n第一段包含 ==高亮重点== 和真实数据 1,200 人。\n\n第二段讲核心步骤。\n\n设为「星标」',
  })
  article.layoutPreferences = { style: 'neo', theme: 'blue' }
  await updateSettings(store.root, { fixedLines: ['设为「星标」'] })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })

  const [b1, b2] = article.blocks
  let output = JSON.stringify({
    posts: [
      { text: '第一条钩子：增长 1,200 人的复盘', source: [b1.id] },
      { text: '第二条讲核心步骤', source: [b2.id] },
      { text: '第三条互动收尾', source: [] },
    ],
  })
  let beforeStream = null
  let modalities = ['text', 'image']
  const seenContents = []
  const seenSystems = []
  const llm = {
    async listModels() {
      return [{ id: 'm', name: 'M', inputModalities: modalities }, { id: 'vision', name: 'V', inputModalities: ['text', 'image'] }]
    },
    prepareCall() {
      return {
        config: {},
        async *stream({ system, messages }) {
          seenSystems.push(system)
          seenContents.push(messages[0].content)
          if (beforeStream) await beforeStream()
          yield { type: 'text-delta', text: output }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const deps = { ctx: { get: name => services[name] ?? null }, store, pipeline: { job: () => null } }
  const request = async (path, payload) => {
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
    }
    let result
    const res = {
      statusCode: 0,
      headers: {},
      setHeader(name, value) { this.headers[name] = value },
      end(value) { result = this.headers['content-type']?.startsWith('application/json') ? JSON.parse(value) : value },
    }
    try {
      await route(deps, req, res)
    } catch (error) {
      res.statusCode = error.status || 500
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: error.message, ...(error.code ? { code: error.code } : {}) }))
    }
    return { body: result, status: res.statusCode }
  }

  return {
    store,
    article,
    request,
    seenContents,
    seenSystems,
    setModalities(list) { modalities = list },
    setOutput(value) { output = typeof value === 'string' ? value : JSON.stringify(value) },
    setBeforeStream(fn) { beforeStream = fn },
  }
}

test('GET derive/markdown 导出三个 target、校验非法参数并支持归档只读导出', async () => {
  const { store, article, request } = await setup()
  const zhihu = await request(`derive/markdown?id=${article.id}&target=zhihu`)
  assert.equal(zhihu.status, 200)
  assert.equal(zhihu.body.target, 'zhihu')
  assert.equal(zhihu.body.title, '测试标题')
  assert.ok(!zhihu.body.markdown.startsWith('# 测试标题'))
  assert.ok(zhihu.body.markdown.includes('**高亮重点**'))
  assert.ok(!zhihu.body.markdown.includes('设为「星标」'))

  const blog = await request(`derive/markdown?id=${article.id}&target=blog`)
  assert.equal(blog.status, 200)
  assert.ok(blog.body.markdown.startsWith('# 测试标题\n\n'))

  const bad = await request(`derive/markdown?id=${article.id}&target=weibo`)
  assert.equal(bad.status, 400)

  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = new Date().toISOString() })
  const archivedExport = await request(`derive/markdown?id=${article.id}&target=juejin`)
  assert.equal(archivedExport.status, 200)
})

test('derive/generate、过期检测、手改覆盖保护、delete 与 xhsPalette 投影，且不触碰母稿 history', async () => {
  const { store, article, request } = await setup()
  const initialHistoryLen = (await store.read()).articles[0].history.length

  const gen = await request('derive/generate', { id: article.id, platform: 'thread', variant: 'jike' })
  assert.equal(gen.status, 200)
  assert.equal(gen.body.current.derivatives.length, 1)
  assert.equal(gen.body.current.derivatives[0].platform, 'thread')
  assert.equal(gen.body.current.derivatives[0].stale, false)
  assert.deepEqual(gen.body.current.xhsPalette, {
    main: '#2952B6',
    soft: '#F4F8FD',
    tint: '#DDE8FB',
    line: '#A6BBE2',
    mark: '#F9E8A7',
  })

  // 修改母稿一段 -> state 中 stale 变为 true
  const editedBlock = await request('block/update', {
    id: article.id,
    blockId: article.blocks[0].id,
    text: '第一段修改后内容，增长 2,000 人。',
  })
  assert.equal(editedBlock.status, 200)
  const stateAfterEdit = await request('state')
  assert.equal(stateAfterEdit.body.current.derivatives[0].stale, true)

  // 手改派生稿 -> 无 confirmOverwrite 再生成返回 409 + code='edited'
  const historyBeforeDeriveUpdate = (await store.read()).articles[0].history.length
  const upd = await request('derive/update', {
    id: article.id,
    platform: 'thread',
    payload: {
      posts: [
        { text: '手改第一条', source: [article.blocks[0].id] },
        { text: '手改第二条', source: [article.blocks[1].id] },
        { text: '手改第三条', source: [] },
      ],
    },
  })
  assert.equal(upd.status, 200)
  assert.ok(upd.body.current.derivatives[0].editedAt)

  const blocked = await request('derive/generate', { id: article.id, platform: 'thread', variant: 'x' })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.code, 'edited')

  const confirmed = await request('derive/generate', {
    id: article.id,
    platform: 'thread',
    variant: 'x',
    confirmOverwrite: true,
  })
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.body.current.derivatives[0].editedAt, null)
  assert.equal(confirmed.body.current.derivatives[0].stale, false)

  // 删除派生稿
  const del = await request('derive/delete', { id: article.id, platform: 'thread' })
  assert.equal(del.status, 200)
  assert.deepEqual(del.body.current.derivatives, [])

  // derive/* 本身不新增 history（中间有一次 block/update 会增加 1）
  const finalHistoryLen = (await store.read()).articles[0].history.length
  assert.equal(initialHistoryLen + 1, historyBeforeDeriveUpdate)
  assert.equal(finalHistoryLen, historyBeforeDeriveUpdate)
})

test('derive/generate 并发互斥锁与归档稿件拒绝', async () => {
  const { store, article, request, setBeforeStream } = await setup()
  let releaseStream
  const entered = new Promise(resolve => {
    setBeforeStream(async () => {
      resolve()
      await new Promise(done => { releaseStream = done })
    })
  })

  const first = request('derive/generate', { id: article.id, platform: 'thread', variant: 'jike' })
  await entered
  const second = await request('derive/generate', { id: article.id, platform: 'thread', variant: 'jike' })
  assert.equal(second.status, 409)
  assert.match(second.body.error, /正在生成/)

  releaseStream()
  assert.equal((await first).status, 200)

  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = new Date().toISOString() })
  const archivedGen = await request('derive/generate', { id: article.id, platform: 'thread', variant: 'jike' })
  assert.equal(archivedGen.status, 409)
})

test('state 透出 fixedLines 并在 settings 更新后同步反映到 Markdown 导出', async () => {
  const { article, request } = await setup()
  const initialState = await request('state')
  assert.equal(initialState.status, 200)
  assert.deepEqual(initialState.body.fixedLines, ['设为「星标」'])

  const updSettings = await request('settings', { fixedLines: ['设为「星标」', '第二段讲核心步骤。'] })
  assert.equal(updSettings.status, 200)

  const nextState = await request('state')
  assert.deepEqual(nextState.body.fixedLines, ['设为「星标」', '第二段讲核心步骤。'])

  const exported = await request(`derive/markdown?id=${article.id}&target=blog`)
  assert.equal(exported.status, 200)
  assert.ok(!exported.body.markdown.includes('第二段讲核心步骤'))
})

test('state view 透出 articleImages 供小红书卡片配图使用', async () => {
  const { store, article, request } = await setup()
  await store.update(state => {
    const target = state.articles.find(a => a.id === article.id)
    target.blocks.push({
      id: 'b_img',
      text: '![架构图](https://cdn.example.com/arch.png)',
      check: null,
    })
  })
  const res = await request('state')
  assert.equal(res.status, 200)
  assert.ok(Array.isArray(res.body.current.articleImages))
  assert.ok(res.body.current.articleImages.some(i => i.url === 'https://cdn.example.com/arch.png' && i.caption === '架构图'))
})

test('POST derive/redesign-card 透传 cardPrompt、执行单页并发锁与 baseCardHash 409 校验', async () => {
  const { article, request, setOutput } = await setup()
  const [b1, b2] = article.blocks

  setOutput({
    title: '增长 1200 人实操',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '增长 1200 人', lines: ['核心步骤'], source: [b1.id] },
      { kind: 'compare', heading: '对比页', lines: ['以前 | 手动', '现在 | 自动'], source: [b1.id] },
      { kind: 'steps', heading: '步骤页', lines: ['第一步 | 跑通', '第二步 | 校验', '第三步 | 导出'], source: [b2.id] },
      { kind: 'grid', heading: '矩阵页', lines: ['模块一 | 清晰', '模块二 | 稳定'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  })
  const gen = await request('derive/generate', { id: article.id, platform: 'xhs' })
  assert.equal(gen.status, 200)

  setOutput('<xhs-page-style page="2">.cmp-box { border: 2px solid var(--xhs-accent); }</xhs-page-style><xhs-card page="2"><div class="cmp-box"><h2>重设计后的对比页</h2></div></xhs-card>')
  const redesigned = await request('derive/redesign-card', {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '改用杂志双栏卡片风格',
  })
  assert.equal(redesigned.status, 200)
  const xhsRec = redesigned.body.current.derivatives.find(d => d.platform === 'xhs')
  assert.ok(xhsRec.payload.cards[1].html.includes('cmp-box'))
  assert.ok(xhsRec.payload.cards[1].pageCss.includes('.xhs-artboard .cmp-box'))

  // 传入不匹配的 baseCardHash -> 409 + code='card_conflict'
  const conflict = await request('derive/redesign-card', {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '再换风格',
    baseCardHash: 'stale-hash-0000',
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'card_conflict')
})

test('POST derive/generate 支持小红书 async=true 后台渐进式生成并透出 xhsJob 进度', async () => {
  const { article, request, setOutput, setBeforeStream } = await setup()
  const [b1, b2] = article.blocks

  setOutput({
    title: '异步渐进式小红书',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '增长 1200 人', lines: ['核心步骤'], source: [b1.id] },
      { kind: 'compare', heading: '对比页', lines: ['以前 | 手动', '现在 | 自动'], source: [b1.id] },
      { kind: 'steps', heading: '步骤页', lines: ['第一步 | 跑通', '第二步 | 校验', '第三步 | 导出'], source: [b2.id] },
      { kind: 'grid', heading: '矩阵页', lines: ['模块一 | 清晰', '模块二 | 稳定'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  })

  let releaseStream
  const entered = new Promise(resolve => {
    setBeforeStream(async () => {
      resolve()
      await new Promise(done => { releaseStream = done })
    })
  })

  const started = await request('derive/generate', { id: article.id, platform: 'xhs', async: true })
  assert.equal(started.status, 200)
  assert.ok(started.body.current.xhsJob, 'async=true 应立刻返回运行中的 xhsJob')
  assert.equal(started.body.current.xhsJob.stage, 'planning')

  await entered
  // 进行中重复点击返回 409
  const dup = await request('derive/generate', { id: article.id, platform: 'xhs', async: true })
  assert.equal(dup.status, 409)

  releaseStream()
  // 等待后台任务结束
  for (let i = 0; i < 600; i++) {
    const polled = await request('state')
    if (!polled.body.current.xhsJob) {
      assert.equal(polled.body.current.xhsError, null)
      assert.ok(polled.body.current.derivatives.some(d => d.platform === 'xhs'))
      return
    }
    await new Promise(r => setTimeout(r, 30))
  }
  assert.fail('xhsJob 未在预期时间内完成')
})

test('GET state 的 modelSupportsImages 按一稿多发场景的模型判断，而不是全局模型', async () => {
  const { request, setModalities } = await setup()
  setModalities(['text'])
  try {
    setModelSlotOverrides({ derive: { provider: 'p', model: 'vision' } })
    const st = await request('state')
    assert.equal(st.status, 200)
    assert.equal(st.body.modelSupportsImages, true)
  } finally {
    setModelSlotOverrides({})
  }
})

test('GET state 透出 modelSupportsImages，且 derive/generate 与 derive/redesign-card 透传参考图并限制数量', async () => {
  const { article, request, setOutput, seenContents, setModalities } = await setup()
  const [b1, b2] = article.blocks

  const st1 = await request('state')
  assert.equal(st1.status, 200)
  assert.equal(st1.body.modelSupportsImages, true)

  setModalities(['text'])
  const st2 = await request('state')
  assert.equal(st2.status, 200)
  assert.equal(st2.body.modelSupportsImages, false)

  setModalities(['text', 'image'])
  setOutput({
    title: '参考图路由测试',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '增长 1200 人', lines: ['核心步骤'], html: '<div class="c1"><h1>封面</h1></div>', source: [b1.id] },
      { kind: 'compare', heading: '对比页', lines: ['以前 | 手动', '现在 | 自动'], html: '<div class="c2"><h2>对比</h2></div>', source: [b1.id] },
      { kind: 'steps', heading: '步骤页', lines: ['第一步 | 跑通', '第二步 | 校验', '第三步 | 导出'], html: '<div class="c3"><ol><li>步骤</li></ol></div>', source: [b2.id] },
      { kind: 'grid', heading: '矩阵页', lines: ['模块一 | 清晰', '模块二 | 稳定'], html: '<div class="c4"><table><tr><td>矩阵</td></tr></table></div>', source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], html: '<div class="c5"><h2>收尾</h2></div>', source: [] },
    ],
  })

  const gen = await request('derive/generate', {
    id: article.id,
    platform: 'xhs',
    referenceImages: Array.from({ length: 12 }, (_, index) => (
      `data:image/png;base64,${Buffer.from(`route-reference-${index}`).toString('base64')}`
    )),
  })
  assert.equal(gen.status, 200)
  assert.equal(seenContents[0].filter(p => p.type === 'image' && p.mediaType === 'image/png').length, 10)
  assert.deepEqual(
    seenContents[0].filter(p => p.type === 'text' && /^\[参考图 /.test(p.text)).map(p => p.text),
    Array.from({ length: 10 }, (_, index) => `[参考图 ref-${index + 1}]`),
  )

  setOutput('<xhs-card page="2"><div class="ref-redesign"><h2>按参考图重设计</h2></div></xhs-card>')
  const rd = await request('derive/redesign-card', {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '参考这张图的布局',
    referenceImages: Array.from({ length: 12 }, (_, index) => (
      `data:image/png;base64,${Buffer.from(`redesign-reference-${index}`).toString('base64')}`
    )),
  })
  assert.equal(rd.status, 200)
  assert.equal(seenContents.at(-1).filter(p => p.type === 'image' && p.mediaType === 'image/png').length, 2)
})

test('小红书历史版本路由：state 透出 xhsRuns、支持 select/delete-run 与异步生成期间 409 并发互斥', async () => {
  const { article, request, setOutput, setBeforeStream } = await setup()
  const [b1, b2] = article.blocks
  const makeDeck = title => ({
    title,
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: title.slice(0, 12), lines: ['核心步骤'], html: `<div class="c1"><h1>${title}</h1></div>`, source: [b1.id] },
      { kind: 'compare', heading: '对比页', lines: ['以前 | 手动', '现在 | 自动'], html: '<div class="c2"><h2>对比</h2></div>', source: [b1.id] },
      { kind: 'steps', heading: '步骤页', lines: ['第一步 | 跑通', '第二步 | 校验', '第三步 | 导出'], html: '<div class="c3"><ol><li>步骤</li></ol></div>', source: [b2.id] },
      { kind: 'grid', heading: '矩阵页', lines: ['模块一 | 清晰', '模块二 | 稳定'], html: '<div class="c4"><table><tr><td>矩阵</td></tr></table></div>', source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], html: '<div class="c5"><h2>收尾</h2></div>', source: [] },
    ],
  })

  setOutput(makeDeck('第一版山岳'))
  const g1 = await request('derive/generate', { id: article.id, platform: 'xhs', designPrompt: '瑞士山岳海报，复古山岳铁路风格' })
  assert.equal(g1.status, 200)
  assert.equal(g1.body.current.xhsRuns.length, 1)
  const run1Id = g1.body.current.xhsRuns[0].id

  setOutput(makeDeck('第二版手账'))
  const g2 = await request('derive/generate', { id: article.id, platform: 'xhs', designPrompt: '手账备课本风：笔记线条质感' })
  assert.equal(g2.status, 200)
  assert.equal(g2.body.current.xhsRuns.length, 2)
  const run2Id = g2.body.current.xhsRuns[1].id
  assert.equal(g2.body.current.derivatives.find(d => d.platform === 'xhs').id, run2Id)

  // 切换回第 1 版
  const sel = await request('derive/xhs/select', { id: article.id, runId: run1Id })
  assert.equal(sel.status, 200)
  assert.equal(sel.body.current.derivatives.find(d => d.platform === 'xhs').id, run1Id)
  assert.equal(sel.body.current.xhsRuns.find(r => r.id === run1Id).active, true)
  assert.equal(sel.body.current.xhsRuns.find(r => r.id === run2Id).active, false)

  // 异步生成期间：select / delete-run / delete 均应被 409 拒绝
  let releaseStream
  const entered = new Promise(resolve => {
    setBeforeStream(async () => {
      resolve()
      await new Promise(done => { releaseStream = done })
    })
  })
  setOutput(makeDeck('第三版报纸'))
  const asyncGen = await request('derive/generate', { id: article.id, platform: 'xhs', async: true, designPrompt: '像《纽约客》特稿' })
  assert.equal(asyncGen.status, 200)
  await entered

  assert.equal((await request('derive/xhs/select', { id: article.id, runId: run2Id })).status, 409)
  assert.equal((await request('derive/xhs/delete-run', { id: article.id, runId: run2Id })).status, 409)
  assert.equal((await request('derive/delete', { id: article.id, platform: 'xhs' })).status, 409)

  setBeforeStream(null)
  releaseStream()
  for (let i = 0; i < 600; i++) {
    const st = await request('state')
    if (!st.body.current.xhsJob) {
      assert.equal(st.body.current.xhsRuns.length, 3)
      break
    }
    await new Promise(r => setTimeout(r, 25))
  }

  // 删除非激活版本 run2
  const delRun = await request('derive/xhs/delete-run', { id: article.id, runId: run2Id })
  assert.equal(delRun.status, 200)
  assert.equal(delRun.body.current.xhsRuns.length, 2)
  assert.ok(!delRun.body.current.xhsRuns.some(r => r.id === run2Id))
})

test('小红书提示词全链路：整套 6000 / 单页 3000 完整透传并保留多行格式，超限返回 400 不静默截断', async () => {
  const { article, request, setOutput, seenSystems, seenContents } = await setup()

  const longMultilineDesignPrompt = [
    '深紫双色网点 × 实验性视觉设计',
    '',
    '【色彩规范】',
    '- 主背景：深紫 #1F1038',
    '- 点缀色：高亮洋红 #E43BFF',
    '【补充细节】' + '保持网点密度与印刷错位感，严禁偏蓝。'.repeat(80),
    '',
    '【尾页收束】必须保留深紫网点尾标。',
  ].join('\n')
  assert.ok(longMultilineDesignPrompt.length > 1400)

  setOutput({
    deckStyle: 'editorial',
    title: '深紫双色网点实验',
    body: '这是一段超过一百字的小红书正文内容，用于验证整套长提示词在生成与草稿保存中均完整保留多行格式，不会被 400 字符静默截断。'.repeat(3),
    tags: ['视觉设计', '网点实验', '小红书'],
    cards: [
      { kind: 'cover', heading: '深紫双色网点', lines: ['实验性视觉设计'], html: '<div class="c1"><h1>深紫双色网点</h1></div>', source: [] },
      { kind: 'list', heading: '色彩体系', lines: ['深紫主底', '洋红点缀'], html: '<div class="c2"><h2>色彩体系</h2></div>', source: [] },
      { kind: 'steps', heading: '网格节奏', lines: ['第一步', '第二步', '第三步'], html: '<div class="c3"><h2>网格节奏</h2></div>', source: [] },
      { kind: 'quote', heading: '核心结论', lines: ['深紫网点不能偏蓝'], html: '<div class="c4"><blockquote>深紫网点不能偏蓝</blockquote></div>', source: [] },
      { kind: 'end', heading: '收尾建议', lines: ['收藏备用'], html: '<div class="c5"><h2>收尾建议</h2></div>', source: [] },
    ],
  })

  // 1. 超过 6000 字的整套提示词在同步与异步接口均应立即返回 400（不静默截断、不调用模型）
  const tooLongSync = await request('derive/generate', { id: article.id, platform: 'xhs', designPrompt: '紫'.repeat(6001) })
  assert.equal(tooLongSync.status, 400)
  assert.equal(tooLongSync.body.code, 'prompt_too_long')
  const tooLongAsync = await request('derive/generate', { id: article.id, platform: 'xhs', async: true, designPrompt: '紫'.repeat(6001) })
  assert.equal(tooLongAsync.status, 400)
  assert.equal(tooLongAsync.body.code, 'prompt_too_long')
  assert.equal(seenSystems.length, 0)

  // 2. >400 字的多行艺术指导提示词完整送给模型并原样持久化
  const gen = await request('derive/generate', { id: article.id, platform: 'xhs', designPrompt: longMultilineDesignPrompt })
  assert.equal(gen.status, 200)
  assert.ok(seenSystems[0].includes('【尾页收束】必须保留深紫网点尾标。'))
  assert.ok(seenSystems[0].includes('\n\n【色彩规范】\n- 主背景：深紫 #1F1038'))
  const userText0 = Array.isArray(seenContents[0]) ? seenContents[0].map(p => p.text || '').join('') : String(seenContents[0] || '')
  assert.equal(JSON.parse(userText0).designPrompt, longMultilineDesignPrompt)
  const savedRecord = gen.body.current.derivatives.find(d => d.platform === 'xhs')
  assert.equal(savedRecord.payload.designPrompt, longMultilineDesignPrompt)

  // 3. 草稿保存（derive/update）完整保留多行长提示词，超 6000 字返回 400
  const editedPayload = { ...savedRecord.payload, designPrompt: `${longMultilineDesignPrompt}\n\n追加段落：保留双色错版边线。` }
  const upd = await request('derive/update', { id: article.id, platform: 'xhs', payload: editedPayload })
  assert.equal(upd.status, 200)
  assert.equal(upd.body.current.derivatives.find(d => d.platform === 'xhs').payload.designPrompt, editedPayload.designPrompt)

  const updOver = await request('derive/update', {
    id: article.id,
    platform: 'xhs',
    payload: { ...savedRecord.payload, designPrompt: '超'.repeat(6001) },
  })
  assert.equal(updOver.status, 400)

  // 4. 单页重绘（derive/redesign-card）：超 3000 字返回 400；>400 且 <=3000 的多行提示词完整传给模型
  const redesignOver = await request('derive/redesign-card', {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '改'.repeat(3001),
  })
  assert.equal(redesignOver.status, 400)
  assert.equal(redesignOver.body.code, 'prompt_too_long')

  const longCardPrompt = [
    '本页改用实验性双色网点海报构图：',
    '1. 顶部保留大字标题与深紫半调背景',
    '2. 细节说明：' + '增强网点颗粒对比度与留白层次。'.repeat(60),
    '3. 底部加细线收口。',
  ].join('\n')
  assert.ok(longCardPrompt.length > 900 && longCardPrompt.length < 3000)
  const beforeCount = seenSystems.length
  setOutput('<xhs-card page="2" kind="list"><div class="c2-new"><h2>色彩体系</h2><p>深紫主底</p></div></xhs-card>')
  const redesignOk = await request('derive/redesign-card', {
    id: article.id,
    cardIndex: 1,
    cardPrompt: longCardPrompt,
  })
  assert.equal(redesignOk.status, 200)
  assert.ok(seenSystems[beforeCount].includes('3. 底部加细线收口。'))
  assert.ok(seenSystems[beforeCount].includes('\n1. 顶部保留大字标题与深紫半调背景\n'))
})

test('Task 13: derive/generate 在接受请求时只读模板库一次并冻结快照，等待蓝图期间删除模板不影响整套完成', async t => {
  const { store, article, request, setOutput, setBeforeStream } = await setup()
  t.after(() => resetPersonalTemplateCaches(store.root))

  const baseSpec = {
    deckStyle: 'editorial',
    tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
    type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
    layouts: [
      { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.2] }] },
      { role: 'interior', pattern: 'interior-text', requiresImage: false, capacity: 160, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }] },
      { role: 'interior', pattern: 'interior-shot', requiresImage: true, capacity: 120, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'image', box: [0.06, 0.28, 0.88, 0.32] }, { slot: 'body', box: [0.06, 0.64, 0.88, 0.24] }] },
      { role: 'end', pattern: 'end-boat', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }] },
    ],
  }
  const created = await createPersonalTemplate(store.root, {
    operationId: 'op_gen_pin_1',
    onSourceConflict: 'check',
    source: { articleId: article.id, runId: 'r_seed' },
    extraction: { eligiblePages: 3, totalPages: 4 },
    spec: baseSpec,
    previews: renderTemplatePreviews(baseSpec),
  })

  setOutput({
    deckStyle: 'editorial',
    title: '青绿测试笔记',
    body: '这是一段超过一百个字符的正常小红书测试正文，用来验证启动生成时冻结的十六千字节个人模板快照在等待蓝图返回期间即使模板库被删除，整套作品仍能按原快照完整生成并持久保存下来，不回读模板库。',
    tags: ['读书笔记', '效率', '整理'],
    cards: [
      { kind: 'cover', heading: '测试封面', lines: ['核心看点'], html: '<main class="cd-main"><h1>测试封面</h1><p>核心看点</p></main>' },
      { kind: 'list', heading: '无图内页', lines: ['第一条', '第二条'], html: '<main class="cd-main"><h1>无图内页</h1><p>第一条</p><p>第二条</p></main>' },
      { kind: 'steps', heading: '截图内页', lines: ['步骤一', '步骤二'], html: '<main class="cd-main"><h1>截图内页</h1><p>步骤一</p><p>步骤二</p></main>' },
      { kind: 'grid', heading: '总结矩阵', lines: ['要点一', '要点二'], html: '<main class="cd-main"><h1>总结矩阵</h1><p>要点一</p><p>要点二</p></main>' },
      { kind: 'end', heading: '收尾互动', lines: ['欢迎留言'], html: '<main class="cd-main"><h1>收尾互动</h1><p>欢迎留言</p></main>' },
    ],
  })

  let deletedDuringStream = false
  setBeforeStream(async () => {
    if (!deletedDuringStream) {
      deletedDuringStream = true
      await deletePersonalTemplate(store.root, { id: created.id, expectedRevision: 1 })
    }
  })

  const gen = await request('derive/generate', {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateId: created.id,
    templateRevision: 1,
    designPrompt: '这次保留清淡留白',
  })
  assert.equal(gen.status, 200)
  const xhs = gen.body.current.derivatives.find(d => d.platform === 'xhs')
  assert.equal(xhs.payload.mode, 'personal')
  assert.equal(xhs.payload.templateSnapshot?.id, created.id)
  assert.equal(xhs.payload.templateSnapshot?.revision, 1)
  assert.equal(xhs.payload.templateSnapshot?.spec.layouts.filter(l => l.role === 'interior').length, 2)

  // 模板已删除后再发起新生成返回 404 且不产生空 run
  const afterDel = await request('derive/generate', {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateId: created.id,
    templateRevision: 1,
  })
  assert.equal(afterDel.status, 404)
})

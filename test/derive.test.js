import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { callModel, loadSkill, skillSources, extractJson } from '../src/ai.js'
import { createArticle } from '../src/article.js'
import {
  applyXhsDerivative,
  articleSourceHash,
  buildDerivePrompt,
  deleteDerivative,
  deleteXhsRun,
  derivativesView,
  generateDerivative,
  prepareDerivePrompt,
  redesignXhsCard,
  selectXhsRun,
  siblingStyleSamples,
  updateDerivative,
  xhsRunsView,
} from '../src/derive.js'
import { cardContentVersion, computeDomTopologySignature, sanitizeXhsCardHtml } from '../src/derive-shared.js'
import { portableBlocks } from '../src/derive-markdown.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'

function setupStore(markdown = '# 实操复盘\n\n第一段核心结论，增长 1,200 人。\n\n第二段具体步骤，先做最小版本再收集反馈。\n\n设为「星标」') {
  const root = mkdtempSync(join(tmpdir(), 'ws-derive-'))
  const store = new Store(root)
  const article = createArticle({ markdown })
  return { root, store, article }
}

function makeFakeCtx(outputs) {
  const queue = Array.isArray(outputs) ? [...outputs] : [outputs]
  const calls = []
  let beforeStream = null
  const llm = {
    prepareCall() {
      return {
        config: {},
        async *stream(request) {
          calls.push(request)
          if (beforeStream) await beforeStream()
          const next = queue.length > 1 ? queue.shift() : queue[0]
          const text = typeof next === 'function' ? next(request) : typeof next === 'string' ? next : JSON.stringify(next)
          yield { type: 'text-delta', text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  return {
    ctx: { get: name => services[name] ?? null },
    calls,
    setBeforeStream(fn) { beforeStream = fn },
    setOutputs(list) { queue.splice(0, queue.length, ...(Array.isArray(list) ? list : [list])) },
  }
}

test('articleSourceHash 对正文和标题敏感，对质检标记不敏感', () => {
  const { article } = setupStore()
  const h1 = articleSourceHash(article)
  article.blocks[0].check = { status: 'flag', level: 'ai', score: 0.9 }
  assert.equal(articleSourceHash(article), h1)
  article.blocks[0].text += ' 加字'
  assert.notEqual(articleSourceHash(article), h1)
})

test('buildDerivePrompt 按段过滤 fixedLines 并按需注入个人声音与 30000 字截断', () => {
  const { article } = setupStore()
  const { blocks } = portableBlocks(article, { fixedLines: ['设为「星标」'] })
  assert.equal(blocks.length, 2)

  const withProfile = buildDerivePrompt({
    article,
    platform: 'thread',
    variant: 'jike',
    blocks,
    profile: {
      voice: ['老程序员口吻，直接讲重点'],
      phrases: ['说白了'],
      taboos: ['赋能', '抓手'],
    },
    skill: '平台技能说明',
  })
  assert.match(withProfile.system, /个人声音/)
  assert.match(withProfile.system, /老程序员口吻/)
  assert.match(withProfile.system, /禁止使用.*赋能/)
  const parsedUser = JSON.parse(withProfile.user)
  assert.equal(parsedUser.blocks.length, 2)

  const withoutProfile = buildDerivePrompt({
    article,
    platform: 'xhs',
    blocks,
    profile: null,
    skill: '小红书技能',
  })
  assert.doesNotMatch(withoutProfile.system, /个人声音/)

  const hugeBlocks = Array.from({ length: 10 }, (_, i) => ({
    id: `b${i}`,
    text: '甲'.repeat(5000),
  }))
  const truncated = buildDerivePrompt({
    article,
    platform: 'thread',
    variant: 'x',
    blocks: hugeBlocks,
    profile: null,
    skill: '技能',
  })
  const parsedHuge = JSON.parse(truncated.user)
  assert.equal(parsedHuge.blocks.length, 6)
  assert.ok(parsedHuge.blocks.reduce((s, b) => s + b.text.length, 0) <= 30000)

  const referenceImages = Array.from({ length: 12 }, (_, index) => (
    `data:image/png;base64,${Buffer.from(`reference-${index}`).toString('base64')}`
  ))
  const withReferences = buildDerivePrompt({
    article,
    platform: 'xhs',
    blocks,
    profile: null,
    skill: '小红书技能',
    referenceImages,
  })
  const referenceUser = JSON.parse(withReferences.user)
  assert.equal(withReferences.referenceImages.length, 10)
  assert.deepEqual(referenceUser.referenceImageIds, Array.from({ length: 10 }, (_, index) => `ref-${index + 1}`))
  assert.match(withReferences.system, /referencePlan/)
  assert.match(withReferences.system, /复用/)
  assert.match(withReferences.system, /自由设计/)
})

test('generateDerivative 正常生成、失败带错误反馈重试一次、两次失败报 502', async () => {
  const { root, store, article } = setupStore()
  await updateSettings(root, { fixedLines: ['设为「星标」'] })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const validThread = {
    posts: [
      { text: '第一条钩子：增长 1,200 人的复盘', source: [b1.id] },
      { text: '第二条：先做最小可用版本再收集反馈，新增一个 99% 数字', source: [b2.id] },
      { text: '第三条收尾互动', source: [] },
    ],
  }

  // 首次返回非法 JSON，第二次返回合法 JSON
  const fake = makeFakeCtx(['不是JSON', validThread])
  const record = await generateDerivative(fake.ctx, store, { id: article.id, platform: 'thread', variant: 'jike' })
  assert.equal(fake.calls.length, 2)
  const retryReq = JSON.parse(fake.calls[1].messages[0].content[0].text)
  assert.ok(typeof retryReq.previousError === 'string' && retryReq.previousError.length > 0)
  assert.equal(record.platform, 'thread')
  assert.equal(record.variant, 'jike')
  assert.equal(record.editedAt, null)
  assert.ok(record.warnings.some(w => w.includes('99%')))

  // 两次都失败（例如只有 1 条）-> 502
  fake.setOutputs([{ posts: [{ text: '太少' }] }, { posts: [{ text: '还是太少' }] }])
  await assert.rejects(
    () => generateDerivative(fake.ctx, store, { id: article.id, platform: 'thread', variant: 'x', confirmOverwrite: true }),
    err => err.status === 502 && /至少.*3 条/.test(err.message),
  )
})

test('手改覆盖保护、生成期间母稿修改标 stale、归档 409 与空正文 400', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const validXhs = {
    title: '增长 1200 人实操',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '增长 1200 人复盘', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'quote', heading: '核心方法', lines: ['第一段核心结论，增长 1,200 人。'], source: [b1.id] },
      { kind: 'list', heading: '执行步骤', lines: ['先做最小版本', '再收集真实反馈'], source: [b2.id] },
      { kind: 'quote', heading: '', lines: ['第二段具体步骤，先做最小版本再收集反馈。'], source: [b2.id] },
      { kind: 'end', heading: '点个收藏', lines: ['欢迎评论区交流'], source: [] },
    ],
  }

  const fake = makeFakeCtx(validXhs)
  await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs' })

  // 手改小红书后再次生成不阻断，而是无损保留已手改版本为历史记录，并激活新版本
  const editedRun = await updateDerivative(store, {
    id: article.id,
    platform: 'xhs',
    payload: { ...validXhs, title: '手改过的标题' },
  })
  assert.ok(editedRun.editedAt)

  // 生成期间母稿被改 -> 落盘后立刻判定为 stale === true，同时手改旧版仍留在 xhsRuns 中
  fake.setBeforeStream(async () => {
    await store.update(state => {
      const target = state.articles.find(a => a.id === article.id)
      target.blocks[0].text = '生成期间改写了第一段，增长 2,500 人。'
    })
  })
  await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs' })
  const latest = (await store.read()).articles.find(a => a.id === article.id)
  const viewList = derivativesView(latest)
  assert.equal(viewList.length, 1)
  assert.equal(viewList[0].stale, true)
  const runsAfterSecond = xhsRunsView(latest)
  assert.equal(runsAfterSecond.length, 2)
  assert.equal(runsAfterSecond[0].payload.title, '手改过的标题')
  assert.ok(runsAfterSecond[0].editedAt)
  assert.equal(runsAfterSecond[0].active, false)
  assert.equal(runsAfterSecond[1].active, true)

  // updateDerivative 非法返回 400
  await assert.rejects(
    () => updateDerivative(store, { id: article.id, platform: 'xhs', payload: { ...validXhs, title: '字'.repeat(25) } }),
    err => err.status === 400,
  )

  // deleteDerivative 删除与幂等
  await deleteDerivative(store, { id: article.id, platform: 'xhs' })
  await deleteDerivative(store, { id: article.id, platform: 'xhs' })
  const afterDelete = (await store.read()).articles.find(a => a.id === article.id)
  assert.deepEqual(derivativesView(afterDelete), [])

  // 归档拒绝
  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = new Date().toISOString() })
  await assert.rejects(
    () => generateDerivative(fake.ctx, store, { id: article.id, platform: 'thread' }),
    err => err.status === 409,
  )
  await assert.rejects(
    () => deleteDerivative(store, { id: article.id, platform: 'thread' }),
    err => err.status === 409,
  )

  // 空正文拒绝 400
  const empty = createArticle({ markdown: '# 只有标题\n\n设为「星标」' })
  await updateSettings(store.root, { fixedLines: ['设为「星标」'] })
  await store.update(state => { state.articles.push(empty) })
  await assert.rejects(
    () => prepareDerivePrompt(empty, { platform: 'thread', root: store.root }),
    err => err.status === 400 && /正文为空/.test(err.message),
  )
})

test('内置 repurpose-thread 与 repurpose-xhs skill 可读取且进入 skillSources', async () => {
  const threadSkill = await loadSkill('repurpose-thread')
  const xhsSkill = await loadSkill('repurpose-xhs')
  assert.match(threadSkill, /串推/)
  assert.match(xhsSkill, /小红书/)

  const sources = await skillSources()
  assert.ok(sources.some(s => s.name === 'repurpose-thread' && s.source === 'bundled'))
  assert.ok(sources.some(s => s.name === 'repurpose-xhs' && s.source === 'bundled'))
})

test('小红书派生：定向修复重试携带 previousOutput 与全部错误，轻微偏长放行并附提醒', async () => {
  const { store, article } = setupStore()
  article.blocks.push({ id: 'img1', text: '![架构图](https://cdn.example.com/arch.png)', check: null })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const makeXhs = (longEndLine, heading = '核心步骤') => ({
    title: '增长 1200 人实操',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '增长 1200 人复盘', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'quote', heading: '核心方法', lines: ['第一段核心结论，增长 1,200 人。'], source: [b1.id] },
      { kind: 'list', heading, lines: ['第一步先做最小版本', '第二步收集真实反馈'], source: [b2.id] },
      { kind: 'quote', heading: '', lines: ['第二段具体步骤，先做最小版本再收集反馈。'], source: [b2.id] },
      { kind: 'grid', heading: '避坑清单', lines: ['别等完美 | 先上线拿反馈', '控制范围 | 每次只改一个点'], source: [b2.id] },
      { kind: 'end', heading: '点个收藏', lines: [longEndLine], source: [] },
    ],
  })

  const titleOnly = { ...makeXhs('短行'), title: '字'.repeat(19) + '🌿叶' }
  const firstPass = makeFakeCtx([titleOnly])
  const clamped = await generateDerivative(firstPass.ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })
  assert.equal(firstPass.calls.length, 1)
  assert.equal(clamped.payload.title, '字'.repeat(19) + '🌿')
  assert.ok(clamped.warnings.some(w => w.includes('原为 21 字')))

  // 1. 第 1 轮两处偏长，第 2 轮仍有一个 37 字 -> 携带 previousOutput 重试后，放行落盘并带提醒；同时 prompt 携带 images
  const over37 = '字'.repeat(37)
  const round1 = makeXhs(over37, '十八字卡片标题用来测试同时多点报错')
  const round2 = {
    ...round1,
    cards: round1.cards.map((c, idx) => (idx === 2 ? { ...c, heading: '核心步骤' } : c)),
  }
  const fake = makeFakeCtx([round1, round2])
  const saved = await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs' })
  assert.equal(fake.calls.length, 2)
  const retryBody = JSON.parse(fake.calls[1].messages[0].content[0].text)
  assert.ok(retryBody.previousOutput, '重试应附带 previousOutput 供局部修改')
  assert.ok(retryBody.repairInstruction, '重试应附带局部修复指令')
  assert.equal(retryBody.images?.[0]?.url, 'https://cdn.example.com/arch.png')
  assert.match(retryBody.previousError, /第 3 页卡片标题/)
  assert.match(retryBody.previousError, /第 6 页第 1 行/)
  assert.ok(saved.warnings.some(w => w.includes('第 6 页第 1 行偏长') && w.includes('37 字')))

  // 2. 第 1 轮仅单行 37 字偏长，第 2 轮意外返回损坏 JSON -> 回退采用第 1 轮结果并带提醒
  const onlySoftIssue = makeXhs('短行', '核心步骤')
  onlySoftIssue.cards[5].lines = ['第一行正常', over37]
  const fakeFallback = makeFakeCtx([onlySoftIssue, '坏掉的非JSON回复'])
  const fallbackSaved = await generateDerivative(fakeFallback.ctx, store, {
    id: article.id,
    platform: 'xhs',
    confirmOverwrite: true,
  })
  assert.ok(fallbackSaved.warnings.some(w => w.includes('第 6 页第 2 行偏长') && w.includes('37 字')))

  // 3. updateDerivative 允许保存带 37 字卡片行的编辑，仍拦截 25 字笔记标题
  const updated = await updateDerivative(store, {
    id: article.id,
    platform: 'xhs',
    payload: onlySoftIssue,
  })
  assert.ok(updated.warnings.some(w => w.includes('第 6 页第 2 行偏长')))
  await assert.rejects(
    () => updateDerivative(store, { id: article.id, platform: 'xhs', payload: { ...onlySoftIssue, title: '字'.repeat(25) } }),
    err => err.status === 400,
  )
})

test('小红书蓝图截断时提高重试预算，受模型配置限制且保留完整蓝图', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const valid = {
    title: '实操复盘',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '实操复盘', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'quote', heading: '核心方法', lines: ['第一段核心结论，增长 1,200 人。'], source: [b1.id] },
      { kind: 'list', heading: '执行步骤', lines: ['先做最小版本', '再收集真实反馈'], source: [b2.id] },
      { kind: 'quote', heading: '', lines: ['第二段具体步骤，先做最小版本再收集反馈。'], source: [b2.id] },
      { kind: 'end', heading: '点个收藏', lines: ['欢迎评论区交流'], source: [] },
    ],
  }
  const truncated = '<xhs-meta>{"title":"实操复盘","cards":['
  const complete = `<xhs-meta>${JSON.stringify(valid)}</xhs-meta>`
  for (const scenario of [
    { limit: 64_000, texts: [truncated, complete], budgets: [6144, 16384] },
    { limit: 10_000, texts: [truncated, truncated], budgets: [6144, 10000], error: /版式蓝图.*10000 tokens/ },
    { limit: 4096, texts: [truncated, complete], budgets: [4096, 4096] },
    { texts: ['', complete], budgets: [6144, 16384] },
    { texts: [complete], budgets: [6144] },
    { texts: ['', ''], budgets: [6144, 6144], finish: 'stop', error: /没有返回正文/ },
    { texts: ['格式不对', complete], budgets: [6144, 6144], finish: 'stop' },
  ]) {
    const progress = []
    const pending = [...scenario.texts]
    const budgets = []
    const llm = {
      async resolveModelInfo() { return { defaultMaxTokens: scenario.limit } },
      prepareCall({ maxTokens }) {
        budgets.push(maxTokens)
        return {
          config: {},
          async *stream() {
            const text = pending.shift()
            if (text) yield { type: 'text-delta', text }
            else yield { type: 'reasoning-delta', text: '模型正在规划版式' }
            yield { type: 'finish', reason: { kind: scenario.finish ?? 'max-tokens' } }
          },
        }
      },
    }
    const ctx = { get: name => name === 'llm' ? llm : { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
    const generate = () => generateDerivative(ctx, store, {
      id: article.id, platform: 'xhs', stagedHtml: false, onProgress: item => progress.push(item),
    })
    if (scenario.error) await assert.rejects(generate, scenario.error)
    else assert.equal((await generate()).payload.title, valid.title)
    assert.deepEqual(budgets, scenario.budgets)
    if (budgets[1] > budgets[0]) assert.ok(progress.some(item => item.message.includes('提高输出预算')))
  }
})

test('extractJson 自动修复模型输出中的未转义双引号、裸换行、尾随逗号与 <think> 块', () => {
  const dirtyOutput = `<think>先构思一下小红书卡片内容</think>
\`\`\`json
{
  "title": "两个 "Agent" 关进同一房间",
  "body": "第一段正文包含裸换行
第二段继续讲 "Claude": 为什么能和 Codex 共享上下文",
  "callout": "Codex 的建议是针对性的，不是泛泛的 "加个异常处理"",
  "lines": [
    "在对话框输入 "@", 直接引用对方的历史对话",
    "点击 "开启" 按钮",
  ],
  "html": "<div class="cd-header">测试未转义属性</div>",
}
\`\`\``

  const parsed = extractJson(dirtyOutput)
  assert.ok(parsed, 'extractJson 应成功解析带未转义引号与尾随逗号的 JSON')
  assert.equal(parsed.title, '两个 "Agent" 关进同一房间')
  assert.equal(parsed.callout, 'Codex 的建议是针对性的，不是泛泛的 "加个异常处理"')
  assert.equal(parsed.lines[0], '在对话框输入 "@", 直接引用对方的历史对话')
  assert.equal(parsed.html, '<div class="cd-header">测试未转义属性</div>')
})

test('小红书分阶段自由 HTML/CSS 生成：按页分发参考图、designPrompt 注入、分批精绘、单页失败回退不丢弃整套、相邻拓扑自动去重', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const stage1Markup = `<xhs-meta>
{
  "deckStyle": "tech",
  "tweaks": { "preset": "claude" },
  "title": "增长 1200 人实操",
  "body": "${'这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2)}",
  "tags": ["实操复盘", "最小版本", "个人经验"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "editorial-hero", "heading": "增长 1200 人复盘", "lines": ["先做最小版本"], "source": ["${b1.id}"] },
    { "kind": "compare", "layoutArchetype": "before-after-table", "heading": "旧做法与新做法", "lines": ["以前 | 手动折腾", "现在 | 一键出稿"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "timeline-steps", "heading": "三步跑通流程", "lines": ["第一步 | 先做最小版本", "第二步 | 收集真实反馈", "第三步 | 固化模板"], "source": ["${b2.id}"] },
    { "kind": "grid", "layoutArchetype": "quad-bento", "heading": "四个核心亮点", "lines": ["亮点一 | 结构稳定", "亮点二 | 配色正交"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "dark-finale", "heading": "点个收藏", "lines": ["欢迎评论区交流"], "source": [] }
  ],
  "referencePlan": {
    "images": [
      { "id": "ref-1", "role": "cover", "reason": "封面主视觉" },
      { "id": "ref-2", "role": "content", "reason": "对比布局" },
      { "id": "ref-3", "role": "content", "reason": "步骤布局" },
      { "id": "ref-4", "role": "content", "reason": "矩阵布局" },
      { "id": "ref-5", "role": "style", "reason": "共享风格" }
    ],
    "sharedImageIds": ["ref-5"],
    "pages": [
      { "page": 1, "imageIds": ["ref-1"] },
      { "page": 2, "imageIds": ["ref-2"] },
      { "page": 3, "imageIds": ["ref-3", "ref-2"] },
      { "page": 4, "imageIds": ["ref-4"] }
    ]
  }
}
</xhs-meta>
<xhs-style>
body { display: none; }
.story-badge { color: var(--xhs-accent); font-weight: 800; }
</xhs-style>`

  // 故意让第 2 页和第 3 页返回完全相同的 DOM 拓扑，验证阶段 3 会自动定向重设计第 3 页
  const dupTopologyHtml = '<section><header><h2>同构标题</h2></header><ul><li>第一项</li><li>第二项</li></ul></section>'
  const cardRepliesByPage = {
    1: `<xhs-page-style page="1">.hero-band { border-bottom: 2px solid var(--xhs-accent); }</xhs-page-style>
<xhs-card page="1"><div class="hero-band"><h1>增长 1200 人复盘</h1><p>先做最小版本</p></div></xhs-card>`,
    2: `<xhs-card page="2">${dupTopologyHtml}</xhs-card>`,
    3: `<xhs-card page="3">${dupTopologyHtml}</xhs-card>`,
    4: '<xhs-card page="4"><article><h2>四个核心亮点</h2><div class="grid"><div>亮点一</div><div>亮点二</div></div></article></xhs-card>',
    // 第 5 页在主调用与两次单页重试中均返回无效内容 -> 回退保留空 html 不丢弃整套
    5: '无效返回',
  }
  // 阶段 3 定向修复第 3 页，换一种截然不同的表格拓扑
  const dedupRepairMarkup = `
<xhs-page-style page="3">.step-table { border-color: var(--xhs-line); }</xhs-page-style>
<xhs-card page="3"><div class="step-table"><h2>三步跑通流程</h2><table><tbody><tr><td>01</td><td>先做最小版本</td></tr></tbody></table></div></xhs-card>
`

  const fake = makeFakeCtx(request => {
    const task = request.messages[0].source?.task
    if (task === 'derive-xhs') return stage1Markup
    const user = JSON.parse(request.messages[0].content[0].text)
    if (task === 'derive-xhs-cards') {
      return cardRepliesByPage[user.targetCards[0].page]
    }
    if (task === 'derive-xhs-card') {
      if (user.page === 3) return dedupRepairMarkup
      return '无效返回'
    }
    return ''
  })

  const record = await generateDerivative(fake.ctx, store, {
    id: article.id,
    platform: 'xhs',
    designPrompt: '杂志画报风，克制留白，强对比排版',
    referenceImages: Array.from({ length: 5 }, (_, index) => (
      `data:image/png;base64,${Buffer.from(`reference-${index}`).toString('base64')}`
    )),
  })

  const imageIdsFrom = call => call.messages[0].content
    .filter(part => part.type === 'text' && /^\[参考图 ref-/.test(part.text))
    .map(part => /^\[参考图 (ref-\d+)\]$/.exec(part.text)[1])
  assert.deepEqual(imageIdsFrom(fake.calls[0]), ['ref-1', 'ref-2', 'ref-3', 'ref-4', 'ref-5'])

  const stage2Calls = fake.calls.filter(c => c.messages[0].source?.task === 'derive-xhs-cards')
  assert.equal(stage2Calls.length, 5, '5 页卡片应拆分为 5 次单页并行精绘')
  const stage2ByPage = new Map(stage2Calls.map(call => {
    const user = JSON.parse(call.messages[0].content[0].text)
    return [user.targetCards[0].page, { call, user }]
  }))
  assert.deepEqual(imageIdsFrom(stage2ByPage.get(1).call), ['ref-5', 'ref-1'])
  assert.deepEqual(imageIdsFrom(stage2ByPage.get(2).call), ['ref-5', 'ref-2'])
  assert.deepEqual(imageIdsFrom(stage2ByPage.get(3).call), ['ref-5', 'ref-3', 'ref-2'], 'ref-2 可跨页复用')
  assert.deepEqual(imageIdsFrom(stage2ByPage.get(4).call), ['ref-5', 'ref-4'])
  assert.deepEqual(imageIdsFrom(stage2ByPage.get(5).call), ['ref-5'], '未分配页只携带共享风格图')
  assert.deepEqual(stage2ByPage.get(1).user.targetCards[0].referenceImageIds, ['ref-5', 'ref-1'])
  assert.deepEqual(stage2ByPage.get(2).user.targetCards[0].referenceImageIds, ['ref-5', 'ref-2'])
  assert.deepEqual(stage2ByPage.get(3).user.targetCards[0].referenceImageIds, ['ref-5', 'ref-3', 'ref-2'])
  assert.deepEqual(stage2ByPage.get(5).user.targetCards[0].referenceImageIds, ['ref-5'])

  const retryCallsPage5 = fake.calls.filter(c => c.messages[0].source?.task === 'derive-xhs-card' && JSON.parse(c.messages[0].content[0].text).page === 5)
  assert.equal(retryCallsPage5.length, 2, '第 5 页主调用失败后应触发 2 次单页兜底重试')
  for (const call of retryCallsPage5) {
    assert.deepEqual(imageIdsFrom(call), ['ref-5'], '单页失败重试不广播全部图片')
  }
  const dedupCallPage3 = fake.calls.find(c => c.messages[0].source?.task === 'derive-xhs-card' && JSON.parse(c.messages[0].content[0].text).page === 3)
  assert.ok(dedupCallPage3)
  assert.deepEqual(imageIdsFrom(dedupCallPage3), ['ref-5', 'ref-3', 'ref-2'], '拓扑去重只携带目标页图片')

  // 验证 designPrompt 注入到 Stage 1 请求并保存
  assert.match(fake.calls[0].system, /杂志画报风/)
  assert.equal(record.payload.designPrompt, '杂志画报风，克制留白，强对比排版')
  // 验证 customCss 已净化并限定 .xhs-artboard
  assert.ok(record.payload.customCss.includes('.xhs-artboard .story-badge'))
  assert.doesNotMatch(record.payload.customCss, /(?:^|\n)body\s*\{/)
  // 第 1、2、3、4 页均已获得自由 HTML，第 5 页未崩溃而是回退为 ''
  assert.ok(record.payload.cards[0].html.includes('hero-band'))
  assert.ok(record.payload.cards[0].pageCss.includes('.xhs-artboard .hero-band'))
  assert.equal(record.payload.cards[4].html ?? '', '')
  // 第 2 页与第 3 页经过阶段 3 去重后拓扑不再相同
  const sig2 = computeDomTopologySignature(record.payload.cards[1].html)
  const sig3 = computeDomTopologySignature(record.payload.cards[2].html)
  assert.notEqual(sig2, sig3, '阶段 3 应将相邻同构页定向重设计为不同 DOM 拓扑')
})

test('无参考图计划时后续调用不带图片、按内容自由设计并追加警告', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const stage1 = {
    title: '无计划自由设计',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', layoutArchetype: 'hero', heading: '封面', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'compare', layoutArchetype: 'compare', heading: '对比', lines: ['以前 | 慢', '现在 | 快'], source: [b1.id] },
      { kind: 'steps', layoutArchetype: 'steps', heading: '步骤', lines: ['一步 | a', '二步 | b', '三步 | c'], source: [b2.id] },
      { kind: 'grid', layoutArchetype: 'grid', heading: '矩阵', lines: ['模块一 | 稳', '模块二 | 快'], source: [b2.id] },
      { kind: 'end', layoutArchetype: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  }
  const cardMarkupByPage = {
    1: '<xhs-card page="1"><div class="p1"><h1>封面</h1><p>最小版本</p></div></xhs-card>',
    2: '<xhs-card page="2"><section><table><tbody><tr><td>以前</td><td>现在</td></tr></tbody></table></section></xhs-card>',
    3: '<xhs-card page="3"><article><ol><li>一步</li><li>二步</li><li>三步</li></ol></article></xhs-card>',
    4: '<xhs-card page="4"><div class="p4"><h2>矩阵</h2><div><span>模块一</span><span>模块二</span></div></div></xhs-card>',
    5: '<xhs-card page="5"><footer class="p5"><h2>收尾</h2><p>先收藏</p></footer></xhs-card>',
  }
  const fake = makeFakeCtx(request => {
    if (request.messages[0].source?.task === 'derive-xhs') return JSON.stringify(stage1)
    const user = JSON.parse(request.messages[0].content[0].text)
    return cardMarkupByPage[user.targetCards[0].page]
  })
  const record = await generateDerivative(fake.ctx, store, {
    id: article.id,
    platform: 'xhs',
    referenceImages: ['data:image/png;base64,AA==', 'data:image/png;base64,BB=='],
  })
  assert.equal(fake.calls.length, 6)
  assert.ok(fake.calls[0].messages[0].content.some(part => part.type === 'image'))
  for (const call of fake.calls.slice(1)) {
    assert.equal(call.messages[0].content.some(part => part.type === 'image'), false)
    const user = JSON.parse(call.messages[0].content[0].text)
    assert.ok(user.targetCards.every(card => card.referenceImageIds.length === 0))
  }
  assert.ok(record.warnings.includes('参考图自动分配未完成，相关页面将按内容自由设计。'))
})

test('redesignXhsCard 局部写回只替换目标页、保留并发修改的其它页，并在 baseCardHash 冲突时返回 409', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const initialXhs = {
    title: '增长 1200 人实操',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '封面原题', lines: ['先做最小版本'], html: '<div class="c1"><h1>封面原题</h1></div>', source: [b1.id] },
      { kind: 'compare', heading: '第2页旧版', lines: ['以前 | 手动', '现在 | 自动'], html: '<div class="c2"><h2>第2页旧版</h2></div>', source: [b1.id] },
      { kind: 'steps', heading: '第3页原版', lines: ['第一步 | 验证'], html: '<div class="c3"><h2>第3页原版</h2></div>', source: [b2.id] },
      { kind: 'grid', heading: '第4页原版', lines: ['要点 | 保持原样'], html: '<div class="c4"><h2>第4页原版</h2></div>', source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  }

  const fakeInit = makeFakeCtx(initialXhs)
  await generateDerivative(fakeInit.ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })

  const beforeCard2 = (await store.read()).articles[0].derivatives.xhs.payload.cards[1]
  const baseHash2 = cardContentVersion(beforeCard2)

  // 1. 重设计第 2 页期间，用户并发修改了第 3 页 -> 第 2 页落盘后，第 3 页的用户修改完好保留！
  const fakeRedesign = makeFakeCtx(
    '<xhs-page-style page="2">.split-v2 { display: grid; grid-template-columns: 1fr 1fr; }</xhs-page-style><xhs-card page="2"><div class="split-v2"><h2>第2页新版双栏</h2><p>全新构图</p></div></xhs-card>',
  )
  fakeRedesign.setBeforeStream(async () => {
    await store.update(state => {
      const target = state.articles.find(a => a.id === article.id)
      target.derivatives.xhs.payload.cards[2].heading = '第3页并发手改标题'
      target.derivatives.xhs.payload.cards[2].html = '<div class="c3-edited"><h2>第3页并发手改标题</h2></div>'
    })
  })

  const updated = await redesignXhsCard(fakeRedesign.ctx, store, {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '改成左右双栏对比卡片',
    baseCardHash: baseHash2,
  })
  assert.ok(updated.payload.cards[1].html.includes('split-v2'))
  assert.ok(updated.payload.cards[1].pageCss.includes('.xhs-artboard .split-v2'))
  assert.equal(updated.payload.cards[2].heading, '第3页并发手改标题')
  assert.ok(updated.payload.cards[2].html.includes('c3-edited'))

  // 2. 用过期的 baseCardHash 再次重设计第 2 页 -> 409 code='card_conflict'
  await assert.rejects(
    () => redesignXhsCard(fakeRedesign.ctx, store, {
      id: article.id,
      cardIndex: 1,
      cardPrompt: '再换一种',
      baseCardHash: baseHash2,
    }),
    err => err.status === 409 && err.code === 'card_conflict',
  )
})

test('手动单页重设计复用批量精绘参考逻辑并修复深色文字对比度', async () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA=='
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const initialXhs = {
    title: '单页参考对齐测试',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '封面', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'compare', heading: '对比', lines: ['以前 | 手动', '现在 | 自动'], source: [b1.id] },
      { kind: 'steps', heading: '步骤', lines: ['第一步 | 验证', '第二步 | 收集', '第三步 | 固化'], source: [b2.id] },
      { kind: 'grid', heading: '矩阵', lines: ['模块一 | 清晰', '模块二 | 稳定'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  }
  const fakeInit = makeFakeCtx(initialXhs)
  await generateDerivative(fakeInit.ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })

  const longReferenceCss = [
    '.ref-dark { background: var(--xhs-dark); color: var(--xhs-ink); }',
    ...Array.from({ length: 45 }, (_, index) => `.filler-${index} { margin: ${index}px; padding: 20px; }`),
    '.cv2-tiles { display: grid; grid-template-columns: repeat(5, 1fr); }',
    '.cv2-box { width: 88px; height: 88px; }',
    '.cv2-list { display: flex; flex-direction: column; }',
  ].join('\n')
  assert.ok(longReferenceCss.length > 2000 && longReferenceCss.length < 4000)
  const fake = makeFakeCtx(`<xhs-page-style page="1">${longReferenceCss}</xhs-page-style><xhs-card page="1"><div class="ref-dark"><h1>参考图封面</h1><p>正文</p></div><div style="background:var(--xhs-dark)"><span>内联深色区</span></div></xhs-card>`)
  const updated = await redesignXhsCard(fake.ctx, store, {
    id: article.id,
    cardIndex: 0,
    cardPrompt: '参考这张图重新画',
    referenceImages: [tinyPng, tinyJpeg],
  })

  const request = fake.calls[0]
  assert.match(request.system, /阶段 2：分批自由 HTML\/CSS 精绘任务/)
  assert.match(request.system, /内联 SVG\/CSS/)
  assert.match(request.system, /单列纵向布局/)
  assert.match(request.system, /中性色|黑\/白\/灰/)
  assert.doesNotMatch(request.system, /禁止与整套卡片中任意其他页/)
  const parts = request.messages[0].content
  const labels = parts.filter(part => part.type === 'text').map(part => part.text)
  assert.ok(labels.includes('[参考图 ref-1]'))
  assert.ok(labels.includes('[参考图 ref-2]'))
  const user = JSON.parse(parts[0].text)
  assert.deepEqual(user.targetCards[0].referenceImageIds, ['ref-1', 'ref-2'])
  assert.equal(user.targetCards[0].kind, 'cover')
  assert.match(updated.payload.cards[0].pageCss, /\.ref-dark \*/)
  assert.match(updated.payload.cards[0].pageCss, /#FFFFFF\s*!important/)
  assert.match(updated.payload.cards[0].pageCss, /\[style\*="var\(--xhs-dark\)"\]/)
  assert.match(updated.payload.cards[0].pageCss, /\.cv2-tiles/)
  assert.match(updated.payload.cards[0].pageCss, /\.cv2-box/)
  assert.match(updated.payload.cards[0].pageCss, /\.cv2-list/)

  const excessiveCss = `${longReferenceCss}\n${Array.from({ length: 60 }, (_, index) => `.extra-${index} { margin: ${index}px; padding: 20px; }`).join('\n')}`
  assert.ok(excessiveCss.length > 4000)
  const retryFake = makeFakeCtx([
    `<xhs-page-style page="1">${excessiveCss}</xhs-page-style><xhs-card page="1"><div class="ref-dark"><h1>不应保存截断样式</h1></div></xhs-card>`,
    '<xhs-page-style page="1">.final-rules { display: flex; }</xhs-page-style><xhs-card page="1"><div class="final-rules"><h1>完整重试结果</h1></div></xhs-card>',
  ])
  const retried = await redesignXhsCard(retryFake.ctx, store, {
    id: article.id,
    cardIndex: 0,
    cardPrompt: '重新生成但保持样式完整',
  })
  assert.equal(retryFake.calls.length, 2, '超出 CSS 预算必须重试，不能保存静默截断的规则')
  assert.match(retried.payload.cards[0].html, /完整重试结果/)
  assert.match(retried.payload.cards[0].pageCss, /\.final-rules/)
})

test('单页重设计模型超时使用 240 秒预算并返回明确的 504 提示', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const initialXhs = {
    title: '单页超时测试',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '封面', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'compare', heading: '对比', lines: ['以前 | 手动', '现在 | 自动'], source: [b1.id] },
      { kind: 'steps', heading: '步骤', lines: ['第一步 | 验证', '第二步 | 收集', '第三步 | 固化'], source: [b2.id] },
      { kind: 'grid', heading: '矩阵', lines: ['模块一 | 清晰', '模块二 | 稳定'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], source: [] },
    ],
  }
  const fake = makeFakeCtx(initialXhs)
  await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })

  const originalTimeout = AbortSignal.timeout
  const timeoutMs = []
  try {
    AbortSignal.timeout = ms => {
      timeoutMs.push(ms)
      return AbortSignal.abort()
    }
    fake.ctx.get('llm').prepareCall = () => ({
      config: {},
      async *stream({ signal }) {
        signal?.throwIfAborted()
      },
    })
    await assert.rejects(
      () => redesignXhsCard(fake.ctx, store, { id: article.id, cardIndex: 1 }),
      err => {
        assert.equal(err.status, 504)
        assert.match(err.message, /240 秒/)
        assert.match(err.message, /响应更快|重试/)
        return true
      },
    )
  } finally {
    AbortSignal.timeout = originalTimeout
  }
  assert.deepEqual(timeoutMs, [240_000])
})

test('阶段 3 整套拓扑去重：检出跨页同构（第 2 页与第 4 页重复）并在修复撞车第 3 页时二次复检重设计', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const stage1Markup = `<xhs-meta>
{
  "deckStyle": "tech",
  "tweaks": { "preset": "claude" },
  "title": "跨页拓扑去重测试",
  "body": "${'这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2)}",
  "tags": ["实操复盘", "最小版本", "个人经验"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "editorial-hero", "heading": "增长 1200 人复盘", "lines": ["先做最小版本"], "source": ["${b1.id}"] },
    { "kind": "compare", "layoutArchetype": "table-compare", "heading": "旧做法与新做法", "lines": ["以前 | 手动折腾", "现在 | 一键出稿"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "timeline-steps", "heading": "三步跑通流程", "lines": ["第一步 | 先做最小版本", "第二步 | 收集真实反馈", "第三步 | 固化模板"], "source": ["${b2.id}"] },
    { "kind": "grid", "layoutArchetype": "quad-bento", "heading": "四个核心亮点", "lines": ["亮点一 | 结构稳定", "亮点二 | 配色正交"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "dark-finale", "heading": "点个收藏", "lines": ["欢迎评论区交流"], "source": [] }
  ]
}
</xhs-meta>`

  // 拓扑 A 用于第 2 页和第 4 页（非相邻！中间隔着拓扑 B 的第 3 页）
  const topoA = '<section><header><h2>对比标题</h2></header><ul><li>项一</li><li>项二</li></ul></section>'
  const topoB = '<article><h2>流程步骤</h2><ol><li>步骤1</li><li>步骤2</li><li>步骤3</li></ol></article>'
  const topoC = '<div class="metrics-wrap"><h2>四宫格矩阵</h2><table><tbody><tr><td>亮点一</td><td>结构稳定</td></tr></tbody></table></div>'

  const pageHtml = {
    1: '<xhs-card page="1"><div class="hero"><h1>增长 1200 人复盘</h1><p>先做最小版本</p></div></xhs-card>',
    2: `<xhs-card page="2">${topoA}</xhs-card>`,
    3: `<xhs-card page="3">${topoB}</xhs-card>`,
    4: `<xhs-card page="4">${topoA}</xhs-card>`,
    5: '<xhs-card page="5"><div class="finale"><h2>点个收藏</h2><p>欢迎评论区交流</p></div></xhs-card>',
  }
  // 第一次修复第 4 页时，故意返回与第 3 页同构的 topoB -> 复检应发现与第 3 页冲突，再次触发定向重设计，第二次返回全新的 topoC
  const repairReplies = [`<xhs-card page="4">${topoB}</xhs-card>`, `<xhs-card page="4">${topoC}</xhs-card>`]
  const fake = makeFakeCtx(request => {
    const task = request.messages[0].source?.task
    if (task === 'derive-xhs') return stage1Markup
    if (task === 'derive-xhs-cards') {
      const user = JSON.parse(request.messages[0].content[0].text)
      return pageHtml[user.targetCards[0].page]
    }
    return repairReplies.shift() ?? ''
  })

  const record = await generateDerivative(fake.ctx, store, {
    id: article.id,
    platform: 'xhs',
  })

  // 阶段 1 (1) + 阶段 2 五页并行 (5) + 阶段 3 两次去重修复 (2) = 8 次调用
  assert.equal(fake.calls.length, 8)
  const dedupCalls = fake.calls.filter(c => c.messages[0].source?.task === 'derive-xhs-card')
  assert.equal(dedupCalls.length, 2)
  assert.match(dedupCalls[0].system, /第 4 页与第 2 页/)
  assert.match(dedupCalls[1].system, /第 4 页与第 3 页/)

  const sig2 = computeDomTopologySignature(record.payload.cards[1].html)
  const sig3 = computeDomTopologySignature(record.payload.cards[2].html)
  const sig4 = computeDomTopologySignature(record.payload.cards[3].html)
  assert.equal(new Set([sig2, sig3, sig4]).size, 3, '第 2、3、4 页的最终 DOM 拓扑应全部互不相同')
})

test('extractJson 遇到 <xhs-meta> 后紧跟 <xhs-style> 时不被 CSS 花括号干扰，且渐进式流式生成逐张落盘回调', async () => {
  const withTrailingCss = `<xhs-meta>
{"title": "两个 "Agent" 协作", "body": "第一行
第二行", "tags": ["a", "b", "c"], "cards": []}
</xhs-meta>
<xhs-style>
.kicker { color: var(--xhs-accent); }
</xhs-style>`
  const extracted = extractJson(withTrailingCss)
  assert.ok(extracted, 'extractJson 应忽略紧随其后的 <xhs-style> 花括号')
  assert.equal(extracted.title, '两个 "Agent" 协作')

  // 验证渐进式逐张回调（progressive: true）：每闭合一张 <xhs-card> 就触发一次 onProgress 并实时写入 store
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const stage1 = `<xhs-meta>
{
  "deckStyle": "tech",
  "tweaks": { "preset": "claude" },
  "title": "流式逐张渲染测试",
  "body": "${'这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2)}",
  "tags": ["实操复盘", "最小版本", "个人经验"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "hero", "heading": "封面", "lines": ["先做最小版本"], "source": ["${b1.id}"] },
    { "kind": "compare", "layoutArchetype": "cmp", "heading": "对比", "lines": ["以前 | 慢", "现在 | 快"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "steps", "heading": "步骤", "lines": ["一步 | a", "二步 | b", "三步 | c"], "source": ["${b2.id}"] },
    { "kind": "grid", "layoutArchetype": "grid", "heading": "矩阵", "lines": ["模块一 | 稳", "模块二 | 快"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "end", "heading": "收尾", "lines": ["先收藏"], "source": [] }
  ]
}
</xhs-meta>`

  // 每页独立并发精绘：每完成一张立即回调落盘
  const pageMarkup = {
    1: '<xhs-card page="1"><div class="p1"><h1>封面</h1></div></xhs-card>',
    2: '<xhs-card page="2"><section><table><tbody><tr><td>对比</td></tr></tbody></table></section></xhs-card>',
    3: '<xhs-card page="3"><article><ol><li>步骤1</li></ol></article></xhs-card>',
    4: '<xhs-card page="4"><div class="grid"><div>模块一</div><div>模块二</div></div></xhs-card>',
    5: '<xhs-card page="5"><div class="end"><h2>收尾</h2></div></xhs-card>',
  }
  const llm = {
    prepareCall() {
      return {
        config: {},
        async *stream({ messages }) {
          const task = messages[0].source?.task
          if (task === 'derive-xhs') {
            yield { type: 'text-delta', text: stage1 }
          } else {
            const user = JSON.parse(messages[0].content[0].text)
            const page = user.targetCards[0].page
            yield { type: 'text-delta', text: pageMarkup[page] }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = { get: name => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }[name] ?? null) }

  const snapshots = []
  await generateDerivative(ctx, store, {
    id: article.id,
    platform: 'xhs',
    progressive: true,
    onProgress: async progress => {
      const current = (await store.read()).articles.find(a => a.id === article.id)
      const htmlReadyCount = (current?.derivatives?.xhs?.payload?.cards || []).filter(c => Boolean(c.html)).length
      snapshots.push({
        stage: progress.stage,
        completed: progress.completedCards?.length ?? 0,
        activeCount: progress.activeCardIndices?.length ?? 0,
        htmlReadyCount,
      })
    },
  })

  // 应能观察到中间态（已完成 1、2、3、4、5 张逐步增长，而不是 0 直接跳到 5）
  const designingSteps = snapshots.filter(s => s.stage === 'designing').map(s => s.completed)
  assert.ok(designingSteps.includes(0), '阶段 1 完成后应立刻上报 0/5 骨架态')
  assert.ok(snapshots.some(s => s.stage === 'designing' && s.activeCount === 1 && s.completed === 0), '先用一张内页定调')
  assert.ok(designingSteps.includes(1), '第 1 张闭合后应立刻上报 1/5')
  assert.ok(designingSteps.includes(2), '第 2 张闭合后应立刻上报 2/5')
  assert.ok(designingSteps.includes(5), '全部完成后应上报 5/5')
})

test('DSH 参考图先保存为附件，再以 attachment 图片块调用模型', async () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const attachment = {
    attachmentId: 'sha256:reference-image',
    mediaType: 'image/png',
    bytes: 68,
    width: 1,
    height: 1,
  }
  const saved = []
  const seen = []
  let messages
  const attachments = {
    async saveImage(input) {
      saved.push(input)
      return attachment
    },
  }
  const llm = {
    async listModels() {
      return [{ id: 'm', inputModalities: ['text', 'image'] }]
    },
    prepareCall() {
      return {
        config: {},
        async *stream({ messages: incomingMessages }) {
          messages = incomingMessages
          for (const part of messages[0].content) {
            if (part.type === 'image') seen.push(part.attachment.attachmentId)
          }
          yield { type: 'text-delta', text: 'ok' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const services = { llm, attachments, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const ctx = { get: name => services[name] ?? null }

  assert.equal(await callModel(ctx, { system: 'sys', user: 'usr', images: [{ id: 'ref-1', dataUrl: tinyPng }], task: 'vision-test' }), 'ok')
  assert.deepEqual(seen, [attachment.attachmentId])
  assert.equal(messages[0].content[1].type, 'text')
  assert.equal(messages[0].content[1].text, '[参考图 ref-1]')
  assert.equal(messages[0].content[2].type, 'image')
  assert.equal(messages[0].content[2].attachment.attachmentId, attachment.attachmentId)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].mediaType, 'image/png')
  assert.ok(saved[0].data instanceof Uint8Array)
  assert.equal(Buffer.from(saved[0].data).toString('base64'), tinyPng.split(',')[1])
})

test('小红书整套生成与单页重设计支持上传参考图，且纯文本模型自动降级并给出提示', async () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const stage1 = `<xhs-meta>
{
  "deckStyle": "tech",
  "tweaks": { "preset": "claude" },
  "title": "参考图风格测试",
  "body": "${'这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2)}",
  "tags": ["实操复盘", "最小版本", "个人经验"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "hero", "heading": "封面", "lines": ["先做最小版本"], "source": ["${b1.id}"] },
    { "kind": "compare", "layoutArchetype": "cmp", "heading": "对比", "lines": ["以前 | 慢", "现在 | 快"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "steps", "heading": "步骤", "lines": ["一步 | a", "二步 | b", "三步 | c"], "source": ["${b2.id}"] },
    { "kind": "grid", "layoutArchetype": "grid", "heading": "矩阵", "lines": ["模块一 | 稳", "模块二 | 快"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "end", "heading": "收尾", "lines": ["先收藏"], "source": [] }
  ],
  "referencePlan": {
    "images": [
      { "id": "ref-1", "role": "cover", "reason": "大标题封面" },
      { "id": "ref-2", "role": "style", "reason": "统一细线网格" }
    ],
    "sharedImageIds": ["ref-2"],
    "pages": [{ "page": 1, "imageIds": ["ref-1"] }]
  }
}
</xhs-meta>`
  const pageReplies = {
    1: '<xhs-card page="1"><div class="p1"><h1>封面</h1></div></xhs-card>',
    2: '<xhs-card page="2"><section><table><tbody><tr><td>对比</td></tr></tbody></table></section></xhs-card>',
    3: '<xhs-card page="3"><article><ol><li>步骤1</li></ol></article></xhs-card>',
    4: '<xhs-card page="4"><div class="grid"><div>模块一</div><div>模块二</div></div></xhs-card>',
    5: '<xhs-card page="5"><div class="end"><h2>收尾</h2></div></xhs-card>',
  }
  const singleRedesign = '<xhs-card page="2"><section class="ref-card"><h2>模仿参考图后的第 2 页</h2></section></xhs-card>'

  const makeModalCtx = (inputModalities) => {
    const captured = []
    let listModelsCount = 0
    const llm = {
      async listModels() {
        listModelsCount++
        return [{ id: 'm', name: 'M', inputModalities }]
      },
      prepareCall() {
        return {
          config: {},
          async *stream({ system, messages }) {
            captured.push({ system, content: messages[0].content, task: messages[0].source?.task })
            const task = messages[0].source?.task
            let text = ''
            if (task === 'derive-xhs') text = stage1
            else if (task === 'derive-xhs-cards') {
              const user = JSON.parse(messages[0].content[0].text)
              text = pageReplies[user.targetCards[0].page]
            } else {
              text = singleRedesign
            }
            yield { type: 'text-delta', text }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    }
    return {
      captured,
      getListModelsCount: () => listModelsCount,
      ctx: { get: name => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }[name] ?? null) },
    }
  }

  // 1) 支持识图的模型：整套生成 + 单页重设计都应带上 image 内容块，且整套生成只探测 1 次 listModels
  const vision = makeModalCtx(['text', 'image'])
  const rec = await generateDerivative(vision.ctx, store, {
    id: article.id,
    platform: 'xhs',
    referenceImages: [tinyPng, tinyPng],
  })
  assert.equal(vision.captured.length, 6)
  assert.equal(vision.getListModelsCount(), 1, '整套生成应复用一次视觉能力探测，避免并发重复调用 listModels')
  assert.ok(vision.captured.every(call => call.content.some(p => p.type === 'image' && p.mediaType === 'image/png')))
  assert.equal(vision.captured[0].content[1].text, '[参考图 ref-1]')
  assert.equal(vision.captured[0].content[3].text, '[参考图 ref-2]')
  assert.deepEqual(rec.payload.referencePlan, {
    images: [
      { id: 'ref-1', role: 'cover', reason: '大标题封面' },
      { id: 'ref-2', role: 'style', reason: '统一细线网格' },
    ],
    sharedImageIds: ['ref-2'],
    pages: [{ page: 1, imageIds: ['ref-1'] }],
  })
  assert.equal(JSON.stringify(rec.payload).includes('data:image'), false)
  assert.match(vision.captured[0].system, /视觉参考图/)
  assert.match(vision.captured[1].system, /视觉参考图/)
  assert.ok(!rec.warnings.some(w => /不支持识图/.test(w)))

  const redesigned = await redesignXhsCard(vision.ctx, store, {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '模仿参考图构图',
    referenceImages: [tinyPng, tinyPng],
  })
  assert.equal(vision.captured.length, 7)
  assert.equal(vision.captured[6].content.filter(part => part.type === 'image' && part.mediaType === 'image/png').length, 2)
  assert.match(vision.captured[6].system, /视觉参考图/)
  assert.ok(redesigned.payload.cards[1].html.includes('ref-card'))

  // 2) 纯文本模型（inputModalities: ['text']）：自动去掉图片块，不报错，并在 warnings 中提示降级
  const textOnly = makeModalCtx(['text'])
  const fallbackRec = await generateDerivative(textOnly.ctx, store, {
    id: article.id,
    platform: 'xhs',
    confirmOverwrite: true,
    referenceImages: [tinyPng],
  })
  assert.ok(textOnly.captured.every(call => !call.content.some(p => p.type === 'image')))
  assert.ok(fallbackRec.warnings.some(w => /未声明支持识图|不支持识图/.test(w)))

  const fallbackRedesign = await redesignXhsCard(textOnly.ctx, store, {
    id: article.id,
    cardIndex: 1,
    referenceImages: [tinyPng],
  })
  assert.ok(!textOnly.captured.at(-1).content.some(p => p.type === 'image'))
  assert.ok(fallbackRedesign.warnings.some(w => /未声明支持识图|不支持识图/.test(w)))

  // 嵌套在 <xhs-card> 内部的 <xhs-page-style> 应被完整剥离，不把原始 CSS 文本渲染到卡片正文里
  const sanitizedNested = sanitizeXhsCardHtml('<xhs-page-style page="2">.p2-vs { display: grid; }</xhs-page-style><div class="p2-vs"><h2>正文标题</h2></div>')
  assert.ok(!sanitizedNested.includes('.p2-vs {'), '不应把嵌套 <xhs-page-style> 里的 CSS 文本残留在卡片 HTML 中')
  assert.ok(sanitizedNested.includes('正文标题'))

  // 开头残留的裸 CSS 文本（模型忘记加标签时）也应被安全剥离
  const sanitizedBareCss = sanitizeXhsCardHtml('.xhs-artboard .p2-duel { display:grid; gap:12px; } .p2-side { border:1px solid var(--xhs-line); } <div class="p2-duel"><h2>对比正文</h2></div>')
  assert.ok(!sanitizedBareCss.includes('.p2-duel {'), '不应把裸 CSS 文本渲染到卡片中')
  assert.ok(sanitizedBareCss.includes('对比正文'))
})

test('单页重设计遇到未闭合截断的 <xhs-card> 时自动重试，绝不把 <xhs-page-style> 源码当成正文渲染', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const initialDeck = JSON.stringify({
    title: '单页截断防护测试',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: '封面', lines: ['先做最小版本'], html: '<div class="c1"><h1>封面</h1></div>', source: [b1.id] },
      { kind: 'compare', heading: '对比', lines: ['以前 | 慢', '现在 | 快'], html: '<div class="c2"><h2>旧对比</h2></div>', source: [b1.id] },
      { kind: 'steps', heading: '步骤', lines: ['一步 | a', '二步 | b', '三步 | c'], html: '<div class="c3"><ol><li>步骤</li></ol></div>', source: [b2.id] },
      { kind: 'grid', heading: '矩阵', lines: ['模块一 | 稳', '模块二 | 快'], html: '<div class="c4"><table><tr><td>矩阵</td></tr></table></div>', source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['先收藏'], html: '<div class="c5"><h2>收尾</h2></div>', source: [] },
    ],
  })

  // 第 1 次单页重设计故意模拟 maxTokens 截断：有完整的 <xhs-page-style> 但 <xhs-card> 半途截断缺少 </xhs-card>
  const truncatedReply = `<xhs-page-style page="2">
.p2-duel { display:grid; grid-template-columns:1fr 84px 1fr; }
</xhs-page-style>
<xhs-card page="2" kind="compare">
  <div class="cd-header"><h2>我以前是人肉翻译机</h2></div>
  <div class="p2-duel"><div class="p2-side">以前：来回搬运`

  // 第 2 次自动重试返回完整闭合标签
  const cleanReply = `<xhs-page-style page="2">
.p2-duel { display:grid; grid-template-columns:1fr 84px 1fr; }
</xhs-page-style>
<xhs-card page="2" kind="compare">
  <div class="cd-header"><h2>我以前是人肉翻译机</h2></div>
  <div class="p2-duel"><div class="p2-side">以前：来回搬运</div><div class="p2-vs">VS</div><div class="p2-side">现在：同房间协作</div></div>
</xhs-card>`

  const fake = makeFakeCtx([initialDeck, truncatedReply, cleanReply])
  await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs' })
  const res = await redesignXhsCard(fake.ctx, store, { id: article.id, cardIndex: 1, cardPrompt: '左右对战对比' })

  // 1 次整套 + 2 次单页调用（第 1 次截断被拒并自动重试）
  assert.equal(fake.calls.length, 3)
  assert.match(fake.calls[2].messages[0].content[0].text, /截断|完整闭合/)
  const card2 = res.payload.cards[1]
  assert.ok(!card2.html.includes('.p2-duel {'), '卡片 HTML 中绝不能混入 CSS 源码')
  assert.ok(card2.html.includes('同房间协作'), '应采用第 2 次完整重试后的 HTML')
  assert.ok(card2.pageCss.includes('.xhs-artboard .p2-duel'), '应正确提取单页 pageCss')
})

test('小红书性能优化：阶段 2 并发池提速、按页切片 blocks、稳定 system 前缀缓存、附件去重与阶段 3 并行去重', async () => {
  const longArticle = [
    '# 性能基准长文',
    '## 第一章 缘起',
    '第一段讲增长 1,200 人的关键转折点。' + '甲'.repeat(800),
    '## 第二章 架构',
    '第二段讲三步架构改造方案。' + '乙'.repeat(800),
    '## 第三章 数据',
    '第三段讲导出耗时缩短 80% 的实测结果。' + '丙'.repeat(800),
    '## 第四章 复盘',
    '第四段讲团队协作避坑清单。' + '丁'.repeat(800),
  ].join('\n\n')
  const { store, article } = setupStore(longArticle)
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [h1, b1, h2, b2, h3, b3, h4, b4] = article.blocks

  const stage1 = `<xhs-meta>
{
  "deckStyle": "tech",
  "tweaks": { "preset": "claude" },
  "title": "并发加速测试",
  "body": "${'这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做并发渲染和上下文切片优化时的真实实测数据。'.repeat(2)}",
  "tags": ["性能优化", "实操复盘", "工程实践"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "hero", "heading": "并发提速实测", "lines": ["增长 1200 人"], "source": ["${b1.id}"] },
    { "kind": "compare", "layoutArchetype": "cmp", "heading": "改造前后对比", "lines": ["以前 | 串行慢", "现在 | 并行快"], "source": ["${b2.id}"] },
    { "kind": "steps", "layoutArchetype": "steps", "heading": "三步落地", "lines": ["一 | 拆页", "二 | 并发", "三 | 切片"], "source": ["${b2.id}"] },
    { "kind": "metrics", "layoutArchetype": "kpi", "heading": "耗时缩短 80%", "lines": ["80% | 耗时下降 | 实测提升", "5x | 并发度 | 显著提速"], "source": ["${b3.id}"] },
    { "kind": "grid", "layoutArchetype": "bento", "heading": "避坑清单", "lines": ["防限流 | 并发上限", "防重复 | 并行去重"], "source": ["${b4.id}"] },
    { "kind": "end", "layoutArchetype": "end", "heading": "收藏备用", "lines": ["评论区交流"], "source": [] }
  ],
  "referencePlan": {
    "images": [
      { "id": "ref-1", "role": "style", "reason": "全局统一网格风格" }
    ],
    "sharedImageIds": ["ref-1"],
    "pages": []
  }
}
</xhs-meta>`

  // 让第 3、4 页与第 2 页同构，验证阶段 3 并发修复两页
  const dupHtml = '<section><header><h2>同构页</h2></header><ul><li>项一</li><li>项二</li></ul></section>'
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

  let activeStage2 = 0
  let peakStage2 = 0
  let activeDedup = 0
  let peakDedup = 0
  let saveImageCalls = 0
  const stage2Systems = []
  const stage2Samples = new Map()
  const stage2BlockCounts = new Map()

  const attachments = {
    async saveImage() {
      saveImageCalls++
      return { attachmentId: `att-${saveImageCalls}`, mediaType: 'image/png', bytes: 68 }
    },
  }
  const llm = {
    async listModels() {
      return [{ id: 'm', inputModalities: ['text', 'image'] }]
    },
    prepareCall() {
      return {
        config: {},
        async *stream({ system, messages }) {
          const task = messages[0].source?.task
          if (task === 'derive-xhs') {
            yield { type: 'text-delta', text: stage1 }
          } else if (task === 'derive-xhs-cards') {
            activeStage2++
            peakStage2 = Math.max(peakStage2, activeStage2)
            stage2Systems.push(system)
            const user = JSON.parse(messages[0].content[0].text)
            const page = user.targetCards[0].page
            stage2Samples.set(page, user.styleSamples || [])
            stage2BlockCounts.set(page, user.blocks.map(b => b.id))
            await new Promise(r => setTimeout(r, 90))
            activeStage2--
            const htmlMap = {
              1: '<xhs-card page="1"><div class="hero"><h1>并发提速实测</h1></div></xhs-card>',
              2: `<xhs-card page="2">${dupHtml}</xhs-card>`,
              3: `<xhs-card page="3">${dupHtml}</xhs-card>`,
              4: `<xhs-card page="4">${dupHtml}</xhs-card>`,
              5: '<xhs-card page="5"><div class="bento"><h2>避坑清单</h2><blockquote>独立拓扑</blockquote></div></xhs-card>',
              6: '<xhs-card page="6"><footer class="end"><h2>收藏备用</h2></footer></xhs-card>',
            }
            yield { type: 'text-delta', text: htmlMap[page] }
          } else if (task === 'derive-xhs-card') {
            activeDedup++
            peakDedup = Math.max(peakDedup, activeDedup)
            const user = JSON.parse(messages[0].content[0].text)
            await new Promise(r => setTimeout(r, 35))
            activeDedup--
            const fixMap = {
              3: '<xhs-card page="3"><article><h2>三步落地</h2><ol><li>一</li><li>二</li></ol></article></xhs-card>',
              4: '<xhs-card page="4"><div class="kpi"><h2>耗时缩短 80%</h2><table><tbody><tr><td>80%</td></tr></tbody></table></div></xhs-card>',
            }
            yield { type: 'text-delta', text: fixMap[user.page] }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const services = { llm, attachments, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const ctx = { get: name => services[name] ?? null }

  const record = await generateDerivative(ctx, store, {
    id: article.id,
    platform: 'xhs',
    concurrency: 4,
    referenceImages: [tinyPng],
  })

  assert.equal(stage2Samples.keys().next().value, 2)
  for (const [page, samples] of stage2Samples) {
    if (page !== 2) assert.ok(samples.some(sample => sample.page === 2))
  }
  // 1. 阶段 2 真正并发执行且遵守并发上限 4
  assert.equal(peakStage2, 4, `阶段 2 峰值并发应为 4（实际 ${peakStage2}）`)
  // 2. 阶段 3 将第 3、4 两页同构冲突在一轮内并发修复
  assert.equal(peakDedup, 2, `阶段 3 应并发修复 2 页冲突（实际峰值 ${peakDedup}）`)
  // 3. 所有阶段 2 调用共享完全一致的 system prompt，最大化 KV Prefix Cache 命中
  assert.equal(new Set(stage2Systems).size, 1, '同套卡片的阶段 2 调用应共享完全相同的 system prompt')
  // 4. 按页切片 blocks：只带来源段落及紧邻标题，不重复发送整篇长文
  assert.deepEqual(stage2BlockCounts.get(1), [h1.id, b1.id])
  assert.deepEqual(stage2BlockCounts.get(2), [h2.id, b2.id])
  assert.deepEqual(stage2BlockCounts.get(4), [h3.id, b3.id])
  assert.deepEqual(stage2BlockCounts.get(5), [h4.id, b4.id])
  assert.ok(stage2BlockCounts.get(6).length <= 1, 'end 尾页不应携带整篇母稿 blocks')
  // 5. 共享参考图整套只上传一次附件
  assert.equal(saveImageCalls, 1, `相同参考图应只上传 1 次附件（实际 ${saveImageCalls}）`)
  // 6. 最终内页拓扑全部互不相同
  const innerSigs = record.payload.cards.slice(1, 5).map(c => computeDomTopologySignature(c.html))
  assert.equal(new Set(innerSigs).size, 4, '最终 4 个内页应全部拥有互不相同的 DOM 拓扑')
})

test('小红书多版本历史：存量单槽位兼容迁移、风格标签推断、失败不污染、切换/删除回退与 12 套容量上限', async () => {
  const { store, article } = setupStore()
  const [b1, b2] = article.blocks
  const makeDeck = (title, extra = {}) => ({
    title,
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: [
      { kind: 'cover', heading: title.slice(0, 12), lines: ['先做最小版本'], html: `<div class="c1"><h1>${title}</h1></div>`, source: [b1.id] },
      { kind: 'quote', heading: '核心方法', lines: ['第一段核心结论，增长 1,200 人。'], html: '<div class="c2"><blockquote>金句</blockquote></div>', source: [b1.id] },
      { kind: 'list', heading: '执行步骤', lines: ['先做最小版本', '再收集真实反馈'], html: '<div class="c3"><ul><li>步骤</li></ul></div>', source: [b2.id] },
      { kind: 'compare', heading: '前后对比', lines: ['旧方式 | 慢', '新方式 | 快'], html: '<div class="c4"><table><tr><td>对比</td></tr></table></div>', source: [b2.id] },
      { kind: 'end', heading: '点个收藏', lines: ['欢迎评论区交流'], html: '<div class="c5"><p>收尾</p></div>', source: [] },
    ],
    ...extra,
  })

  // 1. 模拟升级前的存量单槽位稿件（仅有 derivatives.xhs，无 xhsRuns）
  article.derivatives = {
    xhs: {
      platform: 'xhs',
      variant: null,
      sourceHash: articleSourceHash(article),
      createdAt: '2026-11-20T10:00:00.000Z',
      editedAt: '2026-11-20T10:05:00.000Z',
      payload: makeDeck('存量手改山岳版', { designPrompt: '瑞士山岳海报，复古山岳铁路风格' }),
      warnings: [],
    },
  }
  await store.update(state => { state.articles.push(article); state.currentId = article.id })

  const beforeRuns = xhsRunsView((await store.read()).articles[0])
  assert.equal(beforeRuns.length, 1)
  assert.equal(beforeRuns[0].active, true)
  assert.equal(beforeRuns[0].styleId, 'alpine')
  assert.equal(beforeRuns[0].styleLabel, '瑞士山岳海报')

  // 2. Stage 1 失败时绝不污染已有版本
  const brokenFake = makeFakeCtx(['不是合法输出', '依旧不是合法输出'])
  await assert.rejects(
    () => generateDerivative(brokenFake.ctx, store, { id: article.id, platform: 'xhs', designPrompt: '手账备课本风' }),
    err => err.status === 502,
  )
  const afterFail = (await store.read()).articles[0]
  assert.equal(xhsRunsView(afterFail).length, 1)
  assert.equal(afterFail.derivatives.xhs.payload.title, '存量手改山岳版')

  // 3. 成功生成第 2 套（手账风）与第 3 套（自定义提示词）-> 自动保留存量第 1 套
  const okFake = makeFakeCtx([
    makeDeck('红笔手账版'),
    makeDeck('自定义建筑画册版'),
  ])
  const run2 = await generateDerivative(okFake.ctx, store, {
    id: article.id,
    platform: 'xhs',
    designPrompt: '手账备课本风：笔记线条质感、圈画重点批注',
    stagedHtml: false,
  })
  assert.equal(run2.styleId, 'notebook')
  assert.equal(run2.styleLabel, '红笔手账备课本')

  const run3 = await generateDerivative(okFake.ctx, store, {
    id: article.id,
    platform: 'xhs',
    designPrompt: '极简黑白日式建筑画册',
    stagedHtml: false,
  })
  assert.equal(run3.styleId, 'custom')
  assert.match(run3.styleLabel, /自定义 · 极简黑白日式建筑画册/)

  const threeRuns = xhsRunsView((await store.read()).articles[0])
  assert.equal(threeRuns.length, 3)
  assert.equal(threeRuns[0].payload.title, '存量手改山岳版')
  assert.equal(threeRuns[2].active, true)

  // 4. 切换回第 1 套并手改 -> 仅更新第 1 套，不影响第 2/3 套
  await selectXhsRun(store, { id: article.id, runId: threeRuns[0].id })
  await updateDerivative(store, {
    id: article.id,
    platform: 'xhs',
    payload: { ...threeRuns[0].payload, title: '山岳版二次精修' },
  })
  const afterSelectEdit = xhsRunsView((await store.read()).articles[0])
  assert.equal(afterSelectEdit[0].active, true)
  assert.equal(afterSelectEdit[0].payload.title, '山岳版二次精修')
  assert.equal(afterSelectEdit[1].payload.title, '红笔手账版')

  // 5. 删除非激活版本（第 2 套）不改变当前激活；删除当前激活版本（第 1 套）自动回退到最新剩余（第 3 套）
  const delInactive = await deleteXhsRun(store, { id: article.id, runId: afterSelectEdit[1].id })
  assert.equal(delInactive.remainingCount, 2)
  assert.equal(delInactive.activeRunId, afterSelectEdit[0].id)

  const delActive = await deleteXhsRun(store, { id: article.id, runId: afterSelectEdit[0].id })
  assert.equal(delActive.remainingCount, 1)
  assert.equal(delActive.activeRunId, run3.id)

  // 6. 容量上限 12 套：连加 12 套后总计维持 12 套，且优先保留手改过的版本
  await updateDerivative(store, {
    id: article.id,
    platform: 'xhs',
    payload: { ...run3.payload, title: '手改保留钉子户' },
  })
  for (let i = 1; i <= 12; i++) {
    await applyXhsDerivative(store, {
      id: article.id,
      payload: makeDeck(`批量版本${i}`),
    })
  }
  const cappedRuns = xhsRunsView((await store.read()).articles[0])
  assert.equal(cappedRuns.length, 12)
  assert.ok(cappedRuns.some(r => r.payload.title === '手改保留钉子户'), '超出上限淘汰时应优先保留手改版本')
  assert.equal(cappedRuns.at(-1).payload.title, '批量版本12')
  assert.equal(cappedRuns.at(-1).active, true)

  // 7. 删除至空时彻底清除 derivatives.xhs 与 xhsRuns
  for (const r of [...cappedRuns]) {
    await deleteXhsRun(store, { id: article.id, runId: r.id })
  }
  const cleared = (await store.read()).articles[0]
  assert.equal(cleared.derivatives?.xhs, undefined)
  assert.equal(cleared.xhsRuns, undefined)
  assert.deepEqual(xhsRunsView(cleared), [])
})

test('补绘缺失页带同套样式参考，拒绝覆盖成稿和跨版本写入', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const fake = makeFakeCtx({
    title: '自由模式补绘测试',
    artDirection: { continuity:'松烟宋体，页脚与左边距保持一致' },
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和最小可用版本验证时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '最小版本', '个人经验'],
    cards: ['cover', 'list', 'steps', 'grid', 'end'].map((kind, i) => ({
      kind, heading: '手记' + i, lines: i === 0 ? [] : ['以前 | 手动', '现在 | 自动', '结果 | 省心'],
      source: [article.blocks[0].id],
      ...(i < 2 ? {} : { html: '<div class="landscape"><h2>远山</h2></div>', pageCss: '.landscape {color: green;}' }),
    })),
  })
  await generateDerivative(fake.ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })
  const record = (await store.read()).articles[0].derivatives.xhs
  const options = { id: article.id, runId: record.id, repairOnly: true, cardIndex: 0, baseCardHash: cardContentVersion(record.payload.cards[0]) }
  const repair = makeFakeCtx('<xhs-card page="1"><div class="repaired"><h1>封面</h1></div></xhs-card>')
  await assert.rejects(redesignXhsCard(repair.ctx, store, { ...options, runId: 'wrong' }), { code: 'card_conflict' })
  await assert.rejects(redesignXhsCard(repair.ctx, store, { ...options, cardIndex: 2, baseCardHash: cardContentVersion(record.payload.cards[2]) }), { code: 'card_conflict' })
  assert.equal(repair.calls.length, 0)
  const updated = await redesignXhsCard(repair.ctx, store, options)
  assert.match(JSON.stringify(repair.calls), /styleSamples/)
  assert.match(updated.payload.cards[0].html, /repaired/)
  assert.deepEqual(updated.payload.cards.slice(1), record.payload.cards.slice(1))
  assert.match(updated.warnings.join(''), /第 2 页精绘未完成/)
  const redraw = makeFakeCtx('<xhs-card page="3"><main><h1>重做内页</h1></main></xhs-card>')
  await redesignXhsCard(redraw.ctx, store, { id:article.id, runId:updated.id, cardIndex:2, styleReferenceIndex:3 })
  const request = JSON.parse(redraw.calls[0].messages[0].content[0].text)
  assert.equal(request.styleSamples[0].page,4)
  assert.equal(request.styleSamples[0].preferred,true)
  assert.match(JSON.stringify(redraw.calls), /松烟宋体，页脚与左边距保持一致/)
  assert.match(JSON.stringify(redraw.calls), /landscape/)
  assert.match(JSON.stringify(redraw.calls), /styleSamples/)

})

test('SVG 文字保留排版属性并过滤事件，区分裸文字、插画和有效文案', async () => {
  const { missingXhsSvgCopy } = await import('../src/derive-shared.js')
  const html = sanitizeXhsCardHtml('<svg><text x="20" y="80" text-anchor="middle" font-size="58" onclick="bad()"><tspan dy="12">山水</tspan></text></svg>')
  assert.equal(html, '<svg><text x="20" y="80" text-anchor="middle" font-size="58"><tspan dy="12">山水</tspan></text></svg>')
  assert.equal(missingXhsSvgCopy(html), false)
  assert.equal(missingXhsSvgCopy('<div><svg><g>山水</g></svg></div>'), true)
  assert.equal(missingXhsSvgCopy('<svg><path /></svg>'), true)
  assert.equal(missingXhsSvgCopy('<h1>山水</h1><svg><path /></svg>'), false)
})

test('自由精绘优先完整内页，长插图保留页脚，用户指定样本优先', () => {
  const full = '<header>本期</header><main><h1>定调</h1><svg>' + 'M0 0'.repeat(500) + '</svg></main><footer>02 / 08</footer>'
  const deck = ['cover','list','grid','list','steps'].map((kind,i)=>({kind,html:i<2 ? full : '<p>短页面</p>'}))
  const samples = siblingStyleSamples(deck,4)
  assert.equal(samples[0].page,2)
  assert.match(samples[0].structure,/<footer>/)
  assert.ok(samples[0].structure.length<=1600)
  assert.equal(siblingStyleSamples(deck,4,2)[0].page,3)
})

test('单页重设计：支持 11000+ 字符的复杂 SVG 网点卡片且失败时给出具体原因诊断', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const initialXhs = {
    title: '网点重设计测试',
    body: '这是一段符合一百字要求的测试小红书正文内容，重点记录我们在做公众号拆解和双色网点实验性设计时的真实心得体会。'.repeat(2),
    tags: ['实操复盘', '视觉设计', '小红书'],
    cards: [
      { kind: 'cover', heading: '封面', lines: ['先做最小版本'], source: [b1.id] },
      { kind: 'list', heading: '步骤', lines: ['一步', '二步'], source: [b2.id] },
      { kind: 'quote', heading: '金句', lines: ['用最苛刻的眼光重做'], source: [b1.id] },
      { kind: 'steps', heading: '流程', lines: ['一', '二', '三'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['收藏备用'], source: [] },
    ],
  }
  await generateDerivative(makeFakeCtx(initialXhs).ctx, store, { id: article.id, platform: 'xhs', stagedHtml: false })

  // 1. 超过旧 9000 字符上限但 <= 16000 的复杂 Risograph SVG 卡片不应再被误判截断而拒绝
  const richHalftoneHtml = `<xhs-card page="3" kind="quote"><div class="riso-wrap"><svg viewBox="0 0 1000 800"><defs><pattern id="p1" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="3" fill="var(--xhs-accent)" /></pattern></defs><rect width="1000" height="800" fill="url(#p1)" />${'<circle cx="10" cy="10" r="2" fill="var(--xhs-accent)" />'.repeat(170)}</svg><main><h1>我没写设计文档</h1><p>用你最苛刻挑剔的眼光重做这个布局</p></main></div></xhs-card>`
  assert.ok(richHalftoneHtml.length > 9500 && richHalftoneHtml.length < 15000)
  const okFake = makeFakeCtx(richHalftoneHtml)
  const updated = await redesignXhsCard(okFake.ctx, store, { id: article.id, cardIndex: 2, cardPrompt: '强化双色网点层次' })
  assert.equal(okFake.calls.length, 1)
  assert.ok(updated.payload.cards[2].html.includes('<pattern id="p1"'))
  assert.ok(updated.payload.cards[2].html.includes('fill="url(#p1)"'))

  // 2. 两轮都截断未闭合时，报错应明确带出「输出截断未闭合」而非笼统提示
  const truncFake = makeFakeCtx([
    '<xhs-card page="3" kind="quote"><div><h1>半截输出',
    '<xhs-card page="3" kind="quote"><div><h1>二次依然半截',
  ])
  await assert.rejects(
    () => redesignXhsCard(truncFake.ctx, store, { id: article.id, cardIndex: 2, cardPrompt: '再试一次' }),
    err => err.status === 502 && err.message.includes('输出截断未闭合'),
  )
  assert.equal(truncFake.calls.length, 2)
  assert.match(truncFake.calls[1].messages[0].content[0].text, /pattern/)
})

test('Task 14: 个人模板阶段 1 独立通道不占用 6000 字用户输入、继承 sharedCss 与双强调色、且本次覆盖不篡改快照', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks
  const chosen = {
    id: 'xpt_8f43ab12',
    name: '青绿山水 · 横卷',
    revision: 2,
    spec: {
      deckStyle: 'editorial',
      tweaks: {
        preset: 'emerald',
        surface: '#F6FAF8',
        cardBg: '#FFFFFF',
        ink: '#10231F',
        accent: '#127C64',
        accent2: '#C84B36',
        radius: 4,
        font: 'serif',
        decor: 'none',
        endMood: 'light',
      },
      palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
      type: { title: { family: 'Songti SC, serif', size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
      grid: { left: 68, width: 944, header: true, folio: 'top-right' },
      sharedCss: '.xhs-artboard .scroll-rule { border-top: 1px solid var(--xhs-accent-line); }',
      layouts: [
        { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.2] }] },
        { role: 'interior', pattern: 'steps-river', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }] },
        { role: 'end', pattern: 'end-boat', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }] },
      ],
      motifs: [{ name: '远山与归舟', variation: '近浓远淡', evidence: [1, 8], confidence: 'high' }],
      rhythm: '开篇见山，末页归舟',
    },
  }

  // 1. 满 6000 字补充要求完整透传，模板规范走独立 templateSpec 通道而不拼入 designPrompt
  const maxPrompt = '暖'.repeat(6000)
  const built = buildDerivePrompt({
    article,
    platform: 'xhs',
    blocks: article.blocks,
    mode: 'personal',
    templateSnapshot: chosen,
    designPrompt: maxPrompt,
  })
  const parsedUser = JSON.parse(built.user)
  assert.equal(parsedUser.designPrompt, maxPrompt)
  assert.ok(parsedUser.templateSpec, '模板规范应通过独立 templateSpec 通道传入')
  assert.equal(parsedUser.templateSpec.palette.accent, '#C84B36')
  assert.match(built.system, /个人模板/)

  // 2. 6001 字明确拒绝，不静默截断
  assert.throws(
    () => buildDerivePrompt({
      article,
      platform: 'xhs',
      blocks: article.blocks,
      mode: 'personal',
      templateSnapshot: chosen,
      designPrompt: '暖'.repeat(6001),
    }),
    err => err.status === 400 && err.code === 'prompt_too_long',
  )

  // 3. 无覆盖指令时保留模板双强调色 accent2=#C84B36、继承 sharedCss 且防止模型篡改快照
  const stage1NoOverride = {
    deckStyle: 'editorial',
    title: '读书笔记整理',
    body: '这是一段超过一百个字符的正常小红书测试正文，用于验证个人模板默认主题双强调色与共享样式继承以及快照防篡改保护机制。'.repeat(2),
    tags: ['读书笔记', '效率', '复盘'],
    tweaks: { preset: 'bold', accent: '#E11D48' }, // 无用户覆盖指令时，模型不得擅自改写模板默认色
    templateSnapshot: { id: 'xpt_deadbeef', name: '伪造模板', revision: 99, spec: { layouts: [] } },
    cards: [
      { kind: 'cover', heading: '封面', lines: ['看点'], source: [b1.id] },
      { kind: 'list', heading: '要点', lines: ['一', '二'], source: [b1.id] },
      { kind: 'steps', heading: '步骤', lines: ['第一步', '第二步', '第三步'], source: [b2.id] },
      { kind: 'grid', heading: '矩阵', lines: ['项一', '项二'], source: [b2.id] },
      { kind: 'end', heading: '收尾', lines: ['评论交流'], source: [] },
    ],
  }
  const run = await generateDerivative(makeFakeCtx(stage1NoOverride).ctx, store, {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateSnapshot: chosen,
    designPrompt: '',
    stagedHtml: false,
  })
  assert.equal(run.payload.tweaks.accent, '#127C64')
  assert.equal(run.payload.tweaks.accent2, '#C84B36')
  assert.equal(run.payload.tweaks.ink, '#10231F')
  assert.equal(run.payload.templateSnapshot.id, chosen.id)
  assert.match(run.payload.customCss || '', /\.scroll-rule/)

  // 4. 有本次覆盖指令（如“这次用暖色落日”）时允许模型局部覆盖色板并记录 templateOverrides，仅作用于本次
  const stage1WarmOverride = {
    ...stage1NoOverride,
    title: '暖色落日版',
    tweaks: { surface: '#FBF4EC', accent: '#C85A32', accent2: '#D97706' },
  }
  const warmRun = await generateDerivative(makeFakeCtx(stage1WarmOverride).ctx, store, {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateSnapshot: chosen,
    designPrompt: '这次改用暖色落日配色',
    stagedHtml: false,
  })
  assert.equal(warmRun.payload.tweaks.surface, '#FBF4EC')
  assert.equal(warmRun.payload.tweaks.accent, '#C85A32')
  assert.equal(warmRun.payload.tweaks.accent2, '#D97706')
  assert.equal(warmRun.payload.tweaks.font, 'serif', '未覆盖字段继续继承模板')
  assert.ok(warmRun.payload.templateOverrides?.includes('accent'))
  // 快照本身不可变，仍保留原始青绿规范
  assert.equal(warmRun.payload.templateSnapshot.spec.tweaks.accent, '#127C64')
})

test('Task 15: 个人模板激活时动态替换默认 22-26px 字号规则为 30px、按页注入兼容构图/样板、种子页失败仍可铺开', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const templateSnapshot = {
    id: 'xpt_8f43ab12',
    name: '青绿山水 · 横卷',
    revision: 2,
    spec: {
      deckStyle: 'editorial',
      tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
      palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
      type: { title: { family: 'Songti SC, serif', size: 68, weight: 700 }, body: { size: 30, weight: 400 } },
      grid: { left: 68, width: 944, header: true, folio: 'top-right' },
      layouts: [
        { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.2] }] },
        { role: 'interior', pattern: 'text-only', requiresImage: false, capacity: 200, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }] },
        { role: 'interior', pattern: 'with-shot', requiresImage: true, capacity: 200, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'image', box: [0.06, 0.28, 0.88, 0.34] }] },
        { role: 'end', pattern: 'end-boat', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }] },
      ],
      exemplars: [
        { role: 'interior', pattern: 'text-only', requiresImage: false, capacity: 200, skeletonHtml: '<main class="cd-main"><h1>{{heading}}</h1><p>{{item}}</p></main>' },
        { role: 'interior', pattern: 'with-shot', requiresImage: true, capacity: 200, skeletonHtml: '<main class="cd-main"><h1>{{heading}}</h1><div class="cd-slot" data-xhs-slot="image"></div></main>' },
      ],
      motifs: [{ name: '远山与归舟', variation: '近浓远淡', evidence: [1, 8], confidence: 'high' }],
      rhythm: '开篇见山，末页归舟',
    },
  }

  const stage1 = `<xhs-meta>
{
  "deckStyle": "editorial",
  "title": "读书笔记整理",
  "body": "${'这是一段超过一百个字符的正常小红书测试正文内容，验证个人模板 30px 正文字号规则与兼容构图按页注入以及种子页失败后其余页继续铺开。'.repeat(2)}",
  "tags": ["读书笔记", "效率", "整理"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "cover-hero", "heading": "读书笔记", "lines": ["一周整理"], "source": ["${b1.id}"] },
    { "kind": "list", "layoutArchetype": "text-only", "heading": "无图页一", "lines": ["摘录原话", "归类主题"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "with-shot", "heading": "截图步骤", "lines": ["一步截图", "二步归类", "三步复读"], "imageUrl": "https://img.example.com/shot.png", "source": ["${b2.id}"] },
    { "kind": "grid", "layoutArchetype": "text-only", "heading": "无图页二", "lines": ["要点一", "要点二"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "end-boat", "heading": "周末重读", "lines": ["哪一条值得再读"], "source": [] }
  ]
}
</xhs-meta>`

  const stage2Calls = []
  const llm = {
    async listModels() { return [{ id: 'm', inputModalities: ['text'] }] },
    prepareCall() {
      return {
        config: {},
        async *stream({ system, messages }) {
          const task = messages[0].source?.task
          const text = messages[0].content[0].text
          if (task === 'derive-xhs') {
            yield { type: 'text-delta', text: stage1 }
          } else {
            const parsed = JSON.parse(text)
            const page = parsed.targetCards?.[0]?.page ?? parsed.page
            stage2Calls.push({ task, page, system, user: parsed })
            // 故意让种子页（第 2 页）在阶段 2 与重试都失败，验证其余页仍可依据模板 spec 铺开且不把失败页当样本
            if (page === 2) {
              yield { type: 'text-delta', text: 'invalid output without html' }
            } else {
              yield { type: 'text-delta', text: `<xhs-card page="${page}"><main class="cd-main"><h1>第${page}页</h1><p>内容${page}</p></main></xhs-card>` }
            }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = { get: name => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }[name] ?? null) }

  const run = await generateDerivative(ctx, store, {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateSnapshot,
    stagedHtml: true,
    concurrency: 2,
  })

  // 1. 种子页先执行（第 2 页为首个普通内页）
  assert.equal(stage2Calls[0].page, 2)
  // 2. 动态字号规则生效：包含 30px，且不再出现冲突的“正文 22–26px”
  for (const call of stage2Calls) {
    assert.match(call.system, /30px/)
    assert.doesNotMatch(call.system, /正文\s*22(?:px)?[–-]26px/)
  }
  // 3. 无图内页（第 4 页）绝不选中 requiresImage=true 的构图/样板；带图内页（第 3 页）可选中
  const page4Call = stage2Calls.find(c => c.page === 4 && c.task === 'derive-xhs-cards')
  assert.ok(page4Call?.user?.templatePageGuide)
  assert.ok(page4Call.user.templatePageGuide.layouts.every(l => !l.requiresImage))
  assert.ok(page4Call.user.templatePageGuide.exemplars.every(e => !e.requiresImage))
  assert.ok(!(page4Call.user.styleSamples || []).some(s => s.page === 2), '失败种子页不应进入 siblingStyleSamples')

  const page3Call = stage2Calls.find(c => c.page === 3 && c.task === 'derive-xhs-cards')
  assert.ok(page3Call?.user?.templatePageGuide?.layouts.some(l => l.pattern === 'with-shot'))

  // 4. 种子页失败后其余 4 页仍成功生成
  assert.equal(run.payload.cards.filter(c => Boolean(c.html)).length, 4)
})

test('Task 16: 个人模板阶段 3 豁免有意重复（不触发通用 Bento 重绘），删模板后仍可凭冻结快照单页重做并清 visualMatch', async () => {
  const { store, article } = setupStore()
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const [b1, b2] = article.blocks

  const tplHtml = '<header class="cd-header"><span>栏目</span></header><main class="cd-main"><h1>标题</h1><ol><li>要点</li></ol></main>'
  const templateSnapshot = {
    id: 'xpt_8f43ab12',
    name: '青绿山水',
    revision: 2,
    spec: {
      deckStyle: 'editorial',
      tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
      palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
      type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
      layouts: [
        { role: 'interior', pattern: 'steps-river', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] },
      ],
      exemplars: [
        { role: 'interior', pattern: 'steps-river', skeletonHtml: '<header class="cd-header"><span>{{badge}}</span></header><main class="cd-main"><h1>{{heading}}</h1><ol><li>{{item}}</li></ol></main>' },
      ],
    },
  }

  const stage1 = `<xhs-meta>
{
  "deckStyle": "editorial",
  "title": "有意重复豁免",
  "body": "${'这是一段超过一百个字符的正常小红书测试正文，用于验证个人模板内页有意沿用模板拓扑时，阶段 3 不会将其强行重绘成通用 Bento 或表格布局。'.repeat(2)}",
  "tags": ["测试", "个人模板", "去重豁免"],
  "cards": [
    { "kind": "cover", "layoutArchetype": "cover-hero", "heading": "封面", "lines": ["看点"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "steps-river", "heading": "第一步", "lines": ["一", "二", "三"], "source": ["${b1.id}"] },
    { "kind": "steps", "layoutArchetype": "steps-river", "heading": "第二步", "lines": ["一", "二", "三"], "source": ["${b2.id}"] },
    { "kind": "list", "layoutArchetype": "steps-river", "heading": "第三步", "lines": ["一", "二"], "source": ["${b2.id}"] },
    { "kind": "end", "layoutArchetype": "end-boat", "heading": "收尾", "lines": ["互动"], "source": [] }
  ]
}
</xhs-meta>`

  let dedupCalls = 0
  const llm = {
    async listModels() { return [{ id: 'm', inputModalities: ['text'] }] },
    prepareCall() {
      return {
        config: {},
        async *stream({ messages }) {
          const task = messages[0].source?.task
          if (task === 'derive-xhs') {
            yield { type: 'text-delta', text: stage1 }
          } else if (task === 'derive-xhs-cards') {
            const u = JSON.parse(messages[0].content[0].text)
            const p = u.targetCards[0].page
            yield { type: 'text-delta', text: `<xhs-card page="${p}">${tplHtml}</xhs-card>` }
          } else {
            dedupCalls += 1
            yield { type: 'text-delta', text: `<xhs-card page="2">${tplHtml}</xhs-card>` }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = { get: name => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }[name] ?? null) }

  const run = await generateDerivative(ctx, store, {
    id: article.id,
    platform: 'xhs',
    mode: 'personal',
    templateSnapshot,
    stagedHtml: true,
    concurrency: 2,
  })
  assert.equal(dedupCalls, 0, '命中个人模板拓扑的有意复用不应触发阶段 3 通用重绘请求')
  assert.equal(run.warnings.some(w => /雷同|拓扑较为单一/.test(w)), false)

  // 给第 2 页和第 3 页写入 visualMatch，然后单页重做第 2 页（无需任何模板目录存在！）
  await store.update(s => {
    const cur = s.articles.find(a => a.id === article.id)
    cur.derivatives.xhs.payload.cards[1].visualMatch = { titleSize: 64, bodySize: 30 }
    cur.derivatives.xhs.payload.cards[2].visualMatch = { titleSize: 64, bodySize: 30 }
  })

  const redrawFake = makeFakeCtx('<xhs-card page="2"><main class="cd-main"><h1>重做后的第一步</h1><p>保留个人模板风格</p></main></xhs-card>')
  const redrawn = await redesignXhsCard(redrawFake.ctx, store, {
    id: article.id,
    cardIndex: 1,
    cardPrompt: '把标题加大并多留白',
  })
  assert.equal(redrawn.payload.cards[1].visualMatch, undefined, '被重绘页应清除旧 visualMatch')
  assert.deepEqual(redrawn.payload.cards[2].visualMatch, { titleSize: 64, bodySize: 30 }, '其他页 visualMatch 应保留')
  assert.equal(redrawn.payload.templateSnapshot.id, templateSnapshot.id, '单页重做应完整保留 templateSnapshot')
  assert.doesNotMatch(redrawFake.calls[0].system, /整套卡片中任意其他页.*绝不能重样|Bento/)
  assert.match(redrawFake.calls[0].messages[0].content[0].text, /templatePageGuide/)
})

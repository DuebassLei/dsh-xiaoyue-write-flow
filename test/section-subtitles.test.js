import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle, toMarkdown, undo } from '../src/article.js'
import { route } from '../src/host.js'
import { detectionText, renderWechatHtml } from '../src/layout.js'
import { Pipeline } from '../src/pipeline.js'
import {
  applyH2Subtitles,
  buildSectionSubtitlePrompt,
  extractH2Sections,
  extractSubtitleMap,
  formatH2WithSubtitle,
  normalizeSectionSubtitle,
  parseH2Block,
  summarizeH2Subtitles,
} from '../src/section-subtitles.js'
import { Store } from '../src/store.js'
import { renderWriterSkill } from '../src/writing-style.js'

function mockContext(reply) {
  const calls = []
  const llm = {
    prepareCall: async () => ({
      config: {},
      async *stream({ system, messages }) {
        const userText = messages[0].content[0].text
        calls.push({ system, userText })
        yield { type: 'text-delta', text: reply({ system, userText }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-1' }) } }
  return { ctx: { get: name => services[name] }, calls }
}

test('parseH2Block 与 normalizeSectionSubtitle：解析、清洗并过滤固定 PART 占位词', () => {
  assert.deepEqual(parseH2Block('## 模型开始主动向应用借流量'), { title: '模型开始主动向应用借流量', subtitle: '' })
  assert.deepEqual(parseH2Block('## 模型开始主动向应用借流量 | LAUNCH · DISTRIBUTION'), {
    title: '模型开始主动向应用借流量',
    subtitle: 'LAUNCH · DISTRIBUTION',
  })
  assert.equal(parseH2Block('### 三级标题'), null)
  assert.equal(parseH2Block('# 一级标题'), null)
  assert.equal(parseH2Block('## 第一行\n第二行'), null)

  assert.equal(normalizeSectionSubtitle('launch / distribution'), 'LAUNCH · DISTRIBUTION')
  assert.equal(normalizeSectionSubtitle('  `Cost | Creative Iteration` '), 'COST · CREATIVE ITERATION')
  assert.equal(normalizeSectionSubtitle('PART 01'), '')
  assert.equal(normalizeSectionSubtitle('Section 2 · Workflow'), 'WORKFLOW')
  assert.equal(normalizeSectionSubtitle('中文 · Platform & Creator Ecosystem'), 'PLATFORM & CREATOR ECOSYSTEM')
  assert.equal(formatH2WithSubtitle('## 原标题 | OLD SUB', 'cost / creative iteration'), '## 原标题 | COST · CREATIVE ITERATION')
})

test('extractH2Sections 与 applyH2Subtitles：按节提取正文摘录、只改二级标题并可撤销', () => {
  const md = [
    '# AI 视频新格局',
    '',
    '开头导语段落。',
    '',
    '## 模型开始主动向应用借流量',
    '',
    '这一节聊的是模型厂商发布节奏变化，以及分发渠道的重新洗牌。',
    '',
    '## MAGI-2 把成本打下来，成了新的「人民的视频模型」 | OLD TAG',
    '',
    '价格降到十分之一之后，创作者终于敢高频试错迭代了。',
    '',
    '### 这里是三级标题，不该被改动',
    '',
    '结尾收束。',
  ].join('\n')

  const article = createArticle({ markdown: md })
  assert.deepEqual(summarizeH2Subtitles(article.blocks), { total: 2, withSubtitle: 1, missing: 1 })

  const sections = extractH2Sections(article)
  assert.equal(sections.length, 2)
  assert.equal(sections[0].title, '模型开始主动向应用借流量')
  assert.match(sections[0].excerpt, /分发渠道/)
  assert.equal(sections[1].subtitle, 'OLD TAG')
  assert.match(sections[1].excerpt, /高频试错迭代/)

  const prompt = buildSectionSubtitlePrompt(article, sections)
  assert.match(prompt, /## \[1\] 模型开始主动向应用借流量/)
  assert.match(prompt, /## \[2\] MAGI-2 把成本打下来/)

  const map = extractSubtitleMap({
    items: [
      { index: 1, subtitle: 'launch / distribution' },
      { index: 2, subtitle: 'Cost · Creative Iteration' },
    ],
  }, sections)
  const res = applyH2Subtitles(article, map, sections)
  assert.deepEqual(res, { total: 2, matched: 2, updated: 2 })
  assert.equal(article.blocks[1].text, '## 模型开始主动向应用借流量 | LAUNCH · DISTRIBUTION')
  assert.equal(article.blocks[3].text, '## MAGI-2 把成本打下来，成了新的「人民的视频模型」 | COST · CREATIVE ITERATION')
  assert.equal(article.blocks[5].text, '### 这里是三级标题，不该被改动')
  assert.deepEqual(summarizeH2Subtitles(article.blocks), { total: 2, withSubtitle: 2, missing: 0 })
})

test('Pipeline.sectionSubtitles：一键生成英文副标题，排版生效、朱雀纯文本剥离且支持撤销', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-subtitles-pipeline-'))
  try {
    const store = new Store(dir)
    const originalMd = [
      '# 实测整本《西游记》编译',
      '',
      '## 一上来就分叉：把整本《西游记》「编译」一遍，到底在干嘛',
      '',
      '系统先把整本原著按回拆解，抽成人物关系与事件图谱。',
      '',
      '## 还没开始提问，它先替吴承恩抓出了 4 处前后矛盾',
      '',
      '建完索引之后，不用人工提问就自动发现了四处设定冲突。',
    ].join('\n')
    const article = createArticle({ markdown: originalMd })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })

    const { ctx, calls } = mockContext(() => JSON.stringify({
      items: [
        { index: 1, subtitle: 'COMPILE · KNOWLEDGE GRAPH' },
        { index: 2, subtitle: 'CONSISTENCY · PLOT HOLES' },
      ],
    }))
    const pipeline = new Pipeline({ ctx, store })
    await pipeline.sectionSubtitles(article.id)

    assert.equal(calls.length, 1)
    assert.match(calls[0].userText, /把整本《西游记》「编译」一遍/)

    const updated = (await store.read()).articles[0]
    assert.equal(updated.blocks[0].text, '## 一上来就分叉：把整本《西游记》「编译」一遍，到底在干嘛 | COMPILE · KNOWLEDGE GRAPH')
    assert.equal(updated.blocks[2].text, '## 还没开始提问，它先替吴承恩抓出了 4 处前后矛盾 | CONSISTENCY · PLOT HOLES')
    assert.match(updated.notice.text, /已为 2\/2 个小节生成英文副标题/)

    // 排版验证：neo 和 std 都渲染出动态英文副标题，不再显示兜底 PART 01
    const { html: neoHtml } = await renderWechatHtml(toMarkdown(updated), { style: 'neo', theme: 'orange' })
    assert.match(neoHtml, /COMPILE · KNOWLEDGE GRAPH/)
    assert.match(neoHtml, /CONSISTENCY · PLOT HOLES/)
    assert.doesNotMatch(neoHtml, />PART 01</)

    const { html: stdHtml } = await renderWechatHtml(toMarkdown(updated), { style: 'std', theme: 'blue' })
    assert.match(stdHtml, /COMPILE · KNOWLEDGE GRAPH/)
    assert.match(stdHtml, /CONSISTENCY · PLOT HOLES/)

    // 朱雀检测文本自动剥离 `| ENGLISH · KEYWORDS`
    const plain = await detectionText(toMarkdown(updated))
    assert.doesNotMatch(plain, /COMPILE · KNOWLEDGE GRAPH/)
    assert.doesNotMatch(plain, /CONSISTENCY · PLOT HOLES/)
    assert.match(plain, /把整本《西游记》「编译」一遍/)

    // 撤销一次回到原始标题
    assert.equal(undo(updated), '生成小节英文副标题')
    assert.equal(updated.blocks[0].text, '## 一上来就分叉：把整本《西游记》「编译」一遍，到底在干嘛')
    assert.equal(updated.blocks[2].text, '## 还没开始提问，它先替吴承恩抓出了 4 处前后矛盾')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('出稿提示词与个人写作风格模板均包含二级标题英文副标题契约', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-subtitles-draft-'))
  try {
    const store = new Store(dir)
    const article = createArticle({ topic: '测试主题', material: '测试素材' })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    const { ctx, calls } = mockContext(({ system }) => {
      if (system.includes('5 个候选标题')) {
        return JSON.stringify({
          titles: [{ text: '测试标题', hook: 'D' }],
          summary: '测试摘要',
          recommendationReason: '具体',
        })
      }
      return '# 测试标题\n\n## 第一节 | WORKFLOW · SETUP\n\n正文内容。'
    })
    const pipeline = new Pipeline({ ctx, store })
    await pipeline.draft(article.id)
    assert.match(calls[0].system, /## 小标题 \| 英文关键词/)

    const writerMd = renderWriterSkill({ name: '测试风格', summary: '口语化', voice: ['自然'] })
    assert.match(writerMd, /## 小标题 \| 英文关键词/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('route headings/subtitles：校验二级标题存在性、暴露统计并触发 pipeline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-subtitles-route-'))
  try {
    const store = new Store(dir)
    const withH2 = createArticle({ markdown: '# 有分节\n\n## 第一节\n\n正文\n\n## 第二节 | COST · ITERATION\n\n正文' })
    const noH2 = createArticle({ markdown: '# 无分节\n\n只有正文段落。' })
    await store.update(state => {
      state.articles.push(withH2, noH2)
      state.currentId = withH2.id
    })
    const calls = []
    const deps = {
      ctx: { get: () => null },
      store,
      pipeline: {
        job: () => null,
        sectionSubtitles: id => calls.push(id),
      },
    }
    const callRoute = async (path, payload) => {
      const req = {
        url: `/dsh-xiaoyue-write-flow/${path}`,
        method: payload ? 'POST' : 'GET',
        async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
      }
      let body
      const res = {
        statusCode: 0,
        headers: {},
        setHeader(name, value) { this.headers[name] = value },
        end(value) { body = this.headers['content-type']?.startsWith('application/json') ? JSON.parse(value) : value },
      }
      try {
        await route(deps, req, res)
      } catch (err) {
        res.statusCode = err.status || 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: err.message }))
      }
      return { status: res.statusCode, body }
    }

    const stateRes = await callRoute('state')
    assert.equal(stateRes.status, 200)
    assert.deepEqual(stateRes.body.current.sectionSubtitles, { total: 2, withSubtitle: 1, missing: 1 })

    const noH2Res = await callRoute('headings/subtitles', { id: noH2.id })
    assert.equal(noH2Res.status, 400)
    assert.match(noH2Res.body.error, /还没有二级标题/)
    assert.equal(calls.length, 0)

    const okRes = await callRoute('headings/subtitles', { id: withH2.id })
    assert.equal(okRes.status, 200)
    assert.deepEqual(calls, [withH2.id])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

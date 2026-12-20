import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTestRoot } from './helpers/workspace.js'
import { cleanMarkdown, extractJson, listModels, loadSkill, modelInfo, setModelOverride } from '../src/ai.js'
import { applyOps, blockKind, createArticle, fixGroups, fixPlan, isCheckable, revisionChanges, snapshot, splitMarkdown, toMarkdown, undo } from '../src/article.js'
import { checkBanner, detectionText, renderLayout } from '../src/layout.js'
import { bannerGuide, normalizeSpec } from '../src/banner.js'
import { applyReport, markBlocks, parseReportSegments, pdfToText, reportOverall } from '../src/report.js'
import { Pipeline } from '../src/pipeline.js'
import { readInlineImage, saveInlineImage } from '../src/inline-assets.js'
import { Store } from '../src/store.js'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'
import { DEFAULT_ENDPOINT, detect, mapSegments } from '../src/zhuque.js'

const MD = `---
slug: demo
---

# 标题在这里

第一段，写得足够长，才会参加检测，所以这里多写几个字凑够二十个字。

## 小节

\`\`\`bash
echo one

echo two
\`\`\`

第二段同样要够长，朱雀按片段打分，太短的段落不参加质检流程。

- 列表一
- 列表二
`

test('改稿对比：对齐增删后的段落，按次显示标题和正文，撤销后移除该次改动', () => {
  const article = createArticle({ markdown: '# 旧标题\n\n原段落\n\n删掉我\n\n保留段落' })
  snapshot(article, '改正文')
  applyOps(article, [
    { op: 'insert_after', block: 0, text: '新开头' },
    { op: 'rewrite', block: 1, text: '改后段落' },
    { op: 'delete', block: 2 },
  ])
  snapshot(article, '换标题')
  article.title = '新标题'
  const [latest, earlier] = revisionChanges(article)
  assert.deepEqual(latest.rows, [{ kind: 'title', before: { text: '旧标题' }, after: { text: '新标题' } }])
  assert.deepEqual(earlier.rows, [
    { kind: 'insert', before: null, after: { text: '新开头', number: 1 } },
    { kind: 'rewrite', before: { text: '原段落', number: 1 }, after: { text: '改后段落', number: 2 } },
    { kind: 'delete', before: { text: '删掉我', number: 2 }, after: null },
  ])
  undo(article)
  assert.deepEqual(revisionChanges(article), [earlier])
})

test('切分：front matter、标题单独取出，代码块里的空行不切', () => {
  const { front, title, blocks } = splitMarkdown(MD)
  assert.match(front, /slug: demo/)
  assert.equal(title, '标题在这里')
  assert.equal(blocks.length, 5)
  assert.equal(blockKind(blocks[2]), 'code')
  assert.match(blocks[2], /echo one\n\necho two/)
  assert.deepEqual(blocks.map(blockKind), ['para', 'heading', 'code', 'para', 'list'])
})

test('切分再拼回去，内容不丢', () => {
  const article = createArticle({ markdown: MD })
  assert.equal(toMarkdown(article).trim(), MD.trim())
})

test('只有成段的文字参加质检', () => {
  const { blocks } = splitMarkdown(MD)
  assert.deepEqual(blocks.map(isCheckable), [true, false, false, true, false])
})

test('applyOps：只动点名的段，段号指修改前的位置，越界和未知操作丢弃', () => {
  const article = createArticle({ markdown: MD })
  const before = article.blocks.map(b => b.text)
  const { receipts, changed } = applyOps(article, [
    { op: 'delete', block: 2 },
    { op: 'rewrite', block: 4, text: '改过的第二段' },
    { op: 'rewrite', block: 99, text: '越界' },
    { op: 'drop_table', block: 1 },
    { op: 'title', text: '新标题' },
  ])
  assert.deepEqual(changed, [4])
  assert.equal(receipts.length, 3)
  assert.equal(article.title, '新标题')
  assert.deepEqual(article.blocks.map(b => b.text), [before[0], before[2], '改过的第二段', before[4]])
})

test('撤销回到改动前', () => {
  const article = createArticle({ markdown: MD })
  const before = toMarkdown(article)
  snapshot(article, '测试')
  applyOps(article, [{ op: 'rewrite', block: 1, text: '变了' }, { op: 'title', text: '也变了' }])
  assert.notEqual(toMarkdown(article), before)
  assert.equal(undo(article), '测试')
  assert.equal(toMarkdown(article), before)
  assert.equal(undo(article), null)
})

test('extractJson 容忍代码块和前后说明', () => {
  assert.deepEqual(extractJson('好的：\n```json\n{"a":1}\n```\n完毕'), { a: 1 })
  assert.deepEqual(extractJson('结果是 {"ops":[{"op":"delete","block":1}]} 就这些'), { ops: [{ op: 'delete', block: 1 }] })
  assert.equal(extractJson('没有 JSON'), null)
  assert.equal(cleanMarkdown('```markdown\n# 标题\n\n正文\n```'), '# 标题\n\n正文')
})

test('四份 skill 都能读到，front matter 已去掉', async () => {
  for (const name of ['writer', 'headline', 'humanizer', 'zhuque', 'banner']) {
    const text = await loadSkill(name)
    assert.ok(text.length > 500, name)
    assert.ok(!text.startsWith('---'), name)
  }
  await assert.rejects(loadSkill('../package'))
})

test('loadSkill 去除 LF 和 CRLF front matter，也支持文件末尾结束标记', async t => {
  const dir = createTestRoot()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const newline of ['\n', '\r\n']) {
    for (const body of ['', `${newline}正文内容${newline}`]) {
      writeFileSync(join(dir, 'writer.md'), `---${newline}name: writer${newline}---${body}`)
      assert.equal(await loadSkill('writer', dir), body.trim())
    }
  }
})

test('打包的 PDF 引擎无需 Chrome 或 pdftotext 即可提取文字', async () => {
  const buffer = readFileSync(new URL('./fixtures/report.pdf', import.meta.url))
  const { extractText, getDocumentProxy } = await import('../dist/unpdf.mjs')
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  try {
    const { text } = await extractText(pdf, { mergePages: true })
    assert.match(text, /AIGC 0\.93 fragment one/)
  } finally {
    await pdf.destroy()
  }
})

test('朱雀结果落到段落：标红、通过、噪声带和「越改越差」', () => {
  const article = createArticle({ markdown: MD })
  const first = markBlocks(article, { overall: { human: 60, suspect: 40, ai: null }, segments: [{ block: 1, score: 0.93 }, { block: 3, score: 1 }, { block: 9, score: 0.9 }, { block: 4, score: 0.2 }] })
  assert.deepEqual(first, { flagged: 1, passed: 1, unmatched: 0, overall: { human: 60, suspect: 40, ai: null } })
  assert.equal(article.blocks[0].check.status, 'flag')
  assert.equal(article.blocks[0].check.level, 'suspect')
  assert.equal(article.blocks[2].check, null, '代码块不参加质检')
  assert.equal(article.blocks[3].check.status, 'pass')
  assert.equal(article.zhuque.round, 1)

  article.blocks[0].prev = article.blocks[0].text
  article.blocks[0].check = { status: 'fixed', score: 0.93, round: 1, fixes: 1 }
  markBlocks(article, { segments: [{ block: 1, score: 0.99 }] })
  assert.equal(article.blocks[0].check.worse, true)
  assert.equal(article.blocks[0].check.level, 'ai')
  assert.equal(article.blocks[0].check.fixes, 1)
  assert.equal(article.zhuque.round, 2)
})

test('朱雀第二轮留下上一轮摘要，数出修好的段', () => {
  const article = createArticle({ markdown: MD })
  const first = markBlocks(article, { overall: { human: 52, suspect: 40, ai: 8 }, segments: [{ block: 1, score: 0.93 }, { block: 4, score: 0.8 }] })
  assert.equal(first.flagged, 2)
  assert.equal(article.zhuque.previous, null)
  assert.equal(article.zhuque.recovered, 0)

  article.blocks[0].check = { ...article.blocks[0].check, status: 'fixed' }
  markBlocks(article, { overall: { human: 68, suspect: 30, ai: 2 }, segments: [] })
  assert.deepEqual(article.zhuque.previous, { round: 1, overall: { human: 52, suspect: 40, ai: 8 }, source: 'pdf', flagged: 2, unmatched: 0 })
  assert.equal(article.zhuque.recovered, 2, '改过待复测的和仍是标红的，这轮通过都算修好')
})

test('手动改过的标红段（check 被清掉），这轮通过也算修好', () => {
  const article = createArticle({ markdown: MD })
  markBlocks(article, { segments: [{ block: 1, score: 0.93 }, { block: 4, score: 0.8 }] })
  article.blocks[0].check = null
  markBlocks(article, { segments: [] })
  assert.equal(article.zhuque.recovered, 2)
})

test('朱雀这一轮记下对不上的段数', () => {
  const article = createArticle({ markdown: MD })
  markBlocks(article, { segments: [], covered: new Set([0]) }, 'api')
  assert.ok(article.zhuque.unmatched > 0)
  markBlocks(article, { segments: [] })
  assert.equal(article.zhuque.unmatched, 0)
})

test('没对上的段不算修好', () => {
  const article = createArticle({ markdown: MD })
  markBlocks(article, { segments: [{ block: 1, score: 0.93 }] }, 'api')
  markBlocks(article, { segments: [], covered: new Set() }, 'api')
  assert.equal(article.blocks[0].check, null)
  assert.equal(article.zhuque.recovered, 0)
  assert.equal(article.zhuque.previous.source, 'api')
})

test('排版脚本能跑，检测文本去掉了记号和固定句', async () => {
  const { html, report } = await renderLayout(MD, { style: 'neo', theme: 'navy' })
  assert.match(html, /<html/i)
  assert.match(report, /统计/)
  const plain = await detectionText(`${MD}\n关注「某某」设为「星标」\n`, ['设为「星标」'])
  assert.ok(!plain.includes('#') && !plain.includes('slug:') && !plain.includes('星标'))
  assert.match(plain, /第一段/)
})

test('PDF 取文字：pdftotext 和打包的 unpdf 都走得通', async () => {
  const dir = createTestRoot()
  const html = join(dir, 'r.html')
  const pdf = join(dir, 'r.pdf')
  writeFileSync(html, '<meta charset=utf-8><p>AIGC 0.93 fragment one</p>')
  try {
    execFileSync('google-chrome', ['--headless', '--no-sandbox', '--disable-gpu', `--print-to-pdf=${pdf}`, html], { stdio: 'ignore' })
  } catch {
    return // 没有 Chrome 的机器上跳过
  }
  const buffer = readFileSync(pdf)
  assert.match(await pdfToText(buffer), /0\.93/)
  const { extractText, getDocumentProxy } = await import('../dist/unpdf.mjs')
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buffer)), { mergePages: true })
  assert.match(text, /0\.93/)
  await assert.rejects(pdfToText(Buffer.from('not a pdf')), /不是 PDF/)
})

const REPORT_SUMMARY = `序号 片段 占全文比例 占字符数 AIGC值
1 片段1 50% 100 0.8233
2 片段2 50% 100 0.9970`

const REPORT_PDF_LAYOUT = `                 序号                  片段            占全文比例                      占字符数                AIGC值
                 1                   片段1           28.16%                     1407                0.8233
                 2                   片段2           12.11%                     605                 0.9970
                 3                   片段3           15.81%                     790                 0.9698
                 4                   片段4           43.93%                     2195                0.9988

                  检测片段详情
                     NO. 1 片段1 AIGC值 0.8233`

const REPORT_PDF_UNPDF = `序号 ⽚段 占全⽂⽐例 占字符数 AIGC值
1 ⽚段1 28.16% 1407 0.8233
2 ⽚段2 12.11% 605 0.9970
3 ⽚段3 15.81% 790 0.9698
4 ⽚段4 43.93% 2195 0.9988`

test('PDF 总体占比：按片段比例和 AIGC 阈值确定性汇总', () => {
  assert.deepEqual(reportOverall(REPORT_PDF_LAYOUT), { human: 0, suspect: 44, ai: 56 })
})

test('PDF 总体占比：unpdf 的康熙部首字符归一化后同样可算', () => {
  assert.deepEqual(reportOverall(REPORT_PDF_UNPDF), { human: 0, suspect: 44, ai: 56 })
})

test('PDF 总体占比：表格不完整时不猜，分类边界与报告一致', () => {
  assert.equal(reportOverall('1 片段1 28.16% 1407 0.8233'), null)
  assert.deepEqual(reportOverall(`1 片段1 50% 100 0.5
2 片段2 50% 100 0.99`), { human: 0, suspect: 50, ai: 50 })
  assert.equal(reportOverall('没有片段汇总表'), null)
})

function reportContext(reply) {
  const llm = { prepareCall: async () => ({ config: {}, async *stream({ messages }) { yield { type: 'text-delta', text: reply(messages[0].content[0].text) }; yield { type: 'finish', reason: { kind: 'stop' } } } }) }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  return { get: name => services[name] }
}

function reportArticle() {
  return createArticle({ markdown: Array.from({ length: 45 }, (_, index) => `第 ${index + 1} 段正文，写得足够长，用来验证长报告的段落映射。`).join('\n\n') })
}

test('PDF 段落映射：从片段详情直接匹配原文，不调用模型', async () => {
  const first = 'Claude Code 靠 CLAUDE.md 存规则，这段正文写得足够长，用来验证报告匹配。'
  const second = '我第一反应是这和我每天处理的问题一样，这段正文同样足够长。'
  const report = `${REPORT_SUMMARY}
NO. 1 片段1 AIGC值 0.4780
${first.replace('CLAUDE.md', 'CLAUDE\\.md')}
11/18/26, 10:14 AM 朱雀AI生成检测报告单_1794968059828
https://matrix.tencent.com/ai-detect/ai_gen_txt 1/8
NO. 2 片段2 AIGC值 0.7707
${second}`
  const segments = parseReportSegments(report)
  assert.equal(segments.length, 2)
  assert.deepEqual(segments.map(segment => segment.label), [0, 2])
  const article = createArticle({ markdown: `${first}\n\n${second}` })
  const result = await applyReport(reportContext(() => { throw new Error('标准 PDF 不应调用模型') }), article, report)
  assert.equal(result.flagged, 1)
  assert.equal(result.passed, 1)
  assert.equal(article.blocks[0].check.status, 'pass')
  assert.equal(article.blocks[1].check.score, 0.77)
})

test('PDF 段落映射：完整输出无效时按 20 段分批重试并合并结果', async () => {
  let calls = 0
  const ctx = reportContext(user => {
    calls += 1
    if (calls === 1) return '{"overall":null,"segments":['
    const block = Number(user.match(/【(\d+)】/)?.[1])
    return JSON.stringify({ overall: null, segments: [{ block, score: 0.97 }] })
  })
  const article = reportArticle()
  const result = await applyReport(ctx, article, REPORT_SUMMARY)
  assert.equal(calls, 4)
  assert.equal(result.flagged, 3)
  assert.equal(result.passed, 42)
  assert.deepEqual(article.blocks.filter(block => block.check?.status === 'flag').map(block => article.blocks.indexOf(block) + 1), [1, 21, 41])
  assert.deepEqual(article.zhuque.overall, { human: 0, suspect: 50, ai: 50 })
})

test('PDF 段落映射：分批仍无效时明确报模型错误且不写入检测结果', async () => {
  let calls = 0
  const ctx = reportContext(_user => {
    calls += 1
    if (calls === 2) return JSON.stringify({ overall: null, segments: [{ block: 1, score: 0.97 }] })
    return '{"overall":null,"segments":['
  })
  const article = reportArticle()
  await assert.rejects(applyReport(ctx, article, REPORT_SUMMARY), error => error.status === 422 && /第 2\/3 批/.test(error.message) && /模型/.test(error.message))
  assert.equal(calls, 3)
  assert.equal(article.zhuque.round, 0)
  assert.ok(article.blocks.every(block => block.check === null))
})

test('流水线：只在开启时保留待补标记，截图和代码不受影响', async () => {
  const store = new Store(createTestRoot())
  const prompts = []
  const llm = { prepareCall: async () => ({ config: {}, async *stream({ messages, system }) {
    const isDraft = messages[0].source.task === 'draft'
    if (isDraft) prompts.push(system)
    yield { type: 'text-delta', text: isDraft
      ? '# 草稿\n\n这里有现成的事实[可补：数据]。\n\n- 【待补：经历】\n\n[可选：例子]\n\n[截图：操作界面]\n\n代码示例 `[可补：语法]`。\n\n```txt\n[待补：字面示例]\n```'
      : '{"titles":["标题甲"],"summary":"摘要"}' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }) }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const pipeline = new Pipeline({ ctx: { get: name => services[name] }, store })
  const article = createArticle({ topic: '选题' })
  await store.update(state => { state.articles.push(article) })

  await pipeline.draft(article.id)
  const without = (await pipeline.article(article.id)).blocks.map(block => block.text)
  assert.deepEqual(without, ['这里有现成的事实。', '代码示例 `[可补：语法]`。', '```txt\n[待补：字面示例]\n```'])

  await pipeline.draft(article.id, { draftPlaceholders: true, screenshotPlaceholders: true })
  const withMarkers = (await pipeline.article(article.id)).blocks.map(block => block.text)
  assert.deepEqual(withMarkers, ['这里有现成的事实[可补：数据]。', '- 【待补：经历】', '[可选：例子]', '[截图：操作界面]', ...without.slice(1)])

  await pipeline.draft(article.id, { screenshotPlaceholders: true })
  const screenshotOnly = (await pipeline.article(article.id)).blocks.map(block => block.text)
  assert.deepEqual(screenshotOnly, ['这里有现成的事实。', '[截图：操作界面]', '代码示例 `[可补：语法]`。', '```txt\n[待补：字面示例]\n```'])
  assert.match(JSON.stringify(prompts[0]), /本次关闭待补标记/)
  assert.match(JSON.stringify(prompts[1]), /本次启用待补标记/)
})

test('流水线：写正文 → 出标题 → 对话改稿 → 读报告 → 改标红段', async () => {
  const store = new Store(createTestRoot())
  const answers = {
    draft: '# 草稿标题\n\n第一段，写得足够长，才会参加检测，所以这里多写几个字凑够二十个字。\n\n第二段同样要够长，朱雀按片段打分，太短的段落不参加质检流程。',
    titles: '{"titles":["标题甲","标题乙"],"summary":"摘要"}',
    chat: '{"reply":"改了","ops":[{"op":"rewrite","block":2,"text":"第二段被对话改过了，这里也要写够二十个字才算数的。"}]}',
    report: '{"overall":null,"segments":[{"block":1,"score":0.97}]}',
    fix: '第一段改写后的样子。',
  }
  const llm = { prepareCall: async () => ({ config: {}, async *stream({ messages }) { yield { type: 'text-delta', text: answers[messages[0].source.task] }; yield { type: 'finish', reason: { kind: 'stop' } } } }) }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const pipeline = new Pipeline({ ctx: { get: name => services[name] }, store })
  const article = createArticle({ topic: '选题' })
  const obsoleteAsset = await saveInlineImage(store.root, Buffer.from('89504e470d0a1a0a00000000', 'hex'))
  article.inlineDiagrams = [{ id: 'obsolete', anchorId: 'old-block', status: 'generated', assetId: obsoleteAsset, format: 'png' }]
  await store.update(state => { state.articles.push(article); state.currentId = article.id })

  await pipeline.draft(article.id)
  let saved = (await store.read()).articles[0]
  assert.equal(saved.title, '草稿标题')
  assert.equal(saved.blocks.length, 2)
  assert.deepEqual(saved.inlineDiagrams, [])
  await assert.rejects(readInlineImage(store.root, obsoleteAsset), { code: 'ENOENT' })
  assert.deepEqual(saved.titles.map(t => t.text), ['标题甲', '标题乙'])

  const untouched = saved.blocks[0].text
  await pipeline.chat(article.id, '第 2 段改一下')
  saved = (await store.read()).articles[0]
  assert.equal(saved.blocks[0].text, untouched)
  assert.match(saved.blocks[1].text, /对话改过/)
  assert.deepEqual(saved.chat.at(-1).receipts, ['改写第 2 段'])

  await pipeline.report(article.id, REPORT_SUMMARY)
  saved = (await store.read()).articles[0]
  assert.deepEqual(saved.zhuque.overall, { human: 0, suspect: 50, ai: 50 })
  assert.equal(saved.zhuque.overallDerived, true)
  assert.equal(saved.blocks[0].check.status, 'flag')
  assert.equal(saved.blocks[1].check.status, 'pass')

  await pipeline.fix(article.id, saved.blocks[0].id)
  saved = (await store.read()).articles[0]
  assert.equal(saved.blocks[0].text, '第一段改写后的样子。')
  assert.equal(saved.blocks[0].prev, untouched)
  assert.equal(saved.blocks[0].check.status, 'fixed')
  assert.equal(saved.notice ?? null, saved.notice?.error ? 'error' : saved.notice ?? null)
  assert.ok(!saved.notice?.error, saved.notice?.text)
  assert.equal(pipeline.job(article.id), null)
})

const POSTER = { slug: 'x', title: 't', style: 'poster', poster: { eyebrow: 'AI 实测', title1: '排版这件事', title2: '交给流程', right: 'flow', ask: '帮我排好', result: '排好了', tags: ['一', '二', '三'], big: 'AI' } }

test('横幅规则：每种风格只取自己那一节', async () => {
  const skill = await loadSkill('banner')
  const poster = bannerGuide(skill, 'poster')
  assert.match(poster, /大字海报/)
  assert.doesNotMatch(poster, /十种场景模板/)
  assert.match(bannerGuide(skill, 'card'), /右栏 12 种版式/)
  assert.match(bannerGuide(skill, 'scene'), /pipeline/)
  assert.throws(() => bannerGuide(skill, 'nope'))
})

test('横幅规格：风格由我们定，theme 去掉，结构不对返回 null', () => {
  const spec = normalizeSpec({ ...POSTER, style: 'card', poster: { ...POSTER.poster, theme: 'blue' } }, 'poster')
  assert.equal(spec.style, 'poster')
  assert.equal(spec.poster.theme, undefined)
  assert.equal(normalizeSpec({ card: {} }, 'poster'), null)
  assert.equal(normalizeSpec({ scene: { items: [] } }, 'scene'), null)
  assert.equal(normalizeSpec('x', 'poster'), null)
  assert.equal(normalizeSpec({ scene: { layout: 'path' }, caption: 'c' }, 'scene').style, undefined)
})

test('横幅检查和排版：超字数会被查出来，合格的规格画进页面', async () => {
  assert.deepEqual(await checkBanner(POSTER), [])
  const long = await checkBanner({ ...POSTER, poster: { ...POSTER.poster, title1: '这一行标题明显写得太长了吧' } })
  assert.equal(long.length, 1)
  assert.match(long[0], /标题第一行/)
  const broken = await checkBanner({ style: 'poster', poster: null })
  assert.ok(broken.length >= 1)
  const { html } = await renderLayout(MD, { banner: POSTER })
  assert.match(html, /"banner": \{"orange": "<svg/, '每种配色都有一份横幅')
  assert.match(html, /"banner_neo": \{"orange": "<svg/, '正文切到质感时有质感版横幅')
  const { html: plain } = await renderLayout(MD)
  assert.match(plain, /"banner":\s*null/)
})

test('流水线：横幅超字数时让模型照着问题改一次', async () => {
  const store = new Store(createTestRoot())
  const calls = []
  const bad = { ...POSTER, poster: { ...POSTER.poster, title1: '这一行标题明显写得太长了吧' } }
  const llm = { prepareCall: async () => ({ config: {}, async *stream({ messages }) { calls.push(messages[0].content[0].text); yield { type: 'text-delta', text: JSON.stringify(calls.length === 1 ? bad : POSTER) }; yield { type: 'finish', reason: { kind: 'stop' } } } }) }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const pipeline = new Pipeline({ ctx: { get: name => services[name] }, store })
  const article = createArticle({ markdown: MD })
  await store.update(state => { state.articles.push(article) })
  await pipeline.banner(article.id)
  const saved = (await store.read()).articles[0]
  assert.equal(calls.length, 2)
  assert.match(calls[1], /标题第一行/)
  assert.deepEqual(saved.banners.poster.warnings, [])
  assert.equal(saved.banners.poster.spec.poster.title1, '排版这件事')
})

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })

test('朱雀 API：请求格式、结果整理和各种报错', async () => {
  let sent
  const fetchImpl = async (url, init) => {
    sent = { url, init }
    return reply(200, { status: 'success', labels_ratio: { 0: 0.6, 1: 0.1, 2: 0.3 }, makers_models_usage: { total_tokens: 321 },
      segment_labels: [{ text: '第二', label: 2, conf: 0.7, order: 2 }, { text: '第一', label: 0, conf: 0.9, order: 1 }, { nope: true }] })()
  }
  const result = await detect('正文', { key: 'k-123', fetchImpl })
  assert.equal(sent.url, DEFAULT_ENDPOINT)
  assert.equal(sent.init.headers.authorization, 'Bearer k-123')
  assert.deepEqual(JSON.parse(sent.init.body), { text: '正文', is_merge: false })
  assert.deepEqual(result.overall, { human: 60, ai: 10, suspect: 30 })
  assert.deepEqual(result.segments.map(seg => seg.text), ['第一', '第二'])
  assert.equal(result.tokens, 321)

  await assert.rejects(detect('正文', { key: '' }), /还没有设置/)
  await assert.rejects(detect('  ', { key: 'k' }), /没有可以检测/)
  await assert.rejects(detect('正文', { key: 'k', endpoint: 'http://example.com/x' }), /https/)
  await assert.rejects(detect('正文', { key: 'k', fetchImpl: reply(401, { error: { message: 'bad key' } }) }), /无效或没有权限/)
  await assert.rejects(detect('正文', { key: 'k', fetchImpl: reply(429, { msg: 'quota' }) }), /限流或额度.*quota/)
  await assert.rejects(detect('正文', { key: 'k', fetchImpl: reply(500, 'oops') }), /500.*oops/)
  await assert.rejects(detect('正文', { key: 'k', fetchImpl: reply(200, { status: 'failed', msg: '内容不过审' }) }), /内容不过审/)
  await assert.rejects(detect('正文', { key: 'k', fetchImpl: async () => { throw new Error('ECONNRESET') } }), /连不上/)
})

test('朱雀片段按文字对回段落：切分不对齐也能对上，对不上的不下结论', () => {
  const article = createArticle({ markdown: MD })
  const [first, , , second] = article.blocks.map(b => b.text)
  const { segments, covered } = mapSegments(article, [
    { text: `标题在这里\n${first.slice(0, 20)}`, label: 0, conf: 0.8 },
    { text: `${first.slice(20)} 小节`, label: 2, conf: 0.66 },
    { text: '完全无关的一段话，文章里没有。', label: 1, conf: 0.99 },
  ])
  assert.deepEqual(segments, [{ block: 1, level: 'suspect', score: 0.66 }])
  assert.deepEqual([...covered], [0])
  const result = markBlocks(article, { segments, covered }, 'api')
  assert.deepEqual([result.flagged, result.passed, result.unmatched], [1, 0, 1])
  assert.equal(article.blocks[0].check.source, 'api')
  assert.equal(article.blocks[3].check, null, `没对上的段不标通过：${second.slice(0, 6)}`)
})

test('设置：密钥不回传明文，接口地址只收 https', async () => {
  const root = createTestRoot()
  assert.equal(publicSettings(await readSettings(root)).zhuqueKeySet, false)
  const saved = publicSettings(await updateSettings(root, { zhuqueKey: '  sk-abcdef1234  ', fixedLines: ['一句', ' ', 3], nope: 1 }))
  assert.deepEqual([saved.zhuqueKeySet, saved.zhuqueKeyTail, saved.fixedLines], [true, '1234', ['一句']])
  assert.ok(!JSON.stringify(saved).includes('abcdef'))
  assert.equal((await readSettings(root)).zhuqueKey, 'sk-abcdef1234')
  await assert.rejects(updateSettings(root, { zhuqueEndpoint: 'http://evil.example/x' }), /https/)
  assert.equal((await updateSettings(root, { zhuqueEndpoint: '' })).zhuqueEndpoint, DEFAULT_ENDPOINT)
  assert.equal(publicSettings(await updateSettings(root, { zhuqueKey: '' })).zhuqueKeySet, false)
})

test('设置：旧扁平格式首次读取自动迁移为服务分组', async () => {
  const root = createTestRoot()
  const file = join(root, 'settings.json')
  const legacy = {
    zhuqueKey: 'zhuque-old',
    zhuqueEndpoint: 'https://zhuque.example.com/v1',
    arkKey: 'ark-old',
    arkModel: 'doubao-seedream-5-5-261028',
    bailianKey: 'bailian-old',
    bailianModel: 'qwen-image-2.1-pro',
    minimaxKey: 'minimax-old',
    minimaxModel: 'MiniMax-H3-Image',
    geminiKey: 'gemini-old',
    geminiModel: 'gemini-nano-banana-2.1',
    geminiBaseUrl: 'https://gemini.example.com/v1beta/',
    openaiKey: 'openai-old',
    openaiModel: 'gpt-image-2',
    openaiBaseUrl: 'https://openai.example.com/v1/',
    brand: { author: '保留作者', slogan: '保留标语' },
  }
  writeFileSync(file, JSON.stringify(legacy), 'utf8')

  const [settings] = await Promise.all([readSettings(root), readSettings(root)])
  assert.equal(settings.zhuqueKey, 'zhuque-old')
  assert.equal(settings.openaiModel, 'gpt-image-2')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(stored.zhuque, { key: 'zhuque-old', endpoint: 'https://zhuque.example.com/v1' })
  assert.equal(stored.image.provider, 'ark')
  assert.deepEqual(stored.image.ark, { key: 'ark-old', model: 'doubao-seedream-5-5-261028' })
  assert.deepEqual(stored.image.bailian, { key: 'bailian-old', model: 'qwen-image-2.1-pro' })
  assert.deepEqual(stored.image.minimax, { key: 'minimax-old', model: 'MiniMax-H3-Image' })
  assert.deepEqual(stored.image.gemini, { key: 'gemini-old', model: 'gemini-nano-banana-2.1', baseUrl: 'https://gemini.example.com' })
  assert.deepEqual(stored.image.openai, { key: 'openai-old', model: 'gpt-image-2', baseUrl: 'https://openai.example.com/v1' })
  assert.deepEqual(stored.brand, legacy.brand)
  assert.ok(!Object.hasOwn(stored, 'coverProvider'))
  for (const key of Object.keys(legacy).filter(key => key !== 'brand')) assert.ok(!Object.hasOwn(stored, key), key)

  await updateSettings(root, { zhuque: { key: 'zhuque-new' }, image: { provider: 'minimax', gemini: { baseUrl: '' } } })
  const updated = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(updated.zhuque.key, 'zhuque-new')
  assert.equal(updated.zhuque.endpoint, legacy.zhuqueEndpoint)
  assert.equal(updated.image.provider, 'minimax')
  assert.equal(updated.image.ark.key, 'ark-old')
  assert.equal(updated.image.gemini.baseUrl, '')
  assert.equal((await readSettings(root)).zhuqueKey, 'zhuque-new')
})

test('设置：独立生图分组自动合并到 image', async () => {
  const root = createTestRoot()
  const file = join(root, 'settings.json')
  writeFileSync(file, JSON.stringify({
    zhuque: { key: 'zhuque-key', endpoint: 'https://zhuque.example.com/v1' },
    coverProvider: 'gemini',
    ark: { key: 'ark-key', model: 'doubao-seedream-5-5-261028' },
    gemini: { key: 'gemini-key', model: 'gemini-nano-banana-2.1', baseUrl: 'https://gemini.example.com' },
  }), 'utf8')

  const settings = await readSettings(root)
  assert.equal(settings.coverProvider, 'gemini')
  assert.equal(settings.arkKey, 'ark-key')
  assert.equal(settings.geminiKey, 'gemini-key')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(stored.image.provider, 'gemini')
  assert.deepEqual(stored.image.ark, { key: 'ark-key', model: 'doubao-seedream-5-5-261028' })
  assert.deepEqual(stored.image.gemini, { key: 'gemini-key', model: 'gemini-nano-banana-2.1', baseUrl: 'https://gemini.example.com' })
  assert.deepEqual(stored.zhuque, { key: 'zhuque-key', endpoint: 'https://zhuque.example.com/v1' })
  for (const key of ['coverProvider', 'ark', 'gemini']) assert.ok(!Object.hasOwn(stored, key), key)
})

test('流水线：API 检测把结果写回段落，并报出用量', async () => {
  const store = new Store(createTestRoot())
  const article = createArticle({ markdown: MD })
  await store.update(state => { state.articles.push(article) })
  let body
  const fetchImpl = async (url, init) => {
    body = JSON.parse(init.body)
    const lines = body.text.split('\n').filter(Boolean)
    return reply(200, { status: 'success', makers_models_usage: { total_tokens: 88 }, segment_labels: lines.map((text, i) => ({ text, order: i, label: text.startsWith('第一段') ? 1 : 0, conf: 0.97 })) })()
  }
  const pipeline = new Pipeline({ ctx: { get: () => null }, store, fetchImpl })
  await pipeline.detect(article.id, { key: 'k', fixedLines: [] })
  const saved = (await store.read()).articles[0]
  assert.ok(!saved.notice?.error, saved.notice?.text)
  assert.ok(!body.text.includes('#') && !body.text.includes('slug'))
  assert.deepEqual(saved.blocks.map(b => b.check?.status ?? null), ['flag', null, null, 'pass', null])
  assert.equal(saved.blocks[0].check.level, 'ai')
  assert.match(saved.notice.text, /1 段要处理.*88 token/)
})

test('模型：跟随 DSH 默认，指定后用指定的，读不到的提供方跳过', async () => {
  const llm = {
    listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b' }, { id: 'c', name: 'C' }],
    listModels: async id => { if (id === 'c') throw new Error('down'); return id === 'a' ? [{ id: 'a1', name: 'A one' }] : [{ id: 'b1' }] },
  }
  const ctx = { get: name => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'a', model: 'a1' }) } })[name] }
  assert.deepEqual(await listModels(ctx), [{ provider: 'a', name: 'A', models: [{ id: 'a1', name: 'A one' }] }, { provider: 'b', name: 'b', models: [{ id: 'b1', name: 'b1' }] }])
  setModelOverride(null)
  assert.deepEqual(modelInfo(ctx), { provider: 'a', model: 'a1' })
  setModelOverride({ provider: 'b', model: 'b1' })
  assert.deepEqual(modelInfo(ctx), { provider: 'b', model: 'b1' })
  setModelOverride({ provider: '', model: '' })
  assert.deepEqual(modelInfo(ctx), { provider: 'a', model: 'a1' })
  const root = createTestRoot()
  await assert.rejects(updateSettings(root, { model: { provider: 'a', model: '' } }), /一起填/)
  assert.deepEqual((await updateSettings(root, { model: { provider: 'b', model: 'b1' } })).model, { provider: 'b', model: 'b1' })
  assert.deepEqual((await readSettings(root)).model, { provider: 'b', model: 'b1' })
})

const LONG = n => `第${n}段的正文内容写得足够长，这样才会参加朱雀检测和一键处理的流程。`
function flaggedArticle() {
  // 1-3 相邻标红，4 是标题，5-6 标红，7 通过，8 改过两轮，9 该退回，10 噪声带
  const md = [1, 2, 3].map(LONG).concat('## 小节', LONG(5), LONG(6), LONG(7), LONG(8), LONG(9), LONG(10)).join('\n\n')
  const article = createArticle({ markdown: md })
  const flag = (i, extra) => { article.blocks[i].check = { status: 'flag', score: 0.9, level: 'suspect', source: 'pdf', fixes: 0, ...extra } }
  flag(0, { level: 'ai', score: 0.99 }); flag(1); flag(2); flag(4); flag(5, { score: 0.95 })
  article.blocks[6].check = { status: 'pass' }
  flag(7, { fixes: 2 }); flag(8, { worse: true }); flag(9, { score: 0.55 })
  return article
}

test('一键处理：按 skill 跳过三种段，相邻的成组，AI 特征的组先改', () => {
  const article = flaggedArticle()
  const { picked, skipped } = fixPlan(article)
  assert.deepEqual(picked, [0, 1, 2, 4, 5])
  assert.deepEqual(skipped, { twice: 1, worse: 1, noise: 1 })
  assert.deepEqual(fixGroups(article, picked), [[0, 1, 2], [4, 5]])
  assert.deepEqual(fixGroups(article, picked, { maxBlocks: 2 }), [[0, 1], [4, 5], [2]], '拆开后仍按轻重排')
  article.blocks[9].check.source = 'api'
  assert.deepEqual(fixPlan(article).picked, [0, 1, 2, 4, 5, 9], 'API 结果没有噪声带这一说')
})

function batchPipeline(store, answer, { gate } = {}) {
  const calls = []
  const llm = { prepareCall: async () => ({ config: {}, async *stream({ messages }) {
    const text = messages[0].content[0].text
    calls.push(text)
    if (gate) await gate()
    yield { type: 'text-delta', text: answer(text) }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }) }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  return { calls, pipeline: new Pipeline({ ctx: { get: name => services[name] }, store }) }
}

const rewriteAll = text => {
  const part = text.split('# 要一起改写的段').pop()
  const numbers = [...part.matchAll(/【(\d+)】/g)].map(m => Number(m[1]))
  return JSON.stringify({ paragraphs: numbers.map(n => ({ block: n, text: n === 2 ? `第2段改写了，[可补：当时的具体时间]` : `第${n}段改写了，写得不一样的长度和节奏。` })).concat({ block: 7, text: '不该动的段' }) })
}

test('一键处理流水线：只改点名的段，整批一次撤销，列出 [可补]', async () => {
  const store = new Store(createTestRoot())
  const article = flaggedArticle()
  const before = article.blocks.map(b => b.text)
  await store.update(state => { state.articles.push(article) })
  const { calls, pipeline } = batchPipeline(store, rewriteAll)
  await pipeline.fixAll(article.id)
  let saved = (await store.read()).articles[0]
  assert.equal(calls.length, 2)
  // 三组并发跑，两组几乎同时开跑，谁先发出请求由事件循环调度决定；分组排序本身由 fixGroups 单测覆盖，
  // 这里只确认 AI 特征那组确实被点名、且带着 AIGC 值一起改写（全文里也会出现【1】，所以要只看「要一起改写的段」）。
  const aiGroupCall = calls.map(text => text.split('# 要一起改写的段').pop()).find(part => part.includes('【1】'))
  assert.ok(aiGroupCall, 'AI 特征那组应该被点名改写')
  assert.match(aiGroupCall, /【1】（AIGC 值 0\.99）/)
  assert.deepEqual(saved.blocks.map(b => b.check?.status ?? null), ['fixed', 'fixed', 'fixed', null, 'fixed', 'fixed', 'pass', 'flag', 'flag', 'flag'])
  assert.equal(saved.blocks[6].text, before[6], '没点名的段不动')
  assert.equal(saved.blocks[0].prev, before[0])
  assert.equal(saved.blocks[0].check.fixes, 1)
  assert.match(saved.notice.text, /改写了 5 段.*跳过：1 段改过两轮.*第 2 段留了 \[可补\]/)
  undo(saved)
  assert.deepEqual(saved.blocks.map(b => b.text), before, '撤销一次全部退回')
  assert.equal(pipeline.job(article.id), null)
})

test('一键处理流水线：中途停止只改完已经开始的组，某组失败不影响其他组', async () => {
  const store = new Store(createTestRoot())
  const md = Array.from({ length: 12 }, (_, i) => LONG(i + 1)).join('\n\n## 断开\n\n')
  const article = createArticle({ markdown: md })
  article.blocks.forEach(b => { if (isCheckable(b.text)) b.check = { status: 'flag', score: 0.9, level: 'suspect', source: 'api', fixes: 0 } })
  await store.update(state => { state.articles.push(article) })
  const gate = () => new Promise(resolve => setTimeout(resolve, 20))
  const { calls, pipeline } = batchPipeline(store, text => (text.split('# 要一起改写的段').pop().includes('【3】') ? 'not json' : rewriteAll(text)), { gate })
  const run = pipeline.fixAll(article.id)
  while (calls.length < 3) await new Promise(resolve => setTimeout(resolve, 1))
  assert.equal(pipeline.job(article.id).progress.total, 12)
  assert.equal(pipeline.job(article.id).targets.length, 3, '三组同时在改')
  assert.ok(pipeline.stop(article.id))
  await run
  const saved = (await store.read()).articles[0]
  assert.equal(calls.length, 3, '停止后不再开新的组')
  assert.match(saved.notice.text, /已停止：处理了 3 段，改写 2 段，还有 9 段没动.*1 段这次没改成/)
})

test('飞书 Markdown 导入：先打开稿面，后台上传去重，预览更新，失败后可重试', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const url = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=temporary'
  const cdn = 'https://res.cloudinary.com/demo/image/upload/example.png'
  const source = '# 标题\n\n![一](<'+ url +'> "说明")\n\n![二]('+ url +')\n\n```md\n![例子]('+ url +')\n```'
  const config = { cloudName: 'demo', apiKey: 'key', apiSecret: 'local-secret' }
  const settings = publicSettings(await updateSettings(store.root, { cloudinary: config }))
  assert.equal(settings.cloudinary.apiSecretSet, true)
  assert.ok(!JSON.stringify(settings).includes(config.apiSecret))
  let calls = 0
  let reject = false
  let release
  const uploading = new Promise(resolve => { release = resolve })
  const deps = {
    ctx: { get: () => null }, store, pipeline: { job: () => null },
    fetchImpl: async (endpoint, { body }) => {
      calls++
      assert.equal(endpoint, 'https://api.cloudinary.com/v1_1/demo/image/upload')
      assert.equal(body.get('file'), url)
      assert.match(body.get('signature'), /^[a-f0-9]{64}$/)
      assert.equal(body.get('api_secret'), null)
      await uploading
      return reject ? new Response(null, { status: 400 }) : Response.json({ secure_url: cdn })
    },
  }
  async function request(path, payload) {
    const req = { url: '/dsh-xiaoyue-write-flow/' + path, method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) } }
    let result
    await route(deps, req, { setHeader() {}, end(value) { result = JSON.parse(value) } })
    return result
  }
  async function waitForImport() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { current } = await request('state')
      if (!current.imageImport?.total) return current
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('后台转存未结束')
  }
  const { current } = await request('articles/new', { markdown: source, titles: false })
  assert.deepEqual(current.imageImport, { total: 1, done: 0 })
  await store.update(state => { state.articles[0].blocks[0].text += '\n正文编辑' })
  release()
  await waitForImport()
  assert.equal(calls, 1)
  const state = await store.read()
  const markdown = toMarkdown(state.articles[0])
  assert.ok(markdown.includes('![一](<' + cdn + '> "说明")'))
  assert.ok(markdown.includes('正文编辑'))
  assert.ok(markdown.includes('![二](' + cdn + ')'))
  assert.ok(markdown.includes('![例子](' + url + ')'))
  assert.ok((await request('layout')).html.replaceAll('\\"', '"').includes('<img src="' + cdn + '"'))
  reject = true
  const failed = await request('articles/new', { markdown: source, titles: false })
  assert.match((await waitForImport()).imageImport.error, /第 1 张飞书图片转存失败/)
  assert.equal((await store.read()).articles.length, 2)
  reject = false
  await request('images/retry', { id: failed.current.id })
  assert.equal((await waitForImport()).imageImport, null)
})

test('归档当前稿件后可跨重启恢复，正文和续写状态保留', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const article = createArticle({ markdown: MD })
  article.lastView = 'layout'
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })
  const updatedAt = article.updatedAt
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  async function request(path, post = false) {
    const req = { url: '/dsh-xiaoyue-write-flow/' + path, method: post ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ id: article.id })) } }
    let result
    await route(deps, req, { setHeader() {}, end(value) { result = JSON.parse(value) } })
    return result
  }

  await request('articles/archive', true)
  deps.store = new Store(store.root)
  const archived = await request('state')
  assert.equal(archived.current, null)
  assert.ok(archived.articles[0].archivedAt)
  await assert.rejects(request('articles/select', true), { status: 409 })
  await request('articles/restore', true)
  const restored = await request('articles/select', true)
  assert.equal(restored.current.id, article.id)
  assert.equal(restored.articles[0].archivedAt, null)
  assert.equal(restored.articles[0].lastView, 'layout')
  assert.equal(restored.articles[0].updatedAt, updatedAt)
  assert.equal(toMarkdown((await deps.store.read()).articles[0]).trim(), MD.trim())
})

test('articles/delete：严禁未归档直接删除，归档后可永久删除并清理专属封面资产', async () => {
  const { route } = await import('../src/host.js')
  const root = createTestRoot()
  const store = new Store(root)
  const target = createArticle({ markdown: MD })
  const keeper = createArticle({ markdown: '# 保留稿\n\n保留正文内容。' })
  const targetCoverId = '11111111-1111-4111-8111-111111111111'
  const keeperCoverId = '22222222-2222-4222-8222-222222222222'
  target.cover = { id: targetCoverId, format: 'png' }
  target.coverRuns = [{ id: 'run-1', format: 'png', status: 'succeeded', images: [{ id: targetCoverId }] }]
  keeper.cover = { id: keeperCoverId, format: 'png' }
  keeper.coverRuns = [{ id: 'run-2', format: 'png', status: 'succeeded', images: [{ id: keeperCoverId }] }]
  mkdirSync(join(root, 'covers'), { recursive: true })
  writeFileSync(join(root, 'covers', `${targetCoverId}.png`), Buffer.from('target-cover'))
  writeFileSync(join(root, 'covers', `${keeperCoverId}.png`), Buffer.from('keeper-cover'))

  await store.update(state => {
    state.articles.push(target, keeper)
    state.currentId = target.id
  })

  let busyId = null
  const deps = { ctx: { get: () => null }, store, pipeline: { job: id => (id === busyId ? { step: 'running' } : null) } }
  async function request(path, payload = {}) {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: 'POST',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(payload)) },
    }
    let status = 200
    let result = null
    await route(deps, req, {
      setHeader() {},
      get statusCode() { return status },
      set statusCode(code) { status = code },
      end(value) { result = JSON.parse(value) },
    })
    return { status, body: result }
  }

  // 1. 未归档稿件严禁直接删除（包括已排期、已发布但未归档的稿件）
  await assert.rejects(request('articles/delete', { id: target.id }), err => err.status === 409 && /归档/.test(err.message))
  assert.equal((await store.read()).articles.length, 2)
  assert.equal((await store.read()).currentId, target.id)
  assert.equal(existsSync(join(root, 'articles', target.id)), true)
  assert.equal(existsSync(join(root, 'covers', `${targetCoverId}.png`)), true)

  await store.update(state => {
    const item = state.articles.find(a => a.id === target.id)
    item.publishedAt = new Date().toISOString()
  })
  await assert.rejects(request('articles/delete', { id: target.id }), err => err.status === 409 && /归档/.test(err.message))

  // 2. 不存在的稿件返回 404
  await assert.rejects(request('articles/delete', { id: 'a_nonexistent' }), { status: 404 })

  // 3. 归档后如果恢复，仍然严禁删除
  await request('articles/archive', { id: target.id })
  await request('articles/restore', { id: target.id })
  await assert.rejects(request('articles/delete', { id: target.id }), err => err.status === 409 && /归档/.test(err.message))

  // 4. 归档后有进行中任务时拒绝删除
  await request('articles/archive', { id: target.id })
  busyId = target.id
  await assert.rejects(request('articles/delete', { id: target.id }), { status: 409 })
  busyId = null

  // 5. 归档且空闲时允许永久删除，移除目录与专属封面，不波及其他稿件
  const deleted = await request('articles/delete', { id: target.id })
  assert.equal(deleted.status, 200)
  assert.deepEqual(deleted.body.articles.map(a => a.id), [keeper.id])
  assert.equal(deleted.body.assetCleanup?.ok, true)
  assert.equal(deleted.body.assetCleanup?.failedCount, 0)
  assert.equal(deleted.body.pendingAssetCleanupCount, 0)
  assert.equal(existsSync(join(root, 'articles', target.id)), false)
  assert.equal(existsSync(join(root, 'covers', `${targetCoverId}.png`)), false)
  assert.equal(existsSync(join(root, 'covers', `${keeperCoverId}.png`)), true)
})

test('articles/delete-batch：批量永久删除归档稿件，整批校验并清理专属封面资产', async () => {
  const { route } = await import('../src/host.js')
  const root = createTestRoot()
  const store = new Store(root)
  const first = createArticle({ markdown: '# 批量删除一\n\n第一篇归档稿。' })
  const second = createArticle({ markdown: '# 批量删除二\n\n第二篇归档稿。' })
  const active = createArticle({ markdown: '# 活跃稿\n\n不能删。' })
  const keeper = createArticle({ markdown: '# 保留稿\n\n保留正文内容。' })
  const firstCoverId = '33333333-3333-4333-8333-333333333333'
  const secondCoverId = '44444444-4444-4444-8444-444444444444'
  const keeperCoverId = '55555555-5555-4555-8555-555555555555'
  first.archivedAt = new Date().toISOString()
  second.archivedAt = new Date().toISOString()
  first.cover = { id: firstCoverId, format: 'png' }
  second.cover = { id: secondCoverId, format: 'png' }
  keeper.cover = { id: keeperCoverId, format: 'png' }
  mkdirSync(join(root, 'covers'), { recursive: true })
  writeFileSync(join(root, 'covers', `${firstCoverId}.png`), Buffer.from('first-cover'))
  writeFileSync(join(root, 'covers', `${secondCoverId}.png`), Buffer.from('second-cover'))
  writeFileSync(join(root, 'covers', `${keeperCoverId}.png`), Buffer.from('keeper-cover'))

  await store.update(state => {
    state.articles.push(first, second, active, keeper)
    state.currentId = first.id
  })

  let busyId = null
  const deps = { ctx: { get: () => null }, store, pipeline: { job: id => (id === busyId ? { step: 'running' } : null) } }
  async function request(path, payload = {}) {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: 'POST',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(payload)) },
    }
    let status = 200
    let result = null
    await route(deps, req, {
      setHeader() {},
      get statusCode() { return status },
      set statusCode(code) { status = code },
      end(value) { result = JSON.parse(value) },
    })
    return { status, body: result }
  }

  // 1. 空选择直接拒绝
  await assert.rejects(request('articles/delete-batch', { ids: [] }), err => err.status === 400)
  // 2. 不存在的稿件返回 404
  await assert.rejects(request('articles/delete-batch', { ids: [first.id, 'a_nonexistent'] }), { status: 404 })
  // 3. 批次里混入未归档稿件时整批拒绝，不删除任何一篇
  await assert.rejects(request('articles/delete-batch', { ids: [first.id, active.id] }), err => err.status === 409 && /归档/.test(err.message))
  assert.equal((await store.read()).articles.length, 4)
  assert.equal(existsSync(join(root, 'covers', `${firstCoverId}.png`)), true)

  // 4. 任意一篇有进行中任务时整批拒绝
  busyId = first.id
  await assert.rejects(request('articles/delete-batch', { ids: [first.id, second.id] }), { status: 409 })
  busyId = null
  assert.equal((await store.read()).articles.length, 4)
  assert.equal(existsSync(join(root, 'covers', `${firstCoverId}.png`)), true)

  // 5. 全部校验通过后一次删除（重复 id 去重），清理专属封面并回退当前稿件
  const deleted = await request('articles/delete-batch', { ids: [first.id, second.id, first.id] })
  assert.equal(deleted.status, 200)
  // 按集合断言：删除结果只要求去重后覆盖被删稿件，不依赖 ID 生成顺序
  assert.equal(deleted.body.deletedIds.length, 2)
  assert.deepEqual([...deleted.body.deletedIds].sort(), [first.id, second.id].sort())
  assert.deepEqual([...deleted.body.articles.map(a => a.id)].sort(), [active.id, keeper.id].sort())
  assert.equal(deleted.body.assetCleanup?.ok, true)
  assert.equal(deleted.body.assetCleanup?.failedCount, 0)
  assert.equal(deleted.body.pendingAssetCleanupCount, 0)
  assert.equal(existsSync(join(root, 'covers', `${firstCoverId}.png`)), false)
  assert.equal(existsSync(join(root, 'covers', `${secondCoverId}.png`)), false)
  assert.equal(existsSync(join(root, 'covers', `${keeperCoverId}.png`)), true)
  assert.equal((await store.read()).currentId, keeper.id)
})

test('articles/delete：封面清理失败时保留待清理记录、区分提醒并支持重试与重启自愈', async t => {
  if (process.platform === 'win32') return t.skip('Windows chmod 不支持移除目录写权限')
  if (process.getuid?.() === 0) return t.skip('root 不受文件权限限制')

  const { createHandler, route } = await import('../src/host.js')
  const root = createTestRoot()
  t.after(() => {
    try { chmodSync(join(root, 'covers'), 0o700) } catch {}
    rmSync(root, { recursive: true, force: true })
  })

  const store = new Store(root)
  const coversDir = join(root, 'covers')
  mkdirSync(coversDir, { recursive: true })

  const first = createArticle({ markdown: '# 失败重试测试一\n\n第一篇归档稿。' })
  const second = createArticle({ markdown: '# 失败重试测试二\n\n第二篇归档稿。' })
  const coverId1 = '33333333-3333-4333-8333-333333333333'
  const coverId2 = '44444444-4444-4444-8444-444444444444'
  first.archivedAt = new Date().toISOString()
  first.cover = { id: coverId1, format: 'png' }
  first.coverRuns = [{ id: 'run-a', format: 'png', status: 'succeeded', images: [{ id: coverId1 }] }]
  second.archivedAt = new Date().toISOString()
  second.cover = { id: coverId2, format: 'png' }
  second.coverRuns = [{ id: 'run-b', format: 'png', status: 'succeeded', images: [{ id: coverId2 }] }]
  writeFileSync(join(coversDir, `${coverId1}.png`), Buffer.from('cover-1'))
  writeFileSync(join(coversDir, `${coverId2}.png`), Buffer.from('cover-2'))

  await store.update(state => {
    state.articles.push(first, second)
  })

  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  async function request(path, payload = {}) {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: 'POST',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(payload)) },
    }
    let status = 200
    let result = null
    await route(deps, req, {
      setHeader() {},
      get statusCode() { return status },
      set statusCode(code) { status = code },
      end(value) { result = JSON.parse(value) },
    })
    return { status, body: result }
  }

  // 1. 使 covers 目录只读，删除第一篇归档稿：稿件被删，但封面清理失败并被持久化记录
  chmodSync(coversDir, 0o500)
  try {
    const res1 = await request('articles/delete', { id: first.id })
    assert.equal(res1.status, 200)
    assert.deepEqual(res1.body.articles.map(a => a.id), [second.id])
    assert.equal(res1.body.assetCleanup?.ok, false)
    assert.equal(res1.body.assetCleanup?.failedCount, 1)
    assert.equal(res1.body.pendingAssetCleanupCount, 1)
    assert.match(res1.body.warnings?.[0] ?? '', /稿件已删除.*未能清理/)
    assert.equal(existsSync(join(coversDir, `${coverId1}.png`)), true)

    // 跨 Store 实例重启后，待清理记录依然保留在索引中
    const reloaded = await new Store(root).read()
    assert.equal(reloaded.pendingAssetCleanup?.length, 1)
    assert.equal(reloaded.pendingAssetCleanup[0].id, coverId1)
  } finally {
    chmodSync(coversDir, 0o700)
  }

  // 2. 恢复权限后通过 assets/cleanup 重试，残留封面被清理、队列清空
  const retry = await request('assets/cleanup')
  assert.equal(retry.status, 200)
  assert.equal(retry.body.assetCleanup?.ok, true)
  assert.equal(retry.body.pendingAssetCleanupCount, 0)
  assert.equal(existsSync(join(coversDir, `${coverId1}.png`)), false)
  assert.equal((await new Store(root).read()).pendingAssetCleanup, undefined)

  // 3. 再次制造封面清理失败，随后恢复权限并通过 createHandler 启动流程自动清理
  chmodSync(coversDir, 0o500)
  try {
    const res2 = await request('articles/delete', { id: second.id })
    assert.equal(res2.body.assetCleanup?.ok, false)
    assert.equal(res2.body.pendingAssetCleanupCount, 1)
    assert.equal(existsSync(join(coversDir, `${coverId2}.png`)), true)
  } finally {
    chmodSync(coversDir, 0o700)
  }

  const handler = createHandler(
    { get: () => null },
    {
      store: new Store(root),
      getAuthCtx: () => ({ get: name => (name === 'connection' ? { admit: () => ({ peer: { principal: { kind: 'owner' } } }) } : null) }),
    },
  )
  let stateBody = null
  await handler(
    {
      url: '/dsh-xiaoyue-write-flow/state',
      method: 'GET',
      headers: { host: '127.0.0.1' },
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() {},
    },
    {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      end(value) { stateBody = JSON.parse(value) },
    },
  )
  assert.equal(stateBody.pendingAssetCleanupCount, 0)
  assert.equal(existsSync(join(coversDir, `${coverId2}.png`)), false)
})

test('稿件分片损坏时 state 返回 storageProblems', async () => {
  const { route } = await import('../src/host.js')
  const root = createTestRoot()
  const seed = new Store(root)
  await seed.update(state => {
    state.articles.push({ id: 'a_x', title: '损坏测试', createdAt: '2026-11-19T00:00:00Z', updatedAt: '2026-11-19T00:00:00Z', blocks: [], history: [], chat: [] })
  })
  const dir = join(root, 'articles', 'a_x')
  writeFileSync(join(dir, 'article.json'), '{broken')
  writeFileSync(join(dir, 'article.json.bak'), '{broken')
  const deps = { ctx: { get: () => null }, store: new Store(root), pipeline: { job: () => null } }
  const req = { url: '/dsh-xiaoyue-write-flow/state', method: 'GET', async *[Symbol.asyncIterator]() {} }
  let result
  await route(deps, req, { setHeader() {}, end(value) { result = JSON.parse(value) } })
  assert.deepEqual(result.storageProblems, ['稿件 a_x 已损坏，已改名保留，未加载'])
})

test('state 返回实时 preflight 结果，保存自定义提醒词后立即生效', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const longTitle = '一'.repeat(33)
  const link = ['https:', '', 'example.com', 'promo'].join('/')
  const article = createArticle({
    markdown: `# ${longTitle}\n\n正文里有外链 ${link} 和秘密代号需要复核。`,
  })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  async function request(path, payload) {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
    }
    let result
    await route(deps, req, { setHeader() {}, end(value) { result = JSON.parse(value) } })
    return result
  }

  const before = await request('state')
  const pf1 = before.current.preflight
  assert.equal(pf1.ok, true)
  assert.equal(pf1.counts.blocking, 0)
  const titleItem = pf1.items.find(item => item.id === 'title-draft-limit')
  assert.ok(titleItem)
  assert.equal(titleItem.severity, 'warn')
  assert.equal(titleItem.blockId, null)
  const linkItem = pf1.items.find(item => item.id === 'external-link')
  assert.ok(linkItem)
  assert.equal(linkItem.severity, 'warn')
  assert.equal(linkItem.blockId, article.blocks[0].id)
  assert.equal(pf1.items.some(item => item.id === 'custom-banned-word'), false)

  const saved = await request('settings', { preflightWords: ['秘密代号', '  秘密代号  '] })
  assert.deepEqual(saved.preflightWords, ['秘密代号'])

  const after = await request('state')
  const customItem = after.current.preflight.items.find(item => item.id === 'custom-banned-word')
  assert.ok(customItem)
  assert.equal(customItem.severity, 'warn')
  assert.equal(customItem.blockId, article.blocks[0].id)
  assert.deepEqual(after.mp, { name: '', headImg: '' })
  assert.equal('portraitUrl' in after, false)
})

test('wechat/verify 命中已保存 appId 时缓存头像到 state.mp，未保存 appId 不覆盖', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const base = 'https://example.com/'
  const avatarSaved = `${base}saved.png`
  const avatarTemp = `${base}temp.png`
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) {
      return Response.json({ access_token: target.includes('wx-saved') ? 't1' : 't2' })
    }
    if (target.includes('getaccountinfo')) {
      const isSaved = target.includes('t1')
      return Response.json({ nick_name: isSaved ? '主号' : '临时号', head_img: isSaved ? avatarSaved : avatarTemp })
    }
    throw new Error(`unexpected ${target}`)
  }
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null }, fetchImpl }
  const call = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
    }
    let out
    await route(deps, req, { setHeader() {}, end(value) { out = JSON.parse(value) } })
    return out
  }

  await call('settings', { mp: { name: '测试公众号', appId: 'wx-saved', appSecret: 'a'.repeat(32) } })
  const res1 = await call('wechat/verify', {})
  assert.equal(res1.ok, true)
  assert.equal(res1.headImg, avatarSaved)

  const s1 = await call('state')
  assert.deepEqual(s1.mp, { name: '测试公众号', headImg: avatarSaved })
  assert.equal('appId' in s1.mp, false)
  assert.equal('appSecret' in s1.mp, false)

  const res2 = await call('wechat/verify', { mpAppId: 'wx-temp', mpAppSecret: 'b'.repeat(32) })
  assert.equal(res2.headImg, avatarTemp)
  const s2 = await call('state')
  assert.deepEqual(s2.mp, { name: '测试公众号', headImg: avatarSaved })
})

test('wechat/verify 延迟返回时若已切换账号，文件锁内条件校验阻止把旧头像写到新账号', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const base = 'https://example.com/'
  const avatarA = `${base}account-a.png`
  let releaseVerifyA
  const gateA = new Promise(resolve => { releaseVerifyA = resolve })
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) {
      return Response.json({ access_token: 'tok-a' })
    }
    if (target.includes('getaccountinfo')) {
      await gateA
      return Response.json({ nick_name: '账号A', head_img: avatarA })
    }
    throw new Error(`unexpected ${target}`)
  }
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null }, fetchImpl }
  const call = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
    }
    let out
    await route(deps, req, { setHeader() {}, end(value) { out = JSON.parse(value) } })
    return out
  }

  await call('settings', { mp: { name: '账号A', appId: 'wx-a', appSecret: 'a'.repeat(32) } })
  const verifyPending = call('wechat/verify', {})

  // 验证 A 尚未返回时切换为账号 B
  await call('settings', { mp: { name: '账号B', appId: 'wx-b', appSecret: 'b'.repeat(32) } })
  releaseVerifyA()
  const verifyRes = await verifyPending
  assert.equal(verifyRes.ok, true)
  assert.equal(verifyRes.headImg, avatarA)

  const after = await call('state')
  assert.deepEqual(after.mp, { name: '账号B', headImg: '' })
  const saved = await readSettings(store.root)
  assert.equal(saved.mp.appId, 'wx-b')
  assert.equal(saved.mp.headImg, '')
})

test('articles/new 忽略请求体携带的旧稿件 id，始终生成新 ID 且不覆盖已有稿件', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const existing = createArticle({ markdown: '# 旧文章\n\n旧正文。' })
  await store.update(state => {
    state.articles.push(existing)
    state.currentId = existing.id
  })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null, draft() {}, titles() {} } }
  const call = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) },
    }
    let out
    await route(deps, req, { setHeader() {}, end(value) { out = JSON.parse(value) } })
    return out
  }

  // 模拟前端 act() 自动附带当前选中稿件的 id
  const created = await call('articles/new', { id: existing.id, markdown: '# 新导入文章\n\n新正文。', titles: false })
  assert.notEqual(created.current.id, existing.id)
  assert.equal(created.current.title, '新导入文章')
  assert.equal(created.articles.length, 2)
  assert.equal(new Set(created.articles.map(a => a.id)).size, 2)

  // 重新从磁盘加载，旧文章和新文章都完好保留
  const reloaded = await new Store(store.root).read()
  assert.equal(reloaded.articles.length, 2)
  assert.equal(reloaded.articles.find(a => a.id === existing.id)?.title, '旧文章')
  assert.equal(reloaded.articles.find(a => a.id === created.current.id)?.title, '新导入文章')
})

test('articles/redraft 让待写正文的稿件按原选题和素材重新开写，并拦住有正文、已归档或没有模型的稿件', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const blank = createArticle({ topic: 'OpenAI 刚发布的 Skydive 是什么', material: '- 备料想法' })
  const written = createArticle({ markdown: '# 已有正文\n\n正文。' })
  const archived = createArticle({ topic: '已归档空稿' })
  archived.archivedAt = '2026-12-18T08:00:00.000Z'
  await store.update(state => {
    state.articles.push(blank, written, archived)
    state.currentId = blank.id
  })
  const calls = []
  const ctxWithModel = { get: name => name === 'llm' ? {} : { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const deps = {
    ctx: ctxWithModel,
    store,
    pipeline: { job: () => null, draft: (...args) => calls.push(args), titles() {} },
  }
  const call = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: 'POST',
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(payload)) },
    }
    const res = { statusCode: 200, setHeader() {}, end(value) { this.body = JSON.parse(value) } }
    try {
      await route(deps, req, res)
      return res
    } catch (error) {
      return { statusCode: error.status ?? 500, body: { error: error.message } }
    }
  }

  const badAuto = await call('articles/redraft', { id: blank.id, auto: { cover: { style: '不存在的风格', count: 1 } } })
  assert.equal(badAuto.statusCode, 400)
  assert.match(badAuto.body.error, /封面风格不存在/)
  assert.equal(calls.length, 0)

  const ok = await call('articles/redraft', {
    id: blank.id,
    topic: '改过的选题',
    material: '改过的素材',
    reviewTopic: '工具实测',
    draftPlaceholders: true,
    screenshotPlaceholders: true,
    auto: { cover: { style: 'classic', count: 2 } },
  })
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(calls, [[blank.id, { draftPlaceholders: true, screenshotPlaceholders: true }]])
  const stored = (await store.read()).articles.find(a => a.id === blank.id)
  assert.equal(stored.topic, '改过的选题')
  assert.equal(stored.material, '改过的素材')
  assert.equal(stored.reviewTopic, '工具实测')
  assert.deepEqual(stored.autoGenerate, { cover: { style: 'classic', count: 2 } })

  calls.length = 0
  const withBody = await call('articles/redraft', { id: written.id })
  assert.equal(withBody.statusCode, 409)
  assert.match(withBody.body.error, /已经有正文/)
  const archivedRes = await call('articles/redraft', { id: archived.id })
  assert.equal(archivedRes.statusCode, 409)
  assert.match(archivedRes.body.error, /归档/)
  assert.equal(calls.length, 0)

  deps.ctx = { get: () => null }
  const noModel = await call('articles/redraft', { id: blank.id })
  assert.equal(noModel.statusCode, 400)
  assert.match(noModel.body.error, /还没有可用的模型/)
  assert.equal(calls.length, 0)
})

test('cover/square-focus 持久化 1:1 裁切焦点，并在 state.current 与列表元数据中同步回显', async () => {
  const { route } = await import('../src/host.js')
  const store = new Store(createTestRoot())
  const article = createArticle({ markdown: '# 封面焦点\n\n正文。' })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null, draft() {}, titles() {} } }
  const call = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload !== undefined ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload !== undefined) yield Buffer.from(JSON.stringify(payload)) },
    }
    const res = { statusCode: 200, setHeader() {}, end(value) { this.body = JSON.parse(value) } }
    await route(deps, req, res)
    return res
  }

  // 非法参数返回 400
  const bad = await call('cover/square-focus', { id: article.id, focus: 'not-a-number' })
  assert.equal(bad.statusCode, 400)

  // 保存靠左焦点 0 后，立即响应与重新读取 state 都保留 0
  const updated = await call('cover/square-focus', { id: article.id, focus: 0 })
  assert.equal(updated.statusCode, 200)
  assert.equal(updated.body.current.coverSquareFocus, 0)
  assert.equal(updated.body.articles[0].coverSquareFocus, 0)

  // 模拟页面重新加载 state
  const fresh = await call('state')
  assert.equal(fresh.body.current.coverSquareFocus, 0)
  assert.equal(fresh.body.articles[0].coverSquareFocus, 0)
})

import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/cli.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'
import { readStudioJob } from '../src/studio-store.js'
import { comicTags, graphicSuffix, SERIES_ANCHOR_PREFIX } from '../src/studio-prompt.js'
import { FIXTURE_PACK, makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

const SB002 = {
  id: 'SB-002', name: '四格起承转合', name_en: 'Four Panel', category: '漫画',
  image: 'https://example.invalid/images/layouts/SB-002/preview.webp',
  prompt_zh: '四格起承转合，四个等格依次承担铺垫、发展、转折和包袱',
  prompt_en: 'four-panel storyboard with setup, development, turn and punchline',
  keywords: ['漫画'],
}

function makeIo(extra = {}) {
  let out = ''
  let err = ''
  return {
    stdout: { write(s) { out += String(s) } },
    stderr: { write(s) { err += String(s) } },
    env: {},
    fetchImpl: async () => { throw new Error('unexpected fetch') },
    ...extra,
    read() { return { out, err } },
  }
}

async function callJson(args, extra = {}) {
  const io = makeIo(extra)
  const code = await runCli([...args, '--json'], io)
  const text = io.read().out.trim()
  let parsed = null
  try { parsed = JSON.parse(text) } catch { parsed = null }
  return { code, parsed, io }
}

function imageFetch({ delayMs = 0 } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = null
    try { body = init.body ? JSON.parse(init.body) : null } catch { body = init.body }
    calls.push({ url: String(url), body })
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG.toString('base64') }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setupRoot() {
  const root = await makeTempRoot('studio-comic-cli-')
  const packDir = await makeTempDir('studio-comic-cli-pack-')
  await writeFixturePack(packDir, { overrides: { layouts: [...FIXTURE_PACK.layouts, SB002] } })
  await updateSettings(root, {
    coverProvider: 'ark',
    arkKey: 'ark-cli-secret-key',
    arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
  })
  return root
}

function makeMockCtx(replyText) {
  const reply = typeof replyText === 'function' ? replyText : () => replyText
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-1' }) }
      if (name === 'llm') {
        return {
          async prepareCall(_opts, _sig, cb) {
            const controls = {
              config: {},
              async *stream() { yield { type: 'text-delta', text: String(reply()) }; yield { type: 'finish', reason: { kind: 'stop' } } },
            }
            return typeof cb === 'function' ? cb(controls) : controls
          },
        }
      }
      return null
    },
  }
}

test('studio plan CLI 漫图：页数校验、占位回退、AI 规划图型收紧与 human 输出', async () => {
  const root = await setupRoot()
  const tooFew = await callJson(['studio', 'plan', '--mode', 'comic', '--source', '小故事', '--pages', '1', '--data-dir', root])
  assert.equal(tooFew.code, 2)
  assert.match(tooFew.parsed.error, /漫图页数需为 2–12 之间的整数/)
  const tooMany = await callJson(['studio', 'plan', '--mode', 'comic', '--source', '小故事', '--pages', '13', '--data-dir', root])
  assert.equal(tooMany.code, 2)
  assert.match(tooMany.parsed.error, /漫图页数需为 2–12 之间的整数/)

  const fb = await callJson(['studio', 'plan', '--mode', 'comic', '--source', '小狐狸在雪地找月亮', '--pages', '2', '--layout-mode', 'none', '--data-dir', root])
  assert.equal(fb.code, 0)
  assert.equal(fb.parsed.source, 'fallback')
  assert.equal(fb.parsed.count, 2)
  assert.equal(fb.parsed.pages.length, 2)
  assert.ok(fb.parsed.pages.every(p => p.layout === 'SB-002'))
  assert.ok(fb.parsed.outline.includes('小狐狸'))

  const ai = await callJson(['studio', 'plan', '--mode', 'comic', '--source', '小狐狸找月亮', '--count', '2', '--layout-mode', 'ai', '--data-dir', root], {
    ctx: makeMockCtx(JSON.stringify({
      outline: '总纲：找到月亮',
      pages: [
        { title: '启程', theme: '小狐狸背包出发', text: '出发', layout: 'SB-001' },
        { title: '月夜', theme: '月下仰望', text: '月亮', layout: 'SC-001' },
      ],
    })),
  })
  assert.equal(ai.code, 0)
  assert.equal(ai.parsed.source, 'ai')
  assert.equal(ai.parsed.outline, '总纲：找到月亮')
  assert.equal(ai.parsed.pages[0].layout, 'SB-001')
  assert.equal(ai.parsed.pages[1].layout, 'SB-002')

  const humanIo = makeIo()
  assert.equal(await runCli([
    'studio', 'plan', '--mode', 'comic', '--source', '小狐狸', '--pages', '2', '--layout-mode', 'none', '--data-dir', root,
  ], humanIo), 0)
  assert.match(humanIo.read().out, /漫图规划（占位回退）：2 页/)
})

test('studio comic CLI：占位规划生成、旁白/气泡关闭、角色设定与 --out 导出', async () => {
  const root = await setupRoot()
  const outDir = await mkdtemp(join(tmpdir(), 'studio-comic-cli-out-'))
  const fetchImpl = imageFetch()
  const { code, parsed } = await callJson([
    'studio', 'comic', '--source', '小狐狸在雪地找月亮', '--pages', '2', '--layout', 'auto',
    '--narration', 'off', '--bubble', 'off', '--character', '小狐狸=红色围巾',
    '--out', outDir, '--data-dir', root,
  ], { fetchImpl })
  assert.equal(code, 0)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.pages.length, 2)
  assert.ok(parsed.outline)
  assert.equal(parsed.job.mode, 'comic')
  assert.equal(parsed.job.status, 'succeeded')
  assert.equal(parsed.job.seriesOutline, parsed.outline)
  assert.equal(parsed.job.recipe.comic.narration, false)
  assert.equal(parsed.job.recipe.comic.bubble, false)
  assert.deepEqual(parsed.job.recipe.comic.characterRefs, [{ name: '小狐狸', description: '红色围巾' }])
  assert.equal(fetchImpl.calls.length, 2)
  for (const call of fetchImpl.calls) {
    const prompt = call.body.prompt
    assert.ok(!prompt.includes('图片必须有文字'))
    assert.ok(!prompt.includes(graphicSuffix))
    assert.ok(prompt.includes(comicTags(false, false).zh))
    assert.ok(prompt.includes('【角色设定】（跨页保持外貌与服装一致）\n- 小狐狸：红色围巾'))
    assert.ok(prompt.includes(SERIES_ANCHOR_PREFIX))
  }
  assert.equal(parsed.files.length, 2)
  assert.deepEqual((await readdir(outDir)).sort(), parsed.files.map(f => f.split(/[\\/]/).pop()).sort())
  const onDisk = await readStudioJob(root, parsed.job.id)
  assert.equal(onDisk.mode, 'comic')
  assert.ok(!JSON.stringify(parsed).includes('ark-cli-secret-key'))
})

test('studio comic CLI：参数校验、--character 语法与参考图落盘、--article 读取', async () => {
  const root = await setupRoot()
  const noSource = await callJson(['studio', 'comic', '--pages', '2', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(noSource.code, 2)
  assert.equal(noSource.parsed.error, '请提供故事梗概或原文：使用 --source、--article 或 --topic。')
  const badPages = await callJson(['studio', 'comic', '--source', '故事', '--pages', '1', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badPages.code, 2)
  assert.match(badPages.parsed.error, /漫图页数需为 2–12 之间的整数/)
  const badLayout = await callJson(['studio', 'comic', '--source', '故事', '--layout', 'SB-999', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badLayout.code, 2)
  const badNarration = await callJson(['studio', 'comic', '--source', '故事', '--narration', 'maybe', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badNarration.code, 2)
  assert.equal(badNarration.parsed.error, '旁白开关只能是 on 或 off。')
  const badBubble = await callJson(['studio', 'comic', '--source', '故事', '--bubble', 'perhaps', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badBubble.code, 2)
  assert.equal(badBubble.parsed.error, '气泡开关只能是 on 或 off。')

  const tooManyChars = await callJson([
    'studio', 'comic', '--source', '故事',
    '--character', '甲=一', '--character', '乙=二', '--character', '丙=三', '--character', '丁=四',
    '--data-dir', root,
  ], { fetchImpl: imageFetch() })
  assert.equal(tooManyChars.code, 2)
  assert.equal(tooManyChars.parsed.error, '角色设定最多 3 个。')
  const badCharFormat = await callJson(['studio', 'comic', '--source', '故事', '--character', '没有等号', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badCharFormat.code, 2)
  assert.equal(badCharFormat.parsed.error, '--character 格式应为 name=描述[,参考图路径]。')
  const noName = await callJson(['studio', 'comic', '--source', '故事', '--character', '  =红围巾', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(noName.code, 2)
  assert.match(noName.parsed.error, /角色设定缺少名称/)
  const noDesc = await callJson(['studio', 'comic', '--source', '故事', '--character', '小狐狸=', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(noDesc.code, 2)
  assert.match(noDesc.parsed.error, /角色「小狐狸」缺少描述/)
  const missingRef = await callJson([
    'studio', 'comic', '--source', '故事', '--layout', 'SB-001',
    '--character', `小狐狸=红色围巾,${join(root, 'nope.png')}`, '--data-dir', root,
  ], { fetchImpl: imageFetch() })
  assert.equal(missingRef.code, 2)
  assert.match(missingRef.parsed.error, /找不到角色参考图/)

  const charDataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  const refPath = join(await makeTempDir('studio-comic-cli-ref-'), 'ref.png')
  await writeFile(refPath, TINY_PNG)
  const refFetch = imageFetch()
  const withRef = await callJson([
    'studio', 'comic', '--source', '小狐狸找月亮', '--pages', '2', '--layout', 'SB-001',
    '--character', `小狐狸=红色围巾,${refPath}`, '--data-dir', root,
  ], { fetchImpl: refFetch })
  assert.equal(withRef.code, 0)
  const cref = withRef.parsed.job.recipe.comic.characterRefs[0]
  assert.equal(cref.name, '小狐狸')
  assert.equal(cref.description, '红色围巾')
  assert.ok(cref.assetId)
  assert.equal(cref.refDataUrl, undefined)
  assert.equal(refFetch.calls.length, 2)
  assert.ok(refFetch.calls[0].body.prompt.includes('【角色设定】（跨页保持外貌与服装一致）\n- 小狐狸：红色围巾'))
  assert.equal(refFetch.calls[0].body.image, charDataUrl)
  assert.ok(!JSON.stringify(withRef.parsed).includes('ark-cli-secret-key'))

  const store = new Store(root)
  await store.update(state => {
    state.articles.push({ id: 'a_comic', title: '雪地故事', createdAt: '2026-12-16T00:00:00Z', blocks: [{ text: '小狐狸在雪地寻找月亮。' }], history: [] })
    state.currentId = 'a_comic'
  })
  const articleFetch = imageFetch()
  const fromArticle = await callJson(['studio', 'comic', '--article', 'a_comic', '--pages', '2', '--layout', 'SB-001', '--data-dir', root], { fetchImpl: articleFetch })
  assert.equal(fromArticle.code, 0)
  assert.ok(fromArticle.parsed.job.topic.includes('小狐狸在雪地寻找月亮。'))
  assert.ok(articleFetch.calls[0].body.prompt.includes('小狐狸在雪地寻找月亮。'))
  const missingArticle = await callJson(['studio', 'comic', '--article', 'a_nope', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(missingArticle.code, 2)
  assert.equal(missingArticle.parsed.error, '找不到稿件：a_nope')
})

test('studio comic CLI：配方 JSON 导入（不调模型、剥离旧参考图/assetId、页数校验与 fixed 覆盖）', async () => {
  const root = await setupRoot()
  const dir = await makeTempDir('studio-comic-cli-recipe-')
  const recipePath = join(dir, 'recipe.json')
  const doc = {
    v: 1,
    title: '导入的漫图',
    seriesOutline: '导入的总纲',
    recipe: {
      provider: 'ark', resolution: '2K', ratio: '3:4', style: 'FA-001', layout: 'SB-001', mode: 'graphic-text', language: 'zh',
      refs: [{ assetId: 'stale', role: 'style' }],
      comic: {
        narration: true,
        bubble: false,
        characterRefs: [{ name: '小狐狸', description: '红色围巾', assetId: 'stale-asset', refDataUrl: 'data:image/png;base64,AAAA' }],
      },
    },
    items: [
      { title: '第一页', theme: '清晨街道', text: '早安', layout: 'SC-001' },
      { title: '第二页', theme: '夜晚街角', text: '晚安', layout: 'SB-002' },
    ],
  }
  await writeFile(recipePath, JSON.stringify(doc))
  const fetchImpl = imageFetch()
  const ctx = makeMockCtx(() => { throw new Error('should not call model') })
  const { code, parsed } = await callJson([
    'studio', 'comic', '--source', '覆盖素材', '--pages', '5', '--recipe', recipePath, '--layout', 'SB-001', '--data-dir', root,
  ], { fetchImpl, ctx })
  assert.equal(code, 0)
  assert.equal(parsed.pages.length, 2)
  assert.equal(parsed.outline, '导入的总纲')
  assert.equal(parsed.job.recipe.style, 'FA-001')
  assert.deepEqual(parsed.job.recipe.refs, [])
  assert.equal(parsed.job.recipe.comic.narration, true)
  assert.equal(parsed.job.recipe.comic.bubble, false)
  assert.deepEqual(parsed.job.recipe.comic.characterRefs, [{ name: '小狐狸', description: '红色围巾' }])
  assert.equal(parsed.job.seriesOutline, '导入的总纲')
  assert.equal(fetchImpl.calls.length, 2)
  assert.ok(parsed.job.items.every(it => it.layout === 'SB-001'))
  for (const call of fetchImpl.calls) {
    assert.ok(call.body.prompt.includes(comicTags(true, false).zh))
    assert.ok(call.body.prompt.includes('【角色设定】（跨页保持外貌与服装一致）\n- 小狐狸：红色围巾'))
  }
  const stored = await readStudioJob(root, parsed.job.id)
  assert.ok(!JSON.stringify(stored).includes('stale-asset'))
  assert.ok(!JSON.stringify(stored).includes('refDataUrl'))

  const autoFetch = imageFetch()
  const auto = await callJson([
    'studio', 'comic', '--source', '覆盖素材', '--recipe', recipePath, '--layout', 'auto', '--data-dir', root,
  ], { fetchImpl: autoFetch, ctx })
  assert.equal(auto.code, 0)
  assert.equal(auto.parsed.pages.length, 2)
  assert.ok(auto.parsed.job.items.every(it => /^SB-\d{3}$/.test(it.layout)))
  assert.equal(auto.parsed.job.items[1].layout, 'SB-002')

  const manyPath = join(dir, 'many.json')
  await writeFile(manyPath, JSON.stringify({ recipe: {}, items: Array.from({ length: 13 }, (_, i) => ({ theme: `画面${i + 1}` })) }))
  const many = await callJson(['studio', 'comic', '--source', 'x', '--recipe', manyPath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(many.code, 2)
  assert.match(many.parsed.error, /漫图最多 12 页/)
  const onePath = join(dir, 'one.json')
  await writeFile(onePath, JSON.stringify({ items: [{ theme: '只有一页' }] }))
  const one = await callJson(['studio', 'comic', '--source', 'x', '--recipe', onePath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(one.code, 2)
  assert.equal(one.parsed.error, '漫图至少需要 2 页。')
  const noThemePath = join(dir, 'notheme.json')
  await writeFile(noThemePath, JSON.stringify({ items: [{ title: '', theme: '' }, { theme: '第二页' }] }))
  const noTheme = await callJson(['studio', 'comic', '--source', 'x', '--recipe', noThemePath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(noTheme.code, 2)
  assert.equal(noTheme.parsed.error, '配方文件第 1 页缺少主题。')
  const badPath = join(dir, 'bad.json')
  await writeFile(badPath, '{not json')
  const bad = await callJson(['studio', 'comic', '--source', 'x', '--recipe', badPath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(bad.code, 2)
})

test('studio comic CLI：--watch 输出进度、--sample-only 后 continue 补齐', async () => {
  const root = await setupRoot()
  const fetchImpl = imageFetch({ delayMs: 120 })
  const io = makeIo({ fetchImpl })
  const code = await runCli([
    'studio', 'comic', '--source', '小狐狸找月亮', '--pages', '2', '--layout', 'SB-001', '--sample-only', '--watch', '--data-dir', root,
  ], io)
  assert.equal(code, 0)
  const out = io.read().out
  assert.match(out, /\[(queued|running|succeeded|partial)\]/)
  assert.match(out, /完成 \d+\/\d+/)
  assert.match(out, /画室任务 .+状态：partial/)
  assert.equal(fetchImpl.calls.length, 1)
  const idMatch = out.match(/画室任务 (\S+)（/)
  assert.ok(idMatch)
  const jobId = idMatch[1]
  const sample = await readStudioJob(root, jobId)
  assert.equal(sample.sampleOnly, true)
  assert.equal(sample.status, 'partial')
  assert.ok(sample.anchorItemId)

  const resumeFetch = imageFetch()
  const resumed = await callJson(['studio', 'continue', jobId, '--data-dir', root], { fetchImpl: resumeFetch })
  assert.equal(resumed.code, 0)
  assert.equal(resumed.parsed.job.status, 'succeeded')
  assert.equal(resumed.parsed.job.sampleOnly, false)
  assert.equal(resumeFetch.calls.length, 1)
  assert.ok(String(resumeFetch.calls[0].body.image).startsWith('data:image/png;base64,'))
})

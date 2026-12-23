import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeStudioRecipe } from '../src/studio-options.js'
import { planComic, replanComicPage } from '../src/studio-planner.js'
import { composeStudioPrompt, pureSuffix } from '../src/studio-prompt.js'
import { startStudioJob, waitForStudioIdle } from '../src/studio-runner.js'
import { buildStudioJob, saveStudioJob, writeStudioRefImage } from '../src/studio-store.js'
import { makeTempRoot, TINY_PNG } from './studio-fixtures.mjs'

const scenes = [{ id: 'sea', name: '海边', description: '蓝色灯塔在右侧' }]
const characterRefs = [{ characterId: 'cat', name: '阿喵', description: '白猫' }]
const recipe = { comic: { book: true, characterRefs } }
const source = '阿喵出发了。海风吹起树叶。小船靠岸了。'

test('绘本规划：默认每页一图，角色与场景白名单，不接收分镜模板和对白', async () => {
  let prompt
  const result = await planComic({ recipe, source, scenes, count: 2, layoutMode: 'fixed' }, {
    callModelFn: async request => {
      prompt = request.user
      return JSON.stringify({ pages: [
        { theme: '猫登船', text: '出发了。', cast: [1], spread: true, sceneId: 'sea', dialogue: '你好', layout: 'SB-002' },
        { theme: '空港', text: '夜幕降临。', cast: [], spread: 'true', sceneId: 'unknown' },
      ] })
    },
  })
  assert.match(prompt, /纯旁白/)
  assert.match(prompt, /默认每页一图.*spread 一律为 false/)
  assert.match(prompt, /蓝色灯塔/)
  assert.doesNotMatch(prompt, /SB-/)
  assert.equal(result.mode, 'comic')
  assert.deepEqual(result.pages[0], { title: '第 1 页', theme: '猫登船', text: '出发了。', characterIds: ['cat'], spread: false, sceneId: 'sea', layout: 'none' })
  assert.equal(result.pages[1].sceneId, undefined)
  assert.equal(result.pages[1].spread, false)
  assert.deepEqual(result.pages[1].characterIds, [])
})

test('无模型时按原文分段；单页重规划保留手动跨页、空镜和场景', async () => {
  const { pages } = await planComic({ recipe, source, count: 3 })
  assert.deepEqual(pages.map(p => p.text), ['阿喵出发了。', '海风吹起树叶。', '小船靠岸了。'])
  assert.deepEqual(pages[0].characterIds, ['cat'])
  assert.deepEqual(pages.map(p => p.spread), [false, false, false])
  Object.assign(pages[0], { sceneId: 'sea', spread: true, characterIds: [] })
  for (const runtime of [{}, { callModelFn: async () => JSON.stringify({ theme: '海浪', cast: [1], spread: false, sceneId: '' }) }]) {
    const { page } = await replanComicPage({ recipe, source, scenes, pages, pageIndex: 0 }, runtime)
    assert.equal(page.sceneId, 'sea')
    assert.equal(page.spread, true)
    assert.deepEqual(page.characterIds, [])
  }
})

test('单页重规划保留手动单页设置，未设置时忽略模型跨页', async () => {
  for (const current of [{ spread: false }, {}]) {
    const pages = [current, {}]
    const { page } = await replanComicPage({ recipe, source, pages, pageIndex: 0 }, {
      callModelFn: async () => JSON.stringify({ theme: '海浪', spread: true }),
    })
    assert.equal(page.spread, false)
  }
})

test('普通漫图可选场景并在重规划中保留，仍使用漫画图型', async () => {
  const runtime = { callModelFn: async () => JSON.stringify([{ theme: '海风', sceneId: 'sea' }, { theme: '大山', sceneId: 'invalid' }]) }
  const { pages } = await planComic({ scenes, source, count: 2 }, runtime)
  assert.equal(pages[0].sceneId, 'sea')
  assert.equal(pages[1].sceneId, undefined)
  const { page } = await replanComicPage({ scenes, source, pages, pageIndex: 0 }, { callModelFn: async () => '{"theme":"浪花"}' })
  assert.equal(page.sceneId, 'sea')
  assert.equal(page.layout, 'SB-002')
  const { promptZh } = await composeStudioPrompt({}, { ...page, scene: scenes[0], layout: 'none' }, { mode: 'comic' })
  assert.match(promptZh, /固定场景.*海边.*蓝色灯塔/)
})

test('绘本强制纯图，保留人物并让跨页主体避开装订线', async () => {
  const normalized = await normalizeStudioRecipe({ ...recipe, layout: 'SB-002' })
  assert.equal(normalized.comic.book, true)
  const item = { mode: 'graphic-text', layout: 'SB-001', text: '不应送入图片', theme: '猫登船', ratio: '3:2', spread: true }
  const result = await composeStudioPrompt(normalized, item, { mode: 'comic', outline: '旅途' })
  assert.equal(result.mode, 'pure-image')
  assert.equal(result.refs.layout, null)
  assert.ok(result.promptZh.includes(pureSuffix))
  assert.match(result.promptZh, /阿喵/)
  assert.match(result.promptZh, /跨页.*中心装订线/)
  assert.match(result.promptEn, /center gutter/)
  assert.match(result.promptZh, /3:2/)
  assert.doesNotMatch(result.promptZh, /不应送入图片|图片必须有文字|排版图型|字重层级/)
})

test('模拟生成：角色主图、场景、角色次图依次占用参考图名额', async () => {
  const root = await makeTempRoot('studio-book-')
  const settings = { coverProvider: 'ark', arkKey: 'mock-key', arkModel: 'doubao-seedream-test' }
  const job = buildStudioJob({ mode: 'comic', recipe: { provider: 'ark', language: 'zh', comic: { book: true } }, items: [{ theme: '出海' }] })
  const { assetId } = await writeStudioRefImage(root, job.id, TINY_PNG, 'image/png')
  job.recipe.comic.characterRefs = [{ ...characterRefs[0], assetId, extraRefs: ['pose', 'outfit', 'excess'].map(type => ({ type, assetId })) }]
  job.items[0].scene = { ...scenes[0], assetId }
  await saveStudioJob(root, job)
  let body
  const fetchImpl = async (_, init) => {
    body = JSON.parse(init.body)
    return Response.json({ data: [{ b64_json: TINY_PNG.toString('base64') }] })
  }
  await startStudioJob({ root, jobId: job.id, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  assert.equal(body.image.length, 4)
  assert.match(body.prompt, /图 1：.*阿喵.*主图）\n图 2：场景参考\n图 3：.*pose）\n图 4：.*outfit）/)
  assert.match(body.prompt, /蓝色灯塔/)
  assert.doesNotMatch(body.prompt, /excess/)
})

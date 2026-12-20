import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { routeStudio } from '../src/studio-routes.js'
import { updateSettings } from '../src/settings.js'
import { normalizeComicCharacters } from '../src/studio-options.js'
import { readStudioJob, readStudioRefImage, saveStudioJob, studioJobFile, writeStudioRefImage } from '../src/studio-store.js'
import { waitForStudioIdle } from '../src/studio-runner.js'
import { SERIES_ANCHOR_PREFIX, comicCharacterNotes, comicTags, composeStudioPrompt, graphicSuffix, pureSuffix } from '../src/studio-prompt.js'
import { planComic, replanComicPage } from '../src/studio-planner.js'
import {
  COMIC_CHARACTER_LIMIT, COMIC_LAYOUT_RECOMMENDATIONS, clampComicCount, comicCharacterPayloads,
  comicPagePayload, createComicCharacter, createComicPage, parseImportedRecipe, validateComicCharacters, validateComicPages,
} from '../client/studio-model.js'
import { makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

function makeRes() {
  const headers = {}
  return {
    statusCode: 200,
    headers,
    headersSent: false,
    body: null,
    setHeader(key, value) { headers[String(key).toLowerCase()] = value },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) this.body = Buffer.isBuffer(chunk) ? chunk : (chunk instanceof Uint8Array ? Buffer.from(chunk) : Buffer.from(String(chunk)))
      this.headersSent = true
      return this
    },
  }
}

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function call(deps, method, target, body) {
  const url = new URL(target, 'http://local')
  const path = url.pathname.replace(/^\//, '')
  const req = { method, url: `/dsh-xiaoyue-write-flow/${path}${url.search}` }
  const res = makeRes()
  const helpers = { json, readBuffer: async () => Buffer.alloc(0), readJson: async () => body ?? {} }
  await routeStudio(deps, req, res, path, url, helpers)
  const type = res.headers['content-type'] ?? ''
  let parsed = null
  if (type.includes('application/json') && res.body) parsed = JSON.parse(res.body.toString('utf8'))
  return { status: res.statusCode, json: parsed, headers: res.headers, body: res.body }
}

function pngReply(buffer = TINY_PNG) {
  return new Response(JSON.stringify({ data: [{ b64_json: buffer.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function imageFetch({ handler } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = init.body
    try { body = init.body ? JSON.parse(init.body) : null } catch {}
    calls.push({ url: String(url), body })
    if (handler) {
      const custom = await handler(body, calls.length)
      if (custom) return custom
    }
    return pngReply()
  }
  fetchImpl.calls = calls
  return fetchImpl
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
              async *stream() {
                yield { type: 'text-delta', text: String(reply()) }
                yield { type: 'finish', reason: { kind: 'stop' } }
              },
            }
            return typeof cb === 'function' ? cb(controls) : controls
          },
        }
      }
      return null
    },
  }
}

function unzipStore(buf) {
  const files = []
  let off = 0
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8)
    const size = buf.readUInt32LE(off + 18)
    const nameLen = buf.readUInt16LE(off + 26)
    const extraLen = buf.readUInt16LE(off + 28)
    const name = buf.subarray(off + 30, off + 30 + nameLen).toString('utf8')
    const start = off + 30 + nameLen + extraLen
    files.push({ name, method, data: buf.subarray(start, start + size) })
    off = start + size
  }
  return files
}

async function setup({ pack = true, settings = {}, fetchImpl, ctx } = {}) {
  const root = await makeTempRoot('studio-comic-')
  let packDir = ''
  if (pack) packDir = await writeFixturePack(await makeTempDir('studio-comic-pack-'))
  await updateSettings(root, {
    coverProvider: 'ark', arkKey: 'ark-comic-secret-key', arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
    ...settings,
  })
  const deps = { store: { root }, env: {}, hostLabel: 'dsh', ownerId: null, fetchImpl, ctx }
  return { root, packDir, deps }
}

const BASE_RECIPE = { provider: 'ark', resolution: '2K', ratio: '3:4', style: '', layout: 'none', mode: 'graphic-text', language: 'zh' }

test('comicTags 四组合与 composeStudioPrompt 漫画分支：旁白关闭不出现“图片必须有文字”', async () => {
  assert.deepEqual(comicTags(true, true), {
    zh: '【漫画文字规则】允许使用旁白框与对话气泡，文字要短，不写长段解说。',
    en: '[Comic lettering] Narration boxes and speech bubbles are allowed. Keep text short; no long explanatory paragraphs.',
  })
  assert.deepEqual(comicTags(false, true), {
    zh: '【漫画文字规则】禁止讲解类旁白框，只允许角色对白气泡，文字要短。',
    en: '[Comic lettering] No explanatory narration boxes. Only character dialogue bubbles are allowed, kept short.',
  })
  assert.deepEqual(comicTags(false, false), {
    zh: '【漫画文字规则】纯视觉无字漫画，不画旁白框与对话气泡，只用画面动作、神态与环境叙事。',
    en: '[Comic lettering] Silent visual comic. No narration boxes or speech bubbles; tell the story purely with action, expression and environment.',
  })
  assert.deepEqual(comicTags(true, false), {
    zh: '【漫画文字规则】允许叙述性旁白框，不画对话气泡。',
    en: '[Comic lettering] Narrative caption boxes are allowed. Do not draw speech bubbles.',
  })

  const recipe = {
    ...BASE_RECIPE,
    comic: { narration: true, bubble: true, characterRefs: [{ name: '小狐狸', description: '红色围巾' }] },
  }
  const ctxBase = {
    root: '', catalog: null, mode: 'comic', attachments: [],
    characters: [{ name: '小狐狸', description: '红色围巾' }],
    prevTheme: '上一页画面', outline: '全组总纲', blocklist: [],
  }
  const full = await composeStudioPrompt(recipe, { title: '第一页', theme: '小狐狸在雪地找月亮', text: '你好', layout: 'none' }, ctxBase)
  assert.equal(full.language, 'zh')
  assert.equal(full.prompt, full.promptZh)
  assert.ok(full.promptZh.includes(graphicSuffix))
  assert.ok(full.promptZh.includes(comicTags(true, true).zh))
  assert.ok(full.promptZh.includes('【角色设定】（跨页保持外貌与服装一致）\n- 小狐狸：红色围巾'))
  assert.ok(full.promptZh.includes('【上一页剧情摘要】上一页画面'))
  assert.ok(full.promptZh.includes(`${SERIES_ANCHOR_PREFIX}全组总纲`))
  assert.ok(full.promptZh.includes('画面文案：你好'))
  assert.ok(full.promptEn.includes(comicTags(true, true).en))

  const offRecipe = { ...recipe, comic: { ...recipe.comic, narration: false, bubble: false } }
  const noText = await composeStudioPrompt(offRecipe, { theme: '雪地', layout: 'none' }, { ...ctxBase, prevTheme: '' })
  assert.ok(!noText.promptZh.includes(graphicSuffix))
  assert.ok(!noText.promptZh.includes('图片必须有文字'))
  assert.ok(noText.promptZh.includes(comicTags(false, false).zh))
  assert.ok(noText.promptZh.includes(comicTags(false, false).zh))
  assert.ok(!noText.promptZh.includes(comicTags(true, true).zh))
  assert.ok(noText.promptEn.includes(comicTags(false, false).en))

  const narrationOnly = await composeStudioPrompt(offRecipe, { theme: '雪地', layout: 'none', narration: true, bubble: true }, { ...ctxBase, prevTheme: '' })
  assert.ok(narrationOnly.promptZh.includes(graphicSuffix))
  assert.ok(narrationOnly.promptZh.includes(comicTags(true, true).zh))

  const bubbleOnly = await composeStudioPrompt(offRecipe, { theme: '雪地', layout: 'none', narration: false, bubble: true }, { ...ctxBase, prevTheme: '' })
  assert.ok(!bubbleOnly.promptZh.includes('图片必须有文字'))
  assert.ok(bubbleOnly.promptZh.includes(comicTags(false, true).zh))

  const captionOnly = await composeStudioPrompt(recipe, { theme: '雪地', layout: 'none', narration: true, bubble: false }, { ...ctxBase, prevTheme: '' })
  assert.ok(captionOnly.promptZh.includes(graphicSuffix))
  assert.ok(captionOnly.promptZh.includes(comicTags(true, false).zh))

  const pure = await composeStudioPrompt(BASE_RECIPE, { theme: '雪地', layout: 'none', mode: 'pure-image' }, { root: '', catalog: null, mode: 'single', attachments: [], blocklist: [] })
  assert.ok(pure.promptZh.includes(pureSuffix))
  assert.ok(!pure.promptZh.includes(graphicSuffix))
})

test('planComic：角色 cast 映射、空镜与画面名称推断', async () => {
  const recipe = { comic: { characterRefs: [{ characterId: 'c1', name: '小狐狸' }, { characterId: 'c2', name: '小熊' }] } }
  const result = await planComic({ source: '故事', count: 3, recipe }, { callModelFn: async () => JSON.stringify({ outline: '总纲', pages: [
    { theme: '小狐狸出发', cast: ['1'] },
    { theme: '森林空镜', cast: [] },
    { theme: '小熊等待' },
  ] }) })
  assert.deepEqual(result.pages.map(page => page.characterIds), [['c1'], [], ['c2']])

  const invalid = await planComic({ source: '故事', count: 2, recipe }, { callModelFn: async () => JSON.stringify({ pages: [
    { theme: '小狐狸', cast: ['不存在'] },
    { theme: '未知画面', cast: ['?'] },
  ] }) })
  assert.deepEqual(invalid.pages[0].characterIds, ['c1'])
  assert.equal('characterIds' in invalid.pages[1], false)
})

test('replanComicPage：参数校验、占位回退、图型收紧与上下页/总纲/角色截断注入', async () => {
  await assert.rejects(replanComicPage({ source: '   ', pageIndex: 0 }, {}), /请提供故事梗概或原文。/)
  await assert.rejects(replanComicPage({ source: '故事', pages: [{ theme: 'a' }, { theme: 'b' }], pageIndex: 2 }, {}), /页码不正确。/)
  await assert.rejects(replanComicPage({ source: '故事', pageIndex: -1 }, {}), /页码不正确。/)
  await assert.rejects(replanComicPage({ source: '故事', pageIndex: 12 }, {}), /页码不正确。/)
  await assert.rejects(replanComicPage({ source: '故事', pageIndex: 0, layoutMode: 'fixed', fixedLayout: '' }, {}), /固定图型编号/)

  const fb = await replanComicPage({
    source: '故事', pages: [{ theme: '一' }, { theme: '二' }, { theme: '三' }], pageIndex: 2,
    layoutMode: 'ai', recipe: { layout: 'none' },
  }, {})
  assert.equal(fb.mode, 'comic')
  assert.equal(fb.source, 'fallback')
  assert.equal(fb.pageIndex, 2)
  assert.equal(fb.total, 3)
  assert.equal(fb.page.title, '第 3 页')
  assert.equal(fb.page.layout, 'SB-002')

  const seen = []
  const runtime = {
    callModelFn: async (req) => {
      seen.push(req)
      return JSON.stringify({ title: '月夜', theme: '小狐狸抬头看月亮', text: '月亮真圆', layout: 'SC-001' })
    },
  }
  const ai = await replanComicPage({
    source: '小狐狸找月亮',
    pages: [{ title: '一', theme: '出发' }, { title: '二', theme: '原画面' }, { title: '三', theme: '回家' }],
    pageIndex: 1, layoutMode: 'ai', recipe: { layout: 'none' },
    outline: '全组总纲', characterNotes: ['小狐狸：红色围巾'], catalog: null,
  }, runtime)
  assert.equal(ai.source, 'ai')
  assert.equal(ai.pageIndex, 1)
  assert.equal(ai.total, 3)
  assert.equal(ai.page.title, '月夜')
  assert.equal(ai.page.theme, '小狐狸抬头看月亮')
  assert.equal(ai.page.text, '月亮真圆')
  assert.equal(ai.page.layout, 'SB-002')
  assert.equal(seen[0].task, 'studio-comic-plan-page')
  assert.equal(seen[0].maxTokens, 1400)
  assert.ok(seen[0].system.includes('只输出 JSON'))
  assert.ok(seen[0].user.includes('第 2 页'))
  assert.ok(seen[0].user.includes('全组总纲：全组总纲'))
  assert.ok(seen[0].user.includes('上一页画面（本页需自然承接）：出发'))
  assert.ok(seen[0].user.includes('本页原画面：原画面'))
  assert.ok(seen[0].user.includes('下一页画面（本页需做好铺垫）：回家'))
  assert.ok(seen[0].user.includes('角色设定：小狐狸：红色围巾'))
  assert.ok(seen[0].user.includes('SB-001=四格漫画') || seen[0].user.includes('SB-002'))

  const selectedSeen = []
  const selected = await replanComicPage({
    source: '故事', pages: [{ theme: '一', characterIds: [] }, { theme: '二' }], pageIndex: 0,
    recipe: { comic: { characterRefs: [{ characterId: 'c1', name: '小狐狸' }] } },
  }, { callModelFn: async (request) => { selectedSeen.push(request); return JSON.stringify({ theme: '小狐狸出现', cast: ['1'] }) } })
  assert.deepEqual(selected.page.characterIds, [])
  assert.ok(selectedSeen[0].user.includes('必须严格遵守'))

  const validRuntime = { callModelFn: async () => JSON.stringify({ title: '月夜', theme: '月下', layout: 'SB-001' }) }
  const valid = await replanComicPage({
    source: '故事', pages: [{ theme: '一' }, { theme: '二' }], pageIndex: 0, layoutMode: 'ai', catalog: null,
  }, validRuntime)
  assert.equal(valid.page.layout, 'SB-001')

  const fixed = await replanComicPage({
    source: '故事', pages: [{ theme: '一' }, { theme: '二' }], pageIndex: 0, layoutMode: 'fixed', fixedLayout: 'SB-001', catalog: null,
  }, { callModelFn: async () => JSON.stringify({ title: 'X', theme: 'Y', layout: 'SC-001' }) })
  assert.equal(fixed.page.layout, 'SB-001')

  const longSeen = []
  await replanComicPage({
    source: '长'.repeat(9000),
    pages: [{ theme: '前'.repeat(200) }, { theme: '本'.repeat(400) }, { theme: '后'.repeat(200) }],
    pageIndex: 1, layoutMode: 'ai', outline: '纲'.repeat(500), catalog: null,
  }, { callModelFn: async (req) => { longSeen.push(req); return '{}' } })
  const user = longSeen[0].user
  assert.ok(user.includes('长'.repeat(8000)))
  assert.ok(!user.includes('长'.repeat(8001)))
  assert.ok(user.includes(`上一页画面（本页需自然承接）：${'前'.repeat(120)}`))
  assert.ok(!user.includes('前'.repeat(121)))
  assert.ok(user.includes(`下一页画面（本页需做好铺垫）：${'后'.repeat(120)}`))
  assert.ok(user.includes(`全组总纲：${'纲'.repeat(420)}`))
  assert.ok(!user.includes('纲'.repeat(421)))
})

test('漫图路由：规划回退与 SB 图型收紧、单页重规划草稿与任务模式、页数校验', async () => {
  const { deps, root } = await setup({ fetchImpl: imageFetch() })

  const fb = await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: '小狐狸找月亮', count: 3, layoutMode: 'none', recipe: BASE_RECIPE })
  assert.equal(fb.status, 200)
  assert.equal(fb.json.mode, 'comic')
  assert.equal(fb.json.source, 'fallback')
  assert.equal(fb.json.pages.length, 3)
  assert.ok(fb.json.pages.every(p => p.layout === 'SB-002'))
  assert.ok(fb.json.outline.length > 0)
  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: 'x', count: 1, recipe: BASE_RECIPE })).status, 400)
  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: 'x', count: 13, recipe: BASE_RECIPE })).status, 400)
  const noSource = await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: '', count: 2, recipe: BASE_RECIPE })
  assert.equal(noSource.status, 400)
  assert.equal(noSource.json.error, '请提供故事梗概或原文。')

  const fixed = await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: '小狐狸', count: 2, layoutMode: 'fixed', fixedLayout: 'SB-001', recipe: BASE_RECIPE })
  assert.equal(fixed.status, 200)
  assert.ok(fixed.json.pages.every(p => p.layout === 'SB-001'))

  const aiReply = JSON.stringify({
    outline: 'AI 总纲',
    pages: [
      { title: '启程', theme: '小狐狸背包出发', text: '出发', layout: 'SB-001' },
      { title: '月夜', theme: '看见月亮', layout: 'SC-001' },
    ],
  })
  const aiDeps = { ...deps, ctx: makeMockCtx(aiReply) }
  const ai = await call(aiDeps, 'POST', 'studio/plan', { mode: 'comic', source: '小狐狸找月亮', count: 2, layoutMode: 'ai', recipe: BASE_RECIPE })
  assert.equal(ai.status, 200)
  assert.equal(ai.json.source, 'ai')
  assert.equal(ai.json.pages[0].title, '启程')
  assert.equal(ai.json.pages[0].layout, 'SB-001')
  assert.equal(ai.json.pages[1].layout, 'SB-002')
  assert.equal(ai.json.outline, 'AI 总纲')

  const draft = await call(aiDeps, 'POST', 'studio/replan-page', {
    source: '小狐狸找月亮',
    pages: [{ title: '一', theme: '出发' }, { title: '二', theme: '月夜' }, { title: '三', theme: '回家' }],
    pageIndex: 1, layoutMode: 'fixed', fixedLayout: 'SB-001', recipe: BASE_RECIPE,
  })
  assert.equal(draft.status, 200)
  assert.equal(draft.json.source, 'ai')
  assert.equal(draft.json.pageIndex, 1)
  assert.equal(draft.json.page.title, '启程')
  assert.equal(draft.json.page.layout, 'SB-001')

  const badPages = await call(deps, 'POST', 'studio/replan-page', { source: '故事', pages: 'oops', pageIndex: 0, recipe: BASE_RECIPE })
  assert.equal(badPages.status, 400)
  assert.equal(badPages.json.error, '分镜页格式不正确。')
  const manyPages = await call(deps, 'POST', 'studio/replan-page', {
    source: '故事', pages: Array.from({ length: 13 }, (_, i) => ({ theme: `页${i + 1}` })), pageIndex: 0, recipe: BASE_RECIPE,
  })
  assert.equal(manyPages.status, 400)
  assert.match(manyPages.json.error, /画室最多支持 12 张/)
  const badIndex = await call(deps, 'POST', 'studio/replan-page', {
    source: '故事', pages: [{ theme: '一' }, { theme: '二' }], pageIndex: 2, recipe: BASE_RECIPE,
  })
  assert.equal(badIndex.status, 400)
  assert.equal(badIndex.json.error, '页码不正确。')

  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'comic', title: '小狐狸找月亮', topic: '小狐狸找月亮', seriesOutline: '全组总纲',
    recipe: BASE_RECIPE,
    items: [
      { title: '一', theme: '出发', text: '开始', layout: 'SB-002' },
      { title: '二', theme: '月夜', text: '看月亮', layout: 'SB-002' },
    ],
  })
  assert.equal(created.status, 200)
  const job = created.json.job
  assert.equal(job.mode, 'comic')
  assert.equal(job.seriesOutline, '全组总纲')
  assert.equal(job.items.length, 2)
  assert.equal((await call(deps, 'POST', 'studio/create', { mode: 'comic', topic: 'x', recipe: BASE_RECIPE, items: [{ theme: 'a' }] })).json.error, '漫图至少需要 2 页。')

  const notFound = await call(deps, 'POST', 'studio/replan-page', { id: job.id, itemId: 'missingitem', recipe: BASE_RECIPE })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.json.error, '找不到这一页。')
  const stored = await readStudioJob(root, job.id)
  stored.items[0].status = 'running'
  await saveStudioJob(root, stored)
  const running = await call(deps, 'POST', 'studio/replan-page', { id: job.id, itemId: job.items[0].id, recipe: BASE_RECIPE })
  assert.equal(running.status, 409)
  assert.equal(running.json.error, '正在生成的条目不能修改。')

  const cur = await readStudioJob(root, job.id)
  cur.items[0].status = 'succeeded'
  cur.items[0].prompt = 'old prompt'
  cur.items[0].error = 'old error'
  await saveStudioJob(root, cur)
  const replanned = await call(aiDeps, 'POST', 'studio/replan-page', { id: job.id, itemId: job.items[0].id, recipe: BASE_RECIPE })
  assert.equal(replanned.status, 200)
  assert.equal(replanned.json.pageIndex, 0)
  assert.equal(replanned.json.page.title, '启程')
  assert.equal(replanned.json.job.items[0].title, '启程')
  assert.equal(replanned.json.job.items[0].status, 'pending')
  assert.equal(replanned.json.job.items[0].prompt, '')
  assert.equal(replanned.json.job.items[0].error, '')

  const short = await call(deps, 'POST', 'studio/update', { id: job.id, items: [{ id: job.items[0].id, title: '一', theme: '出发' }] })
  assert.equal(short.status, 400)
  assert.equal(short.json.error, '漫图至少需要 2 页。')
  const upd = await call(deps, 'POST', 'studio/update', {
    id: job.id,
    recipe: { ...BASE_RECIPE, comic: { narration: false, bubble: true, characterRefs: [] } },
    items: [
      { id: job.items[0].id, title: '改写', theme: '新画面', text: '新文字', layout: 'SB-002' },
      { id: job.items[1].id, title: '二', theme: '月夜', text: '看月亮', layout: 'SB-002' },
    ],
  })
  assert.equal(upd.status, 200)
  assert.equal(upd.json.job.recipe.comic.narration, false)
  assert.equal(upd.json.job.recipe.comic.bubble, true)
  assert.equal(upd.json.job.items[0].title, '改写')
  assert.equal(upd.json.job.items[0].status, 'pending')
})

test('角色库：AI 角色卡、标准形象、附图、关系和按页出场贯穿生成与回存', async () => {
  const fetchImpl = imageFetch()
  const ctx = makeMockCtx(JSON.stringify({ name: '小白', description: '白色短毛', tags: ['猫', '猫'] }))
  const { deps, root } = await setup({ fetchImpl, ctx })
  const post = async (path, body) => {
    const response = await call(deps, 'POST', `studio/${path}`, body)
    assert.equal(response.status, 200, response.json?.error)
    return response.json
  }
  const { character } = await post('character/generate', { kind: 'card', brief: '猫咪兄弟' })
  assert.deepEqual(character.tags, ['猫'])
  const first = `data:image/png;base64,${Buffer.concat([TINY_PNG, Buffer.from('1')]).toString('base64')}`
  const second = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  const { character: a } = await post('character/save', { ...character, refDataUrl: first, references: [{ type: 'side', label: '侧面', refDataUrl: second }] })
  const { character: b } = await post('character/save', { name: '小黑', description: '黑色短毛', relations: [{ targetId: a.id, label: '双胞胎兄弟' }] })
  const refs = comicCharacterPayloads([a, b].map(c => createComicCharacter(c, c.id)))
  const { job } = await post('create', { mode: 'comic', recipe: { ...BASE_RECIPE, comic: { characterRefs: refs } }, items: [[a.id, b.id], [a.id], []].map(characterIds => ({ characterIds, theme: '窗边', layout: 'SB-001' })) })
  const saved = job.recipe.comic.characterRefs[0]
  assert.equal(saved.characterId, a.id)
  assert.ok(saved.assetId)
  assert.equal(saved.extraRefs[0].type, 'side')
  assert.deepEqual((await readStudioRefImage(root, job.id, saved.extraRefs[0].assetId)).buffer, TINY_PNG)
  await post('start', { id: job.id })
  await waitForStudioIdle(root)
  const done = await readStudioJob(root, job.id)
  assert.equal(done.status, 'succeeded')
  assert.match(done.items[0].prompt, /双胞胎兄弟/)
  assert.doesNotMatch(done.items[1].prompt, /黑色短毛|双胞胎兄弟/)
  assert.doesNotMatch(done.items[2].prompt, /白色短毛|黑色短毛/)
  const image = await call(deps, 'GET', `studio/character/result?job=${job.id}&item=${done.items[0].id}`)
  assert.equal(image.json.refDataUrl, second)
  await post('character/save', { ...a, refDataUrl: image.json.refDataUrl })
  const detail = await call(deps, 'GET', `studio/character/detail?id=${a.id}`)
  assert.equal(detail.json.character.versions[0].refDataUrl, first)
  assert.equal(detail.json.character.references[0].refDataUrl, second)
  const thumbnail = await call(deps, 'GET', `studio/character/image?id=${a.id}`)
  assert.deepEqual(thumbnail.body, TINY_PNG)
  const state = await call(deps, 'GET', 'studio/state')
  assert.equal(state.json.characters.find(c => c.id === a.id).versionCount, 1)
  assert.ok(!JSON.stringify(state.json.characters).includes('base64'))
})

test('漫图角色参考落盘、旁白关闭提示词、角色/锚点参考注入与单页 ZIP', async () => {
  const fetchImpl = imageFetch()
  const { deps, root } = await setup({ fetchImpl })
  const charDataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  const recipe = {
    ...BASE_RECIPE,
    comic: { narration: false, bubble: false, characterRefs: [{ name: '小狐狸', description: '红色围巾', refDataUrl: charDataUrl }] },
  }
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'comic', title: '小狐狸找月亮', topic: '小狐狸在雪地找月亮', seriesOutline: '全组总纲：找到月亮',
    recipe,
    items: [
      { title: '出发', theme: '小狐狸在雪地出发', text: '', layout: 'SB-001' },
      { title: '月夜', theme: '小狐狸抬头看月亮', text: '', layout: 'SB-001' },
    ],
  })
  assert.equal(created.status, 200)
  const job = created.json.job
  assert.equal(job.recipe.comic.narration, false)
  assert.equal(job.recipe.comic.bubble, false)
  const cref = job.recipe.comic.characterRefs[0]
  assert.equal(cref.name, '小狐狸')
  assert.equal(cref.description, '红色围巾')
  assert.ok(cref.assetId)
  assert.equal(cref.refDataUrl, undefined)
  const refFile = await readStudioRefImage(root, job.id, cref.assetId)
  assert.deepEqual(refFile.buffer, TINY_PNG)
  const rawJob = await readFile(studioJobFile(root, job.id), 'utf8')
  assert.ok(!rawJob.includes('data:image'))
  assert.ok(!rawJob.includes('refDataUrl'))

  const badRef = await call(deps, 'POST', 'studio/create', {
    mode: 'comic', topic: 'x', recipe: { ...BASE_RECIPE, comic: { characterRefs: [{ name: '甲', description: '乙', refDataUrl: 'data:text/plain;base64,QQ==' }] } },
    items: [{ theme: 'a' }, { theme: 'b' }],
  })
  assert.equal(badRef.status, 400)
  assert.equal(badRef.json.error, '角色参考图仅支持 PNG、JPEG 或 WebP 图片。')

  const started = await call(deps, 'POST', 'studio/start', { id: job.id })
  assert.equal(started.status, 200)
  assert.equal(await waitForStudioIdle(root), true)
  const done = await readStudioJob(root, job.id)
  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 2)

  const p1 = fetchImpl.calls[0].body
  assert.ok(!p1.prompt.includes('图片必须有文字'))
  assert.ok(!p1.prompt.includes(graphicSuffix))
  assert.ok(p1.prompt.includes(comicTags(false, false).zh))
  assert.ok(p1.prompt.includes('【角色设定】（跨页保持外貌与服装一致）\n- 小狐狸：红色围巾'))
  assert.ok(p1.prompt.includes(SERIES_ANCHOR_PREFIX))
  assert.ok(p1.prompt.includes('全组总纲：找到月亮'))
  assert.ok(p1.prompt.includes('小狐狸在雪地出发'))
  assert.ok(!p1.prompt.includes('【上一页剧情摘要】'))
  assert.equal(p1.image, charDataUrl)

  const p2 = fetchImpl.calls[1].body
  assert.ok(p2.prompt.includes('【上一页剧情摘要】小狐狸在雪地出发'))
  assert.ok(p2.prompt.includes(comicTags(false, false).zh))
  assert.ok(!p2.prompt.includes('图片必须有文字'))
  assert.ok(Array.isArray(p2.image))
  assert.equal(p2.image.length, 2)
  assert.ok(p2.image.every(x => String(x).startsWith('data:image/png;base64,')))
  assert.ok(p2.image.includes(charDataUrl))
  assert.equal(done.items[0].prompt, p1.prompt)
  assert.equal(done.items[1].prompt, p2.prompt)

  const zipAll = await call(deps, 'GET', `studio/zip?id=${encodeURIComponent(job.id)}`)
  assert.equal(zipAll.status, 200)
  const allFiles = unzipStore(zipAll.body)
  assert.equal(allFiles.filter(f => f.name.startsWith('images/')).length, 2)
  assert.ok(!JSON.stringify(JSON.parse(allFiles[0].data.toString('utf8'))).includes('refDataUrl'))
  assert.ok(!zipAll.body.toString('utf8').includes(charDataUrl))

  const z1 = await call(deps, 'GET', `studio/zip?id=${encodeURIComponent(job.id)}&item=${encodeURIComponent(done.items[0].id)}`)
  assert.equal(z1.status, 200)
  assert.equal(z1.headers['content-disposition'], `attachment; filename="studio-${job.id.slice(0, 8)}-${done.items[0].id.slice(0, 8)}.zip"`)
  const z1files = unzipStore(z1.body)
  assert.deepEqual(z1files.map(f => f.name), ['job.json', `images/01-${done.items[0].id}.png`])
  const z1doc = JSON.parse(z1files[0].data.toString('utf8'))
  assert.equal(z1doc.items.length, 1)
  assert.equal(z1doc.items[0].title, '出发')
  assert.equal(z1doc.items[0].image, `images/01-${done.items[0].id}.png`)

  const badItem = await call(deps, 'GET', `studio/zip?id=${encodeURIComponent(job.id)}&item=${encodeURIComponent('../evil')}`)
  assert.equal(badItem.status, 400)
  assert.equal(badItem.json.error, '图片编号不正确。')
  const missingItem = await call(deps, 'GET', `studio/zip?id=${encodeURIComponent(job.id)}&item=missingitem`)
  assert.equal(missingItem.status, 404)
  assert.equal(missingItem.json.error, '找不到这张图片。')
})

test('客户端漫图模型：页数/分镜页/角色设定校验与引用上限', () => {
  assert.deepEqual(COMIC_LAYOUT_RECOMMENDATIONS, ['SB-002', 'SB-001', 'SB-003', 'SB-006', 'SB-007'])
  assert.equal(COMIC_CHARACTER_LIMIT, 3)
  assert.equal(clampComicCount(1), 2)
  assert.equal(clampComicCount(0), 2)
  assert.equal(clampComicCount(99), 12)
  assert.equal(clampComicCount('abc'), 6)
  assert.equal(clampComicCount(undefined), 6)
  assert.equal(clampComicCount(3.9), 3)
  assert.equal(clampComicCount(5, 8), 5)
  assert.equal(clampComicCount(9, 8), 8)
  assert.equal(clampComicCount(5, 1), 2)

  const page = createComicPage({ title: ' 标题 '.repeat(30), theme: '主'.repeat(400), text: '字'.repeat(500), layout: ' SB-001 ', narration: false, bubble: true }, 'p_1')
  assert.equal(page.key, 'p_1')
  assert.equal(page.title.length, 60)
  assert.equal(page.theme.length, 300)
  assert.equal(page.text.length, 400)
  assert.equal(page.layout, 'SB-001')
  assert.equal(page.narration, false)
  assert.equal(page.bubble, true)
  const plain = createComicPage({ title: '一', theme: '画面' }, 'p_2')
  assert.equal('narration' in plain, false)
  assert.equal('bubble' in plain, false)

  assert.deepEqual(comicPagePayload({ title: ' 标题 ', theme: ' 画面 ', text: ' 文字 ', layout: ' SB-002 ', narration: false }), {
    title: '标题', theme: '画面', text: '文字', layout: 'SB-002', narration: false,
  })
  const payload = comicPagePayload({ title: 'a', theme: 'b' })
  assert.equal('narration' in payload, false)
  assert.equal('bubble' in payload, false)

  assert.equal(validateComicPages([]), '还没有分镜页，请先 AI 规划或添加一页')
  assert.equal(validateComicPages([{ theme: 'a' }]), '漫图至少需要 2 页')
  assert.equal(validateComicPages(Array.from({ length: 13 }, () => ({ theme: 'a' }))), '漫图最多 12 页')
  assert.equal(validateComicPages(Array.from({ length: 4 }, () => ({ theme: 'a' })), 3), '漫图最多 3 页')
  assert.equal(validateComicPages([{ title: '', theme: '' }, { title: '二', theme: 'b' }]), '第 1 页缺少画面')
  assert.equal(validateComicPages([{ title: '一', theme: '' }, { title: '', theme: '画面' }]), '')

  const character = createComicCharacter({ name: '名'.repeat(80), description: '述'.repeat(500), refDataUrl: 'data:image/png;base64,AA' }, 'c_1')
  assert.equal(character.key, 'c_1')
  assert.equal(character.name.length, 60)
  assert.equal(character.description.length, 400)
  assert.equal(character.refDataUrl, 'data:image/png;base64,AA')
  assert.equal(createComicCharacter({ name: '甲', description: '乙', refDataUrl: 123 }).refDataUrl, '')

  assert.equal(validateComicCharacters([]), '')
  assert.equal(validateComicCharacters([{ name: '甲', description: '一' }, { name: '乙', description: '二' }, { name: '丙', description: '三' }]), '')
  assert.equal(validateComicCharacters([{ name: '甲', description: '一' }, { name: '乙', description: '二' }, { name: '丙', description: '三' }, { name: '丁', description: '四' }]), '角色设定最多 3 个')
  assert.equal(validateComicCharacters([{ name: '', description: '' }, { name: '', description: '只有描述' }]), '第 1 个角色缺少名称')
  assert.equal(validateComicCharacters([{ name: '小狐狸', description: '' }]), '角色「小狐狸」缺少描述')
  assert.equal(validateComicCharacters([{ name: '小狐狸', description: '围巾' }, { name: '', description: '' }]), '')

  assert.deepEqual(comicCharacterPayloads([
    { name: ' 小狐狸 ', description: ' 红色围巾 ', refDataUrl: 'data:image/png;base64,AA' },
    { name: '', description: '跳过' },
    { name: '甲', description: '乙', assetId: 'r_1' },
  ]), [
    { name: '小狐狸', description: '红色围巾', refDataUrl: 'data:image/png;base64,AA' },
    { name: '甲', description: '乙', assetId: 'r_1' },
  ])
  const payloads = comicCharacterPayloads([{ name: '甲', description: '乙' }])
  assert.equal('assetId' in payloads[0], false)
  assert.equal('refDataUrl' in payloads[0], false)
})

test('漫图配方往返保留临时角色、库 ID、出场选择和独立的锁定字段', async () => {
  const a = createComicCharacter({
    name: '阿茶', description: '短发', identity: '画家', outfit: '白裙', palette: '湖蓝', personality: '腼腆', notes: '左撇子', role: 'protagonist',
    locks: { appearance: false, outfit: false, palette: true, personality: true },
    relations: [{ targetId: 'b', label: '同窗', other: '忽略' }], references: [{ file: 'local' }], refDataUrl: 'data:image/png;base64,AA',
  }, 'temp')
  const b = createComicCharacter({ id: 'b', name: '阿冬', description: '长发', useReferences: false, refDataUrl: a.refDataUrl }, 'key')
  const payload = comicCharacterPayloads([a, b])
  assert.equal(payload[0].description, '短发')
  assert.equal(payload[0].refDataUrl, a.refDataUrl)
  assert.equal(payload[0].useReferences, true)
  assert.equal(payload[0].references, undefined)
  assert.equal(payload[0].libraryId, undefined)
  assert.deepEqual(payload[0].relations, [{ targetId: 'b', label: '同窗' }])
  assert.equal(payload[1].libraryId, 'b')
  assert.equal(payload[1].refDataUrl, undefined)
  const refs = normalizeComicCharacters(payload)
  const recipe = { ...BASE_RECIPE, comic: { characterRefs: refs } }
  const parsed = parseImportedRecipe({ mode: 'comic', recipe, items: [{ characterIds: ['temp'] }, { characterIds: [] }] })
  assert.deepEqual(parsed.cards.map(p => comicPagePayload(p).characterIds), [['temp'], []])
  assert.deepEqual(normalizeComicCharacters(comicCharacterPayloads(parsed.characters)), refs)
  assert.deepEqual(refs.map(c => c.characterId), ['temp', 'b'])
  const notes = comicCharacterNotes(refs, ['temp', 'b']).join('')
  assert.match(notes, /画家.*主角.*湖蓝.*腼腆.*左撇子.*阿冬.*同窗/)
  assert.doesNotMatch(notes, /短发|白裙/)
  assert.doesNotMatch(comicCharacterNotes(refs, ['temp']).join(''), /阿冬|同窗/)
  assert.deepEqual(comicCharacterNotes(refs, []), [])
  for (const ids of [[], ['missing']]) {
    const result = await composeStudioPrompt(recipe, { characterIds: ids }, { mode: 'comic' })
    assert.doesNotMatch(result.promptZh, /角色设定|阿茶|阿冬/)
  }
  const empty = await composeStudioPrompt(recipe, {}, { mode: 'comic', characters: [] })
  assert.doesNotMatch(empty.promptZh, /角色设定/)
})

test('漫图按页分配角色参考图：主图优先、禁用全部图片并限制数量', async () => {
  const fetchImpl = imageFetch()
  const { deps, root } = await setup({ fetchImpl })
  const characterRefs = ['甲', '乙', '丙'].map(name => ({ name, characterId: name, description: '旅人', useReferences: name !== '丙' }))
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'comic', topic: '旅行', recipe: { ...BASE_RECIPE, comic: { characterRefs } },
    items: [{ theme: '出发', characterIds: ['甲', '乙', '丙'] }, { theme: '空镜', characterIds: [] }],
  })
  const job = await readStudioJob(root, created.json.job.id)
  for (const c of job.recipe.comic.characterRefs) {
    c.assetId = (await writeStudioRefImage(root, job.id, TINY_PNG, 'image/png')).assetId
    c.extraRefs = ['pose', 'outfit', 'excess'].map(type => ({ type, assetId: c.assetId }))
  }
  await saveStudioJob(root, job)
  await call(deps, 'POST', 'studio/start', { id: job.id })
  assert.equal(await waitForStudioIdle(root), true)
  const [first, second] = fetchImpl.calls.map(c => c.body)
  assert.equal(first.image.length, 4)
  assert.match(first.prompt, /图 1：.*甲.*主图）\n图 2：.*乙.*主图）\n图 3：.*甲.*pose）\n图 4：.*甲.*outfit）/)
  assert.doesNotMatch(first.prompt, /丙 ·|excess/)
  assert.doesNotMatch(second.prompt, /角色设定|甲 ·|乙 ·|丙 ·/)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeStudio } from '../src/studio-routes.js'
import { updateSettings } from '../src/settings.js'
import { readStudioJob } from '../src/studio-store.js'
import { waitForStudioIdle } from '../src/studio-runner.js'
import { SERIES_ANCHOR_PREFIX, SERIES_SINGLE_FRAME_RULE_ZH, anchorDirective } from '../src/studio-prompt.js'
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
  const root = await makeTempRoot('studio-series-')
  let packDir = ''
  if (pack) packDir = await writeFixturePack(await makeTempDir('studio-series-pack-'))
  await updateSettings(root, {
    coverProvider: 'ark', arkKey: 'ark-series-secret-key', arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
    ...settings,
  })
  const deps = { store: { root }, env: {}, hostLabel: 'dsh', ownerId: null, fetchImpl, ctx }
  return { root, packDir, deps }
}

const BASE_RECIPE = { provider: 'ark', resolution: '2K', ratio: '3:4', style: '', layout: 'none', mode: 'graphic-text', language: 'zh' }
const CARDS = [
  { title: '早安', theme: '清晨街道', text: '今天也要加油', layout: 'none' },
  { title: '午后', theme: '午后公园', text: '慢一点也很好', layout: 'none' },
  { title: '夜晚', theme: '夜晚阳台', text: '晚安', layout: 'none' },
]

test('studio/plan：模式校验、无模型占位回退、AI 输出与推荐、非法入参 400', async () => {
  const { deps, root } = await setup({ fetchImpl: imageFetch() })
  const fb = await call(deps, 'POST', 'studio/plan', { mode: 'series', topic: '城市一天', count: 3, layoutMode: 'none', recipe: BASE_RECIPE })
  assert.equal(fb.status, 200)
  assert.equal(fb.json.source, 'fallback')
  assert.equal(fb.json.cards.length, 3)
  assert.ok(fb.json.seriesOutline.includes('本套共 3 张系列图'))
  assert.ok(!fb.json.seriesOutline.includes('城市一天'))
  assert.deepEqual(await readStudioJob(root, fb.json.cards?.[0]?.id ?? 'x').catch(() => null), null)

  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'series', topic: '城市一天', count: 0 })).status, 400)
  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'series', topic: '城市一天', count: 13 })).status, 400)
  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'photo', topic: 'x', count: 2 })).json.error, '规划模式只能是 series 或 comic。')
  assert.equal((await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: '故事', count: 1 })).status, 400)

  const aiDeps = { ...deps, ctx: makeMockCtx(JSON.stringify({
    cards: [{ title: '晨光', theme: '清晨街角', layout: 'SC-001' }, { theme: '午后的长椅' }],
    recommended: { style: 'FA-001', layout: 'SC-021', color: 'C-01' },
  })) }
  const ai = await call(aiDeps, 'POST', 'studio/plan', { mode: 'series', topic: '城市一天', count: 2, layoutMode: 'ai', recipe: BASE_RECIPE })
  assert.equal(ai.status, 200)
  assert.equal(ai.json.source, 'ai')
  assert.equal(ai.json.cards[0].layout, 'SC-001')
  assert.deepEqual(ai.json.recommended, { style: 'FA-001', layout: 'SC-021', color: 'C-01' })

  const comic = await call(deps, 'POST', 'studio/plan', { mode: 'comic', source: '小狐狸找月亮', count: 2, recipe: BASE_RECIPE })
  assert.equal(comic.status, 200)
  assert.equal(comic.json.pages.length, 2)
  assert.ok(comic.json.pages.every(p => p.layout === 'SB-002'))
  assert.ok(comic.json.outline.length > 0)
})

test('studio/csv：内容校验、13 行整组拒绝、合法导入 200', async () => {
  const { deps } = await setup({ fetchImpl: imageFetch() })
  assert.equal((await call(deps, 'POST', 'studio/csv', {})).json.error, 'CSV 内容不能为空。')
  const ok = await call(deps, 'POST', 'studio/csv', { csv: '主题,文案,图型\n清晨街道,早安,SC-001\n午后公园,慢一点,SC-021' })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json.cards.map(c => c.layout), ['SC-001', 'SC-021'])
  const thirteen = ['主题,文案'].concat(Array.from({ length: 13 }, (_, i) => `画面${i + 1},文案${i + 1}`)).join('\n')
  const tooMany = await call(deps, 'POST', 'studio/csv', { csv: thirteen })
  assert.equal(tooMany.status, 400)
  assert.match(tooMany.json.error, /系列图最多 12 张（当前 CSV 有 13 行）/)
})

test('studio/create 系列：空分镜/13 项 400、12 项 200、自动生成总纲、sampleOnly 与非 series 不补总纲', async () => {
  const { deps } = await setup({ fetchImpl: imageFetch() })
  const empty = await call(deps, 'POST', 'studio/create', { mode: 'series', recipe: BASE_RECIPE, items: [] })
  assert.equal(empty.status, 400)
  assert.equal(empty.json.error, '请先规划分镜或填写分镜内容。')
  const tooMany = await call(deps, 'POST', 'studio/create', { mode: 'series', recipe: BASE_RECIPE, items: Array.from({ length: 13 }, (_, i) => ({ theme: `主题${i + 1}` })) })
  assert.equal(tooMany.status, 400)
  assert.equal(tooMany.json.error, '画室最多支持 12 张。')
  const twelve = await call(deps, 'POST', 'studio/create', { mode: 'series', recipe: BASE_RECIPE, topic: '十二张', items: Array.from({ length: 12 }, (_, i) => ({ title: `第${i + 1}杯`, theme: `咖啡${i + 1}` })) })
  assert.equal(twelve.status, 200)
  assert.equal(twelve.json.job.items.length, 12)
  assert.ok(twelve.json.job.seriesOutline.includes('本套共 12 张系列图'))
  assert.ok(!twelve.json.job.seriesOutline.includes('十二张'))
  assert.ok(twelve.json.job.seriesOutline.length <= 420)

  const sample = await call(deps, 'POST', 'studio/create', { mode: 'series', topic: '样张', recipe: BASE_RECIPE, items: CARDS, page: { sampleOnly: true, anchorIndex: 1 } })
  assert.equal(sample.status, 200)
  assert.equal(sample.json.job.sampleOnly, true)
  assert.equal(sample.json.job.anchorIndex, 1)
  const single = await call(deps, 'POST', 'studio/create', { mode: 'single', topic: '单张', recipe: BASE_RECIPE })
  assert.equal(single.status, 200)
  assert.equal(single.json.job.seriesOutline, '')
})

test('系列样张流程：先出锚点张 1 次、anchorItemId 写回、继续后其余附锚点与总纲提示词', async () => {
  const fetchImpl = imageFetch()
  const { deps, root } = await setup({ fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', { mode: 'series', topic: '城市一天', recipe: BASE_RECIPE, items: CARDS, page: { sampleOnly: true, anchorIndex: 1 } })
  const job = created.json.job
  const anchorItem = job.items[1]

  const started = await call(deps, 'POST', 'studio/start', { id: job.id, sampleOnly: true })
  assert.equal(started.status, 200)
  assert.equal(started.json.job.sampleOnly, true)
  assert.equal(await waitForStudioIdle(root), true)
  let current = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(current.status, 'partial')
  assert.equal(current.anchorItemId, anchorItem.id)
  assert.equal(current.items[1].status, 'succeeded')
  assert.equal(current.items[0].status, 'pending')
  assert.equal(current.items[2].status, 'pending')
  const firstPrompt = fetchImpl.calls[0].body.prompt
  assert.ok(firstPrompt.includes(SERIES_ANCHOR_PREFIX))
  assert.ok(firstPrompt.includes('本套共 3 张系列图'))
  assert.ok(firstPrompt.includes(SERIES_SINGLE_FRAME_RULE_ZH))
  // 系列锚点只保留整套一致性与单张独立规则，不泄露其他张的主题；当前张自己的主题正常保留。
  assert.ok(firstPrompt.includes('午后公园'))
  assert.ok(!firstPrompt.includes('清晨街道'))
  assert.ok(!firstPrompt.includes('夜晚阳台'))
  assert.ok(!firstPrompt.includes(anchorDirective(1)))
  assert.ok(!fetchImpl.calls[0].body.image)

  const cont = await call(deps, 'POST', 'studio/continue', { id: job.id })
  assert.equal(cont.status, 200)
  assert.equal(cont.json.job.sampleOnly, false)
  assert.equal(await waitForStudioIdle(root), true)
  current = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 3)
  assert.equal(current.status, 'succeeded')
  assert.ok(current.items.every(it => it.status === 'succeeded'))
  assert.ok(current.items.every(it => it.prompt.includes(SERIES_ANCHOR_PREFIX)))
  assert.ok(current.items.every(it => it.prompt.includes(SERIES_SINGLE_FRAME_RULE_ZH)))
  assert.ok(current.items.every(it => !it.prompt.includes('母题：')))
  assert.ok(current.items[0].prompt.includes(anchorDirective(1)))
  assert.ok(current.items[2].prompt.includes(anchorDirective(1)))
  for (const c of fetchImpl.calls.slice(1)) {
    assert.ok(c.body.prompt.includes(anchorDirective(1)))
    assert.ok(String(c.body.image).startsWith('data:image/png;base64,'))
  }
  assert.equal(current.items[0].prompt, fetchImpl.calls[1].body.prompt)
  assert.equal(current.items[2].prompt, fetchImpl.calls[2].body.prompt)
})

test('样张失败门禁：不跑批量 409、无新增请求，重试样张成功后再继续批量', async () => {
  let failNext = true
  const fetchImpl = imageFetch({
    handler: async () => {
      if (!failNext) return null
      failNext = false
      return new Response(JSON.stringify({ error: { message: 'upstream overloaded ark-series-secret-key' } }), { status: 500, headers: { 'content-type': 'application/json' } })
    },
  })
  const { deps, root } = await setup({ fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', { mode: 'series', topic: '城市一天', recipe: BASE_RECIPE, items: CARDS, page: { sampleOnly: true } })
  const job = created.json.job
  await call(deps, 'POST', 'studio/start', { id: job.id, sampleOnly: true })
  assert.equal(await waitForStudioIdle(root), true)
  const failed = await readStudioJob(root, job.id)
  assert.equal(failed.items[0].status, 'failed')
  assert.ok(!failed.items[0].error.includes('ark-series-secret-key'))
  assert.equal(failed.anchorItemId ?? null, null)
  assert.equal(fetchImpl.calls.length, 1)

  const blocked = await call(deps, 'POST', 'studio/start', { id: job.id, sampleOnly: false })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.json.error, '首张样张尚未生成成功，请先重试样张。')
  assert.equal(fetchImpl.calls.length, 1)
  const blockedRetry = await call(deps, 'POST', 'studio/retry', { id: job.id, itemId: failed.items[1].id })
  assert.equal(blockedRetry.status, 409)

  const retried = await call(deps, 'POST', 'studio/retry', { id: job.id, all: true })
  assert.equal(retried.status, 200)
  assert.equal(retried.json.job.sampleOnly, true)
  assert.equal(retried.json.job.stage, 'sample')
  assert.equal(await waitForStudioIdle(root), true)
  const sampled = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(sampled.items[0].status, 'succeeded')
  assert.equal(sampled.anchorItemId, sampled.items[0].id)
  assert.equal(sampled.items[1].status, 'pending')

  const batch = await call(deps, 'POST', 'studio/start', { id: job.id, sampleOnly: false })
  assert.equal(batch.status, 200)
  assert.equal(await waitForStudioIdle(root), true)
  const done = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 4)
  assert.equal(done.status, 'succeeded')
})

test('批量生成：单张失败继续其余、状态 partial、可单张重试成功', async () => {
  let failMiddle = true
  const fetchImpl = imageFetch({
    handler: async (_body, count) => {
      if (failMiddle && count === 2) {
        failMiddle = false
        return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429, headers: { 'content-type': 'application/json' } })
      }
      return null
    },
  })
  const { deps, root } = await setup({ fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', { mode: 'series', topic: '城市一天', recipe: BASE_RECIPE, items: CARDS })
  const job = created.json.job
  await call(deps, 'POST', 'studio/start', { id: job.id })
  assert.equal(await waitForStudioIdle(root), true)
  const after = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 3)
  assert.equal(after.status, 'partial')
  assert.deepEqual(after.items.map(it => it.status), ['succeeded', 'failed', 'succeeded'])
  assert.ok(after.items[1].error.length > 0)

  const retried = await call(deps, 'POST', 'studio/retry', { id: job.id, itemId: after.items[1].id })
  assert.equal(retried.status, 200)
  assert.equal(await waitForStudioIdle(root), true)
  const fixed = await readStudioJob(root, job.id)
  assert.equal(fixed.status, 'succeeded')
  assert.ok(fixed.items.every(it => it.status === 'succeeded'))
})

test('导出：ZIP 含 job.json 与图片、不含 Key/绝对路径；导出配方仅含安全字段', async () => {
  const fetchImpl = imageFetch()
  const { deps, root, packDir } = await setup({ fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'series', title: '城市一天', topic: '城市一天',
    recipe: { ...BASE_RECIPE, apiKey: 'should-not-export', extra: '温柔', refs: [{ role: 'style', path: 'C:/secret/ref.png' }, { role: 'style', url: 'https://example.com/a.png' }] },
    items: CARDS,
  })
  const job = created.json.job
  await call(deps, 'POST', 'studio/start', { id: job.id })
  assert.equal(await waitForStudioIdle(root), true)
  const finished = await readStudioJob(root, job.id)
  assert.equal(finished.status, 'succeeded')

  const zipRes = await call(deps, 'GET', `studio/zip?id=${encodeURIComponent(job.id)}`)
  assert.equal(zipRes.status, 200)
  assert.equal(zipRes.headers['content-type'], 'application/zip')
  assert.equal(zipRes.headers['content-disposition'], `attachment; filename="studio-${job.id.slice(0, 8)}.zip"`)
  assert.equal(zipRes.headers['cache-control'], 'no-store')
  const raw = zipRes.body
  const files = unzipStore(raw)
  const names = files.map(f => f.name)
  assert.ok(names[0] === 'job.json')
  assert.equal(names.filter(n => n.startsWith('images/')).length, 3)
  assert.ok(files.every(f => f.method === 0))
  const doc = JSON.parse(files[0].data.toString('utf8'))
  assert.equal(doc.v, 1)
  assert.equal(doc.mode, 'series')
  assert.equal(doc.seriesOutline, finished.seriesOutline)
  assert.equal(doc.recipe.extra, '温柔')
  assert.equal(doc.recipe.apiKey, undefined)
  assert.ok(doc.items.every(it => it.prompt.includes(SERIES_ANCHOR_PREFIX) && it.prompt.includes(SERIES_SINGLE_FRAME_RULE_ZH)))
  const img = files.find(f => f.name.startsWith('images/01-'))
  assert.ok(img)
  assert.deepEqual(Buffer.from(img.data), TINY_PNG)
  const text = raw.toString('utf8')
  assert.ok(!text.includes('ark-series-secret-key'))
  assert.ok(!text.includes('should-not-export'))
  assert.ok(!text.includes('C:/secret'))
  assert.ok(!raw.includes(Buffer.from(root)))
  assert.ok(!raw.includes(Buffer.from(packDir)))

  const exported = await call(deps, 'POST', 'studio/export-recipe', { id: job.id })
  assert.equal(exported.status, 200)
  assert.equal(exported.json.recipe.v, 1)
  assert.equal(exported.json.recipe.mode, 'series')
  assert.equal(exported.json.recipe.items.length, 3)
  assert.equal(exported.json.recipe.items[0].title, '早安')
  const exportedText = JSON.stringify(exported.json)
  assert.ok(!exportedText.includes('ark-series-secret-key'))
  assert.ok(!exportedText.includes('C:/secret'))
  assert.ok(!exportedText.includes('ark-series-'))
})

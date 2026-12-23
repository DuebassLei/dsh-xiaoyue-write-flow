import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { limitStudioHistory, routeStudio } from '../src/studio-routes.js'
import { updateSettings } from '../src/settings.js'
import { createZip } from '../src/zip.js'
import { buildStudioJob, readStudioJob, saveStudioJob, readStudioItemImage } from '../src/studio-store.js'
import { waitForStudioIdle } from '../src/studio-runner.js'
import { makePackFetch, makeTempDir, makeTempRoot, makeWebp, packTextFiles, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

test('历史按功能分别限制数量并保留原有排序和改图任务', () => {
  const jobs = Array.from({ length: 35 }, (_, index) => [
    { id: `single-${index}`, mode: 'single' },
    { id: `series-${index}`, mode: 'series' },
    { id: `comic-${index}`, mode: 'comic' },
    { id: `book-${index}`, mode: 'comic', recipe: { comic: { book: {} } } },
    { id: `edit-${index}`, mode: 'edit' },
  ]).flat()
  const limited = limitStudioHistory(jobs)
  assert.equal(limited.length, 150)
  assert.deepEqual(limited, jobs.slice(0, 150))
})

function makeRes() {
  const headers = {}
  return {
    statusCode: 200,
    headers,
    headersSent: false,
    body: null,
    setHeader(key, value) { headers[String(key).toLowerCase()] = value },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) this.body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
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

function arkingFetch() {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let parsed = init.body
    try { parsed = init.body ? JSON.parse(init.body) : null } catch {}
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: parsed })
    return pngReply()
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setup({ pack = true, settings = {}, fetchImpl } = {}) {
  const root = await makeTempRoot('studio-routes-')
  let packDir = ''
  if (pack) packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  await updateSettings(root, {
    coverProvider: 'ark', arkKey: 'ark-route-secret-key', arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
    ...settings,
  })
  const deps = { store: { root }, env: {}, hostLabel: 'dsh', ownerId: null, fetchImpl }
  return { root, packDir, deps }
}

const BASE_RECIPE = { provider: 'ark', resolution: '2K', ratio: '3:4', style: '', layout: 'none', mode: 'graphic-text', language: 'zh' }

test('GET state / catalog：离线与就绪两态、按类别筛选、非法类别 400', async () => {
  const offlineRoot = await makeTempRoot('studio-routes-offline-')
  const offlineDeps = { store: { root: offlineRoot }, env: { HANDRAW_BUILTIN: '0' }, hostLabel: 'dsh', ownerId: null }
  const st = await call(offlineDeps, 'GET', 'studio/state')
  assert.equal(st.status, 200)
  assert.equal(st.json.pack.ready, false)
  assert.ok(Array.isArray(st.json.options.providers) || typeof st.json.options === 'object')
  assert.deepEqual(st.json.jobs, [])
  const catOffline = await call(offlineDeps, 'GET', 'studio/catalog')
  assert.equal(catOffline.status, 200)
  assert.equal(catOffline.json.ready, false)

  const { deps } = await setup()
  const cat = await call(deps, 'GET', 'studio/catalog')
  assert.equal(cat.status, 200)
  assert.equal(cat.json.ready, true)
  assert.equal(cat.json.counts.styles, 2)
  assert.ok(cat.json.styles.some((s) => s.id === 'FA-001'))
  assert.ok(cat.json.layouts.some((l) => l.id === 'SC-001'))
  const stylesOnly = await call(deps, 'GET', 'studio/catalog?kind=style')
  assert.equal(stylesOnly.status, 200)
  assert.equal(stylesOnly.json.kind, 'style')
  assert.equal(stylesOnly.json.styles.length, 2)
  assert.equal(stylesOnly.json.layouts, undefined)
  assert.ok(Array.isArray(stylesOnly.json.localStyles))
  const badKind = await call(deps, 'GET', 'studio/catalog?kind=galaxy')
  assert.equal(badKind.status, 400)
  assert.equal(badKind.json.error, '未知素材类别。')
  const stReady = await call(deps, 'GET', 'studio/state')
  assert.equal(stReady.status, 200)
  assert.equal(stReady.json.pack.ready, true)
  assert.ok(stReady.json.options)
})

test('GET state：历史摘要只带已完成图片，供小图预览', async () => {
  const { root, deps } = await setup()
  const job = buildStudioJob({
    mode: 'series',
    title: '雨夜便利店',
    items: [{ title: '第一张', theme: '雨夜' }, { title: '第二张', theme: '店门' }],
  })
  job.items[0].status = 'succeeded'
  job.items[0].file = 'image-a.png'
  job.items[0].prompt = '雨夜便利店，暖黄灯光'
  job.items[1].status = 'failed'
  job.items[1].file = null
  await saveStudioJob(root, job)
  const st = await call(deps, 'GET', 'studio/state')
  assert.equal(st.status, 200)
  const summary = st.json.jobs.find(item => item.id === job.id)
  assert.equal(summary.previews.length, 1)
  assert.equal(summary.previews[0].itemId, job.items[0].id)
  assert.equal(summary.previews[0].title, job.items[0].title)
  assert.equal(summary.previews[0].prompt, '雨夜便利店，暖黄灯光')
  assert.equal(JSON.stringify(summary).includes('image-a.png'), false)
})

test('GET pack-image：非法编号/类别拒绝、离线 404、未知编号 404、合法图片直读本地资源只读', async () => {
  const offline = { store: { root: await makeTempRoot('studio-routes-offline2-') }, env: { HANDRAW_BUILTIN: '0' }, hostLabel: 'dsh', ownerId: null }
  assert.equal((await call(offline, 'GET', 'studio/pack-image?kind=style&id=FA-001')).status, 404)
  assert.equal((await call(offline, 'GET', 'studio/pack-image?kind=nope&id=FA-001')).json.error, '未知素材类别。')
  assert.equal((await call(offline, 'GET', 'studio/pack-image?kind=style&id=..%2F..%2Fetc%2Fpasswd')).status, 400)
  assert.equal((await call(offline, 'GET', 'studio/pack-image?kind=style&id=FA-001%00')).status, 400)

  const { deps, packDir } = await setup({ pack: true })
  const bad = await call(deps, 'GET', 'studio/pack-image?kind=style&id=..%2Fsecret')
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error, '资源编号不正确。')
  const unknown = await call(deps, 'GET', 'studio/pack-image?kind=style&id=FA-999')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.error, '未知的资源编号。')
  const ok = await call(deps, 'GET', 'studio/pack-image?kind=style&id=FA-001')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['content-type'], 'image/webp')
  assert.equal(ok.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(ok.body, makeWebp(40))
  const before = await stat(join(packDir, 'images'))
  assert.equal(before.isDirectory(), true)
  assert.equal((await call(deps, 'GET', 'studio/pack-image?kind=style&id=FA-001')).body.length, makeWebp(40).length)
})

test('POST sync-pack：来源校验、GitHub 失败自动回退 Gitee、全部失败 502 并写本机缓存', async () => {
  const root = await makeTempRoot('studio-routes-sync-')
  const deps = { store: { root }, env: {}, hostLabel: 'dsh', ownerId: null }
  const badSource = await call(deps, 'POST', 'studio/sync-pack', { source: 'ftp' })
  assert.equal(badSource.status, 400)
  assert.equal(badSource.json.error, '资源包来源不正确。')

  const fallbackFetch = makePackFetch({ failHosts: ['raw.githubusercontent.com'] })
  const synced = await call({ ...deps, fetchImpl: fallbackFetch }, 'POST', 'studio/sync-pack', { source: 'auto' })
  assert.equal(synced.status, 200)
  assert.equal(synced.json.source, 'gitee')
  assert.equal(synced.json.version, 'test-1')
  assert.ok(synced.json.files >= 4)

  const cat = await call(deps, 'GET', 'studio/catalog')
  assert.equal(cat.status, 200)
  assert.equal(cat.json.ready, true)
  assert.equal(cat.json.version, 'test-1')
  const imgFetch = makePackFetch({ imageBuffer: makeWebp(64) })
  const img = await call({ ...deps, fetchImpl: imgFetch }, 'GET', 'studio/pack-image?kind=style&id=FA-001')
  assert.equal(img.status, 200)
  assert.deepEqual(img.body, makeWebp(64))

  const failAll = await call({ ...deps, fetchImpl: makePackFetch({ fail: true }) }, 'POST', 'studio/sync-pack', { source: 'auto', force: true })
  assert.equal(failAll.status, 502)
  assert.ok(failAll.json.error.includes('GitHub 与 Gitee'))
})

test('POST create：各模式条目数量与文案校验、非法比例 400、单张默认条目写入并可读取', async () => {
  const { deps } = await setup()
  const single = await call(deps, 'POST', 'studio/create', {
    mode: 'single', title: '单张画', topic: '秋日街角', text: '画面里有一家咖啡店', recipe: BASE_RECIPE,
  })
  assert.equal(single.status, 200)
  const job = single.json.job
  assert.equal(job.mode, 'single')
  assert.equal(job.items.length, 1)
  assert.equal(job.items[0].theme, '秋日街角')
  assert.equal(job.items[0].text, '画面里有一家咖啡店')
  assert.equal(job.status, 'queued')
  assert.equal(job.recipe.provider, 'ark')
  assert.equal(job.recipe.ratio, '3:4')
  const read = await call(deps, 'GET', `studio/job?id=${job.id}`)
  assert.equal(read.status, 200)
  assert.equal(read.json.job.id, job.id)

  const tooManySingle = await call(deps, 'POST', 'studio/create', { mode: 'single', recipe: BASE_RECIPE, items: [{ theme: 'a' }, { theme: 'b' }] })
  assert.equal(tooManySingle.status, 400)
  assert.equal(tooManySingle.json.error, '单张模式只支持 1 张。')

  const seriesEmpty = await call(deps, 'POST', 'studio/create', { mode: 'series', recipe: BASE_RECIPE })
  assert.equal(seriesEmpty.status, 400)
  assert.equal(seriesEmpty.json.error, '请先规划分镜或填写分镜内容。')
  const seriesMax = await call(deps, 'POST', 'studio/create', {
    mode: 'series', recipe: BASE_RECIPE, items: Array.from({ length: 13 }, (_, i) => ({ theme: `第 ${i + 1} 张` })),
  })
  assert.equal(seriesMax.status, 400)
  assert.equal(seriesMax.json.error, '画室最多支持 12 张。')
  const series12 = await call(deps, 'POST', 'studio/create', {
    mode: 'series', recipe: BASE_RECIPE, items: Array.from({ length: 12 }, (_, i) => ({ theme: `第 ${i + 1} 张` })),
  })
  assert.equal(series12.status, 200)
  assert.equal(series12.json.job.items.length, 12)

  const comicOne = await call(deps, 'POST', 'studio/create', { mode: 'comic', recipe: BASE_RECIPE, items: [{ theme: '第一格' }] })
  assert.equal(comicOne.status, 400)
  assert.equal(comicOne.json.error, '漫图至少需要 2 页。')
  const comicMax = await call(deps, 'POST', 'studio/create', {
    mode: 'comic', recipe: BASE_RECIPE, items: Array.from({ length: 13 }, (_, i) => ({ theme: `第 ${i + 1} 页` })),
  })
  assert.equal(comicMax.status, 400)
  assert.equal(comicMax.json.error, '画室最多支持 12 张。')
  const comic2 = await call(deps, 'POST', 'studio/create', { mode: 'comic', recipe: BASE_RECIPE, items: [{ theme: '第一格' }, { theme: '第二格' }] })
  assert.equal(comic2.status, 200)
  assert.equal(comic2.json.job.mode, 'comic')

  const badRatio = await call(deps, 'POST', 'studio/create', { mode: 'single', recipe: { ...BASE_RECIPE, ratio: 'wide' }, topic: 'x' })
  assert.equal(badRatio.status, 400)
  assert.ok(badRatio.json.error.includes('画幅比例'))
  const unknownJob = await call(deps, 'GET', 'studio/job?id=no-such-job')
  assert.equal(unknownJob.status, 404)
})

test('create → start → job / image / state：落盘图片经代理接口返回，状态摘要正确', async () => {
  const fetchImpl = arkingFetch()
  const { deps, root } = await setup({ pack: false, fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'single', title: '接口联调', topic: '海边灯塔', text: '黄昏', recipe: BASE_RECIPE,
  })
  assert.equal(created.status, 200)
  const jobId = created.json.job.id
  const started = await call(deps, 'POST', 'studio/start', { id: jobId })
  assert.equal(started.status, 200)
  assert.equal(started.json.job.id, jobId)
  assert.equal(await waitForStudioIdle(root), true)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(fetchImpl.calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/images/generations')
  assert.equal(fetchImpl.calls[0].headers.authorization, 'Bearer ark-route-secret-key')
  assert.equal(fetchImpl.calls[0].body.model, 'doubao-seedream-5-5-261028')
  assert.ok(fetchImpl.calls[0].body.prompt.includes('海边灯塔'))

  const got = await call(deps, 'GET', `studio/job?id=${jobId}`)
  assert.equal(got.status, 200)
  const job = got.json.job
  assert.equal(job.status, 'succeeded')
  assert.equal(job.items[0].status, 'succeeded')
  assert.equal(job.items[0].attempts, 1)
  assert.equal(job.items[0].file, `image-${job.items[0].id}.png`)
  assert.equal(job.summary.total, 1)
  assert.equal(job.summary.succeeded, 1)
  assert.equal(JSON.stringify(job).includes('ark-route-secret-key'), false)

  const img = await call(deps, 'GET', `studio/image?job=${jobId}&item=${job.items[0].id}`)
  assert.equal(img.status, 200)
  assert.equal(img.headers['content-type'], 'image/png')
  assert.equal(img.headers['x-content-type-options'], 'nosniff')
  assert.ok(String(img.headers['cache-control']).includes('immutable'))
  assert.deepEqual(img.body, TINY_PNG)

  const st = await call(deps, 'GET', 'studio/state')
  assert.equal(st.status, 200)
  assert.equal(st.json.jobs[0].id, jobId)
  assert.equal(st.json.jobs[0].status, 'succeeded')
  assert.deepEqual(st.json.running, [])
})

test('GET image：jobId / itemId 白名单与文件路径校验，拒绝目录穿越', async () => {
  const fetchImpl = arkingFetch()
  const { deps, root } = await setup({ pack: false, fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'single', topic: '穿越测试', recipe: BASE_RECIPE,
  })
  const jobId = created.json.job.id
  const itemId = created.json.job.items[0].id
  await call(deps, 'POST', 'studio/start', { id: jobId })
  await waitForStudioIdle(root)

  const badJob = await call(deps, 'GET', 'studio/image?job=..%2F..%2Fetc&item=abcdefgh')
  assert.equal(badJob.status, 400)
  assert.equal(badJob.json.error, '画室任务编号不正确。')
  const badJob2 = await call(deps, 'GET', 'studio/image?job=..%5C..%5Cwin&item=abcdefgh')
  assert.equal(badJob2.status, 400)
  const badItem = await call(deps, 'GET', `studio/image?job=${jobId}&item=..%2Fimage-${itemId}.png`)
  assert.equal(badItem.status, 400)
  assert.equal(badItem.json.error, '画室条目编号不正确。')
  const unknownItem = await call(deps, 'GET', `studio/image?job=${jobId}&item=no-such-item`)
  assert.equal(unknownItem.status, 404)
  assert.equal(unknownItem.json.error, '画室图片不存在。')
  const unknownJob = await call(deps, 'GET', 'studio/image?job=abcdefghij&item=abcdefghij')
  assert.equal(unknownJob.status, 404)
  const empty = await call(deps, 'GET', 'studio/image')
  assert.equal(empty.status, 400)

  const stored = await readStudioJob(root, jobId)
  stored.items[0].file = `../image-${itemId}.png`
  await saveStudioJob(root, stored)
  const tampered = await call(deps, 'GET', `studio/image?job=${jobId}&item=${itemId}`)
  assert.equal(tampered.status, 400)
  assert.equal(tampered.json.error, '画室图片路径不正确。')
  stored.items[0].file = `image-${itemId}.png.bak`
  await saveStudioJob(root, stored)
  const tampered2 = await call(deps, 'GET', `studio/image?job=${jobId}&item=${itemId}`)
  assert.equal(tampered2.status, 400)
})

test('POST update：条目编辑/重排/删除与状态重置、运行中拒绝修改、数量校验', async () => {
  const fetchImpl = arkingFetch()
  const { deps, root } = await setup({ pack: false, fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'series', title: '系列一', topic: '都市雨夜',
    recipe: BASE_RECIPE,
    items: [{ title: '第一张', theme: '街口', text: '霓虹' }, { title: '第二张', theme: '地铁', text: '倒影' }],
  })
  assert.equal(created.status, 200)
  const jobId = created.json.job.id
  const [itemA, itemB] = created.json.job.items
  await call(deps, 'POST', 'studio/start', { id: jobId })
  assert.equal(await waitForStudioIdle(root), true)
  const generated = (await call(deps, 'GET', `studio/job?id=${jobId}`)).json.job
  assert.equal(generated.status, 'succeeded')
  assert.ok(generated.items.every((it) => it.status === 'succeeded' && it.file))

  const reordered = await call(deps, 'POST', 'studio/update', {
    id: jobId,
    title: '系列一·改',
    seriesOutline: '新的系列大纲',
    items: [
      { id: itemB.id, theme: '地铁', text: '倒影' },
      { id: itemA.id, theme: '街口（改）', text: '霓虹（改）', extra: '更暗一些' },
    ],
  })
  assert.equal(reordered.status, 200)
  const after = reordered.json.job
  assert.equal(after.title, '系列一·改')
  assert.equal(after.seriesOutline, '新的系列大纲')
  assert.deepEqual(after.items.map((it) => it.id), [itemB.id, itemA.id])
  assert.deepEqual(after.items.map((it) => it.index), [0, 1])
  assert.equal(after.items[0].status, 'succeeded')
  assert.equal(after.items[1].status, 'pending')
  assert.equal(after.items[1].theme, '街口（改）')
  assert.equal(after.items[1].attempts, 1)
  assert.equal(after.items[1].prompt, '')
  assert.equal(after.items[1].file, generated.items.find((it) => it.id === itemA.id).file)
  assert.equal(after.items[1].index, 1)

  const recipeUpdated = await call(deps, 'POST', 'studio/update', { id: jobId, recipe: { ...BASE_RECIPE, ratio: '16:9' } })
  assert.equal(recipeUpdated.status, 200)
  assert.equal(recipeUpdated.json.job.recipe.ratio, '16:9')

  const removed = await call(deps, 'POST', 'studio/update', { id: jobId, items: [{ id: itemB.id, theme: '地铁', text: '倒影' }] })
  assert.equal(removed.status, 200)
  assert.deepEqual(removed.json.job.items.map((it) => it.id), [itemB.id])
  await assert.rejects(() => readStudioItemImage(root, jobId, itemA.id), /画室图片不存在/)
  assert.equal((await call(deps, 'GET', `studio/image?job=${jobId}&item=${itemA.id}`)).status, 404)

  const empty = await call(deps, 'POST', 'studio/update', { id: jobId, items: [] })
  assert.equal(empty.status, 400)
  assert.equal(empty.json.error, '画室任务至少需要 1 张。')
  const tooMany = await call(deps, 'POST', 'studio/update', {
    id: jobId, items: Array.from({ length: 13 }, (_, i) => ({ theme: `超限 ${i}` })),
  })
  assert.equal(tooMany.status, 400)
  assert.equal(tooMany.json.error, '画室最多支持 12 张。')
  const dup = await call(deps, 'POST', 'studio/update', {
    id: jobId, items: [{ id: itemB.id, theme: '甲' }, { id: itemB.id, theme: '乙' }],
  })
  assert.equal(dup.status, 400)
  assert.equal(dup.json.error, '画室条目编号重复。')
  const badItems = await call(deps, 'POST', 'studio/update', { id: jobId, items: 'oops' })
  assert.equal(badItems.status, 400)
  assert.equal(badItems.json.error, '画室条目格式不正确。')

  const stored = await readStudioJob(root, jobId)
  stored.status = 'running'
  stored.items[0].status = 'running'
  await saveStudioJob(root, stored)
  const lockEdit = await call(deps, 'POST', 'studio/update', { id: jobId, items: [{ id: itemB.id, theme: '正在改' }] })
  assert.equal(lockEdit.status, 409)
  assert.equal(lockEdit.json.error, '正在生成的条目不能修改。')
  const lockRemove = await call(deps, 'POST', 'studio/update', { id: jobId, items: [{ theme: '替换掉运行中的' }] })
  assert.equal(lockRemove.status, 409)
  assert.equal(lockRemove.json.error, '正在生成的条目不能删除。')
})

test('POST retry / cancel / delete：失败重试、取消后继续拒绝、运行中禁止删除', async () => {
  let fail = true
  const calls = []
  const fetchImpl = async () => {
    calls.push(1)
    if (fail) return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 500, headers: { 'content-type': 'application/json' } })
    return pngReply()
  }
  const { deps, root } = await setup({ pack: false, fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', { mode: 'single', topic: '重试路由', recipe: BASE_RECIPE })
  const jobId = created.json.job.id
  await call(deps, 'POST', 'studio/start', { id: jobId })
  assert.equal(await waitForStudioIdle(root), true)
  assert.equal((await call(deps, 'GET', `studio/job?id=${jobId}`)).json.job.status, 'failed')
  assert.equal(calls.length, 1)

  const missing = await call(deps, 'POST', 'studio/retry', { id: jobId })
  assert.equal(missing.status, 400)
  assert.equal(missing.json.error, '请指定要重试的条目。')
  const unknownItem = await call(deps, 'POST', 'studio/retry', { id: jobId, itemId: 'no-such-item' })
  assert.equal(unknownItem.status, 404)
  assert.equal(unknownItem.json.error, '画室条目不存在。')
  fail = false
  const retried = await call(deps, 'POST', 'studio/retry', { id: jobId, all: true })
  assert.equal(retried.status, 200)
  assert.equal(await waitForStudioIdle(root), true)
  const done = (await call(deps, 'GET', `studio/job?id=${jobId}`)).json.job
  assert.equal(done.status, 'succeeded')
  assert.equal(done.items[0].attempts, 2)
  assert.equal(calls.length, 2)
  const nothing = await call(deps, 'POST', 'studio/retry', { id: jobId, all: true })
  assert.equal(nothing.status, 400)
  assert.equal(nothing.json.error, '没有可重试的失败项。')

  const job2 = (await call(deps, 'POST', 'studio/create', { mode: 'single', topic: '取消我', recipe: BASE_RECIPE })).json.job
  const canceled = await call(deps, 'POST', 'studio/cancel', { id: job2.id })
  assert.equal(canceled.status, 200)
  assert.equal(canceled.json.job.status, 'canceled')
  assert.equal(canceled.json.job.items[0].status, 'canceled')
  const cont = await call(deps, 'POST', 'studio/continue', { id: job2.id })
  assert.equal(cont.status, 409)
  assert.equal(cont.json.error, '画室任务已取消，请先重试或继续。')
  const startedCanceled = await call(deps, 'POST', 'studio/start', { id: job2.id })
  assert.equal(startedCanceled.status, 409)
  const del = await call(deps, 'POST', 'studio/delete', { id: job2.id })
  assert.equal(del.status, 200)
  assert.equal(del.json.ok, true)
  assert.equal((await call(deps, 'GET', `studio/job?id=${job2.id}`)).status, 404)
  assert.equal((await call(deps, 'POST', 'studio/delete', { id: job2.id })).status, 404)

  const job3 = (await call(deps, 'POST', 'studio/create', { mode: 'single', topic: '运行中', recipe: BASE_RECIPE })).json.job
  const stored = await readStudioJob(root, job3.id)
  stored.status = 'running'
  await saveStudioJob(root, stored)
  const delRunning = await call(deps, 'POST', 'studio/delete', { id: job3.id })
  assert.equal(delRunning.status, 409)
  assert.equal(delRunning.json.error, '任务正在运行，请先取消后再删除。')
  const startRunning = await call(deps, 'POST', 'studio/start', { id: job3.id })
  assert.equal(startRunning.status, 409)
  assert.equal(startRunning.json.error, '画室任务正在运行中，请稍候。')
  const retryRunning = await call(deps, 'POST', 'studio/retry', { id: job3.id, all: true })
  assert.equal(retryRunning.status, 409)
})

test('POST export-recipe：配方导出不含 API Key、本地绝对路径与上游图片', async () => {
  const fetchImpl = arkingFetch()
  const { deps, root } = await setup({ pack: true, fetchImpl })
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'single', title: '导出测试', topic: '导出主题', text: '导出文案', recipe: BASE_RECIPE,
  })
  const jobId = created.json.job.id
  const stored = await readStudioJob(root, jobId)
  stored.seriesOutline = '导出大纲'
  stored.recipe.apiKey = 'sk-super-secret-value'
  stored.recipe.baseUrl = 'C:\\Users\\me\\secret-gateway'
  stored.recipe.refs = [
    { role: 'style', assetId: 'asset-12345678', path: 'C:\\Windows\\win.ini', url: 'https://example.com/ref.png' },
    { role: 'style', url: 'data:image/png;base64,QUJDRA==' },
    { role: 'style', path: 'D:\\private\\photo.png' },
  ]
  stored.items[0].refs = [
    { role: 'subject', assetId: 'asset-87654321', path: 'C:\\private\\item.png', url: 'http://example.com/item.png' },
  ]
  stored.items[0].file = `image-${stored.items[0].id}.png`
  stored.items[0].assetId = stored.items[0].id
  await saveStudioJob(root, stored)

  const exported = await call(deps, 'POST', 'studio/export-recipe', { id: jobId })
  assert.equal(exported.status, 200)
  assert.equal(exported.json.filename, `studio-recipe-${jobId.slice(0, 8)}.json`)
  const raw = JSON.stringify(exported.json)
  assert.equal(raw.includes('sk-super-secret-value'), false)
  assert.equal(raw.includes('ark-route-secret-key'), false)
  assert.equal(raw.includes('C:\\\\'), false)
  assert.equal(raw.includes('D:\\\\'), false)
  assert.equal(raw.includes('secret-gateway'), false)
  assert.equal(raw.includes('data:image'), false)
  assert.equal(raw.includes('QUJDRA'), false)
  assert.equal(raw.includes('apiKey'), false)
  assert.equal(raw.includes('baseUrl'), false)
  assert.equal(raw.includes('image-'), false)
  assert.equal(raw.includes(TINY_PNG.toString('base64')), false)
  const recipe = exported.json.recipe
  assert.equal(recipe.v, 1)
  assert.equal(recipe.title, '导出测试')
  assert.equal(recipe.mode, 'single')
  assert.equal(recipe.topic, '导出主题')
  assert.equal(recipe.seriesOutline, '导出大纲')
  assert.equal(recipe.recipe.provider, 'ark')
  assert.equal(recipe.recipe.ratio, '3:4')
  assert.deepEqual(recipe.recipe.refs, [
    { role: 'style', assetId: 'asset-12345678', url: 'https://example.com/ref.png' },
    { role: 'style' },
    { role: 'style' },
  ])
  assert.equal(recipe.items.length, 1)
  assert.equal(recipe.items[0].theme, '导出主题')
  assert.equal(recipe.items[0].text, '导出文案')
  assert.deepEqual(recipe.items[0].refs, [
    { role: 'subject', assetId: 'asset-87654321', url: 'http://example.com/item.png' },
  ])
  assert.equal('id' in recipe.items[0], false)
  assert.equal('file' in recipe.items[0], false)

  const missing = await call(deps, 'POST', 'studio/export-recipe', { id: 'no-such-job' })
  assert.equal(missing.status, 404)
})

test('未知 studio 子路径 404 与不支持的方法 405', async () => {
  const { deps } = await setup({ pack: false })
  const unknown = await call(deps, 'GET', 'studio/not-exist')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.error, '没有这个接口')
  const unknownPost = await call(deps, 'POST', 'studio/not-exist', {})
  assert.equal(unknownPost.status, 404)
  const method = await call(deps, 'PUT', 'studio/state')
  assert.equal(method.status, 405)
  assert.equal(method.json.error, '不支持的请求方法')
})

test('自定义 OpenAI 兼容：state 暴露已保存模型、模型列表留空，配方保留自由填写的模型', async () => {
  const { deps } = await setup({
    pack: false,
    settings: {
      coverProvider: 'openai-compat',
      compatModel: 'agnes-image-2.5-flash',
      compatKey: 'compat-route-secret-key',
      compatBaseUrl: 'https://compat.example.invalid/v1',
    },
  })
  const st = await call(deps, 'GET', 'studio/state')
  assert.equal(st.status, 200)
  assert.equal(st.json.options.defaults.provider, 'openai-compat')
  assert.equal(st.json.options.defaults.model, 'agnes-image-2.5-flash')
  assert.equal(st.json.options.configuredModels['openai-compat'], 'agnes-image-2.5-flash')
  assert.equal(st.json.options.configuredModels.ark, 'doubao-seedream-5-5-261028')
  // 自定义兼容没有固定模型列表，UI 据此改用文本输入而不是空白下拉。
  assert.equal(st.json.options.models.some(m => m.provider === 'openai-compat'), false)

  const free = await call(deps, 'POST', 'studio/create', {
    mode: 'single', topic: '自定义模型', recipe: { ...BASE_RECIPE, provider: 'openai-compat', model: 'my-free-model' },
  })
  assert.equal(free.status, 200)
  assert.equal(free.json.job.recipe.provider, 'openai-compat')
  assert.equal(free.json.job.recipe.model, 'my-free-model')

  // 留空时回填设置里已保存的自定义模型，不会把空模型交给 runner。
  const fallback = await call(deps, 'POST', 'studio/create', {
    mode: 'single', topic: '回填模型', recipe: { ...BASE_RECIPE, provider: 'openai-compat', model: '' },
  })
  assert.equal(fallback.status, 200)
  assert.equal(fallback.json.job.recipe.model, 'agnes-image-2.5-flash')
})

test('POST studio/import-pack：zip 导入写入本机缓存并成为当前资源包', async () => {
  const { deps } = await setup({ pack: false })
  const files = []
  for (const [rel, text] of Object.entries(packTextFiles())) files.push({ name: `references/${rel}`, data: Buffer.from(text, 'utf8') })
  files.push({ name: 'images/individual/FA/FA-001.webp', data: makeWebp(40) })
  files.push({ name: 'images/individual/FB/FB-002.webp', data: makeWebp(44) })
  const zip = Buffer.from(createZip(files))
  const res = makeRes()
  const url = new URL('http://local/studio/import-pack')
  const req = { method: 'POST', url: '/dsh-xiaoyue-write-flow/studio/import-pack' }
  const helpers = { json, readBuffer: async () => zip, readJson: async () => ({}) }
  await routeStudio(deps, req, res, 'studio/import-pack', url, helpers)
  assert.equal(res.statusCode, 200)
  const payload = JSON.parse(res.body.toString('utf8'))
  assert.equal(payload.version, 'test-1')
  assert.equal(payload.counts.styles, 2)
  const cat = await call(deps, 'GET', 'studio/catalog')
  assert.equal(cat.json.ready, true)
  assert.equal(cat.json.source, 'cache')
  assert.equal(cat.json.counts.styles, 2)

  const badRes = makeRes()
  await routeStudio(deps, req, badRes, 'studio/import-pack', url, { ...helpers, readBuffer: async () => Buffer.from('nope') })
  assert.equal(badRes.statusCode, 400)
  assert.match(JSON.parse(badRes.body.toString('utf8')).error, /ZIP|资源包/)
})

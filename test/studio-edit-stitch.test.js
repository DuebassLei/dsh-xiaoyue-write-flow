import assert from 'node:assert/strict'
import { access, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { STUDIO_HISTORY_LIMIT } from '../src/studio-edit.js'
import { INPAINT_PROMPT, REWRITE_PROMPT } from '../src/library-jobs.js'
import { routeStudio, exportStudioRecipe } from '../src/studio-routes.js'
import { updateSettings } from '../src/settings.js'
import { loadCatalog } from '../src/studio-catalog.js'
import { composeStudioPrompt, photoLayout } from '../src/studio-prompt.js'
import { stitchStudioImages } from '../src/studio-stitch.js'
import {
  buildStudioItem, buildStudioJob, readStudioJob, readStudioItemImage, saveStudioJob, studioJobDir,
  writeStudioItemImage, writeStudioVersionImage,
} from '../src/studio-store.js'
import {
  applyPayload, comicPagePayload, createComicPage, createDraftCard, draftCardPayload, editPayload,
  layoutVariantLabel, layoutVariantOptions, normalizeLayoutVariant, pickRecipeImportFields,
  shareRecipeText, stitchFilename, studioImageUrl, studioVersionUrl,
} from '../client/studio-model.js'
import { makePng, makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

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

const exists = p => access(p).then(() => true, () => false)
async function listDir(p) {
  try { return (await readdir(p)).sort() } catch { return [] }
}

function pngReply(buffer = TINY_PNG) {
  return new Response(JSON.stringify({ data: [{ b64_json: buffer.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function imageFetch({ handler } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = init.body
    try { body = init.body ? JSON.parse(init.body) : null } catch {}
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body })
    if (handler) {
      const custom = await handler(body, calls.length)
      if (custom) return custom
    }
    return pngReply()
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setup({ pack = true, settings = {}, fetchImpl, ctx } = {}) {
  const root = await makeTempRoot('studio-edit-')
  let packDir = ''
  if (pack) packDir = await writeFixturePack(await makeTempDir('studio-edit-pack-'))
  await updateSettings(root, {
    coverProvider: 'ark', arkKey: 'ark-edit-secret-key', arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
    ...settings,
  })
  const deps = { store: { root }, env: {}, hostLabel: 'dsh', ownerId: null, fetchImpl, ctx }
  return { root, packDir, deps }
}

const BASE_RECIPE = { provider: 'ark', resolution: '2K', ratio: '3:4', style: '', layout: 'none', mode: 'graphic-text', language: 'zh' }

async function makeJob(root, { items = [{ title: '画室作品', theme: '窗边橘猫' }], recipe = {}, mode = 'single', title = '画室作品', topic = '窗边橘猫' } = {}) {
  const job = buildStudioJob({ mode, title, topic, recipe: { ...BASE_RECIPE, model: 'doubao-seedream-5-5-261028', ...recipe }, items })
  job.status = 'succeeded'
  job.stage = 'done'
  for (const item of job.items) {
    const buffer = item.buffer ?? makePng(40, 30, { color: [0x33, 0x66, 0x99] })
    const stored = await writeStudioItemImage(root, job.id, item.id, buffer, 'png')
    item.status = 'succeeded'
    item.file = stored.file
    item.format = stored.format
    item.width = 40
    item.height = 30
    item.prompt = `测试提示词：${item.theme}`
  }
  await saveStudioJob(root, job)
  return job
}

function makeRectMask(width, height, rect) {
  const png = new PNG({ width, height })
  png.data.fill(0)
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const i = (y * width + x) * 4
      png.data[i] = 255
      png.data[i + 1] = 255
      png.data[i + 2] = 255
      png.data[i + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

function decodePng(buffer) {
  return PNG.sync.read(buffer)
}

function pixel(png, x, y) {
  const i = (y * png.width + x) * 4
  return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]]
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

test('studio/edit 整图改写：新图写入原 item、旧图进历史版本、GET version 取回旧图且 ?v 只是缓存破坏', async () => {
  const newImage = makePng(2, 2, { color: [255, 0, 0] })
  const fetchImpl = imageFetch({ handler: () => pngReply(newImage) })
  const { root, deps } = await setup({ fetchImpl })
  const job = await makeJob(root)
  const oldBytes = await readFile(join(studioJobDir(root, job.id), job.items[0].file))
  // 把 updatedAt 设成旧时间，便于确认改图会刷新它。
  const stored = await readStudioJob(root, job.id)
  stored.updatedAt = '2020-01-01T00:00:00.000Z'
  await saveStudioJob(root, stored)
  const itemId = job.items[0].id
  const instruction = '把猫改成橘色'

  const res = await call(deps, 'POST', 'studio/edit', { id: job.id, itemId, instruction, mode: 'rewrite' })
  assert.equal(res.status, 200)
  const { item } = res.json
  assert.equal(item.prompt, REWRITE_PROMPT(instruction))
  assert.equal(item.lastEdit.mode, 'rewrite')
  assert.equal(item.lastEdit.instruction, instruction)
  assert.ok(item.updatedAt && item.updatedAt !== '2020-01-01T00:00:00.000Z')
  assert.ok(res.json.job.updatedAt !== '2020-01-01T00:00:00.000Z')
  assert.equal(item.history.length, 1)
  const entry = item.history[0]
  assert.equal(entry.mode, 'rewrite')
  assert.equal(entry.instruction, instruction)
  assert.equal(entry.prompt, '测试提示词：窗边橘猫')
  assert.equal(entry.format, 'png')
  assert.equal(entry.mimeType, 'image/png')
  assert.ok(exists(join(studioJobDir(root, job.id), entry.file)))

  // 发给 provider 的是原图参考 + 改写提示词，且只调用一次。
  assert.equal(fetchImpl.calls.length, 1)
  const callBody = fetchImpl.calls[0].body
  assert.equal(callBody.prompt, REWRITE_PROMPT(instruction))
  assert.equal(callBody.image, `data:image/png;base64,${oldBytes.toString('base64')}`)
  assert.equal(fetchImpl.calls[0].headers.authorization, 'Bearer ark-edit-secret-key')

  // 原图字节与 job.json 的其它字段不变，item.file 仍是同一个文件名。
  assert.equal(item.file, `image-${itemId}.png`)
  const current = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}`)
  assert.equal(current.status, 200)
  assert.equal(current.headers['content-type'], 'image/png')
  const decoded = decodePng(current.body)
  assert.equal(decoded.width, 40)
  assert.equal(decoded.height, 30)
  assert.deepEqual(pixel(decoded, 0, 0), [255, 0, 0, 255])
  assert.notDeepEqual(current.body, oldBytes)

  // 历史版本接口返回改图前的原图字节。
  const oldRes = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}&version=${entry.versionId}`)
  assert.equal(oldRes.status, 200)
  assert.equal(oldRes.headers['content-type'], 'image/png')
  assert.deepEqual(oldRes.body, oldBytes)

  // ?v= 只是缓存破坏参数，不读历史版本。
  const cacheBust = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}&v=123`)
  assert.equal(cacheBust.status, 200)
  assert.deepEqual(cacheBust.body, current.body)

  const badVersion = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}&version=../../etc/passwd`)
  assert.equal(badVersion.status, 400)
  assert.equal(badVersion.json.error, '画室历史版本编号不正确。')

  const reloaded = await readStudioJob(root, job.id)
  assert.equal(reloaded.items[0].history.length, 1)
  assert.equal(reloaded.items[0].prompt, REWRITE_PROMPT(instruction))
})

test('studio/edit 局部重绘：蒙版区域替换为生成结果、未涂抹区域保持原样，参考图带轮廓蒙版', async () => {
  const generated = makePng(1, 1, { color: [255, 0, 0] })
  const fetchImpl = imageFetch({ handler: () => pngReply(generated) })
  const { root, deps } = await setup({ fetchImpl })
  const job = await makeJob(root)
  const itemId = job.items[0].id
  const maskBuffer = makeRectMask(40, 30, { x: 10, y: 8, w: 20, h: 12 })
  const mask = `data:image/png;base64,${maskBuffer.toString('base64')}`
  const instruction = '把窗外的天空换成晚霞'

  const res = await call(deps, 'POST', 'studio/edit', { id: job.id, itemId, instruction, mode: 'inpaint', mask })
  assert.equal(res.status, 200)
  const { item } = res.json
  assert.equal(item.prompt, INPAINT_PROMPT(instruction))
  assert.equal(item.lastEdit.mode, 'inpaint')
  assert.equal(item.history.length, 1)
  assert.equal(item.history[0].mode, 'inpaint')

  const img = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}`)
  assert.equal(img.status, 200)
  const decoded = decodePng(img.body)
  assert.equal(decoded.width, 40)
  assert.equal(decoded.height, 30)
  // 蒙版中心被完全替换为生成图颜色。
  assert.deepEqual(pixel(decoded, 20, 14), [255, 0, 0, 255])
  // 远离蒙版的角落保持原图颜色 [0x33, 0x66, 0x99]。
  assert.deepEqual(pixel(decoded, 1, 1), [0x33, 0x66, 0x99, 255])
  assert.deepEqual(pixel(decoded, 38, 28), [0x33, 0x66, 0x99, 255])

  // 发给 provider 的参考图是带洋红轮廓的轮廓蒙版，而非原图或纯蒙版。
  assert.equal(fetchImpl.calls.length, 1)
  const body = fetchImpl.calls[0].body
  assert.equal(body.prompt, INPAINT_PROMPT(instruction))
  assert.ok(typeof body.image === 'string' && body.image.startsWith('data:image/png;base64,'))
  const ref = decodePng(Buffer.from(body.image.slice('data:image/png;base64,'.length), 'base64'))
  assert.equal(ref.width, 40)
  assert.equal(ref.height, 30)
  assert.deepEqual(pixel(ref, 9, 14), [255, 0, 255, 255])
  assert.deepEqual(pixel(ref, 1, 1), [0x33, 0x66, 0x99, 255])
})

test('studio/edit 校验与错误分支：参数校验、未完成/运行中、缺鉴权、未开图生图、provider 报错脱敏与 502', async () => {
  const fetchImpl = imageFetch()
  const { root, deps } = await setup({ fetchImpl })
  const job = await makeJob(root)
  const itemId = job.items[0].id
  const base = { id: job.id, itemId, instruction: '把猫改成橘色' }

  const noJob = await call(deps, 'POST', 'studio/edit', { itemId, instruction: 'x' })
  assert.equal(noJob.status, 400)
  assert.equal(noJob.json.error, '画室任务编号不正确。')
  const missingJob = await call(deps, 'POST', 'studio/edit', { id: 'missing-job-id', itemId, instruction: 'x' })
  assert.equal(missingJob.status, 404)
  assert.equal(missingJob.json.error, '画室任务不存在。')

  const noItem = await call(deps, 'POST', 'studio/edit', { id: job.id, itemId: '   ', instruction: 'x' })
  assert.equal(noItem.status, 400)
  assert.equal(noItem.json.error, '请选择要改的图片。')

  const missingItem = await call(deps, 'POST', 'studio/edit', { ...base, itemId: 'missingitem' })
  assert.equal(missingItem.status, 404)
  assert.equal(missingItem.json.error, '找不到这张图片。')

  const noInstruction = await call(deps, 'POST', 'studio/edit', { ...base, instruction: '   ' })
  assert.equal(noInstruction.status, 400)
  assert.equal(noInstruction.json.error, '请先写一句改法。')

  const longInstruction = await call(deps, 'POST', 'studio/edit', { ...base, instruction: '改'.repeat(1001) })
  assert.equal(longInstruction.status, 400)
  assert.equal(longInstruction.json.error, '改法不能超过 1000 字。')

  const badMode = await call(deps, 'POST', 'studio/edit', { ...base, mode: 'erase' })
  assert.equal(badMode.status, 400)
  assert.equal(badMode.json.error, '改图方式无效。')

  const noMask = await call(deps, 'POST', 'studio/edit', { ...base, mode: 'inpaint' })
  assert.equal(noMask.status, 400)
  assert.equal(noMask.json.error, '请先涂出要修改的区域。')

  const badMask = await call(deps, 'POST', 'studio/edit', { ...base, mode: 'inpaint', mask: 'data:image/jpeg;base64,AAAA' })
  assert.equal(badMask.status, 400)
  assert.equal(badMask.json.error, '请先涂出要修改的区域。')

  // 未成功/未完成的条目不能改图。
  const pendingJob = await makeJob(root)
  const storedPending = await readStudioJob(root, pendingJob.id)
  storedPending.items[0].status = 'pending'
  storedPending.items[0].file = null
  await saveStudioJob(root, storedPending)
  const pending = await call(deps, 'POST', 'studio/edit', { id: pendingJob.id, itemId: pendingJob.items[0].id, instruction: 'x' })
  assert.equal(pending.status, 409)
  assert.equal(pending.json.error, '这张图片还没有生成完成。')

  // 运行中/排队中的任务不能改图（即使 itemId 为空也先报任务运行中）。
  const runningJob = await makeJob(root)
  const storedRunning = await readStudioJob(root, runningJob.id)
  storedRunning.status = 'running'
  await saveStudioJob(root, storedRunning)
  const running = await call(deps, 'POST', 'studio/edit', { id: runningJob.id, itemId: runningJob.items[0].id, instruction: 'x' })
  assert.equal(running.status, 409)
  assert.equal(running.json.error, '任务正在运行，请等生成结束后再改图。')
  const queuedJob = await makeJob(root)
  const storedQueued = await readStudioJob(root, queuedJob.id)
  storedQueued.status = 'queued'
  await saveStudioJob(root, storedQueued)
  const queued = await call(deps, 'POST', 'studio/edit', { id: queuedJob.id, itemId: queuedJob.items[0].id, instruction: 'x' })
  assert.equal(queued.status, 409)
  assert.equal(queued.json.error, '任务正在运行，请等生成结束后再改图。')
  assert.equal(fetchImpl.calls.length, 0)

  // 缺鉴权：400 缺 Key 提示，且不调用 provider。
  const noAuth = await setup({ fetchImpl })
  await updateSettings(noAuth.root, { arkKey: '' })
  const noAuthJob = await makeJob(noAuth.root)
  const noKey = await call(noAuth.deps, 'POST', 'studio/edit', { id: noAuthJob.id, itemId: noAuthJob.items[0].id, instruction: 'x' })
  assert.equal(noKey.status, 400)
  assert.equal(noKey.json.error, '请先在设置中填写火山方舟 API Key。')
  assert.equal(fetchImpl.calls.length, 0)

  // openai-compat 未开启图生图时拒绝改图。
  const compatFetch = imageFetch()
  const compat = await setup({
    fetchImpl: compatFetch,
    settings: { coverProvider: 'openai-compat', compatKey: 'compat-edit-key', compatModel: 'gpt-image-1', compatBaseUrl: 'https://compat.example.invalid/v1', compatEdits: false },
  })
  const compatJob = await makeJob(compat.root, { recipe: { provider: 'openai-compat', model: 'gpt-image-1' } })
  const noEdits = await call(compat.deps, 'POST', 'studio/edit', { id: compatJob.id, itemId: compatJob.items[0].id, instruction: 'x' })
  assert.equal(noEdits.status, 400)
  assert.equal(noEdits.json.error, '当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。')
  assert.equal(compatFetch.calls.length, 0)

  // provider 返回非图片：502 且给出格式不符文案。
  const badReply = imageFetch({ handler: () => pngReply(Buffer.from('not an image')) })
  const bad = await setup({ fetchImpl: badReply })
  const badJob = await makeJob(bad.root)
  const notImage = await call(bad.deps, 'POST', 'studio/edit', { id: badJob.id, itemId: badJob.items[0].id, instruction: 'x' })
  assert.equal(notImage.status, 502)
  assert.equal(notImage.json.error, '生成结果与所选图片格式不符。')

  // provider 报错里带 API Key：脱敏为 [已隐藏]，不返回明文 Key 或堆栈。
  const leakFetch = imageFetch({
    handler: () => new Response(JSON.stringify({ error: { code: 'BadRequest', message: 'upstream rejected key ark-edit-secret-key and Bearer tok-123' } }), { status: 400, headers: { 'content-type': 'application/json' } }),
  })
  const leak = await setup({ fetchImpl: leakFetch })
  const leakJob = await makeJob(leak.root)
  const leaked = await call(leak.deps, 'POST', 'studio/edit', { id: leakJob.id, itemId: leakJob.items[0].id, instruction: 'x' })
  assert.equal(leaked.status, 502)
  assert.ok(leaked.json.error.includes('[已隐藏]'))
  assert.ok(!leaked.json.error.includes('ark-edit-secret-key'))
  assert.ok(!leaked.json.error.includes('tok-123'))
  assert.ok(!('stack' in leaked.json))
  // 失败时原图、历史版本与 job.json 都保持不变。
  const afterFail = await readStudioJob(leak.root, leakJob.id)
  assert.equal(afterFail.items[0].history, undefined)
  assert.equal(afterFail.items[0].prompt, '测试提示词：窗边橘猫')
  assert.deepEqual(await listDir(join(studioJobDir(leak.root, leakJob.id), 'versions')), [])
})

test('studio/edit 连续改图只保留最近 5 个历史版本，最旧版本文件被删除', async () => {
  let n = 0
  const fetchImpl = imageFetch({ handler: () => { n += 1; return pngReply(makePng(2, 2, { color: [n * 20, 0, 0] })) } })
  const { root, deps } = await setup({ fetchImpl })
  const job = await makeJob(root)
  const itemId = job.items[0].id
  const versionsDir = join(studioJobDir(root, job.id), 'versions')
  const versionIds = []
  for (let i = 1; i <= 6; i += 1) {
    const res = await call(deps, 'POST', 'studio/edit', { id: job.id, itemId, instruction: `第 ${i} 次改图`, mode: 'rewrite' })
    assert.equal(res.status, 200)
    const history = res.json.item.history
    assert.equal(history.length, Math.min(i, STUDIO_HISTORY_LIMIT))
    assert.equal(history[0].instruction, `第 ${i} 次改图`)
    versionIds.push(history[0].versionId)
    const files = (await listDir(versionsDir)).filter(name => name.endsWith('.png'))
    assert.equal(files.length, Math.min(i, STUDIO_HISTORY_LIMIT))
    if (i > STUDIO_HISTORY_LIMIT) {
      const dropped = versionIds[i - STUDIO_HISTORY_LIMIT - 1]
      assert.ok(!files.includes(`${dropped}.png`))
      const gone = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}&version=${dropped}`)
      assert.equal(gone.status, 404)
    }
  }
  const finalJob = await readStudioJob(root, job.id)
  assert.equal(finalJob.items[0].history.length, 5)
  assert.deepEqual(finalJob.items[0].history.map(h => h.instruction), ['第 6 次改图', '第 5 次改图', '第 4 次改图', '第 3 次改图', '第 2 次改图'])
  // 每个保留的历史版本仍可读取。
  for (const h of finalJob.items[0].history) {
    const r = await call(deps, 'GET', `studio/image?job=${job.id}&item=${itemId}&version=${h.versionId}`)
    assert.equal(r.status, 200)
    assert.ok(r.body.length > 0)
  }
  // item.assetId 保持第一次写入的文件名，不随改图漂移。
  assert.equal(finalJob.items[0].assetId, `image-${itemId}.png`)
  assert.equal(finalJob.items[0].lastEdit.instruction, '第 6 次改图')
})

test('竖条拼长图：只拼成功页、按序号自上而下、白底水平居中，studio/stitch 与 zip?stitch=1 输出一致', async () => {
  const fetchImpl = imageFetch()
  const { root, deps } = await setup({ fetchImpl })
  const job = buildStudioJob({
    mode: 'series', title: '竖条测试', topic: '竖条测试', recipe: { ...BASE_RECIPE, model: 'doubao-seedream-5-5-261028' },
    items: [{ title: '红', theme: '红' }, { title: '绿', theme: '绿' }, { title: '蓝', theme: '蓝' }, { title: '失败页', theme: '失败页' }],
  })
  job.status = 'partial'
  const buffers = [
    makePng(40, 30, { color: [255, 0, 0] }),
    makePng(60, 20, { color: [0, 255, 0] }),
    makePng(50, 40, { color: [0, 0, 255] }),
  ]
  for (let i = 0; i < 3; i += 1) {
    const item = job.items[i]
    const stored = await writeStudioItemImage(root, job.id, item.id, buffers[i], 'png')
    item.status = 'succeeded'
    item.file = stored.file
    item.format = stored.format
  }
  job.items[3].status = 'failed'
  job.items[3].error = '生成失败'
  await saveStudioJob(root, job)
  const itemIds = job.items.map(it => it.id)

  const res = await call(deps, 'GET', `studio/stitch?id=${job.id}`)
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['content-disposition'], `attachment; filename="studio-${job.id.slice(0, 8)}-long.png"`)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  const out = decodePng(res.body)
  // 宽=最宽一页 60，高=30+20+40=90；失败页不参与拼接。
  assert.equal(out.width, 60)
  assert.equal(out.height, 90)
  // 第 1 页（红，40x30）水平居中：x0=10，两侧留白为白色。
  assert.deepEqual(pixel(out, 0, 0), [255, 255, 255, 255])
  assert.deepEqual(pixel(out, 9, 0), [255, 255, 255, 255])
  assert.deepEqual(pixel(out, 10, 0), [255, 0, 0, 255])
  assert.deepEqual(pixel(out, 49, 29), [255, 0, 0, 255])
  assert.deepEqual(pixel(out, 50, 29), [255, 255, 255, 255])
  // 第 2 页（绿，60x20）占满宽度，从 y=30 开始。
  assert.deepEqual(pixel(out, 0, 30), [0, 255, 0, 255])
  assert.deepEqual(pixel(out, 59, 49), [0, 255, 0, 255])
  // 第 3 页（蓝，50x40）x0=5，从 y=50 开始。
  assert.deepEqual(pixel(out, 4, 50), [255, 255, 255, 255])
  assert.deepEqual(pixel(out, 5, 50), [0, 0, 255, 255])
  assert.deepEqual(pixel(out, 54, 89), [0, 0, 255, 255])
  assert.deepEqual(pixel(out, 55, 89), [255, 255, 255, 255])

  // 拼接不修改原图与 job.json。
  const after = await readStudioJob(root, job.id)
  assert.equal(after.items.length, 4)
  assert.equal(after.items[3].status, 'failed')
  const img1 = await readStudioItemImage(root, job.id, itemIds[0])
  assert.deepEqual(img1.buffer, buffers[0])

  // ZIP 带 stitch=1 时附带 long.png，内容与 studio/stitch 一致。
  const zipWith = await call(deps, 'GET', `studio/zip?id=${job.id}&stitch=1`)
  assert.equal(zipWith.status, 200)
  const filesWith = unzipStore(zipWith.body)
  const long = filesWith.find(f => f.name === 'long.png')
  assert.ok(long, '带 stitch=1 的 ZIP 应包含 long.png')
  assert.deepEqual(long.data, res.body)
  assert.ok(filesWith.some(f => f.name === 'job.json'))
  assert.equal(filesWith.filter(f => f.name.startsWith('images/')).length, 3)

  // 不带 stitch 参数或 stitch=0 时不含 long.png。
  for (const q of ['', '&stitch=0', '&stitch=false']) {
    const zipPlain = await call(deps, 'GET', `studio/zip?id=${job.id}${q}`)
    assert.equal(zipPlain.status, 200)
    const files = unzipStore(zipPlain.body)
    assert.ok(!files.some(f => f.name === 'long.png'), `不应包含 long.png（${q}）`)
  }
  // 单张 ZIP 即使带 stitch=1 也不附带长图。
  const zipItem = await call(deps, 'GET', `studio/zip?id=${job.id}&item=${itemIds[0]}&stitch=1`)
  assert.equal(zipItem.status, 200)
  const filesItem = unzipStore(zipItem.body)
  assert.ok(!filesItem.some(f => f.name === 'long.png'))
  assert.equal(filesItem.filter(f => f.name.startsWith('images/')).length, 1)

  // 没有成功页时拼接返回 400。
  const emptyJob = await makeJob(root)
  const storedEmpty = await readStudioJob(root, emptyJob.id)
  storedEmpty.items[0].status = 'failed'
  storedEmpty.items[0].file = null
  await saveStudioJob(root, storedEmpty)
  const noImages = await call(deps, 'GET', `studio/stitch?id=${emptyJob.id}`)
  assert.equal(noImages.status, 400)
  assert.equal(noImages.json.error, '还没有可拼接的图片。')
  const noLong = await call(deps, 'GET', `studio/zip?id=${emptyJob.id}&stitch=1`)
  assert.equal(noLong.status, 200)
  assert.ok(!unzipStore(noLong.body).some(f => f.name === 'long.png'))

  // 不存在/非法 job id 走统一错误处理。
  const missing = await call(deps, 'GET', 'studio/stitch?id=missing-job-id')
  assert.equal(missing.status, 404)
  assert.equal(missing.json.error, '画室任务不存在。')
})

test('竖条拼长图：多页超出像素上限时自动等比缩小后拼接，不报错', async () => {
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255]]
  const pages = colors.map(color => makePng(1500, 1500, { color }))
  // 6 × 1500 × 1500 = 13,500,000 像素，超过 4096 × 3072 上限。
  const result = await stitchStudioImages(pages)
  assert.equal(result.count, 6)
  assert.ok(result.width * result.height <= 4096 * 3072)
  // 各页按同一比例缩小，长图仍保持 1:6 的宽高关系。
  assert.ok(result.width < 1500)
  assert.ok(Math.abs(result.height - result.width * 6) <= 6)
  assert.equal(result.pages.length, 6)
  assert.ok(result.pages.every(p => p.width === result.width && p.height * 6 === result.height))
  const out = decodePng(result.buffer)
  assert.equal(out.width, result.width)
  assert.equal(out.height, result.height)
  assert.deepEqual(pixel(out, Math.floor(out.width / 2), Math.floor(out.height / 12)), [255, 0, 0, 255])
  assert.deepEqual(pixel(out, Math.floor(out.width / 2), out.height - 1), [255, 0, 255, 255])
})

test('SC-021 构图变体：仅 SC-021 条目保留 layoutVariant，create/update/export/ZIP/replan-page 全链路一致', async () => {
  const fetchImpl = imageFetch()
  const { root, deps, packDir } = await setup({ fetchImpl })

  // buildStudioItem：raw 优先于 recipe，非法值回退 1，非 SC-021 不输出该字段。
  assert.equal(buildStudioItem({ layout: 'SC-021', layoutVariant: 3 }, 0, { layoutVariant: 2 }).layoutVariant, 3)
  assert.equal(buildStudioItem({ layout: 'SC-021' }, 0, { layoutVariant: 2 }).layoutVariant, 2)
  assert.equal(buildStudioItem({ layout: 'SC-021', layoutVariant: 9 }, 0, { layoutVariant: 'x' }).layoutVariant, 1)
  assert.equal(buildStudioItem({ layout: 'SC-021', layoutVariant: '' }, 0, { layoutVariant: 4 }).layoutVariant, 4)
  const otherItem = buildStudioItem({ layout: 'SC-001', layoutVariant: 3 }, 0, { layoutVariant: 2 })
  assert.equal('layoutVariant' in otherItem, false)

  // studio/create 透传 SC-021 的 layoutVariant，忽略非 SC-021 的。
  const created = await call(deps, 'POST', 'studio/create', {
    mode: 'series', title: '变体测试', topic: '变体测试', recipe: { ...BASE_RECIPE },
    items: [
      { title: '一', theme: '甲', layout: 'SC-021', layoutVariant: 5 },
      { title: '二', theme: '乙', layout: 'SC-021' },
      { title: '三', theme: '丙', layout: 'SC-001', layoutVariant: 6 },
    ],
  })
  assert.equal(created.status, 200)
  const job = created.json.job
  assert.equal(job.items[0].layoutVariant, 5)
  assert.equal(job.items[1].layoutVariant, 1)
  assert.equal('layoutVariant' in job.items[2], false)

  // 导出配方与 ZIP job.json 仅在 SC-021 时带 layoutVariant。
  const exported = exportStudioRecipe(job)
  assert.equal(exported.items[0].layoutVariant, 5)
  assert.equal(exported.items[1].layoutVariant, 1)
  assert.equal('layoutVariant' in exported.items[2], false)
  const zipRes = await call(deps, 'GET', `studio/zip?id=${job.id}`)
  assert.equal(zipRes.status, 200)
  const zipFiles = unzipStore(zipRes.body)
  const doc = JSON.parse(zipFiles.find(f => f.name === 'job.json').data.toString('utf8'))
  assert.equal(doc.items[0].layoutVariant, 5)
  assert.equal(doc.items[2].layoutVariant, undefined)
  assert.ok(!('layoutVariant' in doc.items[2]))

  // studio/update：改 variant 触发 pending；未传 variant 保留旧值且不触发 pending。
  const stored = await readStudioJob(root, job.id)
  stored.items[0].status = 'succeeded'
  stored.items[0].file = null
  stored.items[0].prompt = '旧提示词'
  await saveStudioJob(root, stored)
  const keep = await call(deps, 'POST', 'studio/update', {
    id: job.id,
    items: [
      { id: job.items[0].id, title: '一', theme: '甲', layout: 'SC-021' },
      { id: job.items[1].id, title: '二', theme: '乙', layout: 'SC-021' },
      { id: job.items[2].id, title: '三', theme: '丙', layout: 'SC-001', layoutVariant: 6 },
    ],
  })
  assert.equal(keep.status, 200)
  assert.equal(keep.json.job.items[0].layoutVariant, 5)
  assert.equal(keep.json.job.items[0].status, 'succeeded')
  assert.equal(keep.json.job.items[0].prompt, '旧提示词')
  assert.equal('layoutVariant' in keep.json.job.items[2], false)

  const changed = await call(deps, 'POST', 'studio/update', {
    id: job.id,
    items: [
      { id: job.items[0].id, title: '一', theme: '甲', layout: 'SC-021', layoutVariant: 4 },
      { id: job.items[1].id, title: '二', theme: '乙', layout: 'SC-021', layoutVariant: 7 },
      { id: job.items[2].id, title: '三', theme: '丙', layout: 'SC-001' },
    ],
  })
  assert.equal(changed.status, 200)
  assert.equal(changed.json.job.items[0].layoutVariant, 4)
  assert.equal(changed.json.job.items[0].status, 'pending')
  assert.equal(changed.json.job.items[0].prompt, '')
  assert.equal(changed.json.job.items[1].layoutVariant, 7)
  assert.equal('layoutVariant' in changed.json.job.items[2], false)

  // 删除条目：清理该条目的图片文件与历史版本文件。
  const delJob = await makeJob(root, {
    items: [
      { title: '留', theme: '留', layout: 'SC-021', layoutVariant: 2 },
      { title: '删', theme: '删', layout: 'SC-001' },
    ],
  })
  const doomed = delJob.items[1]
  const kept = delJob.items[0]
  const doomedImage = join(studioJobDir(root, delJob.id), doomed.file)
  assert.ok(await exists(doomedImage))
  const version = await writeStudioVersionImage(root, delJob.id, makePng(8, 8), 'png')
  const versionFile = join(studioJobDir(root, delJob.id), version.file)
  assert.ok(await exists(versionFile))
  const storedDel = await readStudioJob(root, delJob.id)
  storedDel.items[1].history = [{ versionId: version.versionId, file: version.file, format: version.format, mimeType: version.mimeType, prompt: '', instruction: '旧', mode: 'rewrite', createdAt: new Date().toISOString() }]
  await saveStudioJob(root, storedDel)
  const removed = await call(deps, 'POST', 'studio/update', {
    id: delJob.id,
    items: [{ id: kept.id, title: '留', theme: '留', layout: 'SC-021', layoutVariant: 2 }],
  })
  assert.equal(removed.status, 200)
  assert.equal(removed.json.job.items.length, 1)
  assert.equal(await exists(doomedImage), false)
  assert.equal(await exists(versionFile), false)
  assert.ok(await exists(join(studioJobDir(root, delJob.id), kept.file)))

  // studio/replan-page（jobId 分支）：SC-021 设置/继承变体，非 SC-021 删除变体。
  const replanJob = await makeJob(root, {
    mode: 'comic',
    title: '分镜', topic: '小狐狸找月亮',
    items: [
      { title: '一', theme: '出发', layout: 'SC-021', layoutVariant: 3 },
      { title: '二', theme: '月夜', layout: 'SC-021', layoutVariant: 2 },
    ],
  })
  const replanned = await call(deps, 'POST', 'studio/replan-page', {
    id: replanJob.id, itemId: replanJob.items[0].id, recipe: { ...BASE_RECIPE },
    layoutMode: 'fixed', fixedLayout: 'SC-021', layoutVariant: 6,
  })
  assert.equal(replanned.status, 200)
  assert.equal(replanned.json.page.layout, 'SC-021')
  assert.equal(replanned.json.job.items[0].layout, 'SC-021')
  assert.equal(replanned.json.job.items[0].layoutVariant, 6)
  assert.equal(replanned.json.job.items[0].status, 'pending')
  assert.equal(replanned.json.job.items[0].prompt, '')

  // 未传 layoutVariant 时保留条目旧变体（3）。
  const replanKeep = await call(deps, 'POST', 'studio/replan-page', {
    id: replanJob.id, itemId: replanJob.items[0].id, recipe: { ...BASE_RECIPE },
    layoutMode: 'fixed', fixedLayout: 'SC-021',
  })
  assert.equal(replanKeep.status, 200)
  assert.equal(replanKeep.json.job.items[0].layoutVariant, 6)

  // 重规划为非 SC-021 时删除 layoutVariant。
  const replanOther = await call(deps, 'POST', 'studio/replan-page', {
    id: replanJob.id, itemId: replanJob.items[1].id, recipe: { ...BASE_RECIPE },
    layoutMode: 'fixed', fixedLayout: 'SC-001', layoutVariant: 5,
  })
  assert.equal(replanOther.status, 200)
  assert.equal(replanOther.json.job.items[1].layout, 'SC-001')
  assert.equal('layoutVariant' in replanOther.json.job.items[1], false)

  // composeStudioPrompt：条目级 layoutVariant 优先于配方级。
  const settings = { studio: { packDir } }
  const catalog = await loadCatalog({ root, settings })
  assert.equal(catalog.ready, true)
  const itemOverride = await composeStudioPrompt(
    { layout: 'SC-021', layoutVariant: 2, ratio: '16:9', mode: 'graphic-text' },
    { theme: '雨后街道', layoutVariant: 5 },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(itemOverride.promptZh.includes('类型 05'))
  assert.ok(!itemOverride.promptZh.includes('类型 02'))
  assert.ok(itemOverride.promptZh.includes('左右等分'))
  const recipeFallback = await composeStudioPrompt(
    { layout: 'SC-021', layoutVariant: 2, ratio: '9:16', mode: 'graphic-text' },
    { theme: '雨后街道' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(recipeFallback.promptZh.includes('类型 02'))
  assert.ok(recipeFallback.promptZh.includes('上下等分'))
  // 非法条目变体回退到配方变体。
  const badItemVariant = await composeStudioPrompt(
    { layout: 'SC-021', layoutVariant: 2, ratio: '1:1', mode: 'graphic-text' },
    { theme: '雨后街道', layoutVariant: 99 },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(badItemVariant.promptZh.includes('类型 02'))
  assert.ok(photoLayout('- 【类型 01】甲\n- 【类型 02】乙', 1, false, '16:9').includes('左右等分'))
})

test('客户端画室模型纯函数：回写/改图载荷、长图文件名、分享配方脱敏、SC-021 变体与导入字段', () => {
  // applyPayload：字段白名单与裁剪焦点范围。
  const cover = applyPayload({ jobId: 'job-1', itemId: 'it-1', target: 'cover', articleId: 'a-1', crop: { offsetX: 1.4, offsetY: -0.3 }, extra: 'x' })
  assert.deepEqual(cover, { id: 'job-1', itemId: 'it-1', target: 'cover', articleId: 'a-1', crop: { offsetX: 1, offsetY: 0 } })
  const inline = applyPayload({ id: 'job-1', itemId: 'it-2', target: 'inline', articleId: 'a-1', blockId: 'b-1' })
  assert.deepEqual(inline, { id: 'job-1', itemId: 'it-2', target: 'inline', articleId: 'a-1', blockId: 'b-1' })
  assert.deepEqual(applyPayload({ jobId: 'j', itemId: 'i', target: 'library' }), { id: 'j', itemId: 'i', target: 'library' })
  assert.throws(() => applyPayload({ itemId: 'i', target: 'library' }), /缺少画室任务编号/)
  assert.throws(() => applyPayload({ jobId: 'j', target: 'library' }), /请选择要回写的图片/)
  assert.throws(() => applyPayload({ jobId: 'j', itemId: 'i', target: 'bad' }), /回写目标只能是/)
  assert.throws(() => applyPayload({ jobId: 'j', itemId: 'i', target: 'cover' }), /请先选择要设为封面的稿件/)
  assert.throws(() => applyPayload({ jobId: 'j', itemId: 'i', target: 'inline', articleId: 'a' }), /请选择要插入的段落/)

  // editPayload：默认整图改写，局部重绘必须是 PNG data URL 蒙版。
  assert.deepEqual(editPayload({ jobId: 'j', itemId: 'i', instruction: ' 把猫换成狗 ' }), { id: 'j', itemId: 'i', instruction: '把猫换成狗', mode: 'rewrite' })
  const inpaint = editPayload({ id: 'j', itemId: 'i', instruction: '改天色', mode: 'inpaint', mask: 'data:image/png;base64,AAAA' })
  assert.deepEqual(inpaint, { id: 'j', itemId: 'i', instruction: '改天色', mode: 'inpaint', mask: 'data:image/png;base64,AAAA' })
  assert.throws(() => editPayload({ jobId: 'j', itemId: 'i', instruction: 'x', mode: 'inpaint', mask: 'data:image/jpeg;base64,AAAA' }), /请先涂出要修改的区域/)
  assert.throws(() => editPayload({ jobId: 'j', itemId: 'i', instruction: '' }), /请先写一句改法/)
  assert.throws(() => editPayload({ jobId: 'j', itemId: 'i', instruction: 'x'.repeat(1001) }), /改法不能超过 1000 字/)
  assert.throws(() => editPayload({ jobId: 'j', itemId: 'i', instruction: 'x', mode: 'blur' }), /改图方式无效/)

  // 地址与文件名。
  assert.equal(stitchFilename('abcdef123456'), 'studio-abcdef12-long.png')
  assert.equal(stitchFilename(''), 'studio-job-long.png')
  assert.equal(studioImageUrl('j1', 'i1'), 'studio/image?job=j1&item=i1')
  assert.equal(studioImageUrl('j1', 'i1', 3), 'studio/image?job=j1&item=i1&v=3')
  assert.equal(studioVersionUrl('j1', 'i1', 'v9'), 'studio/image?job=j1&item=i1&version=v9')

  // 分享配方文本：剥离密钥/路径/蒙版/data URL/绝对路径。
  const shared = JSON.parse(shareRecipeText({
    recipe: { style: 'ink', apiKey: 'sk-secret', baseUrl: 'https://x', token: 't', nested: { password: 'p', path: '/home/u/a.png' } },
    refs: [{ assetId: 'asset-1', refDataUrl: 'data:image/png;base64,AAAA', file: 'x.png', mask: 'm' }],
    items: [{ title: '一', note: 'C:\\Users\\me\\a.png', keep: '正常文本', data: 'data:image/png;base64,BBBB', layoutVariant: 3 }],
  }))
  assert.equal(shared.recipe.style, 'ink')
  assert.equal('apiKey' in shared.recipe, false)
  assert.equal('baseUrl' in shared.recipe, false)
  assert.equal('token' in shared.recipe, false)
  assert.equal('password' in shared.recipe.nested, false)
  assert.equal('path' in shared.recipe.nested, false)
  assert.deepEqual(shared.refs[0], { assetId: 'asset-1' })
  assert.deepEqual(shared.items[0], { title: '一', note: '', keep: '正常文本', data: '', layoutVariant: 3 })

  // SC-021 变体选项与标签。
  const opts = layoutVariantOptions()
  assert.equal(opts.length, 7)
  assert.equal(opts[2].label, '类型 03 · 越界破框')
  opts[0].label = '被改'
  assert.equal(layoutVariantOptions()[0].label, '类型 01 · 跨界续绘')
  assert.equal(layoutVariantLabel(3), '类型 03 · 越界破框')
  assert.equal(layoutVariantLabel(99), '类型 01 · 跨界续绘')
  assert.equal(normalizeLayoutVariant('x', 2), 2)
  assert.equal(normalizeLayoutVariant(0), 1)
  assert.equal(normalizeLayoutVariant('5', 2), 5)

  // 草稿卡片与漫图页：仅合法整数变体透传。
  const card = createDraftCard({ title: ' 一 ', theme: '甲', text: '文', layout: 'SC-021', layoutVariant: '4' }, 'k1')
  assert.equal(card.layoutVariant, 4)
  assert.equal(createDraftCard({ title: '二', layoutVariant: 8 }, 'k2').layoutVariant, undefined)
  assert.equal(draftCardPayload(card).layoutVariant, 4)
  assert.equal('layoutVariant' in draftCardPayload({ title: '二', layout: 'SC-021' }), false)
  assert.equal(draftCardPayload({ title: '二', layoutVariant: 2.5 }).layoutVariant, undefined)
  const page = createComicPage({ title: '页', theme: '场', text: '白', layout: 'SC-021', layoutVariant: 7, narration: true }, 'p1')
  assert.equal(page.layoutVariant, 7)
  assert.equal(page.narration, true)
  assert.equal(createComicPage({ title: '页', layoutVariant: 0 }, 'p2').layoutVariant, undefined)
  const pageOut = comicPagePayload(page)
  assert.equal(pageOut.layoutVariant, 7)
  assert.equal(pageOut.narration, true)
  assert.equal('layoutVariant' in comicPagePayload({ title: '页', layout: 'SC-021' }), false)

  // 配方导入字段：layoutVariant 仅接受 1..7 整数（字符串数字可转），fusion 仅布尔。
  assert.deepEqual(pickRecipeImportFields({ style: 'a', layoutVariant: '3', fusion: 'true', refDataUrl: 'data:x' }), { style: 'a', layoutVariant: 3 })
  assert.deepEqual(pickRecipeImportFields({ layoutVariant: 8 }), {})
  assert.deepEqual(pickRecipeImportFields({ layoutVariant: 2.5 }), {})
  assert.deepEqual(pickRecipeImportFields({ fusion: false }), { fusion: false })
  assert.deepEqual(pickRecipeImportFields({ layoutVariant: 1 }), { layoutVariant: 1 })
})

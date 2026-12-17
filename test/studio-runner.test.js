import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { acquireJobLeaseSync, createJobOwner, disposeJobOwner } from '../src/job-lease.js'
import { loadCatalog } from '../src/studio-catalog.js'
import { studioSize } from '../src/studio-options.js'
import {
  buildStudioJob, readStudioItemImage, readStudioJob, recoverStudioJobs, saveStudioJob, studioJobFile, writeStudioItemImage, writeStudioRefImage,
} from '../src/studio-store.js'
import {
  cancelStudioJob, continueStudioJob, detectStudioImageFormat, formatStudioError, isNonRetryableStudioError,
  processStudioQueue, retryStudioJob, startStudioJob, waitForStudioIdle,
} from '../src/studio-runner.js'
import { makeTempDir, makeTempRoot, makeWebp, TINY_JPEG, TINY_PNG, TINY_WEBP, writeFixturePack } from './studio-fixtures.mjs'

const ARK_URL = 'https://ark.cn-beijing.volces.com/api/v3/images/generations'
const BAILIAN_URL = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'

async function fixture({ settings = {}, pack = true } = {}) {
  const root = await makeTempRoot('studio-runner-')
  let packDir = ''
  if (pack) packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const baseSettings = {
    coverProvider: 'ark', arkKey: 'ark-secret-key-123', arkModel: 'doubao-seedream-test',
    studio: { packDir },
    ...settings,
  }
  return { root, settings: baseSettings, packDir }
}

async function newJob(root, { mode = 'single', recipe = {}, items = [], topic = '测试主题' } = {}) {
  const job = buildStudioJob({ mode, title: '测试作品', recipe, topic, items })
  await saveStudioJob(root, job)
  return job
}

function pngReply(buffer = TINY_PNG) {
  return new Response(JSON.stringify({ data: [{ b64_json: buffer.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function jsonFetch(handler) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = null
    if (typeof init.body === 'string') { try { body = JSON.parse(init.body) } catch { body = init.body } }
    const record = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body, rawBody: init.body }
    calls.push(record)
    const res = await handler(record, calls.length)
    return res ?? pngReply()
  }
  fetchImpl.calls = calls
  return fetchImpl
}

function dataUrlPayloads(value) {
  if (Array.isArray(value)) return value
  return typeof value === 'string' ? [value] : []
}

async function runJob(root, job, { settings, fetchImpl, sampleOnly = false, env = null } = {}) {
  await startStudioJob({ root, jobId: job.id, sampleOnly, settings, fetchImpl, env })
  const idle = await waitForStudioIdle(root)
  assert.equal(idle, true, '生成队列未在限定时间内结束')
  return readStudioJob(root, job.id)
}

async function refJob(root, { jobId = 'studio-refs-01', provider = 'ark', refCount = 0, recipe = {}, items = [{ theme: '统一风格测试' }], mode = 'series' } = {}) {
  const refs = []
  const dataUrls = []
  for (let i = 0; i < refCount; i += 1) {
    const buffer = makeWebp(30 + i)
    const saved = await writeStudioRefImage(root, jobId, buffer, 'image/webp')
    refs.push({ assetId: saved.assetId, role: i === 0 ? 'subject' : 'style' })
    dataUrls.push(`data:image/webp;base64,${buffer.toString('base64')}`)
  }
  const job = buildStudioJob({
    id: jobId, mode, title: '测试作品', topic: '测试主题',
    recipe: {
      provider, resolution: '2K', ratio: '1:1', style: '', layout: 'none', color: '', tone: '',
      mode: 'graphic-text', language: 'zh', whitespace: 'none', refs, ...recipe,
    },
    items,
  })
  await saveStudioJob(root, job)
  return { job, dataUrls }
}

test('detectStudioImageFormat / formatStudioError / isNonRetryableStudioError 行为符合约定', () => {
  assert.equal(detectStudioImageFormat(TINY_PNG), 'png')
  assert.equal(detectStudioImageFormat(TINY_JPEG), 'jpeg')
  assert.equal(detectStudioImageFormat(TINY_WEBP), 'webp')
  assert.equal(detectStudioImageFormat(Buffer.from('<html>not image</html>')), null)
  assert.equal(detectStudioImageFormat(Buffer.alloc(0)), null)
  assert.equal(detectStudioImageFormat(null), null)

  const secret = 'ark-secret-key-123'
  const redacted = formatStudioError(new Error(`请求失败 key=${secret} Bearer tok_abcdef`), secret, 'ark')
  assert.equal(redacted.includes(secret), false)
  assert.equal(redacted.includes('tok_abcdef'), false)
  assert.ok(redacted.includes('[已隐藏]'))

  const timeoutErr = Object.assign(new Error('timeout'), { name: 'TimeoutError' })
  assert.equal(formatStudioError(timeoutErr, secret, 'ark'), '生成超时，请重试。')
  assert.equal(isNonRetryableStudioError(timeoutErr, '生成超时，请重试。'), false)

  const mmTimeout = Object.assign(new Error('MiniMax 图片生成已等待 600 秒并断开。'), { code: 'MINIMAX_TIMEOUT', nonRetryable: true })
  assert.ok(formatStudioError(mmTimeout, secret, 'minimax').includes('600 秒'))
  assert.equal(isNonRetryableStudioError(mmTimeout, ''), true)

  assert.equal(isNonRetryableStudioError(Object.assign(new Error('x'), { nonRetryable: true }), ''), true)
  assert.equal(isNonRetryableStudioError(new Error('提示词未通过百炼内容审核，请调整后重试。')), true)
  assert.equal(isNonRetryableStudioError(new Error('火山方舟鉴权失败，请检查 API Key 和模型权限。')), true)
  assert.equal(isNonRetryableStudioError(new Error('生成失败，请重试。')), false)
})

test('单张生成：方舟尺寸比例、提示词、落盘、锚点与摘要正确', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    recipe: {
      provider: 'ark', model: 'doubao-seedream-test', resolution: '2K', ratio: '3:4',
      mode: 'graphic-text', style: '', layout: 'none', color: '', tone: '', language: 'zh', whitespace: 'none',
    },
    items: [{ theme: '雪山日出', text: '清晨的第一缕阳光', layout: 'none', ratio: '3:4' }],
    topic: '雪山日出',
  })
  const fetchImpl = jsonFetch(() => pngReply())
  const done = await runJob(root, job, { settings, fetchImpl })

  assert.equal(fetchImpl.calls.length, 1)
  const call = fetchImpl.calls[0]
  assert.equal(call.url, ARK_URL)
  assert.equal(call.body.model, 'doubao-seedream-test')
  assert.equal(call.body.size, studioSize('ark', '3:4', '2K'))
  assert.equal(call.body.size, '2048x2730')
  assert.equal(call.body.image, undefined)
  assert.ok(call.body.prompt.includes('雪山日出'))
  assert.ok(call.body.prompt.includes('清晨的第一缕阳光'))
  assert.equal(call.body.prompt.includes('ark-secret-key-123'), false)
  assert.equal(call.headers.authorization, 'Bearer ark-secret-key-123')

  assert.equal(done.status, 'succeeded')
  const item = done.items[0]
  assert.equal(item.status, 'succeeded')
  assert.equal(item.attempts, 1)
  assert.equal(item.file, `image-${item.id}.png`)
  assert.equal(item.assetId, item.id)
  assert.equal(item.format, 'png')
  assert.ok(typeof item.durationMs === 'number' && item.durationMs >= 0)
  assert.ok(item.prompt.includes('雪山日出'))
  assert.equal(done.anchorItemId, item.id)
  assert.deepEqual(done.summary, { ...done.summary, total: 1, succeeded: 1, failed: 0 })

  const image = await readStudioItemImage(root, done.id, item.id)
  assert.deepEqual(image.buffer, TINY_PNG)
  assert.equal(image.mimeType, 'image/png')

  const rawJob = await readFile(studioJobFile(root, done.id), 'utf8')
  assert.equal(rawJob.includes('ark-secret-key-123'), false)
  assert.equal((await stat(studioJobFile(root, done.id))).isFile(), true)
})

test('方舟多参考图：透传顺序、上限截断与画风参考自动附加', async () => {
  const { root, settings } = await fixture()
  const capped = await refJob(root, { jobId: 'studio-refs-cap', refCount: 5, recipe: { style: 'FA-001' } })
  const fetch1 = jsonFetch(() => pngReply())
  const done1 = await runJob(root, capped.job, { settings, fetchImpl: fetch1 })
  assert.equal(done1.status, 'succeeded')
  assert.equal(fetch1.calls.length, 1)
  const body1 = fetch1.calls[0].body
  assert.ok(Array.isArray(body1.image))
  assert.equal(body1.image.length, 4, '方舟最多 4 张参考图')
  assert.deepEqual(body1.image, capped.dataUrls.slice(0, 4))
  assert.ok(body1.prompt.includes('图 1'))
  assert.ok(body1.prompt.includes('图 4'))
  assert.equal(body1.prompt.includes('图 5'), false)
  assert.equal(body1.prompt.includes('图 6'), false)
  assert.equal(typeof done1.items[0].prompt, 'string')

  const ordered = await refJob(root, { jobId: 'studio-refs-order', refCount: 2, recipe: { style: 'FA-001' } })
  const fetch2 = jsonFetch(() => pngReply())
  const done2 = await runJob(root, ordered.job, { settings, fetchImpl: fetch2 })
  assert.equal(done2.status, 'succeeded')
  const body2 = fetch2.calls[0].body
  assert.equal(body2.image.length, 3, '两张用户图 + 一张画风参考')
  assert.equal(body2.image[0], ordered.dataUrls[0])
  assert.equal(body2.image[1], ordered.dataUrls[1])
  const styleDataUrl = `data:image/webp;base64,${makeWebp(40).toString('base64')}`
  assert.equal(body2.image[2], styleDataUrl)
  assert.ok(body2.prompt.includes('图 3'))
  assert.equal(body2.prompt.includes('图 4'), false)
})

test('MiniMax：仅有 1 个参考图名额，走编辑接口且只透传首张', async () => {
  const { root, settings } = await fixture({
    settings: { minimaxKey: 'mm-secret-key', minimaxModel: 'image-01' },
  })
  const { job, dataUrls } = await refJob(root, { jobId: 'studio-refs-mm', provider: 'minimax', refCount: 2, recipe: { ratio: '3:4', resolution: '1K' } })
  const fetchImpl = jsonFetch(() => pngReply())
  const done = await runJob(root, job, { settings, fetchImpl })

  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 1)
  const call = fetchImpl.calls[0]
  assert.equal(call.url, 'https://api.minimax.cn/v1/images/edits')
  assert.equal(call.body.model, 'image-01')
  assert.equal(call.body.size, studioSize('minimax', '3:4', '1K'))
  assert.deepEqual(call.body.images, [{ image_url: dataUrls[0] }])
  assert.equal(call.body.images[0].image_url, dataUrls[0])
  assert.equal(call.body.images[0].image_url === dataUrls[1], false)
  assert.ok(call.body.prompt.includes('图 1'))
  assert.equal(call.body.prompt.includes('图 2'), false)
  assert.equal(JSON.stringify(call.body).includes('mm-secret-key'), false)
})

test('百炼：多参考图上限 3、尺寸格式与图片链接下载落盘', async () => {
  const { root, settings } = await fixture({
    settings: { bailianKey: 'bl-secret-key', bailianModel: 'wan2.2-t2i-flash' },
  })
  const { job, dataUrls } = await refJob(root, { jobId: 'studio-refs-bl', provider: 'bailian', refCount: 4, recipe: { ratio: '16:9', resolution: '2K' } })
  const downloadUrl = 'https://img.example.test/out.png'
  const fetchImpl = jsonFetch((rec) => {
    if (rec.url === BAILIAN_URL) {
      return new Response(JSON.stringify({ output: { choices: [{ message: { content: [{ image: downloadUrl }] } }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (rec.url === downloadUrl) {
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    return null
  })
  const done = await runJob(root, job, { settings, fetchImpl })

  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 2)
  const call = fetchImpl.calls[0]
  assert.equal(call.url, BAILIAN_URL)
  assert.equal(call.body.model, 'wan2.2-t2i-flash')
  assert.equal(call.body.parameters.size, studioSize('bailian', '16:9', '2K'))
  const content = call.body.input.messages[0].content
  assert.equal(content.length, 4, '3 张参考图 + 1 段文本')
  assert.equal(content.filter(part => typeof part.image === 'string').length, 3)
  assert.equal(content[0].image, dataUrls[0])
  assert.equal(content[1].image, dataUrls[1])
  assert.equal(content[2].image, dataUrls[2])
  const text = content.find(part => typeof part.text === 'string').text
  assert.ok(text.includes('图 3'))
  assert.equal(text.includes('图 4'), false)
  assert.equal(fetchImpl.calls[1].url, downloadUrl)
  const image = await readStudioItemImage(root, done.id, done.items[0].id)
  assert.deepEqual(image.buffer, TINY_PNG)
})

test('Gemini：参考图数量上限 3、inlineData 透传与合法比例映射', async () => {
  const { root, settings } = await fixture({
    settings: { geminiKey: 'gm-secret-key', geminiModel: 'gemini-2.5-flash-image', geminiBaseUrl: 'https://gemini.example.test' },
  })
  const { job, dataUrls } = await refJob(root, { jobId: 'studio-refs-gm', provider: 'gemini', refCount: 4, recipe: { ratio: '16:9', resolution: '2K' } })
  const fetchImpl = jsonFetch(() => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG.toString('base64') } }] } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const done = await runJob(root, job, { settings, fetchImpl })

  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 1)
  const call = fetchImpl.calls[0]
  assert.equal(call.url, 'https://gemini.example.test/v1beta/models/gemini-2.5-flash-image:generateContent')
  assert.equal(call.headers['x-goog-api-key'], 'gm-secret-key')
  const parts = call.body.contents[0].parts
  const inline = parts.filter(part => part.inlineData)
  assert.equal(inline.length, 3)
  assert.equal(inline[0].inlineData.data, dataUrls[0].split(',')[1])
  assert.equal(inline[1].inlineData.data, dataUrls[1].split(',')[1])
  assert.equal(inline[2].inlineData.data, dataUrls[2].split(',')[1])
  assert.equal(parts[parts.length - 1].text.includes('图 3'), true)
  assert.equal(parts[parts.length - 1].text.includes('图 4'), false)
  assert.equal(call.body.generationConfig.imageConfig.aspectRatio, '16:9')
  assert.deepEqual(call.body.generationConfig.responseModalities, ['IMAGE'])
})

test('OpenAI：有参考图走 edits multipart 上限 4，无参考图走 generations JSON', async () => {
  const { root, settings } = await fixture({
    settings: { openaiKey: 'oa-secret-key', openaiModel: 'gpt-image-2', openaiBaseUrl: 'https://openai.example.test/v1' },
  })
  const withRefs = await refJob(root, { jobId: 'studio-refs-oa', provider: 'openai', refCount: 5, recipe: { ratio: '3:4', resolution: '2K' } })
  const fetch1 = jsonFetch((rec) => {
    if (rec.url.endsWith('/images/edits')) return pngReply()
    return null
  })
  const done1 = await runJob(root, withRefs.job, { settings, fetchImpl: fetch1 })
  assert.equal(done1.status, 'succeeded')
  assert.equal(fetch1.calls.length, 1)
  const call1 = fetch1.calls[0]
  assert.equal(call1.url, 'https://openai.example.test/v1/images/edits')
  assert.ok(call1.rawBody instanceof FormData)
  assert.equal(call1.rawBody.get('model'), 'gpt-image-2')
  assert.equal(call1.rawBody.get('size'), '1024x1536')
  assert.equal(call1.rawBody.getAll('image').length, 4)
  assert.equal(call1.rawBody.get('prompt').includes('图 4'), true)
  assert.equal(call1.rawBody.get('prompt').includes('图 5'), false)

  const plain = await newJob(root, {
    recipe: {
      provider: 'openai', resolution: '2K', ratio: '16:9', mode: 'pure-image', style: '',
      layout: 'none', color: '', tone: '', language: 'zh', whitespace: 'none', refs: [],
    },
    items: [{ theme: '极简几何', text: '', layout: 'none', ratio: '16:9', mode: 'pure-image' }],
  })
  const fetch2 = jsonFetch((rec) => (rec.url.endsWith('/images/generations') ? pngReply() : null))
  const done2 = await runJob(root, plain, { settings, fetchImpl: fetch2 })
  assert.equal(done2.status, 'succeeded')
  assert.equal(fetch2.calls.length, 1)
  assert.equal(fetch2.calls[0].url, 'https://openai.example.test/v1/images/generations')
  assert.equal(fetch2.calls[0].body.model, 'gpt-image-2')
  assert.equal(fetch2.calls[0].body.size, '1536x1024')
  assert.equal(fetch2.calls[0].body.prompt.includes('极简几何'), true)
})

test('自定义兼容接口：未开启图生图时拒绝参考图；无参考图可正常生成', async () => {
  const { root, settings } = await fixture({
    settings: { compatKey: 'cp-secret-key', compatModel: 'compat-model', compatBaseUrl: 'https://compat.example.test/v1', compatEdits: false },
  })
  const { job } = await refJob(root, { jobId: 'studio-refs-cp', provider: 'openai-compat', refCount: 1 })
  const fetch1 = jsonFetch(() => pngReply())
  const done1 = await runJob(root, job, { settings, fetchImpl: fetch1 })
  assert.equal(fetch1.calls.length, 0, '未开启图生图时不应发起生图请求')
  assert.equal(done1.status, 'failed')
  assert.equal(done1.items[0].status, 'failed')
  assert.ok(done1.items[0].error.includes('无法使用参考图'))
  assert.equal(done1.items[0].error.includes('cp-secret-key'), false)
  assert.equal(done1.items[0].file, null)

  const plain = await newJob(root, {
    recipe: {
      provider: 'openai-compat', resolution: '2K', ratio: '1:1', mode: 'graphic-text', style: '',
      layout: 'none', color: '', tone: '', language: 'zh', whitespace: 'none', refs: [],
    },
    items: [{ theme: '兼容接口测试', layout: 'none', ratio: '1:1' }],
  })
  const fetch2 = jsonFetch((rec) => (rec.url.endsWith('/images/generations') ? pngReply() : null))
  const done2 = await runJob(root, plain, { settings, fetchImpl: fetch2 })
  assert.equal(done2.status, 'succeeded')
  assert.equal(fetch2.calls.length, 1)
  assert.equal(fetch2.calls[0].url, 'https://compat.example.test/v1/images/generations')
  assert.equal(fetch2.calls[0].body.model, 'compat-model')
  assert.equal(fetch2.calls[0].body.size, studioSize('openai-compat', '1:1', '2K'))
})

test('无 Key / 未登录订阅：不发请求，回中文配置提示', async () => {
  const { root, settings } = await fixture({ pack: false, settings: { arkKey: '' } })
  const job = await newJob(root, {
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '无密钥测试', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => pngReply())
  const done = await runJob(root, job, { settings, fetchImpl })
  assert.equal(fetchImpl.calls.length, 0)
  assert.equal(done.status, 'failed')
  assert.equal(done.items[0].status, 'failed')
  assert.equal(done.items[0].error, '请先在设置中填写火山方舟 API Key。')
  assert.equal(done.items[0].file, null)

  const subRoot = makeTempRoot('studio-runner-sub-')
  const subEnv = await subRoot
  const subJob = await newJob(subEnv, {
    recipe: { provider: 'chatgpt-sub', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '订阅未登录', layout: 'none' }],
  })
  const fetch2 = jsonFetch(() => pngReply())
  const done2 = await runJob(subEnv, subJob, { settings, fetchImpl: fetch2 })
  assert.equal(fetch2.calls.length, 0)
  assert.equal(done2.items[0].error, '请先在设置中登录 ChatGPT 订阅账号。')
})

test('资源包未就绪且使用资源画风时不发请求，条目记为失败', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: 'FA-001', layout: 'none', language: 'zh' },
    items: [{ theme: '离线资源', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => pngReply())
  const done = await runJob(root, job, { settings, fetchImpl, env: { HANDRAW_BUILTIN: '0' } })
  assert.equal(fetchImpl.calls.length, 0)
  assert.equal(done.status, 'failed')
  assert.equal(done.items[0].error, '画室资源包尚未就绪，请先同步资源包或配置本地资源目录。')
})

test('超时错误可重试并继续下一张，其余成功时任务为 partial', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '第一张', layout: 'none' }, { theme: '第二张', layout: 'none' }],
  })
  const fetchImpl = jsonFetch((rec, n) => {
    if (n === 1) throw Object.assign(new Error('socket timeout'), { name: 'TimeoutError' })
    return pngReply()
  })
  const done = await runJob(root, job, { settings, fetchImpl })
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(done.items[0].status, 'failed')
  assert.equal(done.items[0].error, '生成超时，请重试。')
  assert.equal(done.items[0].attempts, 1)
  assert.equal(done.items[1].status, 'succeeded')
  assert.equal(done.status, 'partial')
  assert.deepEqual({ total: done.summary.total, succeeded: done.summary.succeeded, failed: done.summary.failed }, { total: 2, succeeded: 1, failed: 1 })
})

test('内容审核 / 鉴权失败等不可重试错误会中断剩余项且不泄漏 Key', async () => {
  const { root, settings } = await fixture({
    settings: { bailianKey: 'bl-secret-key', bailianModel: 'wan2.2-t2i-flash' },
  })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'bailian', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '甲', layout: 'none' }, { theme: '乙', layout: 'none' }, { theme: '丙', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => new Response(JSON.stringify({ code: 'DataInspectionFailed', message: 'inappropriate content' }), { status: 400, headers: { 'content-type': 'application/json' } }))
  const done = await runJob(root, job, { settings, fetchImpl })
  assert.equal(fetchImpl.calls.length, 1, '不可重试错误后不应继续请求')
  assert.equal(done.items[0].status, 'failed')
  assert.ok(done.items[0].error.includes('内容审核'))
  assert.equal(done.items[1].status, 'pending')
  assert.equal(done.items[2].status, 'pending')
  assert.equal(done.status, 'failed')

  const authRoot = await makeTempRoot('studio-runner-auth-')
  const authJob = await newJob(authRoot, {
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '鉴权', layout: 'none' }],
  })
  const authFetch = jsonFetch(() => new Response(JSON.stringify({ error: { message: 'invalid key ark-secret-key-123 Bearer tok_leak' } }), { status: 401, headers: { 'content-type': 'application/json' } }))
  const authDone = await runJob(authRoot, authJob, { settings: await fixture({ pack: false }).then(x => x.settings), fetchImpl: authFetch })
  assert.equal(authFetch.calls.length, 1)
  assert.equal(authDone.status, 'failed')
  assert.ok(authDone.items[0].error.includes('鉴权失败'))
  assert.equal(authDone.items[0].error.includes('ark-secret-key-123'), false)
  assert.equal(authDone.items[0].error.includes('tok_leak'), false)
})

test('生成结果不是有效图片时记为失败并保留中文错误', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '坏图片', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('<html>not image</html>').toString('base64') }] }), { status: 200 }))
  const done = await runJob(root, job, { settings, fetchImpl })
  assert.equal(done.status, 'failed')
  assert.ok(done.items[0].error.includes('生成结果'))
  assert.equal(done.items[0].file, null)
  await assert.rejects(() => readStudioItemImage(root, done.id, done.items[0].id), /画室图片不存在/)
})

test('重试单张 / 重试全部失败项：attempts 递增，重试校验返回正确状态码', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '甲', layout: 'none' }, { theme: '乙', layout: 'none' }],
  })
  let fail = true
  const fetchImpl = jsonFetch(() => (fail
    ? new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 500, headers: { 'content-type': 'application/json' } })
    : pngReply()))
  const first = await runJob(root, job, { settings, fetchImpl })
  assert.equal(first.status, 'failed')
  assert.equal(first.items[0].status, 'failed')
  assert.equal(first.items[1].status, 'failed')
  assert.equal(first.summary.failed, 2)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(first.items[0].attempts, 1)

  await assert.rejects(() => retryStudioJob({ root, jobId: job.id }), (err) => err.status === 400 && /请指定要重试的条目/.test(err.message))
  await assert.rejects(() => retryStudioJob({ root, jobId: job.id, itemId: 'no-such-item-id' }), (err) => err.status === 404 && /画室条目不存在/.test(err.message))
  await assert.rejects(() => startStudioJob({ root, jobId: 'missing-job-id', settings, fetchImpl }), (err) => err.status === 404)

  fail = false
  const itemA = first.items[0]
  await retryStudioJob({ root, jobId: job.id, itemId: itemA.id, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const afterOne = await readStudioJob(root, job.id)
  assert.equal(afterOne.items[0].status, 'succeeded')
  assert.equal(afterOne.items[0].attempts, 2)
  assert.equal(afterOne.items[1].status, 'failed')
  assert.equal(afterOne.items[1].attempts, 1)
  assert.equal(afterOne.status, 'partial')
  assert.equal(fetchImpl.calls.length, 3)

  await retryStudioJob({ root, jobId: job.id, all: true, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const afterAll = await readStudioJob(root, job.id)
  assert.equal(afterAll.items[1].status, 'succeeded')
  assert.equal(afterAll.items[1].attempts, 2)
  assert.equal(afterAll.items[0].attempts, 2, '已成功的条目不应被再次生成')
  assert.equal(afterAll.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 4)

  await assert.rejects(() => retryStudioJob({ root, jobId: job.id, all: true, settings, fetchImpl }), (err) => err.status === 400 && /没有可重试的失败项/.test(err.message))
})

test('取消任务：保留已完成图片，未开始条目置 canceled，后续不再发请求', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '甲', layout: 'none' }, { theme: '乙', layout: 'none' }, { theme: '丙', layout: 'none' }],
  })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const fetchImpl = jsonFetch(async () => { await gate; return pngReply() })
  await startStudioJob({ root, jobId: job.id, settings, fetchImpl })
  const deadline = Date.now() + 3000
  let running = false
  while (Date.now() < deadline) {
    const cur = await readStudioJob(root, job.id)
    if (cur.items[0].status === 'running') { running = true; break }
    await new Promise(r => setTimeout(r, 10))
  }
  assert.equal(running, true, '首个条目应处于 running')
  const canceled = await cancelStudioJob({ root, jobId: job.id })
  assert.equal(canceled.status, 'canceled')
  assert.equal(canceled.items[1].status, 'canceled')
  assert.equal(canceled.items[2].status, 'canceled')
  release()
  assert.equal(await waitForStudioIdle(root), true)
  const done = await readStudioJob(root, job.id)
  assert.equal(done.status, 'canceled')
  assert.equal(done.items[0].status, 'succeeded')
  assert.ok(done.items[0].file)
  assert.equal(done.items[1].status, 'canceled')
  assert.equal(done.items[2].status, 'canceled')
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(await cancelStudioJob({ root, jobId: job.id }).then(j => j.status), 'canceled')
  await assert.rejects(() => startStudioJob({ root, jobId: job.id, settings, fetchImpl }), (err) => err.status === 409 && /已取消/.test(err.message))
})

test('进程重启恢复：running 置 interrupted，继续生成只补剩余项并沿用首张锚点', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '第一张', layout: 'none' }, { theme: '第二张', layout: 'none' }, { theme: '第三张', layout: 'none' }],
  })
  const doneImage = await writeStudioItemImage(root, job.id, job.items[0].id, TINY_PNG, 'png')
  const stored = await readStudioJob(root, job.id)
  stored.status = 'running'
  stored.stage = 'generating'
  stored.items[0].status = 'succeeded'
  stored.items[0].file = doneImage.file
  stored.items[0].format = doneImage.format
  stored.items[0].assetId = stored.items[0].id
  stored.items[1].status = 'running'
  stored.items[1].attempts = 1
  await saveStudioJob(root, stored)

  const recovered = await recoverStudioJobs(root)
  assert.deepEqual(recovered, [job.id])
  const afterRecover = await readStudioJob(root, job.id)
  assert.equal(afterRecover.status, 'interrupted')
  assert.equal(afterRecover.items[0].status, 'succeeded', '已完成图片应保留')
  assert.equal(afterRecover.items[1].status, 'interrupted')
  assert.equal(afterRecover.items[2].status, 'pending')

  const fetchImpl = jsonFetch(() => pngReply())
  await continueStudioJob({ root, jobId: job.id, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const done = await readStudioJob(root, job.id)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.items[0].attempts || 0, 0, '已完成的条目不应重新生成')
  assert.equal(done.items[1].attempts, 2)
  assert.equal(done.items[1].status, 'succeeded')
  assert.equal(done.items[2].status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(fetchImpl.calls[0].body.image, undefined, '第一张补生成时还没有锚点')
  const anchorDataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  assert.equal(fetchImpl.calls[1].body.image, anchorDataUrl)
  assert.equal(done.anchorItemId, done.items[1].id)
  assert.ok(fetchImpl.calls[1].body.prompt.includes('图 1'))
})

test('先出样张：仅生成锚点张，确认后继续生成余下张并注入样张锚点', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '样张', layout: 'none' }, { theme: '第二张', layout: 'none' }, { theme: '第三张', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => pngReply())
  await startStudioJob({ root, jobId: job.id, sampleOnly: true, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const sampled = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(sampled.items[0].status, 'succeeded')
  assert.equal(sampled.items[1].status, 'pending')
  assert.equal(sampled.items[2].status, 'pending')
  assert.equal(sampled.anchorItemId, sampled.items[0].id)
  assert.equal(sampled.stage, 'sample')

  await continueStudioJob({ root, jobId: job.id, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const done = await readStudioJob(root, job.id)
  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 3)
  const anchorDataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  assert.equal(fetchImpl.calls[1].body.image, anchorDataUrl)
  assert.equal(fetchImpl.calls[2].body.image, anchorDataUrl)
  assert.ok(fetchImpl.calls[1].body.prompt.includes('图 1'))
  assert.equal(done.items[0].attempts, 1)
})

test('样张失败不触发批量生成；运行中再次启动返回 409', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: '样张失败', layout: 'none' }, { theme: '第二张', layout: 'none' }, { theme: '第三张', layout: 'none' }],
  })
  const fetchImpl = jsonFetch(() => new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 500, headers: { 'content-type': 'application/json' } }))
  await startStudioJob({ root, jobId: job.id, sampleOnly: true, settings, fetchImpl })
  assert.equal(await waitForStudioIdle(root), true)
  const failed = await readStudioJob(root, job.id)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.items[0].status, 'failed')
  assert.equal(failed.items[1].status, 'pending')
  assert.equal(failed.items[2].status, 'pending')

  const stored = await readStudioJob(root, job.id)
  stored.status = 'running'
  await saveStudioJob(root, stored)
  await assert.rejects(() => startStudioJob({ root, jobId: job.id, settings, fetchImpl }), (err) => err.status === 409 && /正在运行中/.test(err.message))
  await assert.rejects(() => retryStudioJob({ root, jobId: job.id, all: true, settings, fetchImpl }), (err) => err.status === 409 && /正在运行/.test(err.message))
})

test('全局与单任务 lease 互斥：被占用时排队不重复请求，释放后可继续执行', async () => {
  const { root, settings } = await fixture({ pack: false })
  const make = (suffix) => newJob(root, {
    recipe: { provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh' },
    items: [{ theme: `租约 ${suffix}`, layout: 'none' }],
  })
  const jobA = await make('A')
  const fetchImpl = jsonFetch(() => pngReply())

  const globalOwner = createJobOwner()
  const globalLease = acquireJobLeaseSync(root, 'studio-global', 'studio', { ownerId: globalOwner, host: 'dsh', label: '画室生成测试' })
  const blocked = await processStudioQueue({ root, settings, fetchImpl })
  assert.deepEqual(blocked, { processed: 0, busy: true })
  assert.equal(fetchImpl.calls.length, 0)
  assert.equal((await readStudioJob(root, jobA.id)).status, 'queued')
  globalLease.release()
  disposeJobOwner(globalOwner)
  const ran = await processStudioQueue({ root, settings, fetchImpl })
  assert.equal(ran.processed, 1)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal((await readStudioJob(root, jobA.id)).status, 'succeeded')

  const jobB = await make('B')
  const jobOwner = createJobOwner()
  const jobLease = acquireJobLeaseSync(root, jobB.id, 'studio', { ownerId: jobOwner, host: 'dsh', label: '单任务测试', jobId: jobB.id })
  const blocked2 = await processStudioQueue({ root, settings, fetchImpl })
  assert.equal(blocked2.processed, 0)
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal((await readStudioJob(root, jobB.id)).status, 'queued')
  jobLease.release()
  disposeJobOwner(jobOwner)
  const ran2 = await processStudioQueue({ root, settings, fetchImpl })
  assert.equal(ran2.processed, 1)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal((await readStudioJob(root, jobB.id)).status, 'succeeded')
})

test('参考图安全：忽略 path 与非图片 URL，不读取本地任意路径也不外发', async () => {
  const { root, settings } = await fixture({ pack: false })
  const job = await newJob(root, {
    mode: 'series',
    recipe: {
      provider: 'ark', resolution: '2K', ratio: '1:1', style: '', layout: 'none', language: 'zh',
      refs: [{ role: 'style', path: 'C:\\Windows\\win.ini' }],
    },
    items: [{ theme: '忽略本地路径', layout: 'none', refs: [{ role: 'style', path: '../../etc/passwd' }, { role: 'style', url: 'file:///etc/hosts' }] }],
  })
  const fetchImpl = jsonFetch(() => pngReply())
  const done = await runJob(root, job, { settings, fetchImpl })
  assert.equal(done.status, 'succeeded')
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(fetchImpl.calls[0].body.image, undefined)
  assert.equal(fetchImpl.calls[0].body.prompt.includes('参考图使用说明'), false)
  assert.equal(JSON.stringify(fetchImpl.calls[0].body).includes('passwd'), false)
})

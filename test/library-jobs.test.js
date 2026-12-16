// test/library-jobs.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { updateSettings } from '../src/settings.js'
import { buildLibraryPrompt, formatLibraryJobError, libraryImageOptions } from '../src/library-jobs.js'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 320, height: 180, data: Buffer.alloc(320 * 180 * 4, 120) })
const arkOk = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: png.toString('base64') }] }) })

async function waitJobs(request) {
  for (let i = 0; i < 200; i++) {
    const { body } = await request('library')
    if (!body.jobs.some(job => job.status === 'running')) return body
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('生图任务未结束')
}

test('libraryImageOptions 按提供方给出尺寸参数', () => {
  assert.deepEqual(libraryImageOptions('ark', 'inline'), { resolution: '2048x1152', size: '2048x1152' })
  assert.deepEqual(libraryImageOptions('bailian', 'cover'), { resolution: '2048*872', size: '2048*872' })
  assert.deepEqual(libraryImageOptions('gemini', 'square'), { resolution: '2K', size: '2K', aspectRatio: '1:1' })
  assert.equal(libraryImageOptions('chatgpt-sub', 'portrait').aspectRatio, '3:4')
  assert.throws(() => libraryImageOptions('ark', 'weird'), /比例无效/)
})

test('buildLibraryPrompt 拼风格与比例说明', () => {
  const prompt = buildLibraryPrompt({ prompt: '宣纸上的蓝鲸', aspect: 'cover', style: { content: 'STYLE BODY', guidance: 'USE GENTLY' }, hasReference: true })
  assert.match(prompt, /STYLE BODY/)
  assert.match(prompt, /USE GENTLY/)
  assert.match(prompt, /宣纸上的蓝鲸/)
  assert.match(prompt, /2\.35:1/)
  assert.match(prompt, /reference image/i)
})

test('文生图成功后进入素材库，比例被裁成 1:1', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const started = await request('library/generate', { prompt: '宣纸上的蓝鲸', aspect: 'square', count: 2 })
  assert.equal(started.status, 200, started.body.error)
  const done = await waitJobs(request)
  const assets = done.items.filter(item => item.kind === 'asset')
  assert.equal(assets.length, 2)
  assert.equal(assets[0].width, assets[0].height)
  assert.equal(assets[0].origin, 'generate')
  assert.equal(done.jobs[0].status, 'succeeded')
})

test('参数校验：空提示词、张数越界、未配置凭证', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  assert.match((await request('library/generate', { prompt: '  ', aspect: 'square' })).body.error, /提示词/)
  await updateSettings(store.root, { arkKey: 'k' })
  assert.match((await request('library/generate', { prompt: 'x', aspect: 'square', count: 5 })).body.error, /1 至 4/)
})

test('生图失败不入库，错误留在任务上', async () => {
  const failing = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'bad prompt' } }) })
  const { request, store } = await setupLibrary({ fetchImpl: failing })
  await updateSettings(store.root, { arkKey: 'k' })
  await request('library/generate', { prompt: '蓝鲸', aspect: 'inline', count: 1 })
  const done = await waitJobs(request)
  assert.equal(done.items.filter(item => item.kind === 'asset').length, 0)
  assert.equal(done.jobs[0].status, 'failed')
  assert.ok(done.jobs[0].errors[0])
})

test('上传本地图片进入素材库并返回 uploadedAssetId', async () => {
  const { request } = await setupLibrary()
  const { status, body } = await request('library/upload?origin=upload', png)
  assert.equal(status, 200, body.error)
  assert.equal(body.items.filter(item => item.kind === 'asset').length, 1)
  assert.equal(body.uploadedAssetId, body.items.find(item => item.kind === 'asset').ref.assetId)
})

test('删除素材同时删除文件', async () => {
  const { request } = await setupLibrary()
  const { body } = await request('library/upload?origin=upload', png)
  const id = body.items.find(item => item.kind === 'asset').ref.assetId
  const after = await request('library/delete', { assetId: id })
  assert.equal(after.body.items.filter(item => item.kind === 'asset').length, 0)
  assert.equal((await request(`library/file?id=${id}`)).status, 404)
})

test('图生图失败保留完整重试参数（referenceRef / styleId / bindTo）', async () => {
  const failing = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'bad' } }) })
  const { request, store, article } = await setupLibrary({ fetchImpl: failing })
  await updateSettings(store.root, { arkKey: 'k' })
  const up = await request('library/upload?origin=upload', png)
  const ref = { kind: 'asset', assetId: up.body.uploadedAssetId }
  await request('library/generate', {
    prompt: '改成黄昏', aspect: 'cover', count: 1,
    referenceRef: ref,
    bindTo: { target: 'cover', articleId: article.id },
  })
  const done = await waitJobs(request)
  assert.equal(done.jobs[0].kind, 'img2img')
  assert.deepEqual(done.jobs[0].referenceRef, ref)
  assert.deepEqual(done.jobs[0].bindTo, { target: 'cover', articleId: article.id, blockId: null, bagId: null })
})

test('无效的预绑定目标在调用付费生图前被拦截', async () => {
  let calls = 0
  const countingArk = async (...args) => { calls += 1; return arkOk(...args) }
  const { request, store, article } = await setupLibrary({ fetchImpl: countingArk })
  await updateSettings(store.root, { arkKey: 'k' })
  await store.update(state => { state.articles.find(item => item.id === article.id).archivedAt = new Date().toISOString() })
  const archivedRes = await request('library/generate', {
    prompt: '蓝鲸', aspect: 'cover', count: 1,
    bindTo: { target: 'cover', articleId: article.id },
  })
  assert.equal(archivedRes.status, 409)
  assert.equal(calls, 0)

  const missingBag = await request('library/generate', {
    prompt: '蓝鲸', aspect: 'square', count: 1,
    bindTo: { target: 'bag', bagId: 'missing-bag-id' },
  })
  assert.equal(missingBag.status, 404)
  assert.equal(calls, 0)
})

test('生图预选 bindTo: inline 完成后自动绑定到指定段落', async () => {
  const { request, store, article } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const blockId = article.blocks[0].id
  const started = await request('library/generate', {
    prompt: '概念图', aspect: 'inline', count: 1,
    bindTo: { target: 'inline', articleId: article.id, blockId },
  })
  assert.equal(started.status, 200, started.body.error)
  const done = await waitJobs(request)
  assert.equal(done.jobs[0].status, 'succeeded')
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  assert.ok(saved.inlineDiagrams?.some(d => d.source === 'library' && d.anchorId === blockId))
})

const maskDataUrl = (width, height) => {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 4; y < 10; y++) for (let x = 4; x < 10; x++) data[(y * width + x) * 4 + 3] = 255
  return `data:image/png;base64,${PNG.sync.write({ width, height, data }).toString('base64')}`
}

test('局部重绘：结果尺寸等于原图，进入同一条版本链', async () => {
  const red = PNG.sync.write({ width: 64, height: 36, data: Buffer.alloc(64 * 36 * 4, 255) })
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(JSON.parse(init.body))
    return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: red.toString('base64') }] }) }
  }
  const { request, store } = await setupLibrary({ fetchImpl })
  await updateSettings(store.root, { arkKey: 'k' })
  const base = PNG.sync.write({ width: 32, height: 18, data: Buffer.alloc(32 * 18 * 4, 30) })
  const { body } = await request('library/upload?origin=upload', base)
  const assetId = body.items.find(item => item.kind === 'asset').ref.assetId
  const res = await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'inpaint', instruction: '把这块换成一只猫', mask: maskDataUrl(32, 18) })
  assert.equal(res.status, 200, res.body.error)
  assert.ok(res.body.jobId)
  const done = await waitJobs(request)
  const edited = done.items.find(item => item.origin === 'inpaint')
  assert.deepEqual([edited.width, edited.height], [32, 18])
  assert.equal(edited.chainKey, `asset:${assetId}`)
  assert.match(seen[0].prompt, /magenta outline/)
  assert.ok(seen[0].image, '局部重绘必须带参考图')
})

test('整图改写不需要 mask；局部重绘缺 mask 报错', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const { body } = await request('library/upload?origin=upload', png)
  const assetId = body.items.find(item => item.kind === 'asset').ref.assetId
  assert.equal((await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'inpaint', instruction: 'x' })).status, 400)
  const ok = await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'rewrite', instruction: '换成水彩风' })
  assert.equal(ok.status, 200, ok.body.error)
  const done = await waitJobs(request)
  const rewritten = done.items.find(item => item.origin === 'rewrite')
  assert.deepEqual([rewritten.width, rewritten.height], [320, 180])
})

test('局部重绘与整图改写失败时保留重试参数，mask 不随轮询返回而按需拉取', async () => {
  const failing = async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) })
  const { request, store } = await setupLibrary({ fetchImpl: failing })
  await updateSettings(store.root, { arkKey: 'k' })
  const { body } = await request('library/upload?origin=upload', png)
  const ref = { kind: 'asset', assetId: body.uploadedAssetId }
  const mask = maskDataUrl(320, 180)
  await request('library/edit', { ref, mode: 'inpaint', instruction: '去掉水印', mask })
  await request('library/edit', { ref, mode: 'rewrite', instruction: '改成冷色调' })
  const done = await waitJobs(request)
  const inpaintJob = done.jobs.find(job => job.kind === 'inpaint')
  const rewriteJob = done.jobs.find(job => job.kind === 'rewrite')
  assert.equal(inpaintJob.status, 'failed')
  assert.deepEqual(inpaintJob.referenceRef, ref)
  assert.equal(inpaintJob.mask, undefined)
  assert.equal(inpaintJob.hasMask, true)
  assert.equal(inpaintJob.prompt, '去掉水印')
  const maskRes = await request(`library/job-mask?id=${inpaintJob.id}`)
  assert.equal(maskRes.status, 200)
  assert.equal(maskRes.body.mask, mask)
  assert.equal(rewriteJob.status, 'failed')
  assert.deepEqual(rewriteJob.referenceRef, ref)
  assert.equal(rewriteJob.mask, undefined)
  assert.equal(rewriteJob.hasMask, false)
  assert.equal(rewriteJob.prompt, '改成冷色调')
  assert.equal((await request(`library/job-mask?id=${rewriteJob.id}`)).status, 404)
})

test('fetch failed 保留底层 cause 错误码与详情，并脱敏密钥', async () => {
  const socketErr = Object.assign(new Error('other side closed with secret-key-123'), { code: 'UND_ERR_SOCKET' })
  const fetchErr = new TypeError('fetch failed', { cause: socketErr })
  const formatted = formatLibraryJobError(fetchErr, 'secret-key-123')
  assert.match(formatted, /fetch failed/)
  assert.match(formatted, /UND_ERR_SOCKET/)
  assert.doesNotMatch(formatted, /secret-key-123/)

  const aggErr = new TypeError('fetch failed', {
    cause: new AggregateError([
      Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' }),
    ]),
  })
  assert.match(formatLibraryJobError(aggErr), /ETIMEDOUT/)

  const failing = async () => { throw fetchErr }
  const { request, store } = await setupLibrary({ fetchImpl: failing })
  await updateSettings(store.root, { arkKey: 'secret-key-123' })
  await request('library/generate', { prompt: '蓝鲸', aspect: 'inline', count: 1 })
  const done = await waitJobs(request)
  assert.equal(done.jobs[0].status, 'failed')
  assert.match(done.jobs[0].errors[0], /UND_ERR_SOCKET/)
  assert.doesNotMatch(done.jobs[0].errors[0], /secret-key-123/)
})

test('重试提交后自动清除旧失败任务，且支持手动 dismiss-job 关闭', async () => {
  let shouldFail = true
  const fetchImpl = async (...args) => {
    if (shouldFail) return { ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) }
    return arkOk(...args)
  }
  const { request, store } = await setupLibrary({ fetchImpl })
  await updateSettings(store.root, { arkKey: 'k' })

  await request('library/generate', { prompt: '蓝鲸', aspect: 'inline', count: 1 })
  const first = await waitJobs(request)
  assert.equal(first.jobs.length, 1)
  assert.equal(first.jobs[0].status, 'failed')
  const failedId = first.jobs[0].id

  shouldFail = false
  await request('library/generate', { prompt: '蓝鲸', aspect: 'inline', count: 1, retryJobId: failedId })
  const retried = await waitJobs(request)
  assert.equal(retried.jobs.some(job => job.id === failedId), false)
  assert.equal(retried.jobs.some(job => job.status === 'failed'), false)
  assert.equal(retried.jobs[0].status, 'succeeded')

  shouldFail = true
  await request('library/generate', { prompt: '红鲸', aspect: 'inline', count: 1 })
  const secondFailed = await waitJobs(request)
  const target = secondFailed.jobs.find(job => job.status === 'failed')
  assert.ok(target)
  const dismissed = await request('library/dismiss-job', { jobId: target.id })
  assert.equal(dismissed.status, 200)
  assert.equal(dismissed.body.jobs.some(job => job.id === target.id), false)
})

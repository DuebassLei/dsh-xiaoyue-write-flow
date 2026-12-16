import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { createArticle } from '../src/article.js'
import { sourceHash } from '../src/inline-diagrams.js'
import { Store } from '../src/store.js'
import { routeStudio } from '../src/studio-routes.js'
import { buildStudioJob, readStudioJob, saveStudioJob, studioJobDir, writeStudioItemImage } from '../src/studio-store.js'
import { makeJpeg, makePng, makeTempRoot, makeWebp, TINY_PNG } from './studio-fixtures.mjs'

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

async function call(deps, method, target, body, guards) {
  const url = new URL(target, 'http://local')
  const path = url.pathname.replace(/^\//, '')
  const req = { method, url: `/dsh-xiaoyue-write-flow/${path}${url.search}` }
  const res = makeRes()
  const helpers = { json, readBuffer: async () => Buffer.alloc(0), readJson: async () => body ?? {}, ...(guards ? { guards } : {}) }
  await routeStudio(deps, req, res, path, url, helpers)
  const type = res.headers['content-type'] ?? ''
  let parsed = null
  if (type.includes('application/json') && res.body) parsed = JSON.parse(res.body.toString('utf8'))
  return { status: res.statusCode, json: parsed, headers: res.headers, body: res.body }
}

const sha256 = buf => createHash('sha256').update(buf).digest('hex')
const exists = p => access(p).then(() => true, () => false)
async function listDir(p) {
  try { return (await readdir(p)).sort() } catch { return [] }
}

// 左红右蓝的 400x400 PNG，用于验证裁剪焦点确实影响封面副本。
function makeSplitPng(width = 400, height = 400) {
  const png = new PNG({ width, height })
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const left = x < width / 2
      png.data[i] = left ? 255 : 0
      png.data[i + 1] = 0
      png.data[i + 2] = left ? 0 : 255
      png.data[i + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

const MD = '# 回写测试\n\n第一段正文内容，用来作为插图锚点。\n\n第二段正文内容，补充一些细节。'

async function setupEnv() {
  const root = await makeTempRoot('studio-apply-')
  const store = new Store(root)
  const article = createArticle({ id: 'art-apply-1', topic: '回写', markdown: MD })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const deps = { store, env: {}, hostLabel: 'dsh', ownerId: null }
  return { root, store, article, deps, blockId: article.blocks[0].id }
}

async function makeJob(root, { buffer = makePng(470, 200), format = 'png', status = 'succeeded', title = '画室作品', theme = '窗边橘猫' } = {}) {
  const job = buildStudioJob({
    mode: 'single', title, topic: theme,
    recipe: { provider: 'ark', model: 'doubao-seedream-5-5-261028', resolution: '2K', ratio: '3:4' },
    items: [{ title, theme }],
  })
  const item = job.items[0]
  if (status === 'succeeded') {
    const stored = await writeStudioItemImage(root, job.id, item.id, buffer, format)
    item.status = 'succeeded'
    item.file = stored.file
    item.format = stored.format
    item.prompt = `测试提示词：${theme}`
  } else {
    item.status = status
  }
  await saveStudioJob(root, job)
  return { job, item }
}

async function readArticle(store, id) {
  const state = await store.read()
  return state.articles.find(a => a.id === id)
}

test('studio/apply cover：仅派生 47:20 副本、登记封面、原图与 job.json 不变、重复回写无残留', async () => {
  const { root, store, article, deps } = await setupEnv()
  const { job, item } = await makeJob(root, { buffer: makePng(400, 400) })
  const jobDir = studioJobDir(root, job.id)
  const imagePath = join(jobDir, item.file)
  const jobPath = join(jobDir, 'job.json')
  const imageHash = sha256(await readFile(imagePath))
  const jobHash = sha256(await readFile(jobPath))
  assert.deepEqual(await listDir(join(root, 'covers')), [])

  const res = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id })
  assert.equal(res.status, 200)
  assert.equal(res.json.target, 'cover')
  assert.equal(res.json.articleId, article.id)
  assert.equal(res.json.jobId, job.id)
  assert.equal(res.json.itemId, item.id)
  assert.equal(res.json.format, 'png')
  assert.deepEqual(res.json.crop, { offsetX: 0.5, offsetY: 0.5 })
  assert.match(res.json.imageId, /^[0-9a-f-]{36}$/)

  // 画室原图与 job.json 不变
  assert.equal(sha256(await readFile(imagePath)), imageHash)
  assert.equal(sha256(await readFile(jobPath)), jobHash)

  // 封面副本存在且严格 47:20
  const covers = await listDir(join(root, 'covers'))
  assert.deepEqual(covers, [`${res.json.imageId}.png`])
  const coverBuf = await readFile(join(root, 'covers', `${res.json.imageId}.png`))
  const cover = PNG.sync.read(coverBuf)
  assert.equal(cover.width, 376)
  assert.equal(cover.height, 160)
  assert.equal(cover.width * 20, cover.height * 47)

  // 稿件登记：cover 与 coverRuns 都是画室来源
  const saved = await readArticle(store, article.id)
  assert.equal(saved.cover.id, res.json.imageId)
  assert.equal(saved.cover.style, 'studio')
  assert.equal(saved.cover.styleName, '画室')
  assert.equal(saved.cover.format, 'png')
  assert.deepEqual(saved.cover.source, { jobId: job.id, itemId: item.id })
  assert.equal(saved.coverRuns.length, 1)
  const run = saved.coverRuns[0]
  assert.equal(run.style, 'studio')
  assert.equal(run.styleName, '画室')
  assert.equal(run.status, 'succeeded')
  assert.equal(run.count, 1)
  assert.deepEqual(run.images, [{ id: res.json.imageId }])
  assert.deepEqual(run.studioSource, { jobId: job.id, itemId: item.id })

  // 重复回写同一张：旧副本被清理，只保留 1 条 run / 1 个封面文件
  const again = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id })
  assert.equal(again.status, 200)
  assert.notEqual(again.json.imageId, res.json.imageId)
  assert.equal(await exists(join(root, 'covers', `${res.json.imageId}.png`)), false)
  assert.deepEqual(await listDir(join(root, 'covers')), [`${again.json.imageId}.png`])
  const savedAgain = await readArticle(store, article.id)
  assert.equal(savedAgain.cover.id, again.json.imageId)
  assert.equal(savedAgain.coverRuns.length, 1)
  assert.equal(savedAgain.coverRuns[0].images[0].id, again.json.imageId)
  assert.equal(sha256(await readFile(imagePath)), imageHash)
  assert.equal(sha256(await readFile(jobPath)), jobHash)

  // 另一张图回写：新增 run，不覆盖前一张的 run
  const second = await makeJob(root, { buffer: makePng(470, 200), title: '第二张' })
  const third = await call(deps, 'POST', 'studio/apply', { id: second.job.id, itemId: second.item.id, target: 'cover', articleId: article.id })
  assert.equal(third.status, 200)
  const savedThird = await readArticle(store, article.id)
  assert.equal(savedThird.cover.id, third.json.imageId)
  assert.equal(savedThird.coverRuns.length, 2)
  assert.deepEqual(savedThird.coverRuns.map(r => r.images[0].id), [again.json.imageId, third.json.imageId])
  assert.deepEqual((await listDir(join(root, 'covers'))).sort(), [again.json.imageId, third.json.imageId].map(id => `${id}.png`).sort())
})

test('studio/apply cover：裁剪焦点生效、JPEG 封面保留格式、原比例不被改写', async () => {
  const { root, store, article, deps } = await setupEnv()
  const { job, item } = await makeJob(root, { buffer: makeSplitPng(400, 400) })
  const left = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id, crop: { offsetX: 0, offsetY: 0.5 } })
  assert.equal(left.status, 200)
  assert.deepEqual(left.json.crop, { offsetX: 0, offsetY: 0.5 })
  const leftBuf = await readFile(join(root, 'covers', `${left.json.imageId}.png`))
  const leftPng = PNG.sync.read(leftBuf)
  assert.equal(leftPng.width, 376)
  assert.equal(leftPng.height, 160)
  const leftPixel = [leftPng.data[0], leftPng.data[1], leftPng.data[2]]
  assert.deepEqual(leftPixel, [255, 0, 0])

  const right = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id, crop: { offsetX: 1, offsetY: 1 } })
  assert.equal(right.status, 200)
  const rightBuf = await readFile(join(root, 'covers', `${right.json.imageId}.png`))
  const rightPng = PNG.sync.read(rightBuf)
  const last = (rightPng.width - 1) * 4
  assert.deepEqual([rightPng.data[last], rightPng.data[last + 1], rightPng.data[last + 2]], [0, 0, 255])
  assert.notEqual(leftBuf.toString('hex'), rightBuf.toString('hex'))
  // 切换焦点同样不残留旧副本
  assert.deepEqual(await listDir(join(root, 'covers')), [`${right.json.imageId}.png`])
  // 越界焦点被夹到 0..1
  const clamped = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id, crop: { x: 9, y: -3 } })
  assert.equal(clamped.status, 200)
  assert.deepEqual(clamped.json.crop, { offsetX: 1, offsetY: 0 })

  // JPEG 原图：封面副本仍为 JPEG 且 47:20
  const jpg = await makeJob(root, { buffer: makeJpeg(400, 400), format: 'jpeg', title: 'JPEG 封面' })
  const jpgRes = await call(deps, 'POST', 'studio/apply', { id: jpg.job.id, itemId: jpg.item.id, target: 'cover', articleId: article.id })
  assert.equal(jpgRes.status, 200)
  assert.equal(jpgRes.json.format, 'jpeg')
  assert.ok(await exists(join(root, 'covers', `${jpgRes.json.imageId}.jpeg`)))
  const jpgSaved = await readArticle(store, article.id)
  assert.equal(jpgSaved.cover.format, 'jpeg')
  assert.equal(jpgSaved.coverRuns.at(-1).format, 'jpeg')
})

test('studio/apply cover：错误分支与守卫（缺稿件、归档、占用、未完成、小图、WebP、非法目标）', async () => {
  const { root, store, article, deps } = await setupEnv()
  const { job, item } = await makeJob(root, { buffer: makePng(400, 400) })

  const badTarget = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'gallery', articleId: article.id })
  assert.equal(badTarget.status, 400)
  assert.equal(badTarget.json.error, '回写目标只能是 cover、inline 或 library。')

  const noItem = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: '', target: 'cover', articleId: article.id })
  assert.equal(noItem.status, 400)
  assert.equal(noItem.json.error, '请选择要回写的图片。')

  const missingItem = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: 'item-missing-0001', target: 'cover', articleId: article.id })
  assert.equal(missingItem.status, 404)
  assert.equal(missingItem.json.error, '找不到这张图片。')

  const noArticle = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover' })
  assert.equal(noArticle.status, 400)
  assert.equal(noArticle.json.error, '请先选择要设为封面的稿件。')

  const unknownArticle = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: 'art-nope-999' })
  assert.equal(unknownArticle.status, 404)
  assert.equal(unknownArticle.json.error, '文章不存在')

  const busy = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id }, { isCoverBusy: () => true })
  assert.equal(busy.status, 409)
  assert.equal(busy.json.error, '请等当前封面生成结束后再绑定。')

  // 守卫只对目标稿件生效
  const notBusy = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id }, { isCoverBusy: id => id !== article.id })
  assert.equal(notBusy.status, 200)

  // 归档稿件
  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = new Date().toISOString() })
  const archived = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'cover', articleId: article.id })
  assert.equal(archived.status, 409)
  assert.equal(archived.json.error, '归档稿件不能设为封面，请先恢复。')
  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = null })

  // 未完成条目
  const pending = await makeJob(root, { status: 'pending', title: '未完成' })
  const notReady = await call(deps, 'POST', 'studio/apply', { id: pending.job.id, itemId: pending.item.id, target: 'cover', articleId: article.id })
  assert.equal(notReady.status, 409)
  assert.equal(notReady.json.error, '这张图片还没有生成完成。')

  // 1x1 图无法裁成 47:20
  const tiny = await makeJob(root, { buffer: TINY_PNG, title: '太小' })
  const tooSmall = await call(deps, 'POST', 'studio/apply', { id: tiny.job.id, itemId: tiny.item.id, target: 'cover', articleId: article.id })
  assert.equal(tooSmall.status, 400)
  assert.equal(tooSmall.json.error, '图片尺寸太小或比例异常，无法裁切为 47:20 封面。')

  // WebP 原图不支持回写
  const webp = await makeJob(root, { buffer: makeWebp(32), format: 'webp', title: 'WebP' })
  const badFormat = await call(deps, 'POST', 'studio/apply', { id: webp.job.id, itemId: webp.item.id, target: 'cover', articleId: article.id })
  assert.equal(badFormat.status, 400)
  assert.equal(badFormat.json.error, '这张图片的格式暂不支持设为封面，请重新生成为 PNG 或 JPEG。')

  // 失败分支不留下封面副本，也不改稿件
  const covers = await listDir(join(root, 'covers'))
  assert.equal(covers.length, 1)
  assert.equal(covers[0], `${notBusy.json.imageId}.png`)
  const saved = await readArticle(store, article.id)
  assert.equal(saved.cover.id, notBusy.json.imageId)
  assert.equal(saved.coverRuns.length, 1)
})

test('studio/apply inline：生成插图候选、段落校验、占用与回滚', async () => {
  const { root, store, article, deps, blockId } = await setupEnv()
  const { job, item } = await makeJob(root, { buffer: makePng(320, 180), title: '插图候选', theme: '概念示意' })

  const noArticle = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline' })
  assert.equal(noArticle.status, 400)
  assert.equal(noArticle.json.error, '请先选择要插入插图的稿件。')
  const noBlock = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id })
  assert.equal(noBlock.status, 400)
  assert.equal(noBlock.json.error, '请选择要插入的段落。')

  const busy = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId }, { isDiagramBusy: () => true })
  assert.equal(busy.status, 409)
  assert.equal(busy.json.error, '请等当前插图任务结束后再绑定。')

  const badBlock = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId: 'block-missing-0001' })
  assert.equal(badBlock.status, 409)
  assert.equal(badBlock.json.error, '这个段落已经不在了，请重新选择。')

  const before = await readArticle(store, article.id)
  const ok = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.target, 'inline')
  assert.equal(ok.json.articleId, article.id)
  assert.equal(ok.json.blockId, blockId)
  assert.equal(ok.json.jobId, job.id)
  assert.equal(ok.json.itemId, item.id)
  assert.match(ok.json.diagramId, /^[0-9a-f-]{36}$/)
  assert.match(ok.json.assetId, /^[0-9a-f-]{36}$/)
  const inlineBuf = await readFile(join(root, 'inline-images', `${ok.json.assetId}.png`))
  assert.deepEqual(inlineBuf, makePng(320, 180))

  const after = await readArticle(store, article.id)
  assert.equal(after.blocks.length, before.blocks.length)
  assert.deepEqual(after.blocks.map(b => b.id), before.blocks.map(b => b.id))
  assert.equal(after.inlineDiagrams.length, 1)
  const diagram = after.inlineDiagrams[0]
  assert.equal(diagram.id, ok.json.diagramId)
  assert.equal(diagram.anchorId, blockId)
  assert.equal(diagram.sourceHash, sourceHash(before.blocks[0].text))
  assert.equal(diagram.status, 'generated')
  assert.equal(diagram.manual, true)
  assert.equal(diagram.source, 'studio')
  assert.deepEqual(diagram.studioSource, { jobId: job.id, itemId: item.id })
  assert.equal(diagram.assetId, ok.json.assetId)
  assert.equal(diagram.format, 'png')
  assert.equal(diagram.title, '插图候选')
  assert.equal(diagram.reason, '从画室回写')
  assert.ok(after.inlineMessage && after.inlineMessage.error === false)
  assert.match(after.inlineMessage.text, /画室/)

  // 同一段落已有候选：409 且不新增文件
  const dup = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId })
  assert.equal(dup.status, 409)
  assert.equal(dup.json.error, '这个段落已有插图候选，一个段落只保留一条。')
  assert.equal((await readArticle(store, article.id)).inlineDiagrams.length, 1)
  assert.equal((await listDir(join(root, 'inline-images'))).length, 1)

  // WebP 无法插入正文（段落空闲，格式检查先于写入）
  const secondBlock = before.blocks[1].id
  const webp = await makeJob(root, { buffer: makeWebp(32), format: 'webp', title: 'WebP' })
  const badFormat = await call(deps, 'POST', 'studio/apply', { id: webp.job.id, itemId: webp.item.id, target: 'inline', articleId: article.id, blockId: secondBlock })
  assert.equal(badFormat.status, 400)
  assert.equal(badFormat.json.error, '这张图片的格式暂不支持插入正文，请重新生成为 PNG 或 JPEG。')
  assert.equal((await listDir(join(root, 'inline-images'))).length, 1)

  // 第二个段落可以继续回写
  const ok2 = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId: secondBlock })
  assert.equal(ok2.status, 200)
  assert.equal((await readArticle(store, article.id)).inlineDiagrams.length, 2)
  assert.equal((await listDir(join(root, 'inline-images'))).length, 2)

  // 归档稿件拒绝
  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = new Date().toISOString() })
  const archived = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'inline', articleId: article.id, blockId })
  assert.equal(archived.status, 409)
  assert.equal(archived.json.error, '归档稿件不能绑定图片，请先恢复。')
  await store.update(state => { state.articles.find(a => a.id === article.id).archivedAt = null })

  // 条目未完成 / 不存在
  const pending = await makeJob(root, { status: 'pending', title: '未完成' })
  const notReady = await call(deps, 'POST', 'studio/apply', { id: pending.job.id, itemId: pending.item.id, target: 'inline', articleId: article.id, blockId })
  assert.equal(notReady.status, 409)
  const missing = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: 'item-missing-0001', target: 'inline', articleId: article.id, blockId })
  assert.equal(missing.status, 404)
})

test('studio/apply library：存入图库并登记来源，WebP 拒绝且不残留文件', async () => {
  const { root, deps } = await setupEnv()
  const buffer = makePng(240, 240)
  const { job, item } = await makeJob(root, { buffer, title: '图库作品.png', theme: '图库主题' })

  const ok = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'library' })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.target, 'library')
  assert.equal(ok.json.format, 'png')
  assert.equal(ok.json.jobId, job.id)
  assert.equal(ok.json.itemId, item.id)
  assert.match(ok.json.assetId, /^[0-9a-f-]{36}$/)
  const savedFile = await readFile(join(root, 'images', `${ok.json.assetId}.png`))
  assert.deepEqual(savedFile, buffer)
  const index = JSON.parse(await readFile(join(root, 'images', 'index.json'), 'utf8'))
  assert.equal(index.assets.length, 1)
  const record = index.assets[0]
  assert.equal(record.id, ok.json.assetId)
  assert.equal(record.origin, 'generate')
  assert.equal(record.format, 'png')
  assert.equal(record.width, 240)
  assert.equal(record.height, 240)
  assert.equal(record.title, '图库作品')
  assert.equal(record.prompt, '测试提示词：图库主题')
  assert.equal(record.provider, 'ark')
  assert.equal(record.model, 'doubao-seedream-5-5-261028')
  assert.equal(record.parentRef, null)

  // 同一张再次存入：新增记录，不覆盖旧记录
  const again = await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: item.id, target: 'library' })
  assert.equal(again.status, 200)
  assert.notEqual(again.json.assetId, ok.json.assetId)
  const index2 = JSON.parse(await readFile(join(root, 'images', 'index.json'), 'utf8'))
  assert.equal(index2.assets.length, 2)

  // WebP 拒绝，不产生图库文件与记录
  const webp = await makeJob(root, { buffer: makeWebp(32), format: 'webp', title: 'WebP' })
  const bad = await call(deps, 'POST', 'studio/apply', { id: webp.job.id, itemId: webp.item.id, target: 'library' })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error, '这张图片的格式暂不支持存入图库，请重新生成为 PNG 或 JPEG。')
  const index3 = JSON.parse(await readFile(join(root, 'images', 'index.json'), 'utf8'))
  assert.equal(index3.assets.length, 2)
  assert.equal((await listDir(join(root, 'images'))).filter(name => name.endsWith('.png')).length, 2)

  // 未完成 / 不存在
  const pending = await makeJob(root, { status: 'pending', title: '未完成' })
  assert.equal((await call(deps, 'POST', 'studio/apply', { id: pending.job.id, itemId: pending.item.id, target: 'library' })).status, 409)
  assert.equal((await call(deps, 'POST', 'studio/apply', { id: job.id, itemId: 'item-missing-0001', target: 'library' })).status, 404)
})

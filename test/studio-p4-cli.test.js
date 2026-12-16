import assert from 'node:assert/strict'
import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { runCli } from '../src/cli.js'
import { createArticle } from '../src/article.js'
import { Store } from '../src/store.js'
import { updateSettings } from '../src/settings.js'
import { readStudioJob, studioJobDir } from '../src/studio-store.js'
import { makePng, makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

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

async function callHuman(args, extra = {}) {
  const io = makeIo(extra)
  const code = await runCli(args, io)
  return { code, ...io.read() }
}

function imageFetch(buffers = [TINY_PNG]) {
  const list = Array.isArray(buffers) ? buffers : [buffers]
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = null
    try { body = init.body ? JSON.parse(init.body) : null } catch { body = init.body }
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body })
    const buffer = list[Math.min(calls.length - 1, list.length - 1)]
    return new Response(JSON.stringify({ data: [{ b64_json: buffer.toString('base64') }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setupRoot() {
  const root = await makeTempRoot('studio-p4-cli-')
  const packDir = await writeFixturePack(await makeTempDir('studio-p4-cli-pack-'))
  await updateSettings(root, {
    coverProvider: 'ark', arkKey: 'ark-p4-cli-secret-key', arkModel: 'doubao-seedream-5-5-261028',
    studio: { packDir },
  })
  return root
}

async function seedArticle(root, id = 'art-cli-1') {
  const store = new Store(root)
  const article = createArticle({
    id, topic: '回写测试',
    markdown: '# 回写测试\n\n第一段正文内容，用来作为插图锚点。\n\n第二段正文内容，补充一些细节。',
  })
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  return { store, article, blockId: article.blocks[0].id }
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

const exists = p => access(p).then(() => true, () => false)

test('studio apply：回写封面/插图候选/图库，JSON 与文案输出、原图不变、错误分支', async () => {
  const root = await setupRoot()
  const { store, blockId } = await seedArticle(root)
  const buffer = makePng(400, 400)
  const single = await callJson([
    'studio', 'single', '--prompt', '回写测试画面', '--title', '回写测试',
    '--style', 'FA-001', '--layout', 'SC-001', '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([buffer]) })
  assert.equal(single.code, 0)
  const jobId = single.parsed.job.id
  const itemId = single.parsed.job.items[0].id
  const originalFile = join(studioJobDir(root, jobId), single.parsed.job.items[0].file)
  const originalBytes = await readFile(originalFile)

  // 设为封面：仅派生 47:20 副本，画室原图与任务文件不变。
  const cover = await callJson([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'cover', '--article', 'art-cli-1', '--data-dir', root,
  ])
  assert.equal(cover.code, 0)
  assert.equal(cover.parsed.ok, true)
  assert.equal(cover.parsed.result.target, 'cover')
  assert.equal(cover.parsed.result.articleId, 'art-cli-1')
  assert.equal(cover.parsed.result.jobId, jobId)
  assert.equal(cover.parsed.result.itemId, itemId)
  assert.equal(cover.parsed.result.format, 'png')
  assert.deepEqual(cover.parsed.result.crop, { offsetX: 0.5, offsetY: 0.5 })
  assert.equal(typeof cover.parsed.result.imageId, 'string')
  let state = await store.read()
  let article = state.articles.find(a => a.id === 'art-cli-1')
  assert.equal(article.cover.id, cover.parsed.result.imageId)
  assert.equal(article.cover.style, 'studio')
  assert.equal(article.cover.format, 'png')
  assert.equal(article.cover.source.jobId, jobId)
  assert.equal(article.cover.source.itemId, itemId)
  assert.equal(article.coverRuns.length, 1)
  assert.deepEqual(await readFile(originalFile), originalBytes)
  const storedJob = await readStudioJob(root, jobId)
  assert.equal(storedJob.items[0].file, single.parsed.job.items[0].file)
  assert.equal(storedJob.items[0].status, 'succeeded')

  // 人类可读输出与重复回写（同一来源只保留一条，不产生残留）。
  const coverHuman = await callHuman([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'cover', '--article', 'art-cli-1', '--data-dir', root,
  ])
  assert.equal(coverHuman.code, 0)
  assert.match(coverHuman.out, /设为稿件 art-cli-1 的封面/)
  assert.match(coverHuman.out, /47:20/)
  assert.match(coverHuman.out, /画室原图保持不变/)
  state = await store.read()
  article = state.articles.find(a => a.id === 'art-cli-1')
  assert.equal(article.coverRuns.length, 1)
  assert.equal(article.cover.style, 'studio')

  // 回写为正文插图候选。
  const inline = await callJson([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'inline', '--article', 'art-cli-1', '--block', blockId, '--data-dir', root,
  ])
  assert.equal(inline.code, 0)
  assert.equal(inline.parsed.result.target, 'inline')
  assert.equal(inline.parsed.result.articleId, 'art-cli-1')
  assert.equal(inline.parsed.result.blockId, blockId)
  assert.equal(typeof inline.parsed.result.diagramId, 'string')
  assert.equal(typeof inline.parsed.result.assetId, 'string')
  state = await store.read()
  article = state.articles.find(a => a.id === 'art-cli-1')
  assert.equal(article.inlineDiagrams.length, 1)
  const diagram = article.inlineDiagrams[0]
  assert.equal(diagram.id, inline.parsed.result.diagramId)
  assert.equal(diagram.anchorId, blockId)
  assert.equal(diagram.source, 'studio')
  assert.equal(diagram.studioSource.jobId, jobId)
  assert.equal(diagram.studioSource.itemId, itemId)
  const inlineHuman = await callHuman([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'inline', '--article', 'art-cli-1', '--block', blockId, '--data-dir', root,
  ])
  assert.equal(inlineHuman.code, 2)
  assert.match(inlineHuman.err, /这个段落已有插图候选/)

  // 存入图库。
  const lib = await callJson([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'library', '--data-dir', root,
  ])
  assert.equal(lib.code, 0)
  assert.equal(lib.parsed.result.target, 'library')
  assert.equal(lib.parsed.result.format, 'png')
  assert.equal(lib.parsed.result.jobId, jobId)
  assert.equal(lib.parsed.result.itemId, itemId)
  assert.equal(typeof lib.parsed.result.assetId, 'string')
  const libHuman = await callHuman([
    'studio', 'apply', jobId, '--item', itemId, '--target', 'library', '--data-dir', root,
  ])
  assert.equal(libHuman.code, 0)
  assert.match(libHuman.out, /存入图库/)

  // 错误分支。
  const noJob = await callJson(['studio', 'apply', '--item', itemId, '--target', 'cover', '--article', 'art-cli-1', '--data-dir', root])
  assert.equal(noJob.code, 2)
  assert.match(noJob.parsed.error, /缺少画室任务编号/)
  const noItem = await callJson(['studio', 'apply', jobId, '--target', 'cover', '--data-dir', root])
  assert.equal(noItem.code, 2)
  assert.match(noItem.parsed.error, /缺少图片编号/)
  const badTarget = await callJson(['studio', 'apply', jobId, '--item', itemId, '--target', 'poster', '--data-dir', root])
  assert.equal(badTarget.code, 2)
  assert.match(badTarget.parsed.error, /回写目标只能是 cover、inline 或 library/)
  const noArticle = await callJson(['studio', 'apply', jobId, '--item', itemId, '--target', 'cover', '--data-dir', root])
  assert.equal(noArticle.code, 2)
  assert.match(noArticle.parsed.error, /请先选择要设为封面的稿件/)
  const missingArticle = await callJson(['studio', 'apply', jobId, '--item', itemId, '--target', 'cover', '--article', 'art-none', '--data-dir', root])
  assert.equal(missingArticle.code, 2)
  assert.match(missingArticle.parsed.error, /文章不存在/)
  const noBlock = await callJson(['studio', 'apply', jobId, '--item', itemId, '--target', 'inline', '--article', 'art-cli-1', '--data-dir', root])
  assert.equal(noBlock.code, 2)
  assert.match(noBlock.parsed.error, /请选择要插入的段落/)
  const missingItem = await callJson(['studio', 'apply', jobId, '--item', 'item-none', '--target', 'library', '--data-dir', root])
  assert.equal(missingItem.code, 2)
  assert.match(missingItem.parsed.error, /找不到这张图片/)

  // 输出不泄漏密钥与本地绝对路径。
  for (const res of [cover, inline, lib, libHuman]) {
    const raw = res.io ? res.io.read().out : res.out
    assert.ok(!raw.includes('ark-p4-cli-secret-key'))
    assert.ok(!raw.includes(JSON.stringify(root).slice(1, -1)))
  }
  assert.ok(await exists(originalFile))
})

test('studio single/series/comic：--layout-variant 生效、--article 带入稿件正文与缺失稿件报错', async () => {
  const root = await setupRoot()
  const { article } = await seedArticle(root, 'art-cli-2')

  // single --layout-variant：仅 SC-021 保留变体，其余图型回退 1。
  const sc021 = await callJson([
    'studio', 'single', '--prompt', '构图变体测试', '--layout', 'SC-021', '--layout-variant', '3',
    '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(40, 30)]) })
  assert.equal(sc021.code, 0)
  assert.equal(sc021.parsed.job.recipe.layout, 'SC-021')
  assert.equal(sc021.parsed.job.recipe.layoutVariant, 3)
  assert.equal(sc021.parsed.job.items[0].layout, 'SC-021')
  assert.equal(sc021.parsed.job.items[0].layoutVariant, 3)

  const nonSc = await callJson([
    'studio', 'single', '--prompt', '非变体图型', '--layout', 'SC-001', '--layout-variant', '3',
    '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(40, 30)]) })
  assert.equal(nonSc.code, 0)
  assert.equal(nonSc.parsed.job.recipe.layout, 'SC-001')
  assert.equal(nonSc.parsed.job.recipe.layoutVariant, 1)
  assert.equal('layoutVariant' in nonSc.parsed.job.items[0], false)

  for (const bad of ['9', '0', 'abc']) {
    const res = await callJson([
      'studio', 'single', '--prompt', '非法变体', '--layout', 'SC-021', '--layout-variant', bad,
      '--provider', 'ark', '--data-dir', root,
    ], { fetchImpl: imageFetch([makePng(40, 30)]) })
    assert.equal(res.code, 2)
    assert.match(res.parsed.error, /构图变体需为 1–7 之间的整数/)
  }

  // series 固定 SC-021：每张都带配方变体。
  const seriesFixed = await callJson([
    'studio', 'series', '--topic', '构图变体系列', '--count', '2', '--layout-mode', 'fixed',
    '--layout', 'SC-021', '--layout-variant', '5', '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(30, 20)]) })
  assert.equal(seriesFixed.code, 0)
  assert.equal(seriesFixed.parsed.job.mode, 'series')
  assert.equal(seriesFixed.parsed.job.items.length, 2)
  for (const item of seriesFixed.parsed.job.items) {
    assert.equal(item.layout, 'SC-021')
    assert.equal(item.layoutVariant, 5)
  }
  assert.equal(seriesFixed.parsed.cards.length, 2)

  // series --article：带入稿件标题作为母题并记录 articleId。
  const seriesArticle = await callJson([
    'studio', 'series', '--article', 'art-cli-2', '--count', '2', '--layout-mode', 'none',
    '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(24, 16)]) })
  assert.equal(seriesArticle.code, 0)
  assert.equal(seriesArticle.parsed.job.articleId, 'art-cli-2')
  assert.equal(seriesArticle.parsed.job.title, article.title)
  assert.equal(seriesArticle.parsed.job.topic, article.title)
  assert.ok(seriesArticle.parsed.job.topic.length > 0)
  assert.equal(seriesArticle.parsed.job.items.length, 2)

  const seriesMissing = await callJson([
    'studio', 'series', '--article', 'art-none', '--count', '2', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(24, 16)]) })
  assert.equal(seriesMissing.code, 2)
  assert.match(seriesMissing.parsed.error, /找不到稿件：art-none/)

  const seriesNoTopic = await callJson([
    'studio', 'series', '--count', '2', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(24, 16)]) })
  assert.equal(seriesNoTopic.code, 2)
  assert.match(seriesNoTopic.parsed.error, /缺少系列母题/)

  // comic --article：取稿件正文作为故事来源。
  const comic = await callJson([
    'studio', 'comic', '--article', 'art-cli-2', '--pages', '2', '--layout-mode', 'none',
    '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(24, 16)]) })
  assert.equal(comic.code, 0)
  assert.equal(comic.parsed.job.mode, 'comic')
  assert.equal(comic.parsed.job.articleId, 'art-cli-2')
  assert.equal(comic.parsed.job.items.length, 2)
  assert.match(comic.parsed.job.topic, /回写测试/)
  assert.match(comic.parsed.job.topic, /第一段正文内容/)

  const comicMissing = await callJson([
    'studio', 'comic', '--article', 'art-none', '--pages', '2', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(24, 16)]) })
  assert.equal(comicMissing.code, 2)
  assert.match(comicMissing.parsed.error, /找不到稿件：art-none/)

  // 帮助与未知子命令包含 P4 子命令。
  const help = await callHuman(['studio', '--help'])
  assert.equal(help.code, 0)
  assert.match(help.out, /\bapply\b/)
  assert.match(help.out, /\bedit\b/)
  assert.match(help.out, /\bstitch\b/)
  assert.match(help.out, /--layout-variant/)
  const unknown = await callJson(['studio', 'nope', '--data-dir', root])
  assert.equal(unknown.code, 2)
  assert.match(unknown.parsed.error, /apply、edit、stitch/)
})

test('studio stitch：按页序竖条拼长图并导出 --out，JSON 尺寸与文件一致，错误分支', async () => {
  const root = await setupRoot()
  const outDir = await makeTempDir('studio-p4-cli-stitch-')
  const red = makePng(20, 10, { color: [255, 0, 0] })
  const blue = makePng(30, 12, { color: [0, 0, 255] })
  const series = await callJson([
    'studio', 'series', '--topic', '竖条长图测试', '--count', '2', '--layout-mode', 'none',
    '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([red, blue]) })
  assert.equal(series.code, 0)
  const jobId = series.parsed.job.id
  assert.equal(series.parsed.job.items.length, 2)

  const stitch = await callJson(['studio', 'stitch', jobId, '--out', outDir, '--data-dir', root])
  assert.equal(stitch.code, 0)
  assert.equal(stitch.parsed.ok, true)
  assert.equal(stitch.parsed.jobId, jobId)
  assert.equal(stitch.parsed.filename, `studio-${jobId.slice(0, 8)}-long.png`)
  assert.equal(stitch.parsed.width, 30)
  assert.equal(stitch.parsed.height, 22)
  assert.equal(stitch.parsed.count, 2)
  assert.equal(stitch.parsed.files.length, 1)
  const outFile = join(outDir, stitch.parsed.filename)
  assert.equal(stitch.parsed.files[0], outFile)
  assert.ok(await exists(outFile))
  const bytes = await readFile(outFile)
  assert.equal(stitch.parsed.bytes, bytes.length)
  const png = PNG.sync.read(bytes)
  assert.equal(png.width, 30)
  assert.equal(png.height, 22)
  const px = (x, y) => {
    const i = (y * png.width + x) * 4
    return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]]
  }
  // 第一张 20x10 白底水平居中（x=5..24），第二张 30x12 紧接其下。
  assert.deepEqual(px(1, 1), [255, 255, 255, 255])
  assert.deepEqual(px(5, 5), [255, 0, 0, 255])
  assert.deepEqual(px(24, 9), [255, 0, 0, 255])
  assert.deepEqual(px(25, 5), [255, 255, 255, 255])
  assert.deepEqual(px(0, 10), [0, 0, 255, 255])
  assert.deepEqual(px(29, 21), [0, 0, 255, 255])
  assert.notEqual(JSON.stringify(stitch.parsed), /ark-p4-cli-secret-key/)
  assert.ok(!stitch.io.read().out.includes(JSON.stringify(root).slice(1, -1)))

  const human = await callHuman(['studio', 'stitch', jobId, '--data-dir', root])
  assert.equal(human.code, 0)
  assert.match(human.out, /已拼接 2 张为竖条长图：30×22/)

  const noId = await callJson(['studio', 'stitch', '--data-dir', root])
  assert.equal(noId.code, 2)
  assert.match(noId.parsed.error, /缺少画室任务编号/)
  const missingJob = await callJson(['studio', 'stitch', 'missing-job-id', '--data-dir', root])
  assert.notEqual(missingJob.code, 0)
  assert.equal(missingJob.parsed.ok, false)
  assert.match(missingJob.parsed.error, /画室任务不存在/)
  const badId = await callJson(['studio', 'stitch', '../evil', '--data-dir', root])
  assert.notEqual(badId.code, 0)
  assert.equal(badId.parsed.ok, false)
  assert.match(badId.parsed.error, /画室任务编号不正确/)
})

test('studio edit：整图改写与带蒙版局部重绘，--out 导出、历史版本递增与参数校验', async () => {
  const root = await setupRoot()
  const single = await callJson([
    'studio', 'single', '--prompt', '窗边橘猫', '--title', '窗边橘猫', '--style', 'FA-001',
    '--layout', 'SC-001', '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(40, 30)]) })
  assert.equal(single.code, 0)
  const jobId = single.parsed.job.id
  const itemId = single.parsed.job.items[0].id

  const editOut = await makeTempDir('studio-p4-cli-edit-')
  const rewritten = makePng(40, 30, { color: [10, 20, 30] })
  const rewrite = await callJson([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', '把猫换成狗',
    '--out', editOut, '--data-dir', root,
  ], { fetchImpl: imageFetch([rewritten]) })
  assert.equal(rewrite.code, 0)
  assert.equal(rewrite.parsed.ok, true)
  assert.equal(rewrite.parsed.item.id, itemId)
  assert.equal(rewrite.parsed.item.status, 'succeeded')
  assert.equal(rewrite.parsed.item.history.length, 1)
  assert.equal(rewrite.parsed.item.history[0].mode, 'rewrite')
  assert.equal(rewrite.parsed.item.history[0].instruction, '把猫换成狗')
  assert.equal(rewrite.parsed.item.lastEdit.mode, 'rewrite')
  assert.equal(rewrite.parsed.job.items[0].history.length, 1)
  assert.equal(rewrite.parsed.files.length, 1)
  assert.ok(rewrite.parsed.files[0].startsWith(editOut))
  assert.match(rewrite.parsed.files[0], /\.png$/)
  assert.ok(await exists(rewrite.parsed.files[0]))
  assert.notEqual(JSON.stringify(rewrite.parsed), /ark-p4-cli-secret-key/)

  // 文案输出与第二次整图改写（历史版本累加）。
  const human = await callHuman([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', '色调更暖', '--edit-mode', 'rewrite', '--data-dir', root,
  ], { fetchImpl: imageFetch([makePng(40, 30)]) })
  assert.equal(human.code, 0)
  assert.match(human.out, /已改图（整图改写）/)
  assert.match(human.out, /历史版本 2 个/)

  // 参数校验。
  const noJob = await callJson(['studio', 'edit', '--item', itemId, '--instruction', 'x', '--data-dir', root])
  assert.equal(noJob.code, 2)
  assert.match(noJob.parsed.error, /缺少画室任务编号/)
  const noItem = await callJson(['studio', 'edit', jobId, '--instruction', 'x', '--data-dir', root])
  assert.equal(noItem.code, 2)
  assert.match(noItem.parsed.error, /缺少图片编号/)
  const noInstruction = await callJson(['studio', 'edit', jobId, '--item', itemId, '--data-dir', root])
  assert.equal(noInstruction.code, 2)
  assert.match(noInstruction.parsed.error, /请使用 --instruction/)
  const badMode = await callJson(['studio', 'edit', jobId, '--item', itemId, '--instruction', 'x', '--edit-mode', 'blur', '--data-dir', root])
  assert.equal(badMode.code, 2)
  assert.match(badMode.parsed.error, /改图方式只能是 rewrite 或 inpaint/)
  const noMask = await callJson(['studio', 'edit', jobId, '--item', itemId, '--instruction', 'x', '--edit-mode', 'inpaint', '--data-dir', root])
  assert.equal(noMask.code, 2)
  assert.match(noMask.parsed.error, /局部重绘需要 --mask-file <蒙版 PNG 路径>/)
  const maskDir = await makeTempDir('studio-p4-cli-mask-')
  const missingMask = await callJson([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', 'x', '--edit-mode', 'inpaint',
    '--mask-file', join(maskDir, 'nope.png'), '--data-dir', root,
  ])
  assert.equal(missingMask.code, 2)
  assert.match(missingMask.parsed.error, /找不到蒙版文件：/)
  const emptyMask = join(maskDir, 'empty.png')
  await writeFile(emptyMask, Buffer.alloc(0))
  const emptyRes = await callJson([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', 'x', '--edit-mode', 'inpaint',
    '--mask-file', emptyMask, '--data-dir', root,
  ])
  assert.equal(emptyRes.code, 2)
  assert.match(emptyRes.parsed.error, /蒙版文件内容为空/)
  const notMask = join(maskDir, 'bad.png')
  await writeFile(notMask, Buffer.from('not a png'))
  const badMaskRes = await callJson([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', 'x', '--edit-mode', 'inpaint',
    '--mask-file', notMask, '--data-dir', root,
  ])
  assert.equal(badMaskRes.code, 2)
  assert.equal(badMaskRes.parsed.ok, false)

  // 局部重绘：蒙版中心替换为生成结果，未涂抹处保持原样。
  const maskPath = join(maskDir, 'mask.png')
  await writeFile(maskPath, makeRectMask(40, 30, { x: 10, y: 8, w: 20, h: 12 }))
  const inpaintOut = await makeTempDir('studio-p4-cli-inpaint-')
  const green = makePng(40, 30, { color: [0, 200, 0] })
  const inpaint = await callJson([
    'studio', 'edit', jobId, '--item', itemId, '--instruction', '把窗外的天空换成晚霞',
    '--edit-mode', 'inpaint', '--mask-file', maskPath, '--out', inpaintOut, '--data-dir', root,
  ], { fetchImpl: imageFetch([green]) })
  assert.equal(inpaint.code, 0)
  assert.equal(inpaint.parsed.item.history.length, 3)
  assert.equal(inpaint.parsed.item.history[0].mode, 'inpaint')
  assert.equal(inpaint.parsed.item.history[0].instruction, '把窗外的天空换成晚霞')
  assert.equal(inpaint.parsed.item.lastEdit.mode, 'inpaint')
  assert.equal(inpaint.parsed.files.length, 1)
  assert.ok(inpaint.parsed.files[0].startsWith(inpaintOut))
  const outPng = PNG.sync.read(await readFile(inpaint.parsed.files[0]))
  assert.equal(outPng.width, 40)
  assert.equal(outPng.height, 30)
  const px = (x, y) => {
    const i = (y * outPng.width + x) * 4
    return [outPng.data[i], outPng.data[i + 1], outPng.data[i + 2], outPng.data[i + 3]]
  }
  assert.deepEqual(px(20, 14), [0, 200, 0, 255])
  assert.deepEqual(px(1, 1), [0x33, 0x66, 0x99, 255])
  assert.deepEqual(px(38, 28), [0x33, 0x66, 0x99, 255])
})

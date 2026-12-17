import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/cli.js'
import { updateSettings } from '../src/settings.js'
import { buildStudioJob, readStudioJob, saveStudioJob } from '../src/studio-store.js'
import { makePackFetch, makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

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

function jsonOut(io) {
  const text = io.read().out.trim()
  return JSON.parse(text)
}

async function callJson(args, extra = {}) {
  const io = makeIo(extra)
  const code = await runCli([...args, '--json'], io)
  const parsed = jsonOut(io)
  return { code, parsed, io }
}

function imageFetch(buffer = TINY_PNG, calls = []) {
  const fetchImpl = async (url, init = {}) => {
    let body = null
    try { body = init.body ? JSON.parse(init.body) : null } catch { body = init.body }
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body })
    return new Response(JSON.stringify({ data: [{ b64_json: buffer.toString('base64') }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setupRoot({ pack = true } = {}) {
  const root = await makeTempRoot('studio-cli-')
  const patch = {
    coverProvider: 'ark', arkKey: 'ark-cli-secret-key', arkModel: 'doubao-seedream-5-5-261028',
  }
  if (pack) {
    const packDir = await writeFixturePack(await makeTempDir('studio-cli-pack-'))
    patch.studio = { packDir }
  }
  await updateSettings(root, patch)
  return root
}

test('studio help、options 与离线 catalog', async () => {
  const off = { env: { HANDRAW_BUILTIN: '0' } }
  const helpIo = makeIo()
  assert.equal(await runCli(['studio', '--help'], helpIo), 0)
  assert.match(helpIo.read().out, /studio/)
  assert.match(helpIo.read().out, /single/)

  const root = await setupRoot({ pack: false })
  const { code, parsed } = await callJson(['studio', 'options', '--data-dir', root], off)
  assert.equal(code, 0)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.maxItems, 12)
  assert.equal(parsed.catalog.ready, false)
  assert.ok(parsed.options.ratios.some(r => r.id === '3:4'))
  assert.ok(parsed.options.providers.some(p => p.id === 'ark'))

  const catalog = await callJson(['studio', 'catalog', '--kind', 'style', '--data-dir', root], off)
  assert.equal(catalog.code, 0)
  assert.equal(catalog.parsed.ready, false)
  assert.match(catalog.parsed.guide, /资源|handraw-style/)
  assert.deepEqual(catalog.parsed.styles, [])

  const humanIo = makeIo(off)
  assert.equal(await runCli(['studio', 'options', '--data-dir', root], humanIo), 0)
  assert.match(humanIo.read().out, /最多 12 张/)
  assert.match(humanIo.read().out, /资源包/)
})

test('studio sync-pack 配置本地资源目录与 catalog 分组搜索', async () => {
  const root = await setupRoot({ pack: false })
  const packDir = await writeFixturePack(await makeTempDir('studio-cli-pack-'))
  const synced = await callJson(['studio', 'sync-pack', '--pack-dir', packDir, '--data-dir', root])
  assert.equal(synced.code, 0)
  assert.equal(synced.parsed.ok, true)
  assert.equal(synced.parsed.source, 'local')
  assert.equal(synced.parsed.version, 'test-1')
  assert.deepEqual(synced.parsed.counts, { styles: 2, layouts: 4, colors: 2, tones: 1 })

  const all = await callJson(['studio', 'catalog', '--data-dir', root])
  assert.equal(all.parsed.ready, true)
  assert.equal(all.parsed.styles.length, 2)
  assert.equal(all.parsed.layouts.length, 4)

  const styles = await callJson(['studio', 'catalog', '--kind', 'style', '--group', 'FA', '--search', '极简', '--data-dir', root])
  assert.equal(styles.parsed.styles.length, 1)
  assert.equal(styles.parsed.styles[0].id, 'FA-001')

  const layouts = await callJson(['studio', 'catalog', '--kind', 'layout', '--group', 'SB', '--data-dir', root])
  assert.deepEqual(layouts.parsed.layouts.map(it => it.id), ['SB-001'])

  const colors = await callJson(['studio', 'catalog', '--kind', 'color', '--search', 'C-02', '--data-dir', root])
  assert.equal(colors.parsed.colors[0].id, 'C-02')

  const humanIo = makeIo()
  assert.equal(await runCli(['studio', 'catalog', '--kind', 'style', '--data-dir', root], humanIo), 0)
  assert.match(humanIo.read().out, /FA-001/)
})

test('studio sync-pack 在线同步 GitHub 失败回退 Gitee 并缓存', async () => {
  const root = await setupRoot({ pack: false })
  const fetchImpl = makePackFetch({ failHosts: ['raw.githubusercontent.com'] })
  const { code, parsed } = await callJson(['studio', 'sync-pack', '--source', 'auto', '--data-dir', root], { fetchImpl })
  assert.equal(code, 0)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.source, 'gitee')
  assert.equal(parsed.version, 'test-1')
  assert.equal(parsed.counts.styles, 2)

  const catalog = await callJson(['studio', 'catalog', '--kind', 'tone', '--data-dir', root])
  assert.equal(catalog.parsed.ready, true)
  assert.equal(catalog.parsed.source, 'cache')
  assert.equal(catalog.parsed.tones[0].id, 'T-01')

  const badSource = await callJson(['studio', 'sync-pack', '--source', 'nope', '--data-dir', root])
  assert.equal(badSource.code, 2)
  assert.equal(badSource.parsed.ok, false)
})

test('studio single：单张落盘、导出 --out、参考图 assetId 与非法编号拒绝', async () => {
  const root = await setupRoot()
  const outDir = await makeTempDir('studio-cli-out-')
  const calls = []
  const fetchImpl = imageFetch(TINY_PNG, calls)
  const { code, parsed } = await callJson([
    'studio', 'single', '--prompt', '清晨窗边喝咖啡的橘猫', '--title', '窗边橘猫',
    '--style', 'FA-001', '--layout', 'SC-001', '--color', 'C-01', '--tone', 'T-01',
    '--ratio', '3:4', '--provider', 'ark', '--out', outDir, '--data-dir', root,
  ], { fetchImpl })
  assert.equal(code, 0)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.job.status, 'succeeded')
  assert.equal(parsed.job.mode, 'single')
  assert.equal(parsed.job.items.length, 1)
  assert.equal(parsed.job.items[0].status, 'succeeded')
  assert.ok(parsed.job.items[0].prompt.includes('极简手绘'))
  assert.equal(parsed.job.recipe.style, 'FA-001')
  assert.equal(parsed.job.recipe.ratio, '3:4')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.model, 'doubao-seedream-5-5-261028')
  assert.match(String(calls[0].body.prompt), /清晨窗边喝咖啡的橘猫/)
  assert.equal(parsed.files.length, 1)
  assert.ok(parsed.files[0].startsWith(outDir))
  const exported = await readFile(parsed.files[0])
  assert.deepEqual(exported, TINY_PNG)
  const stored = await readFile(join(root, 'image-studio', 'jobs', parsed.job.id, parsed.job.items[0].file))
  assert.deepEqual(stored, TINY_PNG)

  // 参考图：仅落盘为 assetId，不暴露本地路径
  const refPath = join(await makeTempDir('studio-cli-ref-'), 'ref.png')
  await writeFile(refPath, TINY_PNG)
  const refCalls = []
  const refRun = await callJson([
    'studio', 'single', '--prompt', '参考图风格的小屋', '--style', 'FA-001',
    '--ref', refPath, '--ref-role', 'style', '--data-dir', root,
  ], { fetchImpl: imageFetch(TINY_PNG, refCalls) })
  assert.equal(refRun.code, 0)
  const refs = refRun.parsed.job.recipe.refs
  assert.equal(refs.length, 1)
  assert.equal(refs[0].role, 'style')
  assert.equal(typeof refs[0].assetId, 'string')
  assert.ok(refs[0].assetId.length > 0)
  assert.doesNotMatch(JSON.stringify(refs), /studio-cli-ref|ref\.png/)
  assert.equal(refs[0].path, undefined)
  assert.deepEqual(refRun.parsed.job.items[0].refs, refs)
  // 参考图本地读取后随请求发往所选 provider（base64 在 body 中透传）
  assert.match(JSON.stringify(refCalls[0].body), /data:image\/png;base64,/)

  // 非法编号：直接拒绝
  const invalidStyle = await callJson([
    'studio', 'single', '--prompt', '非法画风', '--style', 'ZZ-999', '--data-dir', root,
  ], { fetchImpl })
  assert.equal(invalidStyle.code, 2)
  assert.equal(invalidStyle.parsed.ok, false)
  assert.match(invalidStyle.parsed.error, /画风|编号/)

  const invalidLayout = await callJson([
    'studio', 'single', '--prompt', '非法图型', '--layout', '../evil', '--data-dir', root,
  ], { fetchImpl })
  assert.equal(invalidLayout.code, 2)

  const missingPrompt = await callJson(['studio', 'single', '--data-dir', root], { fetchImpl })
  assert.equal(missingPrompt.code, 2)
  assert.match(missingPrompt.parsed.error, /提示词/)

  const badRef = join(await makeTempDir('studio-cli-ref-'), 'note.txt')
  await writeFile(badRef, 'hello')
  const badRefRun = await callJson([
    'studio', 'single', '--prompt', '坏参考图', '--ref', badRef, '--data-dir', root,
  ], { fetchImpl })
  assert.equal(badRefRun.code, 2)
  assert.match(badRefRun.parsed.error, /PNG/)
})

test('studio list/show/retry/continue/cancel 与失败后重试', async () => {
  const root = await setupRoot()
  // 第一次生成失败（provider 返回 500），任务落盘为失败条目
  const failingFetch = async () => new Response('upstream unavailable', { status: 500 })
  const failedRun = await callJson([
    'studio', 'single', '--prompt', '会失败的画面', '--style', 'FA-001', '--provider', 'ark', '--data-dir', root,
  ], { fetchImpl: failingFetch })
  assert.equal(failedRun.code, 0)
  const jobId = failedRun.parsed.job.id
  assert.equal(failedRun.parsed.job.status, 'failed')
  assert.equal(failedRun.parsed.job.items[0].status, 'failed')
  assert.ok(failedRun.parsed.job.items[0].error)
  assert.doesNotMatch(failedRun.parsed.job.items[0].error, /upstream unavailable/)
  const rawError = JSON.stringify(failedRun.parsed)
  assert.doesNotMatch(rawError, /ark-cli-secret-key/)

  const list = await callJson(['studio', 'list', '--data-dir', root])
  assert.equal(list.code, 0)
  assert.equal(list.parsed.jobs.length, 1)
  assert.equal(list.parsed.jobs[0].id, jobId)

  const show = await callJson(['studio', 'show', jobId, '--data-dir', root])
  assert.equal(show.code, 0)
  assert.equal(show.parsed.job.id, jobId)

  const badId = await callJson(['studio', 'show', '../../etc', '--data-dir', root])
  assert.notEqual(badId.code, 0)
  assert.equal(badId.parsed.ok, false)

  const retryCalls = []
  const retry = await callJson(['studio', 'retry', jobId, '--item', failedRun.parsed.job.items[0].id, '--data-dir', root], {
    fetchImpl: imageFetch(TINY_PNG, retryCalls),
  })
  assert.equal(retry.code, 0)
  assert.equal(retry.parsed.job.status, 'succeeded')
  assert.equal(retry.parsed.job.items[0].status, 'succeeded')
  assert.equal(retryCalls.length, 1)

  // continue：手动构造 interrupted 任务，继续剩余张
  const settingsJob = await readStudioJob(root, jobId)
  const interrupted = buildStudioJob({
    mode: 'single', title: '中断恢复', topic: '继续生成',
    recipe: { ...settingsJob.recipe, provider: 'ark', model: 'doubao-seedream-5-5-261028' },
    items: [{ title: '中断恢复', theme: '继续生成' }], ownerId: null, host: 'cli',
  })
  interrupted.status = 'interrupted'
  interrupted.items[0].status = 'pending'
  await saveStudioJob(root, interrupted)
  const continueCalls = []
  const continued = await callJson(['studio', 'continue', interrupted.id, '--data-dir', root], {
    fetchImpl: imageFetch(TINY_PNG, continueCalls),
  })
  assert.equal(continued.code, 0)
  assert.equal(continued.parsed.job.status, 'succeeded')
  assert.equal(continueCalls.length, 1)

  const cancel = await callJson(['studio', 'cancel', interrupted.id, '--data-dir', root])
  assert.equal(cancel.code, 0)
  assert.equal(cancel.parsed.job.id, interrupted.id)

  // 缺少任务编号
  const noId = await callJson(['studio', 'show', '--data-dir', root])
  assert.equal(noId.code, 2)
  const unknownAction = await callJson(['studio', 'nope', '--data-dir', root])
  assert.equal(unknownAction.code, 2)
})

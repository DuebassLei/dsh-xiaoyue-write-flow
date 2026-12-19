import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/cli.js'
import { updateSettings } from '../src/settings.js'
import { readStudioJob } from '../src/studio-store.js'
import { makeTempDir, makeTempRoot, TINY_PNG, writeFixturePack } from './studio-fixtures.mjs'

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

function imageFetch({ delayMs = 0, failAt = -1 } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = null
    try { body = init.body ? JSON.parse(init.body) : null } catch { body = init.body }
    calls.push({ url: String(url), body })
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    if (calls.length === failAt) {
      return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  fetchImpl.calls = calls
  return fetchImpl
}

async function setupRoot({ pack = true } = {}) {
  const root = await makeTempRoot('studio-series-cli-')
  const patch = { coverProvider: 'ark', arkKey: 'ark-cli-secret-key', arkModel: 'doubao-seedream-5-5-261028' }
  if (pack) patch.studio = { packDir: await writeFixturePack(await makeTempDir('studio-series-cli-pack-')) }
  await updateSettings(root, patch)
  return root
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
              async *stream() { yield { type: 'text-delta', text: String(reply()) }; yield { type: 'finish', reason: { kind: 'stop' } } },
            }
            return typeof cb === 'function' ? cb(controls) : controls
          },
        }
      }
      return null
    },
  }
}

test('studio plan CLI：张数 1–12 与页数 2–12 校验、非法模式/图型策略退出码 2、无模型占位回退', async () => {
  const root = await setupRoot()
  const tooMany = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--count', '13', '--data-dir', root])
  assert.equal(tooMany.code, 2)
  assert.match(tooMany.parsed.error, /系列图张数需为 1–12 之间的整数/)
  const zero = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--count', '0', '--data-dir', root])
  assert.equal(zero.code, 2)
  const comicOne = await callJson(['studio', 'plan', '--mode', 'comic', '--source', '小故事', '--count', '1', '--data-dir', root])
  assert.equal(comicOne.code, 2)
  assert.match(comicOne.parsed.error, /漫图页数需为 2–12 之间的整数/)
  const badMode = await callJson(['studio', 'plan', '--mode', 'photo', '--topic', '城市', '--data-dir', root])
  assert.equal(badMode.code, 2)
  const badLayoutMode = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--layout-mode', 'auto', '--data-dir', root])
  assert.equal(badLayoutMode.code, 2)
  const badFixed = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--layout-mode', 'fixed', '--layout', 'ZZ-999', '--data-dir', root])
  assert.equal(badFixed.code, 2)
  const missingFixed = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--layout-mode', 'fixed', '--data-dir', root])
  assert.equal(missingFixed.code, 2)

  const fb = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '山间咖啡馆', '--count', '2', '--layout-mode', 'none', '--data-dir', root])
  assert.equal(fb.code, 0)
  assert.equal(fb.parsed.source, 'fallback')
  assert.equal(fb.parsed.cards.length, 2)
  assert.ok(fb.parsed.seriesOutline.includes('本套共 2 张系列图'))
  assert.ok(!fb.parsed.seriesOutline.includes('山间咖啡馆'))
  assert.ok(fb.parsed.cards.every(c => c.layout === 'none'))

  const ai = await callJson(['studio', 'plan', '--mode', 'series', '--topic', '城市', '--count', '2', '--layout-mode', 'fixed', '--layout', 'SC-001', '--data-dir', root], {
    ctx: makeMockCtx(JSON.stringify({ cards: [{ title: '晨', theme: '清晨街道' }, { title: '午', theme: '午后公园', layout: 'SB-001' }] })),
  })
  assert.equal(ai.code, 0)
  assert.equal(ai.parsed.source, 'ai')
  assert.ok(ai.parsed.cards.every(c => c.layout === 'SC-001'))

  const humanIo = makeIo()
  assert.equal(await runCli(['studio', 'plan', '--mode', 'series', '--topic', '山间咖啡馆', '--count', '2', '--layout-mode', 'none', '--data-dir', root], humanIo), 0)
  assert.match(humanIo.read().out, /系列规划（占位回退）：2 张/)
})

test('studio series CLI：占位规划 + 生成 + --out 导出；--sample-only 后 continue 补齐', async () => {
  const root = await setupRoot()
  const outDir = await mkdtemp(join(tmpdir(), 'studio-series-cli-out-'))
  const fetchImpl = imageFetch()
  const { code, parsed } = await callJson([
    'studio', 'series', '--topic', '城市一天', '--count', '2', '--layout-mode', 'none', '--out', outDir, '--data-dir', root,
  ], { fetchImpl })
  assert.equal(code, 0)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.cards.length, 2)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(parsed.files.length, 2)
  assert.equal(parsed.job.status, 'succeeded')
  assert.equal(parsed.job.mode, 'series')
  assert.ok(parsed.job.seriesOutline.includes('本套共 2 张系列图'))
  assert.deepEqual((await readdir(outDir)).sort(), parsed.files.map(f => f.split(/[\\/]/).pop()).sort())
  assert.ok(fetchImpl.calls[1].body.prompt.includes('参考图 1 为第 1 张样张'))
  assert.ok(String(fetchImpl.calls[1].body.image).startsWith('data:image/png;base64,'))

  const sampleFetch = imageFetch()
  const sample = await callJson([
    'studio', 'series', '--topic', '城市一天', '--count', '2', '--layout-mode', 'none', '--sample-only', '--data-dir', root,
  ], { fetchImpl: sampleFetch })
  assert.equal(sample.code, 0)
  assert.equal(sampleFetch.calls.length, 1)
  assert.equal(sample.parsed.job.sampleOnly, true)
  assert.equal(sample.parsed.job.status, 'partial')
  assert.ok(sample.parsed.job.anchorItemId)
  const resumed = await callJson(['studio', 'continue', sample.parsed.job.id, '--data-dir', root], { fetchImpl: sampleFetch })
  assert.equal(resumed.code, 0)
  assert.equal(sampleFetch.calls.length, 2)
  assert.equal(resumed.parsed.job.status, 'succeeded')
  assert.equal(resumed.parsed.job.sampleOnly, false)
})

test('studio series CLI：配方 JSON 导入（不调模型、超 12 项拒绝、fixed 覆盖图型、非法 JSON 退出码 2）', async () => {
  const root = await setupRoot()
  const dir = await makeTempDir('studio-series-cli-recipe-')
  const recipePath = join(dir, 'recipe.json')
  const doc = {
    v: 1,
    title: '导入的系列',
    topic: '母题原文',
    seriesOutline: '导入的总纲',
    recipe: { provider: 'ark', resolution: '2K', ratio: '3:4', style: 'FA-001', layout: 'SC-001', mode: 'graphic-text', language: 'zh' },
    items: [
      { title: '第一张', theme: '清晨街道', text: '早安', layout: 'SC-001' },
      { title: '第二张', theme: '夜晚街角', text: '晚安', layout: 'SC-001' },
    ],
  }
  await writeFile(recipePath, JSON.stringify(doc))
  const fetchImpl = imageFetch()
  const ctx = makeMockCtx(() => { throw new Error('should not call model') })
  const { code, parsed } = await callJson([
    'studio', 'series', '--topic', '覆盖母题', '--count', '5', '--recipe', recipePath, '--data-dir', root,
  ], { fetchImpl, ctx })
  assert.equal(code, 0)
  assert.equal(parsed.cards.length, 2)
  assert.equal(parsed.cards[0].title, '第一张')
  assert.equal(parsed.seriesOutline, '导入的总纲')
  assert.equal(parsed.job.recipe.style, 'FA-001')
  assert.equal(parsed.job.recipe.ratio, '3:4')
  assert.equal(parsed.job.seriesOutline, '导入的总纲')
  assert.equal(fetchImpl.calls.length, 2)
  assert.ok(parsed.job.items.every(it => it.layout === 'SC-001'))

  const fixedFetch = imageFetch()
  const fixed = await callJson([
    'studio', 'series', '--topic', '覆盖母题', '--count', '2', '--recipe', recipePath, '--layout-mode', 'fixed', '--layout', 'SC-021', '--data-dir', root,
  ], { fetchImpl: fixedFetch, ctx })
  assert.equal(fixed.code, 0)
  assert.ok(fixed.parsed.job.items.every(it => it.layout === 'SC-021'))
  assert.ok(fixed.parsed.job.items[0].prompt.includes('SC-021'))

  const manyPath = join(dir, 'many.json')
  await writeFile(manyPath, JSON.stringify({ recipe: {}, items: Array.from({ length: 13 }, (_, i) => ({ theme: `画面${i + 1}` })) }))
  const many = await callJson(['studio', 'series', '--topic', 'x', '--recipe', manyPath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(many.code, 2)
  assert.match(many.parsed.error, /系列图最多 12 张/)

  const noThemePath = join(dir, 'empty.json')
  await writeFile(noThemePath, JSON.stringify({ items: [{ title: '', theme: '' }] }))
  const noTheme = await callJson(['studio', 'series', '--topic', 'x', '--recipe', noThemePath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(noTheme.code, 2)
  assert.match(noTheme.parsed.error, /配方文件第 1 项缺少主题/)

  const badPath = join(dir, 'bad.json')
  await writeFile(badPath, '{not json')
  const bad = await callJson(['studio', 'series', '--topic', 'x', '--recipe', badPath, '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(bad.code, 2)

  const badStyle = await callJson(['studio', 'series', '--topic', 'x', '--style', 'ZZ-999', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(badStyle.code, 2)

  const missingTopic = await callJson(['studio', 'series', '--count', '2', '--data-dir', root], { fetchImpl: imageFetch() })
  assert.equal(missingTopic.code, 2)
  assert.match(missingTopic.parsed.error, /缺少系列母题/)
})

test('studio series CLI：--watch 输出进度且最终成功；单张失败后退出 0 并保留 partial', async () => {
  const root = await setupRoot()
  const fetchImpl = imageFetch({ delayMs: 120 })
  const io = makeIo({ fetchImpl })
  const code = await runCli([
    'studio', 'series', '--topic', '城市一天', '--count', '1', '--layout-mode', 'none', '--sample-only', '--watch', '--data-dir', root,
  ], io)
  assert.equal(code, 0)
  const out = io.read().out
  assert.match(out, /\[(queued|running|succeeded|partial)\]/)
  assert.match(out, /完成 \d+\/\d+/)
  assert.match(out, /画室任务 .+状态：succeeded/)
  assert.equal(fetchImpl.calls.length, 1)

  const failing = imageFetch({ failAt: 2 })
  const partial = await callJson([
    'studio', 'series', '--topic', '城市一天', '--count', '2', '--layout-mode', 'none', '--data-dir', root,
  ], { fetchImpl: failing })
  assert.equal(partial.code, 0)
  assert.equal(failing.calls.length, 2)
  assert.equal(partial.parsed.job.status, 'partial')
  assert.deepEqual(partial.parsed.job.items.map(it => it.status), ['succeeded', 'failed'])
  const jobOnDisk = await readStudioJob(root, partial.parsed.job.id)
  assert.ok(!JSON.stringify(jobOnDisk).includes('ark-cli-secret-key'))
})

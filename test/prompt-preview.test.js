import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { test } from 'node:test'
import { modelsFor } from '../src/cover-options.js'
import { generatePromptPreview, promptHistory } from '../src/prompt-preview.js'
import { updateSettings } from '../src/settings.js'
import { studioSize } from '../src/studio-options.js'
import { buildStudioJob, listStudioJobs, saveStudioJob, writeStudioItemImage } from '../src/studio-store.js'
import { makeTempRoot, TINY_PNG } from './studio-fixtures.mjs'

async function fixture(t) {
  const root = await makeTempRoot('prompt-preview-')
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

const reply = buffer => Response.json({ data: [{ b64_json: buffer.toString('base64') }] })

test('空模型使用设置，原样发送正文，按真实格式返回预览且不写画室', async t => {
  const root = await fixture(t)
  await updateSettings(root, { coverProvider: 'ark', arkKey: 'mock-key' })
  const prompt = ' 灯光\n雨夜 '
  let sent
  const result = await generatePromptPreview(root, { prompt, model: '', ratio: '3:4', quality: '1.5K' }, async (_, init) => {
    sent = JSON.parse(init.body)
    return reply(TINY_PNG)
  })
  assert.equal(sent.prompt, prompt)
  assert.equal(sent.model, modelsFor('ark')[0].id)
  assert.equal(sent.size, studioSize('ark', '3:4', '1.5K'))
  assert.deepEqual(result, { dataUrl: `data:image/png;base64,${TINY_PNG.toString('base64')}` })
  assert.deepEqual(await listStudioJobs(root), [])
})

test('显式模型使用对应服务，未指定画幅和清晰度采用画室默认值', async t => {
  const root = await fixture(t)
  await updateSettings(root, { coverProvider: 'bailian', arkKey: 'mock-key' })
  const id = modelsFor('ark')[0].id
  for (const model of [id, `ark:${id}`]) {
    let sent
    await generatePromptPreview(root, { prompt: '远山', model }, async (_, init) => {
      sent = JSON.parse(init.body)
      return reply(TINY_PNG)
    })
    assert.equal(sent.model, id)
    assert.equal(sent.size, studioSize('ark', '1:1', '2K'))
  }
})

test('缺少配置或参数无效时不请求服务；拒绝无效图片并隐藏上游错误中的密钥', async t => {
  const root = await fixture(t)
  const noFetch = () => assert.fail('不应调用生图服务')
  const prompt = '雨夜'
  await assert.rejects(generatePromptPreview(root, { prompt }, noFetch), { status: 400 })
  await updateSettings(root, { coverProvider: 'ark', arkKey: 'mock-key' })
  for (const input of [{ prompt: ' ' }, { model: 'unknown' }, { ratio: '0:2' }, { quality: '8K' }]) {
    await assert.rejects(generatePromptPreview(root, { prompt, ...input }, noFetch), { status: 400 })
  }
  await assert.rejects(generatePromptPreview(root, { prompt }, async () => reply(Buffer.from('not an image'))), /图片格式不符/)
  await assert.rejects(generatePromptPreview(root, { prompt }, async () => { throw new Error('失败 mock-key') }), err => {
    assert.equal(err.status, 502)
    assert.doesNotMatch(err.message, /mock-key/)
    return true
  })
})

test('历史按最近任务返回成功图片及提示词，跳过失败和缺失图片，限制编码后总大小', async t => {
  const root = await fixture(t)
  assert.deepEqual(await promptHistory(root), { items: [] })
  const large = Buffer.concat([TINY_PNG, Buffer.alloc(5 * 1024 * 1024)])
  for (const day of [1, 2]) {
    const job = buildStudioJob({ title: `作品${day}`, items: [{}, { title: `作品${day}` }, {}, {}] })
    for (const item of job.items) {
      item.status = item.index === 2 ? 'failed' : 'succeeded'
      item.prompt = `提示${day}`
      item.file = item.index === 3 ? `image-${item.id}.png` : (await writeStudioItemImage(root, job.id, item.id, item.index === 0 ? large : TINY_PNG)).file
    }
    await saveStudioJob(root, job)
  }
  const history = await promptHistory(root)
  assert.deepEqual(history.items.map(item => item.prompt), ['提示2', '提示2', '提示1'])
  assert.deepEqual(history.items[0], { name: '作品2', prompt: '提示2', dataUrl: `data:image/png;base64,${TINY_PNG.toString('base64')}` })
  assert.ok(Buffer.byteLength(JSON.stringify(history)) <= 12 * 1024 * 1024)
})

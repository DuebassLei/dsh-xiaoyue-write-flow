import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkConsistency } from '../src/studio-consistency.js'
import { buildStudioJob, saveStudioJob, writeStudioItemImage, writeStudioRefImage } from '../src/studio-store.js'
import { makeTempRoot, makeWebp, TINY_JPEG, TINY_PNG } from './studio-fixtures.mjs'

async function fixture(reply = { issues: [], uncertain: [] }) {
  const root = await makeTempRoot('studio-consistency-')
  const calls = []
  const ctx = { get(key) {
    if (key === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test', model: 'test' }) }
    if (key === 'llm') return { prepareCall: async (_opts, _signal, cb) => cb({ config: {}, async *stream(request) {
      calls.push(request.messages[0].content)
      if (reply instanceof Error) throw reply
      yield { type: 'text-delta', text: JSON.stringify(reply) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }) }
  } }
  const job = buildStudioJob({ mode: 'comic', recipe: { comic: {} }, items: [{ theme: '走进车站', characterIds: [] }] })
  const [item] = job.items
  const body = { id: job.id, itemId: item.id }
  const image = await writeStudioItemImage(root, job.id, item.id, TINY_PNG)
  Object.assign(item, image, { status: 'succeeded' })
  job.status = 'succeeded'
  const check = async (params = body) => {
    await saveStudioJob(root, job)
    return checkConsistency({ store: { root }, ctx }, params)
  }
  return { root, calls, job, item, check }
}

test('质检只发送当前页、实际出场角色标准图和场景参考，保留问题和不可判定项', async () => {
  const issues = [{ problem: '左侧人物红衣变蓝', suggestion: '将外套恢复为红色' }]
  const uncertain = ['站牌被遮挡']
  const { root, calls, job, item, check } = await fixture({ issues, uncertain })
  const standard = await writeStudioRefImage(root, job.id, TINY_JPEG, 'image/jpeg')
  const scene = await writeStudioRefImage(root, job.id, makeWebp(), 'image/webp')
  job.recipe.comic.characterRefs = [
    { characterId: 'a', name: '阿白', assetId: scene.assetId },
    { characterId: 'b', name: '小红', description: '短发', locks: { appearance: false }, outfit: '红衣', assetId: standard.assetId },
  ]
  item.characterIds = ['b']
  item.scene = { name: '火车站', description: '绿色站牌', assetId: scene.assetId }
  item.refs = [{ role: 'scene', assetId: scene.assetId }, { role: 'style', assetId: standard.assetId }]
  const report = await check()
  assert.deepEqual(report, { id: job.id, itemId: item.id, status: 'issues', issues, uncertain })
  const [prompt, ...images] = calls[0]
  assert.match(prompt.text, /小红.*红衣.*图2.*火车站.*绿色站牌.*图3/)
  assert.doesNotMatch(prompt.text, /短发|阿白|base64/)
  assert.deepEqual(images.map(part => part.data), [TINY_PNG, TINY_JPEG, makeWebp()].map(buffer => buffer.toString('base64')))
})

test('空镜不加载全套角色，缺失的任务标准图不能判为通过', async () => {
  const { job, item, calls, check } = await fixture()
  job.recipe.comic.characterRefs = [{ characterId: 'a', name: '阿白', assetId: 'missing' }]
  assert.equal((await check()).status, 'pass')
  assert.match(calls[0][0].text, /空镜/)
  assert.doesNotMatch(calls[0][0].text, /阿白/)
  delete item.characterIds
  const report = await check()
  assert.equal(report.status, 'uncertain')
  assert.match(report.uncertain[0], /阿白.*标准图/)
})

test('失败页与未知页不调用模型', async () => {
  const { item, job, check, calls } = await fixture()
  item.status = 'failed'
  await assert.rejects(check(), /成功生成/)
  await assert.rejects(check({ id: job.id, itemId: 'unknown' }), { status: 404 })
  assert.equal(calls.length, 0)
})

test('视觉不支持时不降级到纯文本，不完整报告不误判为通过', async () => {
  const { check, calls } = await fixture(new Error('does not support images'))
  await assert.rejects(check(), { code: 'VISION_UNSUPPORTED' })
  assert.equal(calls.length, 1)
  const malformed = await fixture({ issues: [{}], uncertain: [] })
  await assert.rejects(malformed.check(), { status: 502 })
})

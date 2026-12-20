import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateCoverImage } from '../src/cover.js'
import {
  configureImageQueue, imageQueueStats, isRateLimitError, resetImageQueue, runImageTask,
} from '../src/image-queue.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('并发生图任务串行执行并保持先进先出', async () => {
  resetImageQueue()
  configureImageQueue({ minIntervalMs: 0, cooldownMs: 0 })
  let active = 0
  let maxActive = 0
  const order = []
  const tasks = ['a', 'b', 'c'].map(name => runImageTask(async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    order.push(name)
    await sleep(15)
    active -= 1
    return name
  }))
  const results = await Promise.all(tasks)
  assert.deepEqual(results, ['a', 'b', 'c'])
  assert.equal(maxActive, 1)
  assert.deepEqual(order, ['a', 'b', 'c'])
})

test('相邻请求保持最小启动间隔', async () => {
  resetImageQueue()
  configureImageQueue({ minIntervalMs: 40, cooldownMs: 0 })
  const starts = []
  const run = () => runImageTask(async () => { starts.push(Date.now()) })
  await Promise.all([run(), run(), run()])
  assert.equal(starts.length, 3)
  assert.ok(starts[1] - starts[0] >= 30, `第 2 次启动间隔过短：${starts[1] - starts[0]}ms`)
  assert.ok(starts[2] - starts[1] >= 30, `第 3 次启动间隔过短：${starts[2] - starts[1]}ms`)
})

test('遇到 429 进入冷却窗口，错误原样抛出且后续请求等待冷却结束', async () => {
  resetImageQueue()
  configureImageQueue({ minIntervalMs: 0, cooldownMs: 80, maxCooldownMs: 200 })
  const starts = []
  let failedAt = 0
  const limited = runImageTask(async () => {
    starts.push(Date.now())
    failedAt = Date.now()
    throw new Error('火山方舟生成失败（HTTP 429）：原因：rate limited')
  })
  await assert.rejects(limited, /429/)
  await runImageTask(async () => { starts.push(Date.now()) })
  const gap = starts[1] - failedAt
  assert.ok(gap >= 60, `冷却等待不足：${gap}ms`)
  assert.equal(imageQueueStats().rateLimited, 1)
  assert.equal(imageQueueStats().cooldownWaitMs > 0, true)
})

test('连续限流按指数退避且受最大冷却上限约束', async () => {
  resetImageQueue()
  configureImageQueue({ minIntervalMs: 0, cooldownMs: 40, maxCooldownMs: 60 })
  const starts = []
  const failLimited = () => runImageTask(async () => {
    starts.push(Date.now())
    throw new Error('百炼限流，请稍后重试。')
  })
  await assert.rejects(failLimited(), /百炼限流/)
  await assert.rejects(failLimited(), /百炼限流/)
  await assert.rejects(failLimited(), /百炼限流/)
  const gap2 = starts[2] - starts[1]
  assert.ok(gap2 >= 30, `第 2 次退避等待不足：${gap2}ms`)
  assert.ok(gap2 < 200, `退避应受上限约束：${gap2}ms`)
  assert.equal(imageQueueStats().rateLimited, 3)
})

test('限流识别覆盖各生图服务文案', () => {
  assert.equal(isRateLimitError(new Error('百炼限流，请稍后重试。')), true)
  assert.equal(isRateLimitError(new Error('MiniMax 触发速率限制或套餐用量达到上限，请稍后再试。')), true)
  assert.equal(isRateLimitError(new Error('OpenAI 触发速率限制或配额不足，请稍后再试。')), true)
  assert.equal(isRateLimitError(new Error('ChatGPT 订阅生图触发频率限制或额度已用尽，请稍后再试。')), true)
  assert.equal(isRateLimitError(new Error('自定义生图接口触发限流或余额不足（HTTP 429），请稍后再试。')), true)
  assert.equal(isRateLimitError(new Error('火山方舟生成失败（HTTP 429）：原因：rate limited')), true)
  assert.equal(isRateLimitError(new Error('Google Gemini 触发限流或配额不足；请检查结算与额度后再试。')), true)
  assert.equal(isRateLimitError(new Error('火山方舟鉴权失败，请检查 API Key 和模型权限。')), false)
  assert.equal(isRateLimitError(Object.assign(new Error('未知'), { status: 429 })), true)
})

test('generateCoverImage 并发调用不会同时发出请求', async () => {
  resetImageQueue()
  configureImageQueue({ minIntervalMs: 0, cooldownMs: 0 })
  let active = 0
  let maxActive = 0
  const fetchImpl = async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await sleep(20)
    active -= 1
    return new Response(JSON.stringify({ code: 'InvalidApiKey' }), { status: 401, headers: { 'content-type': 'application/json' } })
  }
  const options = { apiKey: 'k', model: 'qwen-image', resolution: '2K', format: 'png' }
  const results = await Promise.allSettled([
    generateCoverImage('bailian', 'a', options, fetchImpl),
    generateCoverImage('bailian', 'b', options, fetchImpl),
    generateCoverImage('bailian', 'c', options, fetchImpl),
  ])
  assert.equal(maxActive, 1)
  assert.ok(results.every(item => item.status === 'rejected'))
})

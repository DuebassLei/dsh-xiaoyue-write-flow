// src/image-queue.js
// 进程级生图排队：画室、图库、封面、提示词预览等所有生图请求共用一条 FIFO 队列，
// 同一时刻只发出一个请求，并保持最小启动间隔；上游返回 429/限流时进入冷却窗口
// （连续限流指数退避），冷却结束前不发出下一个请求，避免批量出图触发限流。
// 队列只负责排队与冷却，不重试请求，也不改写上游错误语义。

const RATE_LIMIT_RE = /(?:^|\D)429(?:\D|$)|rate[_ -]?limit|too[_ -]?many[_ -]?requests|throttl|限流|速率限制|频率限制|请求过于频繁|并发限制/i

const DEFAULT_CONFIG = { minIntervalMs: 1500, cooldownMs: 8000, maxCooldownMs: 60_000 }
// 测试进程不注入人为等待，串行排队本身仍然生效；需要验证间隔与冷却时用 configureImageQueue 显式指定。
const TEST_CONFIG = { minIntervalMs: 0, cooldownMs: 0, maxCooldownMs: 60_000 }

const state = {
  queue: [],
  draining: false,
  nextStartAt: 0,
  cooldownUntil: 0,
  rateLimitStreak: 0,
  override: null,
  stats: { total: 0, queued: 0, rateLimited: 0, cooldownWaitMs: 0 },
}

function envNumber(name) {
  const raw = process.env[name]
  if (raw == null || String(raw).trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function imageQueueConfig() {
  const base = process.env.NODE_TEST_CONTEXT ? TEST_CONFIG : DEFAULT_CONFIG
  const minIntervalMs = state.override?.minIntervalMs ?? envNumber('DSH_IMAGE_QUEUE_INTERVAL_MS') ?? base.minIntervalMs
  const cooldownMs = state.override?.cooldownMs ?? envNumber('DSH_IMAGE_QUEUE_COOLDOWN_MS') ?? base.cooldownMs
  // 未显式配置上限时，上限至少不低于首次冷却时长，避免自定义 cooldown 被默认上限悄悄截断。
  const maxCooldownMs = state.override?.maxCooldownMs
    ?? envNumber('DSH_IMAGE_QUEUE_MAX_COOLDOWN_MS')
    ?? Math.max(base.maxCooldownMs, cooldownMs)
  return { minIntervalMs, cooldownMs, maxCooldownMs }
}

/** 覆盖队列参数（主要用于测试）；传入 undefined 的字段保持原值。 */
export function configureImageQueue(config = {}) {
  const next = { ...(state.override ?? {}) }
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) next[key] = value
  }
  state.override = next
}

/** 清空配置覆盖与统计（仅测试使用；调用前应确保队列已空闲）。 */
export function resetImageQueue() {
  state.override = null
  state.nextStartAt = 0
  state.cooldownUntil = 0
  state.rateLimitStreak = 0
  state.stats = { total: 0, queued: 0, rateLimited: 0, cooldownWaitMs: 0 }
}

export function imageQueueStats() {
  return {
    ...state.stats,
    pending: state.queue.length,
    draining: state.draining,
    cooldownRemainingMs: Math.max(0, state.cooldownUntil - Date.now()),
  }
}

export function isRateLimitError(err) {
  if (!err) return false
  if (err.status === 429) return true
  const text = `${err.message || ''} ${err.code || ''} ${err.type || ''}`
  return RATE_LIMIT_RE.test(text)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 把生图任务排进全局队列；返回与任务本身一致的 Promise。 */
export function runImageTask(task, { provider = '' } = {}) {
  return new Promise((resolve, reject) => {
    state.queue.push({ task, provider, resolve, reject })
    state.stats.total += 1
    if (state.draining) state.stats.queued += 1
    drain()
  })
}

async function drain() {
  if (state.draining) return
  state.draining = true
  try {
    while (state.queue.length) {
      const job = state.queue.shift()
      const config = imageQueueConfig()
      const now = Date.now()
      const waitMs = Math.max(state.nextStartAt, state.cooldownUntil) - now
      if (waitMs > 0) {
        state.stats.cooldownWaitMs += Math.max(0, state.cooldownUntil - now)
        await sleep(waitMs)
      }
      state.nextStartAt = Date.now() + config.minIntervalMs
      try {
        const result = await job.task()
        state.rateLimitStreak = 0
        job.resolve(result)
      } catch (err) {
        if (isRateLimitError(err)) {
          state.rateLimitStreak += 1
          state.stats.rateLimited += 1
          if (config.cooldownMs > 0) {
            const backoff = Math.min(config.cooldownMs * 2 ** (state.rateLimitStreak - 1), config.maxCooldownMs)
            state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + backoff)
          }
        } else {
          state.rateLimitStreak = 0
        }
        job.reject(err)
      }
    }
  } finally {
    state.draining = false
    if (state.queue.length) drain()
  }
}

import { resolveCoverStyleName } from '../src/cover-styles.js'

export const COVER_STAGES = Object.freeze([
  {
    id: 'prompt',
    num: '01',
    shortLabel: '读稿',
    title: '解读文章脉络',
    detail: '提炼核心意象与构图提示词',
    srText: '正在分析文章…',
  },
  {
    id: 'generating',
    num: '02',
    shortLabel: '绘稿',
    title: '绘制封面画面',
    detail: '正在显影高清封面印样',
    srText: '正在生成封面…',
  },
  {
    id: 'saving',
    num: '03',
    shortLabel: '定稿',
    title: '裁切 2.35:1 印样',
    detail: '校准头条比例与 1:1 次条安全区',
    srText: '正在裁切并保存…',
  },
])

const STAGE_INDEX = new Map(COVER_STAGES.map((item, idx) => [item.id, idx]))
const FALLBACK_RUN_WINDOW_MS = 15 * 1000
const SUBMITTING_KEY = '__submitting__'

export function normalizeCoverJob(job, pending = null) {
  if (job && typeof job === 'object') {
    const stage = STAGE_INDEX.has(job.stage) ? job.stage : 'generating'
    const count = Math.max(1, Number(job.count) || 1)
    const index = Math.min(count, Math.max(1, Number(job.index) || 1))
    return {
      id: job.id || null,
      stage,
      count,
      index,
      remote: Boolean(job.remote),
      host: job.host || null,
      isSubmitting: false,
    }
  }
  if (pending === 'cover/generate') {
    return {
      id: null,
      stage: 'prompt',
      count: 1,
      index: 1,
      remote: false,
      host: null,
      isSubmitting: true,
    }
  }
  return null
}

export function findActiveCoverRun(runs, job, nowMs = Date.now()) {
  if (!Array.isArray(runs) || !runs.length || !job) return null
  if (job.id) {
    return runs.find(item => item?.id === job.id) ?? null
  }
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const candidate = runs[i]
    if (candidate?.status !== 'running') continue
    const createdAtMs = candidate.createdAt ? Date.parse(candidate.createdAt) : NaN
    if (!Number.isFinite(createdAtMs)) continue
    if (Math.abs(nowMs - createdAtMs) > FALLBACK_RUN_WINDOW_MS) continue
    if (job.stage === 'prompt' && Array.isArray(candidate.images) && candidate.images.length > 0) continue
    return candidate
  }
  return null
}

export function resolveLocalElapsedOrigin(jobId, active, nowMs, seenMap) {
  if (!active) {
    seenMap.delete(SUBMITTING_KEY)
    return null
  }
  const key = jobId || SUBMITTING_KEY
  if (seenMap.has(key)) return seenMap.get(key)
  if (jobId && seenMap.has(SUBMITTING_KEY)) {
    const carried = seenMap.get(SUBMITTING_KEY)
    seenMap.delete(SUBMITTING_KEY)
    seenMap.set(jobId, carried)
    return carried
  }
  if (seenMap.size >= 16) {
    const oldestKey = seenMap.keys().next().value
    if (oldestKey !== undefined) seenMap.delete(oldestKey)
  }
  seenMap.set(key, nowMs)
  return nowMs
}

export function formatElapsed(elapsedMs) {
  const safe = Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.floor(elapsedMs / 1000) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function computeCoverProgressPercent(stage, index, count) {
  const safeCount = Math.max(1, Number(count) || 1)
  const safeIndex = Math.min(safeCount, Math.max(1, Number(index) || 1))
  if (stage === 'prompt') return 18
  if (stage === 'generating') {
    const ratio = (safeIndex - 1 + 0.45) / safeCount
    return Math.round(34 + ratio * 48)
  }
  if (stage === 'saving') {
    const ratio = safeIndex / safeCount
    return Math.round(84 + ratio * 12)
  }
  return 24
}

export function resolveCoverProgress(job, options = {}) {
  const normalized = normalizeCoverJob(job, options.pending)
  if (!normalized) return null

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const activeRun = findActiveCoverRun(options.runs, normalized, nowMs)
  const activeStageIndex = STAGE_INDEX.get(normalized.stage) ?? 1
  const currentStage = COVER_STAGES[activeStageIndex]

  const steps = COVER_STAGES.map((stage, idx) => ({
    ...stage,
    state: idx < activeStageIndex ? 'done' : idx === activeStageIndex ? 'active' : 'pending',
  }))

  const styleLabel = activeRun?.style || activeRun?.styleName
    ? resolveCoverStyleName(activeRun.style, options.coverStyles, activeRun.styleName)
    : ''

  const specTags = []
  if (activeRun?.resolution) specTags.push(String(activeRun.resolution).toUpperCase())
  if (activeRun?.format) specTags.push(String(activeRun.format).toUpperCase())
  if (normalized.remote) specTags.push(normalized.host ? `远程 · ${normalized.host}` : '远程任务')

  const completedImages = Array.isArray(activeRun?.images) ? activeRun.images.length : 0
  const frames = normalized.count > 1
    ? Array.from({ length: normalized.count }, (_, idx) => {
        const number = idx + 1
        let state = 'pending'
        if (number <= completedImages || (normalized.stage !== 'prompt' && number < normalized.index)) {
          state = 'done'
        } else if (normalized.stage !== 'prompt' && number === normalized.index) {
          state = 'active'
        }
        return { number, state }
      })
    : []

  const parsedCreatedAt = activeRun?.createdAt ? Date.parse(activeRun.createdAt) : NaN
  const startedAtMs = Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : null

  const batchSuffix = normalized.stage !== 'prompt' && normalized.count > 1
    ? `（${normalized.index}/${normalized.count}）`
    : ''
  const statusLine = `${currentStage.srText}${batchSuffix}`

  const detail = normalized.stage === 'generating' && normalized.count > 1
    ? `正在显影第 ${normalized.index} / ${normalized.count} 张印样`
    : currentStage.detail

  return {
    job: normalized,
    activeRun,
    currentStage,
    stageNumber: currentStage.num,
    totalStages: String(COVER_STAGES.length).padStart(2, '0'),
    steps,
    frames,
    percent: computeCoverProgressPercent(normalized.stage, normalized.index, normalized.count),
    styleLabel,
    specTags,
    startedAtMs,
    statusLine,
    detail,
  }
}

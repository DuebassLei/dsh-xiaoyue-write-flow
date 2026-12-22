import { formatModelErrorMessage } from '../src/model-error.js'
import { isImagePage } from '../src/newspic-model.js'

export const KIND_LABELS = { cover: '封面', list: '清单', steps: '步骤', compare: '对比', quote: '引言', data: '数据', end: '收尾' }
const DEFAULT_KIND = '正文'
const INTERRUPTED_MSG = '策划被中断（应用重启了）'

export function formatElapsed(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function plannerSummary(input = {}, templateName = '') {
  const refs = Array.isArray(input?.refs) ? input.refs : []
  const raw = String(input?.prompt ?? '').replace(/@/g, '').trim()
  const quote = raw
    ? (raw.length > 80 ? `${raw.slice(0, 80)}…` : raw)
    : `根据 ${refs.length} 份素材策划`
  const n = input?.pageCount
  const chips = [
    templateName || '自动风格',
    Number.isInteger(n) ? `${n} 页` : '页数 AI 决定',
    ...(input?.useBrand !== false && input?.brandId ? ['末页署名'] : []),
    ...(refs.length ? [`${refs.length} 份素材`] : []),
  ]
  return { quote, chips }
}

function parsePayload(run) {
  const p = run?.payload
  if (!p) return null
  if (typeof p === 'string') {
    try { return JSON.parse(p) } catch { return null }
  }
  return p
}

function blankCount(input) {
  const n = input?.pageCount
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 4
}

function stageOf(work, job, local) {
  if (local === 'done') return 'done'
  if (local === 'cancelled') return 'cancelled'
  if (job) {
    // 策划中被取消不是失败：画面随即交回输入框或大纲（见 heldPlanExit）
    if (job.phase === 'planning') return job.status === 'running' || job.status === 'cancelled' ? 'plan' : 'planfail'
    if (job.status === 'running') return 'draw'
    if (job.status === 'completed') return 'done'
    if (job.status === 'cancelled') return 'cancelled'
    return 'fail'
  }
  return work?.status === 'error' ? 'fail' : 'plan'
}

// 接住的生成中画面遇到策划阶段结局：大纲已写就回大纲页（「重新策划」会 409），取消且无大纲回输入框
export function heldPlanExit(work) {
  const job = work?.jobs?.active
  if (job?.phase !== 'planning' || job.status === 'running') return null
  if (work?.outline?.pages?.length) return 'outline'
  return job.status === 'cancelled' ? 'composer' : null
}

export function generatingView({ work, runs = [], nowMs = Date.now(), local = null, templateName = '' } = {}) {
  const job = work?.jobs?.active || null
  const stage = stageOf(work, job, local)
  const planner = plannerSummary(work?.input || {}, templateName)

  // 服务端写的是 ISO 字符串，测试里也有毫秒数：统一成毫秒
  const ms = v => (v == null ? null : typeof v === 'number' ? v : Date.parse(v))
  const end = job && job.status !== 'running'
    ? (ms(job.finishedAt ?? job.cancelledAt ?? job.interruptedAt) ?? nowMs)
    : nowMs
  const begin = job ? ms(job.planStartedAt ?? job.startedAt) : null
  const elapsedSec = begin == null || Number.isNaN(begin) ? 0 : Math.max(0, Math.floor((end - begin) / 1000))

  const base = { stage, elapsedSec, planner, error: null }

  if (stage === 'plan' || stage === 'planfail') {
    const slots = Array.from({ length: blankCount(work?.input) }, (_, i) => ({
      key: `blank-${i}`, no: i + 1, kindLabel: '', heading: '', state: 'blank', pageId: null, card: null, error: null,
    }))
    const error = stage === 'planfail'
      ? (job?.status === 'interrupted' ? INTERRUPTED_MSG : (formatModelErrorMessage(job?.error) || null))
      : null
    return { ...base, slots, doneCount: 0, total: slots.length, failedCount: 0, error }
  }

  const runList = Array.isArray(runs) ? runs : []
  const runId = job?.runId || work?.activeRunId
  const run = runList.find(r => r?.id === runId) || null
  const pages = run?.outlineSnapshot?.pages || work?.outline?.pages || []
  const cards = parsePayload(run)?.cards
  const cardOf = id => (Array.isArray(cards) ? cards.find(c => c?.id === id && c.html) : null) || null
  const jobPages = job?.pages || {}
  const running = job?.status === 'running' && !local
  let drawing = 0

  const slots = pages.map((page, i) => {
    const id = page.id
    const card = cardOf(id)
    const rec = jobPages[id]
    let state
    if (stage === 'done' || isImagePage(page)) state = 'done'
    else if (!job) state = card ? 'done' : 'failed'
    else if (rec?.state === 'ready') state = 'done'
    else if (rec?.state === 'failed') state = 'failed'
    else if (running) state = drawing++ < 2 ? 'drawing' : 'queued'
    else state = stage === 'cancelled' ? 'queued' : 'failed'
    return {
      key: id || `page-${i}`, no: i + 1, kindLabel: KIND_LABELS[page.kind] || DEFAULT_KIND,
      heading: page.heading || page.title || '', state, pageId: id, card, error: formatModelErrorMessage(rec?.error) || null,
    }
  })
  return {
    ...base,
    slots,
    doneCount: slots.filter(s => s.state === 'done').length,
    total: slots.length,
    failedCount: slots.filter(s => s.state === 'failed').length,
  }
}

// src/newspic-generate.js
// 「直接生成」：立即返回策划中任务，策划与出图由同一个后台流程包办（同一租约、同一任务 id）。
import { acquireJobLeaseSync } from './job-lease.js'
import { failRenderJob, NEWSPIC_JOB_SCOPE, startRenderJob } from './newspic-jobs.js'
import { planWorkOutline, prepareOutlineChannels } from './newspic-plan.js'

const bad = (message, status = 400) => Object.assign(new Error(message), { status })

// 策划中的租约：取消后立即放掉，不等模型返回，用户马上能再生成
const planningLeases = new Map() // workId -> { jobId, lease }

export function releaseCancelledPlanning(workId, jobId) {
  const entry = planningLeases.get(workId)
  if (!entry || entry.jobId !== jobId) return
  planningLeases.delete(workId)
  entry.lease.release()
}

export async function startGenerateJob({
  root,
  newspicStore,
  workId,
  expectedRev,
  requestId = null,
  callPlanner,
  renderPage,
  freezeChoices = null,
  hydrateInput = null,
  sourceText = '',
  concurrency = 2,
  host = 'dsh',
  ownerId = null,
  now = () => new Date().toISOString(),
} = {}) {
  // 双击幂等：同一请求已在跑则复用，不同请求拒绝
  const existingRunning = async () => {
    const job = await newspicStore.readJob(workId)
    if (job?.status !== 'running') return null
    if (requestId && job.requestId === requestId) {
      return { jobId: job.id, work: await newspicStore.get(workId), settled: Promise.resolve() }
    }
    throw bad('这件作品正在生成', 409)
  }
  const reused = await existingRunning()
  if (reused) return reused

  const work = await newspicStore.get(workId)
  if (work.status !== 'draft' || work.outline?.pages?.length || work.activeRunId || work.runSummaries?.length) {
    throw bad('这件作品已策划过，请从大纲或画布继续', 409)
  }
  await prepareOutlineChannels({ work, hydrateInput, sourceText })
  // 冻结只算一次：报错直接抛给请求，后台策划复用同一份结果
  const frozen = typeof freezeChoices === 'function' ? await freezeChoices(work) : null

  let lease
  try {
    lease = acquireJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE, {
      ownerId,
      host,
      label: '策划并生成贴图',
      kind: NEWSPIC_JOB_SCOPE,
    })
  } catch (err) {
    const again = await existingRunning().catch(() => null)
    if (again) return again
    throw err
  }

  const jobId = lease.lease.jobId
  const startedAt = now()
  const pageCount = Number(work.input?.pageCount)
  try {
    await newspicStore.updateJob(workId, () => ({
      id: jobId,
      workId,
      phase: 'planning',
      status: 'running',
      cancelled: false,
      runId: null,
      targetPageIds: null,
      pages: {},
      completedPages: 0,
      totalPages: Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= 20 ? pageCount : 0,
      requestId,
      startedAt,
    }))
  } catch (err) {
    lease.release()
    throw err
  }

  const finishPlanning = patch => newspicStore.updateJob(workId, job => (
    job && job.id === jobId && job.status === 'running' ? { ...job, ...patch, finishedAt: now() } : null
  )).catch(() => {})

  planningLeases.set(workId, { jobId, lease })
  const settled = (async () => {
    try {
      try {
        await planWorkOutline({
          newspicStore,
          workId,
          expectedRev,
          mode: 'direct',
          requestId,
          callPlanner,
          freezeChoices: frozen ? async () => frozen : null,
          hydrateInput,
          sourceText,
          // 被取消或已被新任务取代（取消后租约已放，用户可能马上又点了生成）都算中止，旧策划不得写大纲
          shouldAbort: async () => {
            const job = await newspicStore.readJob(workId)
            return !job || job.id !== jobId || job.cancelled === true
          },
          now: now(),
        })
      } catch (err) {
        if (err?.code === 'NEWSPIC_PLAN_ABORTED') {
          await newspicStore.updateJob(workId, job => (
            job && job.id === jobId ? { ...job, status: 'cancelled', finishedAt: now() } : null
          )).catch(() => {})
        } else {
          await finishPlanning({
            status: 'failed',
            error: err?.code === 'NEWSPIC_REV_CONFLICT' ? '这件作品在别处被改动了，请重新生成' : (err?.message || '策划失败'),
          })
        }
        return
      }
      try {
        await startRenderJob({
          root,
          newspicStore,
          workId,
          renderPage,
          concurrency,
          host,
          ownerId,
          lease,
          planStartedAt: startedAt,
          background: false,
        })
      } catch (err) {
        await failRenderJob({ newspicStore, workId, jobId, err, now })
      }
    } finally {
      if (planningLeases.get(workId)?.jobId === jobId) planningLeases.delete(workId)
      lease.release()
    }
  })()

  return { jobId, work: await newspicStore.get(workId), settled }
}

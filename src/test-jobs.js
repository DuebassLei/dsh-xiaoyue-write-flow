export function publicTestJob(job) {
  if (!job) return null
  return {
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

export function createTestJobStore(ttlMs, maxHistory) {
  const map = new WeakMap()
  const registry = store => {
    if (!map.has(store)) map.set(store, { jobs: new Map(), latestId: null })
    return map.get(store)
  }
  const prune = (store, nowMs = Date.now()) => {
    const reg = map.get(store)
    if (!reg) return 0
    let removed = 0
    const finished = []
    for (const [id, job] of reg.jobs) {
      if (job.status === 'running') continue
      if (job.finishedAt && nowMs - job.finishedAt > ttlMs) {
        reg.jobs.delete(id)
        if (reg.latestId === id) reg.latestId = null
        removed++
      } else {
        finished.push(job)
      }
    }
    if (finished.length > maxHistory) {
      finished.sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0))
      const excess = finished.length - maxHistory
      for (let i = 0; i < excess; i++) {
        const target = finished[i]
        reg.jobs.delete(target.jobId)
        if (reg.latestId === target.jobId) reg.latestId = null
        removed++
      }
    }
    return removed
  }
  const findRunning = (store, { prune: shouldPrune = true } = {}) => {
    if (shouldPrune) prune(store)
    for (const job of registry(store).jobs.values()) {
      if (job.status === 'running') return job
    }
    return null
  }
  const activeSummary = store => {
    prune(store)
    const running = findRunning(store, { prune: false })
    if (running) return publicTestJob(running)
    const reg = registry(store)
    const latest = reg.latestId ? reg.jobs.get(reg.latestId) : null
    return latest && !latest.consumed && latest.status === 'succeeded' ? publicTestJob(latest) : null
  }
  const markConsumed = (store, draftToken) => {
    if (!draftToken) return
    const reg = map.get(store)
    if (!reg) return
    for (const job of reg.jobs.values()) {
      if (job.result?.draftToken === draftToken) job.consumed = true
    }
  }
  return { registry, prune, findRunning, activeSummary, markConsumed }
}

export const COVER_STYLE_TEST_JOB_TTL_MS = 30 * 60 * 1000

export const MAX_COVER_STYLE_TEST_JOB_HISTORY = 20

export const INLINE_STYLE_TEST_JOB_TTL_MS = 30 * 60 * 1000

export const MAX_INLINE_STYLE_TEST_JOB_HISTORY = 20

export const coverTestStore = createTestJobStore(COVER_STYLE_TEST_JOB_TTL_MS, MAX_COVER_STYLE_TEST_JOB_HISTORY)

export const inlineTestStore = createTestJobStore(INLINE_STYLE_TEST_JOB_TTL_MS, MAX_INLINE_STYLE_TEST_JOB_HISTORY)

export const testJobRegistry = store => coverTestStore.registry(store)

export const pruneCoverStyleTestJobs = (store, nowMs = Date.now()) => coverTestStore.prune(store, nowMs)

export const findRunningTestJob = (store, opts) => coverTestStore.findRunning(store, opts)

export const activeTestJobForSummary = store => coverTestStore.activeSummary(store)

export const inlineTestJobRegistry = store => inlineTestStore.registry(store)

export const pruneInlineStyleTestJobs = (store, nowMs = Date.now()) => inlineTestStore.prune(store, nowMs)

export const findRunningInlineTestJob = (store, opts) => inlineTestStore.findRunning(store, opts)

export const activeInlineTestJobForSummary = store => inlineTestStore.activeSummary(store)

export function withCoverStylePreviewUrl(style) {
  if (!style || style.source !== 'custom') return style
  return {
    ...style,
    previewUrl: style.previewFile
      ? `dsh-xiaoyue-write-flow/cover-styles/preview?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
  }
}

export function withInlineStylePreviewUrl(style) {
  if (!style || style.source !== 'custom') return style
  return {
    ...style,
    previewUrl: style.previewFile
      ? `dsh-xiaoyue-write-flow/inline-styles/preview?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
    styleReferenceUrl: style.styleReferenceFile || style.hasStyleReference
      ? `dsh-xiaoyue-write-flow/inline-styles/style-ref?${new URLSearchParams({ id: style.id, v: style.updatedAt || '1' })}`
      : null,
  }
}

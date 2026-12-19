import { busyLeaseMessage, readActiveJobLeaseSync } from './job-lease.js'
import { COLLAB_XHS_JOB_TTL_MS, coverJobMap, diagramJobMap, imageJobMap, xhsJobMap } from './job-stores.js'

export function activeCoverJob(store, articleId, ownerId = null) {
  const local = coverJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'cover', ownerId)
  if (!remote) return null
  return { id: remote.jobId, stage: 'generating', count: 1, index: 1, remote: true, host: remote.host }
}

export function activeDiagramJob(store, articleId, ownerId = null) {
  const local = diagramJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'diagram', ownerId)
  if (!remote) return null
  return { kind: remote.kind || 'generate', stage: 'generating', diagramId: remote.jobId, remote: true, host: remote.host }
}

export function activeImageJob(store, articleId, ownerId = null) {
  const local = imageJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'image', ownerId)
  if (!remote) return null
  return { total: 1, done: 0, remote: true, host: remote.host }
}

export function activeCollabXhsJob(article) {
  const job = article?.xhsCollabJob
  if (!job || typeof job !== 'object') return null
  const updatedAt = Number(job.updatedAt) || 0
  if (!updatedAt || Date.now() - updatedAt > COLLAB_XHS_JOB_TTL_MS) return null
  return {
    stage: job.stage || 'designing',
    runId: job.runId || '',
    totalCards: Number(job.totalCards) || 0,
    completedCards: Array.isArray(job.completedCards) ? job.completedCards : [],
    activeCardIndex: Number.isInteger(job.activeCardIndex) ? job.activeCardIndex : 0,
    activeCardIndices: Array.isArray(job.activeCardIndices) ? job.activeCardIndices : [],
    message: String(job.message || ''),
    collab: true,
  }
}

export function activeXhsJob(store, articleId, ownerId = null) {
  const local = xhsJobMap(store).get(articleId)
  if (local) return local
  const remote = readActiveJobLeaseSync(store?.root, articleId, 'xhs', ownerId)
  if (!remote) return null
  return { stage: 'planning', totalCards: 0, completedCards: [], activeCardIndex: 0, message: busyLeaseMessage(remote, '小红书图文生成'), remote: true, host: remote.host }
}

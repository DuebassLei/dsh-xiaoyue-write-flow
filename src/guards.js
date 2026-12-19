import { busyLeaseMessage } from './job-lease.js'
import { scheduleTime as parseScheduleTime } from './schedule-time.js'
import { findMpAccount, settingsWithMpAccount } from './settings.js'
import { activeCoverJob, activeDiagramJob, activeImageJob } from './active-jobs.js'

export function mpAccountSettings(settings, accountId = '') {
  const key = typeof accountId === 'string' ? accountId.trim() : ''
  const account = findMpAccount(settings, key)
  if (key && !account) {
    throw Object.assign(new Error('找不到所选的公众号账号，请到「设置 → 公众号凭证」重新选择。'), { status: 400 })
  }
  return {
    settings: account ? settingsWithMpAccount(settings, account.id) : settings,
    account: account ?? null,
  }
}

export function mustFind(state, id, selection = null) {
  const targetId = id ?? (selection ? selection.get(state) : state.currentId)
  const article = state.articles.find(a => a.id === targetId)
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  return article
}

export function mustBlock(article, id) {
  const block = article.blocks.find(b => b.id === id)
  if (!block) throw Object.assign(new Error('这一段已经不在了'), { status: 404 })
  return block
}

export function notBusy(pipeline, id) {
  const job = pipeline.job(id)
  if (job) {
    if (job.remote) throw Object.assign(new Error(busyLeaseMessage(job, job.label || '后台任务')), { status: 409, code: 'CROSS_HOST_JOB_BUSY' })
    throw Object.assign(new Error('这篇文章还有任务在跑，等它结束再试。'), { status: 409 })
  }
}

export function scheduleTime(value) {
  try {
    return parseScheduleTime(value)
  } catch {
    throw Object.assign(new Error('请选择有效的发布时间。'), { status: 400 })
  }
}

export function mustActive(article, message) {
  if (article.archivedAt) throw Object.assign(new Error(message), { status: 409 })
}

export function mustArchived(article, message) {
  if (!article.archivedAt) throw Object.assign(new Error(message), { status: 409 })
}

export function importConflict(message) {
  return Object.assign(new Error(message), { status: 409 })
}

export function assertCanReimport(deps, article) {
  mustActive(article, '归档稿件不能重新导入，请先恢复。')
  if (article.publishedAt) throw importConflict('已发布稿件不能覆盖正文。')
  notBusy(deps.pipeline, article.id)
  if (activeCoverJob(deps.store, article.id, deps.ownerId) || activeImageJob(deps.store, article.id, deps.ownerId) || activeDiagramJob(deps.store, article.id, deps.ownerId)) {
    throw importConflict('请等封面生成、图片转存或插图任务完成后再重新导入。')
  }
}

export function mustPastPublication(at) {
  if (new Date(at).getTime() > Date.now()) {
    throw Object.assign(new Error('实际发表时间不能晚于现在。'), { status: 400 })
  }
}

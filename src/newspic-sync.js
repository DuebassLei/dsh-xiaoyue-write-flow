// 独立贴图作品备份与云端同步辅助（严格零 node: 导入，供 Chrome、DSH、Antigravity 共用）。
import { copyWork } from './newspic-model.js'

export const WORK_FILE_RE = /^newspic\/works\/([A-Za-z0-9_-]{1,64})\/work\.json$/
export const WORK_RUN_FILE_RE = /^newspic\/works\/([A-Za-z0-9_-]{1,64})\/runs\/([A-Za-z0-9_-]{1,80})\.json$/
export const NEWSPIC_ASSET_FILE_RE = /^newspic\/assets\/([a-f0-9]{64})$/
export const NEWSPIC_BRAND_FILE_RE = /^newspic\/brands\.json$/
export const NEWSPIC_CACHE_RE = /^\.newspic-cache(?:\/|$)/

export const isWorkFile = path => typeof path === 'string' && WORK_FILE_RE.test(path)
export const isWorkRunFile = path => typeof path === 'string' && WORK_RUN_FILE_RE.test(path)
export const isNewspicAssetFile = path => typeof path === 'string' && NEWSPIC_ASSET_FILE_RE.test(path)
export const isNewspicBrandFile = path => typeof path === 'string' && NEWSPIC_BRAND_FILE_RE.test(path)
export const isNewspicCachePath = path => typeof path === 'string' && NEWSPIC_CACHE_RE.test(path)

export function extractWorkIdFromPath(path) {
  if (typeof path !== 'string') return null
  const workMatch = WORK_FILE_RE.exec(path)
  if (workMatch) return workMatch[1]
  const runMatch = WORK_RUN_FILE_RE.exec(path)
  if (runMatch) return runMatch[1]
  return null
}

/**
 * 为双端冲突的本机独立作品构建全新副本（新 workId/runId）。
 * 远端保留下来的回执归远端作品；只在本机存在的推送回执、排期与发布记录属于本机这份内容，
 * 按新 runId 重映射后随副本保留，避免冲突解决静默丢失 mediaId 导致重复推送与复盘漏记。
 */
export function buildConflictWorkCopy({
  localWork,
  localRuns = [],
  remoteWork = null,
  newWorkId,
  newRunId,
  titleSuffix = '（冲突副本）',
  now = new Date().toISOString(),
} = {}) {
  const baseTitle = String(localWork?.title ?? '').trim() || '未命名贴图'
  const title = baseTitle.endsWith(titleSuffix) ? baseTitle : `${baseTitle}${titleSuffix}`
  const { work, runs } = copyWork(localWork, {
    runs: localRuns,
    newWorkId,
    newRunId,
    now,
    title,
  })
  const runIdMap = new Map(localRuns.map((run, i) => [run?.id, runs[i]?.id]))
  const remoteMediaIds = new Set(
    Object.values(remoteWork?.deliveries ?? {}).map(d => d?.mediaId).filter(Boolean),
  )
  const remotePublicationIds = new Set((remoteWork?.publications ?? []).map(p => p?.id).filter(Boolean))
  const remoteScheduleKeys = new Set(Object.keys(remoteWork?.schedules ?? {}))

  const keptRunIds = new Set()
  for (const delivery of Object.values(localWork?.deliveries ?? {})) {
    const runId = runIdMap.get(delivery?.runId)
    if (!delivery?.mediaId || !runId || !delivery.appId || remoteMediaIds.has(delivery.mediaId)) continue
    work.deliveries[JSON.stringify([work.id, runId, String(delivery.appId).trim()])] = {
      ...structuredClone(delivery),
      workId: work.id,
      runId,
    }
    keptRunIds.add(runId)
  }
  for (const pub of localWork?.publications ?? []) {
    const runId = runIdMap.get(pub?.runId)
    if (!pub?.id || !runId || remotePublicationIds.has(pub.id)) continue
    work.publications.push({ ...structuredClone(pub), workId: work.id, runId })
  }
  for (const [key, row] of Object.entries(localWork?.schedules ?? {})) {
    const runId = runIdMap.get(row?.runId)
    if (!runId || !row?.appId || remoteScheduleKeys.has(key)) continue
    work.schedules[`work:${work.id}:${runId}:${String(row.appId).trim()}`] = { ...structuredClone(row), workId: work.id, runId }
  }
  // 增量复用依赖版本上的单卡回执：仅为保留了推送回执的版本恢复
  runs.forEach((run, i) => {
    if (keptRunIds.has(run.id) && localRuns[i]?.wechatNewspic) run.wechatNewspic = structuredClone(localRuns[i].wechatNewspic)
  })

  const files = [
    { relPath: `newspic/works/${work.id}/work.json`, value: work },
    ...runs.map(run => ({ relPath: `newspic/works/${work.id}/runs/${run.id}.json`, value: run })),
  ]
  return { work, runs, files }
}

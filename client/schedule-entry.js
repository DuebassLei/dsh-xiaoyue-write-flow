// 排期页里的贴图作品条目（entryType: 'newspic'）走作品接口；文章条目返回 null，照旧走文章接口。
const WORK_PATHS = {
  reschedule: 'newspic/schedule/set',
  unschedule: 'newspic/schedule/clear',
  publish: 'newspic/publish',
}

export const isWorkEntry = entry => entry?.entryType === 'newspic'

export function workScheduleRequest(kind, entry, extra = {}) {
  if (!isWorkEntry(entry)) return null
  return {
    path: WORK_PATHS[kind],
    body: { workId: entry.workId, expectedRev: entry.rev, runId: entry.runId, appId: entry.appId, ...extra },
  }
}

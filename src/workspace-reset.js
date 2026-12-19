import { createDiskVfs } from './backup-disk.js'
import { resetReviewCache } from './article-review.js'
import { getPrepStore } from './prep-view.js'
import { coverJobs, deriveJobs, diagramJobs, draftJobs, imageJobs, newspicJobs, xhsJobs } from './job-stores.js'

export const diskVfsMap = new WeakMap()

export const getDiskVfs = store => {
  let vfs = diskVfsMap.get(store)
  if (!vfs) {
    vfs = createDiskVfs(store.root)
    diskVfsMap.set(store, vfs)
  }
  return vfs
}

export function resetWorkspaceStores(deps) {
  const prepStore = getPrepStore(deps)
  for (const target of [deps.store, prepStore, deps.insightsStore].filter(Boolean)) {
    if (typeof target.reset === 'function') target.reset()
    else target.cache = null
  }
  for (const table of [imageJobs, coverJobs, diagramJobs, deriveJobs, xhsJobs, draftJobs, newspicJobs]) {
    table.delete(deps.store)
  }
  resetReviewCache(deps.store)
  deps.legacyLessons?.reset()
}

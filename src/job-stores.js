import { JsonStore } from './store.js'

export const imageJobs = new WeakMap()

export const coverJobs = new WeakMap()

export const diagramJobs = new WeakMap()

export const deriveJobs = new WeakMap()

export const xhsJobs = new WeakMap()

export const draftJobs = new WeakMap()

export const newspicJobs = new WeakMap()

export const wechatMediaCaches = new WeakMap()

export const newspicStores = new WeakMap()

export const DRAFT_JOB_TTL_MS = 15 * 60 * 1000

export const MAX_WECHAT_MEDIA_CACHE = 600

export function wechatMediaCacheStore(store) {
  if (!wechatMediaCaches.has(store)) {
    wechatMediaCaches.set(store, new JsonStore(store.root, {
      file: 'wechat-media-cache.json',
      empty: { entries: {} },
    }))
  }
  return wechatMediaCaches.get(store)
}

export function deriveJobSet(store) {
  if (!deriveJobs.has(store)) deriveJobs.set(store, new Set())
  return deriveJobs.get(store)
}

export function hasDeriveJob(store, articleId) {
  const prefix = `${articleId}:`
  for (const key of deriveJobSet(store)) {
    if (key.startsWith(prefix)) return true
  }
  return false
}

export function xhsJobMap(store) {
  if (!xhsJobs.has(store)) xhsJobs.set(store, new Map())
  return xhsJobs.get(store)
}

export function coverJobMap(store) {
  if (!coverJobs.has(store)) coverJobs.set(store, new Map())
  return coverJobs.get(store)
}

export function draftJobMap(store) {
  if (!draftJobs.has(store)) draftJobs.set(store, new Map())
  return draftJobs.get(store)
}

export function newspicJobMap(store) {
  if (!newspicJobs.has(store)) newspicJobs.set(store, new Map())
  return newspicJobs.get(store)
}

export const COLLAB_XHS_JOB_TTL_MS = 6 * 60 * 1000

export function diagramJobMap(store) {
  if (!diagramJobs.has(store)) diagramJobs.set(store, new Map())
  return diagramJobs.get(store)
}

export function imageJobMap(store) {
  if (!imageJobs.has(store)) imageJobs.set(store, new Map())
  return imageJobs.get(store)
}

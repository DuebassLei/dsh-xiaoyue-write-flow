// 独立贴图多账号推送回执、独立排期与正式发布快照（草稿/排期/发布三态严格分离）。
import { scheduleTime } from './schedule-time.js'

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function targetKey(workId, runId, appId) {
  if (![workId, runId, appId].every(v => typeof v === 'string' && v.trim())) {
    throw bad('推送目标不完整，需要作品 ID、版本 ID 与公众号 AppID', 400)
  }
  return JSON.stringify([workId.trim(), runId.trim(), appId.trim()])
}

export function scheduleKey(workId, runId, appId) {
  if (![workId, runId, appId].every(v => typeof v === 'string' && v.trim())) {
    throw bad('排期目标不完整', 400)
  }
  return `work:${workId.trim()}:${runId.trim()}:${appId.trim()}`
}

export const publishState = row => (
  row?.publishedAt ? 'published' : row?.mediaId ? 'draft' : 'unsubmitted'
)

/**
 * 按 (workId, runId, appId) 规划本次推送是原地更新还是新建草稿，以及哪些单卡需上传。
 * 规则：
 * - 已正式发布过的 (runId, appId) 默认走新草稿，不覆盖原历史回执；
 * - 无法确认旧账号（legacy）时禁止原地更新；
 * - 仅对比同账号历史卡片指纹，绝不跨账号复用 mediaId；
 * - 纯文案变动时 uploadPageIds 为空（零重传）。
 */
export function planWorkAccountPush({
  work,
  runId,
  appId,
  cardHashes = {},
  contentHash = '',
  forceNew = false,
} = {}) {
  const key = targetKey(work?.id, runId, appId)
  const existing = work?.deliveries?.[key] ?? null
  const alreadyPublished = (work?.publications ?? []).some(
    pub => pub?.runId === runId && pub?.appId === appId.trim(),
  )
  const canUpdate = Boolean(
    !forceNew
    && !alreadyPublished
    && existing?.mediaId
    && !existing.legacy
    && existing.appId === appId.trim(),
  )

  const prevCards = canUpdate ? (existing.cardReceipts ?? {}) : {}
  const pageIds = Object.keys(cardHashes)
  const uploadPageIds = []
  const reusedReceipts = {}

  for (const pageId of pageIds) {
    const hash = cardHashes[pageId]
    const prev = prevCards[pageId]
    if (canUpdate && prev?.mediaId && prev.hash === hash) {
      reusedReceipts[pageId] = prev
    } else {
      uploadPageIds.push(pageId)
    }
  }

  const contentChanged = !canUpdate || existing?.contentHash !== contentHash
  return {
    key,
    mode: canUpdate ? 'update' : 'create',
    existingMediaId: canUpdate ? existing.mediaId : null,
    uploadPageIds,
    reusedReceipts,
    textOnly: canUpdate && uploadPageIds.length === 0,
    needsSync: !canUpdate || uploadPageIds.length > 0 || contentChanged,
  }
}

export async function recordWorkDelivery({
  newspicStore,
  workId,
  expectedRev,
  allowUnchecked = false,
  runId,
  appId,
  mediaId = null,
  cardReceipts = null,
  contentHash = '',
  submittedSnapshot = null,
  status = 'succeeded',
  error = null,
  now = new Date().toISOString(),
} = {}) {
  const key = targetKey(workId, runId, appId)
  return newspicStore.save(workId, {
    expectedRev,
    allowUnchecked,
    mutate(draft) {
      draft.deliveries ||= {}
      const prev = draft.deliveries[key] ?? null
      if (status === 'succeeded') {
        draft.deliveries[key] = {
          workId,
          runId,
          appId: appId.trim(),
          mediaId,
          cardReceipts: cardReceipts ? structuredClone(cardReceipts) : (prev?.cardReceipts ?? {}),
          contentHash,
          submittedSnapshot: submittedSnapshot ? structuredClone(submittedSnapshot) : null,
          pushedAt: now,
          status: 'succeeded',
          lastError: null,
          legacy: false,
        }
      } else {
        // 失败或结果不明时保留上一份成功回执（mediaId 与 cardReceipts 不丢失）
        draft.deliveries[key] = {
          ...(prev ?? { workId, runId, appId: appId.trim(), mediaId: null, cardReceipts: {} }),
          // 显式传入时覆盖（如复用素材失效时清空逐卡回执）
          ...(cardReceipts ? { cardReceipts: structuredClone(cardReceipts) } : {}),
          lastAttemptAt: now,
          lastAttemptStatus: status,
          lastError: error || '推送失败',
        }
      }
    },
    now,
  })
}

export async function setWorkSchedule({
  newspicStore,
  workId,
  expectedRev,
  runId,
  appId,
  at,
  now = new Date().toISOString(),
} = {}) {
  const iso = scheduleTime(at)
  const key = scheduleKey(workId, runId, appId)
  return newspicStore.save(workId, {
    expectedRev,
    mutate(draft) {
      if (draft.archivedAt) throw bad('归档作品不能排期，请先恢复', 409)
      draft.schedules ||= {}
      draft.schedules[key] = {
        key,
        entryType: 'newspic',
        workId,
        runId,
        appId: appId.trim(),
        scheduledFor: iso,
        updatedAt: now,
      }
    },
    now,
  })
}

export async function clearWorkSchedule({
  newspicStore,
  workId,
  expectedRev,
  runId,
  appId,
  now = new Date().toISOString(),
} = {}) {
  const key = scheduleKey(workId, runId, appId)
  return newspicStore.save(workId, {
    expectedRev,
    mutate(draft) {
      if (draft.archivedAt) throw bad('归档作品不能修改排期，请先恢复', 409)
      if (draft.schedules) delete draft.schedules[key]
    },
    now,
  })
}

export async function markWorkPublished({
  newspicStore,
  workId,
  expectedRev,
  runId,
  appId,
  at = new Date().toISOString(),
  nowMs = Date.now(),
  now = new Date().toISOString(),
} = {}) {
  const iso = scheduleTime(at)
  if (Date.parse(iso) > nowMs + 60_000) {
    throw bad('发表时间不能晚于当前时间（未来时间请使用排期）', 400)
  }
  const run = await newspicStore.getRun(workId, runId)
  if (!run) throw bad(`找不到要标记发布的版本：${runId}`, 404)

  const sk = scheduleKey(workId, runId, appId)
  return newspicStore.save(workId, {
    expectedRev,
    mutate(draft) {
      if (draft.archivedAt) throw bad('归档作品不能标记发布，请先恢复', 409)
      draft.publications ||= []
      const snapshot = {
        title: run.payload?.title || draft.title || '未命名贴图',
        body: run.payload?.body || '',
        tags: Array.isArray(run.payload?.tags) ? [...run.payload.tags] : [],
        cardCount: run.payload?.cards?.length ?? 0,
        templateSnapshot: run.templateSnapshot ? structuredClone(run.templateSnapshot) : null,
        brandSnapshot: run.brandSnapshot ? structuredClone(run.brandSnapshot) : null,
      }
      draft.publications.push({
        id: `pub_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        workId,
        runId,
        appId: appId.trim(),
        publishedAt: iso,
        markedAt: now,
        snapshot,
      })
      if (draft.schedules?.[sk]) {
        draft.schedules[sk].publishedAt = iso
      }
    },
    now,
  })
}

export async function listAllWorkSchedules(newspicStore) {
  const items = await newspicStore.listAll({ includeArchived: false })
  const rows = []
  for (const item of items) {
    if (!item.scheduleCount && !item.publicationCount) continue
    const work = await newspicStore.get(item.id)
    for (const sched of Object.values(work.schedules ?? {})) {
      rows.push({
        // 排期页按 id 定位卡片、加锁、拖拽：用排期键，不能用作品 ID（会被当成文章 ID 调文章接口）
        id: sched.key,
        rev: work.rev,
        entryKey: sched.key,
        entryType: 'newspic',
        workId: work.id,
        runId: sched.runId,
        appId: sched.appId,
        title: work.title || item.title,
        scheduledFor: sched.scheduledFor,
        publishedAt: sched.publishedAt ?? null,
        archivedAt: work.archivedAt ?? null,
      })
    }
  }
  return rows
}

// 复盘绑定贴图用：没有作品存储或读取失败时按无贴图发表处理，不拖垮复盘本身
export async function workPublicationsOf(newspicStore) {
  return newspicStore ? listAllWorkPublications(newspicStore).catch(() => []) : []
}

export async function listAllWorkPublications(newspicStore) {
  const items = await newspicStore.listAll({ includeArchived: true })
  const pubs = []
  for (const item of items) {
    if (!item.publicationCount) continue
    const work = await newspicStore.get(item.id)
    for (const pub of work.publications ?? []) {
      pubs.push({
        ...pub,
        workId: work.id,
        title: pub.snapshot?.title || work.title || '未命名贴图',
      })
    }
  }
  return pubs
}

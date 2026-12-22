// 独立贴图作品领域模型（零 node: / DOM 依赖，供服务端、CLI、Chrome 与客户端共用）。
export const NEWSPIC_SCHEMA_VERSION = 1
export const WORK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

// 图片页：大纲页带 imagePage.hash，卡片是用户图，不走 AI 出图
export const isImagePage = page => Boolean(page?.imagePage?.hash)

export function isValidWorkId(id) {
  return typeof id === 'string' && WORK_ID_RE.test(id)
}

export const workKey = (workId, runId = '') => JSON.stringify([
  'newspic',
  String(workId ?? ''),
  String(runId ?? ''),
])

function normalizeSource(source) {
  if (!source || typeof source !== 'object') return null
  return structuredClone(source)
}

function normalizeInput(input) {
  const raw = input && typeof input === 'object' ? structuredClone(input) : {}
  return {
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    refs: Array.isArray(raw.refs) ? raw.refs : [],
    style: raw.style ?? 'auto',
    templateId: raw.templateId ?? null,
    templateRevision: raw.templateRevision ?? null,
    kit: raw.kit ?? null,
    pageCount: raw.pageCount ?? 'auto',
    aspectRatio: raw.aspectRatio ?? '3:4',
    brandId: raw.brandId ?? null,
    useBrand: raw.useBrand ?? true,
    ...raw,
  }
}

export function createWork({
  id,
  now = new Date().toISOString(),
  title = '',
  source = null,
  input = null,
  outline = null,
} = {}) {
  if (!isValidWorkId(id)) {
    throw Object.assign(new Error(`非法作品 ID：${id}`), { status: 400 })
  }
  const timestamp = typeof now === 'string' && now ? now : new Date().toISOString()
  return {
    schemaVersion: NEWSPIC_SCHEMA_VERSION,
    id,
    rev: 1,
    title: String(title ?? '').trim(),
    status: 'draft',
    source: normalizeSource(source),
    input: normalizeInput(input),
    outline: outline ? structuredClone(outline) : null,
    activeRunId: null,
    runSummaries: [],
    deliveries: {},
    schedules: {},
    publications: [],
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export function summarizeRun(run) {
  if (!run || typeof run !== 'object') return null
  const cards = Array.isArray(run.payload?.cards) ? run.payload.cards : []
  return {
    id: run.id,
    styleId: run.styleId ?? run.payload?.deckStyle ?? 'auto',
    styleLabel: run.styleLabel ?? '',
    title: run.payload?.title ?? run.title ?? '',
    cardCount: cards.length || Number(run.cardCount || 0),
    createdAt: run.createdAt ?? null,
    editedAt: run.editedAt ?? null,
    hasOutlineSnapshot: Boolean(run.outlineSnapshot),
    templateId: run.templateSnapshot?.templateId ?? run.templateId ?? null,
    brandId: run.brandSnapshot?.id ?? run.brandId ?? null,
  }
}

export function copyWork(sourceWork, {
  runs = [],
  newWorkId,
  newRunId,
  now = new Date().toISOString(),
  title,
} = {}) {
  if (!sourceWork || typeof sourceWork !== 'object') {
    throw Object.assign(new Error('缺少源作品'), { status: 400 })
  }
  if (!isValidWorkId(newWorkId)) {
    throw Object.assign(new Error(`非法新作品 ID：${newWorkId}`), { status: 400 })
  }
  const timestamp = typeof now === 'string' && now ? now : new Date().toISOString()
  const allocateRunId = typeof newRunId === 'function'
    ? newRunId
    : (oldId, index) => `${newWorkId}_r${index + 1}`

  const runIdMap = new Map()
  const clonedRuns = (Array.isArray(runs) ? runs : []).map((run, index) => {
    const nextRun = structuredClone(run)
    const nextId = allocateRunId(run.id, index)
    runIdMap.set(run.id, nextId)
    nextRun.id = nextId
    nextRun.workId = newWorkId
    delete nextRun.wechatNewspic
    delete nextRun.deliveries
    delete nextRun.publications
    return nextRun
  })

  const nextActiveRunId = sourceWork.activeRunId && runIdMap.has(sourceWork.activeRunId)
    ? runIdMap.get(sourceWork.activeRunId)
    : (clonedRuns.at(-1)?.id ?? null)

  const copiedTitle = title !== undefined
    ? String(title).trim()
    : (sourceWork.title ? `${sourceWork.title}（副本）` : '未命名贴图（副本）')

  const work = createWork({
    id: newWorkId,
    now: timestamp,
    title: copiedTitle,
    // 副本不是文章的迁移映射源，去掉迁移标记，避免副本改写原文章的旧图卡投影
    source: sourceWork.source && typeof sourceWork.source === 'object'
      ? Object.fromEntries(Object.entries(sourceWork.source).filter(([key]) => key !== 'migratedFromLegacy'))
      : sourceWork.source,
    input: sourceWork.input,
    outline: sourceWork.outline,
  })
  work.status = clonedRuns.length > 0 ? 'editing' : (work.outline ? 'awaiting-review' : 'draft')
  work.activeRunId = nextActiveRunId
  work.runSummaries = clonedRuns.map(summarizeRun).filter(Boolean)

  return { work, runs: clonedRuns }
}

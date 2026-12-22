// 独立贴图作品持久化存储：
// - newspic/works/<workId>/work.json       作品元数据、输入、大纲、活跃版本、任务与交付摘要
// - newspic/works/<workId>/runs/<runId>.json 重型图卡 HTML 与版本快照（按需加载）
// - newspic/index.json                     可重建的作品摘要与来源索引
// - .jobs/newspic-works/<workId>.json       本机渲染任务状态（不同步、不备份；读取时叠加进作品）
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readJsonSafe, writeJsonAtomic } from './fs-json.js'
import {
  NEWSPIC_SCHEMA_VERSION,
  copyWork,
  createWork,
  isValidWorkId,
  summarizeRun,
} from './newspic-model.js'
import { JsonStore, withFileLock } from './store.js'

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,80}$/
const INDEX_EMPTY = { schemaVersion: NEWSPIC_SCHEMA_VERSION, items: {}, sourceIndex: {}, legacyMap: {} }
// 旧文章 → 迁移作品的映射（作品删除后即墓碑）。index.json 可按作品目录重建，删掉的作品却没有目录可依，
// 所以映射另存一份只增不删的文件；index.legacyMap 继续保留，兼容老数据与云同步。
const LEGACY_MAP_EMPTY = { v: 1, entries: {} }
const plainEntries = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
const WORK_PATCH_ALLOWLIST = new Set([
  'title',
  'titleEdited',
  'status',
  'input',
  'outline',
  'outlineUndo',
  'coverPreview',
  'activeRunId',
  'archivedAt',
  'source',
])

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function generateId(prefix = 'nw') {
  const token = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return `${prefix}_${token}`
}

export function assertValidWorkId(workId) {
  if (!isValidWorkId(workId)) throw bad(`非法作品 ID：${workId}`, 400)
  return workId
}

export function assertValidRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) throw bad(`非法版本 ID：${runId}`, 400)
  return runId
}

export function assertSupportedSchema(work, workId = '') {
  if (!work || typeof work !== 'object' || Array.isArray(work)) {
    throw bad(`作品 ${workId} 数据格式无效`, 500)
  }
  if (work.schemaVersion !== NEWSPIC_SCHEMA_VERSION) {
    throw bad(`不支持的作品 schema 版本：${work.schemaVersion}`, 400)
  }
  return work
}

export function nextRev(work, expectedRev, { allowUnchecked = false } = {}) {
  if (!work || typeof work.rev !== 'number') {
    throw bad('作品缺少修订号', 500)
  }
  if (expectedRev === undefined || expectedRev === null) {
    if (!allowUnchecked) throw bad('缺少修订号（expectedRev），请刷新后重试', 400, { code: 'NEWSPIC_REV_REQUIRED' })
    return work.rev + 1
  }
  if (work.rev !== expectedRev) {
    throw bad('作品已被其他窗口更新，请刷新后重试', 409, {
      code: 'NEWSPIC_REV_CONFLICT',
      latest: summarizeWork(work),
    })
  }
  return work.rev + 1
}

export function summarizeWork(work) {
  if (!work || typeof work !== 'object') return null
  const runs = Array.isArray(work.runSummaries) ? work.runSummaries : []
  const activeSummary = runs.find(r => r.id === work.activeRunId) ?? runs.at(-1) ?? null
  return {
    id: work.id,
    rev: work.rev,
    title: work.title || activeSummary?.title || work.outline?.title || work.input?.prompt?.slice(0, 40) || '未命名贴图',
    status: work.status || 'draft',
    sourceKind: work.source?.kind ?? null,
    sourceId: work.source?.id ?? null,
    sourceTitle: work.source?.title ?? null,
    activeRunId: work.activeRunId ?? null,
    runCount: runs.length,
    hasOutline: Boolean(work.outline?.pages?.length),
    cardCount: activeSummary?.cardCount ?? work.outline?.pages?.length ?? 0,
    styleId: activeSummary?.styleId ?? work.input?.style ?? 'auto',
    styleLabel: activeSummary?.styleLabel ?? '',
    coverPreview: work.coverPreview ?? null,
    deliveryCount: Object.keys(work.deliveries ?? {}).length,
    scheduleCount: Object.keys(work.schedules ?? {}).length,
    publicationCount: Array.isArray(work.publications) ? work.publications.length : 0,
    archivedAt: work.archivedAt ?? null,
    createdAt: work.createdAt ?? null,
    updatedAt: work.updatedAt ?? null,
  }
}

// 生成中只由本机运行中的任务决定；work.json 里残留的 generating（旧版本写入、进程中断）按已有内容还原
function visibleStatus(status, job, { hasRuns, hasOutline }) {
  if (job?.status === 'running') return 'generating'
  if (status !== 'generating') return status
  return hasRuns ? 'editing' : (hasOutline ? 'awaiting-review' : 'draft')
}

// 本机任务状态叠加：running 的任务让作品对外呈现为生成中，其余状态以 work.json 为准
function overlayJob(work, job) {
  if (!work) return work
  return {
    ...work,
    status: visibleStatus(work.status, job, { hasRuns: Boolean(work.activeRunId || work.runSummaries?.length), hasOutline: Boolean(work.outline) }),
    jobs: job ? { active: job } : {},
  }
}

function overlayJobSummary(summary, job) {
  return {
    ...summary,
    status: visibleStatus(summary.status, job, { hasRuns: Boolean(summary.activeRunId || summary.runCount), hasOutline: Boolean(summary.hasOutline) }),
    jobStatus: job?.status ?? null,
    jobPhase: job?.phase ?? null,
    completedPages: Number(job?.completedPages ?? 0),
    totalPages: Number(job?.totalPages ?? 0),
  }
}

export class NewspicStore {
  constructor(root) {
    this.root = root
    this.baseDir = join(root, 'newspic')
    this.worksDir = join(this.baseDir, 'works')
    this.indexStore = new JsonStore(root, { file: 'newspic/index.json', empty: INDEX_EMPTY })
    this.legacyMapStore = new JsonStore(root, { file: 'newspic/legacy-map.json', empty: LEGACY_MAP_EMPTY })
    this.workStores = new Map()
    this.problems = []
  }

  reset() {
    this.indexStore.reset()
    for (const s of this.workStores.values()) s.reset()
    this.workStores.clear()
    this.problems = []
  }

  workDir(workId) {
    assertValidWorkId(workId)
    return join(this.worksDir, workId)
  }

  workFile(workId) {
    return join(this.workDir(workId), 'work.json')
  }

  workLockFile(workId) {
    assertValidWorkId(workId)
    return join(this.baseDir, '.locks', `${workId}.lock`)
  }

  jobsDir() {
    return join(this.root, '.jobs', 'newspic-works')
  }

  jobFile(workId) {
    assertValidWorkId(workId)
    return join(this.jobsDir(), `${workId}.json`)
  }

  async readJob(workId) {
    const res = await readJsonSafe(this.jobFile(workId))
    return res.status === 'ok' || res.status === 'backup' ? res.value : null
  }

  async listJobWorkIds() {
    const names = await readdir(this.jobsDir()).catch(err => (err.code === 'ENOENT' ? [] : Promise.reject(err)))
    return names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).filter(isValidWorkId)
  }

  // 锁内读写本机任务状态：fn(current) 返回新任务对象则落盘，返回假值则不写
  async updateJob(workId, fn) {
    return withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readJob(workId)
      const next = await fn(current ? structuredClone(current) : null)
      if (!next) return current
      await this.writeJob(workId, next)
      return next
    })
  }

  async writeJob(workId, job) {
    await mkdir(this.jobsDir(), { recursive: true })
    await writeJsonAtomic(this.jobFile(workId), job)
  }

  async withJob(work) {
    return work ? overlayJob(work, await this.readJob(work.id)) : work
  }

  async assertRunNotGenerating(workId, runId) {
    const job = await this.readJob(workId)
    if (job?.status === 'running' && !job.cancelled && job.runId === runId) {
      throw bad('该版本正在后台生成，请等生成结束或取消后再修改', 409, { code: 'NEWSPIC_RUN_GENERATING' })
    }
  }

  runFile(workId, runId) {
    assertValidRunId(runId)
    return join(this.workDir(workId), 'runs', `${runId}.json`)
  }

  getWorkJsonStore(workId) {
    assertValidWorkId(workId)
    let store = this.workStores.get(workId)
    if (!store) {
      store = new JsonStore(this.root, { file: `newspic/works/${workId}/work.json`, empty: null })
      this.workStores.set(workId, store)
    }
    return store
  }

  async readWorkFileStrict(workId) {
    assertValidWorkId(workId)
    const file = this.workFile(workId)
    const res = await readJsonSafe(file)
    if (res.status === 'missing') throw bad(`作品不存在：${workId}`, 404)
    if (res.status === 'corrupt') {
      const msg = `作品 ${workId} 文件已损坏，已改名保留以便恢复`
      this.problems.push({ id: workId, file, message: msg })
      throw bad(msg, 500, { code: 'NEWSPIC_CORRUPT', recoverable: true })
    }
    if (res.status === 'backup') {
      this.problems.push({ id: workId, file, message: `作品 ${workId} 主文件损坏，已回退到上一版备份` })
    }
    return assertSupportedSchema(res.value, workId)
  }

  async getRun(workId, runId) {
    assertValidWorkId(workId)
    assertValidRunId(runId)
    const file = this.runFile(workId, runId)
    const res = await readJsonSafe(file)
    if (res.status === 'missing') return null
    if (res.status === 'corrupt') {
      throw bad(`作品 ${workId} 的版本 ${runId} 已损坏，已改名保留`, 500, { code: 'NEWSPIC_RUN_CORRUPT' })
    }
    return res.value
  }

  async readAllRuns(work) {
    const summaries = Array.isArray(work.runSummaries) ? work.runSummaries : []
    const runs = []
    for (const item of summaries) {
      if (!item?.id) continue
      const loaded = await this.getRun(work.id, item.id)
      if (loaded) runs.push(loaded)
    }
    return runs
  }

  async syncIndexForWork(work) {
    const summary = summarizeWork(work)
    await this.indexStore.update(index => {
      index.schemaVersion = NEWSPIC_SCHEMA_VERSION
      index.items ||= {}
      index.sourceIndex ||= {}
      index.legacyMap ||= {}
      const prev = index.items[work.id]
      if (prev?.sourceId && prev.sourceId !== summary.sourceId) {
        const list = (index.sourceIndex[prev.sourceId] ?? []).filter(id => id !== work.id)
        if (list.length) index.sourceIndex[prev.sourceId] = list
        else delete index.sourceIndex[prev.sourceId]
      }
      index.items[work.id] = summary
      if (summary.sourceId) {
        const list = Array.isArray(index.sourceIndex[summary.sourceId]) ? index.sourceIndex[summary.sourceId] : []
        if (!list.includes(work.id)) list.push(work.id)
        index.sourceIndex[summary.sourceId] = list
      }
    })
    return summary
  }

  async removeFromIndex(workId) {
    await this.indexStore.update(index => {
      index.items ||= {}
      index.sourceIndex ||= {}
      const prev = index.items[workId]
      delete index.items[workId]
      if (prev?.sourceId && Array.isArray(index.sourceIndex[prev.sourceId])) {
        const next = index.sourceIndex[prev.sourceId].filter(id => id !== workId)
        if (next.length) index.sourceIndex[prev.sourceId] = next
        else delete index.sourceIndex[prev.sourceId]
      }
    })
  }

  /** 登记迁移映射：先写只增不删的 legacy-map.json，再写索引。已有的键不覆盖。 */
  async recordLegacyMapping(entries) {
    await this.legacyMapStore.update(doc => {
      doc.v = 1
      doc.entries = plainEntries(doc.entries)
      for (const [key, value] of Object.entries(entries)) {
        if (!doc.entries[key]) doc.entries[key] = structuredClone(value)
      }
    })
    await this.indexStore.update(index => {
      index.legacyMap = plainEntries(index.legacyMap)
      for (const [key, value] of Object.entries(entries)) {
        if (!index.legacyMap[key]) index.legacyMap[key] = structuredClone(value)
      }
    })
  }

  /** 迁移映射（含墓碑）= 索引 ∪ legacy-map.json，任一侧缺键就互相补齐（老数据只在索引里；索引坏了只剩文件）。 */
  async readLegacyMap() {
    const index = await this.readIndex()
    const fromIndex = plainEntries(index?.legacyMap)
    const fromFile = plainEntries((await this.legacyMapStore.read())?.entries)
    const merged = { ...fromIndex, ...fromFile }
    const keys = Object.keys(merged)
    if (keys.some(key => !fromIndex[key] || !fromFile[key])) await this.recordLegacyMapping(merged)
    return merged
  }

  async rebuildIndex() {
    const dirEntries = await readdir(this.worksDir).catch(err => {
      if (err.code === 'ENOENT') return []
      throw err
    })
    const items = {}
    const sourceIndex = {}
    const problems = []
    const legacyFile = await this.legacyMapStore.read()
    for (const id of dirEntries) {
      if (!isValidWorkId(id)) continue
      try {
        const work = await this.readWorkFileStrict(id)
        const summary = summarizeWork(work)
        items[id] = summary
        if (summary.sourceId) {
          sourceIndex[summary.sourceId] ||= []
          sourceIndex[summary.sourceId].push(id)
        }
      } catch (err) {
        problems.push({ id, message: err.message })
      }
    }
    await this.indexStore.update(index => {
      index.schemaVersion = NEWSPIC_SCHEMA_VERSION
      index.items = items
      index.sourceIndex = sourceIndex
      index.legacyMap = { ...plainEntries(index.legacyMap), ...plainEntries(legacyFile?.entries) }
    })
    const list = Object.values(items).sort((a, b) => (
      String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id)
    ))
    return { items: list, problems }
  }

  async readIndex() {
    const idx = await this.indexStore.read()
    if (!idx || typeof idx.items !== 'object') {
      await this.rebuildIndex()
      return this.indexStore.read()
    }
    const existingDirs = await readdir(this.worksDir).catch(err => (err.code === 'ENOENT' ? [] : Promise.reject(err)))
    const validDirs = existingDirs.filter(isValidWorkId)
    if (validDirs.length > 0 && Object.keys(idx.items).length === 0) {
      await this.rebuildIndex()
      return this.indexStore.read()
    }
    return idx
  }

  async list({
    includeArchived = false,
    onlyArchived = false,
    sourceKind = null,
    sourceId = null,
    status = null,
    query = '',
    sortBy = 'updatedAt',
    offset = 0,
    limit = 100,
  } = {}) {
    const items = await this.listAll({ includeArchived, onlyArchived, sourceKind, sourceId, status, query, sortBy })
    const start = Math.max(0, Number(offset) || 0)
    const max = Math.max(1, Math.min(500, Number(limit) || 100))
    return { items: items.slice(start, start + max), total: items.length }
  }

  // 不分页的全量摘要：服务端内部汇总（排期、发表、删文检查）用，不受接口单页上限截断
  async listAll({
    includeArchived = false,
    onlyArchived = false,
    sourceKind = null,
    sourceId = null,
    status = null,
    query = '',
    sortBy = 'updatedAt',
  } = {}) {
    const idx = await this.readIndex()
    let items = Object.values(idx.items ?? {})
    const jobIds = new Set(await this.listJobWorkIds())
    items = await Promise.all(items.map(async item => (
      jobIds.has(item.id) ? overlayJobSummary(item, await this.readJob(item.id)) : overlayJobSummary(item, null)
    )))
    if (onlyArchived) items = items.filter(item => Boolean(item.archivedAt))
    else if (!includeArchived) items = items.filter(item => !item.archivedAt)
    if (sourceKind) items = items.filter(item => item.sourceKind === sourceKind)
    if (sourceId) items = items.filter(item => item.sourceId === sourceId)
    if (status) items = items.filter(item => item.status === status)
    const q = String(query ?? '').trim().toLowerCase()
    if (q) {
      items = items.filter(item => (
        String(item.title ?? '').toLowerCase().includes(q)
        || String(item.sourceTitle ?? '').toLowerCase().includes(q)
      ))
    }
    items.sort((a, b) => {
      if (sortBy === 'createdAt') {
        return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || a.id.localeCompare(b.id)
      }
      return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id)
    })
    return items
  }

  async listBySource(sourceId) {
    return this.listAll({ sourceId, includeArchived: false })
  }

  async get(workId, { includeRuns = false, runId = null } = {}) {
    const work = await this.withJob(await this.readWorkFileStrict(workId))
    if (!includeRuns && !runId) return work
    if (runId) {
      const run = await this.getRun(workId, runId)
      return { ...work, run }
    }
    const runs = await this.readAllRuns(work)
    return { ...work, runs }
  }

  async create({ id, title = '', source = null, input = null, outline = null, now = new Date().toISOString() } = {}) {
    const workId = id !== undefined ? assertValidWorkId(id) : generateId('nw')
    const file = this.workFile(workId)
    const dir = this.workDir(workId)
    const work = await withFileLock(this.workLockFile(workId), async () => {
      const existing = await readJsonSafe(file)
      if (existing.status === 'ok' || existing.status === 'backup') {
        throw bad(`作品已存在：${workId}`, 409)
      }
      await mkdir(dir, { recursive: true })
      const created = createWork({ id: workId, now, title, source, input, outline })
      await writeJsonAtomic(file, created)
      await this.syncIndexForWork(created)
      return created
    })
    this.workStores.delete(workId)
    return work
  }

  /**
   * keepRev：后台任务写回（只动任务派生字段）不推进修订号，避免生成期间客户端编辑反复 409。
   */
  async save(workId, { expectedRev, allowUnchecked = false, keepRev = false, patch = null, mutate = null, now = new Date().toISOString() } = {}) {
    assertValidWorkId(workId)
    const file = this.workFile(workId)
    const updated = await withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readWorkFileStrict(workId)
      const rev = keepRev ? current.rev : nextRev(current, expectedRev, { allowUnchecked })
      const draft = structuredClone(current)
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        for (const [key, value] of Object.entries(patch)) {
          if (WORK_PATCH_ALLOWLIST.has(key) && Object.hasOwn(patch, key)) {
            draft[key] = structuredClone(value)
          }
        }
      }
      if (typeof mutate === 'function') {
        await mutate(draft)
      }
      delete draft.jobs
      draft.rev = rev
      draft.updatedAt = now
      await writeJsonAtomic(file, draft)
      await this.syncIndexForWork(draft)
      return draft
    })
    this.workStores.delete(workId)
    return this.withJob(updated)
  }

  /**
   * 单锁原子写回版本与作品。run 可以是完整对象，也可以是 (currentRun) => run 的构建函数：
   * 构建函数在作品锁内读取磁盘上的最新版本再合并，供后台逐页写回使用，避免锁外读、锁内整体覆盖丢失并发修改。
   * mutateJob(job, run) 在同一把锁内核对并更新本机任务状态，返回 false 则整次写回作废；
   * 带 mutateJob 的是后台任务写回，不推进修订号；不带的是客户端写回，正在生成的版本拒绝覆盖。
   */
  async saveRunAndMutateWork(workId, {
    expectedRev,
    allowUnchecked = false,
    run,
    runId: explicitRunId = null,
    setActive = true,
    mutateJob = null,
    now = new Date().toISOString(),
  } = {}) {
    assertValidWorkId(workId)
    const buildRun = typeof run === 'function' ? run : null
    if (!buildRun && (!run || typeof run !== 'object')) throw bad('缺少版本数据', 400)
    if (buildRun && !explicitRunId) throw bad('按最新版本合并写回时必须指定版本 ID', 400)
    const runId = assertValidRunId(explicitRunId || run.id || generateId('run'))
    const file = this.workFile(workId)
    const runsDir = join(this.workDir(workId), 'runs')
    const runPath = this.runFile(workId, runId)
    const result = await withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readWorkFileStrict(workId)
      const isJobWrite = typeof mutateJob === 'function'
      if (!isJobWrite) await this.assertRunNotGenerating(workId, runId)
      const rev = isJobWrite ? current.rev : nextRev(current, expectedRev, { allowUnchecked })
      const draft = structuredClone(current)
      const built = buildRun ? await buildRun(await this.getRun(workId, runId)) : run
      if (!built || typeof built !== 'object') throw bad('缺少版本数据', 400)
      const nextRun = { ...structuredClone(built), id: runId, workId }
      let nextJob = null
      if (isJobWrite) {
        nextJob = await this.readJob(workId)
        if (!nextJob || (await mutateJob(nextJob, nextRun, current)) === false) return { work: current, run: null, skipped: true }
      }
      await mkdir(runsDir, { recursive: true })
      await writeJsonAtomic(runPath, nextRun)

      const summary = summarizeRun(nextRun)
      const list = Array.isArray(draft.runSummaries) ? draft.runSummaries : []
      const idx = list.findIndex(item => item.id === runId)
      if (idx >= 0) list[idx] = summary
      else list.push(summary)
      draft.runSummaries = list
      if (setActive || !draft.activeRunId) draft.activeRunId = runId
      // 用户没手动改过名的独立作品，标题交给 AI 起的；改过名或来自稿面的不动
      if (summary?.title && (!draft.title || (!draft.titleEdited && !draft.source))) draft.title = summary.title
      if (draft.status === 'draft' || draft.status === 'awaiting-review') draft.status = 'editing'
      delete draft.jobs
      draft.rev = rev
      draft.updatedAt = now
      await writeJsonAtomic(file, draft)
      if (nextJob) await this.writeJob(workId, nextJob)
      await this.syncIndexForWork(draft)
      return { work: draft, run: nextRun, skipped: false }
    })
    this.workStores.delete(workId)
    return { ...result, work: await this.withJob(result.work) }
  }

  async saveRun(workId, { expectedRev, allowUnchecked = false, run, setActive = true, now = new Date().toISOString() } = {}) {
    const res = await this.saveRunAndMutateWork(workId, { expectedRev, allowUnchecked, run, setActive, now })
    return { work: res.work, run: res.run }
  }

  async deleteRun(workId, { expectedRev, allowUnchecked = false, runId, now = new Date().toISOString() } = {}) {
    assertValidWorkId(workId)
    assertValidRunId(runId)
    const file = this.workFile(workId)
    const runPath = this.runFile(workId, runId)
    const updated = await withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readWorkFileStrict(workId)
      await this.assertRunNotGenerating(workId, runId)
      const rev = nextRev(current, expectedRev, { allowUnchecked })
      const draft = structuredClone(current)
      delete draft.jobs
      draft.runSummaries = (draft.runSummaries ?? []).filter(item => item.id !== runId)
      if (draft.activeRunId === runId) {
        draft.activeRunId = draft.runSummaries.at(-1)?.id ?? null
      }
      draft.rev = rev
      draft.updatedAt = now
      await writeJsonAtomic(file, draft)
      await rm(runPath, { force: true })
      await rm(`${runPath}.bak`, { force: true })
      await this.syncIndexForWork(draft)
      return draft
    })
    this.workStores.delete(workId)
    return this.withJob(updated)
  }

  async archive(workId, { expectedRev, allowUnchecked = false, now = new Date().toISOString() } = {}) {
    return this.save(workId, { expectedRev, allowUnchecked, patch: { archivedAt: now }, now })
  }

  async restore(workId, { expectedRev, allowUnchecked = false, now = new Date().toISOString() } = {}) {
    return this.save(workId, { expectedRev, allowUnchecked, patch: { archivedAt: null }, now })
  }

  async remove(workId) {
    assertValidWorkId(workId)
    await withFileLock(this.workLockFile(workId), async () => {
      await rm(this.workDir(workId), { recursive: true, force: true })
      await rm(this.jobFile(workId), { force: true })
      await this.removeFromIndex(workId)
    })
    this.workStores.delete(workId)
  }

  async copy(workId, { title, now = new Date().toISOString() } = {}) {
    const sourceWork = await this.readWorkFileStrict(workId)
    const sourceRuns = await this.readAllRuns(sourceWork)
    const newWorkId = generateId('nw')
    const { work: copied, runs: copiedRuns } = copyWork(sourceWork, {
      runs: sourceRuns,
      newWorkId,
      newRunId: () => generateId('run'),
      now,
      title,
    })
    const dir = this.workDir(newWorkId)
    const runsDir = join(dir, 'runs')
    await withFileLock(this.workLockFile(newWorkId), async () => {
      await mkdir(runsDir, { recursive: true })
      for (const run of copiedRuns) {
        await writeJsonAtomic(this.runFile(newWorkId, run.id), run)
      }
      await writeJsonAtomic(this.workFile(newWorkId), copied)
      await this.syncIndexForWork(copied)
    })
    return { work: copied, runs: copiedRuns }
  }
}

// 独立贴图统一作品服务：收敛作品读写、文章关联、旧数据按需迁移、版本选择与共享画布适配。
import { toMarkdown } from './article.js'
import { readBriefFile } from './brief-file.js'
import { readNewspicAsset, storeNewspicAsset } from './newspic-assets.js'
import { findAsset, libraryStoreFor, readLibraryFile } from './image-library.js'
import { NEWSPIC_INPUT_LIMITS } from './newspic-input.js'
import {
  buildOutlineCandidateFromRun,
  legacyKey,
  migrateAllLegacyArticles,
  migrateArticleLegacyXhs,
} from './newspic-migrate.js'
import { positionStalePageIds } from './newspic-diff.js'
import { NewspicStore } from './newspic-store.js'

export const resolveWork = (ids, last) => (
  Array.isArray(ids) && ids.includes(last) ? last : (Array.isArray(ids) ? (ids[0] ?? null) : null)
)

export function sortWorksStable(items) {
  return [...(items ?? [])].sort((a, b) => (
    String(b?.updatedAt ?? '').localeCompare(String(a?.updatedAt ?? ''))
    || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
  ))
}

export function canDeliver({ pages = [] } = {}) {
  return Array.isArray(pages) && pages.length > 0 && pages.every(p => p?.state === 'ready')
}

export function getNewspicStore(deps) {
  if (deps?.newspicStore) return deps.newspicStore
  if (deps?.store?.root) return new NewspicStore(deps.store.root)
  if (deps?.root) return new NewspicStore(deps.root)
  throw Object.assign(new Error('缺少作品存储实例'), { status: 500 })
}

export async function listWorks({ store, newspicStore, ...filters } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  if (store) {
    const state = await store.read()
    if (filters.sourceId) {
      const article = state.articles.find(a => a.id === filters.sourceId)
      if (article) await migrateArticleLegacyXhs({ root: store.root, newspicStore: ns, article }).catch(() => {})
    } else {
      await migrateAllLegacyArticles({ root: store.root, newspicStore: ns, articles: state.articles }).catch(() => {})
    }
  }
  return ns.list(filters)
}

const withStalePageIds = run => (run && typeof run === 'object' ? { ...run, stalePageIds: positionStalePageIds(run) } : run)

// 卡片 id 必须都在大纲快照里，且相对顺序一致（允许缺卡：出图失败的页没有卡片）
function assertRunPagesConsistent(run) {
  const pages = run?.outlineSnapshot?.pages
  const cards = run?.payload?.cards
  if (!Array.isArray(pages) || !Array.isArray(cards)) return
  let cursor = 0
  const ids = pages.map(p => p?.id)
  for (const card of cards) {
    const at = ids.indexOf(card?.id, cursor)
    if (at < 0) throw Object.assign(new Error('版本页面与大纲不一致'), { status: 400 })
    cursor = at + 1
  }
}

export async function getWork({ newspicStore, store, workId, includeRuns = false, runId = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const detail = await ns.get(workId, { includeRuns, runId })
  const { runs, run, ...work } = detail
  return {
    work,
    ...(includeRuns ? { runs: (runs ?? []).map(withStalePageIds) } : {}),
    ...(runId ? { run: run ? withStalePageIds(run) : null } : {}),
  }
}

export async function resolveMigratedWorkForArticle({ store, newspicStore, articleId, workId = null } = {}) {
  if (!store || !articleId) return null
  const ns = newspicStore ?? new NewspicStore(store.root)
  // 旧文章接口只能镜像到该文章 legacyMap 登记的迁移作品；客户端传入的 workId 仅作一致性校验，绝不放大到任意作品
  const ownerId = await legacyOwnerWorkId(ns, articleId)
  if (!ownerId) return null
  if (workId && workId !== ownerId) return null
  try {
    return await ns.get(ownerId, { includeRuns: true })
  } catch {
    return null
  }
}

async function legacyOwnerWorkId(ns, articleId) {
  return (await ns.readLegacyMap())[legacyKey(articleId)]?.workId ?? null
}

export async function createNewspicWork({ newspicStore, store, title = '', source = null, input = null, outline = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  // 迁移标记只能由迁移流程写入；外部创建的作品即便声明了文章来源也不得获得文章投影权
  const cleanSource = source && typeof source === 'object' && !Array.isArray(source)
    ? Object.fromEntries(Object.entries(source).filter(([key]) => key !== 'migratedFromLegacy'))
    : null
  const work = await ns.create({ title, source: cleanSource, input, outline })
  return { work }
}

export async function saveNewspicWork({ newspicStore, store, workId, expectedRev, patch } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.save(workId, { expectedRev, patch })
  return { work }
}

export async function saveNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, run, setActive = true } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  let clean = run
  if (run && typeof run === 'object') {
    const { stalePageIds: _drop, ...rest } = run
    clean = rest
    assertRunPagesConsistent(clean)
  }
  const res = await ns.saveRun(workId, { expectedRev, allowUnchecked, run: clean, setActive })
  return { ...res, run: withStalePageIds(res.run) }
}

export async function selectNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, runId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const loadedRun = await ns.getRun(workId, runId)
  if (!loadedRun) throw Object.assign(new Error(`版本不存在：${runId}`), { status: 404 })
  const work = await ns.save(workId, { expectedRev, allowUnchecked, patch: { activeRunId: runId } })
  return { work, run: loadedRun }
}

export async function deleteNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, runId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.deleteRun(workId, { expectedRev, allowUnchecked, runId })
  return { work }
}

export async function archiveNewspicWork({ newspicStore, store, workId, expectedRev } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.archive(workId, { expectedRev })
  return { work }
}

export async function restoreNewspicWork({ newspicStore, store, workId, expectedRev } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.restore(workId, { expectedRev })
  return { work }
}

export async function copyNewspicWork({ newspicStore, store, workId, title } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  return ns.copy(workId, { title })
}

export async function deleteNewspicWork({ newspicStore, store, workId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  await ns.remove(workId)
  return { ok: true, id: workId }
}

/** 上传素材；文本、PDF、Word 复用备稿的文字提取，提取结果随素材返回，供作品作为事实资料引用。 */
export async function uploadNewspicAsset({ store, root, buffer, filename, declaredMime } = {}) {
  const dataRoot = root ?? store.root
  const saved = await storeNewspicAsset(dataRoot, buffer, { filename, declaredMime })
  if (saved.kind !== 'text' && saved.kind !== 'document') return saved
  const ext = saved.mimeType === 'application/pdf' ? '.pdf'
    : saved.kind === 'document' ? '.docx'
      : saved.mimeType.startsWith('text/markdown') ? '.md' : '.txt'
  try {
    const { text, warning } = await readBriefFile(Buffer.from(buffer), `upload${ext}`)
    return { ...saved, extractedText: text, ...(warning ? { parseWarning: warning } : {}) }
  } catch (err) {
    return { ...saved, parseError: err?.message || '无法提取文字' }
  }
}

/** 图库图复制进贴图素材池（按哈希去重）；之后图库删原图也不影响贴图。 */
export async function importLibraryAsset({ store, root, assetId } = {}) {
  const dataRoot = root ?? store.root
  const asset = findAsset(await libraryStoreFor(store ?? { root: dataRoot }).read(), assetId)
  const buffer = await readLibraryFile(dataRoot, asset.id, asset.format)
  return storeNewspicAsset(dataRoot, buffer, {
    filename: `${asset.title || asset.id}.${asset.format}`,
    declaredMime: `image/${asset.format}`,
  })
}

/**
 * 策划前补齐素材正文：@ 引用的稿面文章读当前正文，来自文章的作品带上来源文章正文。只用于本次策划，不回写作品。
 */
export async function hydrateNewspicInput({ store, work, sourceText = '' } = {}) {
  const state = store ? await store.read() : null
  const articles = Array.isArray(state?.articles) ? state.articles : []
  const textOf = id => {
    const article = articles.find(a => a.id === id)
    return article ? toMarkdown(article).trim().slice(0, NEWSPIC_INPUT_LIMITS.maxTotalFactChars) : null
  }
  const refs = (work?.input?.refs ?? []).map(ref => {
    if (ref?.kind !== 'article' || ref.extractedText || ref.text) return ref
    const text = textOf(ref.id)
    return text ? { ...ref, extractedText: text } : { ...ref, parseError: '引用的文章已被删除' }
  })
  const fromSource = !sourceText && work?.source?.kind === 'article' && work.source.id ? textOf(work.source.id) : null
  return { refs, sourceText: sourceText || fromSource || '' }
}

export async function loadNewspicAsset({ store, root, hash } = {}) {
  const dataRoot = root ?? store.root
  return readNewspicAsset(dataRoot, hash)
}

export async function buildLegacyOutlineCandidate({ newspicStore, store, workId, runId = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.get(workId)
  const targetRunId = runId || work.activeRunId || work.runSummaries?.at(-1)?.id
  if (!targetRunId) throw Object.assign(new Error('该作品还没有可用版本，无法反推大纲'), { status: 404 })
  const run = await ns.getRun(workId, targetRunId)
  if (!run) throw Object.assign(new Error('找不到目标版本'), { status: 404 })
  return { candidate: buildOutlineCandidateFromRun(run), runId: targetRunId }
}

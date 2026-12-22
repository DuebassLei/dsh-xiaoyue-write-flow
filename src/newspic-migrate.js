// 旧文章 xhsRuns / derivatives.xhs 幂等迁移至独立贴图作品库，并提供删文前依赖独立性校验。
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readCover } from './cover.js'
import { articleSourceHash, xhsRunsOf } from './derive.js'
import { coverRuns } from './duplicate-article.js'
import { writeJsonAtomic } from './fs-json.js'
import { findAsset, libraryStoreFor, readLibraryFile } from './image-library.js'
import { readInlineAsset } from './inline-assets.js'
import { newspicAssetUrl, readNewspicAsset, storeNewspicAsset } from './newspic-assets.js'
import { createWork, summarizeRun } from './newspic-model.js'
import { NewspicStore } from './newspic-store.js'
import { readPrepAsset } from './prep.js'
import { Store, withFileLock } from './store.js'

const LOCAL_MEDIA_URL_RE = /\/?wechat-studio\/(prep\/assets|inline-diagrams\/image|library\/file|cover\/image)\?([^"'\s)<>]+)/g
const LOCAL_MEDIA_URL_TEST_RE = /\/?wechat-studio\/(prep\/assets|inline-diagrams\/image|library\/file|cover\/image)\?([^"'\s)<>]+)/

function bad(message, status = 409) {
  return Object.assign(new Error(message), { status })
}

import { legacyKey } from './newspic-legacy-guard.js'

export { legacyKey }

export function deterministicLegacyWorkId(articleId) {
  const hex = createHash('sha256').update(legacyKey(articleId)).digest('hex').slice(0, 16)
  return `nw_leg_${hex}`
}

async function readLocalUrlBytes({ root, route, queryString, article }) {
  const q = new URLSearchParams(queryString.replace(/&amp;/g, '&'))
  if (route === 'prep/assets') {
    const assetId = (q.get('id') ?? '').trim().toLowerCase()
    const ext = (q.get('ext') ?? '').trim().toLowerCase()
    const { buffer, mimeType } = await readPrepAsset(root, assetId, ext)
    return { buffer, filename: `${assetId}.${ext || 'png'}`, mimeType }
  }
  if (route === 'library/file') {
    const id = (q.get('id') ?? '').trim().toLowerCase()
    const lib = await libraryStoreFor(new Store(root)).read()
    const asset = findAsset(lib, id)
    const buffer = await readLibraryFile(root, asset.id, asset.format)
    return { buffer, filename: `${asset.id}.${asset.format}`, mimeType: `image/${asset.format}` }
  }
  if (route === 'inline-diagrams/image') {
    const asset = q.get('asset')
    const diagramId = q.get('diagram')
      ?? article?.inlineDiagrams?.find(item => item.assetId === asset || item.history?.some(h => h?.assetId === asset))?.id
    const buffer = await readInlineAsset(root, article, diagramId, asset)
    return { buffer, filename: `${asset || diagramId || 'diagram'}.png`, mimeType: 'image/png' }
  }
  if (route === 'cover/image') {
    const id = q.get('asset')
    const run = article ? coverRuns(article).find(r => r.images?.some(img => img.id === id)) : null
    const format = run?.format ?? 'png'
    const buffer = await readCover(root, id, format)
    return { buffer, filename: `${id}.${format}`, mimeType: `image/${format}` }
  }
  throw bad(`不支持的本地素材地址：${route}`, 400)
}

async function detachTextMediaUrls({ root, text, article, cache }) {
  if (typeof text !== 'string' || !text.includes('wechat-studio/')) return { text, hashes: [] }
  const matches = [...text.matchAll(LOCAL_MEDIA_URL_RE)]
  if (!matches.length) return { text, hashes: [] }
  let out = text
  const hashes = []
  for (const m of matches) {
    const rawUrl = m[0]
    const route = m[1]
    const queryString = m[2]
    let nextUrl = cache.get(rawUrl)
    if (!nextUrl) {
      let loaded
      try {
        loaded = await readLocalUrlBytes({ root, route, queryString, article })
      } catch (err) {
        throw bad(`无法收拢旧图卡依赖素材（${rawUrl}）：${err.message}`, 409)
      }
      const stored = await storeNewspicAsset(root, loaded.buffer, {
        filename: loaded.filename,
        declaredMime: loaded.mimeType,
      })
      nextUrl = newspicAssetUrl(stored.hash)
      cache.set(rawUrl, nextUrl)
      hashes.push(stored.hash)
    }
    out = out.split(rawUrl).join(nextUrl)
  }
  return { text: out, hashes }
}

async function detachRunMedia({ root, run, article, cache }) {
  const cloned = structuredClone(run)
  const assetHashes = []
  const cards = Array.isArray(cloned?.payload?.cards) ? cloned.payload.cards : []
  for (const card of cards) {
    if (typeof card?.html === 'string') {
      const res = await detachTextMediaUrls({ root, text: card.html, article, cache })
      card.html = res.text
      assetHashes.push(...res.hashes)
    }
    if (typeof card?.imageSrc === 'string') {
      const res = await detachTextMediaUrls({ root, text: card.imageSrc, article, cache })
      card.imageSrc = res.text
      assetHashes.push(...res.hashes)
    }
  }
  return { run: cloned, assetHashes: [...new Set(assetHashes)] }
}

const LEGACY_RUN_ID_RE = /^[A-Za-z0-9_-]{1,80}$/

/** 旧版本 ID 不合法或重复时换成按位置确定的新 ID（首次出现的合法 ID 保留），既不整篇迁移失败也不静默丢版本；确定性保证重复迁移幂等。 */
function withUniqueRunIds(runs) {
  const seen = new Set()
  return runs.map((run, idx) => {
    let id = typeof run.id === 'string' && LEGACY_RUN_ID_RE.test(run.id) && !seen.has(run.id) ? run.id : `xr_leg_${idx + 1}`
    for (let n = 2; seen.has(id); n++) id = `xr_leg_${idx + 1}_${n}`
    seen.add(id)
    return id === run.id ? run : { ...run, id }
  })
}

function buildDeliveryProjections(workId, runs) {
  const deliveries = {}
  for (const run of runs) {
    const rec = run?.wechatNewspic
    if (!rec?.mediaId) continue
    const appId = typeof rec.appId === 'string' && rec.appId.trim() ? rec.appId.trim() : '__legacy__'
    const key = JSON.stringify([workId, run.id, appId])
    deliveries[key] = {
      workId,
      runId: run.id,
      appId: rec.appId ?? null,
      mediaId: rec.mediaId,
      pushedAt: rec.pushedAt ?? null,
      cardReceipts: rec.cardReceipts ? structuredClone(rec.cardReceipts) : {},
      legacy: !rec.appId,
    }
  }
  return deliveries
}

/**
 * 幂等迁移单篇文章的历史小红书/贴图记录到独立作品库。
 * @param {{ root: string, newspicStore: import('./newspic-store.js').NewspicStore, article: object, stopBeforeMapping?: boolean, now?: string }} params
 */
export async function migrateArticleLegacyXhs({
  root,
  newspicStore,
  article,
  stopBeforeMapping = false,
  now = new Date().toISOString(),
} = {}) {
  if (!article?.id) return { migrated: false, work: null, committed: false }
  const ns = newspicStore ?? new NewspicStore(root)
  const runs = withUniqueRunIds(xhsRunsOf(article))
  if (!runs.length) return { migrated: false, work: null, committed: false }

  const key = legacyKey(article.id)
  const workId = deterministicLegacyWorkId(article.id)
  const lockFile = join(root, 'newspic', `.migrate-${workId}.lock`)

  return withFileLock(lockFile, async () => {
    const mapped = (await ns.readLegacyMap())[key]
    if (mapped?.workId) {
      try {
        const existing = await ns.get(mapped.workId)
        return { migrated: false, work: existing, committed: true, alreadyMapped: true }
      } catch (err) {
        if (err?.status === 404) {
          // 作品已被用户显式删除，保留映射墓碑防止旧文章数据再次导入
          return { migrated: false, work: null, committed: true, skippedDeleted: true }
        }
        throw err
      }
    }

    // 映射未写入前若崩溃，先检查确定性 workId 是否已落盘，避免重复创建
    let recoveredWork = null
    try {
      recoveredWork = await ns.get(workId)
    } catch (err) {
      if (err?.status !== 404) throw err
    }

    if (recoveredWork) {
      if (!stopBeforeMapping) {
        await ns.syncIndexForWork(recoveredWork)
        await ns.recordLegacyMapping({ [key]: { workId, articleId: article.id, migratedAt: now } })
      }
      return { migrated: true, work: recoveredWork, committed: !stopBeforeMapping, recovered: true }
    }

    // 1. 先收拢所有本地媒体到独立素材池，任一失败立刻中止且不写任何映射
    const cache = new Map()
    const detachedRuns = []
    for (const run of runs) {
      const { run: nextRun } = await detachRunMedia({ root, run, article, cache })
      nextRun.workId = workId
      detachedRuns.push(nextRun)
    }

    // 2. 确定活动版本与标题
    const activeId = article.derivatives?.xhs?.id
    const activeRun = (activeId && detachedRuns.find(r => r.id === activeId)) || detachedRuns.at(-1)
    const work = createWork({
      id: workId,
      now: article.updatedAt || article.createdAt || now,
      title: activeRun?.payload?.title || article.title || '未命名贴图',
      source: {
        kind: 'article',
        id: article.id,
        title: article.title || '',
        snapshotHash: articleSourceHash(article),
        migratedFromLegacy: true,
      },
      input: {
        prompt: '',
        refs: [],
        style: activeRun?.styleId || 'auto',
      },
      outline: null,
    })
    work.status = 'editing'
    work.activeRunId = activeRun?.id ?? null
    work.runSummaries = detachedRuns.map(summarizeRun).filter(Boolean)
    work.deliveries = buildDeliveryProjections(workId, detachedRuns)
    work.createdAt = article.createdAt || now
    work.updatedAt = article.updatedAt || now

    // 3. 先落盘所有版本分片和 work.json，并校验可读
    const runsDir = join(ns.workDir(workId), 'runs')
    await mkdir(runsDir, { recursive: true })
    for (const run of detachedRuns) {
      await writeJsonAtomic(ns.runFile(workId, run.id), run)
    }
    await writeJsonAtomic(ns.workFile(workId), work)

    const verified = await ns.get(workId, { includeRuns: true })
    if (verified.runs.length !== detachedRuns.length) {
      throw bad('迁移校验失败：落盘版本数不匹配', 500)
    }

    if (stopBeforeMapping) {
      return { migrated: true, work: verified, committed: false }
    }

    // 4. 原子更新索引和映射
    await ns.syncIndexForWork(work)
    await ns.recordLegacyMapping({ [key]: { workId, articleId: article.id, migratedAt: now } })

    return { migrated: true, work, committed: true }
  })
}

export async function migrateAllLegacyArticles({ root, newspicStore, articles = [] } = {}) {
  let migratedCount = 0
  const errors = []
  // 列表每次都会走这里：先读一次映射，已登记（已迁移或已删除的墓碑）的文章直接跳过，不再逐篇加锁读作品
  const ns = newspicStore ?? new NewspicStore(root)
  const mapped = await ns.readLegacyMap()
  for (const article of articles ?? []) {
    if (!xhsRunsOf(article).length) continue
    if (mapped[legacyKey(article.id)]?.workId) continue
    try {
      const res = await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
      if (res.migrated) migratedCount += 1
    } catch (err) {
      errors.push({ articleId: article.id, message: err.message })
    }
  }
  return { migratedCount, errors }
}

/** 删文前确保该文章关联的旧图卡与独立作品素材已完全脱离文章目录。 */
export async function ensureArticleNewspicDetached({ root, newspicStore, article } = {}) {
  if (!article?.id) return { ok: true }
  const ns = newspicStore ?? new NewspicStore(root)
  if (xhsRunsOf(article).length > 0) {
    await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
  }
  const linked = await ns.listAll({ sourceId: article.id, includeArchived: true })
  for (const summary of linked) {
    const detail = await ns.get(summary.id, { includeRuns: true })
    const dependsOnArticle = run => (run?.payload?.cards ?? []).some(card =>
      LOCAL_MEDIA_URL_TEST_RE.test(String(card?.html ?? '')) || LOCAL_MEDIA_URL_TEST_RE.test(String(card?.imageSrc ?? '')))
    // 迁移后旧文章路由镜像进来的版本仍引用文章本地素材：文章还在，趁删除前收拢进素材池（读不到的素材照样 409 拦下）
    const cache = new Map()
    for (const run of detail.runs ?? []) {
      if (!dependsOnArticle(run)) continue
      try {
        await ns.saveRunAndMutateWork(summary.id, {
          allowUnchecked: true,
          runId: run.id,
          setActive: false,
          run: async latest => (await detachRunMedia({ root, run: latest ?? run, article, cache })).run,
        })
      } catch (err) {
        throw bad(`作品「${summary.title}」仍依赖原文章本地素材，收拢失败：${err.message}`, 409)
      }
    }
    // 核对引用的独立素材均可读
    const refs = detail.input?.refs ?? []
    for (const ref of refs) {
      if (ref?.hash) {
        await readNewspicAsset(root, ref.hash)
      }
    }
  }
  return { ok: true }
}

/** 从无大纲的旧版图卡按需构建候选大纲（不改写原图卡，等待用户确认）。 */
export function buildOutlineCandidateFromRun(run) {
  const payload = run?.payload ?? {}
  const cards = Array.isArray(payload.cards) ? payload.cards : []
  return {
    source: 'reconstructed-from-run',
    basedOnRunId: run?.id ?? null,
    title: payload.title || '未命名贴图',
    audience: '',
    goal: '',
    tone: '',
    publishCopy: payload.body || '',
    tags: Array.isArray(payload.tags) ? [...payload.tags] : [],
    pages: cards.map((card, idx) => ({
      id: card?.id || `page_${idx + 1}`,
      kind: card?.kind || (idx === 0 ? 'cover' : 'list'),
      heading: card?.heading || `第 ${idx + 1} 页`,
      body: Array.isArray(card?.lines) ? card.lines.join('\n') : String(card?.body ?? ''),
      emphasis: card?.emphasis || '',
      assetIds: Array.isArray(card?.assetIds) ? [...card.assetIds] : [],
      designIntent: card?.designIntent || '',
      locked: false,
    })),
  }
}

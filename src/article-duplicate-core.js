import { newId as defaultNewId } from './article.js'
import { feishuImageUrls } from './markdown-images.js'

const TEXT = new TextEncoder()

export const UUID_RE = /^[a-f0-9-]{36}$/
export const ALLOWED_COVER_FORMATS = /^(?:png|jpeg)$/
export const ALLOWED_DIAGRAM_FORMATS = /^png$/

const RESET_FIELDS = [
  'archivedAt',
  'scheduledFor',
  'publishedAt',
  'publishMarkedAt',
  'previewedLayout',
  'imageImport',
  'notice',
  'inlineMessage',
  'coverError',
  'coverHistory',
  'svgCardInsertions',
  'sourceBagId',
  'sourceBagPromotion',
  'xhsRuns',
  'xhsError',
]

export function coverRuns(article) {
  if (article.coverRuns) return article.coverRuns
  return [...(article.coverHistory ?? []), article.cover].filter(Boolean).map(cover => ({
    ...cover, count: 1, format: 'png', images: [{ id: cover.id }], status: 'succeeded',
  }))
}

export function collectCoverEntries(article) {
  return coverRuns(article).flatMap(run =>
    (run.images ?? []).map(image => ({ id: image.id, format: run.format ?? 'png' })),
  )
}

export function collectDiagramEntries(article) {
  return (article.inlineDiagrams ?? []).flatMap(item => {
    const list = []
    if (item?.assetId) list.push({ id: item.assetId, format: item.format ?? 'png' })
    for (const version of item?.history ?? []) {
      if (version?.assetId) list.push({ id: version.assetId, format: version.format ?? 'png' })
    }
    return list
  })
}

function fitTitle(base, suffix, max = 80) {
  let out = ''
  for (const ch of base) {
    if (out.length + ch.length + suffix.length > max) break
    out += ch
  }
  return out + suffix
}

// 与 client/draft-home-model.js 的 COPY_SUFFIX 同一规则：末尾的（副本）/(副本 2) 等标记
const COPY_SUFFIX = /\s*[（(]\s*副本(?:\s*\d+)?\s*[）)]\s*$/

/** 剥掉标题末尾连续的副本标记，得到原稿标题。 */
export function stripCopySuffix(title) {
  let out = String(title ?? '').trim()
  while (COPY_SUFFIX.test(out)) out = out.replace(COPY_SUFFIX, '')
  return out
}

/** 副本标题：首个副本叫「原稿（副本）」，此后按「（副本 2）」「（副本 3）」顺延到第一个没被占用的编号。 */
export function copyTitle(article, existingTitles = []) {
  const title = String(article.title ?? '').trim()
  if (!title) return ''
  const base = stripCopySuffix(title) || title
  const taken = new Set(existingTitles.map(item => String(item ?? '').trim()))
  const first = fitTitle(base, '（副本）')
  if (base === title && !taken.has(first)) return first
  for (let n = 2; ; n++) {
    const next = fitTitle(base, `（副本 ${n}）`)
    if (!taken.has(next)) return next
  }
}

function resolveStagedTitle(article, { titleSuffix, existingTitles = [] } = {}) {
  if (!titleSuffix) return copyTitle(article, existingTitles)
  const title = String(article.title ?? '').trim()
  if (!title) return ''
  const suffix = String(titleSuffix)
  const taken = new Set(existingTitles.map(item => String(item ?? '').trim()))
  const first = fitTitle(title, suffix)
  if (!taken.has(first)) return first
  for (let n = 2; ; n++) {
    const next = fitTitle(title, `${suffix} ${n}`)
    if (!taken.has(next)) return next
  }
}

const toIdMap = value => (value instanceof Map ? value : new Map(Object.entries(value ?? {})))
const defaultNewUuid = () => globalThis.crypto.randomUUID()

/**
 * Pure object remapping for a duplicated article (zero Node built-ins).
 */
export function remapDuplicatedArticle(
  source,
  {
    coverIdMap,
    diagramIdMap,
    title,
    now = new Date().toISOString(),
    newId = defaultNewId,
    newUuid = defaultNewUuid,
    sponsoredSnapshot,
  } = {},
) {
  const covers = toIdMap(coverIdMap)
  const diagrams = toIdMap(diagramIdMap)
  const runs = coverRuns(source)
  const sourceBlocks = Array.isArray(source.blocks) ? source.blocks : []
  const blockIds = new Map(sourceBlocks.map(block => [block.id, newId()]))
  const article = structuredClone(source)

  Object.assign(article, {
    id: newId('a'),
    createdAt: now,
    updatedAt: now,
    title: title !== undefined ? title : copyTitle(source),
    hook: null,
    blocks: sourceBlocks.map(block => ({ ...structuredClone(block), id: blockIds.get(block.id), check: null })),
    chat: [],
    history: [],
    revisionCount: 0,
    zhuque: { round: 0, lastAt: null },
    lastView: 'paper',
    coverRuns: runs.map(run => ({
      ...structuredClone(run),
      ...(run.id ? { id: newUuid() } : {}),
      images: (run.images ?? []).map(image => ({ ...structuredClone(image), id: covers.get(image.id) })),
    })),
    cover: source.cover && covers.has(source.cover.id)
      ? { ...structuredClone(source.cover), id: covers.get(source.cover.id) }
      : null,
    inlineDiagrams: (source.inlineDiagrams ?? []).map(item => ({
      ...structuredClone(item),
      id: newUuid(),
      anchorId: blockIds.get(item.anchorId),
      insertedBlockId: blockIds.get(item.insertedBlockId),
      ...(item.assetId ? { assetId: diagrams.get(item.assetId) } : {}),
      ...(Array.isArray(item.history)
        ? {
            history: item.history
              .filter(v => v?.assetId && diagrams.has(v.assetId))
              .map(v => ({ ...structuredClone(v), assetId: diagrams.get(v.assetId) })),
          }
        : {}),
    })),
    derivatives: {},
  })

  for (const block of article.blocks) delete block.prev
  for (const key of RESET_FIELDS) delete article[key]
  if (sponsoredSnapshot !== undefined) {
    if (sponsoredSnapshot === null) delete article.sponsoredSnapshot
    else article.sponsoredSnapshot = structuredClone(sponsoredSnapshot)
  }

  const remainingFeishu = feishuImageUrls(article.blocks).length
  if (remainingFeishu) {
    article.imageImport = { error: '原稿还有飞书图片未转存，可以重试。', remaining: remainingFeishu }
  }
  return article
}

async function stageAssetDirectory(
  sourceVfs,
  stagingVfs,
  { sourceRoot, stagingRoot, directory, entries, allowedFormats, makeUuid, stagedFiles },
) {
  const ids = new Map()
  const formats = new Map()
  for (const { id: oldId, format } of entries) {
    if (ids.has(oldId)) {
      if (formats.get(oldId) !== format) {
        throw Object.assign(new Error('同一个资源 ID 对应了不同格式，未创建副本。'), { status: 409 })
      }
      continue
    }
    if (!UUID_RE.test(oldId ?? '') || !allowedFormats.test(format ?? '')) {
      throw Object.assign(new Error('原稿包含无效的资源记录，未创建副本。'), { status: 409 })
    }
    let raw
    try {
      raw = await sourceVfs.readFile(`${sourceRoot}/${directory}/${oldId}.${format}`)
    } catch (err) {
      throw Object.assign(
        new Error(err?.code === 'ENOENT' ? '原稿的资源文件缺失，未创建副本。' : `资源复制失败：${err?.message ?? err}`),
        { status: err?.code === 'ENOENT' ? 409 : 500, cause: err },
      )
    }
    const id = makeUuid()
    const relPath = `${directory}/${id}.${format}`
    const stagedPath = `${stagingRoot}/${relPath}`
    await stagingVfs.mkdir(`${stagingRoot}/${directory}`, { recursive: true })
    await stagingVfs.writeFile(stagedPath, Uint8Array.from(raw))
    stagedFiles.push({ relPath, stagedPath })
    ids.set(oldId, id)
    formats.set(oldId, format)
  }
  return ids
}

/**
 * Duplicate an article and its cover/inline-image assets strictly into `stagingRoot`
 * (never mutating formal `/workspace` directories).
 */
export async function stageDuplicatedArticle(
  sourceVfs,
  stagingVfs,
  sourceArticle,
  {
    stagingRoot = '/workspace/.sync-staging/conflicts',
    sourceRoot = '/workspace',
    titleSuffix,
    existingTitles,
    now,
    newId = defaultNewId,
    newUuid = defaultNewUuid,
    sponsoredSnapshot,
  } = {},
) {
  const cleanStagingRoot = String(stagingRoot).replace(/\/+$/, '')
  const cleanSourceRoot = String(sourceRoot).replace(/\/+$/, '')
  const stagedFiles = []

  try {
    const coverIdMap = await stageAssetDirectory(sourceVfs, stagingVfs, {
      sourceRoot: cleanSourceRoot,
      stagingRoot: cleanStagingRoot,
      directory: 'covers',
      entries: collectCoverEntries(sourceArticle),
      allowedFormats: ALLOWED_COVER_FORMATS,
      makeUuid: newUuid,
      stagedFiles,
    })
    const diagramIdMap = await stageAssetDirectory(sourceVfs, stagingVfs, {
      sourceRoot: cleanSourceRoot,
      stagingRoot: cleanStagingRoot,
      directory: 'inline-images',
      entries: collectDiagramEntries(sourceArticle),
      allowedFormats: ALLOWED_DIAGRAM_FORMATS,
      makeUuid: newUuid,
      stagedFiles,
    })

    const title = resolveStagedTitle(sourceArticle, { titleSuffix, existingTitles })
    const article = remapDuplicatedArticle(sourceArticle, {
      coverIdMap,
      diagramIdMap,
      title,
      now,
      newId,
      newUuid,
      sponsoredSnapshot,
    })

    const { history = [], ...body } = article
    const articleDirRel = `articles/${article.id}`
    await stagingVfs.mkdir(`${cleanStagingRoot}/${articleDirRel}`, { recursive: true })

    const articleRelPath = `${articleDirRel}/article.json`
    const articleStagedPath = `${cleanStagingRoot}/${articleRelPath}`
    await stagingVfs.writeFile(articleStagedPath, TEXT.encode(JSON.stringify(body, null, 2)))
    stagedFiles.push({ relPath: articleRelPath, stagedPath: articleStagedPath })

    const historyRelPath = `${articleDirRel}/history.json`
    const historyStagedPath = `${cleanStagingRoot}/${historyRelPath}`
    await stagingVfs.writeFile(historyStagedPath, TEXT.encode(JSON.stringify(history)))
    stagedFiles.push({ relPath: historyRelPath, stagedPath: historyStagedPath })

    return { article, stagedFiles }
  } catch (err) {
    await Promise.all(stagedFiles.map(f => stagingVfs.rm(f.stagedPath, { force: true }).catch(() => {})))
    throw err
  }
}

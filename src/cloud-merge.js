// Pure entity-level, 4-shared-JSON, and file-level 3-way merge planning engine.
// Zero node: imports and zero formal workspace mutations.
import { newId as defaultNewId } from './article.js'
import { collectCoverEntries, collectDiagramEntries } from './article-duplicate-core.js'
import { stripSecrets } from './backup.js'
import { DELETE_WINS_GROWTH_KEYS, growthKeys } from './review-growth/sync.js'

const SHARED_JSON_PATHS = new Set([
  'index.json',
  'images/index.json',
  'prep.json',
  'insights.json',
])

const ARTICLE_PATH_RE = /^articles\/([^/]+)\/(.+)$/
const LIBRARY_IMAGE_RE = /^images\/([^/]+)\.([^/.]+)$/
const PREP_ASSET_PATH_RE = /^prep-assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/i
const LOCAL_PREP_REF_RE = /(?:^|[^\w-])(prep-assets[/\\]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp))(?=$|[^a-zA-Z0-9_-])/gi
const URL_PREP_REF_RE = /(\/?dsh-xiaoyue-write-flow\/prep\/assets\?[^\s)"'<>#]+)/gi
const UUID_CI_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREP_EXTS = new Set(['png', 'jpg', 'gif', 'webp'])

const INDEX_RESERVED_KEYS = new Set(['format', 'order', 'currentId', 'deleting'])
const PREP_RESERVED_KEYS = new Set(['bags', 'notes'])
const LIBRARY_RESERVED_KEYS = new Set(['assets'])
const INSIGHTS_RESERVED_KEYS = new Set([
  'tendency', 'growth', 'matches', 'hooks', 'details', 'experiments', 'lessons', 'lessonImports',
  ...growthKeys,
])

const DEFAULT_IGNORE_CONFLICT_KEYS = new Set(['id', 'createdAt', 'updatedAt'])
const DEFAULT_ATOMIC_OBJECT_KEYS = new Set(['parentRef', 'image', 'link'])
const INSIGHTS_MANUAL_DETAIL_KEYS = new Set(['topic', 'articleKey'])

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const cloneValue = value => (value === undefined ? undefined : structuredClone(value))

function toRecordMap(input) {
  if (input instanceof Map) return new Map(input)
  if (!isPlainObject(input)) return new Map()
  return new Map(Object.entries(input))
}

function toDate(now) {
  const raw = typeof now === 'function' ? now() : now
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? new Date() : raw
  if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return new Date()
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatUtcFileStamp(date) {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`
}

function formatUtcHumanStamp(date) {
  return `${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
}

function sanitizeToken(value, fallback = 'local', maxLen = 16) {
  const cleaned = String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen)
  return cleaned || fallback
}

function deepEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const keysA = Object.keys(a).filter(k => a[k] !== undefined)
  const keysB = Object.keys(b).filter(k => b[k] !== undefined)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || b[key] === undefined) return false
    if (!deepEqual(a[key], b[key])) return false
  }
  return true
}

function threeWayValue(baseVal, localVal, remoteVal) {
  if (deepEqual(localVal, remoteVal)) {
    return { value: cloneValue(remoteVal), conflict: false }
  }
  if (deepEqual(localVal, baseVal)) {
    return { value: cloneValue(remoteVal), conflict: false }
  }
  if (deepEqual(remoteVal, baseVal)) {
    return { value: cloneValue(localVal), conflict: false }
  }
  return { value: cloneValue(remoteVal), localValue: cloneValue(localVal), conflict: true }
}

function pickTimestamp(localTs, remoteTs) {
  if (typeof localTs === 'string' && typeof remoteTs === 'string') {
    return localTs >= remoteTs ? localTs : remoteTs
  }
  return remoteTs ?? localTs
}

function mergePlainObjects(baseObj, localObj, remoteObj, options = {}) {
  const {
    ignoreConflictKeys = DEFAULT_IGNORE_CONFLICT_KEYS,
    atomicKeys = DEFAULT_ATOMIC_OBJECT_KEYS,
    excludeKeys = null,
    recurseNested = true,
  } = options

  const keys = new Set([
    ...Object.keys(isPlainObject(baseObj) ? baseObj : {}),
    ...Object.keys(isPlainObject(localObj) ? localObj : {}),
    ...Object.keys(isPlainObject(remoteObj) ? remoteObj : {}),
  ])

  const merged = {}
  let conflict = false

  for (const key of keys) {
    if (excludeKeys?.has(key)) continue
    const bVal = isPlainObject(baseObj) ? baseObj[key] : undefined
    const lVal = isPlainObject(localObj) ? localObj[key] : undefined
    const rVal = isPlainObject(remoteObj) ? remoteObj[key] : undefined

    if (key === 'updatedAt') {
      const ts = pickTimestamp(lVal, rVal)
      if (ts !== undefined) merged[key] = ts
      continue
    }
    if (key === 'createdAt') {
      const ts = bVal ?? rVal ?? lVal
      if (ts !== undefined) merged[key] = ts
      continue
    }
    if (ignoreConflictKeys?.has(key)) {
      const val = rVal !== undefined ? rVal : lVal
      if (val !== undefined) merged[key] = cloneValue(val)
      continue
    }

    if (
      recurseNested
      && !atomicKeys?.has(key)
      && isPlainObject(lVal)
      && isPlainObject(rVal)
      && (bVal === undefined || isPlainObject(bVal))
    ) {
      const nested = mergePlainObjects(bVal, lVal, rVal, options)
      merged[key] = nested.value
      if (nested.conflict) conflict = true
      continue
    }

    const res = threeWayValue(bVal, lVal, rVal)
    if (res.conflict) conflict = true
    if (res.value !== undefined) merged[key] = res.value
  }

  return { value: merged, conflict }
}

function stripKeys(obj, keysToStrip) {
  if (!isPlainObject(obj)) return obj
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (!keysToStrip.has(k) && v !== undefined) out[k] = v
  }
  return out
}

function recordChangedExcludingKeys(record, baseRecord, ignoredKeys = new Set(['updatedAt', 'createdAt'])) {
  if (!baseRecord) return true
  return !deepEqual(stripKeys(record, ignoredKeys), stripKeys(baseRecord, ignoredKeys))
}

function refKeyFromParent(ref) {
  switch (ref?.kind) {
    case 'cover': return `cover:${ref.articleId}:${ref.imageId}`
    case 'inline': return `inline:${ref.articleId}:${ref.diagramId}`
    case 'body': return `body:${ref.articleId}:${ref.blockId}:${ref.index}`
    case 'asset': return `asset:${ref.assetId}`
    default: return ''
  }
}

function allocateConflictPath(relPath, deviceShortId, fileStamp, usedPaths) {
  const slash = relPath.lastIndexOf('/')
  const dir = slash >= 0 ? relPath.slice(0, slash + 1) : ''
  const base = slash >= 0 ? relPath.slice(slash + 1) : relPath
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''

  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `-${n}`
    const candidate = `${dir}${stem}.conflict-${deviceShortId}-${fileStamp}${suffix}${ext}`
    if (!usedPaths.has(candidate)) {
      usedPaths.add(candidate)
      return candidate
    }
  }
}

function withConflictPrefix(text, prefix = '【冲突副本】', emptyFallback = '【冲突副本】') {
  const s = String(text ?? '').trim()
  if (!s) return emptyFallback
  return s.startsWith(prefix) ? s : `${prefix}${s}`
}

function withConflictSuffix(title, suffix = '（冲突副本）', maxLen = 120) {
  const base = String(title ?? '').trim() || '未命名素材'
  if (base.endsWith(suffix)) return base.slice(0, maxLen)
  let out = ''
  for (const ch of base) {
    if (out.length + ch.length + suffix.length > maxLen) break
    out += ch
  }
  return `${out}${suffix}`
}

function articleAssetPaths(article) {
  if (!isPlainObject(article)) return []
  const paths = []
  for (const entry of collectCoverEntries(article)) {
    if (entry?.id && entry?.format) paths.push(`covers/${entry.id}.${entry.format}`)
  }
  for (const entry of collectDiagramEntries(article)) {
    if (entry?.id && entry?.format) paths.push(`inline-images/${entry.id}.${entry.format}`)
  }
  return [...new Set(paths)]
}

function extractPrepRefsFromText(text) {
  if (typeof text !== 'string' || !text) return []
  const refs = []
  LOCAL_PREP_REF_RE.lastIndex = 0
  let match
  while ((match = LOCAL_PREP_REF_RE.exec(text)) !== null) {
    refs.push({ assetId: match[2].toLowerCase(), ext: match[3].toLowerCase() })
  }
  URL_PREP_REF_RE.lastIndex = 0
  while ((match = URL_PREP_REF_RE.exec(text)) !== null) {
    const raw = match[1]
    const qIdx = raw.indexOf('?')
    if (qIdx === -1) continue
    const params = new URLSearchParams(raw.slice(qIdx + 1).replace(/&amp;/g, '&'))
    const idParam = (params.get('id') || '').trim().toLowerCase()
    if (!UUID_CI_RE.test(idParam)) continue
    const extParam = (params.get('ext') || '').trim().toLowerCase()
    if (extParam && !PREP_EXTS.has(extParam)) continue
    refs.push({ assetId: idParam, ext: extParam || null })
  }
  return refs
}

function collectPrepAssetRefsFromPrep(prepObj) {
  const exactPaths = new Set()
  const assetIds = new Set()
  const recordText = text => {
    for (const ref of extractPrepRefsFromText(text)) {
      assetIds.add(ref.assetId)
      if (ref.ext) exactPaths.add(`prep-assets/${ref.assetId}.${ref.ext}`)
    }
  }
  for (const note of prepObj?.notes ?? []) {
    if (note?.image?.assetId) {
      const id = String(note.image.assetId).toLowerCase()
      const ext = note.image.ext ? String(note.image.ext).toLowerCase() : null
      assetIds.add(id)
      if (ext) exactPaths.add(`prep-assets/${id}.${ext}`)
    }
    recordText(note?.text)
  }
  for (const bag of prepObj?.bags ?? []) {
    recordText(bag?.title)
    recordText(bag?.brief?.partner)
    recordText(bag?.brief?.sellingPoints)
    recordText(bag?.brief?.rawText)
  }
  return { exactPaths, assetIds }
}

function collectPrepRefsFromBlocks(blocks, exactPaths, assetIds) {
  for (const block of blocks ?? []) {
    for (const text of [block?.text, block?.prev]) {
      for (const ref of extractPrepRefsFromText(text)) {
        assetIds.add(ref.assetId)
        if (ref.ext) exactPaths.add(`prep-assets/${ref.assetId}.${ref.ext}`)
      }
    }
  }
}

function allPathsDifferOrMissing(paths, mapA, mapB) {
  for (const p of paths) {
    const a = mapA.get(p)?.sha256 ?? null
    const b = mapB.get(p)?.sha256 ?? null
    if (a !== b) return true
  }
  return false
}

function isArticleEntityModified(articleFiles, refAssets, sideFiles, baseFiles) {
  for (const p of articleFiles) {
    if ((sideFiles.get(p)?.sha256 ?? null) !== (baseFiles.get(p)?.sha256 ?? null)) return true
  }
  for (const p of refAssets) {
    if ((sideFiles.get(p)?.sha256 ?? null) !== (baseFiles.get(p)?.sha256 ?? null)) return true
  }
  return false
}

function areSetsEqual(a, b) {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

function bindingKey(b) {
  return `${b?.target ?? ''}\0${b?.articleId ?? ''}\0${b?.bagId ?? ''}\0${b?.blockId ?? ''}`
}

function mergeBindingsThreeWay(baseBindings = [], localBindings = [], remoteBindings = []) {
  const toMap = list => new Map((Array.isArray(list) ? list : []).map(b => [bindingKey(b), b]))
  const baseMap = toMap(baseBindings)
  const localMap = toMap(localBindings)
  const remoteMap = toMap(remoteBindings)
  const allKeys = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])
  const out = []

  for (const key of allKeys) {
    const inBase = baseMap.has(key)
    const inLocal = localMap.has(key)
    const inRemote = remoteMap.has(key)
    if (inLocal && inRemote) {
      out.push(cloneValue(remoteMap.get(key)))
    } else if (inLocal && !inRemote && !inBase) {
      out.push(cloneValue(localMap.get(key)))
    } else if (!inLocal && inRemote && !inBase) {
      out.push(cloneValue(remoteMap.get(key)))
    }
    // If present in base and absent on one side -> single-side removal wins.
  }
  return out
}

function stripSavedAt(value) {
  if (!isPlainObject(value)) return value
  const copy = {}
  for (const [k, v] of Object.entries(value)) {
    if (k !== 'savedAt') copy[k] = v
  }
  return copy
}

function mergeLessonValue(bVal, lVal, rVal) {
  const res = threeWayValue(bVal, lVal, rVal)
  if (!res.conflict || !isPlainObject(lVal) || !isPlainObject(rVal)) return res
  // 两端离线收藏同一句（内容哈希 ID 相同），仅本机 savedAt 时间戳不同时自动合并，确定性保留较早的 savedAt。
  if (!deepEqual(stripSavedAt(lVal), stripSavedAt(rVal))) return res
  const lTime = typeof lVal.savedAt === 'string' && lVal.savedAt ? lVal.savedAt : ''
  const rTime = typeof rVal.savedAt === 'string' && rVal.savedAt ? rVal.savedAt : ''
  const earliest = lTime && rTime ? (lTime <= rTime ? lTime : rTime) : (lTime || rTime)
  const merged = cloneValue(rVal)
  if (earliest) merged.savedAt = earliest
  else delete merged.savedAt
  return { value: merged, conflict: false }
}

function mergeKeyedDict(baseDict, localDict, remoteDict, { preferDeleteOnConflict = false, mergeValue = threeWayValue } = {}) {
  const bMap = isPlainObject(baseDict) ? baseDict : {}
  const lMap = isPlainObject(localDict) ? localDict : {}
  const rMap = isPlainObject(remoteDict) ? remoteDict : {}
  const keys = new Set([...Object.keys(bMap), ...Object.keys(lMap), ...Object.keys(rMap)])
  const merged = {}
  const preserved = {}
  let conflict = false

  for (const key of keys) {
    const bVal = Object.hasOwn(bMap, key) ? bMap[key] : undefined
    const lVal = Object.hasOwn(lMap, key) ? lMap[key] : undefined
    const rVal = Object.hasOwn(rMap, key) ? rMap[key] : undefined
    if (preferDeleteOnConflict && bVal !== undefined) {
      if (lVal === undefined && rVal !== undefined && !deepEqual(rVal, bVal)) {
        conflict = true
        preserved[key] = cloneValue(rVal)
        continue
      }
      if (rVal === undefined && lVal !== undefined && !deepEqual(lVal, bVal)) {
        conflict = true
        preserved[key] = cloneValue(lVal)
        continue
      }
    }
    const res = mergeValue(bVal, lVal, rVal)
    if (res.conflict) conflict = true
    if (res.value !== undefined) merged[key] = res.value
  }
  return { merged, conflict, preserved }
}

function rebuildOrder(survivingIds, remoteOrder = [], localOrder = []) {
  const result = []
  const seen = new Set()

  for (const id of Array.isArray(remoteOrder) ? remoteOrder : []) {
    if (survivingIds.has(id) && !seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }

  const localList = Array.isArray(localOrder) ? localOrder : []
  for (let i = 0; i < localList.length; i++) {
    const id = localList[i]
    if (!survivingIds.has(id) || seen.has(id)) continue

    let inserted = false
    for (let prev = i - 1; prev >= 0; prev--) {
      const anchorIdx = result.indexOf(localList[prev])
      if (anchorIdx !== -1) {
        result.splice(anchorIdx + 1, 0, id)
        inserted = true
        break
      }
    }
    if (!inserted) {
      let minAnchorIdx = Infinity
      for (let next = i + 1; next < localList.length; next++) {
        const anchorIdx = result.indexOf(localList[next])
        if (anchorIdx !== -1 && anchorIdx < minAnchorIdx) {
          minAnchorIdx = anchorIdx
        }
      }
      if (minAnchorIdx !== Infinity) {
        result.splice(minAnchorIdx, 0, id)
        inserted = true
      }
    }
    if (!inserted) result.push(id)
    seen.add(id)
  }

  for (const id of [...survivingIds].sort()) {
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

async function resolveArticleEntities({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readBaseJson,
  readLocalJson,
  readRemoteJson,
  displayDevice,
  humanStamp,
  handledPaths,
  pushSet,
  pullMap,
  pushDeleteSet,
  pullDeleteSet,
  revivedSet,
  pendingConflicts,
  summaryConflicts,
}) {
  const articleMap = new Map()
  const addPath = rel => {
    const match = ARTICLE_PATH_RE.exec(rel)
    if (!match) return
    const id = match[1]
    if (!articleMap.has(id)) articleMap.set(id, new Set())
    articleMap.get(id).add(rel)
  }
  for (const p of baseFiles.keys()) addPath(p)
  for (const p of localFiles.keys()) addPath(p)
  for (const p of remoteFiles.keys()) addPath(p)

  const survivingArticleIds = new Set()
  const survivingArticlesContent = new Map()
  const requiredRemoteAssets = new Set()
  const requiredLocalAssets = new Set()
  const survivingReferencedAssets = new Set()
  const conflictDiscardableAssets = new Set()
  let hasArticleConflict = false
  let anyArticleChanged = false

  for (const [id, paths] of [...articleMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const p of paths) handledPaths.add(p)

    const baseHas = [...paths].some(p => baseFiles.has(p))
    const localHas = [...paths].some(p => localFiles.has(p))
    const remoteHas = [...paths].some(p => remoteFiles.has(p))

    const articleJsonPath = `articles/${id}/article.json`
    const historyJsonPath = `articles/${id}/history.json`

    const baseArticle = baseHas && baseFiles.has(articleJsonPath) ? await readBaseJson(articleJsonPath) : null
    const localArticle = localHas && localFiles.has(articleJsonPath) ? await readLocalJson(articleJsonPath) : null
    const remoteArticle = remoteHas && remoteFiles.has(articleJsonPath) ? await readRemoteJson(articleJsonPath) : null

    const baseRefAssets = new Set(articleAssetPaths(baseArticle))
    const localRefAssets = new Set(articleAssetPaths(localArticle))
    const remoteRefAssets = new Set(articleAssetPaths(remoteArticle))

    const localModified = baseHas && localHas
      ? isArticleEntityModified(paths, localRefAssets, localFiles, baseFiles)
      : false
    const remoteModified = baseHas && remoteHas
      ? isArticleEntityModified(paths, remoteRefAssets, remoteFiles, baseFiles)
      : false

    const keepLocal = () => {
      survivingArticleIds.add(id)
      if (localArticle) survivingArticlesContent.set(id, { article: localArticle, historyPath: historyJsonPath, side: 'local' })
      for (const p of paths) {
        if (localFiles.has(p)) {
          if (localFiles.get(p).sha256 !== remoteFiles.get(p)?.sha256) pushSet.add(p)
          if (remoteTombstones.has(p)) revivedSet.add(p)
        } else if (remoteFiles.has(p) && baseFiles.has(p)) {
          pushDeleteSet.add(p)
        }
      }
      for (const assetPath of localRefAssets) {
        survivingReferencedAssets.add(assetPath)
        if (localFiles.has(assetPath)) {
          if (localFiles.get(assetPath).sha256 !== remoteFiles.get(assetPath)?.sha256) {
            requiredLocalAssets.add(assetPath)
          }
          if (remoteTombstones.has(assetPath)) revivedSet.add(assetPath)
        }
      }
    }

    const keepRemote = () => {
      survivingArticleIds.add(id)
      if (remoteArticle) survivingArticlesContent.set(id, { article: remoteArticle, historyPath: historyJsonPath, side: 'remote' })
      for (const p of paths) {
        if (remoteFiles.has(p)) {
          if (remoteFiles.get(p).sha256 !== localFiles.get(p)?.sha256) {
            const meta = remoteFiles.get(p)
            pullMap.set(p, { path: p, sha256: meta.sha256, size: meta.size })
          }
        } else if (localFiles.has(p)) {
          pullDeleteSet.add(p)
        }
      }
      for (const assetPath of remoteRefAssets) {
        survivingReferencedAssets.add(assetPath)
        if (remoteFiles.has(assetPath) && remoteFiles.get(assetPath).sha256 !== localFiles.get(assetPath)?.sha256) {
          requiredRemoteAssets.add(assetPath)
        }
      }
    }

    if (!baseHas) {
      if (localHas && !remoteHas) {
        anyArticleChanged = true
        keepLocal()
      } else if (!localHas && remoteHas) {
        anyArticleChanged = true
        keepRemote()
      } else if (localHas && remoteHas) {
        const sameOwn = !allPathsDifferOrMissing(paths, localFiles, remoteFiles)
        const sameAssets = areSetsEqual(localRefAssets, remoteRefAssets)
          && !allPathsDifferOrMissing(localRefAssets, localFiles, remoteFiles)
        if (sameOwn && sameAssets) {
          survivingArticleIds.add(id)
          if (remoteArticle) survivingArticlesContent.set(id, { article: remoteArticle, historyPath: historyJsonPath, side: 'remote' })
          for (const assetPath of remoteRefAssets) survivingReferencedAssets.add(assetPath)
        } else {
          anyArticleChanged = true
          hasArticleConflict = true
          keepRemote()
          for (const assetPath of localRefAssets) {
            if (!remoteRefAssets.has(assetPath)) conflictDiscardableAssets.add(assetPath)
          }
          if (localArticle) {
            const titleSuffix = `（冲突副本 · ${displayDevice} ${humanStamp}）`
            pendingConflicts.push({ kind: 'article', articleId: id, localArticle, titleSuffix })
            summaryConflicts.push({
              kind: 'article',
              sourcePath: articleJsonPath,
              articleId: id,
              titleSuffix,
              detail: `稿件「${localArticle.title || id}」双端均有修改，保留远端版本并将本机版本另存为冲突副本`,
            })
          }
        }
      }
      continue
    }

    // baseHas === true
    if (localHas && !remoteHas) {
      anyArticleChanged = true
      if (localModified) {
        keepLocal()
      } else {
        for (const p of paths) if (localFiles.has(p)) pullDeleteSet.add(p)
      }
    } else if (!localHas && remoteHas) {
      anyArticleChanged = true
      if (remoteModified) {
        keepRemote()
      } else {
        for (const p of paths) if (remoteFiles.has(p)) pushDeleteSet.add(p)
      }
    } else if (!localHas && !remoteHas) {
      anyArticleChanged = true
    } else {
      // localHas && remoteHas
      if (!localModified && !remoteModified) {
        survivingArticleIds.add(id)
        if (remoteArticle) survivingArticlesContent.set(id, { article: remoteArticle, historyPath: historyJsonPath, side: 'remote' })
        for (const assetPath of remoteRefAssets) survivingReferencedAssets.add(assetPath)
      } else if (localModified && !remoteModified) {
        anyArticleChanged = true
        keepLocal()
      } else if (!localModified && remoteModified) {
        anyArticleChanged = true
        keepRemote()
      } else {
        const sameOwn = !allPathsDifferOrMissing(paths, localFiles, remoteFiles)
        const sameAssets = areSetsEqual(localRefAssets, remoteRefAssets)
          && !allPathsDifferOrMissing(localRefAssets, localFiles, remoteFiles)
        if (sameOwn && sameAssets) {
          survivingArticleIds.add(id)
          if (remoteArticle) survivingArticlesContent.set(id, { article: remoteArticle, historyPath: historyJsonPath, side: 'remote' })
          for (const assetPath of remoteRefAssets) survivingReferencedAssets.add(assetPath)
        } else {
          anyArticleChanged = true
          hasArticleConflict = true
          keepRemote()
          for (const assetPath of localRefAssets) {
            if (!remoteRefAssets.has(assetPath)) conflictDiscardableAssets.add(assetPath)
          }
          if (localArticle) {
            const titleSuffix = `（冲突副本 · ${displayDevice} ${humanStamp}）`
            pendingConflicts.push({ kind: 'article', articleId: id, localArticle, titleSuffix })
            summaryConflicts.push({
              kind: 'article',
              sourcePath: articleJsonPath,
              articleId: id,
              titleSuffix,
              detail: `稿件「${localArticle.title || id}」双端均有修改，保留远端版本并将本机版本另存为冲突副本`,
            })
          }
        }
      }
    }
  }

  // Reconcile surviving article cover & inline-image asset files
  for (const assetPath of survivingReferencedAssets) {
    handledPaths.add(assetPath)
    const needRemote = requiredRemoteAssets.has(assetPath)
    const needLocal = requiredLocalAssets.has(assetPath)
    const lSha = localFiles.get(assetPath)?.sha256 ?? null
    const rSha = remoteFiles.get(assetPath)?.sha256 ?? null
    if (lSha === rSha) {
      if (lSha && remoteTombstones.has(assetPath)) revivedSet.add(assetPath)
      continue
    }
    if (needRemote && !needLocal && remoteFiles.has(assetPath)) {
      const meta = remoteFiles.get(assetPath)
      pullMap.set(assetPath, { path: assetPath, sha256: meta.sha256, size: meta.size })
    } else if (needLocal && !needRemote && localFiles.has(assetPath)) {
      pushSet.add(assetPath)
      if (remoteTombstones.has(assetPath)) revivedSet.add(assetPath)
    } else if (remoteFiles.has(assetPath)) {
      const meta = remoteFiles.get(assetPath)
      pullMap.set(assetPath, { path: assetPath, sha256: meta.sha256, size: meta.size })
    } else if (localFiles.has(assetPath)) {
      pushSet.add(assetPath)
      if (remoteTombstones.has(assetPath)) revivedSet.add(assetPath)
    }
  }

  for (const assetPath of conflictDiscardableAssets) {
    if (survivingReferencedAssets.has(assetPath) || remoteFiles.has(assetPath) || !localFiles.has(assetPath)) continue
    handledPaths.add(assetPath)
    pullDeleteSet.add(assetPath)
  }

  return {
    survivingArticleIds,
    survivingArticlesContent,
    hasArticleConflict,
    anyArticleChanged,
  }
}

async function resolveLibraryEntity({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readBaseJson,
  readLocalJson,
  readRemoteJson,
  newUuid,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  pushDeleteSet,
  pullDeleteSet,
  revivedSet,
  pendingConflicts,
  summaryConflicts,
}) {
  const indexRel = 'images/index.json'
  const bMeta = baseFiles.get(indexRel)?.sha256 ?? null
  const lMeta = localFiles.get(indexRel)?.sha256 ?? null
  const rMeta = remoteFiles.get(indexRel)?.sha256 ?? null

  const libImgPaths = new Set()
  for (const map of [baseFiles, localFiles, remoteFiles]) {
    for (const p of map.keys()) {
      if (p !== indexRel && LIBRARY_IMAGE_RE.test(p)) libImgPaths.add(p)
    }
  }

  const anyImgChanged = allPathsDifferOrMissing(libImgPaths, localFiles, baseFiles)
    || allPathsDifferOrMissing(libImgPaths, remoteFiles, baseFiles)
    || allPathsDifferOrMissing(libImgPaths, localFiles, remoteFiles)

  if (bMeta === lMeta && lMeta === rMeta && !anyImgChanged) {
    if (lMeta !== null) handledPaths.add(indexRel)
    for (const p of libImgPaths) handledPaths.add(p)
    return
  }

  if (!bMeta && !lMeta && !rMeta && libImgPaths.size === 0) return
  if (lMeta === null && rMeta === null && bMeta !== null) {
    handledPaths.add(indexRel)
    return
  }

  handledPaths.add(indexRel)
  const baseDoc = bMeta ? await readBaseJson(indexRel) : null
  const localDoc = lMeta ? await readLocalJson(indexRel) : null
  const remoteDoc = rMeta ? await readRemoteJson(indexRel) : null

  const toAssetMap = doc => new Map((Array.isArray(doc?.assets) ? doc.assets : []).map(a => [a.id, a]))
  const baseAssets = toAssetMap(baseDoc)
  const localAssets = toAssetMap(localDoc)
  const remoteAssets = toAssetMap(remoteDoc)

  const allAssetIds = new Set([...baseAssets.keys(), ...localAssets.keys(), ...remoteAssets.keys()])
  const mergedAssets = []
  const conflictCopies = []

  const assetImgPath = asset => (asset?.id && asset?.format ? `images/${asset.id}.${asset.format}` : null)

  for (const id of allAssetIds) {
    const bAsset = baseAssets.get(id) ?? null
    const lAsset = localAssets.get(id) ?? null
    const rAsset = remoteAssets.get(id) ?? null
    const imgPath = assetImgPath(rAsset ?? lAsset ?? bAsset)
    if (imgPath) handledPaths.add(imgPath)

    const bImgSha = imgPath ? (baseFiles.get(imgPath)?.sha256 ?? null) : null
    const lImgSha = imgPath ? (localFiles.get(imgPath)?.sha256 ?? null) : null
    const rImgSha = imgPath ? (remoteFiles.get(imgPath)?.sha256 ?? null) : null

    const keepLocalAsset = asset => {
      mergedAssets.push(cloneValue(asset))
      if (imgPath && localFiles.has(imgPath)) {
        if (lImgSha !== rImgSha) pushSet.add(imgPath)
        if (remoteTombstones.has(imgPath)) revivedSet.add(imgPath)
      }
    }

    const keepRemoteAsset = asset => {
      mergedAssets.push(cloneValue(asset))
      if (imgPath && remoteFiles.has(imgPath) && lImgSha !== rImgSha) {
        const meta = remoteFiles.get(imgPath)
        pullMap.set(imgPath, { path: imgPath, sha256: meta.sha256, size: meta.size })
      }
    }

    if (lAsset && !rAsset) {
      if (!bAsset) {
        keepLocalAsset(lAsset)
      } else {
        const metaChanged = !deepEqual(lAsset, bAsset)
        const fileChanged = imgPath ? lImgSha !== bImgSha : false
        if (metaChanged || fileChanged) {
          keepLocalAsset(lAsset)
        } else if (imgPath && localFiles.has(imgPath)) {
          pullDeleteSet.add(imgPath)
        }
      }
      continue
    }

    if (!lAsset && rAsset) {
      if (!bAsset) {
        keepRemoteAsset(rAsset)
      } else {
        const metaChanged = !deepEqual(rAsset, bAsset)
        const fileChanged = imgPath ? rImgSha !== bImgSha : false
        if (metaChanged || fileChanged) {
          keepRemoteAsset(rAsset)
        } else if (imgPath && remoteFiles.has(imgPath)) {
          pushDeleteSet.add(imgPath)
        }
      }
      continue
    }

    if (!lAsset && !rAsset) {
      if (imgPath && bImgSha !== null) {
        if (lImgSha && !rImgSha) pullDeleteSet.add(imgPath)
        else if (!lImgSha && rImgSha) pushDeleteSet.add(imgPath)
      }
      continue
    }

    // Both lAsset and rAsset exist
    const imgConflict = Boolean(
      imgPath && lImgSha && rImgSha && lImgSha !== rImgSha
      && (!bImgSha || (lImgSha !== bImgSha && rImgSha !== bImgSha)),
    )

    const mergedBindings = mergeBindingsThreeWay(bAsset?.bindings, lAsset.bindings, rAsset.bindings)
    const fieldsMerge = mergePlainObjects(bAsset, lAsset, rAsset, {
      excludeKeys: new Set(['bindings']),
    })

    if (!fieldsMerge.conflict && !imgConflict) {
      const mergedAsset = {
        ...fieldsMerge.value,
        bindings: mergedBindings,
      }
      mergedAssets.push(mergedAsset)
      if (imgPath) {
        if (lImgSha !== rImgSha) {
          if (rImgSha && (lImgSha === bImgSha || !lImgSha)) {
            const meta = remoteFiles.get(imgPath)
            pullMap.set(imgPath, { path: imgPath, sha256: meta.sha256, size: meta.size })
          } else if (lImgSha && (rImgSha === bImgSha || !rImgSha)) {
            pushSet.add(imgPath)
            if (remoteTombstones.has(imgPath)) revivedSet.add(imgPath)
          }
        } else if (lImgSha && remoteTombstones.has(imgPath)) {
          revivedSet.add(imgPath)
        }
      }
    } else {
      // Conflict on same asset: remote keeps original ID, local copied as new UUID asset + image file
      keepRemoteAsset(rAsset)
      const newAssetId = newUuid()
      const isChainRoot = !lAsset.parentRef || lAsset.chainKey === `asset:${lAsset.id}`
      const newChainKey = isChainRoot
        ? `asset:${newAssetId}`
        : (lAsset.chainKey || refKeyFromParent(lAsset.parentRef) || `asset:${newAssetId}`)
      const newBaseAssetId = lAsset.baseAssetId === lAsset.id ? null : (lAsset.baseAssetId ?? null)
      const newTitle = withConflictSuffix(lAsset.title, '（冲突副本）', 120)
      const newAssetRecord = {
        ...cloneValue(lAsset),
        id: newAssetId,
        chainKey: newChainKey,
        baseAssetId: newBaseAssetId,
        title: newTitle,
      }
      conflictCopies.push(newAssetRecord)
      const format = lAsset.format || 'png'
      const sourceRelPath = `images/${lAsset.id}.${format}`
      const targetRelPath = `images/${newAssetId}.${format}`
      pendingConflicts.push({
        kind: 'library-asset',
        sourceAssetId: lAsset.id,
        format,
        newAssetId,
        newAssetRecord,
        sourceRelPath,
        targetRelPath,
      })
      summaryConflicts.push({
        kind: 'library-asset',
        sourcePath: sourceRelPath,
        conflictPath: targetRelPath,
        assetId: lAsset.id,
        newAssetId,
        detail: `图库素材「${lAsset.title || lAsset.id}」双端修改冲突，已保留远端版本并生成本机副本 ${targetRelPath}`,
      })
    }
  }

  for (const copy of conflictCopies) mergedAssets.push(copy)

  const extra = mergePlainObjects(baseDoc, localDoc, remoteDoc, {
    excludeKeys: LIBRARY_RESERVED_KEYS,
  })
  const mergedDoc = {
    v: extra.value.v ?? remoteDoc?.v ?? localDoc?.v ?? 1,
    ...extra.value,
    assets: mergedAssets,
  }

  const sameRemote = remoteDoc ? deepEqual(mergedDoc, remoteDoc) : false
  const sameLocal = localDoc ? deepEqual(mergedDoc, localDoc) : false
  if (!sameRemote || !sameLocal) {
    mergedJson.set(indexRel, mergedDoc)
    if (!sameRemote) {
      pushSet.add(indexRel)
      if (remoteTombstones.has(indexRel)) revivedSet.add(indexRel)
    } else if (!sameLocal && remoteFiles.has(indexRel)) {
      const meta = remoteFiles.get(indexRel)
      pullMap.set(indexRel, { path: indexRel, sha256: meta.sha256, size: meta.size })
    }
  }
}

function mergePrepCollection(baseList, localList, remoteList, { kind, newId, summaryConflicts }) {
  const toMap = list => new Map((Array.isArray(list) ? list : []).map(item => [item.id, item]))
  const baseMap = toMap(baseList)
  const localMap = toMap(localList)
  const remoteMap = toMap(remoteList)
  const ids = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])

  const merged = []
  const copies = []
  for (const id of ids) {
    const bItem = baseMap.get(id) ?? null
    const lItem = localMap.get(id) ?? null
    const rItem = remoteMap.get(id) ?? null

    if (lItem && !rItem) {
      if (!bItem || recordChangedExcludingKeys(lItem, bItem)) {
        merged.push(cloneValue(lItem))
      }
      continue
    }
    if (!lItem && rItem) {
      if (!bItem || recordChangedExcludingKeys(rItem, bItem)) {
        merged.push(cloneValue(rItem))
      }
      continue
    }
    if (!lItem && !rItem) continue

    const res = mergePlainObjects(bItem, lItem, rItem)
    if (!res.conflict) {
      merged.push(res.value)
    } else {
      merged.push(cloneValue(rItem))
      const copy = cloneValue(lItem)
      copy.id = newId(kind === 'bag' ? 'bag' : 'note')
      if (kind === 'bag') {
        copy.title = withConflictPrefix(copy.title, '【冲突副本】', '【冲突副本】未命名选题')
      } else {
        copy.text = withConflictPrefix(copy.text, '【冲突副本】', '【冲突副本】')
      }
      copies.push(copy)
      summaryConflicts.push({
        kind: `prep-${kind}`,
        sourcePath: 'prep.json',
        detail: `备稿${kind === 'bag' ? '选题袋' : '纸条'}（${id}）双端修改同一字段，已保留远端并创建本机冲突副本（${copy.id}）`,
      })
    }
  }
  return [...merged, ...copies]
}

async function collectPrepRefsForArticle({
  id,
  article,
  side,
  localFiles,
  remoteFiles,
  readLocalJson,
  readRemoteJson,
  prepAssetPaths,
  exactPaths,
  assetIds,
}) {
  collectPrepRefsFromBlocks(article?.blocks, exactPaths, assetIds)
  const hasUnresolved = assetIds.size === 0 || [...prepAssetPaths].some(p => {
    const m = PREP_ASSET_PATH_RE.exec(p)
    return m && !exactPaths.has(p) && !assetIds.has(m[1].toLowerCase())
  })
  if (!hasUnresolved) return
  const reader = side === 'local' ? readLocalJson : readRemoteJson
  const histPath = `articles/${id}/history.json`
  const hasHist = side === 'local' ? localFiles.has(histPath) : remoteFiles.has(histPath)
  if (!hasHist) return
  const hist = await reader(histPath)
  if (Array.isArray(hist)) {
    for (const entry of hist) collectPrepRefsFromBlocks(entry?.blocks, exactPaths, assetIds)
  }
}

async function resolvePrepEntity({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readBaseJson,
  readLocalJson,
  readRemoteJson,
  survivingArticlesContent,
  pendingConflicts,
  newId,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  pushDeleteSet,
  pullDeleteSet,
  revivedSet,
  summaryConflicts,
}) {
  const prepRel = 'prep.json'
  const bSha = baseFiles.get(prepRel)?.sha256 ?? null
  const lSha = localFiles.get(prepRel)?.sha256 ?? null
  const rSha = remoteFiles.get(prepRel)?.sha256 ?? null

  const prepAssetPaths = new Set()
  for (const map of [baseFiles, localFiles, remoteFiles]) {
    for (const p of map.keys()) {
      if (PREP_ASSET_PATH_RE.test(p)) prepAssetPaths.add(p)
    }
  }
  const anyAssetChanged = allPathsDifferOrMissing(prepAssetPaths, localFiles, baseFiles)
    || allPathsDifferOrMissing(prepAssetPaths, remoteFiles, baseFiles)
    || allPathsDifferOrMissing(prepAssetPaths, localFiles, remoteFiles)

  if (bSha === lSha && lSha === rSha && !anyAssetChanged) {
    if (lSha !== null) handledPaths.add(prepRel)
    for (const p of prepAssetPaths) handledPaths.add(p)
    return
  }

  let mergedPrep = null
  if (lSha !== null || rSha !== null) {
    handledPaths.add(prepRel)
    const baseDoc = bSha ? await readBaseJson(prepRel) : null
    const localDoc = lSha ? await readLocalJson(prepRel) : null
    const remoteDoc = rSha ? await readRemoteJson(prepRel) : null

    if (localDoc && !remoteDoc) {
      if (!baseDoc || recordChangedExcludingKeys(localDoc, baseDoc)) {
        mergedPrep = localDoc
        if (lSha !== rSha) {
          pushSet.add(prepRel)
          if (remoteTombstones.has(prepRel)) revivedSet.add(prepRel)
        }
      } else {
        pullDeleteSet.add(prepRel)
      }
    } else if (!localDoc && remoteDoc) {
      if (!baseDoc || recordChangedExcludingKeys(remoteDoc, baseDoc)) {
        mergedPrep = remoteDoc
        if (rSha !== lSha) {
          const meta = remoteFiles.get(prepRel)
          pullMap.set(prepRel, { path: prepRel, sha256: meta.sha256, size: meta.size })
        }
      } else {
        pushDeleteSet.add(prepRel)
      }
    } else if (localDoc && remoteDoc) {
      const bags = mergePrepCollection(baseDoc?.bags, localDoc.bags, remoteDoc.bags, {
        kind: 'bag',
        newId,
        summaryConflicts,
      })
      const notes = mergePrepCollection(baseDoc?.notes, localDoc.notes, remoteDoc.notes, {
        kind: 'note',
        newId,
        summaryConflicts,
      })
      const bagIds = new Set(bags.map(b => b.id))
      for (const note of notes) {
        if (note.bagId && !bagIds.has(note.bagId)) {
          note.bagId = null
          note.pinned = false
        }
      }
      const extra = mergePlainObjects(baseDoc, localDoc, remoteDoc, { excludeKeys: PREP_RESERVED_KEYS })
      mergedPrep = {
        v: extra.value.v ?? remoteDoc.v ?? localDoc.v ?? 1,
        ...extra.value,
        bags,
        notes,
      }
      const sameRemote = deepEqual(mergedPrep, remoteDoc)
      const sameLocal = deepEqual(mergedPrep, localDoc)
      if (!sameRemote || !sameLocal) {
        mergedJson.set(prepRel, mergedPrep)
        if (!sameRemote) {
          pushSet.add(prepRel)
          if (remoteTombstones.has(prepRel)) revivedSet.add(prepRel)
        } else if (!sameLocal) {
          const meta = remoteFiles.get(prepRel)
          pullMap.set(prepRel, { path: prepRel, sha256: meta.sha256, size: meta.size })
        }
      }
    }
  }

  // Protect all prep-assets/* referenced by surviving prep.json, surviving articles, or conflicted local articles
  const { exactPaths, assetIds } = collectPrepAssetRefsFromPrep(mergedPrep)
  if (prepAssetPaths.size > 0) {
    for (const [id, info] of survivingArticlesContent) {
      await collectPrepRefsForArticle({
        id,
        article: info.article,
        side: info.side,
        localFiles,
        remoteFiles,
        readLocalJson,
        readRemoteJson,
        prepAssetPaths,
        exactPaths,
        assetIds,
      })
    }
    for (const conflict of pendingConflicts) {
      if (conflict.kind !== 'article') continue
      await collectPrepRefsForArticle({
        id: conflict.articleId,
        article: conflict.localArticle,
        side: 'local',
        localFiles,
        remoteFiles,
        readLocalJson,
        readRemoteJson,
        prepAssetPaths,
        exactPaths,
        assetIds,
      })
    }
  }

  for (const p of prepAssetPaths) {
    const m = PREP_ASSET_PATH_RE.exec(p)
    const isReferenced = exactPaths.has(p) || (m && assetIds.has(m[1].toLowerCase()))
    if (!isReferenced) continue

    handledPaths.add(p)
    const lMeta = localFiles.get(p) ?? null
    const rMeta = remoteFiles.get(p) ?? null
    const bMeta = baseFiles.get(p) ?? null
    if (lMeta?.sha256 === rMeta?.sha256) {
      if (lMeta && remoteTombstones.has(p)) revivedSet.add(p)
      continue
    }
    if (lMeta && !rMeta) {
      pushSet.add(p)
      if (bMeta || remoteTombstones.has(p)) revivedSet.add(p)
    } else if (!lMeta && rMeta) {
      pullMap.set(p, { path: p, sha256: rMeta.sha256, size: rMeta.size })
    } else if (lMeta && rMeta) {
      if (bMeta && lMeta.sha256 === bMeta.sha256) {
        pullMap.set(p, { path: p, sha256: rMeta.sha256, size: rMeta.size })
      } else if (bMeta && rMeta.sha256 === bMeta.sha256) {
        pushSet.add(p)
        if (remoteTombstones.has(p)) revivedSet.add(p)
      } else {
        // Both modified same binary file: leave for conflict copy via handledPaths unset
        handledPaths.delete(p)
      }
    }
  }
}

function mergeInsightsDetails(baseList, localList, remoteList) {
  const toMap = list => new Map((Array.isArray(list) ? list : []).map(item => [item.key, item]))
  const baseMap = toMap(baseList)
  const localMap = toMap(localList)
  const remoteMap = toMap(remoteList)
  const keys = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])

  const merged = []
  let conflict = false

  for (const key of keys) {
    const bItem = baseMap.get(key) ?? null
    const lItem = localMap.get(key) ?? null
    const rItem = remoteMap.get(key) ?? null

    if (lItem && !rItem) {
      if (!bItem || !deepEqual(lItem, bItem)) merged.push(cloneValue(lItem))
      continue
    }
    if (!lItem && rItem) {
      if (!bItem || !deepEqual(rItem, bItem)) merged.push(cloneValue(rItem))
      continue
    }
    if (!lItem && !rItem) continue

    const bStats = stripKeys(bItem, INSIGHTS_MANUAL_DETAIL_KEYS)
    const lStats = stripKeys(lItem, INSIGHTS_MANUAL_DETAIL_KEYS)
    const rStats = stripKeys(rItem, INSIGHTS_MANUAL_DETAIL_KEYS)
    const statsRes = threeWayValue(bItem ? bStats : undefined, lStats, rStats)
    if (statsRes.conflict) conflict = true

    const out = cloneValue(statsRes.value)
    for (const manualKey of INSIGHTS_MANUAL_DETAIL_KEYS) {
      const mRes = threeWayValue(bItem?.[manualKey], lItem[manualKey], rItem[manualKey])
      if (mRes.conflict) conflict = true
      if (mRes.value !== undefined) out[manualKey] = mRes.value
    }
    merged.push(out)
  }

  return { merged, conflict }
}

function mergeInsightsExperiments(baseList, localList, remoteList, newUuid, summaryConflicts) {
  const toMap = list => new Map((Array.isArray(list) ? list : []).map(item => [item.id, item]))
  const baseMap = toMap(baseList)
  const localMap = toMap(localList)
  const remoteMap = toMap(remoteList)
  const ids = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])

  const merged = []
  const copies = []
  for (const id of ids) {
    const bItem = baseMap.get(id) ?? null
    const lItem = localMap.get(id) ?? null
    const rItem = remoteMap.get(id) ?? null

    if (lItem && !rItem) {
      if (!bItem || !deepEqual(lItem, bItem)) merged.push(cloneValue(lItem))
      continue
    }
    if (!lItem && rItem) {
      if (!bItem || !deepEqual(rItem, bItem)) merged.push(cloneValue(rItem))
      continue
    }
    if (!lItem && !rItem) continue

    const res = mergePlainObjects(bItem, lItem, rItem, { ignoreConflictKeys: new Set(['id']) })
    const draftChangedLocal = !deepEqual(lItem.draftId ?? null, bItem?.draftId ?? null)
    const draftChangedRemote = !deepEqual(rItem.draftId ?? null, bItem?.draftId ?? null)
    const adoptionKeys = ['adoption', 'actual', 'result', 'activeDecisionId']
    const adoptionChangedLocal = adoptionKeys.some(k => !deepEqual(lItem[k], bItem?.[k]))
    const adoptionChangedRemote = adoptionKeys.some(k => !deepEqual(rItem[k], bItem?.[k]))
    const semanticConflict = (draftChangedLocal && adoptionChangedRemote) || (draftChangedRemote && adoptionChangedLocal)
    const decisionDivergence = !semanticConflict
      && !draftChangedLocal
      && !draftChangedRemote
      && Boolean(lItem.activeDecisionId && rItem.activeDecisionId && lItem.activeDecisionId !== rItem.activeDecisionId)
    if (!res.conflict && !semanticConflict) {
      merged.push(res.value)
    } else if (decisionDivergence) {
      merged.push({
        ...cloneValue(rItem),
        decisionConflict: true,
        conflictingDecisionIds: [...new Set([rItem.activeDecisionId, lItem.activeDecisionId].filter(Boolean))],
      })
      summaryConflicts.push({
        kind: 'insights-decision-fork',
        sourcePath: 'insights.json',
        detail: `复盘实验（${id}）两端各自保存了不同判断，已保留两条历史记录并标记待确认，确认前不计入规律`,
      })
    } else {
      merged.push(cloneValue(rItem))
      const copy = { ...cloneValue(lItem), id: newUuid() }
      copies.push(copy)
      summaryConflicts.push({
        kind: 'insights-experiment',
        sourcePath: 'insights.json',
        detail: `复盘实验条目（${id}）双端冲突，已保留远端并将本机版本复制为新条目 ${copy.id}`,
      })
    }
  }
  return [...merged, ...copies]
}

async function resolveInsightsEntity({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readBaseJson,
  readLocalJson,
  readRemoteJson,
  deviceShortId,
  fileStamp,
  usedPaths,
  newUuid,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  pushDeleteSet,
  pullDeleteSet,
  revivedSet,
  summaryConflicts,
}) {
  const rel = 'insights.json'
  const bSha = baseFiles.get(rel)?.sha256 ?? null
  const lSha = localFiles.get(rel)?.sha256 ?? null
  const rSha = remoteFiles.get(rel)?.sha256 ?? null

  if (bSha === lSha && lSha === rSha) {
    if (lSha !== null) handledPaths.add(rel)
    return
  }
  if (!bSha && !lSha && !rSha) return
  if (lSha === null && rSha === null) {
    handledPaths.add(rel)
    return
  }

  handledPaths.add(rel)
  const baseDoc = bSha ? await readBaseJson(rel) : null
  const localDoc = lSha ? await readLocalJson(rel) : null
  const remoteDoc = rSha ? await readRemoteJson(rel) : null

  if (localDoc && !remoteDoc) {
    if (!baseDoc || !deepEqual(localDoc, baseDoc)) {
      pushSet.add(rel)
      if (remoteTombstones.has(rel)) revivedSet.add(rel)
    } else {
      pullDeleteSet.add(rel)
    }
    return
  }
  if (!localDoc && remoteDoc) {
    if (!baseDoc || !deepEqual(remoteDoc, baseDoc)) {
      const meta = remoteFiles.get(rel)
      pullMap.set(rel, { path: rel, sha256: meta.sha256, size: meta.size })
    } else {
      pushDeleteSet.add(rel)
    }
    return
  }
  if (!localDoc || !remoteDoc) return

  let needsConflictFile = false

  const tendencyRes = threeWayValue(baseDoc?.tendency ?? null, localDoc.tendency ?? null, remoteDoc.tendency ?? null)
  if (tendencyRes.conflict) needsConflictFile = true

  const growthRes = threeWayValue(baseDoc?.growth ?? null, localDoc.growth ?? null, remoteDoc.growth ?? null)
  if (growthRes.conflict) needsConflictFile = true

  const conflictPreserved = {}
  const lessonImports = { ...localDoc.lessonImports, ...remoteDoc.lessonImports }
  const lessonsRes = mergeKeyedDict(baseDoc?.lessons, localDoc.lessons, remoteDoc.lessons, {
    preferDeleteOnConflict: true,
    mergeValue: mergeLessonValue,
  })
  if (lessonsRes.conflict) needsConflictFile = true
  if (Object.keys(lessonsRes.preserved).length) conflictPreserved.lessons = lessonsRes.preserved
  const matchesRes = mergeKeyedDict(baseDoc?.matches, localDoc.matches, remoteDoc.matches)
  if (matchesRes.conflict) needsConflictFile = true

  const hooksRes = mergeKeyedDict(baseDoc?.hooks, localDoc.hooks, remoteDoc.hooks)
  if (hooksRes.conflict) needsConflictFile = true

  const detailsRes = mergeInsightsDetails(baseDoc?.details, localDoc.details, remoteDoc.details)
  if (detailsRes.conflict) needsConflictFile = true

  const growthMerged = {}
  for (const key of growthKeys) {
    if (!baseDoc?.[key] && !localDoc[key] && !remoteDoc[key]) continue
    const res = mergeKeyedDict(baseDoc?.[key], localDoc[key], remoteDoc[key], {
      preferDeleteOnConflict: DELETE_WINS_GROWTH_KEYS.has(key),
    })
    if (res.conflict) needsConflictFile = true
    if (Object.keys(res.preserved).length) conflictPreserved[key] = res.preserved
    growthMerged[key] = res.merged
  }

  const experiments = mergeInsightsExperiments(
    baseDoc?.experiments,
    localDoc.experiments,
    remoteDoc.experiments,
    newUuid,
    summaryConflicts,
  )

  const extraRes = mergePlainObjects(baseDoc, localDoc, remoteDoc, { excludeKeys: INSIGHTS_RESERVED_KEYS })
  if (extraRes.conflict) needsConflictFile = true

  const mergedInsights = {
    v: extraRes.value.v ?? remoteDoc.v ?? localDoc.v ?? 1,
    ...extraRes.value,
    tendency: tendencyRes.value ?? null,
    growth: growthRes.value ?? null,
    matches: matchesRes.merged,
    hooks: hooksRes.merged,
    details: detailsRes.merged,
    ...(Object.keys(lessonImports).length ? { lessonImports } : {}),
    ...(baseDoc?.lessons || localDoc.lessons || remoteDoc.lessons ? { lessons: lessonsRes.merged } : {}),
    ...growthMerged,
    experiments,
  }

  const sameRemote = deepEqual(mergedInsights, remoteDoc)
  const sameLocal = deepEqual(mergedInsights, localDoc)
  if (!sameRemote || !sameLocal) {
    mergedJson.set(rel, mergedInsights)
    if (!sameRemote) {
      pushSet.add(rel)
      if (remoteTombstones.has(rel)) revivedSet.add(rel)
    } else if (!sameLocal) {
      const meta = remoteFiles.get(rel)
      pullMap.set(rel, { path: rel, sha256: meta.sha256, size: meta.size })
    }
  }

  if (needsConflictFile) {
    const conflictRelPath = allocateConflictPath(rel, deviceShortId, fileStamp, usedPaths)
    handledPaths.add(conflictRelPath)
    const conflictDoc = cloneValue(localDoc)
    for (const [dictKey, entries] of Object.entries(conflictPreserved)) {
      conflictDoc[dictKey] = { ...(isPlainObject(conflictDoc[dictKey]) ? conflictDoc[dictKey] : {}), ...entries }
    }
    mergedJson.set(conflictRelPath, conflictDoc)
    pushSet.add(conflictRelPath)
    summaryConflicts.push({
      kind: 'insights-conflict',
      sourcePath: rel,
      conflictPath: conflictRelPath,
      detail: `复盘数据（insights.json）存在双端冲突，主文件采用远端版本，本机完整复盘已另存为 ${conflictRelPath}`,
    })
  }
}

async function resolveIndexEntity({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readBaseJson,
  readLocalJson,
  readRemoteJson,
  survivingArticleIds,
  anyArticleChanged,
  hasArticleConflict,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  revivedSet,
}) {
  const rel = 'index.json'
  const bSha = baseFiles.get(rel)?.sha256 ?? null
  const lSha = localFiles.get(rel)?.sha256 ?? null
  const rSha = remoteFiles.get(rel)?.sha256 ?? null

  if (!bSha && !lSha && !rSha && survivingArticleIds.size === 0) return

  handledPaths.add(rel)
  if (bSha === lSha && lSha === rSha && !anyArticleChanged && !hasArticleConflict) {
    return
  }

  const baseDoc = bSha ? await readBaseJson(rel) : null
  const localDoc = lSha ? await readLocalJson(rel) : null
  const remoteDoc = rSha ? await readRemoteJson(rel) : null

  const order = rebuildOrder(survivingArticleIds, remoteDoc?.order, localDoc?.order)
  const localCurrentId = localDoc?.currentId ?? null
  const currentId = localCurrentId && survivingArticleIds.has(localCurrentId)
    ? localCurrentId
    : (order[0] ?? null)

  const extra = mergePlainObjects(baseDoc, localDoc, remoteDoc, {
    excludeKeys: INDEX_RESERVED_KEYS,
  })
  const mergedIndex = {
    format: 2,
    order,
    currentId,
    ...extra.value,
  }

  const sameRemote = remoteDoc ? deepEqual(mergedIndex, remoteDoc) : false
  const sameLocal = localDoc ? deepEqual(mergedIndex, localDoc) : false

  if (hasArticleConflict || !sameRemote || !sameLocal) {
    mergedJson.set(rel, mergedIndex)
    if (hasArticleConflict || !sameRemote) {
      pushSet.add(rel)
      if (remoteTombstones.has(rel)) revivedSet.add(rel)
    } else if (!sameLocal && remoteFiles.has(rel)) {
      const meta = remoteFiles.get(rel)
      pullMap.set(rel, { path: rel, sha256: meta.sha256, size: meta.size })
    }
  }
}

async function recordIndependentConflict({
  path,
  remoteMeta,
  readLocalJson,
  deviceShortId,
  fileStamp,
  usedPaths,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  pendingConflicts,
  summaryConflicts,
}) {
  pullMap.set(path, { path, sha256: remoteMeta.sha256, size: remoteMeta.size })
  const conflictRelPath = allocateConflictPath(path, deviceShortId, fileStamp, usedPaths)
  if (path === 'settings.json') {
    const localSettings = await readLocalJson('settings.json')
    if (!isPlainObject(localSettings)) {
      throw Object.assign(new Error('本地 settings.json 无法解析或格式无效，已中止同步以防密钥泄露。'), { status: 400 })
    }
    handledPaths.add(conflictRelPath)
    mergedJson.set(conflictRelPath, stripSecrets(localSettings))
    pushSet.add(conflictRelPath)
    summaryConflicts.push({
      kind: 'settings-conflict',
      sourcePath: path,
      conflictPath: conflictRelPath,
      detail: `设置文件 ${path} 双端修改冲突，保留远端版本并将本机脱敏副本另存为 ${conflictRelPath}`,
    })
    return
  }
  pendingConflicts.push({ kind: 'file', sourceRelPath: path, conflictRelPath })
  summaryConflicts.push({
    kind: 'file',
    sourcePath: path,
    conflictPath: conflictRelPath,
    detail: `文件 ${path} 双端修改冲突，保留远端版本并将本机另存为 ${conflictRelPath}`,
  })
}

async function resolveIndependentFiles({
  baseFiles,
  localFiles,
  remoteFiles,
  remoteTombstones,
  readLocalJson,
  deviceShortId,
  fileStamp,
  usedPaths,
  handledPaths,
  mergedJson,
  pushSet,
  pullMap,
  pushDeleteSet,
  pullDeleteSet,
  revivedSet,
  pendingConflicts,
  summaryConflicts,
}) {
  const remaining = new Set()
  for (const map of [baseFiles, localFiles, remoteFiles]) {
    for (const p of map.keys()) {
      if (!handledPaths.has(p) && !SHARED_JSON_PATHS.has(p)) remaining.add(p)
    }
  }

  for (const p of [...remaining].sort()) {
    const bSha = baseFiles.get(p)?.sha256 ?? null
    const lSha = localFiles.get(p)?.sha256 ?? null
    const rMeta = remoteFiles.get(p) ?? null
    const rSha = rMeta?.sha256 ?? null

    if (lSha === rSha) {
      if (lSha !== null && remoteTombstones.has(p)) revivedSet.add(p)
      continue
    }

    if (bSha === null) {
      if (lSha !== null && rSha === null) {
        pushSet.add(p)
        if (remoteTombstones.has(p)) revivedSet.add(p)
      } else if (lSha === null && rSha !== null) {
        pullMap.set(p, { path: p, sha256: rSha, size: rMeta.size })
      } else if (lSha !== null && rSha !== null && lSha !== rSha) {
        await recordIndependentConflict({
          path: p,
          remoteMeta: rMeta,
          readLocalJson,
          deviceShortId,
          fileStamp,
          usedPaths,
          handledPaths,
          mergedJson,
          pushSet,
          pullMap,
          pendingConflicts,
          summaryConflicts,
        })
      }
      continue
    }

    // bSha !== null
    if (lSha === bSha && rSha !== null && rSha !== bSha) {
      pullMap.set(p, { path: p, sha256: rSha, size: rMeta.size })
    } else if (rSha === bSha && lSha !== null && lSha !== bSha) {
      pushSet.add(p)
    } else if (lSha === null && rSha === bSha) {
      pushDeleteSet.add(p)
    } else if (rSha === null && lSha === bSha) {
      pullDeleteSet.add(p)
    } else if (lSha !== null && lSha !== bSha && rSha === null) {
      pushSet.add(p)
      revivedSet.add(p)
    } else if (lSha === null && rSha !== null && rSha !== bSha) {
      pullMap.set(p, { path: p, sha256: rSha, size: rMeta.size })
    } else if (lSha !== null && rSha !== null && lSha !== bSha && rSha !== bSha && lSha !== rSha) {
      await recordIndependentConflict({
        path: p,
        remoteMeta: rMeta,
        readLocalJson,
        deviceShortId,
        fileStamp,
        usedPaths,
        handledPaths,
        mergedJson,
        pushSet,
        pullMap,
        pendingConflicts,
        summaryConflicts,
      })
    }
  }
}

/**
 * Pure 3-way merge planner across article/library/prep entities, the 4 shared JSON files,
 * and remaining workspace files. Never mutates formal workspace state.
 */
export async function planThreeWayMerge({
  baseFiles: rawBaseFiles = {},
  localFiles: rawLocalFiles = {},
  remoteFiles: rawRemoteFiles = {},
  remoteTombstones: rawRemoteTombstones = {},
  readBaseJson = async () => null,
  readLocalJson = async () => null,
  readRemoteJson = async () => null,
  deviceShortId = 'local',
  deviceName = '',
  now = () => new Date(),
  newUuid = () => globalThis.crypto.randomUUID(),
  newId = defaultNewId,
} = {}) {
  const baseFiles = toRecordMap(rawBaseFiles)
  const localFiles = toRecordMap(rawLocalFiles)
  const remoteFiles = toRecordMap(rawRemoteFiles)
  const remoteTombstones = toRecordMap(rawRemoteTombstones)

  const cleanDev = sanitizeToken(deviceShortId, 'local', 16)
  const displayDevice = String(deviceName || '').trim() || cleanDev
  const nowDate = toDate(now)
  const fileStamp = formatUtcFileStamp(nowDate)
  const humanStamp = formatUtcHumanStamp(nowDate)

  const usedPaths = new Set([...localFiles.keys(), ...remoteFiles.keys()])
  const handledPaths = new Set()
  const pushSet = new Set()
  const pullMap = new Map()
  const pushDeleteSet = new Set()
  const pullDeleteSet = new Set()
  const revivedSet = new Set()
  const mergedJson = new Map()
  const pendingConflicts = []
  const summaryConflicts = []

  const {
    survivingArticleIds,
    survivingArticlesContent,
    hasArticleConflict,
    anyArticleChanged,
  } = await resolveArticleEntities({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readBaseJson,
    readLocalJson,
    readRemoteJson,
    displayDevice,
    humanStamp,
    handledPaths,
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    pendingConflicts,
    summaryConflicts,
  })

  await resolveLibraryEntity({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readBaseJson,
    readLocalJson,
    readRemoteJson,
    newUuid,
    handledPaths,
    mergedJson,
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    pendingConflicts,
    summaryConflicts,
  })

  await resolvePrepEntity({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readBaseJson,
    readLocalJson,
    readRemoteJson,
    survivingArticlesContent,
    pendingConflicts,
    newId,
    handledPaths,
    mergedJson,
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    summaryConflicts,
  })

  await resolveInsightsEntity({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readBaseJson,
    readLocalJson,
    readRemoteJson,
    deviceShortId: cleanDev,
    fileStamp,
    usedPaths,
    newUuid,
    handledPaths,
    mergedJson,
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    summaryConflicts,
  })

  await resolveIndexEntity({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readBaseJson,
    readLocalJson,
    readRemoteJson,
    survivingArticleIds,
    anyArticleChanged,
    hasArticleConflict,
    handledPaths,
    mergedJson,
    pushSet,
    pullMap,
    revivedSet,
  })

  await resolveIndependentFiles({
    baseFiles,
    localFiles,
    remoteFiles,
    remoteTombstones,
    readLocalJson,
    deviceShortId: cleanDev,
    fileStamp,
    usedPaths,
    handledPaths,
    mergedJson,
    pushSet,
    pullMap,
    pushDeleteSet,
    pullDeleteSet,
    revivedSet,
    pendingConflicts,
    summaryConflicts,
  })

  const push = [...pushSet].sort()
  const pull = [...pullMap.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const pushDelete = [...pushDeleteSet].sort()
  const pullDelete = [...pullDeleteSet].sort()
  const revivedTombstones = [...revivedSet].sort()
  const survivingIdsSorted = [...survivingArticleIds].sort()

  return {
    push,
    pull,
    pushDelete,
    pullDelete,
    mergedJson,
    pendingConflicts,
    revivedTombstones,
    survivingArticleIds: survivingIdsSorted,
    summary: {
      pushCount: push.length,
      pullCount: pull.length,
      pushDeleteCount: pushDelete.length,
      pullDeleteCount: pullDelete.length,
      conflictCount: summaryConflicts.length,
      conflicts: summaryConflicts,
    },
  }
}



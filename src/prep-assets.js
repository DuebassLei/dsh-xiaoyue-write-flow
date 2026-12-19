// 备稿资产读写：prep-assets 图片文件的保存/读取/孤儿回收、正文引用扫描与图片转存。

import { EXT_MIME, PREP_LIMITS, UUID_CI_RE, UUID_RE, ensureState, fail } from './prep-model.js'
import { resolve, sep } from 'node:path'
import { detectImageFormat } from './cloudinary.js'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { feishuImageUrls, markdownImageDestinations, replaceFeishuImages } from './markdown-images.js'
import { imageHost, transferFeishuImages, uploadLocalImage } from './image-host.js'
import { touch } from './article.js'

const ASSET_FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/
const TMP_FILE_RE = /^\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/
const LOCAL_ASSET_REF_RE = /(?:^|[^\w-])(prep-assets[/\\]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp))(?=$|[^a-zA-Z0-9_-])/gi
const URL_ASSET_REF_RE = /(\/?dsh-xiaoyue-write-flow\/prep\/assets\?[^\s)"'<>#]+)/gi
/**
 * 从文本中提取所有备稿图片引用（支持本地相对路径、绝对 API 路径及相对 API 路径，query 参数顺序无关）。
 * @param {string} text - 待扫描的文本或 Markdown。
 * @returns {Array<{ assetId: string, ext: string | null, raw: string }>}
 */
export function extractPrepAssetRefs(text) {
  if (typeof text !== 'string' || !text) return []
  const matches = []

  LOCAL_ASSET_REF_RE.lastIndex = 0
  let m
  while ((m = LOCAL_ASSET_REF_RE.exec(text)) !== null) {
    const raw = m[1]
    const assetId = m[2].toLowerCase()
    const ext = m[3].toLowerCase()
    const index = m.index + (m[0].length - raw.length)
    matches.push({ index, assetId, ext, raw })
  }

  URL_ASSET_REF_RE.lastIndex = 0
  while ((m = URL_ASSET_REF_RE.exec(text)) !== null) {
    const raw = m[1]
    const qIdx = raw.indexOf('?')
    if (qIdx === -1) continue
    const query = raw.slice(qIdx + 1).replace(/&amp;/g, '&')
    const params = new URLSearchParams(query)
    const idParam = (params.get('id') || '').trim()
    if (!UUID_CI_RE.test(idParam)) continue
    const extParam = (params.get('ext') || '').trim().toLowerCase()
    if (extParam && !Object.hasOwn(EXT_MIME, extParam)) continue
    matches.push({
      index: m.index,
      assetId: idParam.toLowerCase(),
      ext: extParam || null,
      raw,
    })
  }

  matches.sort((a, b) => a.index - b.index)
  return matches.map(({ assetId, ext, raw }) => ({ assetId, ext, raw }))
}
function resolvePrepAssetPath(root, assetId, ext) {
  if (typeof assetId !== 'string' || !UUID_RE.test(assetId)) {
    throw fail('无效的备稿图片标识。', 400)
  }
  if (typeof ext !== 'string' || !Object.hasOwn(EXT_MIME, ext)) {
    throw fail('不支持的备稿图片格式。', 400)
  }
  const dir = resolve(root, 'prep-assets')
  const target = resolve(dir, `${assetId}.${ext}`)
  if (!target.startsWith(dir + sep)) {
    throw fail('无效的备稿图片路径。', 400)
  }
  return { dir, target, mimeType: EXT_MIME[ext] }
}
/**
 * 校验魔数与体积后，将图片原子写入 `<root>/prep-assets/<uuid>.<ext>`。
 * @param {string} root - 存储根目录。
 * @param {Buffer} buffer - 图片原始字节。
 * @param {string} [name] - 可选原始文件名。
 * @returns {Promise<{ assetId: string, ext: string, mimeType: string, bytes: number, name: string }>}
 */
export async function savePrepAsset(root, buffer, name = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw fail('图片内容不能为空。', 400)
  }
  if (buffer.length > PREP_LIMITS.maxAssetBytes) {
    throw fail('本地图片不能超过 10 MB。', 400)
  }
  const format = detectImageFormat(buffer)
  if (!format) {
    throw fail('仅支持 PNG、JPEG、GIF 或 WebP 图片。', 400)
  }
  const assetId = randomUUID()
  const { dir, target } = resolvePrepAssetPath(root, assetId, format.ext)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temporary = resolve(dir, `.${assetId}.tmp`)
  try {
    await writeFile(temporary, buffer, { mode: 0o600 })
    await rename(temporary, target)
  } catch (err) {
    await rm(temporary, { force: true }).catch(() => {})
    throw Object.assign(new Error(`备稿图片保存失败：${err.message}`), { cause: err })
  }
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : ''
  return {
    assetId,
    ext: format.ext,
    mimeType: format.mimeType,
    bytes: buffer.length,
    name: cleanName,
  }
}
/**
 * 读取 `<root>/prep-assets/<assetId>.<ext>`，严格校验 UUID、扩展名与目录边界。
 * @param {string} root - 存储根目录。
 * @param {string} assetId - UUID 资产 ID。
 * @param {string} ext - 允许的扩展名。
 * @returns {Promise<{ buffer: Buffer, mimeType: string }>}
 */
export async function readPrepAsset(root, assetId, ext) {
  const { target, mimeType } = resolvePrepAssetPath(root, assetId, ext)
  try {
    const buffer = await readFile(target)
    return { buffer, mimeType }
  } catch (err) {
    if (err.code === 'ENOENT') throw fail('备稿图片不存在。', 404)
    throw err
  }
}
/**
 * 检查某个备稿图片资产是否仍被任一纸条或任一文章正文块引用。
 * @param {string} assetId - 资产 UUID。
 * @param {object} prepState - 备稿状态对象。
 * @param {Array<object>} [articles] - 文章列表。
 * @returns {boolean}
 */
export function isPrepAssetReferenced(assetId, prepState, articles = []) {
  if (typeof assetId !== 'string' || !UUID_CI_RE.test(assetId)) return false
  const id = assetId.toLowerCase()

  for (const note of prepState?.notes ?? []) {
    if (note?.image?.assetId && String(note.image.assetId).toLowerCase() === id) return true
    if (note?.text && extractPrepAssetRefs(note.text).some(ref => ref.assetId === id)) return true
  }

  for (const article of articles ?? []) {
    const blockSets = [article?.blocks, ...(article?.history ?? []).map(entry => entry?.blocks)]
    for (const blocks of blockSets) {
      for (const block of blocks ?? []) {
        if (extractPrepAssetRefs(block?.text).some(ref => ref.assetId === id)) return true
        if (extractPrepAssetRefs(block?.prev).some(ref => ref.assetId === id)) return true
      }
    }
  }

  return false
}
/**
 * 回收 `<root>/prep-assets/` 中未被引用且超过 maxAgeMs 的孤儿文件。
 * @param {string} root - 存储根目录。
 * @param {object} prepState - 备稿状态对象。
 * @param {Array<object>} [articles] - 文章列表。
 * @param {{ maxAgeMs?: number, now?: number }} [options] - 清理选项。
 * @returns {Promise<{ removed: string[] }>}
 */
export async function removeOrphanPrepAssets(
  root,
  prepState,
  articles = [],
  { maxAgeMs = PREP_LIMITS.orphanMaxAgeMs, now = Date.now() } = {},
) {
  const dir = resolve(root, 'prep-assets')
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    if (err.code === 'ENOENT') return { removed: [] }
    throw err
  }

  const removed = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const fileMatch = ASSET_FILE_RE.exec(entry.name)
    const isTmp = TMP_FILE_RE.test(entry.name)
    if (!fileMatch && !isTmp) continue

    if (fileMatch && isPrepAssetReferenced(fileMatch[1], prepState, articles)) {
      continue
    }

    const fullPath = resolve(dir, entry.name)
    if (!fullPath.startsWith(dir + sep)) continue

    let st
    try {
      st = await stat(fullPath)
    } catch {
      continue
    }
    if (now - st.mtimeMs < maxAgeMs) continue

    await rm(fullPath, { force: true })
    removed.push(entry.name)
  }

  return { removed }
}
function isPrepAssetDestination(src, ref) {
  if (src === ref.raw || src.startsWith(`${ref.raw}#`)) return true
  if (/^prep-assets[/\\]/i.test(ref.raw) && !/^https?:\/\//i.test(src)) {
    return src.endsWith(`/${ref.raw}`) || src.endsWith(`\\${ref.raw}`)
  }
  return false
}
export function matchPrepAssetDestination(src) {
  if (typeof src !== 'string' || !src) return null
  const refs = extractPrepAssetRefs(src)
  for (const ref of refs) {
    if (isPrepAssetDestination(src, ref)) return ref
  }
  return null
}
export function extractArticlePrepAssetRefs(article) {
  const seen = new Set()
  const out = []
  for (const block of article?.blocks ?? []) {
    for (const { src } of markdownImageDestinations(block?.text ?? '')) {
      const ref = matchPrepAssetDestination(src)
      if (!ref || seen.has(ref.raw)) continue
      seen.add(ref.raw)
      out.push(ref)
    }
  }
  return out
}
/**
 * 共享图片转存器（供 Host 与 CLI 共用）：
 * 将已升格文章中的飞书图片链接与本地 prep-assets 引用上传至 Cloudinary，
 * 复用并回写 prep note 的 cloudinaryUrl 缓存；未配置图床或上传失败时保留原路径并返回明确 warnings。
 * @param {object} params
 * @returns {Promise<{ uploaded: number, failed: number, warnings: string[] }>}
 */
export async function transferPromotedArticleImages({
  store,
  prepStore,
  articleId,
  feishuUrls,
  prepAssetRefs,
  settings,
  fetchImpl = fetch,
} = {}) {
  const articleState = await store.read()
  const targetArticle = (articleState?.articles ?? []).find(a => a.id === articleId)
  if (!targetArticle) {
    return { uploaded: 0, failed: 0, warnings: ['关联文章不存在，已跳过图片转存。'] }
  }

  const uniqueFeishu = [...new Set(
    (Array.isArray(feishuUrls) ? feishuUrls : feishuImageUrls(targetArticle.blocks))
      .filter(u => typeof u === 'string' && u),
  )]
  const rawPrepRefs = Array.isArray(prepAssetRefs) ? prepAssetRefs : extractArticlePrepAssetRefs(targetArticle)
  const assetExtById = new Map()
  for (const ref of rawPrepRefs) {
    if (!ref?.assetId || !UUID_CI_RE.test(ref.assetId)) continue
    const id = ref.assetId.toLowerCase()
    const ext = typeof ref.ext === 'string' && Object.hasOwn(EXT_MIME, ref.ext.toLowerCase())
      ? ref.ext.toLowerCase()
      : null
    if (!assetExtById.has(id) || (!assetExtById.get(id) && ext)) {
      assetExtById.set(id, ext)
    }
  }

  if (uniqueFeishu.length === 0 && assetExtById.size === 0) {
    return { uploaded: 0, failed: 0, warnings: [] }
  }

  const cloudinary = imageHost(settings)
  const hasCloudinary = Boolean(cloudinary)
  const warnings = []

  if (!hasCloudinary) {
    if (assetExtById.size > 0) {
      warnings.push(`未配置图床，保留了 ${assetExtById.size} 张本地备稿图片路径，发布前请配置图床或手动替换。`)
    }
    if (uniqueFeishu.length > 0) {
      warnings.push(`未配置图床，保留了 ${uniqueFeishu.length} 张飞书图片链接，配置图床后可重试转存。`)
      await store.update(state => {
        const current = state.articles.find(a => a.id === articleId)
        if (!current) return
        const remaining = feishuImageUrls(current.blocks).length
        current.imageImport = remaining ? { error: '请先在设置中配置图床，再重试图片转存。', remaining } : null
      })
    }
    return { uploaded: 0, failed: 0, warnings }
  }

  let uploaded = 0
  let failed = 0
  const feishuReplacements = new Map()
  let feishuError = null

  if (uniqueFeishu.length > 0) {
    let feishuHandled = 0
    try {
      feishuError = await transferFeishuImages(uniqueFeishu, cloudinary, (url, result) => {
        feishuHandled += 1
        if (result) {
          feishuReplacements.set(url, result)
          uploaded += 1
        } else {
          failed += 1
        }
      }, fetchImpl, { articleId })
    } catch (err) {
      feishuError = err.message
      failed += Math.max(0, uniqueFeishu.length - feishuHandled)
    }
    if (feishuError) warnings.push(feishuError)
  }

  const prepUrlByAssetId = new Map()
  const newlyUploadedByAssetId = new Map()

  if (assetExtById.size > 0) {
    const prepState = prepStore ? await prepStore.read() : null
    const cachedUrlByAssetId = new Map()
    const noteExtByAssetId = new Map()
    for (const note of prepState?.notes ?? []) {
      const id = note?.image?.assetId ? String(note.image.assetId).toLowerCase() : null
      if (!id) continue
      if (note.image.ext && Object.hasOwn(EXT_MIME, note.image.ext)) {
        noteExtByAssetId.set(id, note.image.ext)
      }
      if (typeof note.image.cloudinaryUrl === 'string' && note.image.cloudinaryUrl.trim()) {
        cachedUrlByAssetId.set(id, note.image.cloudinaryUrl.trim())
      }
    }

    for (const [assetId, refExt] of assetExtById.entries()) {
      const cached = cachedUrlByAssetId.get(assetId)
      if (cached) {
        prepUrlByAssetId.set(assetId, cached)
        continue
      }
      const ext = refExt || noteExtByAssetId.get(assetId) || null
      if (!ext) {
        failed += 1
        warnings.push(`备稿图片 ${assetId} 缺少格式信息，已保留本地路径。`)
        continue
      }
      try {
        const { buffer } = await readPrepAsset(store.root, assetId, ext)
        const publicUrl = await uploadLocalImage(buffer, cloudinary, fetchImpl, { articleId })
        uploaded += 1
        prepUrlByAssetId.set(assetId, publicUrl)
        newlyUploadedByAssetId.set(assetId, publicUrl)
      } catch (err) {
        failed += 1
        warnings.push(`备稿图片 ${assetId}.${ext} 转存失败：${err.message}`)
      }
    }
  }

  if (feishuReplacements.size > 0 || prepUrlByAssetId.size > 0 || uniqueFeishu.length > 0) {
    await store.update(state => {
      const current = state.articles.find(a => a.id === articleId)
      if (!current) return

      const applyToText = text => {
        if (typeof text !== 'string' || !text) return text
        const replacements = new Map(feishuReplacements)
        if (prepUrlByAssetId.size > 0) {
          for (const { src } of markdownImageDestinations(text)) {
            if (replacements.has(src)) continue
            const matched = matchPrepAssetDestination(src)
            if (matched && prepUrlByAssetId.has(matched.assetId)) {
              replacements.set(src, prepUrlByAssetId.get(matched.assetId))
            }
          }
        }
        return replacements.size > 0 ? replaceFeishuImages(text, replacements) : text
      }

      let changed = false
      const boundary = current.history.findLastIndex(entry => entry.reimportBefore)
      const recent = current.history.slice(boundary + 1)
      const blockSets = [current.blocks, ...recent.map(entry => entry.blocks)]
      for (const blocks of blockSets) {
        for (const block of blocks) {
          const nextText = applyToText(block.text)
          if (nextText !== block.text) {
            block.text = nextText
            changed = true
          }
          if (block.prev) {
            const nextPrev = applyToText(block.prev)
            if (nextPrev !== block.prev) {
              block.prev = nextPrev
              changed = true
            }
          }
        }
      }

      const remainingFeishu = feishuImageUrls(current.blocks).length
      current.imageImport = remainingFeishu
        ? { error: feishuError ?? '还有飞书图片待转存。', remaining: remainingFeishu }
        : null
      if (changed) touch(current)
    })
  }

  if (prepStore && newlyUploadedByAssetId.size > 0) {
    await prepStore.update(state => {
      ensureState(state)
      const nowIso = new Date().toISOString()
      for (const note of state.notes) {
        const assetId = note?.image?.assetId ? String(note.image.assetId).toLowerCase() : null
        if (assetId && newlyUploadedByAssetId.has(assetId)) {
          note.image.cloudinaryUrl = newlyUploadedByAssetId.get(assetId)
          note.updatedAt = nowIso
        }
      }
    })
  }

  return { uploaded, failed, warnings }
}

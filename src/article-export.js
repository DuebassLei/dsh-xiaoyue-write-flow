import { createZip } from './zip.js'
import { toMarkdown } from './article.js'
import { readCover } from './cover.js'
import { readInlineAsset } from './inline-assets.js'
import { extractPrepAssetRefs, readPrepAsset } from './prep-assets.js'
import { PREP_ASSET_EXT_SET } from './asset-cleanup.js'
import { markdownImageDestinations, replaceImageSources } from './markdown-images.js'

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const LOCAL_API_RE = /^\/?dsh-xiaoyue-write-flow\/(inline-diagrams\/image|prep\/assets)\?([^\s)]+)/i

function unavailable(images, source, reason, kind = 'local') {
  images.push({ source, kind, status: 'unavailable', reason })
}

function notPackaged(images, source, reason) {
  images.push({ source, kind: 'external', status: 'not-packaged', reason })
}

function localPathSource(source) {
  const parsed = LOCAL_API_RE.exec(source)
  if (!parsed) return null
  return parsed
}

export async function buildArticleExport(root, article, prepState = { notes: [] }) {
  const sourceMarkdown = toMarkdown(article)
  const images = []
  const files = []
  const replacements = new Map()
  const seen = new Set()
  const record = item => {
    const key = `${item.kind}:${item.source}:${item.status}:${item.path ?? ''}`
    if (!seen.has(key)) { seen.add(key); images.push(item) }
  }

  const coverId = article.cover?.id
  if (!coverId) {
    record({ kind: 'cover', source: null, status: 'not-selected' })
  } else if (!UUID_RE.test(coverId)) {
    unavailable(images, coverId, '封面标识不是 UUID', 'cover')
  } else {
    const format = article.cover.format === 'jpeg' ? 'jpeg' : 'png'
    try {
      const buffer = await readCover(root, coverId, format)
      const path = `cover/cover.${format}`
      files.push({ name: path, data: buffer })
      record({ kind: 'cover', source: coverId, status: 'packaged', path })
    } catch {
      unavailable(images, coverId, '封面文件无法读取', 'cover')
    }
  }

  const addInline = async (assetId, source) => {
    if (!UUID_RE.test(assetId)) return unavailable(images, source, '插图标识不是 UUID')
    const diagram = article.inlineDiagrams?.find(item => item.assetId === assetId || item.history?.some(version => version?.assetId === assetId))
    if (!diagram) return unavailable(images, source, '插图不属于当前文章')
    try {
      const buffer = await readInlineAsset(root, article, diagram.id, assetId)
      const path = `images/inline-${assetId}.png`
      if (!files.some(file => file.name === path)) files.push({ name: path, data: buffer })
      replacements.set(source, path)
      record({ kind: 'inline', source, status: 'packaged', path })
    } catch { unavailable(images, source, '插图文件无法读取') }
  }

  const diagramsByUrl = new Map((article.inlineDiagrams ?? []).filter(item => typeof item?.publicUrl === 'string' && item.publicUrl).map(item => [item.publicUrl, item]))
  for (const { src } of markdownImageDestinations(sourceMarkdown)) {
    if (replacements.has(src)) continue
    const diagram = diagramsByUrl.get(src)
    if (diagram) {
      await addInline(diagram.assetId, src)
      continue
    }
    const local = localPathSource(src)
    if (local?.[1].toLowerCase() === 'inline-diagrams/image') {
      await addInline((new URLSearchParams(local[2]).get('asset') ?? '').toLowerCase(), src)
      continue
    }
    if (!/^https?:\/\//i.test(src)) {
      const ref = extractPrepAssetRefs(src).find(item => item.raw === src)
      if (ref) {
        const ext = ref.ext || String(prepState.notes?.find(note => note?.image?.assetId?.toLowerCase() === ref.assetId)?.image?.ext ?? '').toLowerCase()
        if (!UUID_RE.test(ref.assetId) || !PREP_ASSET_EXT_SET.has(ext)) unavailable(images, src, '备稿图片引用缺少有效 UUID 或扩展名')
        else {
          try {
            const { buffer } = await readPrepAsset(root, ref.assetId, ext)
            const path = `images/prep-${ref.assetId}.${ext}`
            if (!files.some(file => file.name === path)) files.push({ name: path, data: buffer })
            replacements.set(src, path)
            record({ kind: 'prep', source: src, status: 'packaged', path })
          } catch { unavailable(images, src, '备稿图片无法读取') }
        }
        continue
      }
    }
    if (/^https?:\/\//i.test(src)) notPackaged(images, src, '外链图片不主动下载')
    else if (/^data:/i.test(src)) notPackaged(images, src, 'data URI 不打包')
    else unavailable(images, src, '无法识别或未授权的本地图片引用')
  }

  const markdown = replaceImageSources(sourceMarkdown, replacements)
  const manifest = {
    version: 1,
    metadata: { title: article.title ?? '', summary: article.summary ?? '', layout: article.layoutPreferences ?? article.layout ?? null },
    images,
    completeOffline: images.every(item => item.status === 'packaged' || item.status === 'not-selected'),
  }
  files.unshift({ name: 'article.md', data: Buffer.from(markdown, 'utf8') })
  files.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  return { buffer: Buffer.from(createZip(files)), manifest }
}

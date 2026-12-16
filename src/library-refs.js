// src/library-refs.js
// 把任意 ImageRef 解析成原始图片字节。正文远程图走受限下载：禁止重定向、限时、限大小、校验魔数。
import { coverRuns } from './duplicate-article.js'
import { readCover } from './cover.js'
import { readInlineImage } from './inline-assets.js'
import { detectImageFormat } from './image-meta.js'
import { findAsset, LIBRARY_LIMITS, readLibraryFile } from './image-library.js'
import { markdownImageDestinations } from './markdown-images.js'
import { readPrepAsset } from './prep.js'

const PREP_RE = /^prep-assets[/\\]([0-9a-f-]{36})\.(png|jpg|gif|webp)$/i

function article404(articles, id) {
  const article = (articles ?? []).find(item => item.id === id && !item.archivedAt)
  if (!article) throw Object.assign(new Error('图片所属文章不存在或已归档。'), { status: 404 })
  return article
}

export function bodySource(article, blockId, index) {
  const block = article.blocks.find(item => item.id === blockId)
  if (!block) throw Object.assign(new Error('这张正文图片所在的段落已经不在了。'), { status: 409 })
  const found = markdownImageDestinations(block.text)[index]
  if (!found) throw Object.assign(new Error('这张正文图片已经被改动，请刷新图库。'), { status: 409 })
  return { block, src: found.src }
}

export function detectTranscodableImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  const head6 = buffer.toString('ascii', 0, 6)
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif'
  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12)
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  if (buffer.length >= 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp'
  return null
}

function classifyImageBuffer(buffer, { allowTranscode = false } = {}) {
  const format = detectImageFormat(buffer)
  if (format) return { buffer, format, mimeType: null }
  if (allowTranscode) {
    const mimeType = detectTranscodableImageMime(buffer)
    if (mimeType) return { buffer, format: null, mimeType }
  }
  throw Object.assign(new Error('这张图片不是 PNG 或 JPEG，暂时不能精修。'), { status: 400 })
}

async function fetchRemote(url, fetchImpl = fetch, options = {}) {
  if (!/^https:\/\//i.test(url)) throw Object.assign(new Error('只支持 https 图片链接。'), { status: 400 })
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw Object.assign(new Error(`图片下载失败（${res.status}），链接可能已失效。`), { status: 409 })
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片超过 24 MB。'), { status: 400 })
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片超过 24 MB。'), { status: 400 })
  return classifyImageBuffer(buffer, options)
}

/** @param {{ root: string, articles: object[], library: object, fetchImpl?: Function }} ctx */
export async function readRefImageOrRaw(ctx, ref) {
  switch (ref?.kind) {
    case 'asset': {
      const asset = findAsset(ctx.library, ref.assetId)
      const buffer = await readLibraryFile(ctx.root, asset.id, asset.format)
      return { buffer, format: asset.format, mimeType: null }
    }
    case 'cover': {
      const article = article404(ctx.articles, ref.articleId)
      const run = coverRuns(article).find(item => item.images?.some(image => image.id === ref.imageId))
      if (!run) throw Object.assign(new Error('这篇文章没有这张封面。'), { status: 404 })
      const format = run.format ?? 'png'
      const buffer = await readCover(ctx.root, ref.imageId, format)
      return { buffer, format, mimeType: null }
    }
    case 'inline': {
      const article = article404(ctx.articles, ref.articleId)
      const diagram = article.inlineDiagrams?.find(item => item.id === ref.diagramId)
      if (!diagram?.assetId) throw Object.assign(new Error('这条插图还没有生成图片。'), { status: 404 })
      const buffer = await readInlineImage(ctx.root, diagram.assetId, 'png')
      return { buffer, format: 'png', mimeType: null }
    }
    case 'body': {
      const article = article404(ctx.articles, ref.articleId)
      const { src } = bodySource(article, ref.blockId, ref.index)
      const prep = PREP_RE.exec(src)
      if (prep) {
        const { buffer } = await readPrepAsset(ctx.root, prep[1].toLowerCase(), prep[2].toLowerCase())
        return classifyImageBuffer(buffer, { allowTranscode: true })
      }
      return fetchRemote(src, ctx.fetchImpl, { allowTranscode: true })
    }
    default:
      throw Object.assign(new Error('无效的图片引用。'), { status: 400 })
  }
}

/** @param {{ root: string, articles: object[], library: object, fetchImpl?: Function }} ctx */
export async function readRefImage(ctx, ref) {
  const result = await readRefImageOrRaw(ctx, ref)
  if (!result.format) throw Object.assign(new Error('这张图片不是 PNG 或 JPEG，暂时不能精修。'), { status: 400 })
  return result.buffer
}

export function toDataUrl(buffer) {
  const format = detectImageFormat(buffer)
  if (!format) throw Object.assign(new Error('只支持 PNG 或 JPEG 图片。'), { status: 400 })
  return `data:image/${format};base64,${buffer.toString('base64')}`
}

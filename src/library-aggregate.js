// src/library-aggregate.js
// 图库读时聚合：从稿件现有字段拼出图片列表，不复制文件、不改稿件结构。
import { coverRuns } from './duplicate-article.js'
import { markdownImageDestinations } from './markdown-images.js'

export const LIBRARY_KINDS = ['cover', 'inline', 'body', 'asset']
const PREP_ASSET_RE = /^prep-assets[/\\]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/i

export function refKey(ref) {
  switch (ref?.kind) {
    case 'cover': return `cover:${ref.articleId}:${ref.imageId}`
    case 'inline': return `inline:${ref.articleId}:${ref.diagramId}`
    case 'body': return `body:${ref.articleId}:${ref.blockId}:${ref.index}`
    case 'asset': return `asset:${ref.assetId}`
    default: throw Object.assign(new Error('无效的图片引用。'), { status: 400 })
  }
}

export function bodyImageUrl(src) {
  const value = String(src ?? '')
  if (/^(?:https?:|data:image\/)/i.test(value)) return value
  const prep = PREP_ASSET_RE.exec(value)
  if (prep) return `dsh-xiaoyue-write-flow/prep/assets?${new URLSearchParams({ id: prep[1].toLowerCase(), ext: prep[2].toLowerCase() })}`
  return ''
}

function snippet(text) {
  return String(text ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[#>*_`~=+[\]()|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12)
}

export function collectArticleImages(article) {
  if (!article || article.archivedAt) return []
  const base = {
    articleId: article.id,
    articleTitle: article.title || article.topic || '未命名文章',
    articleUpdatedAt: article.updatedAt ?? '',
  }
  const items = []
  const currentCoverId = article.cover?.id ?? null
  for (const run of coverRuns(article)) {
    for (const image of run.images ?? []) {
      const ref = { kind: 'cover', articleId: article.id, runId: run.id ?? null, imageId: image.id }
      items.push({
        ...base, ref, key: refKey(ref), chainKey: run.libraryChainKey ?? refKey(ref),
        kind: 'cover', inUse: image.id === currentCoverId,
        url: `dsh-xiaoyue-write-flow/cover/image?${new URLSearchParams({ id: article.id, asset: image.id })}`,
        format: run.format ?? 'png', prompt: run.prompt ?? '', provider: run.provider ?? '', model: run.model ?? '',
        createdAt: run.createdAt ?? '', title: '', anchorBlockId: null, anchorText: '',
      })
    }
  }
  const insertedBlockUrls = new Set()
  for (const diagram of article.inlineDiagrams ?? []) {
    if (!diagram?.assetId || diagram.status === 'ignored') continue
    const inserted = Boolean(diagram.publicUrl) && article.blocks.some(block => block.id === diagram.insertedBlockId && block.text.includes(diagram.publicUrl))
    if (inserted) insertedBlockUrls.add(`${diagram.insertedBlockId}\0${diagram.publicUrl}`)
    const anchor = article.blocks.find(block => block.id === diagram.anchorId)
    const ref = { kind: 'inline', articleId: article.id, diagramId: diagram.id, assetId: diagram.assetId }
    items.push({
      ...base, ref, key: refKey(ref), chainKey: refKey(ref),
      kind: 'inline', inUse: inserted,
      url: `dsh-xiaoyue-write-flow/inline-diagrams/image?${new URLSearchParams({ id: article.id, diagram: diagram.id, asset: diagram.assetId })}`,
      format: 'png', prompt: diagram.brief ?? '', provider: diagram.provider ?? '', model: diagram.model ?? '',
      createdAt: diagram.generatedAt ?? diagram.createdAt ?? '', title: diagram.title ?? '',
      anchorBlockId: diagram.anchorId ?? null, anchorText: snippet(anchor?.text),
    })
  }
  for (const block of article.blocks ?? []) {
    markdownImageDestinations(block.text).forEach(({ src, caption }, index) => {
      if (insertedBlockUrls.has(`${block.id}\0${src}`)) return
      const ref = { kind: 'body', articleId: article.id, blockId: block.id, index, src }
      const url = bodyImageUrl(src)
      items.push({
        ...base, ref, key: refKey(ref), chainKey: refKey(ref),
        kind: 'body', inUse: true, url, broken: !url,
        format: '', prompt: '', provider: '', model: '', createdAt: '', title: caption,
        anchorBlockId: block.id, anchorText: snippet(caption) || '正文图片',
      })
    })
  }
  return items
}

const ARTICLE_KEY_RE = /^(?:cover|inline|body):([^:]+):/

export function assetItem(asset, articleTitles) {
  const ref = { kind: 'asset', assetId: asset.id }
  const ownerId = ARTICLE_KEY_RE.exec(asset.chainKey ?? '')?.[1] ?? null
  const ownerTitle = ownerId ? articleTitles.get(ownerId) ?? null : null
  return {
    ref, key: refKey(ref), chainKey: asset.chainKey ?? refKey(ref),
    articleId: ownerTitle ? ownerId : null, articleTitle: ownerTitle ?? '', articleUpdatedAt: '',
    kind: 'asset', origin: asset.origin, inUse: false,
    url: `dsh-xiaoyue-write-flow/library/file?${new URLSearchParams({ id: asset.id })}`,
    format: asset.format, width: asset.width ?? 0, height: asset.height ?? 0,
    prompt: asset.prompt ?? '', provider: asset.provider ?? '', model: asset.model ?? '',
    createdAt: asset.createdAt ?? '', title: asset.title ?? '', anchorBlockId: null, anchorText: '',
    annotations: Array.isArray(asset.annotations) ? asset.annotations : null,
    baseAssetId: asset.baseAssetId ?? null,
    parentRef: asset.parentRef ?? null,
    bindings: (asset.bindings ?? []).map(binding => ({ ...binding, articleTitle: binding.articleId ? articleTitles.get(binding.articleId) ?? '' : '' })),
  }
}

export function buildLibraryView({ articles, assets, jobs, problems }) {
  const active = (articles ?? []).filter(article => !article.archivedAt)
  const titles = new Map(active.map(article => [article.id, article.title || article.topic || '未命名文章']))
  const items = [
    ...active.flatMap(collectArticleImages),
    ...(assets ?? []).map(asset => assetItem(asset, titles)),
  ]
  const counts = Object.fromEntries(LIBRARY_KINDS.map(kind => [kind, items.filter(item => item.kind === kind).length]))
  return {
    items,
    counts,
    jobs: jobs ?? [],
    failedArticles: problems ?? 0,
    articles: active.map(article => ({
      id: article.id,
      title: titles.get(article.id),
      updatedAt: article.updatedAt ?? '',
      scheduledFor: article.scheduledFor ?? null,
      publishedAt: article.publishedAt ?? null,
    }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  }
}

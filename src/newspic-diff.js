// 按页依赖指纹确定最小重绘范围，分离发布文案变更与画面重绘，保护锁定页与手改页。
import { canonicalStringify } from './cloud-manifest.js'
import { isImagePage } from './newspic-model.js'

function simpleHash(str) {
  let h1 = 0xdeadbeef ^ str.length
  let h2 = 0x41c6ce57 ^ str.length
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`
}

export const changedPages = (oldMap = {}, nextMap = {}) => (
  Object.keys(nextMap).filter(id => oldMap[id] !== nextMap[id])
)

function pageBrandSlice(brandSnapshot, pageId, pageIds) {
  if (!brandSnapshot) return null
  const total = pageIds.length
  const index = pageIds.indexOf(pageId)
  const isFirst = index === 0
  const isLast = index === total - 1
  const elements = (brandSnapshot.elements ?? []).filter(el => {
    const scope = el?.scope ?? 'last'
    if (Array.isArray(scope)) return scope.includes(pageId)
    if (scope === 'all') return true
    if (scope === 'first') return isFirst
    if (scope === 'last') return isLast
    return false
  })
  return {
    id: brandSnapshot.id ?? null,
    colorMode: brandSnapshot.colorMode ?? 'follow-template',
    primaryColor: brandSnapshot.primaryColor ?? null,
    accentColor: brandSnapshot.accentColor ?? null,
    elements,
  }
}

export function computePageFingerprints(outline, { assetCrops = {} } = {}) {
  const pages = Array.isArray(outline?.pages) ? outline.pages : []
  const pageIds = pages.map(p => p.id)
  const total = pages.length
  const map = {}

  pages.forEach((page, idx) => {
    const isFirst = idx === 0
    const isLast = idx === total - 1
    const showPageNumber = Boolean(page.showPageNumber)
    const payload = {
      id: page.id,
      kind: page.kind,
      heading: page.heading ?? '',
      body: page.body ?? '',
      emphasis: page.emphasis ?? '',
      designIntent: page.designIntent ?? '',
      assetIds: page.assetIds ?? [],
      assetCrops: (page.assetIds ?? []).map(id => assetCrops[id] ?? null),
      templateSnapshot: outline?.templateSnapshot ?? null,
      kit: outline?.kit ?? null,
      brandSlice: pageBrandSlice(outline?.brandSnapshot ?? null, page.id, pageIds),
      displayedPageNumber: showPageNumber ? `${idx + 1}/${total}` : null,
      edgeRole: (page.dependsOnPosition || page.kind === 'cover' || page.kind === 'summary')
        ? (isFirst ? 'first' : isLast ? 'last' : 'middle')
        : null,
      crossPageDeps: page.crossPageDeps ?? null,
    }
    // 仅图片页带这个键：没有图片页的老版本指纹必须保持不变
    if (isImagePage(page)) payload.imagePage = page.imagePage.hash
    map[page.id] = simpleHash(canonicalStringify(payload))
  })
  return map
}

// 版本里因位置变化（页码 / 首末位 / 品牌 last 范围）而内容过期的 AI 页 id；图片页、无存储指纹、无 HTML 的页不算
export function positionStalePageIds(run) {
  const pages = run?.outlineSnapshot?.pages
  if (!Array.isArray(pages)) return []
  const stored = run.pageFingerprints ?? {}
  const hasHtml = new Set((run.payload?.cards ?? []).filter(c => c?.html).map(c => c.id))
  const current = computePageFingerprints(run.outlineSnapshot)
  return pages
    .filter(p => !isImagePage(p) && stored[p.id] && hasHtml.has(p.id) && stored[p.id] !== current[p.id])
    .map(p => p.id)
}

export function planIncrementalRedraw({
  prevOutline,
  nextOutline,
  prevFingerprints = null,
  prevAssetCrops = {},
  nextAssetCrops = {},
  manualEditedPageIds = new Set(),
  lockedPageIds = new Set(),
} = {}) {
  const oldFp = prevFingerprints ?? computePageFingerprints(prevOutline, { assetCrops: prevAssetCrops })
  const nextFp = computePageFingerprints(nextOutline, { assetCrops: nextAssetCrops })

  const prevStyleKey = canonicalStringify({
    templateSnapshot: prevOutline?.templateSnapshot ?? null,
    kit: prevOutline?.kit ?? null,
    brandColors: prevOutline?.brandSnapshot
      ? {
        colorMode: prevOutline.brandSnapshot.colorMode ?? null,
        primaryColor: prevOutline.brandSnapshot.primaryColor ?? null,
        accentColor: prevOutline.brandSnapshot.accentColor ?? null,
      }
      : null,
  })
  const nextStyleKey = canonicalStringify({
    templateSnapshot: nextOutline?.templateSnapshot ?? null,
    kit: nextOutline?.kit ?? null,
    brandColors: nextOutline?.brandSnapshot
      ? {
        colorMode: nextOutline.brandSnapshot.colorMode ?? null,
        primaryColor: nextOutline.brandSnapshot.primaryColor ?? null,
        accentColor: nextOutline.brandSnapshot.accentColor ?? null,
      }
      : null,
  })
  const affectsWholeDeck = prevStyleKey !== nextStyleKey

  const publishCopyChanged = canonicalStringify({
    publishCopy: prevOutline?.publishCopy ?? '',
    tags: prevOutline?.tags ?? [],
  }) !== canonicalStringify({
    publishCopy: nextOutline?.publishCopy ?? '',
    tags: nextOutline?.tags ?? [],
  })

  const rawChanged = changedPages(oldFp, nextFp)
  const redrawPageIds = rawChanged.filter(id => !lockedPageIds.has(id))
  const removedPageIds = Object.keys(oldFp).filter(id => !(id in nextFp))
  const manualConflictPageIds = redrawPageIds.filter(id => manualEditedPageIds.has(id))

  return {
    redrawPageIds,
    removedPageIds,
    manualConflictPageIds,
    affectsWholeDeck,
    publishCopyChanged,
    nextFingerprints: nextFp,
  }
}

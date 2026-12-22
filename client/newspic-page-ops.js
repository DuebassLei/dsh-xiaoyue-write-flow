// 画布页面操作纯函数：outlineSnapshot.pages 与 cards 同序同 id（零 DOM / node: 依赖）。
import { isImagePage } from '../src/newspic-model.js'

export const MAX_RUN_PAGES = 20

const pagesOf = pair => pair?.outlineSnapshot?.pages || []
const cardsOf = pair => pair?.cards || []
const clone = v => structuredClone(v)

const idsEqual = (a, b) => a.length === b.length && a.every((p, i) => p?.id === b[i]?.id)

export function canEditPages(run) {
  const pages = run?.outlineSnapshot?.pages
  const cards = run?.payload?.cards
  return Array.isArray(pages) && pages.length > 0 && Array.isArray(cards) && idsEqual(pages, cards)
}

const escapeAttr = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// 绝对定位铺满画板：不受画板内边距与 flex 布局影响，z-index 压在氛围装饰之上
export function imagePageCardHtml(url) {
  return `<div class="np-image-page" data-np-image-page="1" style="position:absolute;inset:0;z-index:2;overflow:hidden"><img src="${escapeAttr(url)}" alt="" style="display:block;width:100%;height:100%;object-fit:cover"></div>`
}

export function newPageId(pair) {
  const used = new Set(pagesOf(pair).map(p => p.id))
  for (;;) {
    const id = `pg_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`
    if (!used.has(id)) return id
  }
}

const imageCard = (id, url) => ({ id, heading: '', lines: [], imageUrl: url, html: imagePageCardHtml(url) })

function insertAt(pair, afterIndex, page, card) {
  const pages = clone(pagesOf(pair))
  const cards = clone(cardsOf(pair))
  if (pages.length >= MAX_RUN_PAGES) throw new Error(`最多 ${MAX_RUN_PAGES} 页`)
  if (afterIndex < -1 || afterIndex >= pages.length) throw new Error('页码越界')
  pages.splice(afterIndex + 1, 0, page)
  cards.splice(afterIndex + 1, 0, card)
  return { outlineSnapshot: { ...clone(pair.outlineSnapshot), pages }, cards }
}

function checkIndex(pair, index) {
  if (!Number.isInteger(index) || index < 0 || index >= pagesOf(pair).length) throw new Error('页码越界')
}

export function insertImagePage(pair, afterIndex, { id, hash, url }) {
  return insertAt(pair, afterIndex,
    { id, kind: 'list', heading: '', body: '', imagePage: { hash, url } },
    imageCard(id, url))
}

export function insertAiPage(pair, afterIndex, { id, body, assetIds = [] }) {
  return insertAt(pair, afterIndex,
    { id, kind: 'list', heading: '', body, assetIds: [...assetIds] },
    { id, heading: '', lines: [], html: '' })
}

export function moveRunPage(pair, from, to) {
  checkIndex(pair, from)
  checkIndex(pair, to)
  const pages = clone(pagesOf(pair))
  const cards = clone(cardsOf(pair))
  pages.splice(to, 0, ...pages.splice(from, 1))
  cards.splice(to, 0, ...cards.splice(from, 1))
  return { outlineSnapshot: { ...clone(pair.outlineSnapshot), pages }, cards }
}

export function removeRunPage(pair, index) {
  checkIndex(pair, index)
  if (pagesOf(pair).length <= 1) throw new Error('至少保留 1 页')
  const pages = clone(pagesOf(pair))
  const cards = clone(cardsOf(pair))
  pages.splice(index, 1)
  cards.splice(index, 1)
  return { outlineSnapshot: { ...clone(pair.outlineSnapshot), pages }, cards }
}

function swapAt(pair, index, page, card) {
  const pages = clone(pagesOf(pair))
  const cards = clone(cardsOf(pair))
  pages[index] = page
  cards[index] = card
  return { outlineSnapshot: { ...clone(pair.outlineSnapshot), pages }, cards }
}

export function replaceWithImagePage(pair, index, { hash, url }) {
  checkIndex(pair, index)
  const old = pagesOf(pair)[index]
  const oldCard = cardsOf(pair)[index]
  const { id } = old
  // 已是被替换的图片页时保留最初的原页，不让「恢复」退到上一张图。
  const replacedFrom = isImagePage(old) && old.replacedFrom
    ? clone(old.replacedFrom)
    : { page: clone(old), card: clone(oldCard) }
  return swapAt(pair, index,
    { id, kind: 'list', heading: '', body: '', imagePage: { hash, url }, replacedFrom },
    imageCard(id, url))
}

export function restoreReplacedPage(pair, index) {
  checkIndex(pair, index)
  const from = pagesOf(pair)[index]?.replacedFrom
  if (!from?.page || !from?.card) throw new Error('这一页没有可恢复的原页')
  return swapAt(pair, index, clone(from.page), clone(from.card))
}

// 最后一页是图片页时，scope 为 last（缺省即 last）的品牌元素（二维码等）不会出现
export function lastPageHidesBrand(pages, brandSnapshot) {
  if (!Array.isArray(pages) || !isImagePage(pages.at(-1))) return false
  const elements = Array.isArray(brandSnapshot?.elements) ? brandSnapshot.elements : []
  return elements.some(el => (el?.scope ?? 'last') === 'last')
}

// AI 新页可 @ 的素材：只列本作品已有的原图素材，写进大纲页 assetIds
export function pageAssetChoices(refs) {
  return (Array.isArray(refs) ? refs : [])
    .filter(r => r?.id && r.hash && Array.isArray(r.roles) && r.roles.includes('original'))
    .map(r => ({ id: r.id, hash: r.hash, name: r.originalName || r.id }))
}

export function liveStaleIds(stalePageIds, cards) {
  const stale = new Set(Array.isArray(stalePageIds) ? stalePageIds : [])
  return (cards ?? []).map(c => c?.id).filter(id => id && stale.has(id))
}

export const versionGenerating = (job, runId) =>
  Boolean(job && job.status === 'running' && !job.cancelled && job.runId === runId)

// 没有 HTML 的占位页：本版任务正在画它为「出图中」，否则「出图失败」
// collabIds：零 key 协作已派给对话模型画、本机没有任务记录的页
export function placeholderState({ job, runId, pageId, drawingIds = [], collabIds = [] }) {
  if (drawingIds.includes(pageId) || collabIds.includes(pageId)) return 'drawing'
  if (!versionGenerating(job, runId)) return 'failed'
  if (job.pages?.[pageId]?.state === 'failed') return 'failed'
  const targets = job.targetPageIds
  return !Array.isArray(targets) || targets.includes(pageId) ? 'drawing' : 'failed'
}

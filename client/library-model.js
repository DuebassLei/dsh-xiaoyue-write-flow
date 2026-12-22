// client/library-model.js
// 图库页的纯逻辑：版本链折叠、类型筛选、搜索、分组。无 DOM 依赖，可在 node:test 里直接测。
export const LIBRARY_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'cover', label: '封面' },
  { id: 'inline', label: '插图' },
  { id: 'body', label: '正文图' },
  { id: 'asset', label: '素材' },
]
export const KIND_LABELS = { cover: '封面', inline: '插图', body: '正文图', asset: '素材' }

// 稿件标题有时带 Markdown 转义（如 AGENTS\.md），展示前还原成原字符
const MD_ESCAPE = /\\([\\`*_{}[\]()#+\-.!|<>~])/g
export function plainTitle(value) {
  return String(value ?? '').replace(MD_ESCAPE, '$1')
}

const byTime = (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))

export function groupByChain(items) {
  const chains = new Map()
  for (const item of items ?? []) {
    const list = chains.get(item.chainKey) ?? []
    list.push(item)
    chains.set(item.chainKey, list)
  }
  return [...chains.entries()].map(([chainKey, list]) => {
    const versions = [...list].sort((a, b) => Number(b.origin === 'snapshot') - Number(a.origin === 'snapshot') || byTime(a, b))
    const candidates = versions.filter(item => item.origin !== 'snapshot')
    const pool = candidates.length ? candidates : versions
    const lead = pool.find(item => item.inUse) ?? pool[pool.length - 1]
    const root = versions.find(item => item.key === chainKey) ?? versions[0]
    const visibleVersions = candidates.length ? candidates : versions
    return {
      chainKey, lead, root, versions,
      versionLabel: visibleVersions.length > 1 ? `v${visibleVersions.length}` : '',
      articleId: versions.find(item => item.articleId)?.articleId ?? null,
      articleTitle: versions.find(item => item.articleTitle)?.articleTitle ?? '',
      articleUpdatedAt: versions.reduce((max, item) => (String(item.articleUpdatedAt) > max ? String(item.articleUpdatedAt) : max), ''),
      inUse: versions.some(item => item.inUse),
    }
  })
}

export function cardKind(card) {
  if (card.lead?.kind && card.lead.kind !== 'asset') return card.lead.kind
  const prefix = String(card.chainKey).split(':')[0]
  if (['cover', 'inline', 'body'].includes(prefix)) return prefix
  const bound = card.versions?.find(item => item.kind && item.kind !== 'asset')
  return bound ? bound.kind : 'asset'
}

// 展册版面：在用封面做主图，正文插图与正文图排胶片条，未在用的封面归入历史候选
export function splitArticleCards(section) {
  const hero = []
  const strip = []
  const history = []
  for (const card of section?.cards ?? []) {
    if (cardKind(card) !== 'cover') strip.push(card)
    else if (card.inUse) hero.push(card)
    else history.push(card)
  }
  for (const card of section?.hiddenCards ?? []) history.push(card)
  return { hero, strip, history }
}

export function matchesQuery(card, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  return card.versions.some(item => [item.articleTitle, item.prompt, item.title, item.anchorText]
    .some(value => String(value ?? '').toLowerCase().includes(q)))
}

export function buildLibrarySections(items, { kind = 'all', query = '', layout = 'article', historyOpen = new Set(), showAllHistory = false } = {}) {
  const cards = groupByChain(items)
    .filter(card => kind === 'all' || cardKind(card) === kind)
    .filter(card => matchesQuery(card, query))
  if (!cards.length) return []
  const newestFirst = (a, b) => String(b.lead.createdAt ?? '').localeCompare(String(a.lead.createdAt ?? ''))
  if (layout === 'flat') return [{ id: 'flat', title: '', cards: [...cards].sort(newestFirst), hiddenCovers: 0, hiddenCards: [] }]
  const sections = []
  const free = cards.filter(card => !card.articleId).sort(newestFirst)
  if (free.length) sections.push({ id: 'assets', title: '散页', cards: free, hiddenCovers: 0, hiddenCards: [] })
  const byArticle = new Map()
  for (const card of cards.filter(item => item.articleId)) {
    const list = byArticle.get(card.articleId) ?? []
    list.push(card)
    byArticle.set(card.articleId, list)
  }
  const order = { cover: 0, inline: 1, body: 2, asset: 3 }
  const articleSections = [...byArticle.entries()].map(([id, list]) => {
    const sorted = [...list].sort((a, b) => order[cardKind(a)] - order[cardKind(b)] || Number(b.inUse) - Number(a.inUse) || newestFirst(a, b))
    const open = showAllHistory || historyOpen.has(id) || kind === 'cover'
    const visible = open ? sorted : sorted.filter(card => cardKind(card) !== 'cover' || card.inUse)
    const hiddenCards = open ? [] : sorted.filter(card => cardKind(card) === 'cover' && !card.inUse)
    return {
      id, title: list[0].articleTitle, cards: visible,
      hiddenCovers: hiddenCards.length,
      hiddenCards,
      updatedAt: list.reduce((max, card) => (card.articleUpdatedAt > max ? card.articleUpdatedAt : max), ''),
    }
  }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return [...sections, ...articleSections]
}

// 选图层：只取图库自有图（ref.kind === 'asset'），最新在前
export function pickableLibraryImages(view) {
  return (view?.items ?? [])
    .filter(item => item.ref?.kind === 'asset')
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    .map(item => ({ id: item.ref.assetId, title: item.title ?? '', url: item.url, width: item.width ?? 0, height: item.height ?? 0 }))
}

// 贴图页是 3:4；比例差在 0.02 内直接放入，否则放入前要裁切（与画布放图同一容差）
const NAMED_RATIOS = [[1, 1], [4, 5], [5, 4], [2, 3], [3, 2], [4, 3], [16, 9], [9, 16]]
export function pageFitLabel(width, height) {
  const r = width && height ? width / height : 0
  if (!r) return { fits: false, ratio: '' }
  if (Math.abs(r - 3 / 4) <= 0.02) return { fits: true, ratio: '3:4' }
  const named = NAMED_RATIOS.find(([w, h]) => Math.abs(r - w / h) <= 0.02)
  return { fits: false, ratio: named ? `${named[0]}:${named[1]}` : '' }
}

// 贴图首页 @ 候选源
export function libraryMentionSource(view) {
  return pickableLibraryImages(view).map(({ id, title, url }) => ({ id, title: title || '未命名素材', thumbnail: url }))
}

// 图库「绑定」弹窗的贴图目标：只列已有版本的未归档作品（草稿、待确认大纲的不列），生成中的置灰
export function bindableNewspicWorks(works) {
  return (works ?? [])
    .filter(w => !w.archivedAt && w.activeRunId && w.status !== 'draft' && w.status !== 'awaiting-review')
    .map(w => {
      const generating = w.status === 'generating'
      return { id: w.id, title: w.title || '未命名贴图', disabled: generating, reason: generating ? '生成中' : '' }
    })
}

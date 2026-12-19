import { BANNER_CHOICES, BANNER_STYLES, DEFAULT_BANNER } from './banner.js'
import { JsonStore } from './store.js'
import { PREP_EMPTY, deriveLinkedArticleStatus, resolveSponsoredBrief } from './prep.js'

export function bannerView(article) {
  const style = article.bannerStyle ?? DEFAULT_BANNER
  const saved = article.banners?.[style]
  return {
    style,
    choices: BANNER_CHOICES.map(id => ({
      id,
      name: BANNER_STYLES[id]?.name ?? '不要横幅',
      desc: BANNER_STYLES[id]?.desc ?? '不显示开头横幅，直接从正文开始',
      ...(id === 'none' ? {} : { badge: id.toUpperCase() }),
    })),
    ready: style === 'none' || Boolean(saved),
    warnings: saved?.warnings ?? [],
    at: saved?.at ?? null,
  }
}

export const prepStores = new WeakMap()

export function getPrepStore(deps) {
  if (deps.prepStore) return deps.prepStore
  if (!prepStores.has(deps.store)) {
    prepStores.set(deps.store, new JsonStore(deps.store.root, { file: 'prep.json', empty: PREP_EMPTY }))
  }
  return prepStores.get(deps.store)
}

export function sortBagNotes(notes) {
  return (notes ?? []).slice().sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    if (pinDiff !== 0) return pinDiff
    const timeDiff = String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
    if (timeDiff !== 0) return timeDiff
    return String(a.id ?? '').localeCompare(String(b.id ?? ''))
  })
}

export function enrichPrepView(prepState, articles) {
  const bags = (prepState?.bags ?? []).map(bag => {
    const { status: linkedArticleStatus, article } = deriveLinkedArticleStatus(bag, articles)
    const linkedArticle = article
      ? {
          id: article.id,
          title: article.title || article.topic || '未命名文章',
          scheduledFor: article.scheduledFor ?? null,
          publishedAt: article.publishedAt ?? null,
          archivedAt: article.archivedAt ?? null,
          updatedAt: article.updatedAt ?? null,
        }
      : null
    return {
      ...bag,
      linkedArticleStatus,
      linkedArticle,
    }
  })
  return {
    v: prepState?.v ?? 1,
    bags,
    notes: prepState?.notes ?? [],
  }
}

export async function prepView(prepStore, store) {
  const [prepState, articleState] = await Promise.all([prepStore.read(), store.read()])
  return enrichPrepView(prepState, articleState.articles)
}

export function buildPrepPlaceholders(prepState) {
  const noteCountByBag = new Map()
  for (const note of prepState?.notes ?? []) {
    if (note?.bagId) noteCountByBag.set(note.bagId, (noteCountByBag.get(note.bagId) ?? 0) + 1)
  }
  return (prepState?.bags ?? [])
    .filter(bag => bag && !bag.archivedAt && !bag.articleId && Boolean(bag.targetDate))
    .map(bag => ({
      id: bag.id,
      title: bag.title,
      type: bag.type,
      partner: bag.type === 'sponsored' ? (bag.brief?.partner ?? '') : '',
      targetDate: bag.targetDate,
      noteCount: noteCountByBag.get(bag.id) ?? 0,
    }))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate)
      || Number(b.type === 'sponsored') - Number(a.type === 'sponsored')
      || a.id.localeCompare(b.id))
}

export function buildSourceBagView(article, prepState, articles) {
  if (!article?.sourceBagId && !article?.sponsoredSnapshot) return null
  const bag = article.sourceBagId
    ? (prepState?.bags ?? []).find(b => b && b.id === article.sourceBagId) ?? null
    : null
  const resolvedBrief = resolveSponsoredBrief(article, prepState)
  if (bag) {
    const { status: linkedArticleStatus } = deriveLinkedArticleStatus(bag, articles)
    const notes = sortBagNotes((prepState?.notes ?? []).filter(n => n && n.bagId === bag.id))
    return {
      id: bag.id,
      title: bag.title,
      type: bag.type,
      brief: bag.type === 'sponsored' ? resolvedBrief : null,
      notes,
      linkedArticleStatus,
      exists: true,
    }
  }
  if (resolvedBrief) {
    return {
      id: article.sourceBagId ?? null,
      title: article.topic || resolvedBrief.partner || '',
      type: 'sponsored',
      brief: resolvedBrief,
      notes: [],
      linkedArticleStatus: null,
      exists: false,
    }
  }
  return {
    id: article.sourceBagId ?? null,
    title: article.topic || '',
    type: 'topic',
    brief: null,
    notes: [],
    linkedArticleStatus: null,
    exists: false,
  }
}

import { computeNewspicCardKey } from '../src/derive-shared.js'
import { deriveDraftKey } from './derive-draft-model.js'

const GRID_GAP = 28
const GRID_MAX_COLS = 3

// 大卡片网格：按可用宽度铺满，最多 3 列
export function fitGrid({ width, count }) {
  const cols = Math.min(GRID_MAX_COLS, Math.max(1, count))
  const raw = (width - (cols - 1) * GRID_GAP) / (cols * 1080)
  const zoom = Math.round(Math.max(0.14, Math.min(0.5, raw)) * 100) / 100
  return { cols, zoom, totalWidth: cols * Math.round(1080 * zoom) + (cols - 1) * GRID_GAP }
}

// Fit the original 1080 × 1440 artboard inside the stage, including fractional layouts.
export function fitPreview(width, height) {
  const unit = Math.max(0, Math.floor(Math.min(width / 3, height / 4)))
  return { width: unit * 3, height: unit * 4, zoom: unit / 360 }
}

export function hasSameAccountNewspic(run, mpAppId = '') {
  const saved = run?.wechatNewspic
  if (!saved?.mediaId) return false
  const cleanAppId = String(mpAppId ?? '').trim()
  if (cleanAppId && saved.appId) return saved.appId === cleanAppId
  if (typeof saved.sameAccount === 'boolean') return saved.sameAccount
  return !saved.appId
}

/**
 * 独立作品的推送回执记在 work.deliveries（按版本、账号），而画布的增量复用读 run.wechatNewspic：
 * 取该版本最近一次成功推送的回执给画布用。旧文章迁移来的 legacy 回执服务端不能原地更新，不拿来复用。
 */
export function workRunNewspicReceipt(work, runId) {
  const latest = Object.values(work?.deliveries ?? {})
    .filter(d => d?.runId === runId && d.mediaId && !d.legacy && d.status === 'succeeded')
    .sort((a, b) => String(b.pushedAt ?? '').localeCompare(String(a.pushedAt ?? '')))[0]
  if (!latest) return null
  return {
    mediaId: latest.mediaId,
    appId: latest.appId ?? null,
    pushedAt: latest.pushedAt ?? null,
    cards: Array.isArray(latest.cardReceipts) ? latest.cardReceipts : [],
  }
}

export function newspicActionLabel(run, mpAppId = '') {
  return hasSameAccountNewspic(run, mpAppId) ? '更新贴图' : '推送贴图'
}

export function planNewspicIncrementalPush({
  cards = [],
  run = null,
  mpAppId = '',
  palette = null,
  author = '',
  deckStyle = 'tech',
  tweaks = null,
  customCss = '',
  designPrompt = '',
  artDirection = null,
  template = undefined,
  forceFullRender = false,
} = {}) {
  const safeCards = Array.isArray(cards) ? cards : []
  const canReuse = !forceFullRender && hasSameAccountNewspic(run, mpAppId)
  const savedByKey = new Map()
  if (canReuse && Array.isArray(run?.wechatNewspic?.cards)) {
    for (const entry of run.wechatNewspic.cards) {
      if (entry?.cardKey && entry?.mediaId && !savedByKey.has(entry.cardKey)) {
        savedByKey.set(entry.cardKey, entry)
      }
    }
  }
  const items = []
  const dirtyIndices = []
  const reusedIndices = []
  for (let i = 0; i < safeCards.length; i++) {
    const cardKey = computeNewspicCardKey({
      card: safeCards[i],
      index: i,
      total: safeCards.length,
      palette,
      author,
      deckStyle,
      tweaks,
      customCss,
      designPrompt,
      artDirection,
      template,
    })
    const saved = savedByKey.get(cardKey) ?? null
    if (saved?.mediaId) {
      reusedIndices.push(i)
      items.push({ index: i, cardKey, reused: true, saved })
    } else {
      dirtyIndices.push(i)
      items.push({ index: i, cardKey, reused: false, saved: null })
    }
  }
  const textOnly = safeCards.length > 0 && dirtyIndices.length === 0
  return {
    items,
    dirtyIndices,
    reusedIndices,
    textOnly,
    renderCount: dirtyIndices.length,
    reuseCount: reusedIndices.length,
  }
}

export function newspicGuide(article, mpAppId, drafts = {}) {
  if (article.newspicJob?.status === 'running') return ['正在推送贴图', '查看推送进度']
  if (article.xhsJob) return ['正在制作贴图', '查看图卡生成进度']
  const record = article.derivatives?.find(item => item.platform === 'xhs')
  const runs = article.xhsRuns ?? []
  const run = runs.find(item => item.id === record?.id) ?? runs.find(item => item.active) ?? record ?? runs.at(-1)
  if (!run) return ['把这篇文章做成贴图', 'AI 提炼正文，生成公众号图卡']
  const local = drafts[deriveDraftKey(article.id, 'xhs', run.id)]
  const count = local?.payload?.cards?.length ?? run.cardCount ?? run.payload?.cards?.length ?? 0
  const stats = `${count} 张图卡 · ${runs.length || 1} 套版本`
  if (record?.stale || run.stale) return ['母稿已更新', '查看贴图，按最新正文生成新版']
  if (local) return ['继续编辑贴图', `${count} 张图卡 · 有未保存修改`]
  if (hasSameAccountNewspic(run, mpAppId)) return ['查看贴图', '曾推送至公众号草稿箱，可更新']
  return ['继续编辑贴图', stats]
}

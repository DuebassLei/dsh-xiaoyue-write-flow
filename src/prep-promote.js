// 备稿升格成稿：备料单 Markdown 格式化与跨 Store 四步幂等升格协议。

import { join } from 'node:path'
import { PREP_LIMITS, batchNotes, ensureState, fail, normalizeBrief } from './prep-model.js'
import { createHash, randomUUID } from 'node:crypto'
import { atOn, scheduleTime as parseScheduleTime } from './schedule-time.js'
import { createArticle, newId, setSchedule } from './article.js'
import { feishuImageUrls } from './markdown-images.js'
import { extractArticlePrepAssetRefs } from './prep-assets.js'

function sortIncludedNotes(notes) {
  return (notes ?? [])
    .filter(note => note && note.included !== false)
    .slice()
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      if (pinDiff !== 0) return pinDiff
      const timeDiff = String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
      if (timeDiff !== 0) return timeDiff
      return String(a.id ?? '').localeCompare(String(b.id ?? ''))
    })
}
const escapeCell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
function formatNoteBullet(note, root) {
  if (note.kind === 'image' && note.image) {
    const label = note.text || note.image.name || '截图'
    const assetPath = root
      ? join(root, 'prep-assets', `${note.image.assetId}.${note.image.ext}`)
      : `prep-assets/${note.image.assetId}.${note.image.ext}`
    return `- [截图] ${label}（\`${assetPath}\`）`
  }
  return `- ${String(note.text ?? '').replace(/\r?\n/g, '\n  ')}`
}
/**
 * 确定性生成结构化「备料单 Markdown」（供站外写作复制与 CLI 导出共用）。
 * @param {object} bag - 选题袋对象。
 * @param {Array<object>} notes - 袋内纸条列表。
 * @param {{ root?: string }} [options] - 可选存储根目录，用于拼接本地图片路径。
 * @returns {string}
 */
export function formatBriefMarkdown(bag, notes, { root } = {}) {
  const lines = [`# ${bag?.title ?? '未命名选题'}`, '']
  lines.push(`- 类型：${bag?.type === 'sponsored' ? '商单' : '普通选题'}`)
  if (bag?.targetDate) lines.push(`- 目标日期：${bag.targetDate}`)

  if (bag?.type === 'sponsored') {
    const brief = normalizeBrief(bag.brief, { truncate: true })
    lines.push('', '## 甲方要点', '')
    lines.push('| 项目 | 内容 |')
    lines.push('| :--- | :--- |')
    lines.push(`| 合作方 | ${escapeCell(brief.partner) || '-'} |`)
    lines.push(`| 核心卖点 | ${escapeCell(brief.sellingPoints) || '-'} |`)
    lines.push(`| 必带信息 | ${brief.mustInclude.length ? escapeCell(brief.mustInclude.join(' / ')) : '-'} |`)
    lines.push(`| 禁忌红线 | ${brief.taboo.length ? escapeCell(brief.taboo.join(' / ')) : '-'} |`)
  }

  const included = sortIncludedNotes(notes)
  const pinned = included.filter(n => n.pinned)
  const normal = included.filter(n => !n.pinned)

  lines.push('', '## 备料想法')
  if (included.length === 0) {
    lines.push('', '- （暂无已纳入的想法）')
  } else {
    if (pinned.length > 0) {
      lines.push('', '### ★ 核心切入点', '')
      for (const note of pinned) lines.push(formatNoteBullet(note, root))
    }
    if (normal.length > 0) {
      if (pinned.length > 0) lines.push('', '### 其他想法', '')
      else lines.push('')
      for (const note of normal) lines.push(formatNoteBullet(note, root))
    }
  }

  return `${lines.join('\n')}\n`
}
/**
 * 将选题袋与已纳入纸条整理为供 AI 起草使用的纯文本 material；图片纸条转写为 `[截图：<说明或文件名>]` 线索。
 * @param {object} bag - 选题袋对象。
 * @param {Array<object>} notes - 袋内纸条列表。
 * @returns {string}
 */
export function buildPromotionMaterial(bag, notes) {
  const sections = []

  if (bag?.type === 'sponsored') {
    const brief = normalizeBrief(bag.brief, { truncate: true })
    const briefLines = []
    if (brief.partner) briefLines.push(`合作方：${brief.partner}`)
    if (brief.sellingPoints) briefLines.push(`核心卖点：${brief.sellingPoints}`)
    if (brief.mustInclude.length) briefLines.push(`必带信息：${brief.mustInclude.join('、')}`)
    if (brief.taboo.length) briefLines.push(`禁忌红线：${brief.taboo.join('、')}`)
    if (briefLines.length) {
      sections.push(`【商单约束】\n${briefLines.join('\n')}`)
    }
  }

  const included = sortIncludedNotes(notes)
  if (included.length > 0) {
    const formatItem = note => {
      const prefix = note.pinned ? '★ ' : ''
      if (note.kind === 'image' && note.image) {
        const label = note.text || note.image.name || '图片素材'
        return `- ${prefix}[截图：${label}]`
      }
      return `- ${prefix}${note.text}`
    }
    sections.push(`【备料想法】\n${included.map(formatItem).join('\n')}`)
  }

  return sections.join('\n\n')
}
function toSponsoredSnapshot(brief) {
  const normalized = normalizeBrief(brief, { truncate: true })
  return {
    partner: normalized.partner,
    sellingPoints: normalized.sellingPoints,
    mustInclude: [...normalized.mustInclude],
    taboo: [...normalized.taboo],
  }
}
/**
 * 解析文章当前有效的商单约束（精确 3 分支规则）：
 * 1. 来源袋存在且 type === 'sponsored'（即使已归档）→ 返回实时 bag.brief；
 * 2. 来源袋存在且 type === 'topic' → 返回 null（停止商单体检）；
 * 3. 来源袋缺失或文章无 sourceBagId → 兜底返回 article.sponsoredSnapshot ?? null。
 * @param {object|null|undefined} article - 文章对象。
 * @param {object|null|undefined} prepState - 备稿状态对象。
 * @returns {{ partner: string, sellingPoints: string, mustInclude: string[], taboo: string[] } | null}
 */
export function resolveSponsoredBrief(article, prepState) {
  if (!article || typeof article !== 'object') return null
  if (article.sourceBagId) {
    const bag = (prepState?.bags ?? []).find(b => b && b.id === article.sourceBagId)
    if (bag) {
      return bag.type === 'sponsored' ? toSponsoredSnapshot(bag.brief) : null
    }
  }
  if (article.sponsoredSnapshot && typeof article.sponsoredSnapshot === 'object') {
    return toSponsoredSnapshot(article.sponsoredSnapshot)
  }
  return null
}
/**
 * 根据 Store 中的文章列表推导已成稿袋子的关联状态。
 * @param {object|null|undefined} bag - 选题袋对象。
 * @param {Array<object>} articles - 文章列表。
 * @returns {{ status: 'active'|'archived'|'deleted'|null, article: object|null }}
 */
export function deriveLinkedArticleStatus(bag, articles) {
  if (!bag?.articleId) return { status: null, article: null }
  const article = (articles ?? []).find(a => a && a.id === bag.articleId) ?? null
  if (!article) return { status: 'deleted', article: null }
  if (article.archivedAt != null) return { status: 'archived', article }
  return { status: 'active', article }
}
/**
 * 清除已删除原稿在袋子上的陈旧关联，供用户显式选择「重新升格成稿」前调用。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {string} bagId - 选题袋 ID。
 * @returns {object} 更新后的袋子对象。
 */
export function resetDeletedBagLink(state, bagId) {
  ensureState(state)
  const bag = state.bags.find(b => b.id === bagId)
  if (!bag) throw fail('选题袋不存在。', 404)
  if (bag.pendingPromotion != null) {
    throw fail('选题袋正在升格中，无法重置关联。', 409)
  }
  bag.articleId = null
  bag.promotedAt = null
  delete bag.lastPromotionOp
  delete bag.expiredPromotion
  bag.updatedAt = new Date().toISOString()
  return bag
}

// 删除稿面原稿后调用：清理仍指向该文章的袋关联，让袋子退回未关联可升格态。
// 仅清 articleId 仍指向被删文章的袋；袋已指向其他文章时不受影响。
export function forgetDeletedBagLink(state, articleId) {
  ensureState(state)
  let changed = 0
  for (const bag of state.bags) {
    if (bag.articleId !== articleId) continue
    if (bag.pendingPromotion != null) continue
    bag.articleId = null
    bag.promotedAt = null
    delete bag.lastPromotionOp
    delete bag.expiredPromotion
    bag.updatedAt = new Date().toISOString()
    changed += 1
  }
  return { changed }
}
const PROMOTE_MODES = new Set(['ai', 'blank', 'import'])
function promotionPayloadHash({ bagId, noteIds, title, mode, markdown, scheduleTime }) {
  const canonical = JSON.stringify({
    bagId: bagId ?? null,
    noteIds: Array.isArray(noteIds) ? [...new Set(noteIds)] : null,
    title: typeof title === 'string' ? title.trim() : null,
    mode,
    markdown: mode === 'import' ? String(markdown ?? '') : '',
    scheduleTime: scheduleTime ?? null,
  })
  return createHash('sha256').update(canonical).digest('hex')
}
function resolvePromotionSchedule(bagTargetDate, explicitScheduleTime) {
  if (explicitScheduleTime != null && explicitScheduleTime !== '') {
    try {
      return parseScheduleTime(explicitScheduleTime)
    } catch {
      throw fail('排期时间格式无效。', 400)
    }
  }
  if (bagTargetDate != null && bagTargetDate !== '') {
    try {
      return atOn(bagTargetDate, 20, 0)
    } catch {
      throw fail('目标日期格式无效，无法生成排期时间。', 400)
    }
  }
  return null
}
/**
 * 跨 Store 轻量对账恢复：
 * 1. pendingPromotion 对应文章已存在 → 补完绑定并清除 pendingPromotion；
 * 2. pendingPromotion 对应文章不存在且已超时（> staleMs）→ 清除 pendingPromotion 恢复可重试态；
 * 3. 无 pendingPromotion 但存在 sourceBagId 指向该袋的文章且 bag.articleId 为空 → 自动回绑。
 * @param {object} prepStore - JsonStore 实例。
 * @param {object} store - Store 实例。
 * @param {{ staleMs?: number, now?: number }} [options] - 超时阈值与当前时间戳。
 * @returns {Promise<{ completed: number, cleared: number, relinked: number }>}
 */
export async function reconcilePrep(prepStore, store, { staleMs = 30_000, now = Date.now() } = {}) {
  const articleState = await store.read()
  const articles = articleState?.articles ?? []
  const articleById = new Map()
  const articleBySourceBagId = new Map()
  for (const article of articles) {
    if (!article?.id) continue
    articleById.set(article.id, article)
    if (article.sourceBagId && !articleBySourceBagId.has(article.sourceBagId)) {
      articleBySourceBagId.set(article.sourceBagId, article)
    }
  }

  const currentPrep = await prepStore.read()
  const needsWork = (currentPrep?.bags ?? []).some(
    bag => bag && (bag.pendingPromotion != null || (!bag.articleId && articleBySourceBagId.has(bag.id))),
  )
  if (!needsWork) return { completed: 0, cleared: 0, relinked: 0 }

  return prepStore.update(state => {
    ensureState(state)
    const nowIso = new Date(now).toISOString()
    let completed = 0
    let cleared = 0
    let relinked = 0

    for (const bag of state.bags) {
      if (bag.pendingPromotion) {
        const pending = bag.pendingPromotion
        const matched = articleById.get(pending.articleId) ?? articleBySourceBagId.get(bag.id) ?? null
        if (matched) {
          bag.articleId = matched.id
          bag.promotedAt = bag.promotedAt || matched.createdAt || nowIso
          const promotion = matched.sourceBagPromotion
            ?? (matched.id === pending.articleId ? pending : null)
          if (promotion?.operationId) {
            const { operationId, payloadHash, mode } = promotion
            bag.lastPromotionOp = { operationId, payloadHash, mode }
          }
          delete bag.expiredPromotion
          bag.pendingPromotion = null
          bag.updatedAt = nowIso
          completed += 1
        } else {
          const createdMs = Date.parse(pending.createdAt)
          const ageMs = Number.isFinite(createdMs) ? now - createdMs : Infinity
          if (ageMs > staleMs) {
            bag.expiredPromotion = pending
            bag.pendingPromotion = null
            bag.updatedAt = nowIso
            cleared += 1
          }
        }
      } else if (!bag.articleId) {
        const linked = articleBySourceBagId.get(bag.id)
        if (linked) {
          bag.articleId = linked.id
          bag.promotedAt = bag.promotedAt || linked.createdAt || nowIso
          if (linked.sourceBagPromotion) bag.lastPromotionOp = linked.sourceBagPromotion
          delete bag.expiredPromotion
          bag.pendingPromotion = null
          bag.updatedAt = nowIso
          relinked += 1
        }
      }
    }

    return { completed, cleared, relinked }
  })
}
/**
 * 跨 Store 四步幂等升格协议（预占 → 建稿 → 落定 → 返回供异步流水线触发）。
 * 不使用跨 Store 嵌套锁，支持崩溃对账、同 operationId 幂等重试、载荷冲突检测与慢写竞态防护。
 * @param {object} params
 * @returns {Promise<{ articleId: string, bagId: string, created: boolean, mode: string, scheduledFor: string|null, feishuUrls: string[], prepAssetRefs: Array<{ assetId: string, ext: string|null, raw: string }> }>}
 */
export async function promoteBag({
  prepStore,
  store,
  bagId,
  noteIds,
  title,
  mode,
  markdown,
  operationId,
  scheduleTime,
  preserveCurrentId = false,
  autoGenerate = null,
  testHooks,
} = {}) {
  if (!PROMOTE_MODES.has(mode)) {
    throw fail('无效的成稿模式，仅支持 ai、blank 或 import。', 400)
  }
  if (mode === 'import' && (typeof markdown !== 'string' || !markdown.trim())) {
    throw fail('导入成稿需要提供非空 Markdown 正文。', 400)
  }

  const normalizedBagId = typeof bagId === 'string' && bagId.trim() ? bagId.trim() : null
  const normalizedNoteIds = !normalizedBagId && Array.isArray(noteIds)
    ? [...new Set(noteIds.filter(id => typeof id === 'string' && id))]
    : null

  if (!normalizedBagId && (!normalizedNoteIds || normalizedNoteIds.length === 0)) {
    throw fail('请指定选题袋或选择至少一条自由纸条。', 400)
  }

  let validatedExplicitSchedule = null
  if (scheduleTime != null && scheduleTime !== '') {
    validatedExplicitSchedule = resolvePromotionSchedule(null, scheduleTime)
  }

  const opId = typeof operationId === 'string' && operationId.trim() ? operationId.trim() : randomUUID()
  const payloadHash = promotionPayloadHash({
    bagId: normalizedBagId,
    noteIds: normalizedNoteIds,
    title: typeof title === 'string' ? title : null,
    mode,
    markdown: mode === 'import' ? markdown : '',
    scheduleTime: validatedExplicitSchedule,
  })

  // Step 1: 在 prepStore 中幂等校验并预占 pendingPromotion
  const step1 = await prepStore.update(state => {
    ensureState(state)
    const nowIso = new Date().toISOString()

    // 检查是否已有同一 operationId 的进行中或已完成记录
    const opBag = state.bags.find(
      b => b.pendingPromotion?.operationId === opId || b.lastPromotionOp?.operationId === opId
        || b.expiredPromotion?.operationId === opId,
    )
    if (opBag) {
      if (normalizedBagId && opBag.id !== normalizedBagId) {
        throw fail('操作标识已用于其他选题袋，参数冲突。', 409)
      }
      const storedRecord = opBag.pendingPromotion?.operationId === opId
        ? opBag.pendingPromotion
        : opBag.lastPromotionOp ?? opBag.expiredPromotion
      if (storedRecord?.payloadHash && storedRecord.payloadHash !== payloadHash) {
        throw fail('同一操作标识的升格参数不一致。', 409)
      }

      if (opBag.articleId && !opBag.pendingPromotion) {
        return {
          alreadyFinalized: true,
          bagId: opBag.id,
          articleId: opBag.articleId,
          mode: opBag.lastPromotionOp?.mode || mode,
        }
      }

      const scheduledFor = resolvePromotionSchedule(opBag.targetDate, validatedExplicitSchedule)
      if (opBag.pendingPromotion && opBag.pendingPromotion.operationId !== opId) {
        throw fail('该选题袋正在升格中，请稍后重试。', 409)
      }
      if (!opBag.pendingPromotion) {
        if (opBag.archivedAt) throw fail('已归档的选题袋不能直接升格，请先恢复。', 409)
        opBag.pendingPromotion = { ...storedRecord, createdAt: nowIso }
        delete opBag.expiredPromotion
        opBag.updatedAt = nowIso
      }
      const bagNotes = state.notes.filter(n => n.bagId === opBag.id)
      return {
        alreadyFinalized: false,
        bagId: opBag.id,
        articleId: opBag.pendingPromotion.articleId,
        topic: opBag.title,
        material: buildPromotionMaterial(opBag, bagNotes),
        sponsoredSnapshot: opBag.type === 'sponsored' ? toSponsoredSnapshot(opBag.brief) : null,
        scheduledFor,
      }
    }

    let bag
    if (normalizedBagId) {
      bag = state.bags.find(b => b.id === normalizedBagId)
      if (!bag) throw fail('选题袋不存在。', 404)
      if (bag.archivedAt) throw fail('已归档的选题袋不能直接升格，请先恢复。', 409)
      if (bag.articleId != null) throw fail('该选题袋已成稿，请勿重复升格。', 409)
      if (bag.pendingPromotion != null) throw fail('该选题袋正在升格中，请稍后重试。', 409)
      // 在修改任何状态前校验目标日期，避免失败时污染内存缓存
      const scheduledFor = resolvePromotionSchedule(bag.targetDate, validatedExplicitSchedule)
      const articleId = newId('a')
      bag.pendingPromotion = { operationId: opId, payloadHash, articleId, mode, createdAt: nowIso }
      bag.updatedAt = nowIso
      const bagNotes = state.notes.filter(n => n.bagId === bag.id)
      return {
        alreadyFinalized: false,
        bagId: bag.id,
        articleId,
        topic: bag.title,
        material: buildPromotionMaterial(bag, bagNotes),
        sponsoredSnapshot: bag.type === 'sponsored' ? toSponsoredSnapshot(bag.brief) : null,
        scheduledFor,
      }
    }

    // 多选自由纸条直建模式：先校验自由纸条与标题，再建袋并收拢
    const noteById = new Map(state.notes.map(n => [n.id, n]))
    const eligible = normalizedNoteIds
      .map(id => noteById.get(id))
      .filter(note => note && note.bagId === null)
    if (eligible.length === 0) {
      throw fail('选中的纸条已不存在或均已归入其他袋子。', 400)
    }
    const derivedTitle = (typeof title === 'string' && title.trim())
      ? title.trim()
      : (eligible[0].text || eligible[0].image?.name || '未命名选题').replace(/\s+/g, ' ').trim().slice(0, 24) || '未命名选题'
    if (derivedTitle.length > PREP_LIMITS.maxBagTitle) {
      throw fail(`选题标题不能超过 ${PREP_LIMITS.maxBagTitle} 字。`, 400)
    }
    const scheduledFor = resolvePromotionSchedule(null, validatedExplicitSchedule)

    const { bag: createdBag } = batchNotes(state, {
      noteIds: eligible.map(n => n.id),
      title: derivedTitle,
      onlyLoose: true,
      now: nowIso,
    })
    bag = createdBag
    const articleId = newId('a')
    bag.pendingPromotion = { operationId: opId, payloadHash, articleId, mode, createdAt: nowIso }
    bag.updatedAt = nowIso
    const bagNotes = state.notes.filter(n => n.bagId === bag.id)
    return {
      alreadyFinalized: false,
      bagId: bag.id,
      articleId,
      topic: bag.title,
      material: buildPromotionMaterial(bag, bagNotes),
      sponsoredSnapshot: null,
      scheduledFor,
    }
  })

  if (step1.alreadyFinalized) {
    const articleState = await store.read()
    const existing = (articleState?.articles ?? []).find(a => a.id === step1.articleId)
    if (!existing) {
      throw fail('原关联稿件已删除，请先重置关联后再升格。', 409)
    }
    return {
      articleId: existing.id,
      bagId: step1.bagId,
      created: false,
      mode: step1.mode,
      scheduledFor: existing.scheduledFor ?? null,
      feishuUrls: feishuImageUrls(existing.blocks),
      prepAssetRefs: extractArticlePrepAssetRefs(existing),
    }
  }

  if (testHooks?.afterPending) {
    await testHooks.afterPending({ bagId: step1.bagId, articleId: step1.articleId, operationId: opId })
  }

  // Step 2: 在 store 中幂等创建文章（同时校验 id 与 sourceBagId 防止慢写竞态）
  if (!(await prepStore.read()).bags.some(bag => bag.id === step1.bagId)) {
    throw fail('选题袋已经删除。', 409)
  }
  const requestPromotion = { operationId: opId, payloadHash, mode }
  const step2 = await store.update(state => {
    const existing = state.articles.find(a => a.id === step1.articleId || a.sourceBagId === step1.bagId)
    if (existing) {
      return {
        articleId: existing.id,
        promotion: existing.sourceBagPromotion ?? (existing.id === step1.articleId ? requestPromotion : null),
        created: false,
        scheduledFor: existing.scheduledFor ?? null,
        feishuUrls: feishuImageUrls(existing.blocks),
        prepAssetRefs: extractArticlePrepAssetRefs(existing),
      }
    }

    const article = createArticle({
      id: step1.articleId,
      topic: step1.topic,
      material: step1.material,
      markdown: mode === 'import' ? markdown : '',
      sourceBagId: step1.bagId,
      sponsoredSnapshot: step1.sponsoredSnapshot,
      autoGenerate,
    })
    article.sourceBagPromotion = requestPromotion
    if (step1.scheduledFor) {
      setSchedule(article, step1.scheduledFor)
    }
    if (state.lastLayoutPreferences) article.layoutPreferences = { ...state.lastLayoutPreferences }
    if (state.lastEndMark) article.endMark = state.lastEndMark
    if (state.lastImageFrame) article.imageFrame = state.lastImageFrame

    const feishuUrls = feishuImageUrls(article.blocks)
    if (feishuUrls.length) {
      article.imageImport = { error: '图片转存中断，可以重试。', remaining: feishuUrls.length }
    }
    const prepAssetRefs = extractArticlePrepAssetRefs(article)

    state.articles.push(article)
    if (!preserveCurrentId || !state.currentId) state.currentId = article.id

    return {
      articleId: article.id,
      promotion: requestPromotion,
      created: true,
      scheduledFor: article.scheduledFor ?? null,
      feishuUrls,
      prepAssetRefs,
    }
  })

  if (testHooks?.afterArticleCreate) {
    await testHooks.afterArticleCreate({
      bagId: step1.bagId,
      articleId: step2.articleId,
      created: step2.created,
      operationId: opId,
    })
  }

  // Step 3: 在 prepStore 中落定 articleId / promotedAt / lastPromotionOp 并清除 pendingPromotion
  const linked = await prepStore.update(state => {
    ensureState(state)
    const bag = state.bags.find(b => b.id === step1.bagId)
    if (!bag) return false
    const nowIso = new Date().toISOString()
    if (!bag.articleId) {
      bag.articleId = step2.articleId
      bag.promotedAt = bag.promotedAt || nowIso
      if (step2.promotion) bag.lastPromotionOp = step2.promotion
      delete bag.expiredPromotion
      bag.pendingPromotion = null
      bag.updatedAt = nowIso
    } else if (bag.pendingPromotion?.operationId === opId) {
      bag.pendingPromotion = null
      bag.updatedAt = nowIso
    }
    return true
  })
  if (!linked) {
    // 删除与建稿交错时，保留已落盘的稿件，解除指向已删除袋子的关联。
    await store.update(state => {
      const article = state.articles.find(a => a.id === step2.articleId && a.sourceBagId === step1.bagId)
      if (!article) return
      delete article.sourceBagId
      delete article.sourceBagPromotion
    })
    throw fail('选题袋已经删除，已保留创建的稿件。', 409)
  }

  // Step 4: 返回结果，由调用方在两侧一致后触发异步流水线 / 图片转存
  if (step2.promotion?.operationId !== opId) {
    throw fail('该选题袋已由其他操作成稿。', 409)
  }
  return {
    articleId: step2.articleId,
    bagId: step1.bagId,
    created: step2.created,
    mode,
    scheduledFor: step2.scheduledFor,
    feishuUrls: step2.feishuUrls,
    prepAssetRefs: step2.prepAssetRefs,
  }
}

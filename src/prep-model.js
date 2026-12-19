// 备稿数据模型：状态结构与限额常量、字段规范化校验、纸条与选题袋的状态操作。

import { MAX_SELLING_POINTS } from './prep-brief-text.js'
import { MAX_LOCAL_IMAGE } from './cloudinary.js'
import { parseDay } from './schedule-time.js'
import { newId } from './article.js'

/** 备稿存储初始结构。 */
export const PREP_EMPTY = { v: 1, bags: [], notes: [] }
/** 备稿服务端强制容量与字段限额。 */
export const PREP_LIMITS = Object.freeze({
  maxBags: 200,
  maxNotes: 2000,
  maxNotesPerBag: 200,
  maxBagTitle: 120,
  maxNoteText: 4000,
  maxPartner: 60,
  maxSellingPoints: MAX_SELLING_POINTS,
  maxListItems: 20,
  maxListItemLength: 120,
  maxRawText: 20000,
  maxAssetBytes: MAX_LOCAL_IMAGE,
  orphanMaxAgeMs: 24 * 60 * 60 * 1000,
})
export const EXT_MIME = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
})
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const UUID_CI_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FIRST_URL_RE = /https?:\/\/[^\s<>'"\u3000-\u303f\uff00-\uffef]+/i
export const fail = (message, status = 400) => Object.assign(new Error(message), { status })
export function ensureState(state) {
  if (!state || typeof state !== 'object') throw fail('备稿状态对象无效。', 400)
  if (!Array.isArray(state.bags)) state.bags = []
  if (!Array.isArray(state.notes)) state.notes = []
  return state
}
function extractFirstLink(text) {
  const match = FIRST_URL_RE.exec(String(text ?? ''))
  if (!match) return null
  const raw = match[0].replace(/[.,;:!?。，；：！？）】》」』]+$/, '')
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return { url: raw, host: parsed.host }
  } catch {
    return null
  }
}
/**
 * 自动判定纸条类型（image > link > text）并提取首个链接信息。
 * @param {string} text - 纸条正文。
 * @param {object|null|undefined} image - 图片附件元数据。
 * @returns {{ kind: 'image'|'link'|'text', link: { url: string, host: string } | null }}
 */
export function detectNoteKind(text, image) {
  if (image && typeof image === 'object' && image.assetId) {
    return { kind: 'image', link: null }
  }
  const link = extractFirstLink(text)
  if (link) return { kind: 'link', link }
  return { kind: 'text', link: null }
}
function normalizeListField(value, fieldLabel, { truncate = false } = {}) {
  let rawItems
  if (value == null) {
    rawItems = []
  } else if (Array.isArray(value)) {
    rawItems = value.map(item => String(item ?? '').trim()).filter(Boolean)
  } else if (typeof value === 'string') {
    rawItems = value.split(/[\r\n,，]+/).map(item => item.trim()).filter(Boolean)
  } else {
    if (truncate) rawItems = []
    else throw fail(`${fieldLabel}格式无效。`, 400)
  }

  if (truncate) {
    return rawItems
      .slice(0, PREP_LIMITS.maxListItems)
      .map(item => item.slice(0, PREP_LIMITS.maxListItemLength))
  }

  if (rawItems.length > PREP_LIMITS.maxListItems) {
    throw fail(`${fieldLabel}最多只能填写 ${PREP_LIMITS.maxListItems} 条。`, 400)
  }
  for (const item of rawItems) {
    if (item.length > PREP_LIMITS.maxListItemLength) {
      throw fail(`${fieldLabel}单条不能超过 ${PREP_LIMITS.maxListItemLength} 字。`, 400)
    }
  }
  return rawItems
}
/**
 * 规范化并校验商单甲方要点卡字段。
 * @param {object|null|undefined} input - 原始 brief 对象。
 * @param {{ truncate?: boolean }} [options] - 是否截断而非抛错（用于 AI 抽取结果清洗）。
 * @returns {{ partner: string, sellingPoints: string, mustInclude: string[], taboo: string[], rawText: string }}
 */
export function normalizeBrief(input, { truncate = false } = {}) {
  const src = input && typeof input === 'object' ? input : {}
  let partner = typeof src.partner === 'string' ? src.partner.trim() : ''
  let sellingPoints = typeof src.sellingPoints === 'string' ? src.sellingPoints.trim() : ''
  let rawText = typeof src.rawText === 'string' ? src.rawText : ''

  if (truncate) {
    partner = partner.slice(0, PREP_LIMITS.maxPartner)
    sellingPoints = sellingPoints.slice(0, PREP_LIMITS.maxSellingPoints)
    rawText = rawText.slice(0, PREP_LIMITS.maxRawText)
  } else {
    if (partner.length > PREP_LIMITS.maxPartner) {
      throw fail(`合作方名称不能超过 ${PREP_LIMITS.maxPartner} 字。`, 400)
    }
    if (sellingPoints.length > PREP_LIMITS.maxSellingPoints) {
      throw fail(`核心卖点不能超过 ${PREP_LIMITS.maxSellingPoints} 字。`, 400)
    }
    if (rawText.length > PREP_LIMITS.maxRawText) {
      throw fail(`甲方原文不能超过 ${PREP_LIMITS.maxRawText} 字。`, 400)
    }
  }

  const mustInclude = normalizeListField(src.mustInclude, '必带信息', { truncate })
  const taboo = normalizeListField(src.taboo, '禁忌红线', { truncate })
  return { partner, sellingPoints, mustInclude, taboo, rawText }
}
/**
 * 校验并规范化目标日期（YYYY-MM-DD，年份 2000–2100）。
 * @param {string|null|undefined} value - 日期字符串或空值。
 * @returns {string|null}
 */
export function normalizeTargetDate(value) {
  if (value == null) return null
  if (typeof value !== 'string') throw fail('目标日期格式无效，需为 YYYY-MM-DD。', 400)
  const trimmed = value.trim()
  if (!trimmed) return null
  let day
  try {
    day = parseDay(trimmed)
  } catch {
    throw fail('目标日期格式无效，需为有效的 YYYY-MM-DD。', 400)
  }
  const year = day.getFullYear()
  if (year < 2000 || year > 2100) {
    throw fail('目标日期年份须在 2000 至 2100 年之间。', 400)
  }
  return trimmed
}
function normalizeImageMeta(image) {
  if (image == null) return null
  if (typeof image !== 'object') throw fail('图片元数据格式无效。', 400)
  const assetId = typeof image.assetId === 'string' ? image.assetId.trim() : ''
  const ext = typeof image.ext === 'string' ? image.ext.trim().toLowerCase() : ''
  if (!UUID_RE.test(assetId) || !Object.hasOwn(EXT_MIME, ext)) {
    throw fail('图片附件标识或格式无效。', 400)
  }
  const bytes = Number(image.bytes ?? 0)
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > PREP_LIMITS.maxAssetBytes) {
    throw fail('图片附件大小无效。', 400)
  }
  const normalized = {
    assetId,
    ext,
    mimeType: EXT_MIME[ext],
    bytes,
  }
  if (typeof image.name === 'string' && image.name.trim()) {
    normalized.name = image.name.trim().slice(0, 120)
  }
  if (typeof image.cloudinaryUrl === 'string' && image.cloudinaryUrl.trim()) {
    normalized.cloudinaryUrl = image.cloudinaryUrl.trim()
  }
  return normalized
}
function countBagNotes(state, bagId) {
  let count = 0
  for (const note of state.notes) {
    if (note.bagId === bagId) count += 1
  }
  return count
}
/**
 * 新增一条纸条。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {object} input - 纸条输入。
 * @returns {object} 新建的纸条对象。
 */
export function addNote(state, input = {}) {
  ensureState(state)
  if (state.notes.length >= PREP_LIMITS.maxNotes) {
    throw fail(`纸条总数已达上限（${PREP_LIMITS.maxNotes} 条）。`, 400)
  }
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (text.length > PREP_LIMITS.maxNoteText) {
    throw fail(`单条纸条正文不能超过 ${PREP_LIMITS.maxNoteText} 字。`, 400)
  }
  const image = normalizeImageMeta(input.image)
  if (!text && !image) {
    throw fail('纸条内容不能为空。', 400)
  }

  const now = input.now || new Date().toISOString()
  let bagId = null
  let targetBag = null
  if (input.bagId != null && input.bagId !== '') {
    targetBag = state.bags.find(b => b.id === input.bagId)
    if (!targetBag) throw fail('目标选题袋不存在。', 404)
    if (countBagNotes(state, targetBag.id) >= PREP_LIMITS.maxNotesPerBag) {
      throw fail(`单个选题袋最多容纳 ${PREP_LIMITS.maxNotesPerBag} 条想法。`, 400)
    }
    bagId = targetBag.id
  }

  const { kind, link } = detectNoteKind(text, image)
  const note = {
    id: newId('note'),
    text,
    kind,
    link,
    image,
    bagId,
    pinned: bagId ? Boolean(input.pinned) : false,
    included: input.included === undefined ? true : Boolean(input.included),
    createdAt: now,
    updatedAt: now,
  }
  state.notes.push(note)
  if (targetBag) targetBag.updatedAt = now
  return note
}
/**
 * 更新一条纸条的正文、归属袋、置顶或纳入状态。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {string} id - 纸条 ID。
 * @param {object} patch - 更新字段。
 * @returns {object} 更新后的纸条对象。
 */
export function updateNote(state, id, patch = {}) {
  ensureState(state)
  const note = state.notes.find(n => n.id === id)
  if (!note) throw fail('纸条不存在。', 404)

  const now = patch.now || new Date().toISOString()

  let nextText
  if (patch.text !== undefined) {
    nextText = typeof patch.text === 'string' ? patch.text.trim() : ''
    if (nextText.length > PREP_LIMITS.maxNoteText) {
      throw fail(`单条纸条正文不能超过 ${PREP_LIMITS.maxNoteText} 字。`, 400)
    }
    if (!nextText && !note.image) {
      throw fail('纸条内容不能为空。', 400)
    }
  }

  if (patch.bagId !== undefined) {
    const nextBagId = patch.bagId || null
    if (nextBagId !== note.bagId) {
      let nextBag = null
      if (nextBagId) {
        nextBag = state.bags.find(b => b.id === nextBagId)
        if (!nextBag) throw fail('目标选题袋不存在。', 404)
        if (countBagNotes(state, nextBag.id) >= PREP_LIMITS.maxNotesPerBag) {
          throw fail(`单个选题袋最多容纳 ${PREP_LIMITS.maxNotesPerBag} 条想法。`, 400)
        }
      }
      if (note.bagId) {
        const oldBag = state.bags.find(b => b.id === note.bagId)
        if (oldBag) oldBag.updatedAt = now
      }
      note.bagId = nextBagId
      if (!nextBagId) note.pinned = false
      if (nextBag) nextBag.updatedAt = now
    }
  }

  if (nextText !== undefined) {
    note.text = nextText
    const detected = detectNoteKind(note.text, note.image)
    note.kind = detected.kind
    note.link = detected.link
  }

  if (patch.pinned !== undefined) {
    note.pinned = note.bagId ? Boolean(patch.pinned) : false
  }
  if (patch.included !== undefined) {
    note.included = Boolean(patch.included)
  }
  if (patch.cloudinaryUrl !== undefined && note.image) {
    note.image.cloudinaryUrl = patch.cloudinaryUrl ? String(patch.cloudinaryUrl) : undefined
  }

  note.updatedAt = now
  return note
}
/**
 * 批量删除纸条。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {string|string[]} ids - 待删除纸条 ID 列表。
 * @returns {{ deleted: object[], deletedIds: string[] }}
 */
export function deleteNotes(state, ids) {
  ensureState(state)
  const idList = Array.isArray(ids) ? ids : [ids]
  const idSet = new Set(idList.filter(id => typeof id === 'string' && id))
  if (idSet.size === 0) return { deleted: [], deletedIds: [] }

  const now = new Date().toISOString()
  const deleted = []
  const kept = []
  const touchedBagIds = new Set()

  for (const note of state.notes) {
    if (idSet.has(note.id)) {
      deleted.push(note)
      if (note.bagId) touchedBagIds.add(note.bagId)
    } else {
      kept.push(note)
    }
  }

  state.notes = kept
  for (const bag of state.bags) {
    if (touchedBagIds.has(bag.id)) bag.updatedAt = now
  }
  return { deleted, deletedIds: deleted.map(n => n.id) }
}
/**
 * 批量归袋或一键合成新选题袋。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {object} input - `{ action?, noteIds, bagId?, title?, type?, targetDate?, brief?, onlyFree?, onlyLoose? }`。
 * @returns {{ bag: object | null, movedIds: string[], skippedIds: string[] }}
 */
export function batchNotes(state, input = {}) {
  ensureState(state)
  const rawIds = Array.isArray(input.noteIds) ? input.noteIds : []
  const uniqueIds = [...new Set(rawIds.filter(id => typeof id === 'string' && id))]
  if (uniqueIds.length === 0) {
    throw fail('请选择至少一条纸条。', 400)
  }

  if (input.action !== undefined && input.action !== 'create-bag' && input.action !== 'assign') {
    throw fail('无效的批量操作类型。', 400)
  }

  const onlyFree = Boolean(input.onlyFree ?? input.onlyLoose)
  const noteById = new Map(state.notes.map(n => [n.id, n]))
  const eligible = []
  const skippedIds = []

  for (const id of uniqueIds) {
    const note = noteById.get(id)
    if (!note || (onlyFree && note.bagId !== null)) {
      skippedIds.push(id)
    } else {
      eligible.push(note)
    }
  }

  const now = input.now || new Date().toISOString()
  let targetBag
  const creatingBag = input.action ? input.action === 'create-bag' : !input.bagId

  if (!creatingBag) {
    targetBag = state.bags.find(b => b.id === input.bagId)
    if (!targetBag) throw fail('目标选题袋不存在。', 404)
    if (eligible.length === 0) {
      return { bag: targetBag, movedIds: [], skippedIds }
    }
    const incoming = eligible.filter(n => n.bagId !== targetBag.id).length
    if (countBagNotes(state, targetBag.id) + incoming > PREP_LIMITS.maxNotesPerBag) {
      throw fail(`单个选题袋最多容纳 ${PREP_LIMITS.maxNotesPerBag} 条想法。`, 400)
    }
  } else {
    if (eligible.length === 0) {
      return { bag: null, movedIds: [], skippedIds }
    }
    if (eligible.length > PREP_LIMITS.maxNotesPerBag) {
      throw fail(`单个选题袋最多容纳 ${PREP_LIMITS.maxNotesPerBag} 条想法。`, 400)
    }
    targetBag = addBag(state, {
      title: input.title,
      type: input.type,
      targetDate: input.targetDate,
      brief: input.brief,
      now,
    })
  }

  const movedIds = []
  const touchedOldBagIds = new Set()
  for (const note of eligible) {
    if (note.bagId && note.bagId !== targetBag.id) {
      touchedOldBagIds.add(note.bagId)
    }
    note.bagId = targetBag.id
    note.updatedAt = now
    movedIds.push(note.id)
  }

  targetBag.updatedAt = now
  for (const bag of state.bags) {
    if (touchedOldBagIds.has(bag.id)) bag.updatedAt = now
  }

  return { bag: targetBag, movedIds, skippedIds }
}
/**
 * 新建选题袋或商单袋。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {object} input - 袋子输入。
 * @returns {object} 新建的袋子对象。
 */
export function addBag(state, input = {}) {
  ensureState(state)
  if (state.bags.length >= PREP_LIMITS.maxBags) {
    throw fail(`选题袋总数已达上限（${PREP_LIMITS.maxBags} 个）。`, 400)
  }

  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) throw fail('选题标题不能为空。', 400)
  if (title.length > PREP_LIMITS.maxBagTitle) {
    throw fail(`选题标题不能超过 ${PREP_LIMITS.maxBagTitle} 字。`, 400)
  }

  const type = input.type ?? 'topic'
  if (type !== 'topic' && type !== 'sponsored') {
    throw fail('无效的选题袋类型。', 400)
  }

  const targetDate = normalizeTargetDate(input.targetDate)
  const brief = normalizeBrief(input.brief)
  const now = input.now || new Date().toISOString()

  const bag = {
    id: newId('bag'),
    title,
    type,
    targetDate,
    brief,
    articleId: null,
    pendingPromotion: null,
    promotedAt: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  state.bags.push(bag)
  return bag
}
/**
 * 更新选题袋属性；切换 sponsored → topic 时保留 brief 数据。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {string} id - 选题袋 ID。
 * @param {object} patch - 更新字段。
 * @returns {object} 更新后的袋子对象。
 */
export function updateBag(state, id, patch = {}) {
  ensureState(state)
  const current = state.bags.find(b => b.id === id)
  if (!current) throw fail('选题袋不存在。', 404)
  const bag = { ...current }

  const now = patch.now || new Date().toISOString()

  if (patch.title !== undefined) {
    const title = typeof patch.title === 'string' ? patch.title.trim() : ''
    if (!title) throw fail('选题标题不能为空。', 400)
    if (title.length > PREP_LIMITS.maxBagTitle) {
      throw fail(`选题标题不能超过 ${PREP_LIMITS.maxBagTitle} 字。`, 400)
    }
    bag.title = title
  }

  if (patch.type !== undefined) {
    if (patch.type !== 'topic' && patch.type !== 'sponsored') {
      throw fail('无效的选题袋类型。', 400)
    }
    bag.type = patch.type
  }

  if (patch.targetDate !== undefined) {
    const normalized = normalizeTargetDate(patch.targetDate)
    if (!bag.articleId) bag.targetDate = normalized
  }

  if (patch.brief !== undefined) {
    bag.brief = normalizeBrief({ ...(bag.brief ?? {}), ...(patch.brief ?? {}) })
  }

  if (patch.archived !== undefined) {
    bag.archivedAt = patch.archived ? (bag.archivedAt || now) : null
  } else if (patch.archivedAt !== undefined) {
    bag.archivedAt = patch.archivedAt || null
  }

  bag.updatedAt = now
  return Object.assign(current, bag)
}
/**
 * 删除未成稿选题袋；已成稿袋子返回 409 禁止物理删除。
 * @param {object} state - 备稿状态（原地修改）。
 * @param {string} id - 选题袋 ID。
 * @param {{ keepNotes?: boolean }} [options] - 默认 true，把袋内想法退回自由纸条。
 * @returns {{ bag: object, releasedNoteIds: string[], deletedNotes: object[] }}
 */
export function deleteBag(state, id, { keepNotes = true } = {}) {
  ensureState(state)
  const index = state.bags.findIndex(b => b.id === id)
  if (index === -1) throw fail('选题袋不存在。', 404)

  const bag = state.bags[index]
  if (bag.articleId != null || bag.pendingPromotion != null) {
    throw fail('已成稿的选题袋禁止物理删除，请改用归档。', 409)
  }

  state.bags.splice(index, 1)
  const now = new Date().toISOString()

  if (keepNotes !== false) {
    const releasedNoteIds = []
    for (const note of state.notes) {
      if (note.bagId === id) {
        note.bagId = null
        note.pinned = false
        note.updatedAt = now
        releasedNoteIds.push(note.id)
      }
    }
    return { bag, releasedNoteIds, deletedNotes: [] }
  }

  const deletedNotes = []
  const kept = []
  for (const note of state.notes) {
    if (note.bagId === id) deletedNotes.push(note)
    else kept.push(note)
  }
  state.notes = kept
  return { bag, releasedNoteIds: [], deletedNotes }
}

// 备稿 AI 能力：商单要点提炼与自由纸条聚拢的提示词构建与模型调用。

import { PREP_LIMITS, fail, normalizeBrief, normalizeTargetDate } from './prep-model.js'
import { callModel, extractJson } from './ai.js'
import { formatSellingPoints } from './prep-brief-text.js'

const EXTRACT_BRIEF_SYSTEM = [
  '你是公众号商单需求提炼助手。请从用户提供的甲方原文/聊天记录中抽取结构化要点。',
  '只输出一个合法 JSON 对象，不要输出任何额外解释或前后缀文字，格式严格为：',
  '{"partner":"","sellingPoints":"","mustInclude":[],"taboo":[],"targetDate":null}',
  '字段约束：',
  `- partner: 字符串，合作方或产品名称，最多 ${PREP_LIMITS.maxPartner} 字，未提及留空字符串。`,
  `- sellingPoints: 字符串，核心卖点摘要，最多 ${PREP_LIMITS.maxSellingPoints} 字，未提及留空字符串。`,
  '  内容较多时按主题分成短段，每段一个重点，段间用 JSON 字符串中的 \\n\\n 分隔。',
  `- mustInclude: 字符串数组，必带信息（如链接、口令、活动名、引导语），最多 ${PREP_LIMITS.maxListItems} 条，每条不超过 ${PREP_LIMITS.maxListItemLength} 字。`,
  `- taboo: 字符串数组，禁忌红线或避免表述，最多 ${PREP_LIMITS.maxListItems} 条，每条不超过 ${PREP_LIMITS.maxListItemLength} 字。`,
  '- targetDate: 仅当原文明确给出具体公历年月日（YYYY-MM-DD，年份 2000–2100）时填写，否则一律填 null；禁止输出“下周四”“本月底”等相对日期。',
].join('\n')
export function buildExtractBriefPrompt(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw fail('甲方原文不能为空。', 400)
  }
  if (rawText.length > PREP_LIMITS.maxRawText) {
    throw fail(`甲方原文不能超过 ${PREP_LIMITS.maxRawText} 字。`, 400)
  }
  return {
    system: EXTRACT_BRIEF_SYSTEM,
    user: `请从以下甲方原文中提炼商单要点，仅输出 JSON：\n\n<raw_brief>\n${rawText}\n</raw_brief>`,
  }
}
export function parseExtractBriefResult(output) {
  const parsed = output && typeof output === 'object' && !Array.isArray(output)
    ? output
    : extractJson(String(output ?? ''))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw fail('模型未返回有效的 JSON 提炼结果，请重试。', 502)
  }

  const sanitized = normalizeBrief(parsed, { truncate: true })
  let targetDate = null
  if (parsed.targetDate != null) {
    try {
      targetDate = normalizeTargetDate(parsed.targetDate)
    } catch {
      targetDate = null
    }
  }

  return {
    partner: sanitized.partner,
    sellingPoints: formatSellingPoints(sanitized.sellingPoints),
    mustInclude: sanitized.mustInclude,
    taboo: sanitized.taboo,
    targetDate,
  }
}
/**
 * 按需调用模型从甲方原文提炼商单要点；所有模型输出视为不可信，经严格校验与截断后返回建议值。
 * @param {object} ctx - Cordis 上下文。
 * @param {string} rawText - 甲方原文（非空且不超过 20000 字）。
 * @param {{ signal?: AbortSignal, callModelImpl?: typeof callModel }} [options] - 可选取消信号或测试注入函数。
 * @returns {Promise<{ partner: string, sellingPoints: string, mustInclude: string[], taboo: string[], targetDate: string | null }>}
 */
function isTruncatedFinish(kind) {
  return kind === 'max-tokens' || kind === 'length' || kind === 'max_tokens'
}
export async function extractBriefFromRaw(ctx, rawText, { signal, callModelImpl = callModel } = {}) {
  const { system, user } = buildExtractBriefPrompt(rawText)
  const budgets = [4000, 6000]
  let lastErr = null
  let lastTruncated = false
  for (let attempt = 0; attempt < budgets.length; attempt += 1) {
    let finishKind
    const retryNote = attempt === 0
      ? ''
      : lastTruncated
        ? '\n\n上次输出被长度上限截断，导致 JSON 未闭合。请精简措辞并严格只输出一个完整闭合的 JSON 对象。'
        : '\n\n上次输出未构成完整合法 JSON。请严格只输出一个完整 JSON 对象，所有字符串中不要出现非法反斜杠转义，确保对象闭合。'
    const output = await callModelImpl(ctx, {
      system,
      user: `${user}${retryNote}`,
      task: 'prep-extract-brief',
      maxTokens: budgets[attempt],
      signal,
      onFinish: kind => { finishKind = kind },
    })
    try {
      return parseExtractBriefResult(output)
    } catch (err) {
      lastErr = err
      lastTruncated = isTruncatedFinish(finishKind)
      if (attempt + 1 >= budgets.length || (!lastTruncated && err?.status !== 502)) {
        throw err
      }
    }
  }
  throw lastErr
}
const CLUSTER_NOTES_SYSTEM = [
  '你是公众号选题编辑助手。请从用户提供的自由灵感纸条中，提炼 1 到 3 组可写的公众号选题角度建议。',
  '只输出一个合法 JSON 对象，不要输出任何额外解释或前后缀文字，格式严格为：',
  '{"clusters":[{"title":"","angle":"","noteIds":["note_1","note_2"]}]}',
  '约束：',
  '- 最多返回 3 组聚类；每组至少关联 2 条高度相关的纸条 ID。',
  '- noteIds 只能使用输入列表里真实存在的纸条 id，禁止编造或修改 id，禁止重复同一个 id。',
  `- title: 简洁具体的选题方向标题，不超过 ${PREP_LIMITS.maxBagTitle} 字。`,
  '- angle: 一句话说明这组纸条组合起来的可写切入角度，不超过 240 字。',
  '- 无法凑出合理聚类时返回 {"clusters":[]}。',
].join('\n')
const MAX_CLUSTERS = 3
const MIN_FREE_NOTES_FOR_CLUSTER = 5
const MAX_CLUSTER_PROMPT_NOTES = 80
export function buildClusterFreeNotesPrompt(notes) {
  const freeNotes = (Array.isArray(notes) ? notes : []).filter(
    note => note && typeof note.id === 'string' && note.id && note.bagId === null,
  )
  if (freeNotes.length < MIN_FREE_NOTES_FOR_CLUSTER) {
    throw fail(`至少需要 ${MIN_FREE_NOTES_FOR_CLUSTER} 条自由纸条才能进行角度聚拢。`, 400)
  }

  const promptNotes = freeNotes.length > MAX_CLUSTER_PROMPT_NOTES
    ? freeNotes
      .slice()
      .sort((a, b) => String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? '')))
      .slice(0, MAX_CLUSTER_PROMPT_NOTES)
    : freeNotes

  const noteLines = promptNotes.map(note => {
    const label = note.kind === 'image' && note.image
      ? `[截图] ${(note.text || note.image.name || '图片素材').replace(/\s+/g, ' ').trim()}`
      : String(note.text ?? '').replace(/\s+/g, ' ').trim()
    return `- id=${note.id} | ${label.slice(0, 300)}`
  })

  return {
    system: CLUSTER_NOTES_SYSTEM,
    user: `以下是当前自由纸条列表（共 ${promptNotes.length} 条），请提炼 1～3 组可写选题建议，仅输出 JSON：\n\n${noteLines.join('\n')}`,
    freeNotes,
  }
}
export function parseClusterFreeNotesResult(output, notes) {
  const freeNotes = (Array.isArray(notes) ? notes : []).filter(
    note => note && typeof note.id === 'string' && note.id && note.bagId === null,
  )
  const allowedIds = new Set(freeNotes.map(n => n.id))
  const noteById = new Map(freeNotes.map(n => [n.id, n]))

  const parsed = output && typeof output === 'object'
    ? output
    : extractJson(String(output ?? ''))
  const rawClusters = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray(parsed.clusters) ? parsed.clusters : null)
  if (!rawClusters) {
    throw fail('模型未返回有效的 JSON 聚拢结果，请重试。', 502)
  }

  const clusters = []
  for (const item of rawClusters) {
    if (!item || typeof item !== 'object') continue
    const rawIds = Array.isArray(item.noteIds) ? item.noteIds : []
    const validNoteIds = []
    const seen = new Set()
    for (const id of rawIds) {
      if (typeof id !== 'string' || !allowedIds.has(id) || seen.has(id)) continue
      seen.add(id)
      validNoteIds.push(id)
    }
    if (validNoteIds.length < 2) continue

    const firstNote = noteById.get(validNoteIds[0])
    const fallbackTitle = (firstNote?.text || firstNote?.image?.name || '未命名选题')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24) || '未命名选题'
    const title = (typeof item.title === 'string' && item.title.trim())
      ? item.title.trim().slice(0, PREP_LIMITS.maxBagTitle)
      : fallbackTitle
    const angle = typeof item.angle === 'string' ? item.angle.trim().slice(0, 240) : ''

    clusters.push({ title, angle, noteIds: validNoteIds })
    if (clusters.length >= MAX_CLUSTERS) break
  }

  return clusters
}
/**
 * 按需调用模型从自由纸条池（bagId === null）提炼 1～3 组可写选题建议。
 * 对模型返回的 noteIds 做去重、白名单过滤（剔除不存在/已归袋 ID）、丢弃 <2 条的组，并上限 3 组。
 * @param {object} ctx - Cordis 上下文。
 * @param {Array<object>} notes - 当前纸条列表。
 * @param {{ signal?: AbortSignal, callModelImpl?: typeof callModel }} [options] - 可选取消信号或测试注入函数。
 * @returns {Promise<Array<{ title: string, angle: string, noteIds: string[] }>>}
 */
export async function clusterFreeNotes(ctx, notes, { signal, callModelImpl = callModel } = {}) {
  const { system, user, freeNotes } = buildClusterFreeNotesPrompt(notes)
  const output = await callModelImpl(ctx, {
    system,
    user,
    task: 'prep-cluster-notes',
    maxTokens: 1600,
    signal,
  })
  return parseClusterFreeNotesResult(output, freeNotes)
}

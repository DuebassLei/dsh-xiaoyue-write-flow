// 稿面侧栏「本篇带着什么」卡片的纯函数模型：从复盘视图里挑出和当前稿件有关的尝试、收藏参考、个人准则、结论和同题材开头。
import { activePrinciples } from '../src/review-growth/principles.js'
import { normalizeReviewTopic, suggestLessons } from '../src/review-growth/references.js'
import { compareArticle } from './article-score.js'

export const CONTEXT_LESSON_LIMIT = 3
export const CONTEXT_SEED_PREFIX = '按复盘里记下的改法调整本篇：'

const list = value => (Array.isArray(value) ? value : [])
const text = value => (typeof value === 'string' ? value.trim() : '')
const dict = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
// compareArticle 对缺 daily、缺 importedAt 的明细会抛错，先过滤。
const comparable = item => Boolean(item) && typeof item === 'object' && Array.isArray(item.daily) && typeof item.importedAt === 'string'

export function buildDraftContext({ draftId, insights = null, draftTopic = '' } = {}) {
  if (!draftId) return null
  const details = list(insights?.details)
  const drafts = list(insights?.drafts)
  const experiments = list(insights?.experiments).filter(item => item && typeof item === 'object' && text(item.action))
  const savedLessons = dict(insights?.savedLessons)
  const draftRefs = dict(insights?.draftReferences)
  const primaryMap = dict(insights?.primaryAttemptByDraft)
  const primaryAttemptId = typeof primaryMap[draftId] === 'string' ? primaryMap[draftId] : null

  const pinnedReferences = []
  const hiddenLessonIds = new Set()
  for (const ref of Object.values(draftRefs)) {
    if (!ref || typeof ref !== 'object' || ref.draftId !== draftId) continue
    if (ref.state === 'hidden') {
      hiddenLessonIds.add(ref.lessonId)
      continue
    }
    if (ref.state !== 'pinned') continue
    const lesson = Object.hasOwn(savedLessons, ref.lessonId) ? savedLessons[ref.lessonId] : null
    if (!lesson || !text(lesson.text)) continue
    pinnedReferences.push({
      id: lesson.id,
      key: lesson.key ?? '',
      title: text(lesson.title),
      text: text(lesson.text),
      part: text(lesson.part) || '通用',
      quote: text(lesson.quote),
      revision: ref.revision ?? 0,
    })
  }

  const titleOf = key => text(details.find(item => item?.key === key)?.title)
  const pick = item => ({ id: item.id, action: text(item.action), sourceKey: item.sourceKey, sourceTitle: titleOf(item.sourceKey) || text(item.sourceTitle) })

  const rawAttempts = experiments.filter(item => item.draftId === draftId && !item.result && item.adoption !== 'skipped')
  const attemptRows = primaryAttemptId
    ? [...rawAttempts].sort((a, b) => Number(b.id === primaryAttemptId) - Number(a.id === primaryAttemptId))
    : rawAttempts
  const lessonRows = ['repeat', 'stop'].flatMap(result => experiments.filter(item => item.draftId !== draftId && item.result === result))
  const attempts = attemptRows.map(pick)
  const attemptMetaById = Object.fromEntries(attemptRows.map(item => [item.id, {
    adoption: item.adoption ?? 'pending',
    actual: text(item.actual),
    primaryMetric: item.primaryMetric ?? null,
    revision: item.revision ?? 0,
    isPrimary: item.id === primaryAttemptId || (!primaryAttemptId && item === attemptRows[0]),
  }]))
  const lessons = lessonRows.slice(0, CONTEXT_LESSON_LIMIT).map(item => ({ ...pick(item), result: item.result }))
  const pickableLessons = Object.values(savedLessons)
    .filter(item => item && typeof item === 'object' && text(item.text) && !hiddenLessonIds.has(item.id))
    .map(item => ({
      id: item.id,
      key: item.key ?? '',
      title: text(item.title),
      text: text(item.text),
      part: text(item.part) || '通用',
      quote: text(item.quote),
      pinned: pinnedReferences.some(ref => ref.id === item.id),
    }))

  const writingPrinciples = dict(insights?.writingPrinciples)
  const principleDismissals = dict(insights?.principleDismissals)
  const explicitDraftTopic = normalizeReviewTopic(draftTopic || drafts.find(d => d?.id === draftId)?.reviewTopic || '')
  const dismissedPrinciples = new Set()
  for (const row of Object.values(principleDismissals)) {
    if (row && typeof row === 'object' && row.draftId === draftId && row.principleId) {
      dismissedPrinciples.add(row.principleId)
    }
  }
  // 个人准则仅匹配未发表稿自身的 reviewTopic，无题材标签绝不推送。
  const principles = activePrinciples(Object.values(writingPrinciples), explicitDraftTopic, dismissedPrinciples)

  if (!attempts.length && !lessons.length && !pinnedReferences.length && !principles.length) return null

  const detailTopicByArticleKey = new Map()
  for (const d of details) {
    if (d?.articleKey && text(d.topic)) detailTopicByArticleKey.set(d.articleKey, normalizeReviewTopic(d.topic))
  }
  const sourceTopicFromAttempt = () => {
    for (const row of attemptRows) {
      const src = details.find(d => d?.key === row.sourceKey || (row.sourceArticleKey && d?.articleKey === row.sourceArticleKey))
      if (src && text(src.topic)) return normalizeReviewTopic(src.topic)
    }
    return ''
  }
  const resolvedDraftTopic = normalizeReviewTopic(
    draftTopic
    || drafts.find(d => d?.id === draftId)?.reviewTopic
    || sourceTopicFromAttempt(),
  )
  const activePart = attemptRows.find(a => text(a.part))?.part
    || pinnedReferences.find(r => r.part && r.part !== '通用')?.part
    || ''

  // 同一写法（同 lessonId 或同 methodId）最近一次「已判断」结论为 stop 的收藏不再主动建议：
  // 忽略未判断（result 为空）或分叉待确认记录，按判断时间 decidedAt 降序（缺时间时按列表顺序兜底）。
  const reviewDecisions = dict(insights?.reviewDecisions)
  const decisionTimeByExp = new Map()
  for (const dec of Object.values(reviewDecisions)) {
    if (!dec || typeof dec !== 'object' || !dec.experimentId || typeof dec.decidedAt !== 'string') continue
    const prev = decisionTimeByExp.get(dec.experimentId)
    if (!prev || dec.decidedAt > prev) decisionTimeByExp.set(dec.experimentId, dec.decidedAt)
  }
  const decidedAtOf = exp => {
    const active = exp.activeDecisionId && Object.hasOwn(reviewDecisions, exp.activeDecisionId)
      ? reviewDecisions[exp.activeDecisionId]
      : null
    if (typeof active?.decidedAt === 'string' && active.decidedAt) return active.decidedAt
    if (typeof exp.decidedAt === 'string' && exp.decidedAt) return exp.decidedAt
    return decisionTimeByExp.get(exp.id) ?? ''
  }
  const isNewerJudgment = (cand, cur) => {
    if (!cur) return true
    if (cand.decidedAt !== cur.decidedAt) return cand.decidedAt > cur.decidedAt
    return cand.index < cur.index
  }
  const latestJudgedByMethod = new Map()
  const latestJudgedByLesson = new Map()
  const methodsByLesson = new Map()
  experiments.forEach((exp, index) => {
    if (exp.lessonId && exp.methodId) {
      if (!methodsByLesson.has(exp.lessonId)) methodsByLesson.set(exp.lessonId, new Set())
      methodsByLesson.get(exp.lessonId).add(exp.methodId)
    }
    if (!exp.result || exp.decisionConflict) return
    const entry = { result: exp.result, decidedAt: decidedAtOf(exp), index }
    if (exp.methodId && isNewerJudgment(entry, latestJudgedByMethod.get(exp.methodId))) {
      latestJudgedByMethod.set(exp.methodId, entry)
    }
    if (exp.lessonId && isNewerJudgment(entry, latestJudgedByLesson.get(exp.lessonId))) {
      latestJudgedByLesson.set(exp.lessonId, entry)
    }
  })
  const stoppedLessonIds = new Set()
  const lessonIdsInExps = new Set([
    ...latestJudgedByLesson.keys(),
    ...methodsByLesson.keys(),
  ])
  for (const lessonId of lessonIdsInExps) {
    let best = latestJudgedByLesson.get(lessonId) ?? null
    for (const methodId of methodsByLesson.get(lessonId) ?? []) {
      const cand = latestJudgedByMethod.get(methodId)
      if (cand && isNewerJudgment(cand, best)) best = cand
    }
    if (best?.result === 'stop') stoppedLessonIds.add(lessonId)
  }
  const excludedIds = new Set([
    ...pinnedReferences.map(r => r.id),
    ...hiddenLessonIds,
    ...stoppedLessonIds,
  ])
  const enrichedLessons = Object.values(savedLessons)
    .filter(item => item && typeof item === 'object' && text(item.text))
    .map(item => ({
      id: item.id,
      key: item.key ?? '',
      title: text(item.title),
      text: text(item.text),
      part: text(item.part),
      quote: text(item.quote),
      savedAt: item.savedAt ?? '',
      topic: normalizeReviewTopic(item.topic || detailTopicByArticleKey.get(item.key) || ''),
    }))
  const suggestedReferences = suggestLessons(enrichedLessons, activePart, resolvedDraftTopic, excludedIds)

  return {
    attempts,
    attemptMetaById,
    primaryAttemptId: primaryAttemptId ?? attempts[0]?.id ?? null,
    pinnedReferences,
    suggestedReferences,
    principles,
    pickableLessons,
    lessons,
    opening: findOpening(attemptRows, details, draftId),
  }
}

function findOpening(attemptRows, details, draftId) {
  const pool = details.filter(comparable)
  for (const row of attemptRows) {
    const source = pool.find(item => item.key === row.sourceKey)
    if (!source?.topic) continue
    const { current, peers } = compareArticle(source, pool, 7)
    const candidates = [...(current ? [{ item: source, score: current }] : []), ...peers]
      .filter(({ item }) => item.draftId !== draftId && text(item.draftContext?.opening))
    let best = null
    for (const candidate of candidates) if (!best || candidate.score.reads > best.score.reads) best = candidate
    if (best) return { topic: source.topic, title: best.item.title, reads: best.score.reads, text: text(best.item.draftContext.opening) }
  }
  return null
}

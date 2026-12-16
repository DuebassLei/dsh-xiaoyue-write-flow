// 跨篇写作证据筛选、去重与分组统计（零 Node 依赖，前后端共用）。

export const VALID_NOTE_DECISIONS = ['保留', '优化', '重写']
export const EVIDENCE_SIDES = ['support', 'exception']
export const MAX_EXCERPT_LENGTH = 200

export function uniqueEvidence(rows) {
  const seen = new Map()
  const list = Array.isArray(rows) ? rows : []
  for (const row of [...list].sort((a, b) => String(b?.createdAt ?? '').localeCompare(String(a?.createdAt ?? '')))) {
    if (!row || !row.articleKey || row.textStale || !VALID_NOTE_DECISIONS.includes(row.decision)) continue
    const id = JSON.stringify([row.articleKey, row.part ?? ''])
    if (!seen.has(id)) seen.set(id, row)
  }
  return [...seen.values()]
}

/**
 * 同一篇文章只取一份有效文本复盘报告（作者指定版本优先，默认最新），不混拼多版本批注。
 */
export function selectArticleReport(reports, preferredVersion = null) {
  const valid = (Array.isArray(reports) ? reports : [])
    .filter(r => r && r.mode !== 'data' && !r.textStale && Array.isArray(r.review?.notes) && r.review.notes.length > 0)
  if (!valid.length) return null
  if (preferredVersion) {
    const exact = valid.find(r => r.version === preferredVersion)
    if (exact) return exact
  }
  return [...valid].sort((a, b) => String(b.createdAt ?? b.review?.createdAt ?? '').localeCompare(String(a.createdAt ?? a.review?.createdAt ?? '')))[0]
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoDay(day) {
  if (typeof day !== 'string' || !ISO_DAY.test(day)) return false
  const ms = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day
}

export function defaultEvidenceWindow(publishedDates, days = 90) {
  const valid = (Array.isArray(publishedDates) ? publishedDates : [])
    .filter(isValidIsoDay)
    .sort()
  if (!valid.length) return null
  const to = valid.at(-1)
  const end = new Date(`${to}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() - (Math.max(1, days) - 1))
  return { from: end.toISOString().slice(0, 10), to, days }
}

export function methodCounts(rows) {
  const byTarget = new Map()
  for (const x of Array.isArray(rows) ? rows : []) {
    if (x && x.targetKey && x.adoption === 'used' && !x.conflict && !byTarget.has(x.targetKey)) {
      byTarget.set(x.targetKey, x)
    }
  }
  const items = [...byTarget.values()]
  const repeat = items.filter(x => x.result === 'repeat').length
  return {
    used: items.length,
    repeat,
    measured: items.filter(x => x.basis === 'data').length,
    invite: items.length >= 3 && repeat >= 2,
  }
}

export function evidenceSides(rows) {
  const list = Array.isArray(rows) ? rows : []
  const ids = side => list.filter(x => x?.side === side).map(x => x.id)
  return { support: ids('support'), exception: ids('exception') }
}

function inDateRange(day, range) {
  if (!range || !range.from || !range.to) return true
  if (!isValidIsoDay(day)) return false
  return day >= range.from && day <= range.to
}

/**
 * 主动尝试路径：按 methodId 分组，以已确认匹配的独立发表稿（targetKey）去重统计，
 * 左连接当前生效判断（未判断也计入 used；分叉未确认剔除）。
 */
export function summarizeMethodEvidence({
  experiments = [],
  reviewDecisions = {},
  articles = [],
  details = [],
  drafts = [],
  range = null,
  topic = '',
} = {}) {
  const cleanTopic = String(topic ?? '').trim()
  const articleByKey = new Map()
  const detailByArticleKey = new Map()
  const publishedByDraftId = new Map()
  const addDraftMatch = (draftId, entry) => {
    if (!draftId || !entry?.key) return
    if (!publishedByDraftId.has(draftId)) publishedByDraftId.set(draftId, new Map())
    const map = publishedByDraftId.get(draftId)
    const prev = map.get(entry.key)
    map.set(entry.key, {
      key: entry.key,
      title: prev?.title || entry.title || '',
      publishedAt: prev?.publishedAt || entry.publishedAt || null,
      topic: entry.topic || prev?.topic || '',
    })
  }
  for (const row of Array.isArray(articles) ? articles : []) {
    if (!row?.key) continue
    articleByKey.set(row.key, row)
    if (row.matched && row.articleId) {
      addDraftMatch(row.articleId, { key: row.key, title: row.title, publishedAt: row.publishedAt, topic: '' })
    }
  }
  for (const d of Array.isArray(details) ? details : []) {
    if (!d?.articleKey) continue
    detailByArticleKey.set(d.articleKey, d)
    if (d.draftId) {
      const row = articleByKey.get(d.articleKey)
      addDraftMatch(d.draftId, {
        key: d.articleKey,
        title: row?.title || d.title,
        publishedAt: row?.publishedAt || d.publishedAt,
        topic: d.topic || '',
      })
    }
  }
  const draftById = new Map((Array.isArray(drafts) ? drafts : []).map(d => [d?.id, d]))
  const decisions = reviewDecisions && typeof reviewDecisions === 'object' ? reviewDecisions : {}

  const allPublishedDates = [
    ...[...articleByKey.values()].map(a => a.publishedAt),
    ...[...detailByArticleKey.values()].map(d => d.publishedAt),
  ]
  const window = range?.from && range?.to ? range : defaultEvidenceWindow(allPublishedDates, 90)

  const byMethod = new Map()
  const ambiguousDrafts = []
  const seenAmbiguous = new Set()
  const expList = Array.isArray(experiments) ? experiments : []
  expList.forEach((exp, index) => {
    if (!exp || typeof exp !== 'object' || exp.adoption !== 'used' || !exp.draftId) return
    // 只有唯一且已确认匹配的发表稿才能当 targetKey；多篇匹配同草稿时判歧义不静默选第一篇
    const matchesMap = publishedByDraftId.get(exp.draftId)
    if (!matchesMap || matchesMap.size === 0) return
    if (matchesMap.size > 1) {
      const ambKey = `${exp.methodId || exp.id}:${exp.draftId}`
      if (!seenAmbiguous.has(ambKey)) {
        seenAmbiguous.add(ambKey)
        ambiguousDrafts.push({
          draftId: exp.draftId,
          experimentId: exp.id,
          methodId: exp.methodId || exp.id,
          candidates: [...matchesMap.values()],
        })
      }
      return
    }
    const [matched] = matchesMap.values()
    const targetKey = matched.key
    const matchedDetail = detailByArticleKey.get(targetKey) ?? null
    const publishedAt = matched.publishedAt ?? matchedDetail?.publishedAt ?? null
    if (!inDateRange(publishedAt, window)) return
    const rowTopic = String(matchedDetail?.topic || matched.topic || draftById.get(exp.draftId)?.reviewTopic || '').trim()
    if (cleanTopic && rowTopic !== cleanTopic) return

    const activeDec = exp.activeDecisionId && Object.hasOwn(decisions, exp.activeDecisionId)
      ? decisions[exp.activeDecisionId]
      : null
    const activityAt = String(activeDec?.decidedAt || exp.decidedAt || exp.updatedAt || exp.createdAt || '')
    const methodId = exp.methodId || exp.id
    if (!byMethod.has(methodId)) {
      byMethod.set(methodId, {
        methodId,
        action: exp.action || '',
        part: exp.part || '',
        records: [],
      })
    }
    byMethod.get(methodId).records.push({
      experimentId: exp.id,
      draftId: exp.draftId,
      targetKey,
      targetTitle: matched.title || matchedDetail?.title || draftById.get(exp.draftId)?.title || '',
      publishedAt,
      topic: rowTopic,
      action: exp.action || '',
      actual: exp.actual || exp.action || '',
      adoption: exp.adoption,
      result: exp.result ?? null,
      basis: activeDec?.basis ?? (exp.result ? 'self' : null),
      reason: activeDec?.reason ?? '',
      conflict: Boolean(exp.decisionConflict),
      activityAt,
      orderIndex: index,
    })
  })

  // 同一目标发表稿内选择证据当前记录：严格按判断/更新时间降序，再按创建顺序（不混用稿面主尝试指针，也不跨记录比单条 revision）。
  const pickCurrentRecord = rows => [...rows].sort((a, b) => (
    b.activityAt.localeCompare(a.activityAt)
    || a.orderIndex - b.orderIndex
  ))[0]

  const methods = []
  for (const group of byMethod.values()) {
    const byTarget = new Map()
    for (const rec of group.records) {
      if (!byTarget.has(rec.targetKey)) byTarget.set(rec.targetKey, [])
      byTarget.get(rec.targetKey).push(rec)
    }
    const deduped = []
    let excludedConflict = 0
    for (const targetRows of byTarget.values()) {
      const current = pickCurrentRecord(targetRows)
      // 若该目标稿的当前记录存在未解决判断分叉，排除整个目标稿，不回退旧记录
      if (current.conflict) {
        excludedConflict += 1
        continue
      }
      deduped.push(current)
    }
    deduped.sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')))
    const counts = methodCounts(deduped)
    const selfCount = deduped.filter(r => r.result && r.basis === 'self').length
    const stopRecords = deduped.filter(r => r.result === 'stop')
    methods.push({
      methodId: group.methodId,
      action: group.action,
      part: group.part,
      counts,
      selfCount,
      stopCount: stopRecords.length,
      stopRecords,
      excludedConflict,
      records: deduped,
    })
  }
  methods.sort((a, b) => Number(b.counts.invite) - Number(a.counts.invite) || b.counts.used - a.counts.used || b.counts.repeat - a.counts.repeat)
  return { window, topic: cleanTopic, methods, ambiguousDrafts }
}

/**
 * 批注路径：按作者确认的标签（label）与环节（part）独立统计，支持文章 ≥ 3 篇才标「反复出现」。
 * 缺批注不算反例，仅显式 side === 'exception' 计入例外。
 */
export function summarizeNoteEvidence({ reviewEvidence = {}, range = null, topic = '' } = {}) {
  const cleanTopic = String(topic ?? '').trim()
  const items = Object.values(reviewEvidence && typeof reviewEvidence === 'object' ? reviewEvidence : {})
    .filter(ev => ev && typeof ev === 'object' && ev.id && ev.articleKey)
  const window = range?.from && range?.to ? range : defaultEvidenceWindow(items.map(ev => ev.publishedAt), 90)

  const groups = new Map()
  for (const ev of items) {
    const label = String(ev.label ?? '').trim()
    if (!label) continue
    if (!inDateRange(ev.publishedAt, window)) continue
    const evTopic = String(ev.topic ?? '').trim()
    if (cleanTopic && evTopic !== cleanTopic) continue
    const key = JSON.stringify([label, ev.part ?? ''])
    if (!groups.has(key)) {
      groups.set(key, { id: key, label, part: ev.part ?? '', supportMap: new Map(), exceptionMap: new Map() })
    }
    const g = groups.get(key)
    if (ev.side === 'exception') {
      if (!g.exceptionMap.has(ev.articleKey)) g.exceptionMap.set(ev.articleKey, ev)
    } else {
      if (!g.supportMap.has(ev.articleKey)) g.supportMap.set(ev.articleKey, ev)
    }
  }
  const patterns = [...groups.values()].map(g => {
    const support = [...g.supportMap.values()]
    const exception = [...g.exceptionMap.values()]
    return {
      id: g.id,
      label: g.label,
      part: g.part,
      support,
      exception,
      supportCount: support.length,
      exceptionCount: exception.length,
      recurring: support.length >= 3,
    }
  }).sort((a, b) => Number(b.recurring) - Number(a.recurring) || b.supportCount - a.supportCount)
  return { window, topic: cleanTopic, patterns }
}

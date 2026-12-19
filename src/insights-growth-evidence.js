// /dsh-xiaoyue-write-flow/insights/growth 的证据操作。
import { resolveReviewNoteExcerpt } from './article-review.js'
import { json } from './http-utils.js'
import { insightsView } from './insights-view.js'
import { EVIDENCE_SIDES } from './review-growth/evidence.js'

export async function handleGrowthEvidence({ deps, store, res, body, op, payload, BAD_KEY }) {
  if (op === 'evidence.keep') {
    const articleKey = typeof payload.articleKey === 'string' ? payload.articleKey.trim() : ''
    const version = typeof payload.version === 'string' ? payload.version.trim() : ''
    const noteIndex = payload.noteIndex
    const side = payload.side === undefined ? 'support' : payload.side
    const label = typeof payload.label === 'string' ? payload.label.trim().slice(0, 80) : ''
    const excerpt = payload.excerpt === undefined ? null : payload.excerpt
    if (!articleKey || !EVIDENCE_SIDES.includes(side)) {
      throw Object.assign(new Error('无效的证据参数'), { status: 400 })
    }
    const resolved = await resolveReviewNoteExcerpt(deps, { articleKey, version: version || null, noteIndex, excerpt })
    await deps.insightsStore.update(state => {
      const dict = state.reviewEvidence ??= {}
      const existing = Object.hasOwn(dict, resolved.id) ? dict[resolved.id] : null
      const nextLabel = label || existing?.label || ''
      const nextSide = side
      const prevHistory = Array.isArray(existing?.groupingHistory) ? existing.groupingHistory : []
      const groupingChanged = Boolean(
        existing && (nextLabel !== (existing.label ?? '') || nextSide !== (existing.side ?? 'support')),
      )
      const groupingHistory = groupingChanged
        ? [...prevHistory, { label: existing.label ?? '', side: existing.side ?? 'support' }].slice(-10)
        : prevHistory
      dict[resolved.id] = {
        ...(existing ?? {}),
        ...resolved,
        label: nextLabel,
        side: nextSide,
        ...(groupingHistory.length ? { groupingHistory } : {}),
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        revision: (existing?.revision ?? 0) + 1,
      }
      if (!groupingHistory.length) delete dict[resolved.id].groupingHistory
    })
    return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'evidence.update') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  const expectedRevision = payload.expectedRevision
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
  if (payload.side !== undefined && !EVIDENCE_SIDES.includes(payload.side)) {
    throw Object.assign(new Error('无效的证据立场'), { status: 400 })
  }
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(state => {
    const dict = state.reviewEvidence ?? {}
    if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条证据'), { status: 404 })
    const cur = dict[id]
    const curRev = cur.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条证据已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    const nextLabel = payload.label !== undefined ? String(payload.label ?? '').trim().slice(0, 80) : (cur.label ?? '')
    const nextSide = payload.side !== undefined ? payload.side : (cur.side ?? 'support')
    if (nextLabel === (cur.label ?? '') && nextSide === (cur.side ?? 'support')) return
    const prevHistory = Array.isArray(cur.groupingHistory) ? cur.groupingHistory : []
    const groupingHistory = [...prevHistory, { label: cur.label ?? '', side: cur.side ?? 'support' }].slice(-10)
    dict[id] = {
      ...cur,
      label: nextLabel,
      side: nextSide,
      groupingHistory,
      revision: curRev + 1,
    }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'evidence.undo') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  const expectedRevision = payload.expectedRevision
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
    throw Object.assign(new Error('无效的版本号'), { status: 400 })
  }
  await deps.insightsStore.update(state => {
    const dict = state.reviewEvidence ?? {}
    if (!Object.hasOwn(dict, id)) throw Object.assign(new Error('找不到这条证据'), { status: 404 })
    const cur = dict[id]
    const curRev = cur.revision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== curRev) {
      throw Object.assign(new Error('这条证据已被其他操作更新，请刷新后重试'), { status: 409 })
    }
    const history = Array.isArray(cur.groupingHistory) ? [...cur.groupingHistory] : []
    if (!history.length) throw Object.assign(new Error('没有可撤销的归组修改'), { status: 400 })
    const prev = history.pop()
    const next = {
      ...cur,
      label: String(prev?.label ?? '').trim().slice(0, 80),
      side: EVIDENCE_SIDES.includes(prev?.side) ? prev.side : 'support',
      revision: curRev + 1,
    }
    if (history.length) next.groupingHistory = history
    else delete next.groupingHistory
    dict[id] = next
  })
  return json(res, 200, await insightsView(deps, body.range))
}
if (op === 'evidence.delete') {
  const id = typeof payload.id === 'string' ? payload.id.trim() : ''
  if (!id || BAD_KEY.has(id)) throw Object.assign(new Error('缺少证据标识'), { status: 400 })
  await deps.insightsStore.update(state => {
    const dict = state.reviewEvidence ?? {}
    if (!Object.hasOwn(dict, id)) return
    delete dict[id]
    if (state.writingPrinciples && typeof state.writingPrinciples === 'object') {
      for (const p of Object.values(state.writingPrinciples)) {
        if (Array.isArray(p?.evidenceIds) && p.evidenceIds.includes(id)) {
          p.needsReview = true
          p.missingSource = true
        }
      }
    }
  })
  return json(res, 200, await insightsView(deps, body.range))
}
}

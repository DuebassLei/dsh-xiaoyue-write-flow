// 独立贴图工作台首页与导航纯模型（零 node: / DOM 依赖）。
import { resolveXhsLayoutStyle } from '../src/xhs-style-kits.js'

export function homeTarget(module, current) {
  if (module === 'newspic') return 'studio'
  return current ? 'paper' : 'empty'
}

export function resolveStudioReturn(ctx = null) {
  if (!ctx || typeof ctx !== 'object') return { module: 'newspic', filter: null, scrollTop: 0 }
  if (ctx.origin === 'paper') {
    return {
      module: 'paper',
      articleId: ctx.articleId ?? null,
      view: ctx.view ?? 'paper',
    }
  }
  return {
    module: 'newspic',
    filter: ctx.filter ? { ...ctx.filter } : null,
    scrollTop: Number(ctx.scrollTop || 0),
  }
}

export function hasInput({ text = '', refs = [] } = {}) {
  return Boolean(String(text ?? '').trim() || (Array.isArray(refs) && refs.length > 0))
}

export function shouldCollapseComposer({
  scrollTop = 0,
  threshold = 180,
  focused = false,
  dragging = false,
  composing = false,
  hasError = false,
} = {}) {
  if (focused || dragging || composing || hasError) return false
  return Number(scrollTop) > Number(threshold)
}

export function mergeSaveResponse({ currentLocalSeq, responseSeq, currentRev, responseRev }) {
  if (responseSeq < currentLocalSeq) {
    return { applyBody: false, nextRev: Math.max(Number(currentRev || 0), Number(responseRev || 0)) }
  }
  return { applyBody: true, nextRev: Number(responseRev || currentRev || 1) }
}

export function previewIndex(x, n) {
  if (!n || n <= 0) return null
  return Math.max(0, Math.min(n - 1, Math.floor(Number(x) * n)))
}

export function filterAndSortWorks(works, { query = '', sourceKind = 'all', status = 'all', sortBy = 'updatedAt' } = {}) {
  const seen = new Set()
  let list = (Array.isArray(works) ? works : []).filter(item => {
    if (!item?.id || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
  if (sourceKind && sourceKind !== 'all') {
    if (sourceKind === 'standalone') list = list.filter(item => !item.sourceKind)
    else list = list.filter(item => item.sourceKind === sourceKind)
  }
  if (status && status !== 'all') {
    if (status === 'archived') list = list.filter(item => Boolean(item.archivedAt))
    else list = list.filter(item => !item.archivedAt && item.status === status)
  } else {
    list = list.filter(item => !item.archivedAt)
  }
  const q = String(query ?? '').trim().toLowerCase()
  if (q) {
    list = list.filter(item => (
      String(item.title ?? '').toLowerCase().includes(q)
      || String(item.sourceTitle ?? '').toLowerCase().includes(q)
    ))
  }
  list.sort((a, b) => {
    if (sortBy === 'createdAt') {
      return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || a.id.localeCompare(b.id)
    }
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id)
  })
  return list
}

export function hasRunningWorkJobs(works = []) {
  return (Array.isArray(works) ? works : []).some(w => w?.jobStatus === 'running' || w?.status === 'generating')
}

export function workResumeTarget(work) {
  if (!work) return 'composer'
  const pageJob = work.jobs?.active?.status === 'running' && Array.isArray(work.jobs.active.targetPageIds)
  if (pageJob && (work.activeRunId || work.runCount)) return 'canvas'
  if (work.jobStatus === 'running' || work.status === 'generating') return 'progress'
  if (work.status === 'awaiting-review') return 'outline'
  if ((work.runCount ?? 0) > 0 || work.activeRunId) return 'canvas'
  return 'composer'
}

// 跳文章前记下的草稿能否接回输入框：只接仍是草稿、未归档的
export function restorableDraft(work) {
  return work?.status === 'draft' && !work?.archivedAt
}

// 回到贴图时能否把记着的草稿接回输入框：别的作品开着、已有草稿或输入不空都不接
export function shouldRestore({ savedId = null, activeWorkId = null, draftId = null, hasInput = false } = {}) {
  if (!savedId) return false
  if (activeWorkId && activeWorkId !== savedId) return false
  return !draftId && !hasInput
}

// 创作台撤销 / 重做：快照 { prompt, refs, caret }；连续打字在 gapMs 毫秒内并成一步，其余改动各占一步
export function createHistory(snapshot) {
  return { entries: [snapshot], index: 0, typingAt: 0 }
}

export function recordHistory(history, snapshot, { now = 0, typing = false, cap = 30, gapMs = 500 } = {}) {
  const cur = history.entries[history.index]
  if (cur && cur.prompt === snapshot.prompt && cur.refs === snapshot.refs) return history
  const entries = history.entries.slice(0, history.index + 1)
  if (typing && history.typingAt && now - history.typingAt <= gapMs && entries.length > 1) entries[entries.length - 1] = snapshot
  else entries.push(snapshot)
  const kept = entries.slice(-cap)
  return { entries: kept, index: kept.length - 1, typingAt: typing ? now : 0 }
}

export function undoHistory(history) {
  if (history.index <= 0) return null
  const index = history.index - 1
  return { history: { ...history, index, typingAt: 0 }, snapshot: history.entries[index] }
}

export function redoHistory(history) {
  if (history.index >= history.entries.length - 1) return null
  const index = history.index + 1
  return { history: { ...history, index, typingAt: 0 }, snapshot: history.entries[index] }
}

// 手动改名：空白压成一个、去首尾空白、最多 60 字；空串表示不改
export function normalizeWorkTitle(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  return Array.from(text).slice(0, 60).join('').trim()
}

/** 画布「换个风格」的选项 → 贴图整套重新生成要带的风格；没有选项（如顶部重新生成）返回 null，沿用原风格。 */
export function styleChoiceFromGenerate(opts) {
  if (!opts?.mode) return null
  if (opts.mode === 'personal') return opts.templateId ? { templateId: opts.templateId, templateRevision: opts.templateRevision ?? null } : null
  if (opts.mode === 'auto') return { kit: null }
  const kit = resolveXhsLayoutStyle(opts.designPrompt)?.id
  return kit ? { kit } : null
}

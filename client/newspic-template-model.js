// 模板选择、互斥切换与冻结快照纯模型（对齐个人模板分支 resolveTemplateForGeneration 与 templateSnapshot 契约）。

export const templateMode = choice => (
  choice?.templateId ? 'personal' : choice?.kit ? 'kit' : 'auto'
)

export function selectTemplateOption(current = {}, pick = {}) {
  const next = { ...current }
  if (pick.kind === 'personal') {
    next.templateId = pick.templateId || null
    next.templateRevision = pick.templateRevision ?? null
    next.kit = null
    return next
  }
  if (pick.kind === 'kit') {
    next.kit = pick.kit || null
    next.templateId = null
    next.templateRevision = null
    return next
  }
  next.kit = null
  next.templateId = null
  next.templateRevision = null
  return next
}

export async function freezeTemplateSelection(choice = {}, adapter = null) {
  if (!choice?.templateId) return null
  if (!adapter || typeof adapter.resolveTemplateForGeneration !== 'function') {
    throw Object.assign(new Error('当前未接通个人模板库适配器，无法冻结所选个人模板'), { status: 503 })
  }
  const resolved = await adapter.resolveTemplateForGeneration({
    templateId: choice.templateId,
    templateRevision: choice.templateRevision ?? null,
  })
  return structuredClone(resolved)
}

export function resolveTemplateSnapshotForExport(runOrOutline) {
  return runOrOutline?.templateSnapshot ? structuredClone(runOrOutline.templateSnapshot) : null
}

export function hasPersonalTemplateSource(src, {
  isStandaloneWork = false,
  currentId = '',
  currentRuns = [],
  allArticles = [],
  newspicWorks = null,
} = {}) {
  if (src?.workId) {
    if (isStandaloneWork && src.workId === currentId) {
      return !src.runId || currentRuns.some(r => r?.id === src.runId)
    }
    const targetWork = Array.isArray(newspicWorks) ? newspicWorks.find(w => w?.id === src.workId) : null
    return Boolean(
      targetWork
      && (!src.runId || !Array.isArray(targetWork.runSummaries) || targetWork.runSummaries.some(r => r?.id === src.runId)),
    )
  }
  if (src?.articleId) {
    const targetArticle = Array.isArray(allArticles) ? allArticles.find(a => a?.id === src.articleId) : null
    if (!targetArticle) return false
    if (!isStandaloneWork && src.articleId === currentId && src.runId) {
      return currentRuns.some(r => r?.id === src.runId)
    }
    return true
  }
  return false
}

export async function locatePersonalTemplateSource(tpl, {
  isStandaloneWork = false,
  currentId = '',
  currentRev = 1,
  activeRunId = '',
  getCurrentArticle = () => null,
  selectArticle,
  setStudioState,
  selectArticleXhsRun,
  openWork,
  selectWorkRun,
  onError,
} = {}) {
  const src = tpl?.source
  if (!src) return false
  if (src.workId) {
    const targetWorkId = src.workId
    const targetRunId = src.runId || ''
    try {
      if (isStandaloneWork && targetWorkId === currentId) {
        if (targetRunId && targetRunId !== activeRunId) {
          await selectWorkRun?.({ workId: targetWorkId, expectedRev: currentRev, runId: targetRunId })
        }
        return true
      }
      setStudioState?.({ module: 'newspic' })
      const opened = await openWork?.(targetWorkId, { includeRuns: true })
      if (targetRunId && opened?.work && opened.work.activeRunId !== targetRunId) {
        await selectWorkRun?.({ workId: targetWorkId, expectedRev: opened.work.rev, runId: targetRunId })
      }
      return true
    } catch (err) {
      onError?.(err, isStandaloneWork && targetWorkId === currentId ? '切换版本失败' : '定位来源作品失败')
      return false
    }
  }
  if (!src.articleId) return false
  const targetArticleId = src.articleId
  const targetRunId = src.runId || ''
  if (isStandaloneWork || targetArticleId !== currentId) {
    if (getCurrentArticle()?.id !== targetArticleId) {
      const ok = await selectArticle?.({ id: targetArticleId })
      if (!ok) return false
    }
    setStudioState?.({ module: 'paper', paperHome: false, view: 'newspic', editing: null })
    if (targetRunId && !getCurrentArticle()?.xhsWorkId) {
      await selectArticleXhsRun?.({ id: targetArticleId, runId: targetRunId })?.catch?.(() => {})
    }
    return true
  }
  if (targetRunId && targetRunId !== activeRunId) {
    await selectArticleXhsRun?.({ id: currentId, runId: targetRunId })
  }
  return true
}

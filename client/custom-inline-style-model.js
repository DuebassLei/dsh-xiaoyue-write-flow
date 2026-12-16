// 自定义插图风格向导纯状态机模型（浏览器安全，供 React 组件与 node:test 共享）。

export const DEFAULT_TEST_MARKDOWN = '一个 AI 写作系统会先读取文章素材，再拆解大纲、生成初稿并执行质检；发现结构问题时，会回到对应步骤重新处理。'

export const TEST_MARKDOWN_PRESETS = Object.freeze([
  {
    id: 'flow',
    label: '流程示例',
    text: DEFAULT_TEST_MARKDOWN,
  },
  {
    id: 'comparison',
    label: '对比示例',
    text: '传统人工剪辑需要自己听素材、挑镜头、打字幕、配背景音乐，耗时数小时且容易出错；AI 工作流把脚本解析、粗剪、字幕校对和配乐拆成可复用步骤，人只负责关键审美把关，效率提升数倍。',
  },
  {
    id: 'architecture',
    label: '架构示例',
    text: '一个本地知识库 Agent 由三层组成：交互层接收自然语言问题并展示引用来源；编排层负责意图拆解、检索策略选择与工具调用；数据层包含文档切片索引、向量检索与结构化元数据存储。',
  },
])

export function canUseInlineStyleReference(draft) {
  if (!draft) return false
  const refCount = Array.isArray(draft.referenceImages) ? draft.referenceImages.length : 0
  if (refCount > 1) return false
  return refCount === 1 || (Boolean(draft.hasStyleReference) && !draft.clearStyleReference)
}

export function createInlineWizardDraft(initial = {}) {
  const src = initial && typeof initial === 'object' ? initial : {}
  const referenceImages = Array.isArray(src.referenceImages) ? [...src.referenceImages] : []
  const clearStyleReference = Boolean(src.clearStyleReference)
  const hasStyleReference = Boolean(src.hasStyleReference)
  return {
    id: typeof src.id === 'string' ? src.id : '',
    name: typeof src.name === 'string' ? src.name : '',
    description: typeof src.description === 'string' ? src.description : '',
    userRequirement: typeof src.userRequirement === 'string' ? src.userRequirement : '',
    template: typeof src.template === 'string' ? src.template : '',
    guidance: typeof src.guidance === 'string' ? src.guidance : '',
    referenceImages,
    useStyleReference: referenceImages.length <= 1 && !clearStyleReference && Boolean(src.useStyleReference),
    hasStyleReference,
    clearStyleReference,
    styleReferenceUrl: typeof src.styleReferenceUrl === 'string' ? src.styleReferenceUrl : null,
    previewUrl: typeof src.previewUrl === 'string' ? src.previewUrl : null,
    previewDraftToken: typeof src.previewDraftToken === 'string' ? src.previewDraftToken : null,
    previewStale: Boolean(src.previewStale),
    lastTestPrompt: typeof src.lastTestPrompt === 'string' ? src.lastTestPrompt : '',
    lastTestDiagram: src.lastTestDiagram && typeof src.lastTestDiagram === 'object' ? src.lastTestDiagram : null,
  }
}

function sameStringArray(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function isInlineWizardDirty(initial, current) {
  if (!initial || !current) return false
  if (initial.name !== current.name) return true
  if (initial.description !== current.description) return true
  if (initial.userRequirement !== current.userRequirement) return true
  if (initial.template !== current.template) return true
  if (initial.guidance !== current.guidance) return true
  if (Boolean(initial.useStyleReference) !== Boolean(current.useStyleReference)) return true
  if (Boolean(initial.clearStyleReference) !== Boolean(current.clearStyleReference)) return true
  if ((initial.previewDraftToken ?? null) !== (current.previewDraftToken ?? null)) return true
  return !sameStringArray(initial.referenceImages ?? [], current.referenceImages ?? [])
}

export function markInlinePreviewStaleOnDraftChange(prev, next) {
  const hasPreview = Boolean(prev?.previewUrl || next?.previewUrl || prev?.previewDraftToken || next?.previewDraftToken)
  if (!hasPreview) return false
  if (prev?.template !== next?.template) return true
  if (prev?.guidance !== next?.guidance) return true
  if (Boolean(prev?.useStyleReference) !== Boolean(next?.useStyleReference)) return true
  if (Boolean(prev?.clearStyleReference) !== Boolean(next?.clearStyleReference)) return true
  return !sameStringArray(prev?.referenceImages ?? [], next?.referenceImages ?? [])
}

export function applyInlineTestJobToDraft(current, job, expectedJobId = null) {
  if (!current || !job || job.status !== 'succeeded' || !job.result?.draftToken) return current
  if (expectedJobId !== null && job.jobId !== expectedJobId) return current
  return {
    ...current,
    previewDraftToken: job.result.draftToken,
    previewUrl: job.result.previewUrl ?? current.previewUrl,
    previewStale: false,
    lastTestPrompt: typeof job.result.prompt === 'string' ? job.result.prompt : current.lastTestPrompt,
    lastTestDiagram: job.result.diagram && typeof job.result.diagram === 'object' ? job.result.diagram : current.lastTestDiagram,
  }
}

export function buildInlineRefinePayload(current, adjustment) {
  return {
    referenceImages: Array.isArray(current?.referenceImages) ? [...current.referenceImages] : [],
    requirement: typeof current?.userRequirement === 'string' ? current.userRequirement.trim() : '',
    adjustment: typeof adjustment === 'string' ? adjustment.trim() : '',
    draft: {
      name: typeof current?.name === 'string' ? current.name.trim() : '',
      description: typeof current?.description === 'string' ? current.description.trim() : '',
      template: typeof current?.template === 'string' ? current.template : '',
      guidance: typeof current?.guidance === 'string' ? current.guidance : '',
    },
  }
}

export function buildInlineSavePayload(current, mode = 'create') {
  const refCount = Array.isArray(current?.referenceImages) ? current.referenceImages.length : 0
  const shouldClearRef = mode === 'edit' && Boolean(current?.hasStyleReference) && (refCount > 1 || Boolean(current?.clearStyleReference))
  const useStyleReference = !shouldClearRef && canUseInlineStyleReference(current) && Boolean(current?.useStyleReference)
  const payload = {
    name: typeof current?.name === 'string' ? current.name.trim() : '',
    description: typeof current?.description === 'string' ? current.description.trim() : '',
    userRequirement: typeof current?.userRequirement === 'string' ? current.userRequirement.trim() : '',
    template: typeof current?.template === 'string' ? current.template : '',
    guidance: typeof current?.guidance === 'string' ? current.guidance : '',
    useStyleReference,
  }
  if (mode === 'edit' && current?.id) payload.id = current.id
  if (shouldClearRef) {
    payload.clearStyleReference = true
  } else if (refCount === 1) {
    payload.styleReferenceImage = current.referenceImages[0]
  }
  if (current?.previewDraftToken) payload.previewDraftToken = current.previewDraftToken
  else if (refCount > 0) payload.fallbackReferenceImage = current.referenceImages[0]
  return payload
}

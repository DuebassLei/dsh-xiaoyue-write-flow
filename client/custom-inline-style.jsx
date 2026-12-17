import React from 'react'
import { COVER_PROVIDERS, modelsFor, providerMeta } from '../src/cover-options.js'
import { CUSTOM_INLINE_STYLE_LIMITS } from '../src/custom-inline-style-shared.js'
import {
  applyInlineTestJobToDraft,
  buildInlineRefinePayload,
  buildInlineSavePayload,
  canUseInlineStyleReference,
  createInlineWizardDraft,
  DEFAULT_TEST_MARKDOWN,
  isInlineWizardDirty,
  markInlinePreviewStaleOnDraftChange,
  TEST_MARKDOWN_PRESETS,
} from './custom-inline-style-model.js'
import { compressReferenceImageFile, extractClipboardImageFiles } from './image-input.js'
import { useDialogClose, useDirection } from './motion.jsx'
import {
  analyzeCustomInlineStyle,
  closeCustomInlineStyleWizard,
  confirmAction,
  deleteCustomInlineStyle,
  getState,
  loadCustomInlineStyle,
  loadInlineStyles,
  loadSettings,
  openCustomInlineStyleWizard,
  saveCustomInlineStyle,
  setState,
  startCustomInlineStyleTest,
  toast,
  updateCustomInlineWizardSession,
  useStudio,
} from './state.js'
import { inlineStylePreviews } from './inline-style-previews.js'
import { StyleRow } from './style-row.jsx'

const TEST_STAGE_LABEL = {
  analyzing: '正在分析测试正文…',
  generating: '正在生成样图…',
  saving: '正在保存样图…',
}

const KIND_NAMES = { concept: '概念图', flow: '流程图', comparison: '对比图', architecture: '架构图' }
const IMAGE_PROVIDERS = Object.fromEntries(COVER_PROVIDERS.map(item => [item.id, item.name]))
const DEFAULT_EXCERPT_CHARS = 1200

function articlePreviewMarkdown(article) {
  if (!article?.blocks?.length) return ''
  return article.blocks.map(block => block.text).filter(Boolean).join('\n\n').slice(0, DEFAULT_EXCERPT_CHARS)
}

export function CustomInlineTestBanner({ returnTo = 'skills', diagramId = null }) {
  const activeJob = useStudio(s => s.inlineStyles?.activeTestJob)
  const hasSession = useStudio(s => Boolean(s.customInlineWizard?.draftSession))
  if (!activeJob) return null
  const isRunning = activeJob.status === 'running'
  const isSucceeded = activeJob.status === 'succeeded'
  const isFailed = activeJob.status === 'failed'
  if (!isRunning && !(hasSession && (isSucceeded || isFailed))) return null
  return (
    <div className={`ws-custom-cover-banner ws-custom-inline-banner ${isRunning ? 'is-running' : isFailed ? 'is-failed' : 'is-ready'}`} role="status">
      <span>
        {isRunning
          ? `自定义插图样图正在后台生成（${TEST_STAGE_LABEL[activeJob.stage] ?? '处理中…'}）`
          : isFailed
            ? `后台试生成未完成：${activeJob.error || '请返回检查后重试'}`
            : '后台试生成的自定义插图样图已就绪'}
      </span>
      {hasSession ? (
        <button type="button" className="ws-link" onClick={() => openCustomInlineStyleWizard({ resume: true, mode: 'create', returnTo, diagramId })}>
          {isRunning || isFailed ? '返回查看' : '继续编辑'}
        </button>
      ) : null}
    </div>
  )
}

export function CustomInlineStyleCard() {
  const inlineStyles = useStudio(s => s.inlineStyles)
  const [deletingId, setDeletingId] = React.useState(null)
  React.useEffect(() => { void loadInlineStyles() }, [])
  const allStyles = inlineStyles?.styles ?? []
  const builtinList = allStyles.filter(item => item.source !== 'custom')
  const customList = allStyles.filter(item => item.source === 'custom')
  const atLimit = customList.length >= CUSTOM_INLINE_STYLE_LIMITS.maxStyles

  const onDelete = async item => {
    if (deletingId) return
    if (!(await confirmAction(`确定删除自定义插图风格「${item.name}」吗？\n删除后不影响已生成的文章插图，但后续无法再用此风格。`, { title: '删除自定义插图风格', confirmText: '删除', danger: true }))) return
    setDeletingId(item.id)
    try {
      await deleteCustomInlineStyle(item.id)
      toast(`已删除「${item.name}」`)
    } catch (err) {
      toast(err.message, true)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <StyleRow
      label="插图风格"
      ariaLabel="插图风格"
      status={inlineStyles ? `${builtinList.length} 套内置 · ${customList.length} 套自定义` : '读取中…'}
      note={customList.length ? '在每篇文章的「生成插图」里直接用。' : '内置风格可在每篇文章的「生成插图」里直接选用；上传参考图可新建自定义风格。'}
      actions={(
        <button type="button" className="ws-sk-btn" disabled={atLimit} onClick={() => openCustomInlineStyleWizard({ mode: 'create', returnTo: 'skills' })}>
          {atLimit ? `已满 ${CUSTOM_INLINE_STYLE_LIMITS.maxStyles} 套` : '新建'}
        </button>
      )}
    >
      <CustomInlineTestBanner returnTo="skills" />
      {inlineStyles?.error ? <p className="ws-sk-row-warn">读取插图风格失败：{inlineStyles.error}</p> : null}
      {inlineStyles?.warnings?.length ? <p className="ws-sk-row-warn">{inlineStyles.warnings.join(' ')}</p> : null}
      {builtinList.length ? (
        <div className="ws-sk-style-group">
          <span className="ws-sk-style-group-title">内置风格（{builtinList.length}）</span>
          <ul className="ws-sk-thumbs is-inline">
            {builtinList.map(item => (
              <li className="ws-sk-thumb" key={item.id}>
                {inlineStylePreviews[item.id] ? (
                  <img className="ws-sk-thumb-art" src={inlineStylePreviews[item.id]} alt="" title={item.description} loading="lazy" />
                ) : (
                  <div className="ws-sk-thumb-art is-empty" title={item.description}><span>{item.name}</span></div>
                )}
                <span className="ws-sk-thumb-name" title={item.name}>{item.name}</span>
                <span className="ws-sk-thumb-meta">16:9 正文插图</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {customList.length ? (
        <div className="ws-sk-style-group">
          <span className="ws-sk-style-group-title">我的自定义（{customList.length}）</span>
          <ul className="ws-sk-thumbs is-inline">
          {customList.map(item => (
            <li className="ws-sk-thumb" key={item.id}>
              {item.previewUrl
                ? <img className="ws-sk-thumb-art" src={item.previewUrl} alt="" title={item.description} loading="lazy" />
                : <div className="ws-sk-thumb-art is-empty" title={item.description}><span>{item.name}</span></div>}
              <span className="ws-sk-thumb-name" title={item.name}>{item.name}</span>
              <span className="ws-sk-thumb-meta">{item.useStyleReference ? '16:9 · 携带风格参考图' : '16:9 正文插图'}</span>
              <span className="ws-sk-thumb-acts">
                <button type="button" onClick={() => openCustomInlineStyleWizard({ mode: 'edit', styleId: item.id, returnTo: 'skills' })}>编辑</button>
                <button type="button" className="is-bad" disabled={deletingId === item.id} onClick={() => void onDelete(item)}>{deletingId === item.id ? '删除中…' : '删除'}</button>
              </span>
            </li>
          ))}
          </ul>
        </div>
      ) : null}
    </StyleRow>
  )
}

export function CustomInlineStyleWizard() {
  const wizard = useStudio(s => s.customInlineWizard)
  const inlineStyles = useStudio(s => s.inlineStyles)
  const settings = useStudio(s => s.settings)
  const currentArticle = useStudio(s => s.data?.current)
  const mode = wizard?.mode ?? 'create'
  const styleId = wizard?.styleId ?? null
  const visionSupport = inlineStyles?.visionSupport ?? null
  const activeTestJob = inlineStyles?.activeTestJob ?? null
  const testRunning = activeTestJob?.status === 'running'
  const [loading, setLoading] = React.useState(Boolean(mode === 'edit' && styleId && !wizard?.draftSession))
  const [step, setStep] = React.useState(() => wizard?.draftSession?.step ?? (mode === 'edit' ? 2 : 1))
  const [initialDraft, setInitialDraft] = React.useState(() => createInlineWizardDraft(wizard?.draftSession?.initialDraft ?? {}))
  const [draft, setDraft] = React.useState(() => createInlineWizardDraft(wizard?.draftSession?.draft ?? {}))
  const [testMarkdown, setTestMarkdown] = React.useState(() => wizard?.draftSession?.testMarkdown || articlePreviewMarkdown(currentArticle) || DEFAULT_TEST_MARKDOWN)
  const [testJobId, setTestJobId] = React.useState(() => wizard?.draftSession?.testJobId ?? null)
  const [adjustment, setAdjustment] = React.useState('')
  const [busy, setBusy] = React.useState(null)
  const [dragOver, setDragOver] = React.useState(false)
  const fileInputRef = React.useRef(null)
  const closeRef = React.useRef(null)

  React.useEffect(() => {
    void loadInlineStyles()
    void loadSettings()
  }, [])
  React.useEffect(() => {
    if (mode !== 'edit' || !styleId || wizard?.draftSession) return
    let cancelled = false
    setLoading(true)
    loadCustomInlineStyle(styleId).then(full => {
      if (cancelled) return
      const loaded = createInlineWizardDraft(full)
      setInitialDraft(loaded)
      setDraft(loaded)
      setStep(2)
    }).catch(err => {
      if (cancelled) return
      toast(err.message, true)
      closeCustomInlineStyleWizard({ preserveSession: false })
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [mode, styleId])

  const ownTestJob = activeTestJob && testJobId && activeTestJob.jobId === testJobId ? activeTestJob : null
  React.useEffect(() => {
    if (ownTestJob?.status === 'succeeded' && ownTestJob.result?.draftToken) {
      setDraft(prev => prev.previewDraftToken === ownTestJob.result.draftToken ? prev : applyInlineTestJobToDraft(prev, ownTestJob, testJobId))
    }
  }, [ownTestJob?.status, ownTestJob?.result?.draftToken, testJobId])
  React.useEffect(() => {
    if (loading) return
    updateCustomInlineWizardSession({ step, initialDraft, draft, testMarkdown, testJobId })
  }, [step, initialDraft, draft, testMarkdown, testJobId, loading])

  const patchDraft = updater => {
    setDraft(prev => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater }
      return markInlinePreviewStaleOnDraftChange(prev, next) ? { ...next, previewStale: true } : next
    })
  }
  const dirty = isInlineWizardDirty(initialDraft, draft)
  const ownTestRunning = ownTestJob?.status === 'running'
  const [preserveClose, setPreserveClose] = React.useState(false)
  const preserveCloseRef = React.useRef(false)
  preserveCloseRef.current = preserveClose
  const { closing, requestClose } = useDialogClose(() => closeCustomInlineStyleWizard({ preserveSession: preserveCloseRef.current }))
  const stepDir = useDirection(step)
  const stepClass = stepDir > 0 ? 'ws-slide-next' : stepDir < 0 ? 'ws-slide-prev' : 'ws-view-enter'

  const handleClose = async () => {
    if (busy || getState().confirmDialog) return
    if (dirty || ownTestRunning) {
      const msg = ownTestRunning
        ? '当前样图仍在后台试生成且草稿尚未保存，确认先关闭弹窗？（后台任务会继续完成，稍后可点「返回查看」恢复）'
        : '当前自定义风格尚未保存，确认放弃修改？'
      if (!(await confirmAction(msg, { title: '关闭向导', confirmText: ownTestRunning ? '先关闭' : '放弃修改', danger: !ownTestRunning }))) return
    }
    preserveCloseRef.current = ownTestRunning
    setPreserveClose(ownTestRunning)
    requestClose()
  }
  closeRef.current = handleClose
  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !getState().confirmDialog) {
        event.preventDefault()
        void closeRef.current?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const addFiles = async files => {
    const list = Array.from(files ?? []).filter(file => file && file.type?.startsWith('image/'))
    if (!list.length) return
    const remaining = CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages - draft.referenceImages.length
    if (remaining <= 0) {
      toast(`最多上传 ${CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages} 张参考插图。`, true)
      return
    }
    const picked = list.slice(0, remaining)
    if (list.length > remaining) toast(`已保留前 ${remaining} 张，最多支持 ${CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages} 张参考图。`)
    setBusy('compress')
    try {
      const encoded = []
      for (const file of picked) encoded.push(await compressReferenceImageFile(file))
      patchDraft(prev => {
        const nextImages = [...prev.referenceImages, ...encoded.filter(Boolean)].slice(0, CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages)
        return { ...prev, referenceImages: nextImages, useStyleReference: nextImages.length > 1 ? false : prev.useStyleReference }
      })
    } catch (err) {
      toast(err.message, true)
    } finally {
      setBusy(null)
    }
  }

  const onAnalyze = async event => {
    event.preventDefault()
    if (busy) return
    if (!draft.referenceImages.length && !draft.userRequirement.trim()) {
      toast('请至少上传 1 张参考插图，或填写风格诉求。', true)
      return
    }
    if (draft.referenceImages.length && visionSupport === false) {
      toast('当前模型不支持识图，请切换支持视觉的模型，或移除参考图仅用文字描述创建。', true)
      return
    }
    setBusy('analyze')
    try {
      const res = await analyzeCustomInlineStyle({ referenceImages: draft.referenceImages, requirement: draft.userRequirement.trim() })
      patchDraft(prev => {
        const singleNewRef = prev.referenceImages.length === 1
        const clearOldRef = Boolean(prev.hasStyleReference || prev.clearStyleReference) && !singleNewRef
        return {
          ...prev,
          name: res.draft.name,
          description: res.draft.description,
          template: res.draft.template,
          guidance: res.draft.guidance,
          useStyleReference: false,
          clearStyleReference: clearOldRef,
          styleReferenceUrl: clearOldRef ? null : prev.styleReferenceUrl,
        }
      })
      setStep(2)
    } catch (err) {
      if (!err?.cancelled) toast(err.message, true)
    } finally {
      setBusy(null)
    }
  }

  const onRefine = async () => {
    if (busy || !adjustment.trim()) return
    if (draft.referenceImages.length && visionSupport === false) {
      toast('当前模型不支持识图，请切换视觉模型或移除参考图后再微调。', true)
      return
    }
    setBusy('refine')
    try {
      const res = await analyzeCustomInlineStyle(buildInlineRefinePayload(draft, adjustment))
      patchDraft(prev => ({
        ...prev,
        name: res.draft.name,
        description: res.draft.description,
        template: res.draft.template,
        guidance: res.draft.guidance,
        useStyleReference: prev.referenceImages.length > 1 ? false : prev.useStyleReference,
      }))
      setAdjustment('')
      toast('已按要求微调模板，可重新试生成样图验证效果')
    } catch (err) {
      if (!err?.cancelled) toast(err.message, true)
    } finally {
      setBusy(null)
    }
  }

  const onTestGenerate = async () => {
    if (busy || testRunning) return
    if (!draft.template.trim()) {
      toast('请先完成风格拆解或填写提示词模板。', true)
      return
    }
    if (!testMarkdown.trim()) {
      toast('请填写一段测试正文。', true)
      return
    }
    setBusy('test-start')
    try {
      const allowStyleRef = canUseInlineStyleReference(draft) && draft.useStyleReference
      const job = await startCustomInlineStyleTest({
        draft: {
          id: draft.clearStyleReference ? undefined : (draft.id || undefined),
          name: draft.name,
          description: draft.description,
          template: draft.template,
          guidance: draft.guidance,
          useStyleReference: allowStyleRef,
        },
        styleReferenceImage: allowStyleRef && draft.referenceImages.length === 1 ? draft.referenceImages[0] : undefined,
        testMarkdown: testMarkdown.trim(),
      })
      if (job?.jobId) setTestJobId(job.jobId)
    } catch (err) {
      toast(err.message, true)
    } finally {
      setBusy(null)
    }
  }

  const onSave = async () => {
    if (busy) return
    if (!draft.name.trim()) { toast('请填写风格名称。', true); return }
    if (!draft.description.trim()) { toast('请填写一句话风格简介。', true); return }
    if (!draft.template.trim()) { toast('请先完成风格拆解或填写提示词模板。', true); return }
    setBusy('save')
    try {
      const saved = await saveCustomInlineStyle(buildInlineSavePayload(draft, mode))
      toast(mode === 'edit' ? `已更新「${saved.style.name}」` : `已保存自定义插图风格「${saved.style.name}」`)
      closeCustomInlineStyleWizard({ preserveSession: false })
    } catch (err) {
      toast(err.message, true)
    } finally {
      setBusy(null)
    }
  }

  const provider = settings?.coverProvider
  const providerInfo = provider ? providerMeta(provider) : null
  const keyReady = providerInfo ? Boolean(settings?.[providerInfo.keySetField]) : true
  const model = providerInfo ? settings?.[providerInfo.modelField] : null
  const modelName = modelsFor(provider).find(item => item.id === model)?.name ?? model
  const activeStyleRefSrc = draft.referenceImages.length === 1
    ? draft.referenceImages[0]
    : (!draft.clearStyleReference ? draft.styleReferenceUrl : null)
  const previewSrc = draft.previewUrl || (draft.referenceImages.length > 0 ? draft.referenceImages[0] : null)
  const isFallbackRefPreview = !draft.previewUrl && Boolean(previewSrc)

  const canCloseNow = !busy
  const saveDisabled = Boolean(busy) || !draft.name.trim() || !draft.description.trim() || !draft.template.trim()
  const providerSpec = settings && provider ? `${IMAGE_PROVIDERS[provider]} · ${modelName} · 16:9 PNG` : '固定输出 16:9 PNG'
  const saveThumbNote = draft.previewDraftToken
    ? '保存后将使用当前试生成的样图作为风格缩略图。'
    : draft.referenceImages.length > 0
      ? '可跳过试生成直接保存，将用第 1 张参考图作为缩略图。'
      : mode === 'edit' && draft.previewUrl
        ? '未重新试生成时，保存将保留原有预览缩略图。'
        : '也可跳过试生成直接保存，列表将先展示文字预览卡。'

  return (
    <div className={`ws-scrim${closing ? ' is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) handleClose() }}>
      <section
        className="ws-dialog ws-ccw ws-ccw--inline"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? '编辑自定义插图风格' : '新建自定义插图风格'}
        onPaste={event => {
          if (step !== 1) return
          const files = extractClipboardImageFiles(event)
          if (!files.length) return
          event.preventDefault()
          void addFiles(files)
        }}
      >
        <header className="ws-ccw-head">
          <div className="ws-ccw-head-main">
            <h2 className="ws-ccw-title">{mode === 'edit' ? '编辑自定义插图风格' : '新建自定义插图风格'}</h2>
            <ol className="ws-ccw-stepper" aria-label="创建步骤">
              <li className={step === 1 ? 'is-now' : 'is-done'}>
                <button type="button" aria-current={step === 1 ? 'step' : undefined} disabled={step === 1 || Boolean(busy)} onClick={() => setStep(1)}>
                  <em>01</em>
                  <span>采风拆解</span>
                </button>
              </li>
              <li className="ws-ccw-step-sep" aria-hidden="true" />
              <li className={step === 2 ? 'is-now' : ''}>
                <button type="button" aria-current={step === 2 ? 'step' : undefined} disabled={step === 2 || !draft.template || Boolean(busy)} onClick={() => setStep(2)}>
                  <em>02</em>
                  <span>校样与微调</span>
                </button>
              </li>
            </ol>
          </div>
          <button
            type="button"
            className="ws-icon-btn ws-ccw-close"
            disabled={!canCloseNow}
            aria-label="关闭"
            onClick={handleClose}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </header>

        {loading ? (
          <div className="ws-center ws-ccw-loading"><span className="ws-shimmer">正在读取自定义风格详情…</span></div>
        ) : step === 1 ? (
          <form key="inline-step-1" className={`ws-ccw-form ${stepClass}`} onSubmit={onAnalyze}>
            <div className="ws-ccw-step1-body">
              <div className="ws-ccw-step1-shell">
                <section className="ws-ccw-block">
                  <div className="ws-ccw-block-head">
                    <h3>参考插图</h3>
                    <span>最多 {CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages} 张 · 支持点击、拖拽或 ⌘V 粘贴</span>
                  </div>
                  {visionSupport === false ? (
                    <p className="ws-ccw-callout is-warn" role="status">
                      当前文本模型不支持识图，可切换支持视觉的多模态模型，或移除图片仅用文字诉求创建。
                    </p>
                  ) : null}
                  <div
                    className={`ws-ccw-dropzone${dragOver ? ' is-over' : ''}`}
                    onDragOver={event => { event.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={event => { event.preventDefault(); setDragOver(false); void addFiles(event.dataTransfer?.files) }}
                  >
                    <div className="ws-ccw-ref-grid">
                      {draft.referenceImages.map((src, index) => (
                        <figure className="ws-ccw-ref-card is-inline" key={`${index}-${src.slice(0, 32)}`}>
                          <img src={src} alt={`参考图 ${index + 1}`} />
                          <span className="ws-ccw-ref-idx">0{index + 1}</span>
                          <button
                            type="button"
                            className="ws-ccw-ref-del"
                            aria-label={`移除参考图 ${index + 1}`}
                            onClick={() => patchDraft(prev => {
                              const nextImages = prev.referenceImages.filter((_, i) => i !== index)
                              const keepSavedRef = Boolean(prev.hasStyleReference) && !prev.clearStyleReference
                              return {
                                ...prev,
                                referenceImages: nextImages,
                                useStyleReference: nextImages.length === 1 || (nextImages.length === 0 && keepSavedRef) ? prev.useStyleReference : false,
                              }
                            })}
                          >×</button>
                        </figure>
                      ))}
                      {draft.referenceImages.length < CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages ? (
                        <button type="button" className="ws-ccw-ref-add is-inline" disabled={Boolean(busy)} onClick={() => fileInputRef.current?.click()}>
                          <span className="ws-ccw-ref-plus" aria-hidden="true">＋</span>
                          <span>{busy === 'compress' ? '压缩处理中…' : '上传参考插图'}</span>
                          <small>建议 16:9 信息图 / 示意图，PNG / JPG / WebP</small>
                        </button>
                      ) : null}
                    </div>
                    <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={event => { void addFiles(event.target.files); event.target.value = '' }} />
                  </div>
                </section>

                <label className="ws-ccw-block ws-ccw-field">
                  <span className="ws-ccw-block-head">
                    <span>风格诉求<em>（可选）</em></span>
                    <small className="ws-ccw-count">{draft.userRequirement.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxRequirement}</small>
                  </span>
                  <textarea
                    rows={4}
                    maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxRequirement}
                    value={draft.userRequirement}
                    placeholder="描述想要的色调、线条、图标、字体、留白和禁忌（例如：暖白纸感、低饱和粉彩、手绘线条、不要照片和 3D）"
                    onChange={event => patchDraft({ userRequirement: event.target.value })}
                  />
                </label>
              </div>
            </div>

            <footer className="ws-ccw-foot">
              <div className="ws-ccw-foot-left">
                {draft.template ? (
                  <button type="button" className="ws-ccw-back" disabled={Boolean(busy)} onClick={() => setStep(2)}>返回编辑当前草稿 →</button>
                ) : (
                  <span className="ws-ccw-foot-note">AI 会将参考插图与诉求拆解为可复用的 16:9 风格模板</span>
                )}
              </div>
              <div className="ws-ccw-foot-right">
                <button type="button" className="ws-btn" disabled={Boolean(busy)} onClick={handleClose}>取消</button>
                <button
                  type="submit"
                  className="ws-btn is-primary"
                  disabled={Boolean(busy) || (!draft.referenceImages.length && !draft.userRequirement.trim()) || (draft.referenceImages.length > 0 && visionSupport === false)}
                >
                  {busy === 'analyze' ? '正在拆解风格…' : 'AI 拆解风格方案'}
                </button>
              </div>
            </footer>
          </form>
        ) : (
          <div key="inline-step-2" className={`ws-ccw-step2 ${stepClass}`}>
            <div className="ws-ccw-workbench">
              <div className="ws-ccw-stage">
                <div className="ws-ccw-stage-bar">
                  <span className="ws-ccw-kicker">SPECIMEN · 16 : 9</span>
                  {draft.referenceImages.length > 0 ? (
                    <span className="ws-ccw-ref-pill">
                      <span className="ws-ccw-ref-mini-stack" aria-hidden="true">
                        {draft.referenceImages.slice(0, 3).map((src, idx) => (
                          <img key={idx} src={src} alt="" />
                        ))}
                      </span>
                      已参考 {draft.referenceImages.length} 张原图
                    </span>
                  ) : (
                    <span className="ws-ccw-kicker-muted">公众号正文插图校样</span>
                  )}
                </div>

                <div className="ws-ccw-mat">
                  <div className="ws-ccw-frame is-inline">
                    {previewSrc ? (
                      <img src={previewSrc} alt={draft.name || '样图预览'} />
                    ) : (
                      <div className="ws-ccw-placeholder">
                        <span className="ws-ccw-placeholder-mark">16 : 9</span>
                        <strong>{draft.name || '未命名插图风格'}</strong>
                        <small>{testRunning ? (TEST_STAGE_LABEL[activeTestJob.stage] ?? '正在试生成样图…') : '尚未试生成 · 点击下方生成真实样图'}</small>
                      </div>
                    )}
                    {draft.previewStale ? (
                      <span className="ws-ccw-badge is-stale" role="status">模板已改 · 建议重绘</span>
                    ) : null}
                  </div>
                  <div className="ws-ccw-mat-caption">
                    {draft.lastTestDiagram?.title ? (
                      <p title={`本次试生成：${KIND_NAMES[draft.lastTestDiagram.kind] ?? draft.lastTestDiagram.kind} · 《${draft.lastTestDiagram.title}》`}>
                        本次试生成：{KIND_NAMES[draft.lastTestDiagram.kind] ?? draft.lastTestDiagram.kind} · 《{draft.lastTestDiagram.title}》
                      </p>
                    ) : isFallbackRefPreview ? (
                      <p className="is-ref-hint">
                        <i className="ws-ccw-ref-dot" aria-hidden="true" />
                        当前展示为参考原图 · 建议用下方正文试生成样图验证效果
                      </p>
                    ) : (
                      <p>{draft.name || '16:9 正文插图校样'}</p>
                    )}
                    <span>{isFallbackRefPreview ? '参考原图' : '16:9 正文插图'}</span>
                  </div>
                </div>

                {testRunning ? (
                  <p className="ws-ccw-status ws-shimmer" role="status">
                    {TEST_STAGE_LABEL[activeTestJob.stage] ?? '正在试生成样图…'}
                  </p>
                ) : null}
                {ownTestJob?.status === 'failed' && ownTestJob.error ? (
                  <p className="ws-ccw-callout is-warn" role="status">{ownTestJob.error}</p>
                ) : null}

                <div className="ws-ccw-test-dock">
                  <div className="ws-ccw-dock-head">
                    <span className="ws-ccw-dock-title">测试正文</span>
                    <div className="ws-ccw-presets" aria-label="快速填充示例">
                      {TEST_MARKDOWN_PRESETS.map(preset => (
                        <button
                          key={preset.id}
                          type="button"
                          className="ws-ccw-preset"
                          onClick={() => setTestMarkdown(preset.text)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <small className="ws-ccw-count">{testMarkdown.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown}</small>
                  </div>
                  <div className="ws-ccw-dock-field">
                    <textarea
                      rows={4}
                      aria-label="测试正文"
                      maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown}
                      value={testMarkdown}
                      onChange={event => setTestMarkdown(event.target.value)}
                      placeholder="粘贴一段适合画成概念图、流程图、对比图或架构图的正文"
                    />
                  </div>
                  <div className="ws-ccw-dock-bar">
                    <span className="ws-ccw-provider-spec">{providerSpec}</span>
                    <button
                      type="button"
                      className="ws-btn ws-ccw-test-btn"
                      disabled={testRunning || Boolean(busy) || !draft.template.trim() || !testMarkdown.trim() || (Boolean(settings) && !keyReady)}
                      onClick={() => void onTestGenerate()}
                    >
                      {busy === 'test-start' ? '正在提交…' : testRunning ? '正在试生成…' : draft.previewDraftToken ? '重新试生成样图' : '试生成样图'}
                    </button>
                  </div>
                  {settings && !keyReady ? (
                    <p className="ws-ccw-callout is-warn" role="status">
                      {providerInfo?.authMode === 'subscription' ? '当前生图提供方尚未登录 ChatGPT 订阅账号。' : providerInfo?.freeModel ? '自定义生图接口还没配置完整（地址、模型和 API Key）。' : '当前生图提供方尚未配置 API Key。'}
                      <button type="button" className="ws-link" onClick={() => setState({ dialog: 'settings', settingsPage: 'cover' })}>去设置</button>
                    </p>
                  ) : null}
                </div>

                <p className="ws-ccw-stage-note">{saveThumbNote}</p>

                {draft.lastTestPrompt ? (
                  <details className="ws-ccw-details">
                    <summary>
                      <span>本次试生成提示词</span>
                      <span className="ws-ccw-details-meta">{draft.lastTestPrompt.length} 字</span>
                    </summary>
                    <div className="ws-ccw-details-body">
                      <textarea rows={6} readOnly value={draft.lastTestPrompt} />
                    </div>
                  </details>
                ) : null}
              </div>

              <div className="ws-ccw-inspector">
                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>风格档案</span>
                    <em>IDENTITY</em>
                  </div>

                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head">
                      <span>风格名称</span>
                      <small className="ws-ccw-count">{draft.name.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxName}</small>
                    </span>
                    <input
                      type="text"
                      className="ws-ccw-input-name"
                      maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxName}
                      value={draft.name}
                      disabled={busy === 'refine'}
                      placeholder="例如：暖白手绘信息图"
                      onChange={event => patchDraft({ name: event.target.value })}
                    />
                  </label>

                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head">
                      <span>一句话简介</span>
                      <small className="ws-ccw-count">{draft.description.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxDescription}</small>
                    </span>
                    <textarea
                      rows={2}
                      maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxDescription}
                      value={draft.description}
                      disabled={busy === 'refine'}
                      placeholder="显示在插图风格选择器中，概括画面和适用场景"
                      onChange={event => patchDraft({ description: event.target.value })}
                    />
                  </label>
                </section>

                {canUseInlineStyleReference(draft) ? (
                  <section className="ws-ccw-group">
                    <div className="ws-ccw-group-head">
                      <span>生图设定</span>
                      <em>OPTIONS</em>
                    </div>
                    <div className="ws-ccw-toggles">
                      <label className="ws-ccw-toggle">
                        {activeStyleRefSrc ? (
                          <img className="ws-ccw-toggle-thumb" src={activeStyleRefSrc} alt="风格参考图" />
                        ) : null}
                        <span className="ws-ccw-toggle-copy">
                          <strong>生图时携带参考图作为风格参考</strong>
                          <small>默认关闭；仅单张参考图可用</small>
                        </span>
                        <span className="ws-ccw-switch">
                          <input
                            type="checkbox"
                            role="switch"
                            checked={draft.useStyleReference}
                            disabled={busy === 'refine'}
                            onChange={event => patchDraft({ useStyleReference: event.target.checked })}
                          />
                          <i aria-hidden="true" />
                        </span>
                      </label>
                    </div>
                  </section>
                ) : null}

                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>微调与模板</span>
                    <em>REFINE</em>
                  </div>

                  <div className="ws-ccw-field">
                    <div className="ws-ccw-field-head">
                      <span>自然语言微调</span>
                      <small className="ws-ccw-count">基于当前最新编辑内容</small>
                    </div>
                    <div className="ws-ccw-composer">
                      <textarea
                        rows={2}
                        maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxRequirement}
                        value={adjustment}
                        disabled={busy === 'refine'}
                        placeholder="哪里不像或想改？例如：背景更暖一点、图标更简洁、文字对比更强"
                        onChange={event => setAdjustment(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                            event.preventDefault()
                            void onRefine()
                          }
                        }}
                      />
                      <div className="ws-ccw-composer-foot">
                        <span>Enter 发送微调</span>
                        <button
                          type="button"
                          className="ws-btn ws-ccw-refine-btn"
                          disabled={Boolean(busy) || !adjustment.trim()}
                          onClick={() => void onRefine()}
                        >
                          {busy === 'refine' ? '微调中…' : 'AI 微调模板'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <details className="ws-ccw-details">
                    <summary>
                      <span>查看 / 编辑提示词模板</span>
                      <span className="ws-ccw-details-meta">静态风格前缀</span>
                    </summary>
                    <div className="ws-ccw-details-body">
                      <label className="ws-ccw-field">
                        <span className="ws-ccw-field-head">
                          <span>提示词模板正文（template.txt）</span>
                          <small className="ws-ccw-count">{draft.template.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxTemplate}</small>
                        </span>
                        <textarea
                          rows={8}
                          maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxTemplate}
                          value={draft.template}
                          disabled={busy === 'refine'}
                          onChange={event => patchDraft({ template: event.target.value })}
                        />
                      </label>
                      <label className="ws-ccw-field">
                        <span className="ws-ccw-field-head">
                          <span>风格使用指引（guidance.txt，可选）</span>
                          <small className="ws-ccw-count">{draft.guidance.length} / {CUSTOM_INLINE_STYLE_LIMITS.maxGuidance}</small>
                        </span>
                        <textarea
                          rows={3}
                          maxLength={CUSTOM_INLINE_STYLE_LIMITS.maxGuidance}
                          value={draft.guidance}
                          disabled={busy === 'refine'}
                          onChange={event => patchDraft({ guidance: event.target.value })}
                        />
                      </label>
                    </div>
                  </details>
                </section>
              </div>
            </div>

            <footer className="ws-ccw-foot">
              <div className="ws-ccw-foot-left">
                <button type="button" className="ws-ccw-back" disabled={Boolean(busy)} onClick={() => setStep(1)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 3.5L5.5 8l4.5 4.5" />
                  </svg>
                  重新上传参考图重构
                </button>
              </div>
              <div className="ws-ccw-foot-right">
                <button type="button" className="ws-btn" disabled={Boolean(busy)} onClick={handleClose}>取消</button>
                <button type="button" className="ws-btn is-primary" disabled={saveDisabled} onClick={() => void onSave()}>
                  {busy === 'save' ? '保存中…' : '保存风格'}
                </button>
              </div>
            </footer>
          </div>
        )}
      </section>
    </div>
  )
}

import React from 'react'
import { XHS_DESIGN_STYLE_OPTIONS } from '../src/xhs-style-kits.js'
import { WorkCanvasView } from './derive.jsx'
import { EditorialMasthead } from './editorial-chrome.jsx'
import { MaterialMentionsMenu } from './material-mentions.jsx'
import { NewspicBrandSelector } from './newspic-brand.jsx'
import { NewspicComposer, NewspicQuickbar } from './newspic-composer.jsx'
import { NewspicGallery } from './newspic-gallery.jsx'
import { NewspicGenerating } from './newspic-generating.jsx'
import { heldPlanExit, plannerSummary } from './newspic-generating-model.js'
import { NewspicOutlineEditor } from './newspic-outline.jsx'
import { NewspicTemplatesStrip } from './newspic-templates.jsx'
import {
  archiveNewspicWorkAction,
  importLibraryImageAction,
  loadLibrary,
  cancelNewspicWorkAction,
  copyNewspicWorkAction,
  createNewspicWorkAction,
  generateNewspicWorkAction,
  loadNewspicBrandsAction,
  fetchNewspicWorkDetail,
  getState,
  loadNewspicWorks,
  loadXhsTemplates,
  openNewspicWork,
  planNewspicWorkAction,
  renderNewspicWorkAction,
  restoreNewspicWorkAction,
  retryNewspicWorkAction,
  reviseNewspicOutlineAction,
  saveNewspicWorkAction,
  setState,
  toast,
  undoNewspicOutlineAction,
  uploadNewspicAssetAction,
  useStudio,
  withErrorToast,
} from './state.js'
import {
  createHistory,
  filterAndSortWorks,
  hasInput,
  hasRunningWorkJobs,
  mergeSaveResponse,
  recordHistory,
  redoHistory,
  restorableDraft,
  shouldCollapseComposer,
  shouldRestore,
  undoHistory,
  workResumeTarget,
} from './newspic-home-model.js'
import { openArticleInPaper } from './prep-shared.jsx'
import { libraryMentionSource } from './library-model.js'
import { EditableWorkTitle, renameWork } from './newspic-title.jsx'
import { autoWorkTitle, insertMentionAfterEdit, insertMentionToken, matchMentionQuery, refsAfterChipChange, removeRefAndMention, searchMentionCandidates } from './newspic-materials.js'

// 按钮直接触发的作品操作：失败时弹出服务端给的原因（如正在推送时补绘返回的 409），不再静默
const cancelWork = withErrorToast(cancelNewspicWorkAction, '取消生成失败，请重试')
const retryWork = withErrorToast(retryNewspicWorkAction, '补绘失败，请重试')
const copyWork = withErrorToast(item => copyNewspicWorkAction({ workId: item.id }), '复制作品失败，请重试')
const archiveWork = withErrorToast(item => archiveNewspicWorkAction({ workId: item.id, expectedRev: item.rev }), '归档失败，请重试')
const restoreWork = withErrorToast(item => restoreNewspicWorkAction({ workId: item.id, expectedRev: item.rev }), '恢复作品失败，请重试')

// 内置风格与文章小红书同一套风格库：ID 必须是服务端认识的风格，策划时按 ID 取完整设计提示词
const BUILTIN_TEMPLATE_KITS = XHS_DESIGN_STYLE_OPTIONS
  .filter(o => o.id !== 'auto')
  .map(({ id, label, tagline }) => ({ id, label, tagline }))

export function NewspicHomeView({ data }) {
  const works = useStudio(s => s.newspicWorks)
  const loading = useStudio(s => s.newspicLoading)
  const activeWorkId = useStudio(s => s.activeWorkId)
  const activeWork = useStudio(s => s.activeWork)
  const activeWorkRuns = useStudio(s => s.activeWorkRuns)
  const activeWorkPushJob = useStudio(s => s.activeWorkPushJob)
  const library = useStudio(s => s.library)
  const importingLibraryRef = React.useRef(new Set())

  React.useEffect(() => { loadLibrary({ quiet: true }) }, [])

  const [prompt, setPrompt] = React.useState('')
  const promptRef = React.useRef('')
  promptRef.current = prompt
  const [refs, setRefs] = React.useState([])
  const refsRef = React.useRef([])
  refsRef.current = refs
  const [style, setStyle] = React.useState('auto')
  const [pageCount, setPageCount] = React.useState('auto')
  const [templateSelection, setTemplateSelection] = React.useState({ kit: null, templateId: null, templateRevision: null })
  const [brands, setBrands] = React.useState([])
  const [selectedBrandId, setSelectedBrandId] = React.useState(null)
  const [useBrand, setUseBrand] = React.useState(true)
  const personalTemplates = useStudio(s => s.xhsTemplates?.templates) ?? []
  // 模板与品牌选择随草稿输入保存，服务端在策划时据此冻结快照
  const choicesRef = React.useRef({})
  choicesRef.current = {
    templateId: templateSelection.templateId ?? null,
    templateRevision: templateSelection.templateRevision ?? null,
    kit: templateSelection.kit || null,
    brandId: selectedBrandId,
    useBrand,
  }
  const [submitting, setSubmitting] = React.useState(false)
  // 先看大纲的生成过渡：点击后到大纲页出现之间，显示策划中过渡画面（大纲页分支之前渲染，Hook 顺序不受影响）
  const [outlineTransition, setOutlineTransition] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [draftWorkId, setDraftWorkId] = React.useState(null)
  const [saveState, setSaveState] = React.useState('idle')
  const [saveError, setSaveError] = React.useState('')
  const [focused, setFocused] = React.useState(false)
  const [composing, setComposing] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [composerOutOfView, setComposerOutOfView] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState('all')
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [sortBy, setSortBy] = React.useState('updatedAt')
  const [mentionDismissed, setMentionDismissed] = React.useState(false)
  // 候选键盘高亮：记下当时那组候选，候选一变就回到第一项
  const [mentionNav, setMentionNav] = React.useState({ key: '', index: 0 })
  // 光标移动不重渲染；只有它让 @ 触发（起点 / 查询）变了才刷新一次，菜单随之开关
  const [, setCaretTick] = React.useState(0)
  const triggerKeyRef = React.useRef('')
  // 插入候选后的目标光标：等编辑器按新文本重建完（子组件 layout effect 先跑）再放，不赌 rAF 时序
  const pendingCaretRef = React.useRef(null)

  const homeRef = React.useRef(null)
  const composerSlotRef = React.useRef(null)
  const dragDepthRef = React.useRef(0)
  const editorRef = React.useRef(null)
  const selectionRef = React.useRef({ start: 0, end: 0 })
  const saveChainRef = React.useRef(Promise.resolve())
  const localSeqRef = React.useRef(0)
  const draftIdRef = React.useRef(null)
  const lastSaveErrorRef = React.useRef('')
  const draftRevRef = React.useRef(1)
  const titleEditedRef = React.useRef(false)

  React.useEffect(() => {
    void loadNewspicWorks({ includeArchived: true }).catch(() => {})
    void loadNewspicBrandsAction().then(res => {
      setBrands(res?.profiles ?? [])
      setSelectedBrandId(prev => prev ?? res?.defaultBrandId ?? res?.profiles?.[0]?.id ?? null)
    }).catch(() => {})
    void loadXhsTemplates().catch(() => {})
  }, [])

  // 渲染在后台跑：列表里有任务时刷新列表；打开中的作品在生成时刷新详情，进度页逐页前进、结束后自动切到画布
  const watchingActive = Boolean(activeWorkId && activeWork?.status === 'generating')
  React.useEffect(() => {
    if (!hasRunningWorkJobs(works) && !watchingActive) return undefined
    const timer = setInterval(() => {
      void loadNewspicWorks({ includeArchived: true }).catch(() => {})
      if (watchingActive) void openNewspicWork(activeWorkId, { includeRuns: true }).catch(() => {})
    }, watchingActive ? 1500 : 3000)
    return () => clearInterval(timer)
  }, [works, watchingActive, activeWorkId])

  React.useLayoutEffect(() => {
    const pending = pendingCaretRef.current
    if (!pending || pending.text !== prompt) return
    pendingCaretRef.current = null
    editorRef.current?.setCaret(pending.offset)
  })

  const flushSave = React.useCallback(async (nextPrompt, nextRefs, nextStyle, nextPageCount) => {
    // 还没建草稿时空输入不建；已有草稿时删空也要存，免得重开又冒出删掉的引用
    if (!hasInput({ text: nextPrompt, refs: nextRefs }) && !draftIdRef.current) return true
    const seq = ++localSeqRef.current
    setSaveState('saving')
    setSaveError('')
    const task = saveChainRef.current.then(async () => {
      try {
        if (!draftIdRef.current) {
          const created = await createNewspicWorkAction({
            title: autoWorkTitle(nextPrompt, nextRefs) || '未命名贴图',
            input: { prompt: nextPrompt, refs: nextRefs, style: nextStyle, pageCount: nextPageCount, aspectRatio: '3:4', ...choicesRef.current },
          })
          draftIdRef.current = created.work.id
          draftRevRef.current = created.work.rev
          setDraftWorkId(created.work.id)
        } else {
          const saved = await saveNewspicWorkAction({
            workId: draftIdRef.current,
            expectedRev: draftRevRef.current,
            patch: {
              input: { prompt: nextPrompt, refs: nextRefs, style: nextStyle, pageCount: nextPageCount, aspectRatio: '3:4', ...choicesRef.current },
              // 没手动改过名的草稿，标题跟着最新输入走
              ...(titleEditedRef.current ? {} : { title: autoWorkTitle(nextPrompt, nextRefs) || '未命名贴图' }),
            },
          })
          const merged = mergeSaveResponse({
            currentLocalSeq: localSeqRef.current,
            responseSeq: seq,
            currentRev: draftRevRef.current,
            responseRev: saved.work.rev,
          })
          draftRevRef.current = merged.nextRev
        }
        if (seq === localSeqRef.current) setSaveState('saved')
        return true
      } catch (err) {
        setSaveState('error')
        lastSaveErrorRef.current = err?.message || '自动保存失败，请重试'
        setSaveError(lastSaveErrorRef.current)
        return false
      }
    })
    saveChainRef.current = task.catch(() => {})
    return task
  }, [])

  React.useEffect(() => {
    if (!hasInput({ text: prompt, refs }) && !draftIdRef.current) return undefined
    const timer = setTimeout(() => {
      void flushSave(prompt, refs, style, pageCount)
    }, 600)
    return () => clearTimeout(timer)
  }, [prompt, refs, style, pageCount, templateSelection, selectedBrandId, useBrand, flushSave])

  // 撤销 / 重做：每次 prompt / refs 变化记一步；编辑器交来的连续打字标 'typing' 合并，其余（胶囊、托盘 ×、粘贴）各占一步
  const historyRef = React.useRef(createHistory({ prompt: '', refs: [], caret: 0 }))
  const historyKindRef = React.useRef('edit')
  React.useEffect(() => {
    const typing = historyKindRef.current === 'typing'
    historyKindRef.current = 'edit'
    const caret = editorRef.current?.getCaret()?.start ?? prompt.length
    historyRef.current = recordHistory(historyRef.current, { prompt, refs, caret }, { now: Date.now(), typing })
  }, [prompt, refs])

  // 输入框与作品解绑，开一份新草稿（已进入策划的作品不再被自动保存改写）
  const resetDraft = () => {
    localSeqRef.current += 1
    draftIdRef.current = null
    draftRevRef.current = 1
    titleEditedRef.current = false
    setDraftWorkId(null)
    const empty = []
    historyRef.current = createHistory({ prompt: '', refs: empty, caret: 0 })
    setPrompt('')
    setRefs(empty)
    setSaveState('idle')
    setSaveError('')
  }

  const handleNewWork = async () => {
    if (hasInput({ text: prompt, refs })) {
      const ok = await flushSave(prompt, refs, style, pageCount)
      if (!ok) return
    }
    resetDraft()
    editorRef.current?.focus()
  }

  // 点稿面胶囊：先把草稿存下（并记着 id），再去看文章；回到贴图时由下面的接回 effect 放回输入框
  const handleChipOpen = async refId => {
    const ref = refs.find(r => r.id === refId && r.kind === 'article')
    if (!ref?.id) return
    const ok = await flushSave(prompt, refs, style, pageCount)
    if (!ok) {
      toast(lastSaveErrorRef.current || '自动保存失败，请重试', true)
      return
    }
    // 同步写下草稿 id：同一篇文章的同步模块切换等不到 draftWorkId effect
    setState({ newspicComposerDraftId: draftIdRef.current })
    const opened = await openArticleInPaper(ref.id)
    if (!opened) toast('这篇文章打不开了', true)
  }

  // 上传进素材池拿到摘要：图片默认作原图原样排入，文档带上服务端提取的文字作事实资料
  const handleAddFiles = async files => {
    setUploading(true)
    try {
      for (const file of files) {
        try {
          const { asset } = await uploadNewspicAssetAction(file)
          const isImage = asset.kind === 'image'
          setRefs(prev => (prev.some(r => r.hash === asset.hash) ? prev : [...prev, {
            id: `ref_${asset.hash.slice(0, 12)}`,
            kind: 'asset',
            hash: asset.hash,
            originalName: asset.originalName || file.name,
            mimeType: asset.mimeType,
            roles: [isImage ? 'original' : 'content'],
            ...(asset.extractedText ? { extractedText: asset.extractedText } : {}),
            ...(asset.parseError ? { parseError: asset.parseError } : {}),
          }]))
          if (asset.parseError) toast(`${file.name}：${asset.parseError}`, true)
        } catch (err) {
          toast(`${file.name} 上传失败：${err?.message || '请重试'}`, true)
        }
      }
    } finally {
      setUploading(false)
    }
  }

  // 草稿作品的输入放回首页输入框，之后的编辑继续存进这件作品
  const loadDraftIntoComposer = work => {
    draftIdRef.current = work.id
    draftRevRef.current = work.rev
    titleEditedRef.current = Boolean(work.titleEdited)
    setDraftWorkId(work.id)
    const input = work.input ?? {}
    const nextPrompt = input.prompt ?? ''
    const nextRefs = input.refs ?? []
    historyRef.current = createHistory({ prompt: nextPrompt, refs: nextRefs, caret: nextPrompt.length })
    setPrompt(nextPrompt)
    setRefs(nextRefs)
    setStyle(input.style ?? 'auto')
    setPageCount(input.pageCount ?? 'auto')
    setTemplateSelection({ kit: input.kit ?? null, templateId: input.templateId ?? null, templateRevision: input.templateRevision ?? null })
    if (input.brandId) setSelectedBrandId(input.brandId)
    setUseBrand(input.useBrand !== false)
    setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null })
    homeRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    editorRef.current?.focus()
  }

  // 改的正好是输入框里这份草稿：接上新修订号，并停止标题跟随输入
  const handleRenameWork = async (item, title) => {
    const res = await renameWork(item, title)
    if (res?.work && item.id === draftIdRef.current) {
      draftRevRef.current = res.work.rev
      titleEditedRef.current = true
    }
  }

  const handleOpenWork = withErrorToast(async item => {
    const target = workResumeTarget(item)
    const detail = await openNewspicWork(item.id, { includeRuns: true })
    if (target === 'composer' && detail?.work) loadDraftIntoComposer(detail.work)
  }, '打开作品失败，请重试')

  const expandComposer = () => {
    homeRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    setScrollTop(0)
    requestAnimationFrame(() => editorRef.current?.setCaret(selectionRef.current.start))
  }

  const handleStartGenerate = async mode => {
    if (!hasInput({ text: prompt, refs }) || submitting) return
    setSubmitting(true)
    // 先看大纲：策划是同步请求，先亮过渡画面（第一幕策划视觉），大纲就绪后自然切到大纲页
    if (mode === 'review') setOutlineTransition(true)
    try {
      const ok = await flushSave(prompt, refs, style, pageCount)
      if (!ok || !draftIdRef.current) return
      const workId = draftIdRef.current
      const rev = draftRevRef.current
      // 直接生成立即返回策划中任务；先看大纲照旧等策划完成
      const started = mode === 'direct'
        ? await generateNewspicWorkAction({ workId, expectedRev: rev, requestId: `${workId}:${rev}:direct` })
        : await planNewspicWorkAction({ workId, expectedRev: rev, mode, requestId: `${workId}:${rev}:${mode}` })
      // 策划已发出/完成：这份输入归这个作品了，输入框换成新草稿，之后的编辑与「新建贴图」不会再用旧修订号改它（否则 409）
      resetDraft()
      if (mode === 'direct' && !started?.collab) {
        setState({ activeWorkId: workId, activeWork: started.work, activeWorkRuns: [], activeWorkPushJob: null })
        setHoldId(workId)
        return
      }
      await openNewspicWork(workId, { includeRuns: true })
    } catch (err) {
      toast(err?.message || '启动生成失败，请重试', true)
    } finally {
      setSubmitting(false)
      if (mode === 'review') setOutlineTransition(false)
    }
  }

  // 必须在下方按 activeTarget 提前 return 之前声明，否则切到进度/大纲/画布时 Hook 数量对不上整页白屏
  React.useEffect(() => {
    const root = homeRef.current
    const target = composerSlotRef.current
    if (!root || !target || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(
      ([entry]) => {
        setComposerOutOfView(!entry?.isIntersecting)
      },
      { root, threshold: 0 },
    )
    io.observe(target)
    return () => io.disconnect()
  }, [activeWorkId])

  const activeTarget = activeWorkId && activeWork ? workResumeTarget(activeWork) : null

  // 生成中画面：holdId 让它在策划失败、取消、完成动画时仍保持挂载；canvasOverrideId 允许有缺页的作品进画布
  const [holdId, setHoldId] = React.useState(null)
  const [local, setLocal] = React.useState(null)
  const [canvasOverrideId, setCanvasOverrideId] = React.useState(null)
  // 策划失败卡的三个出路互斥：先看大纲要等整段策划，期间不能再点出第二个策划
  const [planfailBusy, setPlanfailBusy] = React.useState(false)
  const planfailBusyRef = React.useRef(false)
  const seenRunningRef = React.useRef(null)
  const handoffRef = React.useRef(null)
  const cancelBusyRef = React.useRef(false)
  // 从作品库打开生成中作品、大纲确认后开始出图：都在这里接住，看着完成时才播完成动画
  React.useEffect(() => {
    if (activeTarget === 'progress') setHoldId(activeWorkId)
  }, [activeTarget, activeWorkId])
  React.useEffect(() => {
    if (holdId && holdId !== activeWorkId) {
      setHoldId(null)
      setLocal(null)
    }
  }, [holdId, activeWorkId])
  const watchedJob = activeWork?.jobs?.active ?? null
  const watchedJobKey = watchedJob ? `${watchedJob.id}:${watchedJob.status}` : ''
  React.useEffect(() => {
    if (watchedJob?.status === 'running') {
      seenRunningRef.current = watchedJob.id
      return undefined
    }
    if (holdId !== activeWorkId || watchedJob?.status !== 'completed' || local === 'done') return undefined
    // 当场看着跑完：原地播「完成」约 1.6s 再交给画布；没看着跑（直接打开已完成的）就不播
    if (seenRunningRef.current !== watchedJob.id) {
      setHoldId(null)
      return undefined
    }
    setLocal('done')
    const timer = setTimeout(() => {
      handoffRef.current = activeWorkId
      setHoldId(null)
      setLocal(null)
    }, 1600)
    return () => clearTimeout(timer)
  }, [watchedJobKey, holdId, activeWorkId])

  const heldExit = holdId && holdId === activeWorkId && !local ? heldPlanExit(activeWork) : null
  React.useEffect(() => {
    if (!heldExit) return
    if (heldExit === 'composer') loadDraftIntoComposer(activeWork)
    setHoldId(null)
  }, [heldExit])

  // 草稿 id 同步给全局状态：跳去看文章、切走模块再回来时据此接回；卸载时不清（这正是用意）
  // 挂载时草稿还是 null：先别写，免得抹掉待接回的记录
  const hadDraftRef = React.useRef(false)
  React.useEffect(() => {
    if (draftWorkId) hadDraftRef.current = true
    else if (!hadDraftRef.current) return
    setState({ newspicComposerDraftId: draftWorkId })
  }, [draftWorkId])

  // 挂载时若有没发出的草稿记录，且输入框还空着，从服务端取回放进输入框
  // 新建草稿时 activeWorkId 就是草稿自己，不算「别的作品开着」
  const canRestore = id => shouldRestore({
    savedId: id,
    activeWorkId: getState().activeWorkId,
    draftId: draftIdRef.current,
    hasInput: hasInput({ text: promptRef.current, refs: refsRef.current }),
  })
  const restoreTriedRef = React.useRef(false)
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    if (restoreTriedRef.current) return
    restoreTriedRef.current = true
    const id = getState().newspicComposerDraftId
    if (!canRestore(id)) return
    mountedRef.current = true
    void fetchNewspicWorkDetail(id).then(res => {
      if (!mountedRef.current) return
      if (!canRestore(id)) return
      if (restorableDraft(res?.work)) loadDraftIntoComposer(res.work)
      else setState({ newspicComposerDraftId: null })
    }).catch(() => {
      if (mountedRef.current) setState({ newspicComposerDraftId: null })
    })
  }, [])
  React.useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  if (activeWorkId && activeWork && (
    activeTarget === 'progress'
    || (activeWork.status === 'error' && canvasOverrideId !== activeWorkId)
    || holdId === activeWorkId
  )) {
    const workId = activeWork.id
    const guardPlanfail = fn => async () => {
      if (planfailBusyRef.current) return
      planfailBusyRef.current = true
      setPlanfailBusy(true)
      try {
        await fn()
      } finally {
        planfailBusyRef.current = false
        setPlanfailBusy(false)
      }
    }
    const leave = () => {
      setHoldId(null)
      setLocal(null)
      setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null })
      void loadNewspicWorks({ includeArchived: true }).catch(() => {})
    }
    return (
      <NewspicGenerating
        work={activeWork}
        runs={activeWorkRuns}
        templateName={personalTemplates.find(t => t.id === activeWork.input?.templateId)?.name
          || BUILTIN_TEMPLATE_KITS.find(k => k.id === activeWork.input?.kit)?.label || ''}
        brand={data?.brand}
        local={local}
        busy={planfailBusy}
        onBack={leave}
        onCancel={async () => {
          if (cancelBusyRef.current) return
          cancelBusyRef.current = true
          const planning = activeWork.jobs?.active?.phase === 'planning'
          const res = await cancelWork({ workId }).finally(() => { cancelBusyRef.current = false })
          // 没取消成（刚好跑完或已结束）：动作已刷新作品，画面跟着真实状态走
          if (!res?.cancelled) return
          if (!planning) {
            setLocal('cancelled')
            return
          }
          // 策划已写出大纲：停在待确认大纲；还没写出：输入放回首页输入框
          if (!res.work?.outline?.pages?.length) {
            loadDraftIntoComposer(res.work ?? activeWork)
            toast('已取消，输入已放回')
          }
          setHoldId(null)
        }}
        onRetry={() => {
          // 补画任务只画部分页，会被认作画布内重绘；接住它，画完在这里播完成再进画布
          setHoldId(workId)
          setLocal(null)
          void retryWork({ workId })
        }}
        onOpenCanvas={() => {
          setCanvasOverrideId(workId)
          setHoldId(null)
          setLocal(null)
        }}
        onReplan={guardPlanfail(withErrorToast(async () => {
          const detail = await openNewspicWork(workId, { includeRuns: true })
          const rev = detail?.work?.rev ?? activeWork.rev
          const res = await generateNewspicWorkAction({ workId, expectedRev: rev, requestId: `${workId}:${rev}:direct:${Date.now()}` })
          if (res?.work) setState({ activeWork: res.work, activeWorkRuns: [] })
          setLocal(null)
        }, '重新策划失败，请重试'))}
        onOutlineFirst={guardPlanfail(withErrorToast(async () => {
          const rev = activeWork.rev
          await planNewspicWorkAction({ workId, expectedRev: rev, mode: 'review', requestId: `${workId}:${rev}:review` })
          await openNewspicWork(workId, { includeRuns: true })
          setHoldId(null)
        }, '策划大纲失败，请重试'))}
        onEditInput={guardPlanfail(() => {
          loadDraftIntoComposer(activeWork)
          setHoldId(null)
        })}
      />
    )
  }

  if (activeWorkId && activeWork && activeTarget === 'outline') {
    return (
      <div className="ws-newspic-home">
        <div className="ws-newspic-canvas-bar">
          <button
            type="button"
            className="ws-btn is-ghost"
            onClick={() => {
              setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null })
              void loadNewspicWorks({ includeArchived: true }).catch(() => {})
            }}
          >
            ← 返回贴图作品库
          </button>
          <EditableWorkTitle work={activeWork} fallback="大纲确认" />
        </div>
        <div className="ws-newspic-subshell">
          <NewspicOutlineEditor
            outline={activeWork.outline}
            canUndo={Boolean(activeWork.outlineUndo)}
            onChange={nextOutline => {
              setState({ activeWork: { ...activeWork, outline: nextOutline } })
            }}
            onUndo={async () => {
              try {
                await undoNewspicOutlineAction({ workId: activeWork.id, expectedRev: activeWork.rev })
                toast('已撤销上次大纲修改')
              } catch (err) {
                toast(err?.message || '撤销失败', true)
              }
            }}
            onConfirm={async confirmedOutline => {
              try {
                await reviseNewspicOutlineAction({
                  workId: activeWork.id,
                  expectedRev: activeWork.rev,
                  outline: confirmedOutline,
                })
                await renderNewspicWorkAction({ workId: activeWork.id })
              } catch (err) {
                toast(err?.message || '开始设计失败', true)
              }
            }}
          />
        </div>
      </div>
    )
  }

  if (activeWorkId && activeWork && (activeTarget === 'canvas' || canvasOverrideId === activeWorkId)) {
    return (
      <div className={`ws-ng-handoff${handoffRef.current === activeWorkId ? ' is-in' : ''}`}>
        <WorkCanvasView
          work={activeWork}
          runs={activeWorkRuns}
          pushJob={activeWorkPushJob}
          brand={data?.brand}
          onBack={() => {
            setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null })
            void loadNewspicWorks({ includeArchived: true }).catch(() => {})
          }}
        />
      </div>
    )
  }

  // 图库图先复制进素材池，作原图附件，再插入 @标题；失败不插入
  const selectLibraryMention = async (item, trigger) => {
    if (importingLibraryRef.current.has(item.id)) return
    importingLibraryRef.current.add(item.id)
    const promptAtPick = prompt
    setMentionDismissed(true)
    try {
      const { asset } = await importLibraryImageAction(item.id)
      const existing = refsRef.current.find(r => r.hash === asset.hash)
      const mention = existing ? { ...item, label: existing.originalName || item.label } : item
      const next = insertMentionAfterEdit(promptRef.current, promptAtPick, trigger, mention)
      setPrompt(next)
      // 光标放到插入的 @标题 + 空格之后：同一标题出现多次时取离 @ 触发处最近的那个
      const tok = `@${mention.label} `
      let at = -1
      for (let i = next.indexOf(tok); i !== -1; i = next.indexOf(tok, i + 1)) {
        if (at === -1 || Math.abs(i - trigger.start) < Math.abs(at - trigger.start)) at = i
      }
      pendingCaretRef.current = at === -1 ? null : { text: next, offset: at + tok.length }
      setRefs(prev => (prev.some(r => r.hash === asset.hash) ? prev : [...prev, {
        id: `ref_${asset.hash.slice(0, 12)}`,
        kind: 'asset',
        hash: asset.hash,
        originalName: asset.originalName || item.label,
        mentionLabel: mention.label,
        mimeType: asset.mimeType,
        roles: ['original'],
      }]))
    } catch (err) {
      toast(err?.message || '加入图库图失败，请重试', true)
    } finally {
      importingLibraryRef.current.delete(item.id)
    }
  }

  // 编辑区失焦（点到页面别处）时菜单收起，回到编辑区按光标位置重新判断
  const mentionTrigger = !mentionDismissed && focused
    ? matchMentionQuery(prompt, selectionRef.current?.start ?? prompt.length, { composing })
    : null
  const mentionCandidates = mentionTrigger
    ? searchMentionCandidates({
      query: mentionTrigger.query,
      attachments: refs,
      articles: (data?.articles ?? []).filter(a => !a.archivedAt),
      library: libraryMentionSource(library),
    }).slice(0, 8)
    : []

  const mentionOpen = Boolean(mentionTrigger && mentionCandidates.length)
  const triggerKey = t => (t ? `${t.start}:${t.query}` : '')
  triggerKeyRef.current = triggerKey(mentionTrigger)
  const handleCaretChange = caret => {
    if (composing || mentionDismissed || !focused) return
    const next = triggerKey(matchMentionQuery(promptRef.current, caret.start))
    if (next !== triggerKeyRef.current) {
      triggerKeyRef.current = next
      setCaretTick(n => n + 1)
    }
  }
  const mentionKey = mentionOpen ? `${mentionTrigger.start}:${mentionCandidates.map(c => c.key).join('|')}` : ''
  const mentionActive = mentionNav.key === mentionKey ? Math.min(mentionNav.index, mentionCandidates.length - 1) : 0

  const selectMention = item => {
    if (item.kind === 'library') {
      selectLibraryMention(item, mentionTrigger)
      return
    }
    const inserted = insertMentionToken(prompt, mentionTrigger, item)
    setPrompt(inserted.text)
    setRefs(prev => (prev.some(r => r.id === item.id) ? prev : [...prev, { id: item.id, kind: item.kind, originalName: item.label, mentionLabel: inserted.token.label, roles: ['content'] }]))
    setMentionDismissed(true)
    pendingCaretRef.current = { text: inserted.text, offset: inserted.cursor }
  }

  // 候选菜单打开时接管 ↑↓ Enter Esc；返回 true 表示已处理（编辑器在输入法组合中不会调用）
  const handleEditorKeyDown = event => {
    if (!mentionOpen || composing) return false
    // 以按键时的真实光标为准：光标已离开 @ 触发处就不接管（Enter 照常换行）
    const live = matchMentionQuery(prompt, editorRef.current?.getCaret()?.start ?? -1)
    if (!live || live.start !== mentionTrigger.start || live.end !== mentionTrigger.end) return false
    const n = mentionCandidates.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : n - 1
      setMentionNav({ key: mentionKey, index: (mentionActive + step) % n })
    } else if (event.key === 'Enter') {
      selectMention(mentionCandidates[mentionActive])
    } else if (event.key === 'Escape') {
      setMentionDismissed(true)
    } else {
      return false
    }
    event.preventDefault()
    return true
  }

  // 托盘 ×：移除引用并删掉正文里它的全部 @标题（胶囊 × 只删那一个胶囊，由编辑器自己处理）
  const removeRef = id => {
    const next = removeRefAndMention(prompt, refs, id)
    setPrompt(next.prompt)
    setRefs(next.refs)
  }

  // 套用历史快照：编辑器按外部值重建，光标等重建后再放
  const applyHistory = step => {
    const res = step(historyRef.current)
    if (!res) return
    historyRef.current = res.history
    const snap = res.snapshot
    setMentionDismissed(true)
    setPrompt(snap.prompt)
    setRefs(snap.refs)
    pendingCaretRef.current = { text: snap.prompt, offset: snap.caret }
  }

  const showFloatingBar = composerOutOfView && shouldCollapseComposer({
    scrollTop,
    focused,
    dragging,
    composing,
    hasError: saveState === 'error',
  })
  const visibleWorks = filterAndSortWorks(works, { query, sourceKind: sourceFilter, status: statusFilter, sortBy })
  const activeWorkCount = works.filter(w => !w.archivedAt).length
  const readyToGenerate = hasInput({ text: prompt, refs }) && !submitting && !uploading

  return (
    <div
      ref={homeRef}
      className="ws-newspic-home"
      onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
      onDragEnter={event => {
        event.preventDefault()
        dragDepthRef.current += 1
        setDragging(true)
      }}
      onDragOver={event => {
        event.preventDefault()
      }}
      onDragLeave={event => {
        event.preventDefault()
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        dragDepthRef.current = 0
        setDragging(false)
        const files = [...(event.dataTransfer?.files ?? [])]
        if (files.length) void handleAddFiles(files)
      }}
    >
      {outlineTransition ? (
        <div className="ws-ng ws-ng-outline-transition" data-stage="plan" role="status" aria-label="正在策划大纲">
          <div className="ws-ng-canvas">
            <div className="ws-ng-planner is-busy">
              <div className="ws-ng-planner-label">
                <span className="ws-ng-ink" />
                <span>正在通读素材，安排每一页</span>
              </div>
              <p className="ws-ng-quote">「{plannerSummary({ prompt, refs, pageCount, useBrand, brandId: selectedBrandId }).quote}」</p>
              <div className="ws-ng-chips">
                {plannerSummary({ prompt, refs, pageCount, useBrand, brandId: selectedBrandId }).chips.map(chip => <span key={chip}>{chip}</span>)}
              </div>
            </div>
            <p className="ws-ng-leave" aria-hidden="true">策划完成后会自动打开大纲页，可以先整理素材或稍等片刻</p>
            <div className="ws-ng-pill is-bare">
              <span className="ws-ng-pill-step is-on"><span className="ws-ng-ink" />策划</span>
              <span className="ws-ng-pill-seg">
                <span style={{ '--p': 0.3 }} />
              </span>
              <span className="ws-ng-pill-step" aria-live="polite">出图</span>
            </div>
          </div>
        </div>
      ) : null}

      {showFloatingBar ? (
        <div className="ws-newspic-quickbar-float">
          <NewspicQuickbar prompt={prompt} refsCount={refs.length} onExpand={expandComposer} />
        </div>
      ) : null}

      <div className="ws-newspic-shell">
        <EditorialMasthead
          title="贴图"
          drag
          meta={(
            <span>
              一句话、截图或备稿资料，直接排成 3:4 公众号贴图
              {activeWorkCount > 0 ? ` · 共 ${activeWorkCount} 套作品` : ''}
            </span>
          )}
          actions={draftWorkId ? (
            <button type="button" className="ws-newspic-cta-secondary" onClick={() => void handleNewWork()}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 3V13M3 8H13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              <span>新建贴图</span>
            </button>
          ) : null}
        />

        <div ref={composerSlotRef} className="ws-newspic-composer-slot">
          <NewspicComposer
            prompt={prompt}
            onPromptChange={(val, chipIds, prevChipIds, kind) => {
              historyKindRef.current = kind === 'typing' ? 'typing' : 'edit'
              setMentionDismissed(false)
              pendingCaretRef.current = null
              // 以编辑器里真实的胶囊为准：某引用的胶囊删光了才移除它（手打的 @标题 没有胶囊，不受影响）
              if (chipIds) setRefs(prev => refsAfterChipChange(prev, prevChipIds, chipIds))
              setPrompt(val)
            }}
            refs={refs}
            onAddFiles={files => void handleAddFiles(files)}
            onRemoveRef={removeRef}
            onUndo={() => applyHistory(undoHistory)}
            onRedo={() => applyHistory(redoHistory)}
            onChipOpen={handleChipOpen}
            onEditorKeyDown={handleEditorKeyDown}
            uploading={uploading}
            dragging={dragging}
            pageCount={pageCount}
            onPageCountChange={setPageCount}
            collapsed={false}
            onExpand={expandComposer}
            saveState={saveState}
            saveError={saveError}
            onRetrySave={() => void flushSave(prompt, refs, style, pageCount)}
            editorRef={editorRef}
            selectionRef={selectionRef}
            onCaretChange={handleCaretChange}
            composing={composing}
            onFocusChange={setFocused}
            onComposingChange={setComposing}
            showSample={works.length === 0}
            brandSlot={(
              <NewspicBrandSelector
                profiles={brands}
                selectedBrandId={selectedBrandId}
                useBrand={useBrand}
                onSelectBrand={setSelectedBrandId}
                onToggleUseBrand={setUseBrand}
              />
            )}
            extraSlot={(
              <>
                <MaterialMentionsMenu
                  open={mentionOpen}
                  candidates={mentionCandidates}
                  activeIndex={mentionActive}
                  onClose={() => setMentionDismissed(true)}
                  onSelect={selectMention}
                />
                <NewspicTemplatesStrip
                  builtInKits={BUILTIN_TEMPLATE_KITS}
                  personalTemplates={personalTemplates}
                  selection={templateSelection}
                  onSelect={next => {
                    setTemplateSelection(next)
                    setStyle(next.kit || 'auto')
                  }}
                />
              </>
            )}
            actionsSlot={(
              <>
                <button
                  type="button"
                  className="ws-newspic-cta-secondary"
                  disabled={!readyToGenerate}
                  onClick={() => void handleStartGenerate('review')}
                >
                  先看大纲
                </button>
                <button
                  type="button"
                  className="ws-newspic-cta-primary"
                  disabled={!readyToGenerate}
                  onClick={() => void handleStartGenerate('direct')}
                >
                  <span>直接生成</span>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8H12.5M9 4.5L12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}
          />
        </div>

        <NewspicGallery
          works={visibleWorks}
          allWorks={works}
          brand={data?.brand ?? null}
          loading={loading}
          query={query}
          onQueryChange={setQuery}
          sourceFilter={sourceFilter}
          onSourceFilterChange={setSourceFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          sortBy={sortBy}
          onSortByChange={setSortBy}
          onOpenWork={handleOpenWork}
          onCopyWork={copyWork}
          onRenameWork={handleRenameWork}
          onArchiveWork={archiveWork}
          onRestoreWork={restoreWork}
        />
      </div>
    </div>
  )
}

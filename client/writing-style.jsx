import React from 'react'
import { pickableStyleArticles } from '../src/writing-style-shared.js'
import { useDialogClose, useDirection } from './motion.jsx'
import {
  analyzeStyle,
  applyStyle,
  deleteStyleFromLibrary,
  loadStyleProfile,
  openStyleWizard,
  previewStyle,
  renderStyleMarkdown,
  restoreStyle,
  saveStyleToLibrary,
  setState,
  switchStyle,
  toast,
  useStudio,
} from './state.js'
import { MoreMenu, StyleRow } from './style-row.jsx'

function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function ChipEditor({ label, hint, items, placeholder, maxItems = 12, onChange }) {
  const [input, setInput] = React.useState('')
  const add = () => {
    const val = input.trim()
    if (!val || items.includes(val) || items.length >= maxItems) return
    onChange([...items, val])
    setInput('')
  }
  return (
    <div className="ws-ccw-field">
      <div className="ws-ccw-field-head">
        <span>{label}</span>
        {hint ? <small className="ws-ccw-count">{hint}</small> : null}
      </div>
      <div className="ws-wsw-chips">
        {items.map(item => (
          <span className="ws-wsw-chip" key={item}>
            <span>{item}</span>
            <button type="button" aria-label={`移除 ${item}`} onClick={() => onChange(items.filter(x => x !== item))}>×</button>
          </span>
        ))}
        {items.length < maxItems ? (
          <span className="ws-wsw-chip-add">
            <input
              type="text"
              value={input}
              placeholder={placeholder}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  add()
                }
              }}
            />
            <button type="button" disabled={!input.trim()} onClick={add}>添加</button>
          </span>
        ) : null}
      </div>
    </div>
  )
}

/**
 * 编辑期间保留原始多行字符串（允许回车空行与英文行尾空格），只把清洗后的数组向上同步。
 */
function LinesEditor({ label, hint, items, resetKey, rows = 3, placeholder, onChange }) {
  const [raw, setRaw] = React.useState(() => (items ?? []).join('\n'))
  React.useEffect(() => {
    setRaw((items ?? []).join('\n'))
  }, [resetKey])

  return (
    <label className="ws-ccw-field">
      <span className="ws-ccw-field-head">
        <span>{label}</span>
        {hint ? <small className="ws-ccw-count">{hint}</small> : null}
      </span>
      <textarea
        rows={rows}
        value={raw}
        placeholder={placeholder}
        onChange={e => {
          const text = e.target.value
          setRaw(text)
          onChange(text.split('\n').map(s => s.trim()).filter(Boolean))
        }}
      />
    </label>
  )
}

export function WritingStyleCard() {
  const style = useStudio(s => s.style)
  const [restoring, setRestoring] = React.useState(false)
  const [deleting, setDeleting] = React.useState(null)
  const [confirmMode, setConfirmMode] = React.useState(null) // null | 'default' | 'backup' | { type: 'preset' | 'saved', id, name }
  const [switching, setSwitching] = React.useState(false)
  const moreRef = React.useRef(null)
  const importRef = React.useRef(null)
  const hadConfirm = React.useRef(false)

  // 确认区关闭（取消或恢复成功）后把焦点还给 ···；恢复后菜单可能消失，退到「导入文章」
  React.useEffect(() => {
    if (confirmMode) hadConfirm.current = true
    else if (hadConfirm.current) {
      hadConfirm.current = false
      ;(moreRef.current ?? importRef.current)?.focus()
    }
  }, [confirmMode])

  React.useEffect(() => {
    if (!style) void loadStyleProfile()
  }, [])

  const onRestore = async restoreBackup => {
    if (restoring) return
    setRestoring(true)
    try {
      await restoreStyle({ restoreBackup })
      setConfirmMode(null)
    } catch (err) {
      toast(err.message, true)
    } finally {
      setRestoring(false)
    }
  }

  const onSwitch = async id => {
    if (switching) return
    setSwitching(true)
    try {
      const res = await switchStyle(id)
      setConfirmMode(null)
      toast(`已切换到「${res.switchedTo?.name || id}」口吻`)
    } catch (err) {
      toast(err.message, true)
    } finally {
      setSwitching(false)
    }
  }

  const onDeleteCustom = async id => {
    if (deleting !== id) return
    try {
      const res = await deleteStyleFromLibrary(id)
      setDeleting(null)
      setConfirmMode(null)
      toast(res.deactivated ? '已删除该口吻，并恢复内置默认风格' : '已删除该口吻')
    } catch (err) {
      setDeleting(null)
      toast(err.message, true)
    }
  }

  const openSwitchPanel = () => {
    setConfirmMode('switch')
    if (!style?.library) void loadStyleProfile()
  }

  if (!style) {
    return <StyleRow label="写作口吻" ariaLabel="写作口吻" status={<span className="ws-shimmer">正在读取…</span>} />
  }

  if (style.error) {
    return (
      <StyleRow
        label="写作口吻"
        ariaLabel="写作口吻"
        status={<span className="ws-sk-row-bad">读取写作风格失败：{style.error}</span>}
        actions={<button type="button" className="ws-sk-btn" onClick={() => void loadStyleProfile()}>重试</button>}
      />
    )
  }

  const active = Boolean(style.active)
  const profile = style.profile
  const hasBackup = Boolean(style.hasBackup?.writer || style.hasBackup?.headline)
  const scopeLabels = [
    style.scopes?.writer ? '写正文与改稿' : null,
    style.scopes?.headline ? '标题与摘要' : null,
  ].filter(Boolean)
  const backupLabels = [
    style.hasBackup?.writer ? '写作（writer.md）' : null,
    style.hasBackup?.headline ? '标题（headline.md）' : null,
  ].filter(Boolean)

  const menuItems = [
    { label: '新建口吻（手动填写）', onSelect: () => openStyleWizard(2, { manual: true, editId: null }) },
    ...(active ? [{ label: '切换风格口吻', onSelect: openSwitchPanel }] : []),
    ...(active ? [
      { label: '微调当前口吻', onSelect: () => openStyleWizard(2) },
      { label: '补充文章重学', onSelect: () => openStyleWizard(1) },
      { label: '恢复默认风格', disabled: restoring, onSelect: () => setConfirmMode('default') },
    ] : []),
    ...(hasBackup ? [{ label: '恢复之前的自定义版本', disabled: restoring, onSelect: () => setConfirmMode('backup') }] : []),
  ]

  const library = style.library
  const switchItems = [...(library?.presets ?? []), ...(library?.saved ?? [])]

  const meta = active ? [
    scopeLabels.length ? `生效于 ${scopeLabels.join('、')}` : null,
    style.sampleCount ? `基于 ${style.sampleCount} 篇文章` : null,
    style.updatedAt ? `${formatDate(style.updatedAt)} 更新` : null,
  ].filter(Boolean).join(' · ') : null

  return (
    <StyleRow
      label="写作口吻"
      ariaLabel="写作口吻"
      status={active ? (profile?.name || '写作口吻') : '还没建，现在用内置的默认口吻'}
      note={active ? profile?.summary : '导入你写过的文章提炼专属写法；手动填描述直接建口吻；也可以选内置预设。'}
      meta={meta}
      actions={(
        <>
          {active ? (
            <button type="button" className="ws-sk-btn" onClick={() => openStyleWizard(2)}>微调</button>
          ) : (
            <>
              {profile ? (
                <button type="button" className="ws-sk-btn" onClick={() => openStyleWizard(2)}>继续编辑上次的</button>
              ) : null}
              <button type="button" className="ws-sk-btn" onClick={openSwitchPanel}>选一套预设口吻</button>
              <button type="button" className="ws-sk-btn" onClick={() => openStyleWizard(2, { manual: true })}>手动新建</button>
              <button type="button" ref={importRef} className="ws-sk-btn is-primary" onClick={() => openStyleWizard(1)}>导入文章</button>
            </>
          )}
          {menuItems.length ? <MoreMenu label="写作口吻的更多操作" items={menuItems} triggerRef={moreRef} /> : null}
        </>
      )}
      after={confirmMode === 'switch' ? (
        <div
          className="ws-sk-confirm"
          role="dialog"
          aria-label="切换风格口吻"
          onKeyDown={event => { if (event.key === 'Escape' && !switching) setConfirmMode(null) }}
        >
          <p>选一套口吻切到当前工作区。切换前生效的文件如有手改会自动备份，已写入的数据复盘规则会保留。</p>
          {switchItems.length ? (
            <div className="ws-preset-list" role="list">
              {switchItems.map(item => {
                const isActive = item.active
                const isCustom = String(item.id).startsWith('custom-')
                return (
                  <div key={`${item.source}-${item.id}`} className="ws-preset-row">
                    <button
                      type="button"
                      role="listitem"
                      className={`ws-preset-item${isActive ? ' is-active' : ''}`}
                      aria-disabled={isActive || switching || Boolean(deleting)}
                      onClick={() => { if (!isActive && !switching && !deleting) void onSwitch(item.id) }}
                    >
                      <span className="ws-preset-name">
                        {item.name}
                        <em className={`ws-preset-tag is-${item.source}`}>{item.source === 'preset' ? '预设' : '本机'}</em>
                      </span>
                      <span className="ws-preset-note">
                        {isActive ? '当前生效' : item.tagline}
                      </span>
                    </button>
                    {isCustom ? (
                      <span className="ws-preset-ops">
                        <button
                          type="button"
                          className="ws-sk-btn"
                          title="编辑这个口吻"
                          disabled={switching || Boolean(deleting)}
                          onClick={() => { setState({ dialog: 'style-wizard', styleWizardManual: true, styleWizardEditId: item.id, styleWizardStep: 2 }); setConfirmMode(null) }}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className={`ws-sk-btn${deleting === item.id ? ' is-danger' : ''}`}
                          title="删除这个口吻"
                          disabled={switching || Boolean(deleting)}
                          onClick={() => {
                            if (deleting === item.id) {
                              void onDeleteCustom(item.id)
                            } else {
                              setDeleting(item.id)
                              setTimeout(() => setDeleting(cur => (cur === item.id ? null : cur)), 3000)
                            }
                          }}
                        >
                          {deleting === item.id ? '确认删除？' : '删除'}
                        </button>
                      </span>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="ws-preset-empty">正在读取风格档案…</p>
          )}
          <div className="ws-sk-confirm-acts">
            <button type="button" className="ws-sk-btn" autoFocus aria-disabled={switching} onClick={() => { if (!switching) setConfirmMode(null) }}>关闭</button>
          </div>
        </div>
      ) : confirmMode ? (
        <div
          className="ws-sk-confirm"
          role="alertdialog"
          aria-label="确认恢复操作"
          onKeyDown={event => { if (event.key === 'Escape' && !restoring) setConfirmMode(null) }}
        >
          <p>
            {confirmMode === 'default'
              ? `确认恢复内置默认风格吗？将停用当前的个人风格（影响：${scopeLabels.join('、') || '无'}）。已写入的数据复盘规则会自动保留；如果你曾手动修改过生成的规则文件，系统会先自动备份。`
              : `确认恢复之前备份的自定义版本（${backupLabels.join('、')}）吗？已写入的数据复盘规则会自动合并保留；当前文件如有额外手改也会先自动备份。`}
          </p>
          <div className="ws-sk-confirm-acts">
            <button type="button" className="ws-sk-btn" autoFocus aria-disabled={restoring} onClick={() => { if (!restoring) setConfirmMode(null) }}>取消</button>
            <button
              type="button"
              className="ws-sk-btn is-primary"
              aria-disabled={restoring}
              onClick={() => void onRestore(confirmMode === 'backup')}
            >
              {restoring ? '正在恢复…' : confirmMode === 'default' ? '确认恢复默认' : '确认恢复自定义版本'}
            </button>
          </div>
        </div>
      ) : null}
    />
  )
}

export function WritingStyleWizard() {
  const data = useStudio(s => s.data)
  const style = useStudio(s => s.style)
  const initialStep = useStudio(s => s.styleWizardStep) || 1
  const returnTo = useStudio(s => s.styleWizardReturnTo)
  const manualMode = Boolean(useStudio(s => s.styleWizardManual))
  const editId = useStudio(s => s.styleWizardEditId) || null

  const [step, setStep] = React.useState(manualMode ? 2 : initialStep)
  const [selectedIds, setSelectedIds] = React.useState([])
  const [uploadedFiles, setUploadedFiles] = React.useState([])
  const [pastedList, setPastedList] = React.useState([{ title: '', text: '' }])
  const [userNote, setUserNote] = React.useState('')
  const [dragOver, setDragOver] = React.useState(false)

  const [draftProfile, setDraftProfile] = React.useState(() => style?.profile ?? null)
  const [manualEditing, setManualEditing] = React.useState(() => Boolean(manualMode))
  const [manualId, setManualId] = React.useState(() => editId ?? null)
  const [editorResetKey, setEditorResetKey] = React.useState(0)
  const [meta, setMeta] = React.useState(() => (style?.sampleTitles?.length ? { sampleCount: style.sampleCount, sampleTitles: style.sampleTitles, truncated: false, totalChars: 0 } : null))
  const [previewMarkdown, setPreviewMarkdown] = React.useState(() => style?.previewMarkdown ?? null)
  const [previewStale, setPreviewStale] = React.useState(false)
  const [markdownOpen, setMarkdownOpen] = React.useState(false)
  const [renderingMd, setRenderingMd] = React.useState(false)

  const [previewTopic, setPreviewTopic] = React.useState('')
  const [testResult, setTestResult] = React.useState(null)
  const [testResultStale, setTestResultStale] = React.useState(false)

  const [scopes, setScopes] = React.useState(() => ({
    writer: style?.active ? Boolean(style.scopes?.writer) : true,
    headline: style?.active ? Boolean(style.scopes?.headline) : true,
  }))

  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const fileInputRef = React.useRef(null)
  const profileRevRef = React.useRef(0)
  const previewSeqRef = React.useRef(0)
  const renderSeqRef = React.useRef(0)
  const abortRef = React.useRef(null)

  React.useEffect(() => {
    if (style?.profile && !draftProfile && !manualEditing) {
      setDraftProfile(style.profile)
      setPreviewMarkdown(style.previewMarkdown ?? null)
      setEditorResetKey(k => k + 1)
    }
  }, [style?.profile])

  // 手动新建：准备一份空白档案草稿，跳过范文分析直接进第二步填写
  React.useEffect(() => {
    if (!manualMode || draftProfile || manualEditing) return
    if (editId) {
      setManualId(editId)
      // 等 style.library 加载后由下方 effect 填充被编辑的档案
      return
    }
    const blank = {
      version: 1,
      name: '',
      summary: '',
      voice: [],
      rhythm: [],
      phrases: [],
      taboos: [],
      headline: { lengthRange: '', hooks: [], punctuation: '', summaryStyle: '' },
      excerpts: [],
      userNote: '',
    }
    setDraftProfile(blank)
    setManualEditing(true)
    setEditorResetKey(k => k + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualMode])

  // 手动编辑已有档案：等档案库加载后填充草稿
  React.useEffect(() => {
    if (!manualMode || !editId || manualEditing || draftProfile) return
    const target = style?.library?.saved?.find(item => item.id === editId)
    if (target?.profile) {
      setDraftProfile(target.profile)
      setManualEditing(true)
      setEditorResetKey(k => k + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualMode, editId, style?.library])

  React.useEffect(() => () => {
    abortRef.current?.abort()
  }, [])

  const cancelRunning = React.useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    previewSeqRef.current += 1
    setBusy('')
  }, [])

  const closeImmediate = React.useCallback(() => {
    if (busy === 'apply') return
    if (busy) cancelRunning()
    setState({ dialog: returnTo === 'new' ? 'new' : null, styleWizardReturnTo: null, styleWizardManual: false, styleWizardEditId: null })
  }, [busy, cancelRunning, returnTo])
  const { closing, requestClose: close } = useDialogClose(closeImmediate)
  const stepDir = useDirection(step)
  const stepClass = stepDir > 0 ? 'ws-slide-next' : stepDir < 0 ? 'ws-slide-prev' : 'ws-view-enter'

  React.useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  const pickable = React.useMemo(() => pickableStyleArticles(data?.articles), [data?.articles])

  const toggleArticle = id => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  const readDroppedFiles = async fileList => {
    const files = [...(fileList ?? [])].filter(f => /\.(md|markdown|txt)$/i.test(f.name) || f.type.startsWith('text/'))
    if (!files.length) {
      setError('请选择 .md 或 .txt 文本文件。')
      return
    }
    setError('')
    const loaded = []
    for (const file of files.slice(0, 10)) {
      const text = await file.text()
      if (text.trim()) loaded.push({ title: file.name.replace(/\.(md|markdown|txt)$/i, ''), text })
    }
    setUploadedFiles(prev => [...prev, ...loaded])
  }

  const validPasted = pastedList.filter(item => item.text.trim().length > 0)
  const totalSamples = selectedIds.length + uploadedFiles.length + validPasted.length

  const updateProfile = patch => {
    profileRevRef.current += 1
    setDraftProfile(prev => (prev ? { ...prev, ...patch } : prev))
    setPreviewStale(true)
    if (testResult) setTestResultStale(true)
  }

  const updateHeadline = patch => {
    profileRevRef.current += 1
    setDraftProfile(prev => (prev ? { ...prev, headline: { ...prev.headline, ...patch } } : prev))
    setPreviewStale(true)
    if (testResult) setTestResultStale(true)
  }

  const refreshRenderedMarkdown = async profile => {
    if (!profile) return
    const reqRev = profileRevRef.current
    const reqId = ++renderSeqRef.current
    setRenderingMd(true)
    try {
      const res = await renderStyleMarkdown(profile)
      if (reqId !== renderSeqRef.current) return
      setPreviewMarkdown(res.previewMarkdown)
      if (reqRev === profileRevRef.current) setPreviewStale(false)
    } catch (err) {
      if (err?.name !== 'AbortError') toast(err.message, true)
    } finally {
      if (reqId === renderSeqRef.current) setRenderingMd(false)
    }
  }

  const runAnalyze = async () => {
    if (!totalSamples || busy) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusy('analyze')
    setError('')
    try {
      const res = await analyzeStyle(
        {
          articleIds: selectedIds,
          pasted: [...uploadedFiles, ...validPasted],
          userNote,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      profileRevRef.current += 1
      setDraftProfile(res.profile)
      setEditorResetKey(k => k + 1)
      setMeta(res.meta)
      setPreviewMarkdown(res.previewMarkdown)
      setPreviewStale(false)
      setTestResult(null)
      setTestResultStale(false)
      setStep(2)
    } catch (err) {
      if (err?.name !== 'AbortError' && !err?.cancelled) setError(err.message)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy('')
      }
    }
  }

  const runPreview = async () => {
    if (!draftProfile || busy) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const reqRev = profileRevRef.current
    const reqId = ++previewSeqRef.current
    setBusy('preview')
    setError('')
    try {
      const res = await previewStyle({ profile: draftProfile, topic: previewTopic }, controller.signal)
      if (controller.signal.aborted || reqId !== previewSeqRef.current) return
      setTestResult(res)
      const stillLatest = reqRev === profileRevRef.current
      setTestResultStale(!stillLatest)
      if (res.previewMarkdown && stillLatest) {
        setPreviewMarkdown(res.previewMarkdown)
        setPreviewStale(false)
      }
    } catch (err) {
      if (err?.name !== 'AbortError' && !err?.cancelled) setError(err.message)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy('')
      }
    }
  }

  const runApply = async () => {
    if (!draftProfile || busy) return
    if (!scopes.writer && !scopes.headline) {
      setError('请至少勾选一个生效范围。')
      return
    }
    if (!String(draftProfile.name ?? '').trim()) {
      setError('请先填写口吻名称。')
      return
    }
    setBusy('apply')
    setError('')
    try {
      if (manualEditing) {
        // 手动模式：保存进档案库并启用（activate 走 style/library/save，服务端负责落库与托管写入）
        const res = await saveStyleToLibrary({
          id: manualId,
          name: draftProfile.name,
          profile: draftProfile,
          activate: true,
          scopes,
        })
        const backupNote = res.backedUp?.length ? `（原文件已自动备份：${res.backedUp.join('、')}）` : ''
        toast(`已保存并启用「${res.profile?.name || draftProfile.name}」${backupNote}`)
      } else {
        const res = await applyStyle({
          profile: draftProfile,
          scopes,
          sampleTitles: meta?.sampleTitles,
        })
        const backupNote = res.backedUp?.length ? `（原文件已自动备份：${res.backedUp.join('、')}）` : ''
        toast(`已启用「${res.state.profile?.name || '我的写作风格'}」${backupNote}`)
      }
      setState({ dialog: returnTo === 'new' ? 'new' : null, styleWizardReturnTo: null, styleWizardManual: false, styleWizardEditId: null })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const steps = manualEditing
    ? [
        { n: 2, code: '01', label: '填写口吻' },
        { n: 3, code: '02', label: '确认启用' },
      ]
    : [
        { n: 1, code: '01', label: '投喂文章' },
        { n: 2, code: '02', label: '风格体检' },
        { n: 3, code: '03', label: '一键启用' },
      ]
  const activeModel = data?.model || '默认模型'
  const sourceCounts = [
    selectedIds.length ? `工作区 ${selectedIds.length}` : null,
    uploadedFiles.length ? `本地文件 ${uploadedFiles.length}` : null,
    validPasted.length ? `粘贴 ${validPasted.length}` : null,
  ].filter(Boolean).join(' · ')

  return (
    <div className={`ws-scrim${closing ? ' is-closing' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <section className="ws-dialog ws-ccw ws-wsw" role="dialog" aria-modal="true" aria-label="我的写作风格">
        <header className="ws-ccw-head">
          <div className="ws-ccw-head-main">
            <h2 className="ws-ccw-title">我的写作风格</h2>
            <ol className="ws-ccw-stepper" aria-label="步骤">
              {steps.map((s, idx) => (
                <React.Fragment key={s.n}>
                  {idx > 0 ? <li className="ws-ccw-step-sep" aria-hidden="true" /> : null}
                  <li className={step === s.n ? 'is-now' : step > s.n ? 'is-done' : ''}>
                    <button
                      type="button"
                      aria-current={step === s.n ? 'step' : undefined}
                      disabled={step === s.n || (manualEditing && step !== 2) || (s.n > 1 && !manualEditing && !draftProfile) || Boolean(busy)}
                      onClick={() => {
                        if (busy) cancelRunning()
                        setStep(s.n)
                      }}
                    >
                      <em>{s.code}</em>
                      <span>{s.label}</span>
                    </button>
                  </li>
                </React.Fragment>
              ))}
            </ol>
          </div>
          <button type="button" className="ws-icon-btn ws-ccw-close" aria-label="关闭" disabled={busy === 'apply'} onClick={close}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </header>

        {step === 1 ? (
          <div key="step-1" className={`ws-ccw-step2 ${stepClass}`}>
            <div className="ws-wsw-split ws-wsw-step1">
              <div className="ws-wsw-col-source">
                <div className="ws-wsw-lead-bar">
                  <p>挑选最满意的过往文章，建议 3–5 篇，1 篇也能开始。</p>
                  <span className="ws-wsw-model-pill" title="风格文件启用后会一直保留；日常写稿可随时切换模型">
                    分析模型 <code>{activeModel}</code>
                  </span>
                </div>

                {pickable.length ? (
                  <section className="ws-wsw-block">
                    <div className="ws-ccw-group-head">
                      <span>本工作区稿件 · 已选 {selectedIds.length} 篇</span>
                      <em>WORKSPACE</em>
                    </div>
                    <div className="ws-wsw-articles">
                      {pickable.map(article => {
                        const checked = selectedIds.includes(article.id)
                        return (
                          <label key={article.id} className={`ws-wsw-article${checked ? ' is-on' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={Boolean(busy)}
                              onChange={() => toggleArticle(article.id)}
                            />
                            <span className="ws-wsw-article-title" title={article.title}>{article.title}</span>
                            <small className="ws-wsw-article-chars">{Number(article.chars ?? 0).toLocaleString('zh-CN')} 字</small>
                          </label>
                        )
                      })}
                    </div>
                  </section>
                ) : null}

                <section className="ws-wsw-block">
                  <div className="ws-ccw-group-head">
                    <span>本地文件（.md / .txt）</span>
                    <em>LOCAL</em>
                  </div>
                  <button
                    type="button"
                    className={`ws-wsw-drop${dragOver ? ' is-over' : ''}`}
                    disabled={Boolean(busy)}
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={e => {
                      e.preventDefault()
                      setDragOver(false)
                      void readDroppedFiles(e.dataTransfer.files)
                    }}
                  >
                    <span className="ws-wsw-drop-plus" aria-hidden="true">＋</span>
                    <span>把 .md / .txt 文章拖到这里，或点击多选</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.markdown,.txt,text/markdown,text/plain"
                    multiple
                    hidden
                    onChange={e => {
                      void readDroppedFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                  {uploadedFiles.length ? (
                    <div className="ws-wsw-chips">
                      {uploadedFiles.map((file, idx) => (
                        <span className="ws-wsw-chip" key={`${file.title}-${idx}`}>
                          <span>{file.title} · {file.text.length.toLocaleString('zh-CN')} 字</span>
                          <button type="button" aria-label={`移除 ${file.title}`} onClick={() => setUploadedFiles(prev => prev.filter((_, i) => i !== idx))}>×</button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </section>
              </div>

              <div className="ws-wsw-col-paste">
                <section className="ws-wsw-block">
                  <div className="ws-ccw-group-head">
                    <span>直接粘贴文章</span>
                    <button
                      type="button"
                      className="ws-wsw-add-btn"
                      disabled={Boolean(busy) || pastedList.length >= 8}
                      onClick={() => setPastedList(prev => [...prev, { title: '', text: '' }])}
                    >
                      + 再加一篇
                    </button>
                  </div>
                  <div className="ws-wsw-paste-list">
                    {pastedList.map((item, idx) => (
                      <div className="ws-wsw-paste-card" key={idx}>
                        <div className="ws-wsw-paste-head">
                          <input
                            type="text"
                            value={item.title}
                            placeholder={`文章标题（可选，第 ${idx + 1} 篇）`}
                            disabled={Boolean(busy)}
                            onChange={e => setPastedList(prev => prev.map((p, i) => (i === idx ? { ...p, title: e.target.value } : p)))}
                          />
                          {pastedList.length > 1 ? (
                            <button type="button" className="ws-wsw-remove-btn" onClick={() => setPastedList(prev => prev.filter((_, i) => i !== idx))}>移除</button>
                          ) : null}
                        </div>
                        <textarea
                          rows={4}
                          value={item.text}
                          disabled={Boolean(busy)}
                          placeholder="把过往文章正文粘贴到这里（代码块、图片链接、固定尾注会自动清洗）"
                          onChange={e => setPastedList(prev => prev.map((p, i) => (i === idx ? { ...p, text: e.target.value } : p)))}
                        />
                      </div>
                    ))}
                  </div>
                </section>

                <label className="ws-ccw-field ws-wsw-note-field">
                  <span className="ws-ccw-field-head">
                    <span>读者体感期望（可选）</span>
                    <small className="ws-ccw-count">{userNote.length} / 200</small>
                  </span>
                  <input
                    type="text"
                    maxLength={200}
                    value={userNote}
                    disabled={Boolean(busy)}
                    placeholder="比如：像朋友聊天一样实在，少点鸡汤和黑话"
                    onChange={e => setUserNote(e.target.value)}
                  />
                </label>

                <p className="ws-ccw-stage-note">
                  风格文件启用后会一直保留；日常写稿可随时切换模型，实际效果仍取决于所选模型。
                </p>
                {error ? <p className="ws-ccw-callout is-warn" role="alert">{error}</p> : null}
              </div>
            </div>

            <footer className="ws-ccw-foot">
              <div className="ws-ccw-foot-left">
                <span className="ws-ccw-foot-note">
                  已选 <b>{totalSamples}</b> 篇参考文章{sourceCounts ? `（${sourceCounts}）` : ''}
                </span>
              </div>
              <div className="ws-ccw-foot-right">
                {busy === 'analyze' ? (
                  <button type="button" className="ws-btn" onClick={cancelRunning}>取消分析</button>
                ) : (
                  <button type="button" className="ws-btn" onClick={close}>取消</button>
                )}
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={Boolean(busy) || totalSamples === 0}
                  onClick={() => void runAnalyze()}
                >
                  {busy === 'analyze' ? '正在分析写作风格…' : '分析我的写作风格'}
                </button>
              </div>
            </footer>
          </div>
        ) : step === 2 && draftProfile ? (
          <div key="step-2" className={`ws-ccw-step2 ${stepClass}`}>
            <div className="ws-wsw-split ws-wsw-step2">
              <div className="ws-wsw-inspector">
                {meta?.sampleCount ? (
                  <p className="ws-wsw-sample-note">
                    已基于 <b>{meta.sampleCount}</b> 篇文章生成风格体检卡
                    {meta.truncated ? `（均衡截取约 ${meta.totalChars} 字）` : ''}
                    ，各项均可直接微调。
                  </p>
                ) : null}

                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>风格档案</span>
                    <em>IDENTITY</em>
                  </div>
                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head">
                      <span>风格名称</span>
                      <small className="ws-ccw-count">{(draftProfile.name ?? '').length} / 40</small>
                    </span>
                    <input
                      type="text"
                      className="ws-ccw-input-name"
                      maxLength={40}
                      value={draftProfile.name}
                      onChange={e => updateProfile({ name: e.target.value })}
                    />
                  </label>
                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head">
                      <span>一句话定位</span>
                      <small className="ws-ccw-count">{(draftProfile.summary ?? '').length} / 80</small>
                    </span>
                    <textarea
                      rows={2}
                      maxLength={80}
                      value={draftProfile.summary}
                      onChange={e => updateProfile({ summary: e.target.value })}
                    />
                  </label>
                </section>

                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>口吻与节奏</span>
                    <em>VOICE &amp; RHYTHM</em>
                  </div>
                  <LinesEditor
                    label="语气与读者视角"
                    hint="每行一条"
                    items={draftProfile.voice}
                    resetKey={editorResetKey}
                    rows={3}
                    placeholder="例如：第一人称亲历视角，把复杂概念翻译成人话"
                    onChange={voice => updateProfile({ voice })}
                  />
                  <LinesEditor
                    label="开头与行文节奏"
                    hint="每行一条"
                    items={draftProfile.rhythm}
                    resetKey={editorResetKey}
                    rows={3}
                    placeholder="例如：开头直接抛具体场景，段落控制在 2–4 句"
                    onChange={rhythm => updateProfile({ rhythm })}
                  />
                  <ChipEditor
                    label="常用表达 / 口头禅"
                    hint="自然穿插，不会每段硬塞"
                    items={draftProfile.phrases}
                    placeholder="输入常用词后回车"
                    onChange={phrases => updateProfile({ phrases })}
                  />
                  <ChipEditor
                    label="个人雷区 / 禁用词"
                    hint="自动叠加去 AI 味底线"
                    items={draftProfile.taboos}
                    placeholder="输入禁用词后回车"
                    onChange={taboos => updateProfile({ taboos })}
                  />
                </section>

                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>标题与代表句</span>
                    <em>HEADLINE &amp; EXCERPTS</em>
                  </div>
                  <div className="ws-wsw-pair">
                    <label className="ws-ccw-field">
                      <span className="ws-ccw-field-head"><span>标题长度偏好</span></span>
                      <input
                        type="text"
                        maxLength={30}
                        value={draftProfile.headline?.lengthRange ?? ''}
                        onChange={e => updateHeadline({ lengthRange: e.target.value })}
                      />
                    </label>
                    <label className="ws-ccw-field">
                      <span className="ws-ccw-field-head"><span>标点习惯</span></span>
                      <input
                        type="text"
                        maxLength={80}
                        value={draftProfile.headline?.punctuation ?? ''}
                        onChange={e => updateHeadline({ punctuation: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head"><span>摘要风格</span></span>
                    <input
                      type="text"
                      maxLength={100}
                      value={draftProfile.headline?.summaryStyle ?? ''}
                      onChange={e => updateHeadline({ summaryStyle: e.target.value })}
                    />
                  </label>
                  <LinesEditor
                    label="偏好的标题切入角度"
                    hint="每行一条"
                    items={draftProfile.headline?.hooks ?? []}
                    resetKey={editorResetKey}
                    rows={2}
                    onChange={hooks => updateHeadline({ hooks })}
                  />
                  <LinesEditor
                    label="原文代表句"
                    hint="每行一段，手动修改后按输入使用"
                    items={draftProfile.excerpts}
                    resetKey={editorResetKey}
                    rows={3}
                    onChange={excerpts => updateProfile({ excerpts })}
                  />
                </section>
              </div>

              <aside className="ws-wsw-audition" aria-label="现场试写">
                <div className="ws-ccw-stage-bar">
                  <span className="ws-ccw-kicker">LIVE AUDITION · 现场试写</span>
                  <span className="ws-ccw-kicker-muted">启用前先听听像不像你</span>
                </div>

                <div className="ws-ccw-test-dock">
                  <label className="ws-ccw-dock-field">
                    <span className="ws-ccw-dock-label">
                      <span>测试选题</span>
                      <small>留空使用默认选题</small>
                    </span>
                    <textarea
                      rows={2}
                      value={previewTopic}
                      disabled={busy === 'preview'}
                      placeholder="AI 工具真能帮普通人省时间吗？"
                      onChange={e => setPreviewTopic(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                          e.preventDefault()
                          void runPreview()
                        }
                      }}
                    />
                  </label>
                  <div className="ws-ccw-dock-bar">
                    <span className="ws-ccw-provider-spec">Enter 试写一段开头与 3 个标题</span>
                    {busy === 'preview' ? (
                      <button type="button" className="ws-btn ws-ccw-test-btn" onClick={cancelRunning}>取消试写</button>
                    ) : (
                      <button type="button" className="ws-btn is-primary ws-ccw-test-btn" disabled={Boolean(busy)} onClick={() => void runPreview()}>
                        试写一段看看
                      </button>
                    )}
                  </div>
                </div>

                {error ? <p className="ws-ccw-callout is-warn" role="alert">{error}</p> : null}

                <div className={`ws-wsw-proof${testResultStale ? ' is-stale' : ''}`}>
                  {testResult ? (
                    <>
                      {testResultStale ? (
                        <p className="ws-wsw-stale-pill">风格已修改，重新点击「试写一段看看」可按最新体检卡生成</p>
                      ) : null}
                      <div className="ws-wsw-proof-topic">测试选题 · {testResult.topic}</div>
                      <div className="ws-wsw-proof-opening">
                        <span>开头试写</span>
                        <p>{testResult.opening}</p>
                      </div>
                      <div className="ws-wsw-proof-titles">
                        <span>3 个候选标题</span>
                        <ol>
                          {testResult.titles.map((t, i) => (
                            <li key={i}><em>0{i + 1}</em><span>{t}</span></li>
                          ))}
                        </ol>
                      </div>
                    </>
                  ) : (
                    <div className="ws-wsw-proof-empty">
                      <span className="ws-ccw-placeholder-mark">VOICE SPECIMEN</span>
                      <strong>{draftProfile.name || '我的写作风格'}</strong>
                      <small>点击上方「试写一段看看」，当场听一段开头与 3 个候选标题</small>
                    </div>
                  )}
                </div>

                <details
                  className="ws-ccw-details"
                  open={markdownOpen}
                  onToggle={e => {
                    const open = e.currentTarget.open
                    setMarkdownOpen(open)
                    if (open && (previewStale || !previewMarkdown)) {
                      void refreshRenderedMarkdown(draftProfile)
                    }
                  }}
                >
                  <summary>
                    <span>底层规则文件（writer.md / headline.md）</span>
                    <span className="ws-ccw-details-meta">
                      {renderingMd ? '生成中…' : previewStale ? '待刷新' : '已同步'}
                    </span>
                  </summary>
                  <div className="ws-ccw-details-body">
                    <div className="ws-wsw-raw-bar">
                      <span>{renderingMd ? '正在按最新修改重生成…' : previewStale ? '体检卡已更新，可刷新查看最新规则' : '已与左侧体检卡同步'}</span>
                      <button type="button" className="ws-wsw-add-btn" disabled={renderingMd} onClick={() => void refreshRenderedMarkdown(draftProfile)}>
                        刷新预览
                      </button>
                    </div>
                    {previewMarkdown ? (
                      <div className="ws-wsw-raw-stack">
                        <div>
                          <strong>writer.md</strong>
                          <pre>{previewMarkdown.writer}</pre>
                        </div>
                        <div>
                          <strong>headline.md</strong>
                          <pre>{previewMarkdown.headline}</pre>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </details>
              </aside>
            </div>

            <footer className="ws-ccw-foot">
              <div className="ws-ccw-foot-left">
                {manualEditing ? null : (
                  <button type="button" className="ws-ccw-back" disabled={busy === 'apply'} onClick={() => { if (busy) cancelRunning(); setStep(1) }}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M10 3.5L5.5 8l4.5 4.5" />
                    </svg>
                    上一步：重选文章
                  </button>
                )}
              </div>
              <div className="ws-ccw-foot-right">
                <button type="button" className="ws-btn" disabled={busy === 'apply'} onClick={close}>取消</button>
                <button type="button" className="ws-btn is-primary" disabled={Boolean(busy) || !draftProfile} onClick={() => setStep(3)}>下一步：确认启用</button>
              </div>
            </footer>
          </div>
        ) : step === 3 && draftProfile ? (
          <div key="step-3" className={`ws-ccw-step2 ${stepClass}`}>
            <div className="ws-ccw-step1-body">
              <div className="ws-wsw-step3-shell">
                <div className="ws-wsw-specimen">
                  <span className="ws-ccw-kicker">READY TO ACTIVATE</span>
                  <h3>{draftProfile.name}</h3>
                  <p>{draftProfile.summary}</p>
                </div>

                <section className="ws-wsw-block">
                  <div className="ws-ccw-group-head">
                    <span>选择生效范围</span>
                    <em>SCOPE</em>
                  </div>
                  <div className="ws-ccw-toggles">
                    <label className="ws-ccw-toggle">
                      <span className="ws-ccw-toggle-copy">
                        <strong>写正文与对话改稿</strong>
                        <small>新建「从选题写」以及稿面左侧对话改稿时按你的口吻来写</small>
                      </span>
                      <span className="ws-ccw-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={scopes.writer}
                          disabled={Boolean(busy)}
                          onChange={e => setScopes(prev => ({ ...prev, writer: e.target.checked }))}
                        />
                        <i aria-hidden="true" />
                      </span>
                    </label>
                    <label className="ws-ccw-toggle">
                      <span className="ws-ccw-toggle-copy">
                        <strong>出标题与摘要</strong>
                        <small>生成标题候选和文章摘要时按你的标题习惯，并自动保留已有的数据复盘规则</small>
                      </span>
                      <span className="ws-ccw-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={scopes.headline}
                          disabled={Boolean(busy)}
                          onChange={e => setScopes(prev => ({ ...prev, headline: e.target.checked }))}
                        />
                        <i aria-hidden="true" />
                      </span>
                    </label>
                  </div>
                </section>

                {error ? <p className="ws-ccw-callout is-warn" role="alert">{error}</p> : null}

                <p className="ws-ccw-stage-note">
                  安全提示：如果你之前手动改过规则文件，启用或取消某项范围前都会自动备份，不会丢失；之后在「技能」页随时可以一键恢复内置默认风格。
                </p>
              </div>
            </div>

            <footer className="ws-ccw-foot">
              <div className="ws-ccw-foot-left">
                <button type="button" className="ws-ccw-back" disabled={Boolean(busy)} onClick={() => setStep(manualEditing ? 2 : 2)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 3.5L5.5 8l4.5 4.5" />
                  </svg>
                  上一步：{manualEditing ? '返回填写口吻' : '返回微调'}
                </button>
              </div>
              <div className="ws-ccw-foot-right">
                <button type="button" className="ws-btn" disabled={busy === 'apply'} onClick={close}>取消</button>
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={Boolean(busy) || (!scopes.writer && !scopes.headline)}
                  onClick={() => void runApply()}
                >
                  {busy === 'apply' ? '正在启用…' : manualEditing ? '保存并启用这个口吻' : returnTo === 'new' ? '启用并继续写稿' : '启用我的写作风格'}
                </button>
              </div>
            </footer>
          </div>
        ) : null}
      </section>
    </div>
  )
}

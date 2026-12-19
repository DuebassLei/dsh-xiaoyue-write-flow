import React from 'react'
import { formatSellingPoints, MAX_SELLING_POINTS } from '../src/prep-brief-text.js'
import { SlidingTabs, usePresence } from './motion.jsx'
import { confirmAction, copyText, prepAct, setState, toast, uploadPrepAsset, useStudio } from './state.js'
import { PrepIcon, PromotionVisualOptions, prepAssetUrl, promotionAutoPayload, submitPromotion, formatRelativeTime, extractImageFromTransfer, validateImageFile, openArticleInPaper, useFilePreview } from './prep-shared.jsx'
import { ExtractBriefDialog, BriefTokenField } from './prep-dialogs.jsx'
import { bagDue, noteDisplayText } from './prep-model.js'

const MAX_MD_BYTES = 2 * 1024 * 1024

const shortDateFmt = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

function formatArticleSchedule(article) {
  if (!article) return ''
  if (article.publishedAt) {
    const d = new Date(article.publishedAt)
    return Number.isNaN(d.getTime()) ? '已发表' : `已发表 · ${shortDateFmt.format(d)}`
  }
  if (article.scheduledFor) {
    const d = new Date(article.scheduledFor)
    return Number.isNaN(d.getTime()) ? '已排期' : `已排期 · ${shortDateFmt.format(d)}`
  }
  return '未排期'
}

function BagDrawerContent({ bag, hasModel, extractOpen, onOpenExtract, onClose, onPreviewImage }) {
  const pending = useStudio(s => s.pending)
  const [title, setTitle] = React.useState(bag.title)
  const [partner, setPartner] = React.useState(bag.brief?.partner ?? '')
  const savedSellingPoints = bag.brief?.sellingPoints ?? ''
  const displaySellingPoints = formatSellingPoints(savedSellingPoints)
  const [sellingPoints, setSellingPoints] = React.useState(displaySellingPoints)
  const sellingPointsToSave = value => value === displaySellingPoints ? savedSellingPoints : value
  const [mustInclude, setMustInclude] = React.useState(bag.brief?.mustInclude ?? [])
  const [taboo, setTaboo] = React.useState(bag.brief?.taboo ?? [])

  const [noteText, setNoteText] = React.useState('')
  const [pendingFile, setPendingFile] = React.useState(null)
  const [noteDragOver, setNoteDragOver] = React.useState(false)
  const [addingNote, setAddingNote] = React.useState(false)
  const [editingNoteId, setEditingNoteId] = React.useState(null)
  const [editingNoteText, setEditingNoteText] = React.useState('')

  const [menu, setMenu] = React.useState(null) // 'more' | 'delete' | 'foot'
  const [deleteNotesToo, setDeleteNotesToo] = React.useState(false)
  const [promoting, setPromoting] = React.useState('')
  const [visuals, setVisuals] = React.useState({ cover: false, coverStyle: 'classic', coverCount: 1, inline: false, inlineStyle: '', draftPlaceholders: false, screenshotPlaceholders: false })
  const [mdDragOver, setMdDragOver] = React.useState(false)

  const fileInputRef = React.useRef(null)
  const mdInputRef = React.useRef(null)
  const dateRef = React.useRef(null)
  const moreMenuRef = React.useRef(null)
  const footMenuRef = React.useRef(null)
  const previewUrl = useFilePreview(pendingFile)

  // Sync external updates (e.g. from extract-brief or window focus refresh) when values change from server
  const serverBriefKey = JSON.stringify({
    partner: bag.brief?.partner ?? '',
    sellingPoints: bag.brief?.sellingPoints ?? '',
    mustInclude: bag.brief?.mustInclude ?? [],
    taboo: bag.brief?.taboo ?? [],
  })
  React.useEffect(() => {
    setTitle(bag.title)
  }, [bag.title])
  React.useEffect(() => {
    setPartner(bag.brief?.partner ?? '')
    setSellingPoints(displaySellingPoints)
    setMustInclude(bag.brief?.mustInclude ?? [])
    setTaboo(bag.brief?.taboo ?? [])
  }, [serverBriefKey])

  React.useEffect(() => {
    if (!menu) return undefined
    const dismiss = event => {
      const wrap = menu === 'foot' ? footMenuRef.current : moreMenuRef.current
      if (!wrap?.contains(event.target)) setMenu(null)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [menu])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !extractOpen) {
        event.preventDefault()
        if (menu) { setMenu(null); return }
        void flushPendingEdits().finally(onClose)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, extractOpen, menu, title, partner, sellingPoints, mustInclude, taboo])

  const isSponsored = bag.type === 'sponsored'
  const isPromoted = Boolean(bag.articleId)
  const isArchived = Boolean(bag.archivedAt)
  const linkedStatus = bag.linkedArticleStatus
  const due = bagDue(bag.targetDate)

  const saveTitle = async () => {
    const trimmed = title.trim()
    if (!trimmed) {
      setTitle(bag.title)
      return
    }
    if (trimmed === bag.title) return
    await prepAct('prep/bags/update', { id: bag.id, title: trimmed })
  }

  const switchType = async nextType => {
    if (nextType === bag.type) return
    await prepAct('prep/bags/update', { id: bag.id, type: nextType })
  }

  const updateDate = async nextDate => {
    if (isPromoted) return
    const normalized = nextDate || null
    if (normalized === (bag.targetDate || null)) return
    const res = await prepAct('prep/bags/update', { id: bag.id, targetDate: normalized })
    if (res?.bag) {
      toast(normalized ? `已占排期：${normalized}` : '已清除目标日期')
    }
  }

  const saveBriefPatch = async patch => {
    const nextBrief = {
      partner: patch.partner !== undefined ? patch.partner : partner,
      sellingPoints: sellingPointsToSave(patch.sellingPoints ?? sellingPoints),
      mustInclude: patch.mustInclude !== undefined ? patch.mustInclude : mustInclude,
      taboo: patch.taboo !== undefined ? patch.taboo : taboo,
      rawText: bag.brief?.rawText ?? '',
    }
    const prevBrief = {
      partner: bag.brief?.partner ?? '',
      sellingPoints: bag.brief?.sellingPoints ?? '',
      mustInclude: bag.brief?.mustInclude ?? [],
      taboo: bag.brief?.taboo ?? [],
      rawText: bag.brief?.rawText ?? '',
    }
    if (JSON.stringify(nextBrief) === JSON.stringify(prevBrief)) return
    await prepAct('prep/bags/update', { id: bag.id, brief: nextBrief })
  }

  const pickPendingImage = file => {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    setPendingFile(file)
  }

  const submitInBagNote = async () => {
    if (addingNote) return
    const trimmed = noteText.trim()
    if (!trimmed && !pendingFile) return
    setAddingNote(true)
    try {
      let image = null
      if (pendingFile) {
        try {
          const uploaded = await uploadPrepAsset(pendingFile)
          if (!uploaded) return
          image = {
            assetId: uploaded.assetId,
            ext: uploaded.ext,
            mimeType: uploaded.mimeType,
            bytes: uploaded.bytes,
            ...(uploaded.name ? { name: uploaded.name } : {}),
          }
        } catch (err) {
          toast(err?.message || '图片上传失败', true)
          return
        }
      }
      const res = await prepAct('prep/notes', {
        text: trimmed,
        bagId: bag.id,
        ...(image ? { image } : {}),
      })
      if (res?.note) {
        setNoteText('')
        setPendingFile(null)
      }
    } finally {
      setAddingNote(false)
    }
  }

  const saveEditedNote = async noteId => {
    const trimmed = editingNoteText.trim()
    const target = bag.notes.find(n => n.id === noteId)
    if (!target) { setEditingNoteId(null); return }
    if (!trimmed && !target.image) {
      toast('纸条内容不能为空', true)
      return
    }
    if (trimmed !== target.text) {
      await prepAct('prep/notes/update', { id: noteId, text: trimmed })
    }
    setEditingNoteId(null)
  }

  const flushPendingEdits = async () => {
    const patch = {}
    const trimmedTitle = title.trim()
    if (trimmedTitle && trimmedTitle !== bag.title) {
      patch.title = trimmedTitle
    }
    if (isSponsored) {
      const nextBrief = {
        partner,
        sellingPoints: sellingPointsToSave(sellingPoints),
        mustInclude,
        taboo,
        rawText: bag.brief?.rawText ?? '',
      }
      const prevBrief = {
        partner: bag.brief?.partner ?? '',
        sellingPoints: bag.brief?.sellingPoints ?? '',
        mustInclude: bag.brief?.mustInclude ?? [],
        taboo: bag.brief?.taboo ?? [],
        rawText: bag.brief?.rawText ?? '',
      }
      if (JSON.stringify(nextBrief) !== JSON.stringify(prevBrief)) {
        patch.brief = nextBrief
      }
    }
    if (Object.keys(patch).length > 0) {
      const updated = await prepAct('prep/bags/update', { id: bag.id, ...patch })
      return Boolean(updated)
    }
    return true
  }

  const handleCopyBriefMarkdown = async () => {
    if (!await flushPendingEdits()) return
    const res = await prepAct('prep/bags/brief-markdown', { id: bag.id }, { refreshState: false })
    if (res?.markdown) {
      await copyText(res.markdown, '已复制结构化备料单 Markdown')
    }
  }

  const handlePromote = async (mode, markdown = '') => {
    if (promoting) return
    setPromoting(mode)
    try {
      if (!await flushPendingEdits()) return
      const auto = promotionAutoPayload(visuals)
      const res = await submitPromotion({
        bagId: bag.id,
        mode,
        ...(mode === 'ai' && visuals.draftPlaceholders ? { draftPlaceholders: true } : {}),
        ...(mode === 'ai' && visuals.screenshotPlaceholders ? { screenshotPlaceholders: true } : {}),
        ...(auto ? { auto } : {}),
        ...(mode === 'import' ? { markdown } : {}),
      })
      if (res?.articleId) {
        if (!res.warnings?.length) {
          if (mode === 'ai') toast('已放上稿面，正在带料起草初稿')
          else if (mode === 'blank') toast('已开空白稿面并挂接原备料袋')
          else toast('已原地导入 Markdown 并成稿')
        }
      }
    } finally {
      setPromoting('')
    }
  }

  const importMarkdownFiles = async files => {
    if (!files?.length || promoting) return
    if (files.length !== 1 || !/\.(md|markdown)$/i.test(files[0].name)) {
      toast('请选择单个 .md 或 .markdown 文件', true)
      return
    }
    const file = files[0]
    if (file.size >= MAX_MD_BYTES) {
      toast('Markdown 文件过大（需小于 2 MB）', true)
      return
    }
    try {
      const text = await file.text()
      if (!text.trim()) {
        toast('这个 Markdown 文件没有内容', true)
        return
      }
      await handlePromote('import', text)
    } catch {
      toast('读取 Markdown 文件失败，请重试', true)
    }
  }

  const handleDeleteBag = async () => {
    const res = await prepAct('prep/bags/delete', { id: bag.id, keepNotes: !deleteNotesToo })
    if (res?.deletedBagId) {
      toast(deleteNotesToo
        ? '已删除选题袋及袋内想法'
        : res.releasedNoteIds?.length
          ? `已删除选题袋，${res.releasedNoteIds.length} 条想法已退回自由纸条`
          : '已删除选题袋')
      setState({ activeBagId: null })
    }
  }

  const handleToggleArchive = async () => {
    const nextArchived = !isArchived
    const res = await prepAct('prep/bags/update', { id: bag.id, archived: nextArchived })
    if (res?.bag) {
      toast(nextArchived ? '已归档此袋' : '已恢复此袋')
    }
  }

  const handleResetLink = async () => {
    const res = await prepAct('prep/bags/reset-link', { id: bag.id })
    if (res?.bag) {
      toast('已重置关联，可重新升格成稿')
    }
  }

  const includedCount = bag.includedCount ?? bag.notes.filter(n => n.included !== false).length
  const canDelete = !isPromoted && !bag.pendingPromotion
  const busy = Boolean(promoting || pending)
  const openDatePicker = () => {
    const input = dateRef.current
    if (!input) return
    try { input.showPicker() } catch { input.focus(); input.click() }
  }

  return (
    <div className="ws-prep-drawer-inner">
      <header className="ws-prep-dr-head">
        <div className="ws-prep-dr-top">
          <SlidingTabs activeKey={bag.type} className="ws-tabs ws-prep-seg ws-prep-dr-type" role="tablist" aria-label="选题袋类型">
            <button type="button" role="tab" aria-selected={!isSponsored} className={!isSponsored ? 'is-on' : ''} onClick={() => switchType('topic')}>
              选题
            </button>
            <button type="button" role="tab" aria-selected={isSponsored} className={isSponsored ? 'is-on' : ''} onClick={() => switchType('sponsored')}>
              商单
            </button>
          </SlidingTabs>
          <div className="ws-prep-dr-top-acts">
            <span className="ws-prep-menu-wrap" ref={moreMenuRef}>
              <button
                type="button"
                className="ws-prep-icon-btn is-lg"
                aria-label={canDelete ? '更多操作：归档、删除' : '更多操作'}
                aria-haspopup="menu"
                aria-expanded={menu === 'more' || menu === 'delete'}
                onClick={() => { setMenu(m => (m === 'more' || m === 'delete') ? null : 'more'); setDeleteNotesToo(false) }}
              >
                <PrepIcon name="more" size={16} filled />
              </button>
              {menu === 'more' ? (
                <div className="ws-prep-menu" role="menu">
                  <button type="button" role="menuitem" disabled={Boolean(pending)} onClick={() => { setMenu(null); void handleToggleArchive() }}>
                    {isArchived ? '恢复' : '归档'}
                  </button>
                  {canDelete ? (
                    <button type="button" role="menuitem" className="is-bad" onClick={() => setMenu('delete')}>删除</button>
                  ) : null}
                </div>
              ) : menu === 'delete' && canDelete ? (
                <div className="ws-prep-menu ws-prep-dr-confirm" role="dialog" aria-label="确认删除">
                  <p>确认删除「{bag.title}」？{bag.notes.length > 0 ? '袋内想法默认退回自由纸条。' : ''}</p>
                  {bag.notes.length > 0 ? (
                    <label className="ws-prep-dr-confirm-check">
                      <input type="checkbox" checked={deleteNotesToo} onChange={e => setDeleteNotesToo(e.target.checked)} />
                      <span>同时物理删除袋内 {bag.notes.length} 条想法</span>
                    </label>
                  ) : null}
                  <div className="ws-prep-dr-confirm-acts">
                    <button type="button" className="ws-prep-small-btn" onClick={() => { setMenu(null); setDeleteNotesToo(false) }}>取消</button>
                    <button type="button" className="ws-prep-small-btn is-bad" disabled={Boolean(pending)} onClick={handleDeleteBag}>确认删除</button>
                  </div>
                </div>
              ) : null}
            </span>
            <button type="button" className="ws-prep-icon-btn is-lg" aria-label="关闭抽屉" onClick={onClose}>
              <PrepIcon name="close" size={16} />
            </button>
          </div>
        </div>

        <input
          className="ws-prep-dr-title"
          aria-label="选题方向标题"
          value={title}
          maxLength={120}
          placeholder="输入选题方向…"
          onChange={e => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
        />

        <div className="ws-prep-dr-date">
          {!isPromoted ? (
            <>
              <span className="ws-prep-dr-date-pick">
                <button type="button" className={`ws-prep-dr-date-btn is-${due.tone}`} onClick={openDatePicker}>
                  <PrepIcon name="calendar" size={14} />
                  {bag.targetDate ? <><b>{due.date}交</b> · {due.primary}</> : <b>设交稿日</b>}
                </button>
                <input
                  ref={dateRef}
                  type="date"
                  tabIndex={-1}
                  aria-hidden="true"
                  value={bag.targetDate ?? ''}
                  min="2000-01-01"
                  max="2100-12-31"
                  onChange={e => void updateDate(e.target.value)}
                />
              </span>
              {bag.targetDate ? (
                <>
                  <span>已占排期</span>
                  <button type="button" className="ws-prep-text-btn" onClick={() => void updateDate('')}>清除</button>
                </>
              ) : null}
            </>
          ) : (
            <>
              {bag.targetDate ? <span>原目标日 {bag.targetDate}</span> : null}
              {bag.linkedArticle ? <span>{formatArticleSchedule(bag.linkedArticle)}</span> : null}
              {linkedStatus === 'active' ? (
                <button type="button" className="ws-prep-text-btn" onClick={() => setState({ module: 'schedule', activeBagId: null })}>
                  去排期
                </button>
              ) : null}
            </>
          )}
        </div>
      </header>

      <div className="ws-prep-dr-body">
        {isPromoted ? (
          <p className="ws-prep-notice ws-prep-dr-linked">
            {linkedStatus === 'active' ? (
              <>
                <span>已成稿 · {bag.linkedArticle?.title || '对应稿面文章'}</span>
                <button type="button" className="ws-prep-text-btn" disabled={Boolean(pending)} onClick={() => void openArticleInPaper(bag.articleId)}>
                  打开稿面
                </button>
              </>
            ) : linkedStatus === 'archived' ? (
              <>
                <span>对应稿件已归档 · {bag.linkedArticle?.title || '已归档稿件'}。恢复后可继续在稿面编辑或排版。</span>
                <button type="button" className="ws-prep-text-btn" disabled={Boolean(pending)} onClick={() => void openArticleInPaper(bag.articleId, { restore: true })}>
                  恢复并打开
                </button>
                <button type="button" className="ws-prep-text-btn" onClick={() => setState({ module: 'paper', paperHome: true, activeBagId: null })}>
                  去稿面查看已归档
                </button>
              </>
            ) : (
              <>
                <span><b className="is-bad">原稿已删除</b> · 袋内想法与商单要点仍完整保留。</span>
                <button type="button" className="ws-prep-text-btn is-bad" disabled={Boolean(pending)} onClick={() => {
                  void confirmAction(
                    `原稿已删除，是否删除「${bag.title}」这个选题袋？袋内想法与商单要点仍完整保留，可在纸条区重新整理。`,
                    { title: '删除选题袋', confirmText: '删除选题袋', cancelText: '保留', danger: true },
                  ).then(ok => { if (ok) void handleDeleteBag() })
                }}>
                  删除
                </button>
                <button type="button" className="ws-prep-text-btn" disabled={Boolean(pending)} onClick={handleResetLink}>
                  重新关联
                </button>
                {!isArchived ? (
                  <button type="button" className="ws-prep-text-btn" disabled={Boolean(pending)} onClick={handleToggleArchive}>
                    归档此袋
                  </button>
                ) : null}
              </>
            )}
          </p>
        ) : null}

        {isSponsored ? (
          <section className="ws-prep-dr-section" aria-labelledby={`${bag.id}-brief`}>
            <div className="ws-prep-dr-section-head">
              <h3 id={`${bag.id}-brief`}>甲方要点</h3>
              {isPromoted ? <small>修订后实时同步稿面与体检</small> : null}
              <button
                type="button"
                className="ws-prep-small-btn ws-prep-dr-extract"
                disabled={!hasModel}
                title={hasModel
                  ? '粘贴微信聊天记录或 Brief 原文，自动提炼结构化字段'
                  : '未配置可用模型，请先在 DeepSeek Harness 配置模型后再使用 AI 提炼'}
                onClick={onOpenExtract}
              >
                <PrepIcon name="spark" size={13} />贴原文提炼
              </button>
            </div>
            <div className="ws-prep-dr-brief">
              <label className="ws-prep-dr-field">
                <span className="ws-prep-dr-field-label">合作方</span>
                <input
                  value={partner}
                  maxLength={60}
                  placeholder="例如：Cursor"
                  onChange={e => setPartner(e.target.value)}
                  onBlur={() => void saveBriefPatch({ partner })}
                />
              </label>
              <label className="ws-prep-dr-field">
                <span className="ws-prep-dr-field-label">核心卖点</span>
                <textarea
                  rows={3}
                  value={sellingPoints}
                  maxLength={MAX_SELLING_POINTS}
                  placeholder="产品亮点和核心场景，可以分行写…"
                  onChange={e => setSellingPoints(e.target.value)}
                  onBlur={() => void saveBriefPatch({ sellingPoints })}
                />
              </label>
              <BriefTokenField
                label="必带"
                placeholder="输入后回车添加"
                items={mustInclude}
                onChange={next => {
                  setMustInclude(next)
                  void saveBriefPatch({ mustInclude: next })
                }}
              />
              <BriefTokenField
                label="红线"
                tone="taboo"
                placeholder="输入后回车添加"
                items={taboo}
                onChange={next => {
                  setTaboo(next)
                  void saveBriefPatch({ taboo: next })
                }}
              />
            </div>
          </section>
        ) : null}

        <section className="ws-prep-dr-section" aria-labelledby={`${bag.id}-notes`}>
          <div className="ws-prep-dr-section-head">
            <h3 id={`${bag.id}-notes`}>备料 <span>{bag.notes.length}</span></h3>
            <small>勾选的会带上稿面 · {includedCount}/{bag.notes.length}</small>
          </div>

          <div
            className={`ws-prep-dr-add${noteDragOver ? ' is-drag-over' : ''}`}
            onDragOver={e => {
              if (!e.dataTransfer.types.includes('Files')) return
              e.preventDefault()
              setNoteDragOver(true)
            }}
            onDragLeave={e => {
              if (!e.currentTarget.contains(e.relatedTarget)) setNoteDragOver(false)
            }}
            onDrop={e => {
              if (!e.dataTransfer.types.includes('Files')) return
              e.preventDefault()
              setNoteDragOver(false)
              const file = extractImageFromTransfer(e.dataTransfer)
              if (file) pickPendingImage(file)
            }}
          >
            <div className="ws-prep-dr-add-row">
              <textarea
                rows={1}
                value={noteText}
                maxLength={4000}
                disabled={addingNote}
                aria-label="往这袋加料"
                placeholder="加一条料、链接或截图"
                onChange={e => setNoteText(e.target.value)}
                onPaste={e => {
                  const file = extractImageFromTransfer(e.clipboardData)
                  if (file) {
                    e.preventDefault()
                    pickPendingImage(file)
                  }
                }}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void submitInBagNote()
                  }
                }}
              />
              <button type="button" className="ws-prep-icon-btn" aria-label="添加截图" title="添加截图" disabled={addingNote} onClick={() => fileInputRef.current?.click()}>
                <PrepIcon name="image" size={15} />
              </button>
              {noteText.trim() || pendingFile ? (
                <button type="button" className="ws-prep-small-btn is-primary" disabled={addingNote} onClick={() => void submitInBagNote()}>
                  {addingNote ? '正在写入…' : '记下'}
                </button>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
                hidden
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) pickPendingImage(file)
                  e.target.value = ''
                }}
              />
            </div>
            {pendingFile && previewUrl ? (
              <div className="ws-prep-cap-img">
                <img src={previewUrl} alt="待附截图" />
                <span>{pendingFile.name || '剪贴板截图'}</span>
                <button type="button" className="ws-prep-icon-btn" aria-label="移除截图" onClick={() => setPendingFile(null)}>
                  <PrepIcon name="close" size={13} />
                </button>
              </div>
            ) : null}
          </div>

          {bag.notes.length === 0 ? (
            <p className="ws-prep-empty">还没有料。在上面记一条，或者把右边的纸条拖进这袋。</p>
          ) : (
            <ul className="ws-prep-dr-notes">
              {bag.notes.map(note => {
                const isEditing = editingNoteId === note.id
                const excluded = note.included === false
                const time = formatRelativeTime(note.createdAt)
                return (
                  <li key={note.id} className={`ws-prep-dr-note${excluded ? ' is-excluded' : ''}`}>
                    <input
                      type="checkbox"
                      className="ws-prep-dr-note-check"
                      aria-label="带上稿面"
                      title={excluded ? '本次写作暂不纳入' : '本次写作纳入此条'}
                      checked={!excluded}
                      onChange={() => void prepAct('prep/notes/update', { id: note.id, included: excluded })}
                    />
                    <div className="ws-prep-note-main">
                      {note.kind === 'image' && note.image ? (
                        <button
                          type="button"
                          className="ws-prep-note-thumb"
                          aria-label="放大截图"
                          onClick={() => onPreviewImage?.({ src: prepAssetUrl(note.image), alt: note.text || note.image.name || '截图' })}
                        >
                          <img src={prepAssetUrl(note.image)} alt={note.text || note.image.name || '备稿截图'} loading="lazy" />
                        </button>
                      ) : null}
                      {isEditing ? (
                        <div className="ws-prep-note-edit">
                          <textarea
                            rows={3}
                            maxLength={4000}
                            value={editingNoteText}
                            autoFocus
                            aria-label="编辑这条料"
                            onChange={e => setEditingNoteText(e.target.value)}
                            onKeyDown={e => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return
                              if (e.key === 'Escape') { e.stopPropagation(); setEditingNoteId(null) }
                              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                e.preventDefault()
                                void saveEditedNote(note.id)
                              }
                            }}
                          />
                          <div className="ws-prep-note-edit-foot">
                            <button type="button" className="ws-prep-small-btn" onClick={() => setEditingNoteId(null)}>取消</button>
                            <button type="button" className="ws-prep-small-btn is-primary" onClick={() => void saveEditedNote(note.id)}>保存</button>
                          </div>
                        </div>
                      ) : note.text ? (
                        <p className="ws-prep-dr-note-text">{noteDisplayText(note)}</p>
                      ) : note.image?.name ? (
                        <p className="ws-prep-dr-note-text is-muted">{note.image.name}</p>
                      ) : null}
                      <div className="ws-prep-note-bottom">
                        {note.kind === 'link' && note.link ? (
                          <span className="ws-prep-note-meta">
                            <a href={note.link.url} target="_blank" rel="noopener noreferrer">
                              <PrepIcon name="link" size={12} /><span>{note.link.host}</span>
                            </a>
                            <span> · {time}</span>
                          </span>
                        ) : (
                          <span className="ws-prep-note-meta">{time}</span>
                        )}
                        {isEditing ? null : (
                          <span className="ws-prep-note-acts">
                            <button
                              type="button"
                              className="ws-prep-icon-btn"
                              title={note.pinned ? '取消置顶' : '置顶'}
                              aria-label={note.pinned ? '取消置顶' : '置顶'}
                              aria-pressed={Boolean(note.pinned)}
                              onClick={() => void prepAct('prep/notes/update', { id: note.id, pinned: !note.pinned })}
                            >
                              <PrepIcon name="pin" size={14} filled={Boolean(note.pinned)} />
                            </button>
                            <button
                              type="button"
                              className="ws-prep-icon-btn"
                              title="编辑"
                              aria-label="编辑这条料"
                              onClick={() => { setEditingNoteId(note.id); setEditingNoteText(note.text ?? '') }}
                            >
                              <PrepIcon name="edit" size={14} />
                            </button>
                            <button
                              type="button"
                              className="ws-prep-icon-btn"
                              title="移回纸条"
                              aria-label="移回纸条"
                              onClick={async () => {
                                const res = await prepAct('prep/notes/update', { id: note.id, bagId: null })
                                if (res?.note) toast('已移回自由纸条')
                              }}
                            >
                              <PrepIcon name="out" size={14} />
                            </button>
                            <button
                              type="button"
                              className="ws-prep-icon-btn"
                              title="删除"
                              aria-label="删除这条料"
                              onClick={() => void prepAct('prep/notes/delete', { ids: [note.id] })}
                            >
                              <PrepIcon name="trash" size={14} />
                            </button>
                          </span>
                        )}
                      </div>
                    </div>
                    {note.pinned ? (
                      <span className="ws-prep-dr-pin"><PrepIcon name="pin" size={12} filled />置顶</span>
                    ) : <span />}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <footer
        className={`ws-prep-dr-foot${mdDragOver ? ' is-drag-over' : ''}`}
        onDragOver={e => {
          if (isPromoted || isArchived || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setMdDragOver(true)
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) setMdDragOver(false)
        }}
        onDrop={e => {
          if (isPromoted || isArchived || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setMdDragOver(false)
          void importMarkdownFiles(e.dataTransfer.files)
        }}
      >
        {mdDragOver ? (
          <p className="ws-prep-dr-drop">松手原地成稿</p>
        ) : !isPromoted && !isArchived ? (
          <>
            <PromotionVisualOptions disabled={Boolean(promoting) || !hasModel} value={visuals} onChange={setVisuals} />
            <button
              type="button"
              className="ws-prep-btn is-primary ws-prep-dr-main"
              disabled={!hasModel || busy}
              title={hasModel ? '把商单要点与已纳入想法整理后交给 AI 起草初稿' : '未配置可用模型，请改用「空白开写」或「导入 .md 原稿」'}
              onClick={() => void handlePromote('ai')}
            >
              <PrepIcon name="spark" size={14} />
              {promoting === 'ai' ? '正在放上稿面…' : promoting === 'import' ? '正在导入…' : '带着料放上稿面'}
            </button>
            <button
              type="button"
              className="ws-prep-dr-ghost"
              disabled={busy}
              title="不调用 AI，直接创建空白稿件并在侧栏挂接此备料袋"
              onClick={() => void handlePromote('blank')}
            >
              {promoting === 'blank' ? '正在创建…' : '空白开写'}
            </button>
            <span className="ws-prep-menu-wrap" ref={footMenuRef}>
              <button
                type="button"
                className="ws-prep-dr-ghost is-icon"
                aria-label="更多：复制备料单、导入 .md 原稿"
                aria-haspopup="menu"
                aria-expanded={menu === 'foot'}
                onClick={() => setMenu(m => m === 'foot' ? null : 'foot')}
              >
                <PrepIcon name="more" size={16} filled />
              </button>
              {menu === 'foot' ? (
                <div className="ws-prep-menu is-up" role="menu">
                  <button type="button" role="menuitem" disabled={busy} onClick={() => { setMenu(null); void handleCopyBriefMarkdown() }}>复制备料单</button>
                  <button type="button" role="menuitem" disabled={busy} onClick={() => { setMenu(null); mdInputRef.current?.click() }}>导入 .md 原稿</button>
                </div>
              ) : null}
            </span>
            <input
              ref={mdInputRef}
              type="file"
              accept=".md,.markdown"
              hidden
              onChange={e => {
                void importMarkdownFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </>
        ) : (
          <>
            {!isPromoted ? (
              <button type="button" className="ws-prep-btn is-primary ws-prep-dr-main" disabled={Boolean(pending)} onClick={handleToggleArchive}>
                恢复
              </button>
            ) : linkedStatus === 'active' ? (
              <button type="button" className="ws-prep-btn is-primary ws-prep-dr-main" disabled={Boolean(pending)} onClick={() => void openArticleInPaper(bag.articleId)}>
                打开稿面
              </button>
            ) : linkedStatus === 'archived' ? (
              <button type="button" className="ws-prep-btn is-primary ws-prep-dr-main" disabled={Boolean(pending)} onClick={() => void openArticleInPaper(bag.articleId, { restore: true })}>
                恢复并打开
              </button>
            ) : (
              <button type="button" className="ws-prep-btn is-primary ws-prep-dr-main" disabled={Boolean(pending)} onClick={handleResetLink}>
                重新关联
              </button>
            )}
            <button type="button" className="ws-prep-dr-ghost" disabled={Boolean(pending)} onClick={handleCopyBriefMarkdown}>
              复制备料单
            </button>
          </>
        )}
      </footer>
    </div>
  )
}

export function BagDrawer({ bag, hasModel, onClose, onPreviewImage }) {
  const open = Boolean(bag)
  const { mounted, closing } = usePresence(open)
  const [extractOpen, setExtractOpen] = React.useState(false)
  const latestBagRef = React.useRef(bag)
  if (bag) latestBagRef.current = bag
  const shownBag = bag ?? (mounted ? latestBagRef.current : null)
  React.useEffect(() => {
    setExtractOpen(false)
  }, [shownBag?.id, open])
  if (!mounted || !shownBag) return null

  return (
    <>
      <div
        className={`ws-prep-drawer-scrim${closing ? ' is-closing' : ''}`}
        onClick={e => { if (e.target === e.currentTarget && !extractOpen) onClose() }}
      >
        <aside className={`ws-prep-drawer${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={`选题袋：${shownBag.title}`}>
          <BagDrawerContent
            key={shownBag.id}
            bag={shownBag}
            hasModel={hasModel}
            extractOpen={extractOpen}
            onOpenExtract={() => setExtractOpen(true)}
            onClose={onClose}
            onPreviewImage={onPreviewImage}
          />
        </aside>
      </div>
      {extractOpen ? (
        <ExtractBriefDialog
          bag={shownBag}
          onClose={() => setExtractOpen(false)}
        />
      ) : null}
    </>
  )
}

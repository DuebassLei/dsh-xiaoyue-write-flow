import React from 'react'
import { SlidingTabs, useDialogClose } from './motion.jsx'
import { summarizeExtractedBrief } from './prep-model.js'
import { importPrepBriefFile, prepAct, toast } from './state.js'
import { PrepIcon } from './prep-shared.jsx'

const MAX_BRIEF_LIST_ITEMS = 20

const MAX_BRIEF_LIST_ITEM_LEN = 120

const MAX_RAW_BRIEF_CHARS = 20000

function parseListTokens(raw) {
  return String(raw ?? '')
    .split(/[\r\n,，]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

function offsetDateStr(days) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatBagDateLabel(dateStr) {
  if (!dateStr) return ''
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const target = new Date(y, m - 1, d)
  const diff = Math.round((target.getTime() - now.getTime()) / 86400000)
  const base = `${m} 月 ${d} 日`
  if (diff === 0) return `${base} · 今天`
  if (diff === 1) return `${base} · 明天`
  if (diff > 1 && diff <= 30) return `${base} · 还剩 ${diff} 天`
  if (diff < 0) return `${base} · 已过 ${Math.abs(diff)} 天`
  return `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`
}

export function CreateBagDialog({ initialTitle = '', noteIds = null, onCreated, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [type, setType] = React.useState('topic')
  const [title, setTitle] = React.useState(initialTitle)
  const [targetDate, setTargetDate] = React.useState('')
  const [partner, setPartner] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const dialogRef = React.useRef(null)
  const titleRef = React.useRef(null)
  const headingId = React.useId()

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    requestAnimationFrame(() => titleRef.current?.focus())
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  const submit = async event => {
    event.preventDefault()
    if (submitting) return
    const trimmed = title.trim()
    if (!trimmed) {
      toast('请填写选题方向标题', true)
      titleRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      const brief = type === 'sponsored' && partner.trim()
        ? { partner: partner.trim(), sellingPoints: '', mustInclude: [], taboo: [], rawText: '' }
        : undefined
      let res
      if (Array.isArray(noteIds) && noteIds.length > 0) {
        res = await prepAct('prep/notes/batch', {
          action: 'create-bag',
          noteIds,
          title: trimmed,
          type,
          targetDate: targetDate || null,
          ...(brief ? { brief } : {}),
          onlyFree: true,
        })
      } else {
        res = await prepAct('prep/bags', {
          title: trimmed,
          type,
          targetDate: targetDate || null,
          ...(brief ? { brief } : {}),
        })
      }
      if (res?.bag) {
        if (res.skippedIds?.length) {
          toast(`已建袋，跳过 ${res.skippedIds.length} 条已移动或不存在的纸条`)
        } else {
          toast(type === 'sponsored' ? '已新建商单袋' : '已新建选题袋')
        }
        onCreated?.(res.bag)
        onClose()
      } else if (res && Array.isArray(noteIds) && !res.bag) {
        toast('选中的纸条已归入其他袋子或不存在', true)
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const isSponsored = type === 'sponsored'
  const datePresets = React.useMemo(() => [
    { label: '3 天后', value: offsetDateStr(3) },
    { label: '7 天后', value: offsetDateStr(7) },
    { label: '14 天后', value: offsetDateStr(14) },
  ], [])
  const dateLabel = formatBagDateLabel(targetDate)

  return (
    <dialog
      ref={dialogRef}
      className={`ws-dialog ws-ccw ws-bag-dialog${closing ? ' is-closing' : ''}`}
      aria-labelledby={headingId}
      onCancel={e => { e.preventDefault(); if (!submitting) requestClose() }}
      onMouseDown={e => { if (e.target === e.currentTarget && !submitting) requestClose() }}
    >
      <form className="ws-ccw-form" onSubmit={submit}>
        <header className="ws-ccw-head">
          <div className="ws-ccw-head-main">
            <h2 id={headingId} className="ws-ccw-title">
              {noteIds?.length ? `合成新选题袋（${noteIds.length} 条纸条）` : '新建选题袋'}
            </h2>
            <SlidingTabs activeKey={type} className="ws-tabs ws-new-tabs" role="tablist" aria-label="袋子类型">
              <button type="button" role="tab" disabled={submitting} aria-selected={!isSponsored} className={!isSponsored ? 'is-on' : ''} onClick={() => setType('topic')}>
                普通选题
              </button>
              <button type="button" role="tab" disabled={submitting} aria-selected={isSponsored} className={isSponsored ? 'is-on' : ''} onClick={() => setType('sponsored')}>
                商单
              </button>
            </SlidingTabs>
          </div>
          <button type="button" className="ws-icon-btn ws-ccw-close" aria-label="关闭" disabled={submitting} onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </header>

        <div className="ws-ccw-step2">
          <div className="ws-bag-split">
            <div className="ws-bag-form-col">
              <section className="ws-ccw-group">
                <div className="ws-ccw-group-head">
                  <span>选题方向</span>
                  <em>DIRECTION</em>
                </div>
                <label className="ws-ccw-field">
                  <span className="ws-ccw-field-head">
                    <span>写一句方向或暂定标题</span>
                    <small className="ws-ccw-count">{title.trim().length} / 120</small>
                  </span>
                  <input
                    ref={titleRef}
                    className="ws-new-topic-input"
                    value={title}
                    maxLength={120}
                    required
                    disabled={submitting}
                    placeholder={isSponsored ? '例如：Cursor 2.0 重构实战：真实提效还是营销话术？' : '写一句方向或暂定标题…'}
                    onChange={e => setTitle(e.target.value)}
                  />
                </label>
              </section>

              {isSponsored ? (
                <section className="ws-ccw-group">
                  <div className="ws-ccw-group-head">
                    <span>合作方 / 产品名</span>
                    <em>PARTNER</em>
                  </div>
                  <label className="ws-ccw-field">
                    <span className="ws-ccw-field-head">
                      <span>选填 · 建袋后可贴甲方原文一键提炼要点卡</span>
                      <small className="ws-ccw-count">{partner.trim().length} / 60</small>
                    </span>
                    <input
                      value={partner}
                      maxLength={60}
                      disabled={submitting}
                      placeholder="例如：Cursor / 飞书 / 某产品"
                      onChange={e => setPartner(e.target.value)}
                    />
                  </label>
                </section>
              ) : null}

              <section className="ws-ccw-group">
                <div className="ws-ccw-group-head">
                  <span>目标交稿 / 发稿日（选填）</span>
                  {targetDate ? (
                    <button type="button" className="ws-wsw-add-btn" disabled={submitting} onClick={() => setTargetDate('')}>
                      清除日期
                    </button>
                  ) : (
                    <em>DEADLINE</em>
                  )}
                </div>
                <div className="ws-bag-date-row">
                  <input
                    type="date"
                    className="ws-bag-date-input"
                    aria-label="目标交稿或发稿日"
                    value={targetDate}
                    min="2000-01-01"
                    max="2100-12-31"
                    disabled={submitting}
                    onChange={e => setTargetDate(e.target.value)}
                  />
                  <div className="ws-bag-presets" role="group" aria-label="快捷日期">
                    {datePresets.map(preset => (
                      <button
                        key={preset.label}
                        type="button"
                        className={`ws-bag-preset${targetDate === preset.value ? ' is-on' : ''}`}
                        disabled={submitting}
                        onClick={() => setTargetDate(targetDate === preset.value ? '' : preset.value)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                {targetDate ? (
                  <p className="ws-bag-sched-hint">
                    <i aria-hidden="true" />
                    将在「排期」视图自动占位 · {dateLabel}
                  </p>
                ) : null}
              </section>
            </div>

            <aside className="ws-bag-stage" aria-label="选题袋封签预览">
              <div className="ws-ccw-stage-bar">
                <span className="ws-ccw-kicker">DOSSIER PREVIEW · 封签实景</span>
                <span className={`ws-bag-kind-pill${isSponsored ? ' is-sponsored' : ''}`}>
                  {isSponsored ? '商单袋' : '普通选题'}
                </span>
              </div>

              <div className="ws-bag-stage-center">
                <div className={`ws-bag-envelope${isSponsored ? ' is-sponsored' : ''}`}>
                  <div className="ws-bag-tab">
                    <span>{isSponsored ? '商单 · BRIEF' : '选题袋 · TOPIC'}</span>
                  </div>
                  <div className="ws-bag-sheet">
                    <div className="ws-bag-sheet-top">
                      <span className="ws-bag-serial">{isSponsored ? 'SPONSORED' : 'EDITORIAL'}</span>
                      {targetDate ? (
                        <span className="ws-bag-due-badge">● 排期占位</span>
                      ) : (
                        <span className="ws-bag-due-muted">未设截稿日</span>
                      )}
                    </div>
                    <h3 className={`ws-bag-sheet-title${title.trim() ? '' : ' is-empty'}`}>
                      {title.trim() || '写一句方向或暂定标题…'}
                    </h3>
                    {isSponsored ? (
                      <div className="ws-bag-partner-stamp">
                        <span>合作方</span>
                        <strong>{partner.trim() || '待补充合作方'}</strong>
                      </div>
                    ) : null}
                    <div className="ws-bag-sheet-foot">
                      <span>{noteIds?.length ? `收入 ${noteIds.length} 条纸条` : '0 条纸条 · 随时可丢素材'}</span>
                      <span>{dateLabel || '无固定日期'}</span>
                    </div>
                  </div>
                </div>
              </div>

              <p className="ws-ccw-stage-note">
                {isSponsored
                  ? '自带甲方要点卡（支持 PDF / Word / MD / TXT 一键提炼），成稿后自动对接商单防踩坑体检。'
                  : '随时可在袋内一键切换为商单；建袋后可直接往里丢纸条、截图与链接。'}
              </p>
            </aside>
          </div>

          <footer className="ws-ccw-foot">
            <div className="ws-ccw-foot-left">
              <span className="ws-ccw-foot-note">
                {noteIds?.length
                  ? `将把已选的 ${noteIds.length} 条自由纸条收进新选题袋`
                  : isSponsored
                    ? '建袋后自动打开抽屉，可直接补充甲方要点卡'
                    : '创建后自动打开选题袋抽屉'}
              </span>
            </div>
            <div className="ws-ccw-foot-right">
              <button type="button" className="ws-btn" disabled={submitting} onClick={requestClose}>取消</button>
              <button type="submit" className="ws-btn is-primary" disabled={submitting || !title.trim()}>
                {submitting ? '正在创建…' : noteIds?.length ? '合成并打开' : '创建并打开'}
              </button>
            </div>
          </footer>
        </div>
      </form>
    </dialog>
  )
}

export function ExtractBriefDialog({ bag, onApplied, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [rawText, setRawText] = React.useState(bag.brief?.rawText ?? '')
  const [importing, setImporting] = React.useState(false)
  const [importFeedback, setImportFeedback] = React.useState(null)
  const fileRef = React.useRef(null)
  const [extracting, setExtracting] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [preview, setPreview] = React.useState(null)
  const [applyDate, setApplyDate] = React.useState(true)
  const headingId = React.useId()
  const textareaRef = React.useRef(null)

  React.useEffect(() => {
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !importing && !extracting && !applying) {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose, importing, extracting, applying])

  const importBriefFile = async file => {
    if (!file || importing || extracting) return
    setImportFeedback(null)
    if (!/\.(pdf|docx|md|markdown|txt)$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
      setImportFeedback({ error: '请选择不超过 10 MB 的 PDF、Word（.docx）、Markdown（.md）或 TXT 文件。' })
      return
    }
    setImporting(true)
    try {
      const { text, warning } = await importPrepBriefFile(file)
      const combined = [rawText.trimEnd(), text].filter(Boolean).join('\n\n')
      if (combined.length > MAX_RAW_BRIEF_CHARS) {
        setImportFeedback({ error: '原文与导入内容合计超过 20,000 字。请缩短原文后再导入。' })
        return
      }
      setRawText(combined)
      setImportFeedback({ message: warning || `已导入 ${file.name}，核对原文后可开始提炼。` })
    } catch (err) {
      setImportFeedback({ error: err.message })
    } finally {
      setImporting(false)
    }
  }

  const importFile = event => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    void importBriefFile(file)
  }

  const onDropFile = event => {
    const file = event.dataTransfer?.files?.[0]
    if (!file) return
    event.preventDefault()
    void importBriefFile(file)
  }

  const runExtract = async event => {
    event?.preventDefault()
    if (importing || extracting) return
    const trimmed = rawText.trim()
    if (!trimmed) {
      toast('请先粘贴甲方聊天记录或 Brief 原文', true)
      return
    }
    setExtracting(true)
    try {
      const result = await prepAct('prep/ai/extract-brief', { rawText: trimmed.slice(0, MAX_RAW_BRIEF_CHARS) }, { refreshState: false })
      if (result) {
        setPreview(result)
        setApplyDate(Boolean(result.targetDate && !bag.articleId))
      }
    } finally {
      setExtracting(false)
    }
  }

  const confirmApply = async () => {
    if (!preview || applying) return
    setApplying(true)
    try {
      const patch = {
        id: bag.id,
        brief: {
          partner: preview.partner ?? '',
          sellingPoints: preview.sellingPoints ?? '',
          mustInclude: Array.isArray(preview.mustInclude) ? preview.mustInclude : [],
          taboo: Array.isArray(preview.taboo) ? preview.taboo : [],
          rawText: rawText.trim().slice(0, MAX_RAW_BRIEF_CHARS),
        },
      }
      if (applyDate && preview.targetDate && !bag.articleId) {
        patch.targetDate = preview.targetDate
      }
      const res = await prepAct('prep/bags/update', patch)
      if (res?.bag) {
        toast('已回填甲方要点卡')
        onApplied?.(res.bag)
        onClose()
      }
    } finally {
      setApplying(false)
    }
  }

  const summary = React.useMemo(() => summarizeExtractedBrief(preview), [preview])
  const isPreview = Boolean(preview)

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget && !importing && !extracting && !applying) requestClose() }}
    >
      <div
        className={`ws-dialog ws-prep-modal ws-prep-extract-modal${isPreview ? ' is-preview' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
      >
        <div className={`ws-ex-head${isPreview ? ' is-preview' : ''}`}>
          <div className="ws-ex-head-top">
            <div className="ws-ex-kicker-row">
              <span className="ws-ex-kicker">
                <PrepIcon name="spark" size={12} />
                {isPreview ? '合作方 / 产品' : '甲方要点提炼'}
              </span>
              <span className="ws-ex-steps" aria-hidden="true">
                <em className={!isPreview ? 'is-on' : ''}>01 原文</em>
                <i>/</i>
                <em className={isPreview ? 'is-on' : ''}>02 核对</em>
              </span>
            </div>
            <button
              type="button"
              className="ws-prep-icon-btn ws-ex-close"
              aria-label="关闭"
              disabled={importing || extracting || applying}
              onClick={requestClose}
            >
              <PrepIcon name="close" />
            </button>
          </div>
          {!isPreview ? (
            <div className="ws-ex-head-copy">
              <h2 id={headingId} className="ws-ex-title">贴甲方原文提炼</h2>
              <p className="ws-ex-sub">粘贴合作说明、群聊要点或导入 PDF / Word / Markdown / TXT，预览核对后再回填要点卡。</p>
            </div>
          ) : (
            <div className="ws-ex-hero-row">
              <h2 id={headingId} className={`ws-ex-partner${preview.partner ? '' : ' is-empty'}`}>
                {preview.partner || '未识别合作方'}
              </h2>
              {summary.parts.length ? (
                <p className="ws-ex-summary">{summary.parts.join(' · ')}</p>
              ) : null}
            </div>
          )}
        </div>

        {!isPreview ? (
          <form className="ws-ex-form" onSubmit={runExtract}>
            <div
              className="ws-ex-input-body"
              onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }}
              onDrop={onDropFile}
            >
              <label className="ws-ex-field">
                <span className="ws-ex-field-head">
                  <span>甲方原文</span>
                  <small className="ws-ex-count">
                    {rawText.length.toLocaleString()} / {MAX_RAW_BRIEF_CHARS.toLocaleString()} 字
                  </small>
                </span>
                <textarea
                  ref={textareaRef}
                  rows={10}
                  maxLength={MAX_RAW_BRIEF_CHARS}
                  value={rawText}
                  disabled={importing || extracting}
                  placeholder="直接粘贴甲方发来的合作说明、群聊要点、必带链接与禁用词…"
                  onChange={e => setRawText(e.target.value)}
                />
              </label>
              <div className="ws-ex-import-bar">
                <input ref={fileRef} type="file" accept=".pdf,.docx,.md,.markdown,.txt" hidden onChange={importFile} />
                <button
                  type="button"
                  className="ws-prep-btn is-ghost ws-ex-import-btn"
                  disabled={importing || extracting}
                  onClick={() => fileRef.current?.click()}
                >
                  <PrepIcon name="upload" size={14} />
                  <span>{importing ? '正在读取文件…' : '上传文件'}</span>
                </button>
                {importFeedback?.error ? (
                  <p className="ws-warn ws-ex-feedback" role="alert">{importFeedback.error}</p>
                ) : importFeedback?.message ? (
                  <p className="ws-small ws-muted ws-ex-feedback" role="status">{importFeedback.message}</p>
                ) : (
                  <span className="ws-small ws-muted ws-ex-feedback">支持 .pdf / .docx / .md / .txt，可拖入，不超过 10 MB</span>
                )}
              </div>
            </div>
            <div className="ws-ex-foot">
              <span className="ws-ex-foot-note">提炼后可先预览核对，再确认回填</span>
              <div className="ws-ex-foot-actions">
                <button type="button" className="ws-prep-btn is-ghost" disabled={importing || extracting} onClick={requestClose}>取消</button>
                <button type="submit" className="ws-prep-btn is-primary" disabled={importing || extracting || !rawText.trim()}>
                  {extracting ? '正在提炼要点…' : '✦ 开始提炼'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="ws-ex-preview">
            <div className="ws-ex-spread">
              <section className="ws-ex-col ws-ex-col-points" aria-label="核心卖点">
                <header className="ws-ex-col-head">
                  <h3>核心卖点</h3>
                  <span className="ws-ex-col-count">
                    {summary.points.length ? `${summary.points.length} 条` : '未提及'}
                  </span>
                </header>
                <div className="ws-ex-col-scroll">
                  {summary.points.length ? (
                    <ol className="ws-ex-points">
                      {summary.points.map((point, idx) => (
                        <li key={idx} className="ws-ex-point">
                          <span className="ws-ex-point-idx" aria-hidden="true">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="ws-ex-point-content">
                            {point.heading ? <strong className="ws-ex-point-title">{point.heading}</strong> : null}
                            <p className={`ws-ex-point-body${point.heading ? '' : ' is-plain'}`}>{point.body}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="ws-ex-empty">原文未提及核心卖点</p>
                  )}
                </div>
              </section>

              <div className="ws-ex-col ws-ex-col-guardrails">
                <section
                  className={`ws-ex-must-sec${summary.mustInclude.length === 0 ? ' is-empty' : ''}`}
                  aria-label="必带信息"
                >
                  <header className="ws-ex-col-head">
                    <h3>必带信息</h3>
                    <span className="ws-ex-col-count">
                      {summary.mustInclude.length ? `${summary.mustInclude.length} 项` : '未提及'}
                    </span>
                  </header>
                  {summary.mustInclude.length ? (
                    <div className="ws-ex-col-scroll">
                      <ul className="ws-ex-must-list">
                        {summary.mustInclude.map((item, idx) => (
                          <li key={idx} className="ws-ex-must-item">
                            <span className="ws-ex-must-mark" aria-hidden="true">
                              <PrepIcon name="check" size={12} />
                            </span>
                            <span className="ws-ex-must-text">{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="ws-ex-empty is-compact">原文未提及必带信息</p>
                  )}
                </section>

                <section
                  className={`ws-ex-taboo-sec${summary.taboo.length === 0 ? ' is-empty' : ''}${summary.mustInclude.length === 0 && summary.taboo.length > 0 ? ' is-expanded' : ''}`}
                  aria-label="禁忌红线"
                >
                  <header className={`ws-ex-col-head${summary.taboo.length ? ' is-taboo' : ''}`}>
                    <h3>
                      {summary.taboo.length ? <i className="ws-ex-taboo-dot" aria-hidden="true" /> : null}
                      禁忌红线
                    </h3>
                    <span className="ws-ex-col-count">
                      {summary.taboo.length ? `${summary.taboo.length} 条` : '未提及'}
                    </span>
                  </header>
                  {summary.taboo.length ? (
                    <div className="ws-ex-col-scroll">
                      <ul className="ws-ex-taboo-list">
                        {summary.taboo.map((item, idx) => (
                          <li key={idx} className="ws-ex-taboo-item">
                            <span className="ws-ex-taboo-mark" aria-hidden="true">—</span>
                            <span className="ws-ex-taboo-text">{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              </div>
            </div>

            {preview.targetDate ? (
              <label className={`ws-ex-date-bar${bag.articleId ? ' is-disabled' : ''}`}>
                <input
                  type="checkbox"
                  checked={applyDate}
                  disabled={Boolean(bag.articleId)}
                  onChange={e => setApplyDate(e.target.checked)}
                />
                <PrepIcon name="calendar" size={14} />
                <span>
                  同步更新目标日期为 <b>{preview.targetDate}</b>
                  {bag.articleId ? <em className="ws-muted">（已成稿袋子请去排期修改文章排期）</em> : null}
                </span>
              </label>
            ) : null}

            <div className="ws-ex-foot">
              <button
                type="button"
                className="ws-prep-btn is-ghost ws-ex-back-btn"
                disabled={applying}
                onClick={() => setPreview(null)}
              >
                <span className="ws-ex-back-icon" aria-hidden="true">
                  <PrepIcon name="arrow" size={14} />
                </span>
                <span>返回修改原文</span>
              </button>
              <div className="ws-ex-foot-actions">
                <button type="button" className="ws-prep-btn is-ghost" disabled={applying} onClick={requestClose}>取消</button>
                <button type="button" className="ws-prep-btn is-primary" disabled={applying} onClick={confirmApply}>
                  {applying ? '正在回填…' : '确认回填要点卡'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function ClusterNotesDialog({ notes, onCreated, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [loading, setLoading] = React.useState(true)
  const [clusters, setClusters] = React.useState([])
  const [error, setError] = React.useState('')
  const [creating, setCreating] = React.useState(false)
  const headingId = React.useId()

  const noteById = React.useMemo(() => new Map((notes ?? []).map(n => [n.id, n])), [notes])

  React.useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    prepAct('prep/ai/cluster-notes', {}, { refreshState: false, quiet: true })
      .then(res => {
        if (!active) return
        if (!res) {
          setError('聚拢选题角度失败，请检查模型配置后重试。')
          setClusters([])
          return
        }
        const list = Array.isArray(res.clusters) ? res.clusters : []
        setClusters(list.map((c, idx) => ({
          key: idx,
          selected: true,
          title: c.title,
          angle: c.angle,
          noteIds: c.noteIds,
        })))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !creating) {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose, creating])

  const selectedClusters = clusters.filter(c => c.selected && c.title.trim())

  const confirmCreate = async () => {
    if (!selectedClusters.length || creating) return
    setCreating(true)
    let createdCount = 0
    let skippedCount = 0
    let lastBagId = null
    try {
      for (const item of selectedClusters) {
        const res = await prepAct('prep/notes/batch', {
          action: 'create-bag',
          noteIds: item.noteIds,
          title: item.title.trim(),
          type: 'topic',
          onlyFree: true,
        })
        if (res?.bag) {
          createdCount += 1
          lastBagId = res.bag.id
        }
        if (res?.skippedIds?.length) {
          skippedCount += res.skippedIds.length
        }
      }
      if (createdCount > 0) {
        toast(skippedCount > 0
          ? `已生成 ${createdCount} 个选题袋（跳过 ${skippedCount} 条已移动或已删除的纸条）`
          : `已生成 ${createdCount} 个选题袋`)
        onCreated?.(lastBagId)
        onClose()
      } else {
        toast('选中的纸条已均归入其他袋子或不存在，未生成新袋', true)
        onClose()
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget && !creating) requestClose() }}
    >
      <div className="ws-dialog ws-prep-modal ws-prep-cluster-modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <div className="ws-dialog-head">
          <div>
            <h2 id={headingId} className="ws-dialog-title">✦ 理出可写角度</h2>
            <p className="ws-muted ws-small">仅给出聚类建议，勾选确认后才会把对应自由纸条收进新选题袋。</p>
          </div>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭" disabled={creating} onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </div>

        {loading ? (
          <div className="ws-prep-cluster-state">
            <span className="ws-shimmer">正在翻看你的自由纸条，寻找可写角度…</span>
          </div>
        ) : error ? (
          <div className="ws-prep-cluster-state">
            <p className="ws-warn">{error}</p>
          </div>
        ) : clusters.length === 0 ? (
          <div className="ws-prep-cluster-state">
            <p className="ws-muted">暂未聚拢出明显相关的选题组合，可以再攒几条纸条试试。</p>
          </div>
        ) : (
          <div className="ws-prep-cluster-list">
            {clusters.map((cluster, idx) => (
              <div key={cluster.key} className={`ws-prep-cluster-card${cluster.selected ? ' is-selected' : ''}`}>
                <div className="ws-prep-cluster-head">
                  <input
                    type="checkbox"
                    aria-label={`选择建议 ${idx + 1}`}
                    checked={cluster.selected}
                    disabled={creating}
                    onChange={e => setClusters(prev => prev.map(item =>
                      item.key === cluster.key ? { ...item, selected: e.target.checked } : item))}
                  />
                  <input
                    className="ws-prep-cluster-title"
                    value={cluster.title}
                    maxLength={120}
                    disabled={creating}
                    aria-label="建议选题标题"
                    onChange={e => setClusters(prev => prev.map(item =>
                      item.key === cluster.key ? { ...item, title: e.target.value } : item))}
                  />
                  <span className="ws-prep-cluster-count">{cluster.noteIds.length} 条纸条</span>
                </div>
                {cluster.angle ? <p className="ws-prep-cluster-angle">{cluster.angle}</p> : null}
                <ul className="ws-prep-cluster-notes">
                  {cluster.noteIds.map(id => {
                    const n = noteById.get(id)
                    if (!n) return null
                    const label = n.kind === 'image' ? `[截图] ${n.text || n.image?.name || '图片'}` : n.text
                    return <li key={id}>{label}</li>
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="ws-dialog-foot">
          <button type="button" className="ws-prep-btn is-ghost" disabled={creating} onClick={requestClose}>关闭</button>
          {clusters.length > 0 ? (
            <button
              type="button"
              className="ws-prep-btn is-primary"
              disabled={creating || selectedClusters.length === 0}
              onClick={confirmCreate}
            >
              {creating ? '正在建袋…' : `确认生成选题袋（${selectedClusters.length} 个）`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function BriefTokenField({ label, placeholder, items, onChange, tone = 'normal', disabled = false }) {
  const [draft, setDraft] = React.useState('')

  const commitTokens = raw => {
    const tokens = parseListTokens(raw)
    if (!tokens.length) return
    const next = [...items]
    for (const token of tokens) {
      if (next.length >= MAX_BRIEF_LIST_ITEMS) {
        toast(`${label}最多只能填写 ${MAX_BRIEF_LIST_ITEMS} 条`, true)
        break
      }
      const trimmed = token.slice(0, MAX_BRIEF_LIST_ITEM_LEN)
      if (!next.includes(trimmed)) next.push(trimmed)
    }
    setDraft('')
    onChange(next)
  }

  const removeAt = index => {
    onChange(items.filter((_, i) => i !== index))
  }

  return (
    <div className="ws-prep-token-field">
      <span className="ws-prep-token-label">
        {label}
        <small className="ws-muted">{items.length}/{MAX_BRIEF_LIST_ITEMS}</small>
      </span>
      <div className={`ws-prep-token-box${tone === 'taboo' ? ' is-taboo' : ''}`}>
        {items.map((item, idx) => (
          <span key={`${item}-${idx}`} className={`ws-prep-brief-pill${tone === 'taboo' ? ' is-taboo' : ''}`}>
            <span>{item}</span>
            <button
              type="button"
              aria-label={`移除${item}`}
              disabled={disabled}
              onClick={() => removeAt(idx)}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          disabled={disabled || items.length >= MAX_BRIEF_LIST_ITEMS}
          maxLength={MAX_BRIEF_LIST_ITEM_LEN}
          placeholder={items.length >= MAX_BRIEF_LIST_ITEMS ? '已达条数上限' : placeholder}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
              e.preventDefault()
              commitTokens(draft)
            } else if (e.key === 'Backspace' && !draft && items.length > 0) {
              removeAt(items.length - 1)
            }
          }}
          onBlur={() => { if (draft.trim()) commitTokens(draft) }}
          onPaste={e => {
            const pasted = e.clipboardData?.getData('text') || ''
            if (/[\r\n,，]/.test(pasted)) {
              e.preventDefault()
              commitTokens(draft ? `${draft}\n${pasted}` : pasted)
            }
          }}
        />
      </div>
    </div>
  )
}

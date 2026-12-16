import React from 'react'
import { cleanImportedMarkdown, plainOf, splitMarkdown } from '../src/article.js'
import { countMarkdownImages, feishuImageUrls } from '../src/markdown-images.js'
import { AnimatedNumber } from './motion.jsx'

export function MarkdownImportFields({ Icon, value, onChange, locked, reading, onReadingChange, studio = false }) {
  const [dragging, setDragging] = React.useState(false)
  const [fileName, setFileName] = React.useState('')
  const [fileError, setFileError] = React.useState('')
  const fileInput = React.useRef(null)
  const inputId = React.useId()
  const disabled = locked || reading
  const readFiles = async files => {
    if (disabled || !files.length) return
    if (files.length !== 1 || !/\.(md|markdown)$/i.test(files[0].name)) {
      setFileError('请选择一个 .md 或 .markdown 文件。')
      return
    }
    const file = files[0]
    if (file.size >= 2_000_000) {
      setFileError('文件过大，请拆成较小的 Markdown 文件后再导入。')
      return
    }
    setFileError('')
    onReadingChange(true)
    try {
      const text = await file.text()
      if (!text.trim()) {
        setFileError('这个 Markdown 文件没有内容。')
        return
      }
      onChange(cleanImportedMarkdown(text))
      setFileName(file.name)
    } catch {
      setFileError('读取文件失败，请重新选择。')
    } finally {
      onReadingChange(false)
    }
  }
  const dragOver = event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    if (!disabled) setDragging(true)
  }
  const drop = event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDragging(false)
    void readFiles(event.dataTransfer.files)
  }
  const preview = React.useMemo(() => {
    if (!value.trim()) return null
    const { title, blocks } = splitMarkdown(value)
    const plains = blocks.map(plainOf).map(s => s.trim()).filter(Boolean)
    const chars = Array.from(plains.join('').replace(/\s/g, '')).length
    return {
      title,
      blocks: blocks.length,
      excerpt: plains[0] || '',
      chars,
      readMins: Math.max(1, Math.round(chars / 400)),
      images: countMarkdownImages(blocks),
      transfers: feishuImageUrls(blocks.map(text => ({ text }))).length,
    }
  }, [value])

  if (studio) {
    return (
      <div className="ws-new-split">
        <div
          className={`ws-new-editor-col${dragging ? ' is-dragging' : ''}`}
          onDragOver={dragOver}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
          onDrop={drop}
        >
          <div className="ws-ccw-group-head">
            <label htmlFor={`${inputId}-markdown`}>文章 Markdown</label>
            <div className="ws-new-inline-ops">
              {value ? (
                <button
                  type="button"
                  className="ws-wsw-add-btn"
                  disabled={disabled}
                  onClick={() => { onChange(''); setFileName(''); setFileError('') }}
                >
                  清空
                </button>
              ) : null}
              <button
                type="button"
                className="ws-new-upload-btn"
                disabled={disabled}
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="upload" size={13} />
                <span>{reading ? '正在读取…' : fileName ? '更换文件' : '选择 .md 文件'}</span>
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".md,.markdown"
                hidden
                onChange={event => {
                  void readFiles(event.target.files)
                  event.target.value = ''
                }}
              />
            </div>
          </div>

          <div className={`ws-new-md-shell${dragging ? ' is-dragging' : ''}`}>
            <textarea
              id={`${inputId}-markdown`}
              className="ws-new-md-textarea"
              required
              readOnly={disabled}
              rows={11}
              value={value}
              placeholder={'粘贴 Markdown 正文，或直接把 .md 文件拖到这里…\n\n支持 # 一级标题、正文段落、图片、横滑图集与飞书外链图片自动转存。'}
              onChange={event => onChange(event.target.value)}
            />
            {dragging ? (
              <div className="ws-new-drop-overlay" aria-hidden="true">
                <span>松手载入 .md 文件</span>
              </div>
            ) : null}
          </div>

          {fileName ? (
            <div className="ws-new-file-pill" title={fileName}>
              <Icon name="doc" size={13} />
              <span>已载入 {fileName}</span>
            </div>
          ) : null}
          {fileError ? <p className="ws-ccw-callout is-warn" role="alert">{fileError}</p> : null}
        </div>

        <aside className="ws-new-dossier" aria-label="导入预检">
          <div className="ws-ccw-stage-bar">
            <span className="ws-ccw-kicker">INTAKE DOSSIER · 导入预检</span>
            <span className={`ws-gal-status-pill${preview ? ' is-ready' : ''}`}>
              <i aria-hidden="true" />
              {preview ? '可放上稿面' : '待载入'}
            </span>
          </div>

          {preview ? (
            <>
              <div className="ws-new-card">
                <span className="ws-new-card-eyebrow">DETECTED TITLE · 识别标题</span>
                <h3 className={`ws-new-card-title${preview.title ? '' : ' is-empty'}`}>
                  {preview.title || '未识别到一级标题（导入后可补充）'}
                </h3>
                {preview.excerpt ? (
                  <p className="ws-new-card-excerpt">{preview.excerpt}</p>
                ) : null}
              </div>

              <dl className="ws-new-metrics">
                <div>
                  <dt>估算字数</dt>
                  <dd><AnimatedNumber value={preview.chars} format={v => Math.round(v).toLocaleString('zh-CN')} /></dd>
                </div>
                <div>
                  <dt>预计阅读</dt>
                  <dd>{preview.readMins}<small> 分钟</small></dd>
                </div>
                <div>
                  <dt>正文图片</dt>
                  <dd><AnimatedNumber value={preview.images} /></dd>
                </div>
              </dl>

              <div className={`ws-new-transfer${preview.transfers ? ' is-pending' : ''}`}>
                <Icon name={preview.transfers ? 'upload' : 'check'} size={14} />
                <span>
                  {preview.transfers
                    ? `${preview.transfers} 张飞书图片将在导入后后台自动转存`
                    : `共 ${preview.blocks} 个内容块，无待转存飞书图片，可直接放上稿面`}
                </span>
              </div>
            </>
          ) : (
            <div className="ws-new-empty-card">
              <span className="ws-ccw-placeholder-mark">MANUSCRIPT SPECIMEN · .MD</span>
              <strong>载入 Markdown 后即时预检</strong>
              <small>自动识别一级标题、估算字数与阅读时长、统计正文图片并检测飞书外链转存。</small>
            </div>
          )}

          <p className="ws-ccw-stage-note">
            放上稿面后会自动拆分段落，支持逐段改稿、AI 质检与一键排版。
          </p>
        </aside>
      </div>
    )
  }

  return (
    <div className="ws-import-workbench">
      <div className={`ws-import-source ${dragging ? 'is-dragging' : ''}`} onDragOver={dragOver}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }} onDrop={drop}>
        <div className="ws-import-source-head">
          <label htmlFor={`${inputId}-markdown`}>文章 Markdown</label>
          <button type="button" className="ws-btn" disabled={disabled} onClick={() => fileInput.current?.click()}>
            <Icon name="upload" />{reading ? '正在读取…' : fileName ? '更换文件' : '选择文件'}
          </button>
          <input ref={fileInput} type="file" accept=".md,.markdown" hidden onChange={event => {
            void readFiles(event.target.files)
            event.target.value = ''
          }} />
        </div>
        <textarea id={`${inputId}-markdown`} required readOnly={disabled} rows={preview ? 12 : 8} value={value}
          placeholder="粘贴 Markdown，或把 .md 文件拖到这里" onChange={event => onChange(event.target.value)} />
        {fileName ? <p className="ws-import-file-name" title={fileName}>已载入 {fileName}</p> : null}
        {fileError ? <p className="ws-warn" role="alert">{fileError}</p> : null}
      </div>
      <aside className="ws-import-summary" aria-label="导入预检">
        <h3><Icon name="doc" />导入预检</h3>
        {preview ? <>
          <div className="ws-import-title"><span>识别到的标题</span><strong>{preview.title || '未识别到一级标题'}</strong></div>
          <dl className="ws-import-metrics">
            <div><dt>估算字数</dt><dd><AnimatedNumber value={preview.chars} format={v => Math.round(v).toLocaleString('zh-CN')} /></dd></div>
            <div><dt>正文图片</dt><dd><AnimatedNumber value={preview.images} /></dd></div>
          </dl>
          <p className="ws-import-transfer"><Icon name="upload" />{preview.transfers
            ? `${preview.transfers} 张飞书图片将在导入后后台转存`
            : '没有需要转存的飞书图片'}</p>
        </> : <p className="ws-muted">载入 Markdown 后，在这里查看标题、字数和图片。</p>}
      </aside>
    </div>
  )
}

// 公众号视频装裱卡：稿纸内实时展示 + 一键复制富文本 + 画廊舞台式可视化配置弹窗。
import React from 'react'
import {
  formatVideoCardMarkdown,
  isVideoCardText,
  normalizeVideoCard,
  parseVideoCardBlock,
  renderVideoCardHtml,
  sanitizePosterUrl,
  VIDEO_CARD_STYLES,
} from '../src/video-card.js'
import { useDialogClose } from './motion.jsx'
import { copyRichText } from './state.js'

export { isVideoCardText, parseVideoCardBlock }

function themeOf(layoutStyle, palette) {
  return {
    st: layoutStyle || 'std',
    main: palette?.main || '#C9643E',
    soft: palette?.soft || '#FCF6F2',
    tint: palette?.tint || '#F7E3D5',
    line: palette?.line || '#DAB196',
    mark: palette?.mark || '#FCE7A6',
  }
}

// 仅在弹窗内展示。固定同一幅样片，方便对比不同装裱。
const sampleSlotHtml = `<section class="ws-video-scene" aria-hidden="true">
  <svg viewBox="0 0 800 450" xmlns="http://www.w3.org/2000/svg">
    <circle cx="574" cy="154" r="46" fill="#fff6cf"/>
    <path fill="#c98778" d="M0 152L115 134 153 142 244 99 283 120 312 124 353 151 396 167 424 158 460 172 517 181 598 197 800 124V270H0Z"/>
    <path fill="#976774" d="M0 118L74 139 128 179 208 154 254 166 275 162 374 205 490 221 595 214 646 179 675 174 753 128 800 140V270H0Z"/>
    <path fill="#60566b" d="M0 134L78 155 143 195 184 192 255 217 328 230 356 243 535 253 607 229 651 224 708 190 800 175V283H0Z"/>
    <path fill="#35445b" d="M0 170L69 201 127 211 149 226 210 241 231 255 307 268 416 275 538 269 635 246 689 242 800 201V283H0Z"/>
    <path fill="#ffdfa3" opacity=".84" d="M533 284h77l-49 4 36 3-57 3 40 3-26 2 52 3-72 4 62 3-42 5 42 5-56 4 47 3-31 3 52 5-76 4 57 4-36 4 45 3-65 5 60 7-48 2 47 5-24 4 64 7-112 4 63-5-42-6 31-5-52-5 44-5-56-4 57-6-31-5 19-5-45-3 50-6-39-6 31-5-34-4 47-5-28-7 19-6-43-4 40-4Z"/>
    <path fill="#172d40" d="M0 212L31 223 86 266 138 278 191 306 273 326 342 335 202 341 0 336ZM800 249L766 261 731 286 657 299 800 304Z"/>
    <path fill="#102331" d="M0 298L120 361 175 370 249 399 350 417 415 450H0ZM800 314L768 330 745 356 684 367 637 397 542 413 498 450H800Z"/>
    <g stroke="#453849" fill="none" stroke-width="2.5" stroke-linecap="round">
      <path d="M455 91q11 0 15 8 3-10 14-13M494 69q6 0 10 5 3-6 9-7M420 77q7 0 10 6 3-6 9-7"/>
    </g>
    <circle cx="400" cy="225" r="39" fill="#0a1728" fill-opacity=".42" stroke="#ffffff99" stroke-width="2"/>
    <path fill="white" d="M391 209L416 225 391 241Z"/>
  </svg>
</section>`

function StyleSwatchThumb({ styleId, accent }) {
  if (styleId === 'ticket') {
    return (
      <svg className="ws-video-mini is-ticket" viewBox="0 0 68 42" aria-hidden="true">
        <circle cx="8" cy="5" r="1.7" fill={accent} />
        <path d="M4 3a2 2 0 0 0 0 4ZM12 3a2 2 0 0 1 0 4Z" fill="#59617D" />
        <path d="M46 5H63M5 37H24M56 37H63" stroke="#59617D" strokeWidth="1.5" />
        <rect x="4" y="9" width="60" height="23" rx="2" fill="#BBC4DE" />
        <path d="M5 32L22 18 36 28 45 22 63 32Z" fill="#8895BC" />
        <circle cx="49" cy="15" r="3" fill="white" />
      </svg>
    )
  }
  if (styleId === 'classic') {
    return (
      <svg className="ws-video-mini" viewBox="0 0 68 42" aria-hidden="true">
        <rect width="68" height="42" rx="4" fill="#16332D" />
        <path d="M5 7a3 3 0 0 1 6 0Z" fill={accent} stroke="#E4C593" />
        <path d="M14 6h10M42 6h21M54 37h9" stroke="#E4C593" />
        <rect x="4" y="10" width="60" height="22" rx="1" fill="#466057" stroke="#C8AC7D" />
        <path d="M5 31L21 17 38 27 47 21 63 31Z" fill="#8EA39B" />
        <circle cx="49" cy="16" r="3" fill="#F1D8AE" />
        <path d="M5 37h23" stroke="#FBF5E8" strokeWidth="2" />
      </svg>
    )
  }
  const dark = ['monitor', 'reel', 'blueprint'].includes(styleId)
  const pen = dark ? '#e6edf7' : '#383935'
  return (
    <svg className={`ws-video-mini is-${styleId}`} viewBox="0 0 68 42" aria-hidden="true">
      <rect x="4" y="10" width="60" height="22" rx={styleId === 'ink' ? 0 : 2} fill={dark ? '#ffffff19' : '#40485812'} />
      <path d="M4 31L19 18 34 27 44 21 64 32H4Z" fill={pen} opacity=".21" />
      <circle cx="51" cy="17" r="3" fill={styleId === 'ink' ? accent : pen} opacity=".72" />
      <path stroke={pen} strokeWidth="2" d="M5 37H27M54 37H63" />
      {styleId === 'field' ? <rect x="4" y="2" width="60" height="7" rx="2" fill="#232321" /> : null}
      <path stroke={accent} strokeWidth="3" d="M5 6H12" />
      <path stroke={pen} strokeWidth="1.5" d="M15 6H27" />
      {styleId === 'monitor' && <path stroke="#56cc7c" strokeWidth="3" d="M57 6H63" />}
      {['reel', 'monitor', 'field', 'blueprint'].includes(styleId) &&
        <path stroke={styleId === 'field' ? '#fff' : pen} strokeWidth="4" strokeDasharray="1.5 2" d={styleId === 'blueprint' ? 'M30 6H64' : 'M32 6H49'} />}
    </svg>
  )
}

export function VideoCardBlock({ text, layoutStyle, palette, onEdit }) {
  const card = React.useMemo(() => parseVideoCardBlock(text), [text])
  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const html = React.useMemo(() => (card ? renderVideoCardHtml(card, theme) : ''), [card, theme])
  if (!card) return null
  const styleMeta = VIDEO_CARD_STYLES.find(item => item.id === card.style) ?? VIDEO_CARD_STYLES[0]
  return (
    <div className="ws-paper-video">
      <div className="ws-paper-video-bar">
        <span className="ws-tag">视频装裱 · {styleMeta.name}</span>
        <div className="ws-paper-video-actions">
          <button
            type="button"
            className="ws-link"
            onClick={event => {
              event.stopPropagation()
              void copyRichText(html, '已复制视频装裱卡，贴进公众号后删掉框内提示行，点顶部「视频」插入即可')
            }}
          >
            复制装裱卡
          </button>
          {onEdit ? (
            <button
              type="button"
              className="ws-link"
              onClick={event => {
                event.stopPropagation()
                onEdit()
              }}
            >
              编辑装裱
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={`ws-paper-video-stage${['dark', 'noir'].includes(layoutStyle) ? ' is-dark' : ''}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}

const columnTitle = '小钥'

export function VideoCardInsert({ card, layoutStyle, palette, onInsert, onClose, onUpload, Icon }) {
  const fileInput = React.useRef(null)
  const heading = React.useId()
  const existing = React.useMemo(() => parseVideoCardBlock(card.selection), [card.selection])
  const titleId = React.useId()
  const selectedTitle = card.selection?.includes('\n') ? '' : card.selection?.trim()
  const initialTitle = existing?.title ?? (selectedTitle || columnTitle)
  const [previousTitle, setPreviousTitle] = React.useState(null)

  const [style, setStyle] = React.useState(existing?.style ?? 'cinema')
  const [index, setIndex] = React.useState(existing ? existing.index : 'CASE 01')
  const [title, setTitle] = React.useState(initialTitle)
  const [model, setModel] = React.useState(existing ? existing.model : '1080P · 60FPS')
  const [duration, setDuration] = React.useState(existing ? existing.duration : '00:30')
  const [spec, setSpec] = React.useState(existing ? existing.spec : 'REC.709')
  const [note, setNote] = React.useState(existing ? existing.note : '')
  const [poster, setPoster] = React.useState(existing ? existing.poster : '')
  const [file, setFile] = React.useState(null)
  const [localPreview, setLocalPreview] = React.useState('')
  const [uploading, setUploading] = React.useState(false)
  const [error, setError] = React.useState('')
  const [previewMode, setPreviewMode] = React.useState('sample')
  const [stagePaper, setStagePaper] = React.useState(['dark', 'noir'].includes(layoutStyle) ? 'dark' : 'light')
  const [dragOver, setDragOver] = React.useState(false)

  const { closing, requestClose } = useDialogClose(onClose)
  const close = () => { if (!uploading) requestClose() }

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [uploading])

  React.useEffect(() => {
    if (!file) { setLocalPreview(''); return }
    const url = URL.createObjectURL(file)
    setLocalPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const posterInvalid = Boolean(!file && poster.trim() && !sanitizePosterUrl(poster))
  const hasRealPoster = Boolean(localPreview || (!posterInvalid && poster.trim()))

  const draftSpec = React.useMemo(() => normalizeVideoCard({
    style,
    index,
    title,
    model,
    duration,
    spec,
    note,
    poster: localPreview ? '' : poster,
  }), [style, index, title, model, duration, spec, note, poster, localPreview])

  const current = VIDEO_CARD_STYLES.find(item => item.id === style)
  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const stageTheme = React.useMemo(
    () => themeOf(stagePaper === 'dark' ? 'dark' : (['dark', 'noir'].includes(layoutStyle) ? 'std' : layoutStyle), palette),
    [stagePaper, layoutStyle, palette],
  )
  const stageHtml = React.useMemo(() => {
    // 本地对象地址只用于预览，导出仍要求上传后的 HTTP(S) 地址。
    const previewSlotHtml = localPreview
      ? `<img src="${localPreview}" style="display:block;width:100%;height:auto;"/>`
      : previewMode === 'sample' ? sampleSlotHtml : ''
    return renderVideoCardHtml(draftSpec, stageTheme, { previewSlotHtml })
  }, [draftSpec, stageTheme, localPreview, previewMode])
  // 复制给公众号的富文本永远使用真实文章皮肤与安全空槽（绝不混入模拟成片占位）
  const exportHtml = React.useMemo(() => renderVideoCardHtml(draftSpec, theme), [draftSpec, theme])

  const chooseFile = next => {
    if (!next) return
    if (next.size > 10 * 1024 * 1024) { setError('封面预览图不能超过 10 MB。'); return }
    setFile(next)
    setError('')
  }

  const submit = async event => {
    event.preventDefault()
    if (uploading) return
    setError('')
    try {
      let nextPoster = poster.trim()
      if (file) {
        setUploading(true)
        nextPoster = await onUpload(file)
        setPoster(nextPoster)
        setFile(null)
      }
      if (nextPoster && !sanitizePosterUrl(nextPoster)) {
        throw new Error('封面地址需要是有效的 HTTP 或 HTTPS 链接。')
      }
      await onInsert(formatVideoCardMarkdown({
        style,
        index,
        title,
        model,
        duration,
        spec,
        note,
        poster: nextPoster,
      }))
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        className="ws-dialog ws-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
      >
        <form className="ws-video-dialog-form" onSubmit={submit}>
          <div className="ws-dialog-head ws-video-head">
            <div className="ws-video-head-row">
              <h2 id={heading} className="ws-dialog-title">{existing ? '编辑视频装裱' : '视频装裱'}</h2>
              <span className="ws-video-theme-pill">
                <span className="ws-video-theme-dot" style={{ background: theme.main }} aria-hidden="true" />
                跟随文章主题色
              </span>
            </div>
            <button type="button" className="ws-icon-btn" aria-label="关闭" disabled={uploading} onClick={close}>
              <Icon name="close" />
            </button>
          </div>

          <div className="ws-video-workbench">
            <div className="ws-video-library">
              <div className="ws-video-library-head">装裱风格 <span>{String(VIDEO_CARD_STYLES.length).padStart(2, '0')}</span></div>
              <div className="ws-video-swatches" role="radiogroup" aria-label="视频装裱样式">
                {VIDEO_CARD_STYLES.map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={style === item.id}
                    tabIndex={style === item.id ? 0 : -1}
                    className="ws-video-swatch"
                    title={item.desc}
                    disabled={uploading}
                    onClick={() => setStyle(item.id)}
                    onKeyDown={event => {
                      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
                      if (!step) return
                      event.preventDefault()
                      const count = VIDEO_CARD_STYLES.length
                      const next = (i + step + count) % count
                      setStyle(VIDEO_CARD_STYLES[next].id)
                      event.currentTarget.parentElement.children[next].focus()
                    }}
                  >
                    <StyleSwatchThumb styleId={item.id} accent={theme.main} />
                    <span className="ws-video-swatch-meta">
                      {item.name}
                      <span>{item.en}</span>
                    </span>
                    {style === item.id && <span className="ws-video-check" aria-hidden="true">✓</span>}
                  </button>
                ))}
              </div>
            </div>
            <aside className="ws-video-stage-col" aria-label="装裱实时预览舞台">
              <div className="ws-video-stage-bar">
                <span className="ws-video-stage-label">实时预览</span>
                <div className="ws-video-stage-toggles">
                  {!hasRealPoster ? (
                    <div className="ws-video-seg" role="group" aria-label="预览画面模式">
                      <button
                        type="button"
                        aria-pressed={previewMode === 'empty'}
                        className={previewMode === 'empty' ? 'is-on' : ''}
                        onClick={() => setPreviewMode('empty')}
                      >
                        空视频槽
                      </button>
                      <button
                        type="button"
                        aria-pressed={previewMode === 'sample'}
                        className={previewMode === 'sample' ? 'is-on' : ''}
                        onClick={() => setPreviewMode('sample')}
                      >
                        模拟成片
                      </button>
                    </div>
                  ) : null}
                  <div className="ws-video-seg" role="group" aria-label="文章纸面明暗">
                    <button
                      type="button"
                      aria-pressed={stagePaper === 'light'}
                      className={stagePaper === 'light' ? 'is-on' : ''}
                      onClick={() => setStagePaper('light')}
                    >
                      浅纸
                    </button>
                    <button
                      type="button"
                      aria-pressed={stagePaper === 'dark'}
                      className={stagePaper === 'dark' ? 'is-on' : ''}
                      onClick={() => setStagePaper('dark')}
                    >
                      暗夜
                    </button>
                  </div>
                </div>
              </div>

              <div className="ws-video-stage-center">
                <div className={`ws-video-paper-strip${stagePaper === 'dark' ? ' is-dark' : ''}`}>
                  <div
                    key={`${style}-${stagePaper}`}
                    className="ws-video-live-card ws-view-enter"
                    dangerouslySetInnerHTML={{ __html: stageHtml }}
                  />
                </div>
              </div>

              <div className="ws-video-stage-bottom">
                <div aria-live="polite"><strong>{current.name}</strong><span>{current.tag}</span></div>
                <p>{file ? '插入时会上传封面图。' : hasRealPoster ? '封面图会随装裱卡一起复制。' : '粘贴到公众号后，删除提示行，点顶部「视频」插入原片。'}</p>
              </div>
            </aside>

            {/* 右侧：极简参数检视栏 */}
            <div className="ws-video-inspector">
              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>标题与说明</span>
                  <span className="ws-video-group-en">COPY</span>
                </div>
                <div className="ws-video-field">
                  <div className="ws-video-field-label">
                    <label htmlFor={titleId}>视频标题</label>
                    {title !== columnTitle || previousTitle !== null ? (
                      <button
                        type="button"
                        className="ws-link ws-video-title-action"
                        disabled={uploading}
                        onClick={() => {
                          if (title === columnTitle) {
                            setTitle(previousTitle)
                            setPreviousTitle(null)
                          } else {
                            setPreviousTitle(title)
                            setTitle(columnTitle)
                          }
                        }}
                      >
                        {title === columnTitle ? '恢复原标题' : '用「小钥」'}
                      </button>
                    ) : null}
                  </div>
                  <input
                    id={titleId}
                    className="ws-video-input-hero"
                    value={title}
                    maxLength={60}
                    disabled={uploading}
                    placeholder={columnTitle}
                    onChange={e => setTitle(e.target.value)}
                  />
                </div>
                <label className="ws-video-field">
                  <span className="ws-video-field-label">
                    <span>视频说明</span>
                    <span className="ws-video-opt">选填 · 导语或演示说明</span>
                  </span>
                  <input
                    value={note}
                    maxLength={140}
                    disabled={uploading}
                    placeholder="例如：30 秒实机演示"
                    onChange={e => setNote(e.target.value)}
                  />
                </label>
              </div>

              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>视频参数 · 选填</span>
                  <span className="ws-video-group-en">METADATA</span>
                </div>
                <div className="ws-video-grid-2">
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">编号 / 角标</span>
                    <input
                      className="ws-video-input-mono"
                      value={index}
                      maxLength={24}
                      disabled={uploading}
                      placeholder="CASE 01"
                      onChange={e => setIndex(e.target.value)}
                    />
                  </label>
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">时长</span>
                    <input
                      className="ws-video-input-mono"
                      value={duration}
                      maxLength={16}
                      disabled={uploading}
                      placeholder="00:30"
                      onChange={e => setDuration(e.target.value)}
                    />
                  </label>
                </div>
                <div className="ws-video-grid-2">
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">机型 / 参数</span>
                    <input
                      className="ws-video-input-mono"
                      value={model}
                      maxLength={48}
                      disabled={uploading}
                      placeholder="1080P · 60FPS"
                      onChange={e => setModel(e.target.value)}
                    />
                  </label>
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">色彩 / 规格</span>
                    <input
                      className="ws-video-input-mono"
                      value={spec}
                      maxLength={28}
                      disabled={uploading}
                      placeholder="REC.709"
                      onChange={e => setSpec(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>封面图 · 选填</span>
                  <span className="ws-video-group-en">POSTER</span>
                </div>
                <div
                  className={`ws-video-poster-strip${dragOver ? ' is-drag-over' : ''}`}
                  onDragOver={e => { e.preventDefault(); if (!uploading) setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={e => {
                    e.preventDefault()
                    setDragOver(false)
                    if (!uploading) chooseFile(e.dataTransfer.files?.[0])
                  }}
                >
                  <div className="ws-video-poster-top">
                    <button type="button" className="ws-btn ws-video-upload-btn" disabled={uploading} onClick={() => fileInput.current?.click()}>
                      <Icon name="upload" />{file ? '更换预览画面' : '上传预览画面'}
                    </button>
                    {file || poster ? (
                      <button type="button" className="ws-link" disabled={uploading} onClick={() => { setFile(null); setPoster('') }}>
                        清空
                      </button>
                    ) : (
                      <span className="ws-video-poster-hint">可拖入图片或 GIF</span>
                    )}
                  </div>
                  {file ? (
                    <span className="ws-video-poster-file">{file.name}</span>
                  ) : (
                    <>
                      <input
                        className="ws-video-poster-url"
                        value={poster}
                        disabled={uploading}
                        placeholder="或直接粘贴图片 / GIF 地址（https://…）"
                        onChange={e => setPoster(e.target.value)}
                      />
                      {posterInvalid ? <p className="ws-warn ws-small" role="alert">请输入以 http:// 或 https:// 开头的图片地址。</p> : null}
                    </>
                  )}
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
                    hidden
                    onChange={event => {
                      chooseFile(event.target.files?.[0])
                      event.target.value = ''
                    }}
                  />
                </div>
              </div>

              {error ? <p className="ws-warn" role="alert">{error}</p> : null}
            </div>
          </div>

          <div className="ws-dialog-foot ws-video-foot">
            <button
              type="button"
              className="ws-btn"
              disabled={uploading || Boolean(file)}
              title={file ? '上传并插入后可复制完整富文本' : '直接复制公众号富文本装裱卡'}
              onClick={() => void copyRichText(exportHtml, '已复制视频装裱卡，贴进公众号后删掉框内提示行，点顶部「视频」插入即可')}
            >
              复制装裱卡
            </button>
            <span className="ws-grow" />
            <button type="button" className="ws-btn" disabled={uploading} onClick={close}>取消</button>
            <button type="submit" className="ws-btn is-primary" disabled={uploading}>
              {uploading ? '正在上传预览图…' : existing ? '更新装裱卡' : '插入装裱卡'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

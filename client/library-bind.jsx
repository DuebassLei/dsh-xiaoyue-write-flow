// client/library-bind.jsx
// 图库绑定对话框：暗房可拖动裁切预览 + 可搜索文章/段落/选题袋列表，把素材复制到文章封面候选、正文插图候选或备稿选题袋。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { apiUrl } from './runtime.js'
import { bindableNewspicWorks } from './library-model.js'
import { importLibraryImageAction, libraryPost, loadNewspicWorks, openNewspicWork, requestLibraryBlocks, setPendingNewspicImage, setState, toast, useStudio } from './state.js'

const COVER_RATIO = 47 / 20
const BAG_TYPE_LABELS = {
  idea: '选题',
  sponsor: '商单',
  series: '系列',
  note: '笔记',
}

function shortDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(5, 10).replace('-', '/')
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

const clamp01 = value => Math.min(1, Math.max(0, value))

export function BindDialog({ card, onClose }) {
  const library = useStudio(s => s.library)
  const pending = useStudio(s => s.libraryPending)
  const [target, setTarget] = React.useState('cover')
  const [query, setQuery] = React.useState('')
  const [articleId, setArticleId] = React.useState(library?.articles?.[0]?.id ?? '')
  const [blocks, setBlocks] = React.useState([])
  const [loadingBlocks, setLoadingBlocks] = React.useState(false)
  const [blockId, setBlockId] = React.useState('')
  const [bagId, setBagId] = React.useState(library?.bags?.[0]?.id ?? '')
  const [select, setSelect] = React.useState(true)
  const [workId, setWorkId] = React.useState('')
  const [works, setWorks] = React.useState(null)
  const [sending, setSending] = React.useState(false)
  const [offsetX, setOffsetX] = React.useState(0.5)
  const [offsetY, setOffsetY] = React.useState(0.5)
  const [draggingCrop, setDraggingCrop] = React.useState(false)
  const [dims, setDims] = React.useState({ width: card.lead.width || 0, height: card.lead.height || 0 })
  const dialogRef = React.useRef(null)
  const cropperRef = React.useRef(null)
  const cropDragRef = React.useRef(null)

  React.useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key === 'Tab') {
        const box = dialogRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement) || document.activeElement === box) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  React.useEffect(() => {
    if (target !== 'inline' || !articleId) return
    let alive = true
    setLoadingBlocks(true)
    requestLibraryBlocks(articleId).then(list => {
      if (alive) {
        setBlocks(list)
        setBlockId('')
        setLoadingBlocks(false)
      }
    })
    return () => { alive = false }
  }, [target, articleId])

  React.useEffect(() => {
    if (target !== 'newspic' || works) return
    let alive = true
    loadNewspicWorks({ includeArchived: true })
      .then(res => { if (alive) setWorks(bindableNewspicWorks(res.items)) })
      .catch(() => { if (alive) setWorks([]) })
    return () => { alive = false }
  }, [target, works])

  const assetId = card.lead.ref.assetId
  const { width, height } = dims
  const ratio = width && height ? width / height : 1
  const needsCrop = target === 'cover' && Math.abs(ratio - COVER_RATIO) > 0.02
  const dragAxis = !needsCrop ? null : ratio < COVER_RATIO ? 'y' : 'x'
  const winW = dragAxis === 'x' ? (COVER_RATIO / ratio) * 100 : 100
  const winH = dragAxis === 'y' ? (ratio / COVER_RATIO) * 100 : 100
  const winLeft = dragAxis === 'x' ? offsetX * (100 - winW) : 0
  const winTop = dragAxis === 'y' ? offsetY * (100 - winH) : 0

  const onCropPointerDown = event => {
    if (!dragAxis || !cropperRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = cropperRef.current.getBoundingClientRect()
    cropDragRef.current = {
      axis: dragAxis,
      startClient: dragAxis === 'y' ? event.clientY : event.clientX,
      startOffset: dragAxis === 'y' ? offsetY : offsetX,
      travel: dragAxis === 'y'
        ? Math.max(1, rect.height * (1 - winH / 100))
        : Math.max(1, rect.width * (1 - winW / 100)),
    }
    setDraggingCrop(true)
  }

  const onCropPointerMove = event => {
    const info = cropDragRef.current
    if (!info) return
    const delta = (info.axis === 'y' ? event.clientY : event.clientX) - info.startClient
    const next = clamp01(info.startOffset + delta / info.travel)
    if (info.axis === 'y') setOffsetY(next)
    else setOffsetX(next)
  }

  const onCropPointerUp = () => {
    if (!cropDragRef.current) return
    cropDragRef.current = null
    setDraggingCrop(false)
  }

  const onCropKeyDown = event => {
    if (!dragAxis) return
    if (dragAxis === 'y' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      setOffsetY(prev => clamp01(prev + (event.key === 'ArrowUp' ? -0.05 : 0.05)))
    } else if (dragAxis === 'x' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      setOffsetX(prev => clamp01(prev + (event.key === 'ArrowLeft' ? -0.05 : 0.05)))
    }
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredArticles = React.useMemo(() => {
    const list = library?.articles ?? []
    if (!normalizedQuery) return list
    return list.filter(article => cleanDisplayTitle(article.title).toLowerCase().includes(normalizedQuery))
  }, [library, normalizedQuery])
  const filteredBags = React.useMemo(() => {
    const list = library?.bags ?? []
    if (!normalizedQuery) return list
    return list.filter(bag => String(bag.title ?? '').toLowerCase().includes(normalizedQuery))
  }, [library, normalizedQuery])

  const filteredWorks = React.useMemo(
    () => (works ?? []).filter(w => !normalizedQuery || w.title.toLowerCase().includes(normalizedQuery)),
    [works, normalizedQuery],
  )
  const eligibleBlocks = blocks.filter(block => ['para', 'list', 'quote', 'heading'].includes(block.kind))
  const disabled = pending === 'library/bind'
    || (target === 'inline' && !blockId)
    || sending
    || (target === 'newspic' ? !workId : target === 'bag' ? !bagId : !articleId)

  const submit = async event => {
    event.preventDefault()
    if (disabled) return
    if (target === 'newspic') {
      setSending(true)
      try {
        const { asset } = await importLibraryImageAction(assetId)
        setPendingNewspicImage({ workId, asset })
        setState({ module: 'newspic' })
        await openNewspicWork(workId, { includeRuns: true })
        onClose()
      } catch (err) {
        setPendingNewspicImage({ workId: null, asset: null })
        toast(err?.message || '送进贴图失败', true)
        setSending(false)
      }
      return
    }
    const body = target === 'bag'
      ? { assetId, target, bagId }
      : {
        assetId,
        target,
        articleId,
        ...(target === 'inline'
          ? { blockId }
          : { select, ...(needsCrop ? { crop: { offsetX: Number(offsetX.toFixed(4)), offsetY: Number(offsetY.toFixed(4)) } } : {}) }),
      }
    if (await libraryPost('library/bind', body)) onClose()
  }

  return (
    <div className="ws-lib-scrim" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <form
        ref={dialogRef}
        tabIndex={-1}
        className="ws-lib-bind"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-lib-bind-title"
        onSubmit={submit}
      >
        <div className="ws-lib-bprev">
          <div className="ws-lib-bprev-head">
            <span className="ws-lib-bprev-k">{target === 'cover' ? '裁切预览' : '印样预览'}</span>
            {width && height ? <span className="ws-lib-bprev-dim">{width} × {height}</span> : null}
          </div>

          <div className="ws-lib-crop-stage">
            <div
              ref={cropperRef}
              className={`ws-lib-cropper${target === 'cover' ? ' is-cover' : ''}`}
              style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
            >
              <img
                src={apiUrl(card.lead.url)}
                alt=""
                draggable={false}
                onLoad={event => {
                  const img = event.currentTarget
                  if (img.naturalWidth && img.naturalHeight && (!dims.width || !dims.height)) {
                    setDims({ width: img.naturalWidth, height: img.naturalHeight })
                  }
                }}
              />
              {target === 'cover' ? (
                <div
                  className={`ws-lib-crop-win${dragAxis === 'y' ? ' is-drag-y' : dragAxis === 'x' ? ' is-drag-x' : ''}${draggingCrop ? ' is-dragging' : ''}`}
                  style={{ left: `${winLeft}%`, top: `${winTop}%`, width: `${winW}%`, height: `${winH}%` }}
                  role={dragAxis ? 'slider' : undefined}
                  tabIndex={dragAxis ? 0 : undefined}
                  aria-label={dragAxis === 'y' ? '上下拖动调整封面裁切位置' : dragAxis === 'x' ? '左右拖动调整封面裁切位置' : undefined}
                  aria-valuemin={dragAxis ? 0 : undefined}
                  aria-valuemax={dragAxis ? 100 : undefined}
                  aria-valuenow={dragAxis ? Math.round((dragAxis === 'y' ? offsetY : offsetX) * 100) : undefined}
                  onPointerDown={onCropPointerDown}
                  onPointerMove={onCropPointerMove}
                  onPointerUp={onCropPointerUp}
                  onPointerCancel={onCropPointerUp}
                  onDoubleClick={() => { setOffsetX(0.5); setOffsetY(0.5) }}
                  onKeyDown={onCropKeyDown}
                >
                  <span className="ws-lib-crop-badge">47:20</span>
                </div>
              ) : null}
            </div>
          </div>

          {target === 'cover' ? (
            <div className="ws-lib-sq-preview">
              <img
                src={apiUrl(card.lead.url)}
                alt=""
                style={{ objectPosition: `${offsetX * 100}% ${offsetY * 100}%` }}
              />
              <p>
                {dragAxis === 'y'
                  ? '上下拖动亮框选择头条 900 × 383 裁切区域，双击恢复居中。'
                  : dragAxis === 'x'
                    ? '左右拖动亮框选择头条 900 × 383 裁切区域，双击恢复居中。'
                    : '原图符合 2.35:1 头条比例；次条方图自动取中心方幅。'}
              </p>
            </div>
          ) : null}

          <p className="ws-lib-bprev-note">
            {target === 'cover'
              ? '绑定会复制一份到文章里，散页里的原图不动。以后删了素材，文章里的封面也还在。'
              : target === 'inline'
                ? '会复制一份进文章插图候选，不直接改写正文；去稿面确认位置后点「插入」即可。'
                : target === 'newspic'
                  ? '会复制进贴图素材池，打开作品后在「放一张图进去」里选放进配图位或铺满整页，图库原图不动。'
                  : '会复制到备稿箱并在所选选题袋中新建一条带图纸条，散页里的原图保持不动。'}
          </p>
        </div>

        <div className="ws-lib-bform">
          <header className="ws-lib-bhead">
            <h2 id="ws-lib-bind-title">{target === 'newspic' ? '放进哪个贴图' : target === 'bag' ? '放进哪个选题袋' : '用到哪篇文章'}</h2>
            <button type="button" className="ws-lib-lb-close" aria-label="关闭" onClick={onClose}>×</button>
          </header>

          <div className="ws-lib-modes" role="tablist" aria-label="绑定目标">
            {[['cover', '封面候选'], ['inline', '正文插图'], ['bag', '选题袋'], ['newspic', '贴图']].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={target === id}
                className={target === id ? 'is-on' : ''}
                onClick={() => { setTarget(id); setQuery('') }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="ws-lib-bbody">
            <label className="ws-lib-finder">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4.5-4.5" />
              </svg>
              <input
                type="search"
                value={query}
                placeholder={target === 'newspic' ? '搜贴图标题' : target === 'bag' ? '搜选题袋标题' : '搜文章标题'}
                onChange={event => setQuery(event.target.value)}
              />
              {query ? (
                <button type="button" className="ws-lib-search-clear" aria-label="清空搜索" onClick={() => setQuery('')}>×</button>
              ) : null}
            </label>

            {target === 'newspic' ? (
              filteredWorks.length ? (
                <div className="ws-lib-alist" role="radiogroup" aria-label="选择贴图作品">
                  {filteredWorks.map(work => {
                    const checked = workId === work.id
                    return (
                      <label key={work.id} className={`ws-lib-arow${checked ? ' is-on' : ''}`}>
                        <input
                          type="radio"
                          name="bind-work"
                          value={work.id}
                          disabled={work.disabled}
                          checked={checked}
                          onChange={() => setWorkId(work.id)}
                        />
                        <span className="ws-lib-arow-title" title={work.title}>{work.title}</span>
                        {work.reason ? <span className="ws-lib-arow-meta">{work.reason}</span> : null}
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="ws-lib-bempty">{works === null ? '正在读取贴图…' : query ? '没有匹配的贴图。' : '还没有可放图的贴图'}</p>
              )
            ) : target !== 'bag' ? (
              filteredArticles.length ? (
                <div className={`ws-lib-alist${target === 'inline' ? ' is-compact' : ''}`} role="radiogroup" aria-label="选择文章">
                  {filteredArticles.map(article => {
                    const checked = articleId === article.id
                    const displayTitle = cleanDisplayTitle(article.title)
                    return (
                      <label key={article.id} className={`ws-lib-arow${checked ? ' is-on' : ''}`}>
                        <input
                          type="radio"
                          name="bind-article"
                          value={article.id}
                          checked={checked}
                          onChange={() => setArticleId(article.id)}
                        />
                        <span className="ws-lib-arow-title" title={displayTitle}>{displayTitle}</span>
                        {article.updatedAt ? <span className="ws-lib-arow-meta">{shortDate(article.updatedAt)}</span> : null}
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="ws-lib-bempty">{query ? '没有匹配的文章。' : '还没有可绑定的未归档文章。'}</p>
              )
            ) : (
              filteredBags.length ? (
                <div className="ws-lib-alist" role="radiogroup" aria-label="选择选题袋">
                  {filteredBags.map(bag => {
                    const checked = bagId === bag.id
                    return (
                      <label key={bag.id} className={`ws-lib-arow${checked ? ' is-on' : ''}`}>
                        <input
                          type="radio"
                          name="bind-bag"
                          value={bag.id}
                          checked={checked}
                          onChange={() => setBagId(bag.id)}
                        />
                        <span className="ws-lib-arow-title" title={bag.title}>{bag.title}</span>
                        {bag.type ? <span className="ws-lib-arow-meta">{BAG_TYPE_LABELS[bag.type] || bag.type}</span> : null}
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="ws-lib-bempty">{query ? '没有匹配的选题袋。' : '备稿箱里还没有未归档的选题袋。'}</p>
              )
            )}

            {target === 'cover' ? (
              <label className="ws-lib-bcheck">
                <input type="checkbox" checked={select} onChange={event => setSelect(event.target.checked)} />
                <span>同时设为当前封面（原封面留在历史候选里）</span>
              </label>
            ) : null}

            {target === 'inline' ? (
              <div className="ws-lib-bfield">
                <div className="ws-lib-flabel">
                  <b>锚点段落</b>
                  <span>插图会挂在所选段落下方</span>
                </div>
                {loadingBlocks ? (
                  <p className="ws-lib-bempty">正在读取段落…</p>
                ) : eligibleBlocks.length ? (
                  <ol className="ws-lib-blocks" aria-label="选择插入位置">
                    {eligibleBlocks.map((block, index) => (
                      <li key={block.id}>
                        <label className={`${block.taken ? 'is-taken' : ''}${blockId === block.id ? ' is-on' : ''}`}>
                          <input
                            type="radio"
                            name="block"
                            value={block.id}
                            disabled={block.taken}
                            checked={blockId === block.id}
                            onChange={() => setBlockId(block.id)}
                          />
                          <span className="ws-lib-block-num">{String(index + 1).padStart(2, '0')}</span>
                          <span className="ws-lib-block-text">{block.excerpt || '（空段落）'}</span>
                          {block.taken ? <small>已有插图</small> : null}
                        </label>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="ws-lib-bempty">这篇文章还没有可挂插图的正文段落。</p>
                )}
              </div>
            ) : null}
          </div>

          <footer className="ws-lib-bfoot">
            <span className="ws-lib-bfoot-note">
              {target === 'cover'
                ? '原封面不会丢失，随时可切回'
                : target === 'inline'
                  ? '仅加入插图候选，不直接改动正文'
                  : target === 'newspic' ? '不记录绑定，可重复使用' : '原图保留在散页，可重复使用'}
            </span>
            <button type="button" className="ws-lib-bghost" onClick={onClose}>取消</button>
            <button type="submit" className="ws-lib-btn is-dark" disabled={disabled}>
              {pending === 'library/bind' || sending ? '绑定中…' : target === 'newspic' ? '送去贴图' : '绑定'}
            </button>
          </footer>
        </div>
      </form>
    </div>
  )
}

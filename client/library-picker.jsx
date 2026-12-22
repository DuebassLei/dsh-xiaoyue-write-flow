// client/library-picker.jsx
// 图库选择层：贴图画布「从图库选」用。每张图按 3:4 页纸摆，所见即放进去的样子；只列图库自有图，最新在前。
import React from 'react'
import { createPortal } from 'react-dom'
import { pageFitLabel, pickableLibraryImages } from './library-model.js'
import { apiUrl } from './runtime.js'
import { loadLibrary, useStudio } from './state.js'

const GHOSTS = Array.from({ length: 10 }, (_, i) => i)

// 方向键在网格里移动：左右一格，上下按实际列数跳行
function moveFocus(grid, from, key) {
  const tiles = [...grid.querySelectorAll('.ws-libpick-leaf')]
  const index = tiles.indexOf(from)
  if (index < 0) return
  const cols = Math.max(1, tiles.filter(t => t.offsetTop === tiles[0].offsetTop).length)
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[key]
  tiles[Math.min(tiles.length - 1, Math.max(0, index + step))]?.focus()
}

export function LibraryPicker(props) {
  const library = useStudio(s => s.library)
  const error = useStudio(s => s.libraryError)
  return <LibraryPickerView {...props} library={library} error={error} />
}

// 纯展示层（图库数据由外面传进来），便于服务端渲染测试
export function LibraryPickerView({ open, mode = 'card', pageIndex = 0, pageCount = 0, library, error, onPick, onClose }) {
  const [picking, setPicking] = React.useState('')
  const images = React.useMemo(() => pickableLibraryImages(library), [library])
  const gridRef = React.useRef(null)
  const insert = mode === 'insert'

  React.useEffect(() => {
    if (open) void loadLibrary({ quiet: true })
  }, [open])

  React.useEffect(() => {
    if (!open) return undefined
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  // 图到了就把焦点放到第一张，方向键 + 回车即可挑
  const hasImages = images.length > 0
  React.useEffect(() => {
    if (open && hasImages) gridRef.current?.querySelector('.ws-libpick-leaf')?.focus({ preventScroll: true })
  }, [open, hasImages])

  if (!open) return null

  const pick = async item => {
    if (picking) return
    setPicking(item.id)
    try {
      await onPick(item)
    } finally {
      setPicking('')
    }
  }

  const onGridKeyDown = event => {
    if (!event.key.startsWith('Arrow') || !event.target.classList?.contains('ws-libpick-leaf')) return
    event.preventDefault()
    moveFocus(event.currentTarget, event.target, event.key)
  }

  const loading = !library && !error
  const body = loading ? (
    <div className="ws-libpick-grid" aria-hidden="true">
      {GHOSTS.map(i => (
        <div key={i} className="ws-libpick-leaf is-ghost">
          <span className="ws-libpick-frame" />
          <span className="ws-libpick-cap"><b /><small /></span>
        </div>
      ))}
    </div>
  ) : !images.length ? (
    <div className="ws-libpick-empty">
      <strong>{error ? '图库没能打开' : '图库还是空的'}</strong>
      <p>{error ? error : '先去图库上传或生成一张图，再回来放进贴图。'}</p>
    </div>
  ) : (
    <div ref={gridRef} className={`ws-libpick-grid${picking ? ' is-busy' : ''}`} onKeyDown={onGridKeyDown}>
      {images.map(item => {
        const fit = pageFitLabel(item.width, item.height)
        const name = item.title || '未命名素材'
        const meta = insert
          ? (fit.fits ? '3:4 · 直接放入' : `${fit.ratio ? `${fit.ratio} · ` : ''}放入前裁切`)
          : (item.width && item.height ? `${item.width} × ${item.height}` : '')
        return (
          <button
            key={item.id}
            type="button"
            className={`ws-libpick-leaf${picking === item.id ? ' is-picking' : ''}`}
            title={item.width && item.height ? `${name} · ${item.width} × ${item.height}` : name}
            aria-label={meta ? `${name}，${meta}` : name}
            aria-busy={picking === item.id || undefined}
            disabled={Boolean(picking)}
            onClick={() => void pick(item)}
          >
            <span className="ws-libpick-frame">
              <img src={apiUrl(item.url)} alt="" loading="lazy" decoding="async" />
              <span className="ws-libpick-spin" aria-hidden="true" />
            </span>
            <span className="ws-libpick-cap">
              <b>{name}</b>
              {meta ? (
                <small className={insert ? (fit.fits ? 'is-fit' : 'is-crop') : ''}>
                  {insert && !fit.fits ? (
                    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M3 .5V9h8.5M.5 3H9v8.5" /></svg>
                  ) : null}
                  {meta}
                </small>
              ) : null}
            </span>
          </button>
        )
      })}
    </div>
  )

  const total = Math.max(0, pageCount)
  const after = Math.min(Math.max(0, pageIndex), Math.max(0, total - 1))
  const status = picking ? (insert ? '正在放进新的一页…' : '正在放进这一页…') : loading ? '正在打开图库' : hasImages ? '最新的在前' : ''

  const node = (
    <div className="ws-libpick-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section className="ws-libpick" role="dialog" aria-modal="true" aria-labelledby="ws-libpick-title">
        <header className="ws-libpick-head">
          <div>
            <div className="ws-libpick-eyebrow">图库{hasImages ? ` · ${images.length} 张` : ''}</div>
            <h2 id="ws-libpick-title" className="ws-libpick-title">{insert ? '从图库选一页' : '从图库选图'}</h2>
            <p className="ws-libpick-sub">{insert ? '选中的图会作为完整的一页放进这版贴图。' : `选中的图会放进第 ${after + 1} 页。`}</p>
          </div>
          <button type="button" className="ws-libpick-close" aria-label="关闭" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" /></svg>
          </button>
          {insert && total > 0 ? (
            <div className="ws-libpick-where">
              <span className="ws-libpick-mini" aria-hidden="true">
                {Array.from({ length: Math.min(total, 7) }, (_, k) => {
                  const i = Math.min(Math.max(0, after - 3), Math.max(0, total - 7)) + k
                  return (
                    <React.Fragment key={i}>
                      <span className={i === after ? 'is-current' : ''} />
                      {i === after ? <span className="is-new" /> : null}
                    </React.Fragment>
                  )
                })}
              </span>
              <p>插在 <strong>第 {after + 1} 页</strong> 后面，成为新的第 {after + 2} 页</p>
            </div>
          ) : null}
        </header>
        <div className="ws-libpick-body">{body}</div>
        <footer className="ws-libpick-foot">
          <span className="ws-libpick-keys" aria-hidden="true">
            <span><kbd>←</kbd><kbd>→</kbd>挑选</span>
            <span><kbd>↵</kbd>放入</span>
            <span><kbd>esc</kbd>关闭</span>
          </span>
          <span role="status">{status}</span>
        </footer>
      </section>
    </div>
  )
  const root = typeof document !== 'undefined' ? document.querySelector('.ws-root') || document.body : null
  return root ? createPortal(node, root) : node
}

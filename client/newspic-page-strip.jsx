// client/newspic-page-strip.jsx
// 独立贴图画布的页面条：真实缩略页，拖动让位排序；悬停或选中页上方浮出操作胶囊（前移 / 后移 / 删除）；
// 两页之间的缝隙与末尾虚线页都能加页；页数多时横向滚动、两端渐隐。另含 AI 新页对话框。
import React from 'react'
import { createPortal } from 'react-dom'
import { isImagePage } from '../src/newspic-model.js'
import { NewspicMiniArtboard } from './newspic-gallery.jsx'
import { MAX_RUN_PAGES } from './newspic-page-ops.js'
import { apiUrl } from './runtime.js'

const THUMB_W = 54
const GAP_W = 12
const SLOT = THUMB_W + GAP_W
const pad2 = n => String(n).padStart(2, '0')

// 拖动：按横向位移算落点，夹在两端
export const dragOverIndex = (from, dx, slot, count) => Math.max(0, Math.min(count - 1, from + Math.round(dx / slot)))
// 拖动中其他页让位：落点与起点之间的页挪一格
export function dragShift(i, from, over, slot) {
  if (i === from) return 0
  if (from < over && i > from && i <= over) return -slot
  if (from > over && i < from && i >= over) return slot
  return 0
}

// 缩略页：只在这一页、页数或整套样式变化时重画，编辑别的页不牵动它
export const NewspicPageThumb = React.memo(function NewspicPageThumb({ card, index, cards, style, author, palette }) {
  const payload = React.useMemo(() => ({ ...style, cards }), [style, card, index, cards.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return <NewspicMiniArtboard payload={payload} cardIndex={index} author={author} palette={palette} scale={THUMB_W / 1080} />
}, (a, b) => a.card === b.card && a.index === b.index && a.cards.length === b.cards.length && a.style === b.style && a.author === b.author && a.palette === b.palette)

const useDismiss = (open, close, refs) => {
  React.useEffect(() => {
    if (!open) return undefined
    const onPointerDown = event => {
      if (refs.some(r => r.current?.contains(event.target))) return
      close()
    }
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, close])
}

const Icon = {
  left: <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9.5 3.5 5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  right: <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.5 3.5 11 8l-4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  del: <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.1a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  plus: <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  plusSm: <svg viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M5 1.5v7M1.5 5h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  lib: <svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="2.5" y="3" width="13" height="12" rx="2.2" stroke="currentColor" strokeWidth="1.4" /><circle cx="6.6" cy="7" r="1.3" fill="currentColor" /><path d="m3 13 3.8-3.6 2.7 2.4 2.2-1.9L15 13" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>,
  upload: <svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M9 12V3.5M5.5 7 9 3.5 12.5 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /><path d="M3 11.5v1.8A1.7 1.7 0 0 0 4.7 15h8.6a1.7 1.7 0 0 0 1.7-1.7v-1.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>,
  ai: <svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M9 2.5 10.4 7.6 15.5 9l-5.1 1.4L9 15.5l-1.4-5.1L2.5 9l5.1-1.4L9 2.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>,
}

export function NewspicPageStrip({
  cards, pages, selectedIndex, staleIds, locked, placeholderOf, renderThumb = null,
  onSelect, onMove, onDelete, onAddLibrary, onAddUpload, onAddAi,
}) {
  // menu：加页菜单，after 为插在哪一页后面（-1 表示最前）；gap 记下从哪个缝隙打开
  const [menu, setMenu] = React.useState(null) // { after, gap }
  const [confirmAt, setConfirmAt] = React.useState(null)
  const [hover, setHover] = React.useState(null) // 页下标 | 'gap' | null
  const [drag, setDrag] = React.useState(null) // { from, over, dx }
  // 松手后到保存完成前，页面停在新位置，不弹回原位
  const [settle, setSettle] = React.useState(null) // { from, over, key }
  const orderKey = cards.map(c => c.id).join('|')
  React.useEffect(() => {
    if (!settle) return undefined
    if (settle.key !== orderKey) { setSettle(null); return undefined }
    const timer = setTimeout(() => setSettle(null), 4000)
    return () => clearTimeout(timer)
  }, [settle, orderKey])
  const stripRef = React.useRef(null)
  const listRef = React.useRef(null)
  const capRef = React.useRef(null)
  const menuRef = React.useRef(null)
  const justDraggedRef = React.useRef(false)
  const closeMenu = React.useCallback(() => setMenu(null), [])
  const closeConfirm = React.useCallback(() => setConfirmAt(null), [])
  useDismiss(Boolean(menu), closeMenu, [menuRef])
  useDismiss(confirmAt != null, closeConfirm, [capRef])
  React.useEffect(() => { if (locked) { setMenu(null); setConfirmAt(null); setDrag(null) } }, [locked])
  React.useEffect(() => { if (confirmAt != null && confirmAt >= cards.length) setConfirmAt(null) }, [confirmAt, cards.length])
  // 删除确认出现时把焦点放到「删除」上（回车即删），不带动画布滚动
  React.useEffect(() => {
    if (confirmAt != null) capRef.current?.querySelector('.ws-np-cap-confirm .is-danger')?.focus({ preventScroll: true })
  }, [confirmAt])

  const pageById = new Map(pages.map(p => [p.id, p]))
  const stale = new Set(staleIds)
  const full = cards.length >= MAX_RUN_PAGES
  const last = cards.length - 1
  const capIndex = locked || drag ? -1
    : confirmAt ?? (menu || hover === 'gap' ? -1 : (typeof hover === 'number' && hover <= last ? hover : selectedIndex))

  // 胶囊整条共用一个：量出目标页位置后滑过去，夹在页面条内，小箭头仍对准那一页
  const placeCap = React.useCallback(() => {
    const cap = capRef.current
    const list = listRef.current
    const strip = stripRef.current
    if (!cap || !list || !strip) return
    const slot = capIndex >= 0 ? list.querySelector(`[data-page="${capIndex}"]`) : null
    const lr = list.getBoundingClientRect()
    const r = slot?.getBoundingClientRect()
    if (!slot || r.right < lr.left + 10 || r.left > lr.right - 10) {
      delete cap.dataset.show
      return
    }
    const sr = strip.getBoundingClientRect()
    const center = r.left + r.width / 2 - sr.left
    const w = cap.offsetWidth
    const left = Math.max(w / 2 - 6, Math.min(sr.width - w / 2 + 6, center))
    if (cap.dataset.show) delete cap.dataset.jump
    else cap.dataset.jump = '1'
    cap.style.left = `${left}px`
    cap.style.setProperty('--np-arrow', `${w / 2 + center - left}px`)
    cap.dataset.show = '1'
  }, [capIndex])

  const fades = React.useCallback(() => {
    const list = listRef.current
    if (!list) return
    list.classList.toggle('is-fade-l', list.scrollLeft > 2)
    list.classList.toggle('is-fade-r', list.scrollLeft + list.clientWidth < list.scrollWidth - 2)
  }, [])

  React.useLayoutEffect(() => { fades(); placeCap() })

  // 选中页滚进视野，并离两端渐隐留出边距
  React.useLayoutEffect(() => {
    const list = listRef.current
    const el = list?.querySelector(`[data-page="${selectedIndex}"]`)
    if (!el) return
    const lr = list.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    if (r.left < lr.left + 40) list.scrollLeft -= lr.left + 40 - r.left
    else if (r.right > lr.right - 40) list.scrollLeft += r.right - (lr.right - 40)
  }, [selectedIndex, cards.length])

  // 页面条宽度：停在右下角缩放控件左边；画布太窄放不下时，升到缩放控件上方一行
  React.useLayoutEffect(() => {
    const strip = stripRef.current
    const host = strip?.parentElement
    if (!strip || !host || typeof ResizeObserver === 'undefined') return undefined
    const fit = () => {
      const zoom = host.querySelector(':scope > .ws-cd-zoom-pill')
      const zw = zoom?.offsetWidth ?? 0
      const room = host.clientWidth - zw - 48
      const stacked = room < 300
      strip.classList.toggle('is-stacked', stacked)
      strip.style.maxWidth = `${stacked ? host.clientWidth - 32 : room}px`
      strip.style.bottom = stacked ? `${16 + (zoom?.offsetHeight ?? 0) + 10}px` : ''
      fades()
      placeCap()
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(host)
    const zoom = host.querySelector(':scope > .ws-cd-zoom-pill')
    if (zoom) ro.observe(zoom)
    return () => ro.disconnect()
  }, [fades, placeCap])

  // 竖向滚轮转成横向滚动；不交给画布平移
  React.useEffect(() => {
    const list = listRef.current
    if (!list) return undefined
    const onWheel = event => {
      event.stopPropagation()
      if (list.scrollWidth <= list.clientWidth) return
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) list.scrollLeft += event.deltaY
      event.preventDefault()
    }
    list.addEventListener('wheel', onWheel, { passive: false })
    return () => list.removeEventListener('wheel', onWheel)
  }, [])

  const act = fn => { setMenu(null); setConfirmAt(null); fn() }
  const openAdd = (after, gap = null) => {
    if (locked || full) return
    setConfirmAt(null)
    setMenu(prev => (prev && prev.after === after && prev.gap === gap ? null : { after, gap }))
  }
  // 加页入口一律「插在第 after+1 页后面」：先选中那一页，再交给原有的插页流程
  const add = fn => {
    const after = menu?.after ?? selectedIndex
    act(() => {
      if (after !== selectedIndex) onSelect(after)
      fn()
    })
  }

  const onThumbPointerDown = (event, from) => {
    if (locked || event.button !== 0) return
    const x0 = event.clientX
    let state = null
    const onMovePtr = ev => {
      const dx = ev.clientX - x0
      if (!state && Math.abs(dx) < 4) return
      const over = dragOverIndex(from, dx, SLOT, cards.length)
      state = { from, over, dx }
      setDrag(state)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMovePtr)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (!state) return
      justDraggedRef.current = true
      setTimeout(() => { justDraggedRef.current = false }, 0)
      setDrag(null)
      if (state.over !== state.from) {
        setSettle({ from: state.from, over: state.over, key: orderKey })
        onMove(state.from, state.over)
      }
    }
    window.addEventListener('pointermove', onMovePtr)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const onKeyDown = event => {
    if (locked || event.target.closest('.ws-np-menu, .ws-np-cap')) return
    const i = selectedIndex
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      const to = event.key === 'ArrowLeft' ? i - 1 : i + 1
      if (to >= 0 && to <= last) onMove(i, to)
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const to = Math.max(0, Math.min(last, i + (event.key === 'ArrowLeft' ? -1 : 1)))
      onSelect(to)
      requestAnimationFrame(() => listRef.current?.querySelector(`[data-page="${to}"] .ws-np-thumb`)?.focus({ preventScroll: true }))
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && cards.length > 1) {
      event.preventDefault()
      setMenu(null)
      setConfirmAt(i)
    }
  }

  const where = menu ? (menu.gap != null ? `插在第 ${menu.gap}、${menu.gap + 1} 页之间` : `插在第 ${menu.after + 1} 页后面`) : ''
  const menuLeft = () => {
    const strip = stripRef.current
    const anchor = menu?.gap != null
      ? listRef.current?.querySelector(`[data-gap="${menu.gap}"]`)
      : strip?.querySelector('.ws-np-add-card')
    if (!strip || !anchor) return 0
    return Math.max(0, Math.round(anchor.getBoundingClientRect().left - strip.getBoundingClientRect().left - 8))
  }

  return (
    <div
      ref={stripRef}
      className={`ws-np-strip ws-cd-hud${drag ? ' is-dragging' : ''}`}
      role="toolbar"
      aria-label="页面"
      onPointerOver={event => {
        if (drag || confirmAt != null) return
        if (event.target.closest('.ws-np-gap, .ws-np-add')) { if (hover !== 'gap') setHover('gap'); return }
        const slot = event.target.closest('[data-page]')
        if (slot) { const i = Number(slot.dataset.page); if (hover !== i) setHover(i) }
      }}
      onPointerLeave={() => { if (!drag) setHover(null) }}
      onKeyDown={onKeyDown}
    >
      <div
        ref={capRef}
        className="ws-np-cap"
        role={capIndex >= 0 ? 'group' : undefined}
        aria-label={capIndex >= 0 ? `第 ${capIndex + 1} 页的操作` : undefined}
      >
        {capIndex < 0 ? null : confirmAt === capIndex ? (
          <span className="ws-np-cap-confirm">
            <span>删除第 {capIndex + 1} 页？</span>
            <button type="button" className="is-danger" onClick={() => act(() => onDelete(capIndex))}>删除</button>
            <button type="button" onClick={closeConfirm}>取消</button>
          </span>
        ) : (
          <>
            <button type="button" className="ws-np-cap-btn" aria-label="前移" data-tip="前移  ⌥←" disabled={capIndex === 0} onClick={() => act(() => onMove(capIndex, capIndex - 1))}>{Icon.left}</button>
            <button type="button" className="ws-np-cap-btn" aria-label="后移" data-tip="后移  ⌥→" disabled={capIndex === last} onClick={() => act(() => onMove(capIndex, capIndex + 1))}>{Icon.right}</button>
            <span className="ws-np-cap-sep" aria-hidden="true" />
            <button
              type="button"
              className="ws-np-cap-btn is-danger"
              aria-label="删除这一页"
              data-tip={cards.length <= 1 ? '至少保留 1 页' : '删除这一页  ⌫'}
              disabled={cards.length <= 1}
              onClick={() => { setMenu(null); setConfirmAt(capIndex) }}
            >
              {Icon.del}
            </button>
          </>
        )}
      </div>

      <ol ref={listRef} className="ws-np-strip-list" onScroll={() => { fades(); placeCap() }}>
        {cards.map((card, index) => {
          const page = pageById.get(card.id)
          const image = isImagePage(page)
          const hold = !image && !card.html ? placeholderOf(card.id) : null
          const isStale = stale.has(card.id)
          const moving = drag ?? (settle && settle.key === orderKey ? { ...settle, dx: (settle.over - settle.from) * SLOT } : null)
          const shift = moving ? (index === moving.from ? moving.dx : dragShift(index, moving.from, moving.over, SLOT)) : 0
          return (
            <React.Fragment key={card.id || index}>
              {index > 0 && !locked ? (
                <li className={`ws-np-gap${menu?.gap === index ? ' is-open' : ''}`} data-gap={index} aria-hidden={drag ? true : undefined}>
                  <button
                    type="button"
                    className="ws-np-gap-btn"
                    aria-label={`插在第 ${index}、${index + 1} 页之间`}
                    title={`插在第 ${index}、${index + 1} 页之间`}
                    disabled={full}
                    onClick={() => openAdd(index - 1, index)}
                  >
                    {Icon.plusSm}
                  </button>
                </li>
              ) : index > 0 ? <li className="ws-np-gap" aria-hidden="true" /> : null}
              <li
                className={`ws-np-strip-item${index === selectedIndex ? ' is-on' : ''}${drag?.from === index ? ' is-lifted' : ''}${isStale ? ' is-stale' : ''}`}
                data-page={index}
                style={shift ? { transform: `translateX(${shift}px)` } : undefined}
              >
                <button
                  type="button"
                  className="ws-np-thumb"
                  aria-label={`第 ${index + 1} 页${image ? '（图片页）' : ''}${isStale ? '，位置变了' : ''}`}
                  aria-current={index === selectedIndex || undefined}
                  title={card.heading || page?.heading || (image ? '图片页' : page?.body || '')}
                  onClick={() => { if (!justDraggedRef.current) { setMenu(null); onSelect(index) } }}
                  onContextMenu={event => { event.preventDefault(); if (locked) return; onSelect(index); setMenu(null); setHover(index) }}
                  onPointerDown={event => onThumbPointerDown(event, index)}
                >
                  {image
                    ? <img src={apiUrl(page.imagePage.url)} alt="" draggable={false} />
                    : renderThumb && card.html ? renderThumb(index) : <span className="ws-np-thumb-text">{card.heading || page?.heading || page?.body || 'AI 新页'}</span>}
                  {hold ? <span className={`ws-np-thumb-hold is-${hold}`}>{hold === 'drawing' ? '出图中' : '出图失败'}</span> : null}
                  {isStale ? <i className="ws-np-thumb-stale" aria-hidden="true" /> : null}
                </button>
                <span className="ws-np-no" title={isStale ? '位置变了，可重画这一页' : undefined}>{pad2(index + 1)}</span>
              </li>
            </React.Fragment>
          )
        })}
      </ol>

      <div className="ws-np-add">
        <button
          type="button"
          className="ws-np-add-card"
          disabled={locked || full}
          title={full ? `每版最多 ${MAX_RUN_PAGES} 页` : '加一页（插在当前页后面）'}
          aria-label="加一页"
          aria-haspopup="menu"
          aria-expanded={Boolean(menu && menu.gap == null)}
          onClick={() => openAdd(selectedIndex)}
        >
          {Icon.plus}
        </button>
        <span className="ws-np-add-label" aria-hidden="true">加一页</span>
      </div>
      {cards.length >= MAX_RUN_PAGES - 4 ? (
        <span className={`ws-np-count${cards.length >= MAX_RUN_PAGES - 2 ? ' is-warn' : ''}`}><b>{cards.length}</b> / {MAX_RUN_PAGES} 页</span>
      ) : null}

      {menu ? (
        <div ref={menuRef} className="ws-np-menu" role="menu" style={{ left: `${menuLeft()}px` }}>
          <div className="ws-np-menu-head">加一页 · <b>{where}</b></div>
          <button type="button" role="menuitem" className="ws-np-mi" onClick={() => add(onAddLibrary)}>
            <span className="ws-np-mi-ic">{Icon.lib}</span>
            <span><span className="ws-np-mi-t">从图库选</span><span className="ws-np-mi-d">用一张已有的图做整页</span></span>
          </button>
          <button type="button" role="menuitem" className="ws-np-mi" onClick={() => add(onAddUpload)}>
            <span className="ws-np-mi-ic">{Icon.upload}</span>
            <span><span className="ws-np-mi-t">上传图片</span><span className="ws-np-mi-d">从电脑选一张图做整页</span></span>
          </button>
          <button type="button" role="menuitem" className="ws-np-mi is-ai" onClick={() => add(onAddAi)}>
            <span className="ws-np-mi-ic">{Icon.ai}</span>
            <span><span className="ws-np-mi-t">AI 新设计一页</span><span className="ws-np-mi-d">说一句想讲什么，按当前风格画</span></span>
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function NewspicAiPageDialog({ open, choices, onSubmit, onClose }) {
  const [body, setBody] = React.useState('')
  const [picked, setPicked] = React.useState([])
  const [submitting, setSubmitting] = React.useState(false)
  React.useEffect(() => { if (open) { setBody(''); setPicked([]) } }, [open])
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
  if (!open) return null

  const toggle = id => setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  const submit = async () => {
    if (!body.trim() || submitting) return
    setSubmitting(true)
    try {
      await onSubmit({ body: body.trim(), assetIds: picked })
    } finally {
      setSubmitting(false)
    }
  }

  const node = (
    <div className="ws-libpick-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-libpick ws-np-ai" role="dialog" aria-modal="true" aria-label="AI 新设计一页">
        <header className="ws-libpick-head">
          <strong>AI 新设计一页</strong>
          <span>插在当前页后面，生成后自动出图</span>
          <button type="button" className="ws-libpick-close" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <div className="ws-np-ai-body">
          <textarea
            className="ws-np-ai-input"
            placeholder="这一页想讲什么"
            maxLength={120}
            rows={4}
            value={body}
            autoFocus
            onChange={event => setBody(event.target.value)}
          />
          {choices.length ? (
            <div className="ws-np-ai-assets" role="group" aria-label="用到的素材">
              <span className="ws-np-ai-label">用到的素材（本作品已有）</span>
              <div className="ws-np-ai-grid">
                {choices.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`ws-np-ai-asset${picked.includes(item.id) ? ' is-on' : ''}`}
                    aria-pressed={picked.includes(item.id)}
                    title={item.name}
                    onClick={() => toggle(item.id)}
                  >
                    <img src={apiUrl(`newspic/assets?hash=${item.hash}`)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="ws-np-ai-foot">
            <button type="button" className="ws-xe-btn is-muted" onClick={onClose}>取消</button>
            <button type="button" className="ws-xe-btn is-primary" disabled={!body.trim() || submitting} onClick={() => void submit()}>
              {submitting ? '正在加页…' : '加这一页'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
  const root = typeof document !== 'undefined' ? document.querySelector('.ws-root') || document.body : null
  return root ? createPortal(node, root) : node
}

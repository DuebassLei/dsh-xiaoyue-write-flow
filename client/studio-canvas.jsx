import React from 'react'

// 图室分镜无限画布：把「系列 / 漫图 / 绘本」的分镜卡片放进可平移缩放的画布。
// 视觉语言对齐贴图模块的 ws-cd-canvas（点阵背景、抓手光标），交互骨架
// （rAF 跟手平移、围绕光标缩放、Space 抓手）与 derive.jsx 保持同一手感。
// 卡片的自由坐标只是视觉位置；生成顺序仍按 cards 数组顺序。
// 漫图/绘本保留「逐页聚焦」：左侧页面目录决定聚焦页，其余页缩小成幽灵缩略图，
// 点缩略图或目录即切换聚焦；系列模式全部卡片等权平铺。

const CARD_W = 420
const CARD_H = 300
const CARD_GAP_X = 28
const CARD_GAP_Y = 26
const CANVAS_PAD_X = 36
const CANVAS_PAD_Y = 44
const GHOST_OPACITY = 0.22

const isTypingTarget = target => Boolean(
  target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
)

// 画布坐标下两卡中心的曼哈顿距离，用于把落点换算回数组序号
function cardDistance(from, to) {
  return Math.abs(from.x - to.x) + Math.abs(from.y - to.y)
}

export function useStudioCanvas({ count, fitKey, worldRef, onZoom, onPanX, onPanY }) {
  const canvasRef = React.useRef(null)
  const panRef = React.useRef({ x: 0, y: 0 })
  const zoomRef = React.useRef(1)
  const panRafRef = React.useRef(0)
  const wheelTimerRef = React.useRef(0)
  const [canvasTool, setCanvasTool] = React.useState('select')
  const [spacePressed, setSpacePressed] = React.useState(false)
  const [isPanning, setIsPanning] = React.useState(false)
  const [zoom, setZoom] = React.useState(1)
  const [panX, setPanX] = React.useState(0)
  const [panY, setPanY] = React.useState(0)

  const emitPan = React.useCallback(() => {
    onPanX?.(panRef.current.x)
    onPanY?.(panRef.current.y)
  }, [onPanX, onPanY])

  const applyLivePan = React.useCallback((x, y) => {
    panRef.current = { x: Math.round(x), y: Math.round(y) }
    if (!panRafRef.current) {
      panRafRef.current = requestAnimationFrame(() => {
        panRafRef.current = 0
        const node = worldRef.current
        if (node) node.style.transform = `translate3d(${panRef.current.x}px, ${panRef.current.y}px, 0) scale(${zoomRef.current})`
      })
    }
  }, [worldRef])

  const setZoomValue = React.useCallback((value) => {
    zoomRef.current = value
    setZoom(value)
  }, [])

  const zoomAroundPoint = React.useCallback((rawNext, clientPoint = null) => {
    const prevZ = zoomRef.current
    const nextZ = Math.round(Math.max(0.35, Math.min(1.6, rawNext)) * 100) / 100
    if (nextZ === prevZ) return
    const rect = canvasRef.current?.getBoundingClientRect()
    const cx = clientPoint && rect ? clientPoint.x - rect.left : (rect ? rect.width / 2 : 400)
    const cy = clientPoint && rect ? clientPoint.y - rect.top : (rect ? rect.height / 2 : 300)
    const prev = panRef.current
    const ratio = nextZ / Math.max(0.05, prevZ)
    const nextPan = { x: Math.round(cx - (cx - prev.x) * ratio), y: Math.round(cy - (cy - prev.y) * ratio) }
    zoomRef.current = nextZ
    panRef.current = nextPan
    setZoomValue(nextZ)
    emitPan()
  }, [emitPan, setZoomValue])

  const fitCanvas = React.useCallback(() => {
    const el = canvasRef.current
    const cw = el?.clientWidth || 880
    const ch = el?.clientHeight || 520
    const total = Math.max(1, count)
    // 默认按「一行铺开」选缩放：卡片太挤时自动缩到 0.62，保证首屏至少看清一张半
    let nextZoom = Math.min(1, (cw - CANVAS_PAD_X * 2) / CARD_W)
    if (total * CARD_W + (total - 1) * CARD_GAP_X > cw - CANVAS_PAD_X * 2) nextZoom = 0.62
    const nextPan = { x: CANVAS_PAD_X, y: Math.max(24, Math.round((ch - CARD_H * nextZoom) / 3)) }
    zoomRef.current = nextZoom
    panRef.current = nextPan
    setZoomValue(nextZoom)
    emitPan()
  }, [count, emitPan, setZoomValue])

  // 卡片数量变化时自动适配一次
  React.useEffect(() => { fitCanvas() }, [fitKey, fitCanvas])

  React.useEffect(() => () => {
    cancelAnimationFrame(panRafRef.current)
    clearTimeout(wheelTimerRef.current)
  }, [])

  // 滚轮：普通滚动平移，Ctrl/Cmd+滚轮围绕光标缩放
  React.useEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const onWheel = event => {
      if (isTypingTarget(event.target) && !event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        zoomAroundPoint(zoomRef.current * Math.exp(-event.deltaY * 0.008), { x: event.clientX, y: event.clientY })
      } else {
        applyLivePan(panRef.current.x - event.deltaX, panRef.current.y - event.deltaY)
        clearTimeout(wheelTimerRef.current)
        wheelTimerRef.current = setTimeout(emitPan, 120)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAroundPoint, applyLivePan, emitPan])

  // 快捷键：Space 临时抓手，+/- 缩放，0 适配画布
  React.useEffect(() => {
    const onKeyDown = event => {
      if (isTypingTarget(event.target)) return
      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault()
        setSpacePressed(true)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'h' || event.key === 'H') setCanvasTool('hand')
        else if (event.key === '=' || event.key === '+') { event.preventDefault(); zoomAroundPoint(zoomRef.current + 0.1) }
        else if (event.key === '-') { event.preventDefault(); zoomAroundPoint(zoomRef.current - 0.1) }
        else if (event.key === '0') { event.preventDefault(); fitCanvas() }
      }
    }
    const onKeyUp = event => { if (event.code === 'Space') setSpacePressed(false) }
    const onBlur = () => setSpacePressed(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [zoomAroundPoint, fitCanvas])

  const canvasProps = {
    ref: canvasRef,
    className: `ws-studio-canvas${canvasTool === 'hand' || spacePressed ? ' is-hand' : ''}${isPanning ? ' is-panning' : ''}`,
    onMouseDown: event => {
      const onEmptyBg = !event.target?.closest?.('button, input, select, textarea, a, .ws-studio-canvas-card')
      if (event.button !== 0 || !onEmptyBg) return
      event.preventDefault()
      const startX = event.clientX
      const startY = event.clientY
      const startPan = { ...panRef.current }
      let moved = false
      setIsPanning(true)
      const onMove = moveEv => {
        const dx = moveEv.clientX - startX
        const dy = moveEv.clientY - startY
        if (!moved && Math.hypot(dx, dy) < 3) return
        moved = true
        applyLivePan(startPan.x + dx, startPan.y + dy)
      }
      const onUp = () => {
        setIsPanning(false)
        if (moved) emitPan()
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
  }

  return { canvasProps, zoom, panX, panY, canvasTool, setCanvasTool, spacePressed, isPanning, fitCanvas, zoomAroundPoint }
}

// 卡片默认位置：按画布坐标自动排一行（窄画布折成多行）
export function defaultCardSlot(index, canvasWidth = 880) {
  const perRow = Math.max(1, Math.floor((canvasWidth - CANVAS_PAD_X * 2 + CARD_GAP_X) / (CARD_W + CARD_GAP_X)))
  const col = index % perRow
  const row = Math.floor(index / perRow)
  return { x: CANVAS_PAD_X + col * (CARD_W + CARD_GAP_X), y: CANVAS_PAD_Y + row * (CARD_H + CARD_GAP_Y) }
}

// 分镜画布容器：世界层缩放 + 卡片绝对定位 + 卡头拖拽换位 + 右下缩放胶囊。
// renderCard(card, index) 返回卡片内容，位置与序号由画布托管；
// focus（card.key）存在时其余卡片为幽灵态，点击可聚焦。
export function StudioBoardCanvas({ cards, canvas, onMoveCard, onPatchCard, onFocusCard, label, renderCard }) {
  const canvasWidth = canvas.canvasProps.ref?.current?.clientWidth || 880
  const slotOf = (card, index) => (Number.isFinite(card?.x) && Number.isFinite(card?.y) ? { x: card.x, y: card.y } : defaultCardSlot(index, canvasWidth))
  const startCardDrag = (event, card) => {
    if (event.button !== 0 || canvas.focus && card.key !== canvas.focus) return
    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const from = slotOf(card, cards.findIndex(item => item.key === card.key))
    let latest = { x: from.x, y: from.y }
    let moved = false
    const node = event.currentTarget?.closest?.('.ws-studio-canvas-card')
    const onMove = moveEv => {
      const dx = (moveEv.clientX - startX) / Math.max(0.2, canvas.zoom)
      const dy = (moveEv.clientY - startY) / Math.max(0.2, canvas.zoom)
      if (!moved && Math.hypot(dx, dy) * canvas.zoom < 3) return
      moved = true
      node?.classList.add('is-dragging')
      node?.style.setProperty('--drag-x', `${from.x + dx}px`)
      node?.style.setProperty('--drag-y', `${from.y + dy}px`)
      latest = { x: from.x + dx, y: from.y + dy }
    }
    const onUp = () => {
      node?.classList.remove('is-dragging')
      if (moved) {
        const fromIndex = cards.findIndex(item => item.key === card.key)
        // 落点离哪张卡中心最近就排到哪张的位置（拖拽即换位）
        let targetIndex = -1
        let best = Infinity
        cards.forEach((item, index) => {
          if (index === fromIndex) return
          const d = cardDistance(latest, slotOf(item, index))
          if (d < best) { best = d; targetIndex = index }
        })
        onPatchCard?.(card.key, { x: Math.round(latest.x), y: Math.round(latest.y) })
        if (targetIndex >= 0 && best < CARD_W + CARD_GAP_X) onMoveCard?.(card.key, targetIndex)
      }
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const resetLayout = () => cards.forEach((card, index) => {
    const slot = defaultCardSlot(index, canvasWidth)
    onPatchCard?.(card.key, { x: slot.x, y: slot.y })
  })
  return (
    <div {...canvas.canvasProps} aria-label={label || '分镜画布'}>
      <div ref={canvas.worldRef} className="ws-studio-canvas-world" style={{ transform: `translate3d(${canvas.panX ?? 0}px, ${canvas.panY ?? 0}px, 0) scale(${canvas.zoom})`, transformOrigin: '0 0' }}>
        {cards.map((card, index) => {
          const slot = slotOf(card, index)
          const ghost = Boolean(canvas.focus) && card.key !== canvas.focus
          return (
            <div
              key={card.key}
              className={`ws-studio-canvas-card${ghost ? ' is-ghost' : ''}${canvas.focus === card.key ? ' is-focus' : ''}`}
              style={{ left: slot.x, top: slot.y, width: CARD_W, ['--drag-x']: `${slot.x}px`, ['--drag-y']: `${slot.y}px` }}
              onClick={() => ghost && onFocusCard?.(card.key)}
            >
              <div className="ws-studio-canvas-card-head" onMouseDown={event => startCardDrag(event, card)} title={ghost ? '点击聚焦本页' : '拖动调整位置，拖到别的卡上即换位'}>
                <span className="ws-studio-canvas-grip" aria-hidden="true">{ghost ? '◌' : '⠿'}</span>
                <span className="ws-studio-canvas-card-no">{String(index + 1).padStart(2, '0')}</span>
                <span className="ws-studio-canvas-card-title">{card.title || '未命名'}</span>
                {ghost && <span className="ws-studio-canvas-card-hint">点击聚焦</span>}
              </div>
              <div className="ws-studio-canvas-card-body">{ghost ? null : renderCard(card, index)}</div>
            </div>
          )
        })}
      </div>
      <div className="ws-studio-canvas-hud" role="group" aria-label="画布缩放">
        <button type="button" onClick={() => canvas.zoomAroundPoint(canvas.zoom - 0.1)} aria-label="缩小">−</button>
        <span>{Math.round(canvas.zoom * 100)}%</span>
        <button type="button" onClick={() => canvas.zoomAroundPoint(canvas.zoom + 0.1)} aria-label="放大">+</button>
        <button type="button" onClick={canvas.fitCanvas} aria-label="适配画布">适配</button>
        <button type="button" onClick={resetLayout} aria-label="整理排布">整理</button>
      </div>
      <span className="ws-studio-canvas-tip">滚轮平移 · Ctrl+滚轮缩放 · 空格抓手 · 拖卡头换位</span>
    </div>
  )
}
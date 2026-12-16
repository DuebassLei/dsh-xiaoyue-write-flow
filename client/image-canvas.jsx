// client/image-canvas.jsx
// 全屏暗房画布：标注（框选 / 箭头 / 编号 / 文字）、AI 局部重绘（画笔/矩形 mask）、整图改写、前后对比与版本链。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { brushRadius, maskDataUrl, paintStrokes, renderMaskOverlay } from './canvas-mask.js'
import { ANNOTATION_COLORS, applyResize, canvasReducer, createCanvasState, hitTest, nextLabelNumber, resizeHandleHit, STROKE_SCALES } from './canvas-model.js'
import { drawLayers, drawSelection, flattenToPng } from './canvas-render.js'
import { cardKind, KIND_LABELS } from './library-model.js'
import { apiUrl } from './runtime.js'
import { confirmAction, libraryPost, postJson, setState, toast, uploadLibraryImage, useStudio } from './state.js'

const TOOLS = [
  { id: 'select', label: '选择', key: 'V' },
  { id: 'rect', label: '纯框', key: 'R' },
  { id: 'nrect', label: '序号框', key: 'B' },
  { id: 'arrow', label: '箭头', key: 'A' },
  { id: 'label', label: '编号', key: 'N' },
  { id: 'text', label: '文字', key: 'T' },
  { id: 'mosaic', label: '打码', key: 'M' },
]

const INPAINT_TOOLS = [
  { id: 'brush', label: '画笔', key: 'B' },
  { id: 'eraser', label: '橡皮', key: 'E' },
  { id: 'rect', label: '框选', key: 'R' },
]

const COLOR_META = {
  '#C9643E': '品牌橙',
  '#1B1A17': '徽墨',
  '#FFFFFF': '宣白',
}

const STROKE_LABELS = ['细线', '标准', '粗线']

function ToolIcon({ id }) {
  return (
    <svg className="ws-canvas-tool-svg" viewBox="0 0 24 24" aria-hidden="true">
      {id === 'select' ? <path d="M5.5 3.5l13 7.5-5.6 1.7-2.6 5.8z" /> : null}
      {id === 'rect' ? <rect x="4" y="6" width="16" height="12" rx="1.5" /> : null}
      {id === 'nrect' ? (
        <>
          <path d="M11 6h7.5A1.5 1.5 0 0 1 20 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V11" />
          <circle cx="6.5" cy="6.5" r="3.2" />
        </>
      ) : null}
      {id === 'arrow' ? <path d="M5 19L19 5M10.5 5H19v8.5" /> : null}
      {id === 'label' ? <><circle cx="12" cy="12" r="8" /><path d="M11 9.2l1.5-1.2v8" /></> : null}
      {id === 'text' ? <path d="M5.5 6.5V4.5h13v2M12 4.5v15M9 19.5h6" /> : null}
      {id === 'mosaic' ? <path d="M4 4h5v5H4zM15 4h5v5h-5zM9.5 9.5h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z" /> : null}
      {id === 'brush' ? <><path d="M14.5 4.5l5 5-9.5 9.5H5v-5z" /><path d="M12.5 6.5l5 5" /></> : null}
      {id === 'eraser' ? <><path d="M8 19.5h11.5" /><path d="M4.5 14.5l8.8-8.8a1.5 1.5 0 0 1 2.1 0l3.9 3.9a1.5 1.5 0 0 1 0 2.1l-6.3 6.3H8l-3.5-3.5z" /></> : null}
      {id === 'marquee' ? <path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5" /> : null}
      {id === 'clear' ? <path d="M5 7h14M9.5 7V4.5h5V7M7.5 7l.9 12.5h7.2L16.5 7" /> : null}
      {id === 'rewrite' ? <><path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5" /><rect x="8.5" y="8.5" width="7" height="7" rx="1" /></> : null}
    </svg>
  )
}

const INPAINT_PRESETS = ['抹除物体', '换成干净背景', '去掉多余文字', '修复细节']
const REWRITE_PRESETS = ['换成水彩', '改成冷色调', '去掉画面里的文字']

const ORIGIN_LABELS = {
  snapshot: '原图',
  generate: '文生图',
  img2img: '图生图',
  upload: '上传',
  refine: '标注精修',
  inpaint: '局部重绘',
  rewrite: '整图改写',
}

const MAX_ANNOTATIONS = 200

function bindingMatchesLead(binding, lead) {
  if (!lead) return false
  if (lead.kind === 'body') return Boolean(binding.appliedUrl && binding.appliedUrl === lead.url)
  if (lead.kind === 'inline') return Boolean(binding.appliedAssetId && binding.appliedAssetId === lead.ref?.assetId)
  if (lead.kind === 'cover') {
    const boundId = binding.appliedImageId || binding.imageId
    return Boolean(boundId && boundId === lead.ref?.imageId)
  }
  return false
}

function resolveInitialAsset(card) {
  if (card.lead?.kind === 'asset') return card.lead
  const targets = card.lead?.kind === 'cover' ? ['apply', 'cover'] : ['apply']
  let best = null
  let bestAt = ''
  for (const item of card.versions ?? []) {
    if (item.kind !== 'asset') continue
    for (const binding of item.bindings ?? []) {
      if (!targets.includes(binding.target)) continue
      if (!bindingMatchesLead(binding, card.lead)) continue
      const at = String(binding.at ?? item.createdAt ?? '')
      if (!best || at >= bestAt) {
        best = item
        bestAt = at
      }
    }
  }
  return best
}

export function ImageCanvas({ card, initialEdit = null, onClose }) {
  const library = useStudio(s => s.library)
  const cloudinaryReady = Boolean(useStudio(s => s.data?.cloudinaryReady))
  const confirmOpen = Boolean(useStudio(s => s.confirmDialog))
  const initialAsset = React.useMemo(() => {
    if (initialEdit?.assetId) {
      const matched = (card.versions ?? []).find(item => item.kind === 'asset' && item.ref?.assetId === initialEdit.assetId)
      if (matched) return matched
      return { kind: 'asset', ref: { kind: 'asset', assetId: initialEdit.assetId }, baseAssetId: initialEdit.assetId, annotations: [] }
    }
    return resolveInitialAsset(card)
  }, [card, initialEdit])
  const [assetId, setAssetId] = React.useState(initialAsset ? initialAsset.ref.assetId : null)
  const [baseAssetId, setBaseAssetId] = React.useState(initialAsset ? (initialAsset.baseAssetId || initialAsset.ref.assetId) : null)
  const [image, setImage] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [tool, setTool] = React.useState('rect')
  const [state, dispatch] = React.useReducer(canvasReducer, null)
  const [tab, setTab] = React.useState(initialEdit?.mode === 'inpaint' || initialEdit?.mode === 'rewrite' ? initialEdit.mode : 'annotate')
  const [saving, setSaving] = React.useState(false)
  const [applyingId, setApplyingId] = React.useState(null)
  const [textDraft, setTextDraft] = React.useState(null)

  // Phase 4: AI 局部重绘 / 整图改写 / 对比状态
  const [maskHistory, setMaskHistory] = React.useState({ strokes: [], redo: [] })
  const strokes = maskHistory.strokes
  const maskRedo = maskHistory.redo
  const [maskCoverage, setMaskCoverage] = React.useState(0)
  const [restoredMask, setRestoredMask] = React.useState(initialEdit?.mode === 'inpaint' ? (initialEdit.mask || null) : null)
  const [restoredMaskImg, setRestoredMaskImg] = React.useState(null)
  const [maskMode, setMaskMode] = React.useState('brush')
  const [brushScale, setBrushScale] = React.useState(1)
  const [instruction, setInstruction] = React.useState(initialEdit?.instruction || '')
  const [activeJobMeta, setActiveJobMeta] = React.useState(null)
  const [submittingEdit, setSubmittingEdit] = React.useState(false)
  const [compare, setCompare] = React.useState(null)
  const [applyPop, setApplyPop] = React.useState(null)

  const rootRef = React.useRef(null)
  const popRef = React.useRef(null)
  const overlayRef = React.useRef(null)
  const maskCanvasRef = React.useRef(null)
  const brushCursorRef = React.useRef(null)
  const compareBoardRef = React.useRef(null)
  const textInputRef = React.useRef(null)
  const drag = React.useRef(null)
  const maskDrag = React.useRef(null)
  const compareDrag = React.useRef(false)
  const retryJobIdRef = React.useRef(initialEdit?.retryJobId ?? null)

  const rawChainItems = React.useMemo(() => {
    const items = (library?.items ?? []).filter(item => item.chainKey === card.chainKey)
    return items.length ? items : card.versions
  }, [library, card])

  const liveLead = React.useMemo(
    () => rawChainItems.find(item => item.inUse) ?? card.lead,
    [rawChainItems, card.lead],
  )

  const chainItems = React.useMemo(() => {
    const assets = rawChainItems
      .filter(item => item.kind === 'asset')
      .sort((a, b) => Number(b.origin === 'snapshot') - Number(a.origin === 'snapshot') || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
    return assets.length ? assets : rawChainItems
  }, [rawChainItems])

  const liveAssetId = React.useMemo(() => {
    if (!liveLead) return null
    if (liveLead.kind === 'asset') return liveLead.ref?.assetId ?? null
    const targets = liveLead.kind === 'cover' ? ['apply', 'cover'] : ['apply']
    let best = null
    let bestAt = ''
    for (const item of chainItems) {
      if (item.kind !== 'asset') continue
      for (const binding of item.bindings ?? []) {
        if (!targets.includes(binding.target)) continue
        if (!bindingMatchesLead(binding, liveLead)) continue
        const at = String(binding.at ?? item.createdAt ?? '')
        if (!best || at >= bestAt) {
          best = item
          bestAt = at
        }
      }
    }
    if (best) return best.ref.assetId
    const snap = chainItems.find(item => item.origin === 'snapshot')
    return snap ? snap.ref.assetId : null
  }, [chainItems, liveLead])

  const activeJob = React.useMemo(
    () => (activeJobMeta?.id ? (library?.jobs ?? []).find(job => job.id === activeJobMeta.id) ?? null : null),
    [library, activeJobMeta],
  )

  const canApplyChain = !String(card.chainKey).startsWith('asset:')
  const rootPrefix = String(card.chainKey).split(':')[0]
  const needsCloudinary = rootPrefix === 'body' || (rootPrefix === 'inline' && card.inUse)
  const applyBlocked = needsCloudinary && !cloudinaryReady

  React.useEffect(() => {
    const previous = document.activeElement
    rootRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  const loadAssetImage = React.useCallback(async (displayBaseId, initialLayers = []) => {
    setLoading(true)
    const img = new Image()
    img.decoding = 'async'
    img.src = apiUrl(`dsh-xiaoyue-write-flow/library/file?id=${displayBaseId}`)
    await img.decode()
    setImage(img)
    dispatch({
      type: '__init',
      state: createCanvasState({ width: img.naturalWidth, height: img.naturalHeight, layers: initialLayers }),
    })
    setLoading(false)
  }, [])

  const transcodeDataUrlToPngBlob = async dataUrl => {
    const img = new Image()
    img.decoding = 'async'
    img.src = dataUrl
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx || !canvas.width || !canvas.height) throw new Error('无法解码这张图片。')
    ctx.drawImage(img, 0, 0)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('图片转码失败。')
    return blob
  }

  React.useEffect(() => {
    let alive = true
    const open = async () => {
      let id = assetId
      let baseId = baseAssetId
      let layers = initialAsset?.annotations ?? []
      if (!id) {
        const res = await postJson('library/import', { ref: card.lead.ref })
        if (!alive) return
        if (res.needsTranscode && res.dataUrl) {
          const pngBlob = await transcodeDataUrlToPngBlob(res.dataUrl)
          if (!alive) return
          const uploaded = await uploadLibraryImage(pngBlob, {
            origin: 'snapshot',
            parent: JSON.stringify(card.lead.ref),
          })
          if (!alive) return
          if (!uploaded?.uploadedAssetId) {
            onClose()
            return
          }
          if (res.mimeType === 'image/gif') toast('动图已取首帧进入画布，精修保存后为静态图片')
          id = uploaded.uploadedAssetId
          baseId = uploaded.uploadedAssetId
        } else {
          setState({ library: res.library })
          id = res.assetId
          baseId = res.assetId
        }
        layers = []
        setAssetId(id)
        setBaseAssetId(baseId)
      }
      if (!alive) return
      await loadAssetImage(baseId || id, layers)
    }
    open().catch(err => {
      if (!alive) return
      toast(err.message, true)
      onClose()
    })
    return () => { alive = false }
  }, [])

  // 监听 AI 编辑任务完成 -> 自动打开对比视图（固定使用提交时的源版本作为修改前）
  React.useEffect(() => {
    if (!activeJob || activeJob.status === 'running') return
    if (activeJob.status === 'succeeded' && activeJob.assetIds?.[0]) {
      const nextId = activeJob.assetIds[0]
      const beforeAssetId = activeJobMeta?.sourceAssetId || activeJob.referenceRef?.assetId || assetId
      const beforeIdx = chainItems.findIndex(item => item.kind === 'asset' && item.ref?.assetId === beforeAssetId)
      const afterIdx = chainItems.findIndex(item => item.kind === 'asset' && item.ref?.assetId === nextId)
      const beforeItem = beforeIdx >= 0 ? chainItems[beforeIdx] : null
      setCompare({
        beforeUrl: apiUrl(`dsh-xiaoyue-write-flow/library/file?id=${beforeAssetId}`),
        afterUrl: apiUrl(`dsh-xiaoyue-write-flow/library/file?id=${nextId}`),
        afterAssetId: nextId,
        beforeVer: beforeIdx >= 0 ? `v${beforeIdx + 1}` : '原图',
        beforeLabel: beforeItem?.origin ? (ORIGIN_LABELS[beforeItem.origin] || beforeItem.origin) : '原图',
        afterVer: afterIdx >= 0 ? `v${afterIdx + 1}` : `v${chainItems.length + 1}`,
        afterLabel: ORIGIN_LABELS[activeJob.kind] || '新版本',
        position: 50,
      })
      setMaskHistory({ strokes: [], redo: [] })
      setRestoredMask(null)
      setInstruction('')
      setActiveJobMeta(null)
      toast(activeJob.kind === 'inpaint' ? '局部重绘完成' : '整图改写完成')
    } else if (activeJob.status === 'failed') {
      toast(activeJob.errors?.[0] || 'AI 编辑失败，请重试。', true)
      setActiveJobMeta(null)
    }
  }, [activeJob, activeJobMeta, assetId, chainItems])

  React.useEffect(() => {
    if (!restoredMask) {
      setRestoredMaskImg(null)
      return
    }
    let alive = true
    const img = new Image()
    img.decoding = 'async'
    img.src = restoredMask
    img.decode().then(() => { if (alive) setRestoredMaskImg(img) }).catch(() => { if (alive) setRestoredMaskImg(null) })
    return () => { alive = false }
  }, [restoredMask])

  React.useEffect(() => {
    const canvas = overlayRef.current
    if (!canvas || !state) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const editingId = textDraft?.editId ?? null
    const visibleLayers = editingId ? state.layers.filter(layer => layer.id !== editingId) : state.layers
    drawLayers(ctx, visibleLayers, image)
    const selected = visibleLayers.find(layer => layer.id === state.selectedId)
    if (selected) drawSelection(ctx, selected)
  }, [state, image, textDraft?.editId])

  React.useEffect(() => {
    const canvas = maskCanvasRef.current
    if (!canvas || !state) return
    const ctx = canvas.getContext('2d')
    const { coverage } = renderMaskOverlay(ctx, canvas.width, canvas.height, strokes, restoredMaskImg)
    setMaskCoverage(coverage)
  }, [strokes, restoredMaskImg, state, tab])

  React.useEffect(() => {
    if (!textDraft) return
    const id = requestAnimationFrame(() => {
      const input = textInputRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      if (textDraft.editId) input.select()
    })
    return () => cancelAnimationFrame(id)
  }, [textDraft?.key])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (confirmOpen || event.isComposing || event.keyCode === 229) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key === 'Tab') {
        const box = rootRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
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
        return
      }
      if (event.target.closest?.('input, textarea')) return
      const mod = event.metaKey || event.ctrlKey
      if (compare && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault()
        setCompare(prev => prev && {
          ...prev,
          position: Math.max(0, Math.min(100, prev.position + (event.key === 'ArrowLeft' ? -2 : 2))),
        })
        return
      }
      if (tab === 'inpaint' && !compare && !mod) {
        const upper = event.key.toUpperCase()
        if (upper === 'B') { event.preventDefault(); setMaskMode('brush'); return }
        if (upper === 'E') { event.preventDefault(); setMaskMode('eraser'); return }
        if (upper === 'R') { event.preventDefault(); setMaskMode('rect'); return }
        if (event.key === '[') { event.preventDefault(); setBrushScale(s => Math.max(0.3, Number((s - 0.2).toFixed(2)))); return }
        if (event.key === ']') { event.preventDefault(); setBrushScale(s => Math.min(3, Number((s + 0.2).toFixed(2)))); return }
      }
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (tab === 'inpaint') {
          setMaskHistory(prev => {
            if (event.shiftKey) {
              if (!prev.redo.length) return prev
              return { strokes: [...prev.strokes, prev.redo[0]], redo: prev.redo.slice(1) }
            }
            if (!prev.strokes.length) return prev
            return { strokes: prev.strokes.slice(0, -1), redo: [prev.strokes[prev.strokes.length - 1], ...prev.redo] }
          })
        } else {
          dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
        }
        return
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && tab === 'annotate' && state?.selectedId) {
        event.preventDefault()
        dispatch({ type: 'remove', id: state.selectedId })
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (applyPop) setApplyPop(null)
        else if (textDraft) setTextDraft(null)
        else if (compare) setCompare(null)
        else if (state?.selectedId) dispatch({ type: 'select', id: null })
        else onClose()
        return
      }
      if (tab === 'annotate' && !compare && !mod) {
        const hit = TOOLS.find(item => item.key === event.key.toUpperCase())
        if (hit) setTool(hit.id)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [state?.selectedId, tab, textDraft, compare, applyPop, confirmOpen, onClose])

  React.useEffect(() => {
    if (!applyPop) return
    const onPointerDown = event => {
      if (popRef.current?.contains(event.target) || event.target.closest?.('[data-apply-trigger]')) return
      setApplyPop(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [applyPop])

  const toImage = (event, target) => {
    const rect = target.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * state.width,
      y: ((event.clientY - rect.top) / rect.height) * state.height,
    }
  }

  const openTextEditor = layer => {
    if (!layer || layer.type !== 'text') return
    if (layer.hidden) dispatch({ type: 'update', id: layer.id, patch: { hidden: false } })
    dispatch({ type: 'select', id: layer.id })
    setTextDraft({ key: Date.now(), editId: layer.id, x: layer.x, y: layer.y, text: layer.text ?? '' })
  }

  const commitTextDraft = () => {
    if (!textDraft) return
    const text = textDraft.text.trim()
    if (textDraft.editId) {
      if (!text) dispatch({ type: 'remove', id: textDraft.editId })
      else {
        const prev = state?.layers.find(layer => layer.id === textDraft.editId)
        if (prev && prev.text !== text) dispatch({ type: 'update', id: textDraft.editId, patch: { text } })
      }
    } else if (text) {
      dispatch({ type: 'add', layer: { type: 'text', x: textDraft.x, y: textDraft.y, text } })
    }
    setTextDraft(null)
  }

  const onCanvasDoubleClick = event => {
    if (!state || tab !== 'annotate' || compare) return
    const p = toImage(event, overlayRef.current)
    const hit = hitTest(state.layers, p.x, p.y)
    if (hit?.type === 'text') {
      event.preventDefault()
      openTextEditor(hit)
    }
  }

  // 标注画布指针交互
  const onPointerDown = event => {
    if (!state || tab !== 'annotate' || compare) return
    if (textDraft) commitTextDraft()
    const p = toImage(event, overlayRef.current)
    if (tool === 'text') {
      event.preventDefault()
      setTextDraft({ key: Date.now(), x: p.x, y: p.y, text: '' })
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (tool === 'select') {
      const selectedLayer = state.layers.find(item => item.id === state.selectedId)
      const handleRadius = Math.max(14, state.width / 80)
      const handle = resizeHandleHit(selectedLayer, p.x, p.y, handleRadius)
      if (handle) {
        drag.current = { mode: 'resize', id: selectedLayer.id, handle, origin: selectedLayer }
        return
      }
      const hit = hitTest(state.layers, p.x, p.y)
      dispatch({ type: 'select', id: hit?.id ?? null })
      if (hit) drag.current = { mode: 'move', id: hit.id, from: p, origin: hit }
      return
    }
    if (tool === 'label') {
      dispatch({ type: 'add', layer: { type: 'label', x: p.x, y: p.y } })
      return
    }
    const layer = tool === 'rect'
      ? { type: 'rect', x: p.x, y: p.y, w: 1, h: 1 }
      : tool === 'nrect'
        ? { type: 'rect', x: p.x, y: p.y, w: 1, h: 1, numbered: true }
        : tool === 'mosaic'
          ? { type: 'mosaic', x: p.x, y: p.y, w: 1, h: 1 }
          : { type: 'arrow', x1: p.x, y1: p.y, x2: p.x + 1, y2: p.y + 1 }
    dispatch({ type: 'add', layer })
    drag.current = { mode: 'draw', from: p }
  }

  const onPointerMove = event => {
    if (!state) return
    const p = toImage(event, overlayRef.current)
    if (!drag.current) {
      if (tool === 'select' && overlayRef.current) {
        const selectedLayer = state.layers.find(item => item.id === state.selectedId)
        const handle = resizeHandleHit(selectedLayer, p.x, p.y, Math.max(14, state.width / 80))
        overlayRef.current.style.cursor = handle === 'nw' || handle === 'se'
          ? 'nwse-resize'
          : handle === 'ne' || handle === 'sw'
            ? 'nesw-resize'
            : hitTest(state.layers, p.x, p.y)
              ? 'move'
              : 'default'
      } else if (overlayRef.current) {
        overlayRef.current.style.cursor = tool === 'text' ? 'text' : 'crosshair'
      }
      return
    }
    const id = drag.current.id ?? state.selectedId
    if (drag.current.mode === 'draw') {
      const { from } = drag.current
      const layer = state.layers.find(item => item.id === id)
      if (!layer) return
      const patch = layer.type === 'rect' || layer.type === 'mosaic'
        ? { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }
        : { x2: p.x, y2: p.y }
      dispatch({ type: 'update', id, patch, transient: true })
    } else if (drag.current.mode === 'resize') {
      const patch = applyResize(drag.current.origin, drag.current.handle, p.x, p.y)
      dispatch({ type: 'update', id, patch, transient: true })
    } else {
      const dx = p.x - drag.current.from.x
      const dy = p.y - drag.current.from.y
      const o = drag.current.origin
      const patch = o.type === 'arrow'
        ? { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy }
        : { x: o.x + dx, y: o.y + dy }
      dispatch({ type: 'update', id, patch, transient: true })
    }
  }

  const onPointerUp = () => {
    if (!drag.current) return
    drag.current = null
    dispatch({ type: 'commit' })
  }

  // 局部重绘 mask 指针交互与实时笔刷光环
  const updateBrushCursor = event => {
    const el = brushCursorRef.current
    const canvas = maskCanvasRef.current
    if (!el || !canvas || !state || maskMode === 'rect') {
      if (el) el.style.opacity = '0'
      return
    }
    const rect = canvas.getBoundingClientRect()
    if (!rect.width) return
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const dia = Math.max(8, (brushRadius(state.width, state.height, brushScale) * 2 / state.width) * rect.width)
    el.style.opacity = '1'
    el.style.width = `${dia}px`
    el.style.height = `${dia}px`
    el.style.transform = `translate3d(${x - dia / 2}px, ${y - dia / 2}px, 0)`
  }

  const hideBrushCursor = () => {
    if (brushCursorRef.current) brushCursorRef.current.style.opacity = '0'
  }

  const clearMask = () => {
    setMaskHistory({ strokes: [], redo: [] })
    setRestoredMask(null)
  }

  const undoMask = () => {
    setMaskHistory(prev => {
      if (!prev.strokes.length) return prev
      return { strokes: prev.strokes.slice(0, -1), redo: [prev.strokes[prev.strokes.length - 1], ...prev.redo] }
    })
  }

  const redoMask = () => {
    setMaskHistory(prev => {
      if (!prev.redo.length) return prev
      return { strokes: [...prev.strokes, prev.redo[0]], redo: prev.redo.slice(1) }
    })
  }

  const onMaskDown = event => {
    if (!state || tab !== 'inpaint' || compare || activeJob) return
    event.currentTarget.setPointerCapture(event.pointerId)
    updateBrushCursor(event)
    const p = toImage(event, maskCanvasRef.current)
    if (maskMode === 'rect') {
      maskDrag.current = { mode: 'rect', from: p }
      setMaskHistory(prev => ({ strokes: [...prev.strokes, { rect: { x: p.x, y: p.y, w: 1, h: 1 } }], redo: [] }))
    } else {
      const r = brushRadius(state.width, state.height, brushScale)
      const erase = maskMode === 'eraser'
      maskDrag.current = { mode: erase ? 'eraser' : 'brush', r }
      setMaskHistory(prev => ({ strokes: [...prev.strokes, { points: [[p.x, p.y]], r, ...(erase ? { erase: true } : {}) }], redo: [] }))
    }
  }

  const onMaskMove = event => {
    updateBrushCursor(event)
    if (!maskDrag.current || !state) return
    const p = toImage(event, maskCanvasRef.current)
    if (maskDrag.current.mode === 'rect') {
      const { from } = maskDrag.current
      const rect = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }
      setMaskHistory(prev => ({ ...prev, strokes: [...prev.strokes.slice(0, -1), { rect }] }))
    } else {
      setMaskHistory(prev => {
        const last = prev.strokes[prev.strokes.length - 1]
        if (!last?.points) return prev
        return { ...prev, strokes: [...prev.strokes.slice(0, -1), { ...last, points: [...last.points, [p.x, p.y]] }] }
      })
    }
  }

  const onMaskUp = () => {
    maskDrag.current = null
  }

  // 对比滑杆拖动
  const updateComparePos = clientX => {
    const board = compareBoardRef.current
    if (!board) return
    const rect = board.getBoundingClientRect()
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
    setCompare(prev => prev && { ...prev, position: Math.round(pct) })
  }

  const saveAnnotations = async () => {
    if (!state?.layers.length || !image || !assetId) return
    if (state.layers.length > MAX_ANNOTATIONS) {
      toast(`标注最多 ${MAX_ANNOTATIONS} 个，请先删减后再保存。`, true)
      return
    }
    setSaving(true)
    try {
      const cleanBaseId = baseAssetId || assetId
      const blob = await flattenToPng(image, state.layers)
      const parent = JSON.stringify({ kind: 'asset', assetId })
      const res = await uploadLibraryImage(blob, { origin: 'refine', parent })
      if (res?.uploadedAssetId) {
        const saved = await libraryPost('library/annotate', {
          assetId: res.uploadedAssetId,
          baseAssetId: cleanBaseId,
          annotations: state.layers,
        })
        if (saved) {
          setAssetId(res.uploadedAssetId)
          setBaseAssetId(cleanBaseId)
          toast('已存为新版本')
        } else {
          await libraryPost('library/delete', { assetId: res.uploadedAssetId })
        }
      }
    } catch (err) {
      toast(err.message, true)
    } finally {
      setSaving(false)
    }
  }

  const buildInpaintMask = async () => {
    if (restoredMask && !strokes.length) return restoredMask
    if (restoredMask && strokes.length) {
      let img = restoredMaskImg
      if (!img) {
        img = new Image()
        img.decoding = 'async'
        img.src = restoredMask
        await img.decode()
      }
      const canvas = document.createElement('canvas')
      canvas.width = state.width
      canvas.height = state.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, state.width, state.height)
      paintStrokes(ctx, strokes, '#ffffff')
      return canvas.toDataURL('image/png')
    }
    return maskDataUrl(state.width, state.height, strokes)
  }

  const submitEdit = async event => {
    event.preventDefault()
    if (!assetId || !state || !instruction.trim() || submittingEdit || activeJob) return
    if (tab === 'inpaint' && !strokes.some(stroke => !stroke.erase) && !restoredMask) return
    setSubmittingEdit(true)
    const submittedAssetId = assetId
    try {
      const payload = {
        ref: { kind: 'asset', assetId: submittedAssetId },
        mode: tab,
        instruction: instruction.trim(),
        ...(tab === 'inpaint' ? { mask: await buildInpaintMask() } : {}),
        ...(retryJobIdRef.current ? { retryJobId: retryJobIdRef.current } : {}),
      }
      const res = await libraryPost('library/edit', payload)
      if (res?.jobId) {
        retryJobIdRef.current = null
        setActiveJobMeta({ id: res.jobId, sourceAssetId: submittedAssetId })
      }
    } catch (err) {
      toast(err.message, true)
    } finally {
      setSubmittingEdit(false)
    }
  }

  const switchVersion = async item => {
    if (item.kind !== 'asset' || isDeveloping || submittingEdit) return
    const id = item.ref.assetId
    if (id === assetId && !compare) return
    const nextBaseId = item.baseAssetId || id
    setCompare(null)
    setApplyPop(null)
    setMaskHistory({ strokes: [], redo: [] })
    setRestoredMask(null)
    setAssetId(id)
    setBaseAssetId(nextBaseId)
    setTextDraft(null)
    try {
      await loadAssetImage(nextBaseId, item.annotations ?? [])
    } catch (err) {
      toast(err.message, true)
    }
  }

  const applyVersion = async id => {
    if (applyingId) return
    setApplyingId(id)
    try {
      const done = await libraryPost('library/apply', { assetId: id })
      if (done) {
        setApplyPop(null)
        toast('已应用到文章')
      }
    } finally {
      setApplyingId(null)
    }
  }

  const openApplyPop = id => {
    if (applyBlocked) {
      onClose()
      setState({ dialog: 'settings' })
      return
    }
    if (!id) return
    setApplyPop(prev => (prev?.assetId === id ? null : { assetId: id }))
  }

  const toggleCompare = () => {
    if (compare) {
      setCompare(null)
      setApplyPop(null)
      return
    }
    if (chainItems.length < 2) return
    const currentIdx = chainItems.findIndex(item => item.kind === 'asset' && item.ref?.assetId === assetId)
    const beforeIdx = 0
    const afterIdx = currentIdx > 0 ? currentIdx : chainItems.length - 1
    const beforeItem = chainItems[beforeIdx]
    const afterItem = chainItems[afterIdx]
    if (!beforeItem || !afterItem || beforeIdx === afterIdx) return
    setApplyPop(null)
    setCompare({
      beforeUrl: apiUrl(beforeItem.url),
      afterUrl: apiUrl(afterItem.url),
      afterAssetId: afterItem.kind === 'asset' ? afterItem.ref.assetId : null,
      beforeVer: `v${beforeIdx + 1}`,
      beforeLabel: beforeItem.origin ? (ORIGIN_LABELS[beforeItem.origin] || beforeItem.origin) : '原图',
      afterVer: `v${afterIdx + 1}`,
      afterLabel: afterItem.origin ? (ORIGIN_LABELS[afterItem.origin] || afterItem.origin) : (KIND_LABELS[afterItem.kind] || '新版本'),
      position: 50,
    })
  }

  const continueEditingCompare = async () => {
    if (!compare?.afterAssetId) return
    const nextId = compare.afterAssetId
    const matched = chainItems.find(item => item.kind === 'asset' && item.ref?.assetId === nextId)
    const nextBaseId = matched?.baseAssetId || nextId
    setCompare(null)
    setApplyPop(null)
    setAssetId(nextId)
    setBaseAssetId(nextBaseId)
    await loadAssetImage(nextBaseId, matched?.annotations ?? [])
  }

  const discardCompare = async () => {
    if (!compare?.afterAssetId) return
    const ok = await confirmAction('这一版会从素材库删除，原图不受影响。', {
      title: '丢弃这一版',
      confirmText: '丢弃',
      danger: true,
    })
    if (!ok) return
    const done = await libraryPost('library/delete', { assetId: compare.afterAssetId })
    if (done) {
      setCompare(null)
      setApplyPop(null)
      toast('已丢弃这一版')
    }
  }

  const ar = state ? state.width / state.height : 1.6
  const kindLabel = KIND_LABELS[cardKind(card)] || '图片'
  const isDeveloping = Boolean(activeJob && activeJob.status === 'running')
  const hasMask = Boolean(strokes.some(stroke => !stroke.erase) || restoredMask)
  const maskCoverageText = maskCoverage > 0 ? `${maskCoverage.toFixed(1)}%` : '< 0.1%'
  const brushPx = state ? brushRadius(state.width, state.height, brushScale) * 2 : Math.round(brushScale * 56)
  const currentItem = chainItems.find(item => item.kind === 'asset' && item.ref?.assetId === assetId) ?? null
  const topApplyId = compare?.afterAssetId || (currentItem && currentItem.origin !== 'snapshot' ? assetId : null)
  const applyPopData = React.useMemo(() => {
    if (!applyPop?.assetId) return null
    const targetIdx = chainItems.findIndex(item => item.kind === 'asset' && item.ref?.assetId === applyPop.assetId)
    if (targetIdx < 0) return null
    const targetItem = chainItems[targetIdx]
    const liveIdx = liveAssetId ? chainItems.findIndex(item => item.kind === 'asset' && item.ref?.assetId === liveAssetId) : -1
    const liveItem = liveIdx >= 0 ? chainItems[liveIdx] : liveLead
    const heading = rootPrefix === 'cover'
      ? '换掉这篇的头条封面？'
      : rootPrefix === 'inline'
        ? '换掉这篇的正文插图？'
        : '换掉这篇的正文图片？'
    const targetVer = `v${targetIdx + 1}`
    const liveVer = liveIdx >= 0 ? `v${liveIdx + 1}` : '原图'
    const targetLabel = targetItem.origin ? (ORIGIN_LABELS[targetItem.origin] || targetItem.origin) : '新版本'
    return {
      assetId: applyPop.assetId,
      heading,
      articleTitle: cleanDisplayTitle(card.articleTitle) || '这篇文章',
      liveUrl: apiUrl(liveItem.url),
      liveVer,
      targetUrl: apiUrl(targetItem.url),
      targetVer,
      targetLabel,
    }
  }, [applyPop, chainItems, card, rootPrefix])

  return (
    <div ref={rootRef} tabIndex={-1} className="ws-canvas" role="dialog" aria-modal="true" aria-label="画布精修">
      <header className="ws-canvas-top" data-window-drag="">
        <div className="ws-canvas-left">
          <button type="button" className="ws-canvas-back" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8 10 12.5" /></svg>
            <span>图库</span>
          </button>
          <span className="ws-canvas-vsep" aria-hidden="true" />
          <div className="ws-canvas-title">
            <b>{kindLabel}</b>
            <span>{cleanDisplayTitle(card.articleTitle || card.lead.title) || '散页素材'}</span>
          </div>
        </div>
        <div className="ws-canvas-tabs" role="tablist" aria-label="精修方式">
          {[['annotate', '标注'], ['inpaint', '局部重绘'], ['rewrite', '整图改写']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'is-on' : ''}
              onClick={() => { setTab(id); setCompare(null); setApplyPop(null) }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ws-canvas-right">
          {(tab === 'annotate' || tab === 'inpaint') && !compare ? (
            <>
              <button
                type="button"
                className="ws-canvas-ico"
                aria-label="撤销"
                data-tip="撤销 · ⌘Z"
                disabled={tab === 'inpaint' ? !strokes.length : !state?.past.length}
                onClick={tab === 'inpaint' ? undoMask : () => dispatch({ type: 'undo' })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7H4v5M4 12a8 8 0 1 1 2.3 5.6" /></svg>
              </button>
              <button
                type="button"
                className="ws-canvas-ico"
                aria-label="重做"
                data-tip="重做 · ⇧⌘Z"
                disabled={tab === 'inpaint' ? !maskRedo.length : !state?.future.length}
                onClick={tab === 'inpaint' ? redoMask : () => dispatch({ type: 'redo' })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 7h5v5M20 12a8 8 0 1 0-2.3 5.6" /></svg>
              </button>
              <span className="ws-canvas-vsep" aria-hidden="true" />
            </>
          ) : null}
          {chainItems.length >= 2 ? (
            <button
              type="button"
              className={`ws-lib-btn is-line${compare ? ' is-on' : ''}`}
              aria-pressed={Boolean(compare)}
              disabled={isDeveloping || submittingEdit}
              onClick={toggleCompare}
            >
              对比
            </button>
          ) : null}
          {tab === 'annotate' && !compare ? (
            <button type="button" className={canApplyChain ? 'ws-lib-btn is-line' : 'ws-lib-btn is-dark'} disabled={!state?.layers.length || saving} onClick={saveAnnotations}>
              {saving ? '保存中…' : '存为新版本'}
            </button>
          ) : null}
          {canApplyChain ? (
            applyBlocked ? (
              <button type="button" className="ws-lib-btn is-line" onClick={() => { onClose(); setState({ dialog: 'settings' }) }}>需先配图床</button>
            ) : (
              <button
                type="button"
                data-apply-trigger=""
                className="ws-lib-btn is-dark"
                disabled={!topApplyId || Boolean(applyingId) || isDeveloping}
                title={topApplyId ? '应用到文章' : '当前是原图，保存或生成新版本后可应用'}
                onClick={() => openApplyPop(topApplyId)}
              >
                {applyingId ? '应用中…' : '用到文章'}
              </button>
            )
          ) : null}
        </div>
        {applyPopData ? (
          <div ref={popRef} className="ws-canvas-pop" role="dialog" aria-label="确认用到文章">
            <h4>{applyPopData.heading}</h4>
            <p>《{applyPopData.articleTitle}》会改用 {applyPopData.targetVer}。{applyPopData.liveVer} 留在版本链里，想换回来点一下就行。</p>
            <div className="ws-canvas-pop-swap">
              <figure>
                <img src={applyPopData.liveUrl} alt={applyPopData.liveVer} />
                <figcaption>{applyPopData.liveVer} · 现在</figcaption>
              </figure>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              <figure>
                <img src={applyPopData.targetUrl} alt={applyPopData.targetVer} />
                <figcaption>{applyPopData.targetVer} · {applyPopData.targetLabel}</figcaption>
              </figure>
            </div>
            <div className="ws-canvas-pop-actions">
              <button type="button" className="ws-lib-btn is-line" onClick={() => setApplyPop(null)}>再想想</button>
              <button type="button" className="ws-lib-btn is-dark" disabled={Boolean(applyingId)} onClick={() => applyVersion(applyPopData.assetId)}>
                {applyingId === applyPopData.assetId ? '应用中…' : '换上'}
              </button>
            </div>
          </div>
        ) : null}
      </header>

      <aside className="ws-canvas-tools" aria-label="画布工具">
        {tab === 'annotate' ? (
          <>
            {TOOLS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-canvas-tool${tool === item.id ? ' is-on' : ''}`}
                aria-label={`${item.label}（${item.key}）`}
                aria-pressed={tool === item.id}
                data-tip={`${item.label} · ${item.key}`}
                onClick={() => setTool(item.id)}
              >
                <ToolIcon id={item.id} />
                <kbd>{item.key}</kbd>
              </button>
            ))}
            <div className="ws-canvas-tsep" aria-hidden="true" />
            <div className="ws-canvas-swatches" role="group" aria-label="标注颜色">
              {ANNOTATION_COLORS.map(color => (
                <button
                  key={color}
                  type="button"
                  className={`ws-canvas-swatch${state?.color === color ? ' is-on' : ''}`}
                  style={{ '--swatch': color }}
                  aria-label={COLOR_META[color] || color}
                  aria-pressed={state?.color === color}
                  data-tip={COLOR_META[color] || color}
                  onClick={() => dispatch({ type: 'color', color })}
                />
              ))}
            </div>
            <div className="ws-canvas-tsep" aria-hidden="true" />
            <div className="ws-canvas-widths" role="group" aria-label="线条粗细">
              {STROKE_SCALES.map((scale, idx) => {
                const on = Math.abs((state?.strokeScale ?? 1) - scale) < 0.05
                return (
                  <button
                    key={scale}
                    type="button"
                    className={`ws-canvas-wbtn${on ? ' is-on' : ''}`}
                    aria-label={STROKE_LABELS[idx]}
                    aria-pressed={on}
                    data-tip={STROKE_LABELS[idx]}
                    onClick={() => dispatch({ type: 'stroke-scale', scale })}
                  >
                    <i style={{ height: `${idx === 0 ? 2 : idx === 1 ? 3.5 : 5.5}px` }} />
                  </button>
                )
              })}
            </div>
          </>
        ) : tab === 'inpaint' ? (
          <>
            {INPAINT_TOOLS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-canvas-tool${maskMode === item.id ? ' is-on' : ''}`}
                aria-label={`${item.label}（${item.key}）`}
                aria-pressed={maskMode === item.id}
                data-tip={`${item.label} · ${item.key}`}
                onClick={() => setMaskMode(item.id)}
              >
                <ToolIcon id={item.id === 'rect' ? 'marquee' : item.id} />
                <kbd>{item.key}</kbd>
              </button>
            ))}
            <div className="ws-canvas-tsep" aria-hidden="true" />
            <div className="ws-canvas-brush-wrap" data-tip="笔刷大小 · [ / ]">
              <input
                type="range"
                min="0.3"
                max="3"
                step="0.1"
                value={brushScale}
                aria-label="笔刷大小"
                onChange={event => setBrushScale(Number(event.target.value))}
                className="ws-canvas-brush-range"
              />
              <span className="ws-canvas-brush-val">{brushPx}</span>
            </div>
            <div className="ws-canvas-tsep" aria-hidden="true" />
            <button
              type="button"
              className="ws-canvas-tool is-danger"
              aria-label="清空遮罩"
              data-tip="清空遮罩"
              disabled={!strokes.length && !restoredMask}
              onClick={clearMask}
            >
              <ToolIcon id="clear" />
            </button>
          </>
        ) : (
          <>
            <div className="ws-canvas-tool is-on" aria-hidden="true" data-tip="整张图一起改">
              <ToolIcon id="rewrite" />
            </div>
            <span className="ws-canvas-vnote">整张一起改</span>
          </>
        )}
      </aside>

      <main className="ws-canvas-stage">
        {loading || !state ? (
          <span className="ws-shimmer">正在载入暗房画布…</span>
        ) : compare ? (
          <div className="ws-canvas-stage-inner" style={{ '--ar': ar }}>
            <div
              ref={compareBoardRef}
              className="ws-canvas-board ws-canvas-compare"
              onPointerDown={event => {
                event.currentTarget.setPointerCapture(event.pointerId)
                compareDrag.current = true
                updateComparePos(event.clientX)
              }}
              onPointerMove={event => { if (compareDrag.current) updateComparePos(event.clientX) }}
              onPointerUp={() => { compareDrag.current = false }}
              onPointerCancel={() => { compareDrag.current = false }}
            >
              <img src={compare.beforeUrl} alt="修改前" draggable={false} />
              <img
                src={compare.afterUrl}
                alt="修改后"
                draggable={false}
                className="ws-canvas-compare-after"
                style={{ clipPath: `inset(0 0 0 ${compare.position}%)` }}
              />
              <div
                className="ws-canvas-divider"
                style={{ left: `${compare.position}%` }}
                role="slider"
                tabIndex={0}
                aria-label="拖动对比修改前后"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={compare.position}
              >
                <span aria-hidden="true">↔</span>
              </div>
              <span className="ws-canvas-compare-tag is-left">
                <em>{compare.beforeVer || '原图'}</em>{compare.beforeLabel ? ` ${compare.beforeLabel}` : ''}
              </span>
              <span className="ws-canvas-compare-tag is-right">
                <em>{compare.afterVer || '新版本'}</em>{compare.afterLabel ? ` ${compare.afterLabel}` : ''}
              </span>
            </div>
            <div className="ws-canvas-cap">
              <span>拖动中线看前后差别 · 键盘 ← → 也行</span>
              <span>{compare.beforeVer || 'v1'} ⟷ {compare.afterVer || 'v2'}</span>
            </div>
            <div className="ws-canvas-compare-bar">
              {canApplyChain && compare.afterAssetId ? (
                applyBlocked ? (
                  <button type="button" className="ws-lib-btn is-line" onClick={() => { onClose(); setState({ dialog: 'settings' }) }}>需先配图床</button>
                ) : (
                  <button type="button" data-apply-trigger="" className="ws-lib-btn is-dark" disabled={Boolean(applyingId)} onClick={() => openApplyPop(compare.afterAssetId)}>
                    {applyingId === compare.afterAssetId ? '应用中…' : '用到文章'}
                  </button>
                )
              ) : null}
              {compare.afterAssetId ? (
                <>
                  <button type="button" className="ws-lib-btn is-line" onClick={continueEditingCompare}>继续改这一版</button>
                  <button type="button" className="ws-lib-btn is-line" onClick={discardCompare}>丢弃这一版</button>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="ws-canvas-stage-inner" style={{ '--ar': ar }}>
            <div className="ws-canvas-board">
              <img src={image?.src} alt="" draggable={false} />
              <canvas
                ref={overlayRef}
                width={state.width}
                height={state.height}
                className="ws-canvas-overlay"
                style={{ pointerEvents: tab === 'annotate' ? 'auto' : 'none' }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onDoubleClick={onCanvasDoubleClick}
              />
              {tab === 'inpaint' ? (
                <>
                  <canvas
                    ref={maskCanvasRef}
                    width={state.width}
                    height={state.height}
                    className={`ws-canvas-overlay is-mask${maskMode !== 'rect' ? ' is-brush-cursor' : ''}`}
                    onPointerDown={onMaskDown}
                    onPointerMove={onMaskMove}
                    onPointerUp={onMaskUp}
                    onPointerCancel={onMaskUp}
                    onPointerLeave={hideBrushCursor}
                  />
                  <div
                    ref={brushCursorRef}
                    className={`ws-canvas-brush-cursor${maskMode === 'eraser' ? ' is-eraser' : ''}`}
                    aria-hidden="true"
                  />
                </>
              ) : null}
              {textDraft ? (
                <input
                  key={textDraft.key}
                  ref={textInputRef}
                  type="text"
                  className="ws-canvas-text-input"
                  style={{
                    left: `${Math.min(78, Math.max(2, (textDraft.x / state.width) * 100))}%`,
                    top: `${Math.min(90, Math.max(4, (textDraft.y / state.height) * 100))}%`,
                  }}
                  value={textDraft.text}
                  placeholder="输入标注文字，回车确认"
                  onPointerDown={event => event.stopPropagation()}
                  onChange={event => setTextDraft(prev => prev && { ...prev, text: event.target.value })}
                  onBlur={commitTextDraft}
                  onKeyDown={event => {
                    if (event.isComposing || event.keyCode === 229) return
                    if (event.key === 'Enter') { event.preventDefault(); commitTextDraft() }
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setTextDraft(null) }
                  }}
                />
              ) : null}
              {isDeveloping ? (
                <div className="ws-canvas-developing" role="status">
                  <div className="ws-lib-dev-label">
                    <b>显影中</b>
                    <span>{activeJob.kind === 'inpaint' ? '局部重绘生成中…' : '整图改写生成中…'}</span>
                  </div>
                  <div className="ws-lib-dev-bar" />
                </div>
              ) : null}
            </div>
            <div className="ws-canvas-cap">
              <span>{state.width} × {state.height} px</span>
              <span>
                {tab === 'annotate'
                  ? (state.layers.length ? `已添加 ${state.layers.length} 个标注 · 双击文字改字 · Delete 删除选中` : '拖拽框选、点按编号，存为新版本不改原图')
                  : tab === 'inpaint'
                    ? (hasMask ? `遮罩 ${maskCoverageText} · B 画笔 · E 橡皮 · R 框选 · [ / ] 调笔刷` : '涂抹要改的区域，遮罩外的像素保持原样 · B 画笔 · E 橡皮 · R 框选')
                    : '保持构图与比例，在右侧写整体改法'}
              </span>
            </div>
          </div>
        )}
      </main>

      <aside className="ws-canvas-rail" aria-label="精修面板与版本链">
        {tab === 'inpaint' || tab === 'rewrite' ? (
          <form className="ws-canvas-ai" onSubmit={submitEdit}>
            <div className="ws-canvas-rail-head">
              <h3>{tab === 'inpaint' ? '这一块改成' : '整张改成'}</h3>
              <span className={`ws-canvas-ai-status${tab === 'inpaint' && hasMask ? ' is-ready' : ''}`}>
                {tab === 'inpaint' ? (hasMask ? `遮罩 ${maskCoverageText}` : '未涂抹') : '整图'}
              </span>
            </div>
            <div className="ws-canvas-ai-body">
              <div className="ws-canvas-ai-field">
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={instruction}
                  placeholder={tab === 'inpaint' ? '比如：把桌上的钢笔换成一只白瓷小瓶，插一枝红梅' : '比如：整体改成水彩插画风，柔和暖光'}
                  onChange={event => setInstruction(event.target.value)}
                  onKeyDown={event => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <span className="ws-canvas-ai-count">{instruction.length} / 1000</span>
              </div>
              <div className="ws-canvas-presets">
                {(tab === 'inpaint' ? INPAINT_PRESETS : REWRITE_PRESETS).map(preset => (
                  <button key={preset} type="button" className="ws-canvas-preset" onClick={() => setInstruction(preset)}>
                    {preset}
                  </button>
                ))}
              </div>
              <div className="ws-canvas-ai-actions">
                {tab === 'inpaint' ? (
                  <button
                    type="button"
                    className="ws-lib-btn is-line"
                    disabled={(!strokes.length && !restoredMask) || submittingEdit || isDeveloping}
                    onClick={clearMask}
                  >
                    清空
                  </button>
                ) : null}
                <button
                  type="submit"
                  className="ws-lib-btn is-dark ws-canvas-ai-submit"
                  disabled={!instruction.trim() || (tab === 'inpaint' && !hasMask) || submittingEdit || isDeveloping}
                >
                  {submittingEdit || isDeveloping
                    ? '显影中…'
                    : tab === 'inpaint' ? '重绘这块' : '开始改写'}
                </button>
              </div>
              <p className="ws-canvas-callnote is-ai">
                {tab === 'inpaint'
                  ? <>只有涂过的区域会被换掉，<b>遮罩外的像素保持原样</b>，生成后自动进入前后对比。</>
                  : <>整张图按描述重绘为新版本，<b>原图留在版本链里不动</b>，生成后自动进入对比。</>}
              </p>
            </div>
          </form>
        ) : null}

        <div className="ws-canvas-rail-head">
          <h3>版本</h3>
          <span>{chainItems.length} 版 · 每次保存都是新的一张</span>
        </div>
        <ul className="ws-canvas-versions">
          {chainItems.map((item, index) => {
            const isAsset = item.kind === 'asset'
            const isCurrent = isAsset && item.ref.assetId === assetId
            const isLive = isAsset ? (item.ref.assetId === liveAssetId) : Boolean(item.inUse)
            const showApply = canApplyChain && isAsset && item.origin !== 'snapshot'
            return (
              <li key={item.key} className={`ws-canvas-ver${isCurrent ? ' is-on' : ''}`}>
                <button type="button" className="ws-canvas-ver-pick" disabled={!isAsset || isDeveloping || submittingEdit} onClick={() => switchVersion(item)}>
                  <span className="ws-canvas-ver-thumb">
                    <img src={apiUrl(item.url)} alt="" loading="lazy" />
                  </span>
                  <div className="ws-canvas-ver-meta">
                    <div className="ws-canvas-ver-top">
                      <em className="ws-canvas-ver-no">v{index + 1}</em>
                      <b>{item.origin ? (ORIGIN_LABELS[item.origin] || item.origin) : KIND_LABELS[item.kind]}</b>
                      {isLive ? <span className="ws-canvas-ver-live">在用</span> : null}
                    </div>
                    <span className="ws-canvas-ver-sub">
                      {isCurrent ? '当前画布' : isAsset ? '点击切换' : '历史记录'}
                    </span>
                  </div>
                </button>
                {showApply ? (
                  applyBlocked ? (
                    <button
                      type="button"
                      className="ws-lib-ulink ws-canvas-apply"
                      title="替换正文或已插入插图需要先配置图床"
                      onClick={() => { onClose(); setState({ dialog: 'settings' }) }}
                    >
                      配图床
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-apply-trigger=""
                      className="ws-lib-ulink ws-canvas-apply"
                      disabled={Boolean(applyingId)}
                      onClick={() => openApplyPop(item.ref.assetId)}
                    >
                      {applyingId === item.ref.assetId ? '应用中…' : '用到文章'}
                    </button>
                  )
                ) : null}
              </li>
            )
          })}
        </ul>

        {tab === 'annotate' && state ? (
          <section className="ws-canvas-layers-sec" aria-label="标注图层">
            <div className="ws-canvas-rail-head ws-canvas-layers-head">
              <div className="ws-canvas-layers-title">
                <h3>图层</h3>
                <span>{state.layers.length} 个</span>
              </div>
              {state.layers.length > 0 ? (() => {
                const allHidden = state.layers.every(l => l.hidden)
                return (
                  <button
                    type="button"
                    className="ws-lib-ulink ws-canvas-layers-all"
                    onClick={() => dispatch({ type: 'toggle-all-hidden', hidden: !allHidden })}
                  >
                    {allHidden ? '全部显示' : '全部隐藏'}
                  </button>
                )
              })() : null}
            </div>

            {state.layers.length > 0 ? (() => {
              const typeCount = { rect: 0, arrow: 0, label: 0, text: 0, mosaic: 0 }
              return (
                <ul className="ws-canvas-layers">
                  {state.layers.map(layer => {
                    typeCount[layer.type] = (typeCount[layer.type] || 0) + 1
                    const label = layer.type === 'rect'
                      ? `框 ${Number.isFinite(layer.n) ? layer.n : typeCount.rect}`
                      : layer.type === 'mosaic'
                        ? `打码 ${typeCount.mosaic}`
                        : layer.type === 'arrow'
                          ? (typeCount.arrow > 1 ? `箭头 ${typeCount.arrow}` : '箭头')
                          : layer.type === 'label'
                            ? `编号 ${layer.n}`
                            : (layer.text?.trim() || '文字标注')
                    const isSelected = state.selectedId === layer.id
                    const iconColor = layer.type === 'mosaic' || layer.color === '#FFFFFF' ? 'var(--ink2)' : (layer.color || 'var(--dh-terracotta)')
                    return (
                      <li key={layer.id} className={`ws-canvas-layer${isSelected ? ' is-on' : ''}${layer.hidden ? ' is-hidden' : ''}`}>
                        <button
                          type="button"
                          className="ws-canvas-layer-pick"
                          onClick={() => {
                            if (layer.hidden) dispatch({ type: 'update', id: layer.id, patch: { hidden: false } })
                            dispatch({ type: 'select', id: layer.id })
                            setTool('select')
                          }}
                          onDoubleClick={layer.type === 'text' ? () => openTextEditor(layer) : undefined}
                        >
                          <svg className="ws-canvas-layer-ico" viewBox="0 0 24 24" style={{ stroke: iconColor }} aria-hidden="true">
                            {layer.type === 'rect' ? <rect x="4" y="6" width="16" height="12" rx="1" /> : null}
                            {layer.type === 'mosaic' ? <path d="M4 4h5v5H4zM15 4h5v5h-5zM9.5 9.5h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z" /> : null}
                            {layer.type === 'arrow' ? <path d="M5 19L19 5M10 5h9v9" /> : null}
                            {layer.type === 'label' ? <><circle cx="12" cy="12" r="8" /><path d="M12 8.5v7" /></> : null}
                            {layer.type === 'text' ? <path d="M5 6V4h14v2M12 4v16M9 20h6" /> : null}
                          </svg>
                          <span className="ws-canvas-layer-name" title={label}>{label}</span>
                        </button>
                        <div className="ws-canvas-layer-ops">
                          {layer.type === 'rect' ? (
                            <button
                              type="button"
                              className={`ws-canvas-layer-num${Number.isFinite(layer.n) ? ' is-on' : ''}`}
                              aria-label={Number.isFinite(layer.n) ? '取消角标序号' : '加上角标序号'}
                              aria-pressed={Number.isFinite(layer.n)}
                              title={Number.isFinite(layer.n) ? '取消角标序号' : '加上角标序号'}
                              onClick={() => {
                                const hasNum = Number.isFinite(layer.n)
                                dispatch({
                                  type: 'update',
                                  id: layer.id,
                                  patch: hasNum
                                    ? { n: undefined }
                                    : { n: nextLabelNumber(state.layers), r: layer.r ?? state.defaults.r },
                                })
                              }}
                            >
                              #
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`ws-canvas-layer-eye${layer.hidden ? ' is-off' : ''}`}
                            aria-label={layer.hidden ? `显示${label}` : `隐藏${label}`}
                            aria-pressed={Boolean(layer.hidden)}
                            title={layer.hidden ? '显示图层' : '隐藏图层'}
                            onClick={() => dispatch({ type: 'update', id: layer.id, patch: { hidden: !layer.hidden } })}
                          >
                            {layer.hidden ? (
                              <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10.5 10.5 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3.4 4.3M6.6 6.6C4 8.4 2 12 2 12s4 7 10 7c1.4 0 2.7-.3 3.9-.8" />
                              </svg>
                            ) : (
                              <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                            )}
                          </button>
                          <button
                            type="button"
                            className="ws-canvas-layer-del"
                            aria-label={`删除${label}`}
                            title="删除图层"
                            onClick={() => dispatch({ type: 'remove', id: layer.id })}
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )
            })() : (
              <p className="ws-canvas-layers-empty">在左侧选框选、箭头、编号或文字，在图上画出来就会列在这里。</p>
            )}

            <p className="ws-canvas-callnote">
              标注是图层，<b>本地合图、不调模型</b>。图层会跟着版本一起保存，下次打开还能接着改字、挪框。
            </p>
          </section>
        ) : null}
      </aside>
    </div>
  )
}

// client/canvas-render.js
// 把标注图层画到任意 2D context 上；屏幕预览与导出共用，保证所见即所得。
const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

function drawBadge(ctx, x, y, r, n, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${Math.round(r * 1.15)}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(n), x, y + r * 0.04)
}

function drawMosaic(ctx, layer, sourceImage) {
  const x = Math.round(layer.x)
  const y = Math.round(layer.y)
  const w = Math.round(layer.w)
  const h = Math.round(layer.h)
  if (w < 2 || h < 2) return
  const bs = Math.max(6, Math.round(layer.blockSize || 14))
  if (sourceImage && typeof document !== 'undefined') {
    const tw = Math.max(1, Math.round(w / bs))
    const th = Math.max(1, Math.round(h / bs))
    const off = document.createElement('canvas')
    off.width = tw
    off.height = th
    const octx = off.getContext('2d')
    octx.drawImage(sourceImage, x, y, w, h, 0, 0, tw, th)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(off, 0, 0, tw, th, x, y, w, h)
    return
  }
  const cols = Math.max(1, Math.ceil(w / bs))
  const rows = Math.max(1, Math.ceil(h / bs))
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? 'rgba(27,26,23,0.45)' : 'rgba(244,241,234,0.55)'
      const cw = Math.min(bs, w - c * bs)
      const ch = Math.min(bs, h - r * bs)
      ctx.fillRect(x + c * bs, y + r * bs, cw, ch)
    }
  }
}

export function drawLayer(ctx, layer, sourceImage = null) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  if (layer.type === 'rect') {
    ctx.strokeStyle = layer.color
    ctx.lineWidth = layer.stroke
    ctx.strokeRect(layer.x, layer.y, layer.w, layer.h)
    if (Number.isFinite(layer.n)) {
      const r = layer.r || Math.max(14, layer.stroke * 5)
      drawBadge(ctx, layer.x, layer.y, r, layer.n, layer.color)
    }
  } else if (layer.type === 'mosaic') {
    drawMosaic(ctx, layer, sourceImage)
  } else if (layer.type === 'arrow') {
    const { x1, y1, x2, y2, stroke } = layer
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = stroke * 4.5
    ctx.strokeStyle = layer.color
    ctx.fillStyle = layer.color
    ctx.lineWidth = stroke
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.8, y2 - Math.sin(angle) * head * 0.8)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7))
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7))
    ctx.closePath()
    ctx.fill()
  } else if (layer.type === 'label') {
    drawBadge(ctx, layer.x, layer.y, layer.r, layer.n, layer.color)
  } else if (layer.type === 'text') {
    ctx.font = `${layer.weight} ${layer.size}px ${FONT}`
    ctx.textBaseline = 'alphabetic'
    ctx.lineWidth = Math.max(2, layer.size / 9)
    ctx.strokeStyle = layer.color === '#FFFFFF' ? 'rgba(27,26,23,0.85)' : 'rgba(255,255,255,0.9)'
    ctx.strokeText(layer.text, layer.x, layer.y)
    ctx.fillStyle = layer.color
    ctx.fillText(layer.text, layer.x, layer.y)
  }
  ctx.restore()
}

export function drawLayers(ctx, layers, sourceImage = null) {
  for (const layer of layers) {
    if (!layer.hidden) drawLayer(ctx, layer, sourceImage)
  }
}

export function drawSelection(ctx, layer) {
  if (!layer || layer.hidden) return
  ctx.save()
  ctx.strokeStyle = '#1B1A17'
  ctx.lineWidth = Math.max(2, (layer.stroke ?? 3) * 0.6)
  ctx.setLineDash([8, 6])
  if (layer.type === 'rect' || layer.type === 'mosaic') {
    ctx.strokeRect(layer.x - 4, layer.y - 4, layer.w + 8, layer.h + 8)
    ctx.setLineDash([])
    const hs = Math.max(10, Math.round((layer.stroke ?? 3) * 3.4))
    const half = hs / 2
    const corners = [
      [layer.x, layer.y],
      [layer.x + layer.w, layer.y],
      [layer.x, layer.y + layer.h],
      [layer.x + layer.w, layer.y + layer.h],
    ]
    ctx.fillStyle = '#FFFFFF'
    ctx.strokeStyle = '#1B1A17'
    ctx.lineWidth = Math.max(2, (layer.stroke ?? 3) * 0.65)
    for (const [cx, cy] of corners) {
      ctx.fillRect(cx - half, cy - half, hs, hs)
      ctx.strokeRect(cx - half, cy - half, hs, hs)
    }
  } else if (layer.type === 'label') {
    ctx.beginPath()
    ctx.arc(layer.x, layer.y, layer.r + 5, 0, Math.PI * 2)
    ctx.stroke()
  } else if (layer.type === 'arrow') {
    const x = Math.min(layer.x1, layer.x2) - 8
    const y = Math.min(layer.y1, layer.y2) - 8
    const w = Math.abs(layer.x2 - layer.x1) + 16
    const h = Math.abs(layer.y2 - layer.y1) + 16
    ctx.strokeRect(x, y, w, h)
  } else if (layer.type === 'text') {
    const width = Math.max(layer.size, layer.text.length * layer.size * 0.95)
    ctx.strokeRect(layer.x - 4, layer.y - layer.size - 4, width + 8, layer.size + 12)
  }
  ctx.restore()
}

/** 按原图分辨率合成：底图 + 全部图层，返回 PNG Blob。 */
export async function flattenToPng(image, layers) {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  drawLayers(ctx, layers, image)
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('导出图片失败'))), 'image/png'))
}

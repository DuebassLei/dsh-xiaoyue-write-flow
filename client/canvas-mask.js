// client/canvas-mask.js
// 局部重绘的 mask：笔画数据（原图像素坐标）→ 同尺寸 PNG，alpha 通道即 mask。
export function brushRadius(width, height, scale = 1) {
  return Math.max(4, Math.round((Math.min(width, height) / 24) * scale))
}

export function maskBounds(strokes) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const stroke of strokes) {
    if (stroke.erase) continue
    if (stroke.rect) {
      minX = Math.min(minX, stroke.rect.x)
      minY = Math.min(minY, stroke.rect.y)
      maxX = Math.max(maxX, stroke.rect.x + stroke.rect.w)
      maxY = Math.max(maxY, stroke.rect.y + stroke.rect.h)
      continue
    }
    for (const [x, y] of stroke.points) {
      minX = Math.min(minX, x - stroke.r)
      minY = Math.min(minY, y - stroke.r)
      maxX = Math.max(maxX, x + stroke.r)
      maxY = Math.max(maxY, y + stroke.r)
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null
}

export function strokesToRects(strokes) {
  return strokes.filter(stroke => stroke.rect && !stroke.erase).map(stroke => stroke.rect)
}

export function paintStrokes(ctx, strokes, fill) {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const stroke of strokes) {
    if (stroke.erase) {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = '#000'
      ctx.strokeStyle = '#000'
    } else {
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = fill
      ctx.strokeStyle = fill
    }
    if (stroke.rect) {
      ctx.fillRect(stroke.rect.x, stroke.rect.y, stroke.rect.w, stroke.rect.h)
      continue
    }
    ctx.lineWidth = stroke.r * 2
    ctx.beginPath()
    stroke.points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0][0] + 0.01, stroke.points[0][1])
    ctx.stroke()
  }
  ctx.restore()
}

export function renderMaskOverlay(ctx, width, height, strokes, baseMaskImg = null) {
  ctx.clearRect(0, 0, width, height)
  if (!baseMaskImg && !strokes.length) return { coverage: 0 }

  const solid = document.createElement('canvas')
  solid.width = width
  solid.height = height
  const sctx = solid.getContext('2d')
  if (baseMaskImg) sctx.drawImage(baseMaskImg, 0, 0, width, height)
  if (strokes.length) paintStrokes(sctx, strokes, '#000')

  // 按画布分辨率自适应斜线间距，保证大小图上斜纹视觉密度一致
  const pitch = Math.max(10, Math.round(Math.max(width, height) / 76))
  const tile = document.createElement('canvas')
  tile.width = pitch
  tile.height = pitch
  const tctx = tile.getContext('2d')
  tctx.fillStyle = 'rgba(18, 16, 13, 0.48)'
  tctx.fillRect(0, 0, pitch, pitch)
  tctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
  tctx.lineWidth = Math.max(1.3, pitch * 0.14)
  tctx.beginPath()
  tctx.moveTo(-pitch, pitch * 2)
  tctx.lineTo(pitch * 2, -pitch)
  tctx.moveTo(-pitch, pitch)
  tctx.lineTo(pitch, -pitch)
  tctx.moveTo(0, pitch * 2)
  tctx.lineTo(pitch * 2, 0)
  tctx.stroke()

  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(solid, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = ctx.createPattern(tile, 'repeat') || 'rgba(18, 16, 13, 0.52)'
  ctx.fillRect(0, 0, width, height)
  ctx.restore()

  let coverage = 0
  try {
    const data = sctx.getImageData(0, 0, width, height).data
    const totalPixels = width * height
    const step = Math.max(1, Math.floor(totalPixels / 4096))
    let sampled = 0
    let masked = 0
    for (let i = 0; i < totalPixels; i += step) {
      sampled++
      if (data[i * 4 + 3] > 16) masked++
    }
    coverage = sampled ? Math.round((masked / sampled) * 1000) / 10 : 0
  } catch {
    coverage = strokes.some(s => !s.erase) || baseMaskImg ? 1 : 0
  }
  return { coverage }
}

export function maskDataUrl(width, height, strokes) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paintStrokes(canvas.getContext('2d'), strokes, '#000')
  return canvas.toDataURL('image/png')
}

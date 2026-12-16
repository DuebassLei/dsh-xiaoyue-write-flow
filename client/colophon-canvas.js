import { fitSlipTitle, wrapEditorialLines } from './colophon-model.js'

const CANVAS_THEMES = {
  xuan: {
    bg: '#fbf9f4',
    border: '#ded7c8',
    hair: '#e5dfd2',
    ink: '#1b1a17',
    ink2: '#5d584f',
    ink3: '#70695f',
    seal: '#a84b2c',
    coverBg: '#1c1814',
    coverAccent: '#a84b2c',
  },
  kraft: {
    bg: '#efe5d2',
    border: '#d4c3a8',
    hair: '#dacbb2',
    ink: '#211c16',
    ink2: '#5a4e3f',
    ink3: '#7a6c5a',
    seal: '#9d3f22',
    coverBg: '#231d16',
    coverAccent: '#9d3f22',
  },
  darkroom: {
    bg: '#1d1b18',
    border: '#585044',
    hair: '#4b443b',
    ink: '#ede8de',
    ink2: '#b3aca0',
    ink3: '#aba293',
    seal: '#d66846',
    coverBg: '#12100e',
    coverAccent: '#d66846',
  },
}

function wrapCanvasLines(ctx, text, maxWidth, maxLines = 2) {
  return wrapEditorialLines(text, value => ctx.measureText(value).width, maxWidth, maxLines)
}

function drawCropMarks(ctx, x, y, w, h, len, color) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  const corners = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ]
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath()
    ctx.moveTo(cx, cy + dy * len)
    ctx.lineTo(cx, cy)
    ctx.lineTo(cx + dx * len, cy)
    ctx.stroke()
  }
  ctx.restore()
}

function drawCoverFallback(ctx, x, y, w, h, slip, palette) {
  ctx.save()
  ctx.textAlign = 'left'
  const grad = ctx.createLinearGradient(x, y, x + w, y + h)
  grad.addColorStop(0, palette.coverBg)
  grad.addColorStop(0.55, '#2b221a')
  grad.addColorStop(1, '#181410')
  ctx.fillStyle = grad
  ctx.fillRect(x, y, w, h)

  // 细暗房格线
  const splitX = Math.round(x + w * 0.6)
  const baseLineY = Math.round(y + h * 0.78)
  ctx.strokeStyle = 'rgba(244, 241, 234, 0.08)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(splitX + 0.5, y)
  ctx.lineTo(splitX + 0.5, y + h)
  ctx.moveTo(x, baseLineY + 0.5)
  ctx.lineTo(x + w, baseLineY + 0.5)
  ctx.stroke()

  // 左侧暗房印样标牌（不再重复截断标题，所有元素严格约束在左栏内）
  const leftPad = Math.round(Math.min(30, w * 0.075))
  const leftMaxW = splitX - x - leftPad * 1.6
  ctx.fillStyle = 'rgba(244, 241, 234, 0.46)'
  ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(slip.mode === 'published' ? 'COLOPHON EDITION' : 'PROOF SPECIMEN', x + leftPad, y + h * 0.25)

  ctx.fillStyle = '#f4f1ea'
  ctx.font = `600 ${Math.round(Math.min(34, Math.max(24, w * 0.068)))}px "Songti SC", "Noto Serif SC", Georgia, serif`
  ctx.fillText(slip.issueNo, x + leftPad, y + h * 0.51)

  ctx.fillStyle = 'rgba(244, 241, 234, 0.72)'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  const colophonLines = wrapCanvasLines(ctx, slip.colophon, leftMaxW, 1)
  if (colophonLines[0]) {
    ctx.fillText(colophonLines[0], x + leftPad, y + h * 0.66)
  }

  ctx.fillStyle = 'rgba(244, 241, 234, 0.45)'
  ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`${slip.shortDate} · PRESS`, x + leftPad, y + h * 0.9)

  // 右侧微缩纸页与朱砂小印（居中置于右格）
  const rightW = x + w - splitX
  const cardW = Math.round(Math.min(116, rightW * 0.64))
  const cardH = Math.round(Math.min(144, h * 0.66))
  const cardX = Math.round(splitX + (rightW - cardW) / 2)
  const cardY = Math.round(y + (h - cardH) / 2)
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.34)'
  ctx.shadowBlur = 18
  ctx.shadowOffsetY = 8
  ctx.fillStyle = '#ebe6dc'
  ctx.fillRect(cardX, cardY, cardW, cardH)
  ctx.restore()

  ctx.fillStyle = '#c5bdb0'
  const lineGap = Math.max(11, Math.round(cardH * 0.095))
  for (let i = 0; i < 4; i += 1) {
    const lineW = cardW - 28 - (i === 3 ? Math.round(cardW * 0.24) : 0)
    ctx.fillRect(cardX + 14, cardY + 20 + i * lineGap, lineW, 3.5)
  }
  const sealBox = Math.max(20, Math.round(cardW * 0.22))
  ctx.fillStyle = palette.coverAccent
  ctx.fillRect(cardX + cardW - sealBox - 14, cardY + cardH - sealBox - 14, sealBox, sealBox)
  ctx.fillStyle = '#fbf9f4'
  ctx.font = `600 ${Math.round(sealBox * 0.56)}px "Songti SC", "Noto Serif SC", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(slip.seal.bottom, cardX + cardW - 14 - sealBox / 2, cardY + cardH - 14 - sealBox / 2 + 0.5)
  ctx.restore()
}

function drawCoverImage(ctx, img, x, y, w, h) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const dw = img.naturalWidth * scale
  const dh = img.naturalHeight * scale
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  ctx.restore()
}

function traceOrganicRoundedRect(ctx, x, y, w, h, r, wobble, seed) {
  const pts = []
  const step = 4.5
  const jitter = (t, k) => (
    Math.sin(t * 0.37 + seed * 1.7 + k) * 0.58 +
    Math.cos(t * 0.89 + seed * 3.1 - k * 1.3) * 0.42
  ) * wobble

  const addLine = (x1, y1, x2, y2, nx, ny, k) => {
    const dist = Math.hypot(x2 - x1, y2 - y1)
    const n = Math.max(2, Math.round(dist / step))
    for (let i = 0; i < n; i += 1) {
      const u = i / n
      const j = jitter(i, k)
      pts.push([x1 + (x2 - x1) * u + nx * j, y1 + (y2 - y1) * u + ny * j])
    }
  }
  const addArc = (cx, cy, a0, a1, k) => {
    const n = 5
    for (let i = 0; i < n; i += 1) {
      const a = a0 + ((a1 - a0) * i) / n
      const rr = r + jitter(i, k) * 0.65
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
    }
  }

  addLine(x + r, y, x + w - r, y, 0, -1, 1)
  addArc(x + w - r, y + r, -Math.PI / 2, 0, 2)
  addLine(x + w, y + r, x + w, y + h - r, 1, 0, 3)
  addArc(x + w - r, y + h - r, 0, Math.PI / 2, 4)
  addLine(x + w - r, y + h, x + r, y + h, 0, 1, 5)
  addArc(x + r, y + h - r, Math.PI / 2, Math.PI, 6)
  addLine(x, y + h - r, x, y + r, -1, 0, 7)
  addArc(x + r, y + r, Math.PI, Math.PI * 1.5, 8)

  ctx.beginPath()
  pts.forEach(([px, py], idx) => {
    if (idx === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
}

function drawSealStamp(ctx, cx, cy, size, seal, color, bgColor) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-5 * Math.PI) / 180)
  const half = size / 2
  const outerR = Math.round(size * 0.088)
  const innerInset = Math.round(size * 0.078)
  const innerR = Math.round(size * 0.048)

  // 外粗框 + 内细框（圆角寿山石手刻刀味）
  ctx.strokeStyle = color
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.globalAlpha = 0.94
  ctx.lineWidth = Math.max(3.6, size * 0.044)
  traceOrganicRoundedRect(ctx, -half, -half, size, size, outerR, 0.55, 7)
  ctx.stroke()

  ctx.globalAlpha = 0.82
  ctx.lineWidth = 1.4
  traceOrganicRoundedRect(
    ctx,
    -half + innerInset,
    -half + innerInset,
    size - innerInset * 2,
    size - innerInset * 2,
    innerR,
    0.35,
    19,
  )
  ctx.stroke()

  // 朱文印字
  ctx.fillStyle = color
  ctx.globalAlpha = 0.92
  ctx.font = `700 ${Math.round(size * 0.35)}px "Songti SC", "Noto Serif SC", "STSong", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(seal.top, 0, -size * 0.175)
  ctx.fillText(seal.bottom, 0, size * 0.205)

  // 纸纹飞白微斑点（固定确定性散点，呈现宣纸吃墨的颗粒感）
  ctx.fillStyle = bgColor
  let s = 1337
  const rand = () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
  for (let i = 0; i < 42; i += 1) {
    const px = (rand() - 0.5) * (size - 2)
    const py = (rand() - 0.5) * (size - 2)
    const rw = 0.9 + rand() * 1.4
    const rh = 0.8 + rand() * 1.3
    ctx.globalAlpha = 0.22 + rand() * 0.32
    ctx.fillRect(px, py, rw, rh)
  }
  ctx.restore()
}

const serif = '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif'
const sans = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
const mono = 'ui-monospace, SFMono-Regular, Menlo, monospace'

// 在同一张纸上完成预览与导出。朱印为独立透明图层，重演时无需重载封面。
export function drawSlip(paper, stamp, slip, stock, layout, cover) {
  const p = CANVAS_THEMES[stock] ?? CANVAS_THEMES.xuan
  const wide = layout === 'exlibris'
  const w = wide ? 960 : 620
  const left = 46
  const right = w - left
  const width = right - left
  const coverY = 100
  const coverW = wide ? 426 : width
  const coverH = Math.round(coverW / 2.35)
  const textX = wide ? left + coverW + 34 : left
  const textW = right - textX
  const ctx = paper.getContext('2d')
  const measure = text => ctx.measureText(text).width
  const title = fitSlipTitle(slip.title, (text, size) => {
    ctx.font = `600 ${size}px ${serif}`
    return measure(text)
  }, textW, wide)
  const leading = Math.round(title.size * 1.38)
  const subSize = wide ? 16 : 17
  ctx.font = `400 ${subSize}px ${sans}`
  const sub = wrapCanvasLines(ctx, slip.subline.slice(0, 240), textW, 2)
  const blockH = leading * title.lines.length + 14 + sub.length * 25
  const titleY = wide ? coverY + (coverH - blockH) / 2 : coverY + coverH + 25
  const statsY = wide ? 308 : Math.ceil(titleY + blockH + 26)
  const statsH = wide ? 92 : 98
  const signY = statsY + statsH
  const tearY = signY + (wide ? 88 : 116)
  const h = wide ? 540 : tearY + 60
  paper.width = w * 2
  paper.height = h * 2
  ctx.scale(2, 2)
  const text = (value, x, y, font, color = p.ink, align = 'left', limit = width) => {
    ctx.font = font
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(value, x, y, limit)
  }
  const rule = (y, color = p.hair, thickness = 1, x = left, length = width) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, length, thickness)
  }

  ctx.fillStyle = p.bg
  ctx.fillRect(0, 0, w, h)
  // 固定纸纤维，重演时纹理不闪动。
  let seed = 317
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  ctx.fillStyle = p.ink
  ctx.globalAlpha = 0.042
  for (let i = 0; i < w * h / 28; i++) {
    ctx.fillRect(rand() * w, rand() * h, 0.5 + rand() * 2, 0.65)
  }
  ctx.globalAlpha = 0.5
  drawCropMarks(ctx, 18, 18, w - 36, h - 36, 12, p.ink3)
  ctx.globalAlpha = 1
  text(slip.kindLabel, left, 58, `600 23px ${serif}`)
  text(slip.issueNo, right, 57, `500 17px ${mono}`, p.seal, 'right')
  rule(72, p.ink, 2)
  rule(78, p.ink3)
  rule(72, p.seal, 2, left, 39)

  if (cover) drawCoverImage(ctx, cover, left, coverY, coverW, coverH)
  else drawCoverFallback(ctx, left, coverY, coverW, coverH, slip, p)

  title.lines.forEach((line, i) => {
    text(line, textX, titleY + title.size + i * leading, `600 ${title.size}px ${serif}`, p.ink, 'left', textW)
  })
  sub.forEach((line, i) => {
    text(line, textX, titleY + title.lines.length * leading + 32 + i * 25, `400 ${subSize}px ${sans}`, p.ink2, 'left', textW)
  })

  rule(statsY)
  rule(signY)
  const metrics = [
    ['全文', slip.chars.toLocaleString('zh-CN'), '字'],
    ['打磨', String(slip.draftRounds), '稿'],
    ['历时', slip.span.value, slip.span.unit],
    ['今年', `第 ${slip.sequence}`, '篇'],
  ]
  const cell = width / metrics.length
  metrics.forEach(([label, value, unit], i) => {
    const center = left + cell * (i + 0.5)
    if (i) rule(statsY + 23, p.hair, statsH - 46, left + cell * i, 1)
    text(label, center, statsY + 30, `400 15px ${sans}`, p.ink2, 'center')
    const unitFont = `400 15px ${sans}`
    ctx.font = unitFont
    const unitW = measure(unit)
    const font = `500 ${wide ? 31 : 29}px Georgia, ${serif}`
    ctx.font = font
    const numberW = Math.min(measure(value), cell - unitW - 18)
    const start = center - (numberW + 5 + unitW) / 2
    text(value, start, statsY + 69, font, p.ink, 'left', numberW)
    text(unit, start + numberW + 5, statsY + 68, unitFont, p.ink2)
  })

  const mid = (signY + tearY) / 2
  const stampSize = wide ? 64 : 82
  const signW = width - stampSize - 40
  ctx.font = `600 20px ${serif}`
  const signature = wrapCanvasLines(ctx, slip.colophon || '小钥写作工作流', signW, 1)[0]
  text(signature, left, mid - 5, ctx.font, p.ink, 'left', signW)
  text(slip.stampedAtLabel, left, mid + 23, `400 15px ${sans}`, p.ink2, 'left', signW)
  for (let x = left; x < right - 4; x += 9) rule(tearY, p.border, 1, x, 5)
  text('XIAOYUE WRITE FLOW  /  COLOPHON', left, tearY + 32, `500 13px ${mono}`, p.ink3)
  text(slip.footerNote, right, tearY + 32, `400 14px ${sans}`, p.ink2, 'right')

  const box = stampSize + 16
  stamp.width = stamp.height = box * 2
  const ink = stamp.getContext('2d')
  ink.scale(2, 2)
  drawSealStamp(ink, box / 2, box / 2, stampSize, slip.seal, p.seal, p.bg)
  const x = right - box
  const y = mid - box / 2
  Object.assign(stamp.style, { left: `${100 * x / w}%`, top: `${100 * y / h}%`, width: `${100 * box / w}%` })
  return { x: x * 2, y: y * 2 }
}

export function composeSlip(paper, stamp, position) {
  const canvas = document.createElement('canvas')
  canvas.width = paper.width
  canvas.height = paper.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(paper, 0, 0)
  ctx.drawImage(stamp, position.x, position.y)
  return canvas
}

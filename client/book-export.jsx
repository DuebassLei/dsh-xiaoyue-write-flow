import React from 'react'
import { apiUrl } from './runtime.js'
import { studioImageUrl } from './studio-model.js'
import { bookPdf, bookTurns, missingPictures, PAGE_WIDTH as W, PAGE_HEIGHT as H } from './book-pdf.js'

const font = size => `${size}px "Songti SC", "STSong", "SimSun", "Microsoft YaHei", serif`

function loadPicture(src, index) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`第 ${index + 1} 张画面读取失败，请检查图片后重试。`))
    image.src = src
  })
}

function paint(canvas, image, turn, side, size, top) {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fffaf0'
  ctx.fillRect(0, 0, W, H)
  const lines = turn.leaves[side]
  const leading = turn.cover ? Math.min(116, 740 / lines.length) : size * 1.5
  const band = Math.max(turn.cover ? 320 : 160, turn.leaves[0].length * leading + 100)
  const above = turn.cover || top
  const artHeight = H - band - (turn.cover ? 0 : 90)
  const columns = turn.leaves.length
  const scale = Math.min(W * columns / image.width, artHeight / image.height)
  const width = image.width * scale
  const height = image.height * scale
  // Translate the whole panorama by exactly one leaf, retaining the same vertical scale.
  ctx.drawImage(image, (columns * W - width) / 2 - side * W, (above ? band : 0) + (artHeight - height) / 2, width, height)
  ctx.fillStyle = '#293e35'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = turn.cover ? `bold ${font(Math.min(84, leading * 0.75))}` : font(size)
  const y = (above ? 0 : artHeight) + (band - lines.length * leading) / 2
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y + (i + 0.5) * leading, W - 160))
  if (!turn.cover) {
    ctx.fillStyle = '#946c45'
    ctx.font = font(32)
    ctx.fillText(`—  ${turn.number + side}  —`, W / 2, H - 54)
  }
}

async function download(job, turns, title, size, top, progress) {
  const images = []
  const canvas = document.createElement('canvas')
  for (const turn of turns) {
    const item = job.items[turn.index]
    const image = await loadPicture(pictureUrl(job, item), turn.index)
    for (let side = 0; side < turn.leaves.length; side++) {
      progress(images.length + 1)
      paint(canvas, image, turn, side, size, top)
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94))
      if (!jpeg) throw new Error('页面合成失败，请重试。')
      images.push(jpeg)
    }
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(bookPdf(images))
  link.download = `${title.replace(/[\\/:*?"<>|]/g, '_')}.pdf`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function pictureUrl(job, item) {
  return apiUrl(studioImageUrl(job.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))
}

function BookDialog({ job, close }) {
  const dialog = React.useRef(null)
  const pages = React.useRef(null)
  const [title, setTitle] = React.useState(job.title || '')
  const [changes, setChanges] = React.useState({})
  const [size, setSize] = React.useState(48)
  const [top, setTop] = React.useState(false)
  const [cursor, setCursor] = React.useState({ index: -1, offset: 0 })
  const [progress, setProgress] = React.useState(0)
  const [error, setError] = React.useState('')
  const [picture, setPicture] = React.useState(null)
  const name = title.trim() || '我的绘本'
  const items = job.items || []
  const missing = missingPictures(items)
  const turns = React.useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    const edited = items.map(item => ({ ...item, text: changes[item.id] ?? item.text }))
    return bookTurns(edited, name, size, (text, px) => {
      ctx.font = font(px)
      return ctx.measureText(text).width
    })
  }, [items, changes, name, size])
  const first = index => turns.findIndex(t => !t.cover && t.index === index)
  const start = first(cursor.index)
  const end = first(cursor.index + 1)
  const page = start < 0 ? 0 : Math.min(start + cursor.offset, (end < 0 ? turns.length : end) - 1)
  function goTo(next) {
    const target = turns[next]
    setCursor(target.cover ? { index: -1, offset: 0 } : { index: target.index, offset: next - first(target.index) })
  }
  const turn = turns[page]
  const item = items[turn.index]
  const src = item && !missing.includes(turn.index + 1) ? pictureUrl(job, item) : ''
  const ready = src && picture?.src === src && picture.image
  const count = turns.reduce((sum, t) => sum + t.leaves.length, 0)

  React.useEffect(() => { dialog.current.showModal() }, [])
  React.useEffect(() => {
    if (!src) return
    let active = true
    loadPicture(src, turn.index).then(image => active && setPicture({ src, image }),
      reason => active && setPicture({ src, error: reason.message }))
    return () => { active = false }
  }, [src, turn.index])
  React.useLayoutEffect(() => {
    if (ready) turn.leaves.forEach((_, side) => paint(pages.current.children[side], ready, turn, side, size, top))
  }, [ready, turn, size, top])

  async function save() {
    setError('')
    setProgress(1)
    try {
      await download(job, turns, name, size, top, setProgress)
    } catch (err) {
      setError(err.message || '导出失败，请重试。')
    } finally {
      setProgress(0)
    }
  }

  return <dialog ref={dialog} aria-label="绘本成品预览" className="xy-book" onClose={close} onCancel={event => { if (progress) event.preventDefault() }}>
    <style>{`
      .xy-book { width:min(94vw,980px); max-height:92vh; margin:auto; padding:20px; border:0; border-radius:16px; color:#283e35; background:#fffaf0; font:14px/1.6 system-ui; box-sizing:border-box }
      .xy-book::backdrop { background:#17251ecc }
      .xy-book header,.xy-book nav,.xy-book fieldset { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; padding:0; border:0; margin:0 }
      .xy-book strong { font: bold 21px 'Songti SC',SimSun,serif }
      .xy-book button,.xy-book input,.xy-book textarea,.xy-book select { color:inherit; background:#fffef9; border:1px solid #d8d1bf; border-radius:7px; padding:7px 12px; font:inherit; box-sizing:border-box; max-width:100% }
      .xy-book button:not(:disabled) { cursor:pointer }
      .xy-book button:disabled { opacity:.48 }
      .xy-book button[data-save] { background:#295747; color:white; border:0 }
      .xy-book figure { display:flex; justify-content:center; align-items:center; min-height:200px; margin:14px 0; padding:14px; background:#e8e4d6; border-radius:9px }
      .xy-book canvas { width:40vh; height:auto; min-width:0; max-width:100%; aspect-ratio:4/5; box-shadow:0 5px 16px #463e3021 }
      .xy-book canvas+canvas { border-left:1px solid #ccc1ab }
      .xy-book nav { justify-content:center; margin-bottom:12px }
      .xy-book textarea { display:block; width:100%; resize:vertical }
      .xy-book [role=alert] { color:#a13f22; margin-top:10px }
    `}</style>
    <header><strong>绘本成品预览</strong><span>含封面共 {count} 页</span>
      <button type="button" disabled={!!progress} onClick={() => dialog.current.close()}>关闭</button></header>
    <figure ref={pages} aria-label={turn.cover ? name : `第 ${turn.number} 页`}>
      {ready ? turn.leaves.map((_, i) => <canvas key={i} />) : !src ? '画面尚未生成' : picture?.src === src && picture.error || '正在载入画面…'}
    </figure>
    <nav>
      <button type="button" disabled={!page || !!progress} onClick={() => goTo(page - 1)}>上一页</button>
      <span>{turn.cover ? '封面' : turn.leaves.length === 2 ? `跨页 ${turn.number}–${turn.number + 1}` : `第 ${turn.number} 页`}</span>
      <button type="button" disabled={page === turns.length - 1 || !!progress} onClick={() => goTo(page + 1)}>下一页</button>
    </nav>
    <fieldset disabled={!!progress}>
      <label>书名 <input value={title} placeholder="我的绘本" onChange={e => setTitle(e.target.value)} /></label>
      <label>正文字号 <select value={size} onChange={e => setSize(Number(e.target.value))}>
        <option value="36">小</option><option value="48">中</option><option value="60">大</option>
      </select></label>
      <label>位置 <select value={top ? 'top' : 'bottom'} onChange={e => setTop(e.target.value === 'top')}>
        <option value="bottom">画面下方</option><option value="top">画面上方</option>
      </select></label>
      {!turn.cover && <label style={{ width: '100%' }}>画面 {turn.index + 1} · 故事文字（长文自动续页）
        <textarea rows={3} value={changes[item.id] ?? item.text ?? ''} onChange={e => {
          setChanges({ ...changes, [item.id]: e.target.value })
        }} />
      </label>}
      <small>调整仅用于本次预览和导出，不修改原稿。</small>
      <button type="button" data-save="" disabled={!ready || !!missing.length} onClick={save}>{progress ? `正在合成 ${progress}/${count}` : '下载 PDF'}</button>
    </fieldset>
    {(!items.length || !!missing.length) && <div role="alert">{items.length ? `第 ${missing.join('、')} 张画面未完成` : '暂无画面'}，请补齐后再导出。</div>}
    {error && <div role="alert">{error}</div>}
  </dialog>
}

export function BookExport({ job }) {
  const [open, setOpen] = React.useState(false)
  return <>
    <button type="button" className="ws-btn ws-btn-line" disabled={!job} onClick={() => setOpen(true)}>预览绘本 / 导出 PDF</button>
    {open && job && <BookDialog key={job.id} job={job} close={() => setOpen(false)} />}
  </>
}

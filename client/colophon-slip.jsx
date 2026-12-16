// 完稿落印与出刊小票弹窗：活字校样单 / 藏书票双版式、三纸色、寿山石朱砂落印与 2× PNG 导出。
import React from 'react'
import {
  buildColophonSlipData,
  formatColophonPlainText,
  PAPER_STOCKS,
  SLIP_LAYOUTS,
} from './colophon-model.js'
import { composeSlip, drawSlip } from './colophon-canvas.js'
import { useDialogClose } from './motion.jsx'
import { coverUrl } from './schedule-shared.jsx'
import { isCraftSoundEnabled, playStampThud, primeCraftAudio, setCraftSoundEnabled } from './sound-craft.js'
import { closeColophonSlip, copyText, downloadBlob, toast } from './state.js'

function loadImgElement(src, withCors) {
  return new Promise(resolve => {
    const img = new Image()
    if (withCors) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

async function loadImageSafe(src) {
  if (!src) return null
  const direct = await loadImgElement(src, true)
  if (direct) return direct
  try {
    const res = await fetch(src)
    if (!res.ok) return null
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const fromBlob = await loadImgElement(objUrl, false)
    URL.revokeObjectURL(objUrl)
    return fromBlob
  } catch {
    return null
  }
}

export function ColophonSlipModal({ req, data }) {
  const [stock, setStock] = React.useState('xuan')
  const [layout, setLayout] = React.useState('slip')
  const [stampEpoch, setStampEpoch] = React.useState(1)
  const [soundOn, setSoundOn] = React.useState(() => isCraftSoundEnabled())
  const [exporting, setExporting] = React.useState(false)
  const [loaded, setLoaded] = React.useState(null)
  const dialogRef = React.useRef(null)
  const paperRef = React.useRef(null)
  const stampRef = React.useRef(null)
  const position = React.useRef(null)

  const { closing, requestClose } = useDialogClose(() => closeColophonSlip())

  const meta = React.useMemo(
    () => (data?.articles ?? []).find(item => item.id === req?.articleId) ?? null,
    [data?.articles, req?.articleId],
  )
  const article = data?.current?.id === req?.articleId ? data.current : null

  const slip = React.useMemo(
    () => buildColophonSlipData({
      article,
      meta,
      articles: data?.articles ?? [],
      colophonName: data?.colophonName ?? '',
      mode: req?.mode ?? (meta?.publishedAt ? 'published' : 'draft'),
      styleName: req?.styleName ?? '',
      paletteName: req?.paletteName ?? '',
      stampedAt: req?.stampedAt ?? null,
    }),
    [article, meta, data?.articles, data?.colophonName, req?.mode, req?.styleName, req?.paletteName, req?.stampedAt],
  )

  const coverSrc = slip.coverId && slip.articleId ? coverUrl({ id: slip.articleId, coverId: slip.coverId }) : null

  const loadingCover = Boolean(coverSrc && loaded?.src !== coverSrc)
  const cover = coverSrc && !loadingCover ? loaded.image : null
  React.useEffect(() => {
    if (!coverSrc) return
    let cancelled = false
    loadImageSafe(coverSrc).then(image => {
      if (!cancelled) setLoaded({ src: coverSrc, image })
    })
    return () => { cancelled = true }
  }, [coverSrc])

  React.useLayoutEffect(() => {
    position.current = drawSlip(paperRef.current, stampRef.current, slip, stock, layout, cover)
  }, [slip, stock, layout, cover, stampEpoch])

  // 落印声效与视觉落下同步（~190ms 接触纸面瞬间）
  React.useEffect(() => {
    const timer = setTimeout(() => {
      playStampThud()
    }, 185)
    return () => clearTimeout(timer)
  }, [stampEpoch])

  // 打开时接管焦点到小票弹窗内，关闭后还原到原先聚焦元素
  React.useEffect(() => {
    const prevFocus = document.activeElement
    const container = dialogRef.current
    if (container && !container.contains(document.activeElement)) {
      container.focus({ preventScroll: true })
    }
    return () => {
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        window.requestAnimationFrame(() => {
          if (prevFocus.isConnected) prevFocus.focus({ preventScroll: true })
        })
      }
    }
  }, [])

  React.useEffect(() => {
    const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        requestClose()
        return
      }
      if (event.key === 'Tab') {
        const container = dialogRef.current
        if (!container) return
        const focusables = Array.from(container.querySelectorAll(FOCUSABLE))
          .filter(el => el.offsetParent !== null || el === document.activeElement)
        if (!focusables.length) {
          event.preventDefault()
          container.focus({ preventScroll: true })
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (!container.contains(active)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && (active === first || active === container)) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const replayStamp = () => {
    primeCraftAudio()
    setStampEpoch(n => n + 1)
  }

  const toggleSound = () => {
    const next = !soundOn
    setSoundOn(next)
    setCraftSoundEnabled(next)
    if (next) {
      primeCraftAudio()
      playStampThud()
    }
  }

  const exportPng = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const canvas = composeSlip(paperRef.current, stampRef.current, position.current)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('生成图片失败')
      const safeTitle = slip.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 28) || 'colophon'
      const filename = `${safeTitle}-${slip.mode === 'published' ? '已刊' : '付梓'}-${layout === 'exlibris' ? '横笺' : '长票'}.png`
      await downloadBlob(blob, filename)
      toast('已导出 2× 高清出刊小票')
    } catch (err) {
      toast(err?.message || '导出图片失败，请重试', true)
    } finally {
      setExporting(false)
    }
  }

  const copySlipImage = async () => {
    if (exporting) return
    setExporting(true)
    try {
      if (navigator.clipboard && typeof window !== 'undefined' && window.ClipboardItem) {
        const canvas = composeSlip(paperRef.current, stampRef.current, position.current)
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          toast('已复制出刊小票图片，可直接粘贴分享')
          return
        }
      }
      await copyText(formatColophonPlainText(slip), '当前环境暂不支持复制图片，已改为复制印记文本')
    } catch {
      await copyText(formatColophonPlainText(slip), '当前环境暂不支持复制图片，已改为复制印记文本')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      style={{ outline: 'none' }}
      className={`ws-colophon-backdrop${closing ? ' is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${slip.kindLabel}：${slip.title}`}
      onMouseDown={event => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div className="ws-colophon-stage">
        <article
          className={`ws-colophon-slip is-stock-${stock} is-layout-${layout}`}
        >
          <canvas ref={paperRef} className="ws-colophon-paper" role="img"
            aria-label={`${formatColophonPlainText(slip)}。${slip.subline}。${slip.footerNote}`} />
          <canvas key={stampEpoch} ref={stampRef} className="ws-colophon-seal" aria-hidden="true" />
        </article>

        <div className="ws-colophon-bar" role="toolbar" aria-label="小票选项与导出">
          <div className="ws-colophon-group" role="group" aria-label="纸张底色">
            {PAPER_STOCKS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-colophon-swatch${stock === item.id ? ' is-on' : ''}`}
                aria-pressed={stock === item.id}
                aria-label={item.label}
                title={item.label}
                onClick={() => setStock(item.id)}
              >
                <i style={{ background: item.swatch }} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <div className="ws-colophon-group" role="group" aria-label="版式">
            {SLIP_LAYOUTS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-colophon-pill${layout === item.id ? ' is-on' : ''}`}
                aria-pressed={layout === item.id}
                onClick={() => setLayout(item.id)}
              >
                <i className={`ws-colophon-format is-${item.id}`} aria-hidden="true" />
                {item.id === 'slip' ? '长票' : '横笺'}
              </button>
            ))}
          </div>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <button type="button" className="ws-colophon-pill" onClick={replayStamp}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 4v5h5M3.5 8a7 7 0 1 1 1 6" />
            </svg>
            重演落印
          </button>
          <button
            type="button"
            className={`ws-colophon-pill${soundOn ? ' is-on' : ''}`}
            aria-label="落印声效"
            title={soundOn ? '关闭落印声' : '开启落印声'}
            aria-pressed={soundOn}
            onClick={toggleSound}
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 7h3l5-4v14l-5-4H2z" />
              <path d={soundOn ? 'M13 7q3 3 0 6M16 4q5 6 0 12' : 'M13 8l5 5m0-5-5 5'} />
            </svg>
          </button>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <button type="button" className="ws-colophon-pill" disabled={exporting || loadingCover} onClick={() => void copySlipImage()}>
            复制图片
          </button>
          <button type="button" className="ws-colophon-pill is-primary" disabled={exporting || loadingCover} onClick={() => void exportPng()}>
            {exporting ? '导出中…' : '导出 2× PNG'}
          </button>
          <button type="button" className="ws-colophon-pill is-quiet" aria-label="收起" title="收起 (Esc)" onClick={requestClose}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="m3 3 10 10M13 3 3 13" /></svg>
          </button>
        </div>
      </div>
    </div>
  )
}

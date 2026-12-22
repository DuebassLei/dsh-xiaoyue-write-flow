import React from 'react'
import { formatElapsed, generatingView } from './newspic-generating-model.js'
import { NewspicMiniArtboard, parseRunPayload } from './newspic-gallery.jsx'

// 纸张排布：单行最多 8 页，超过换网格每行最多 7 页；宽 96–200px，窄画布减列。
const GAP = 18
const PAD_X = 48
const MIN_W = 96
const MAX_W = 200

function sheetLayout(canvasWidth, total) {
  const avail = Math.max(0, (canvasWidth || 1000) - PAD_X * 2)
  const maxCols = total > 8 ? 7 : Math.max(total, 1)
  const fit = Math.max(1, Math.floor((avail + GAP) / (MIN_W + GAP)))
  const cols = Math.min(maxCols, fit)
  const w = Math.max(MIN_W, Math.min(MAX_W, Math.floor((avail - GAP * (cols - 1)) / cols)))
  return { cols, w }
}

const SLOT_STATUS = { blank: '策划中', queued: '排队', drawing: '显影中', done: '已完成', failed: '没画成' }

const useIsoLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

function Sheet({ slot, index, stage, payload, cardIndex, brand, scale }) {
  const { state } = slot
  const hasFace = state === 'done' && cardIndex >= 0
  const cap = state === 'drawing' ? '显影中…'
    : state === 'queued' && stage === 'draw' ? '排队'
      : slot.kindLabel
  const status = stage === 'cancelled' && state === 'queued' ? '已取消' : SLOT_STATUS[state]
  const no = String(slot.no).padStart(2, '0')
  const label = [`第 ${slot.no} 页`, slot.kindLabel, status].filter(Boolean).join(' · ')
  return (
    <div
      className={`ws-ng-slot is-${state}${hasFace ? ' has-face' : ''}`}
      style={{ '--i': index }}
      role="img"
      aria-label={label}
    >
      <div className="ws-ng-cap" aria-hidden="true"><b>{no}</b>{state !== 'blank' && <span>{cap}</span>}</div>
      <div className="ws-ng-sheet">
        {state !== 'blank' && (
          <div className="ws-ng-draft" aria-hidden="true">
            <div className="ws-ng-draft-kind">{no} · {slot.kindLabel}</div>
            <div className="ws-ng-draft-head">{slot.heading}</div>
            <div className="ws-ng-draft-rule" />
          </div>
        )}
        <div className="ws-ng-haze" aria-hidden="true" />
        {hasFace && (
          <div className="ws-ng-face">
            <NewspicMiniArtboard
              payload={payload}
              cardIndex={cardIndex}
              author={brand?.author || ''}
              palette={brand?.palette || null}
              scale={scale}
            />
          </div>
        )}
        {state === 'failed' && (
          <div className="ws-ng-fail">
            <div className="ws-ng-fail-title">这一页没画成</div>
            {slot.error && <div className="ws-ng-fail-why" title={slot.error}>{slot.error}</div>}
          </div>
        )}
        <div className="ws-ng-grain" aria-hidden="true" />
      </div>
    </div>
  )
}

export function NewspicGenerating({
  work, runs = [], templateName = '', brand = null,
  local = null, busy = false,
  onBack, onCancel, onRetry, onOpenCanvas, onReplan, onOutlineFirst, onEditInput,
}) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const [canvasWidth, setCanvasWidth] = React.useState(0)
  const canvasRef = React.useRef(null)

  const view = generatingView({ work, runs, nowMs, local, templateName })
  const { stage, slots, doneCount, total, failedCount } = view
  const ticking = stage === 'plan' || stage === 'draw'

  React.useEffect(() => {
    if (!ticking) return undefined
    setNowMs(Date.now())
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])

  useIsoLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    setCanvasWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([entry]) => setCanvasWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const runId = work?.jobs?.active?.runId || work?.activeRunId
  const run = (Array.isArray(runs) ? runs : []).find(r => r?.id === runId) || null
  // 每次轮询都是新对象：按版本 id 与内容记忆，内容没变就不重算画板、不闪兜底卡
  const payloadKey = run ? `${run.id}:${typeof run.payload === 'string' ? run.payload : JSON.stringify(run.payload ?? null)}` : ''
  const payload = React.useMemo(() => parseRunPayload(run), [payloadKey])
  const payloadCards = Array.isArray(payload?.cards) ? payload.cards : []

  const planning = stage === 'plan' || stage === 'planfail'
  const { cols, w } = sheetLayout(canvasWidth, total)
  const elapsed = formatElapsed(view.elapsedSec)
  const remaining = total - doneCount
  const title = work?.title || (planning ? '未命名 · 策划中' : '')

  let pillStatus
  if (stage === 'planfail') pillStatus = '策划失败'
  else if (planning) pillStatus = '出图'
  else if (stage === 'cancelled') pillStatus = `已取消 · 画好 ${doneCount} 页`
  else if (stage === 'fail') pillStatus = `出图 ${doneCount}/${total} · ${failedCount} 页没画成`
  else pillStatus = `出图 ${doneCount}/${total}`

  let actions = null
  if (stage === 'plan' || stage === 'draw') {
    actions = <button type="button" className="ws-ng-pill-btn" onClick={() => onCancel?.()}>取消</button>
  } else if (stage === 'fail' || stage === 'cancelled') {
    const more = stage === 'fail' ? failedCount : remaining
    actions = (
      <>
        {more > 0 && (
          <button type="button" className="ws-ng-pill-btn is-primary" onClick={() => onRetry?.()}>
            {stage === 'fail' ? `补画 ${more} 页` : `继续画剩下 ${more} 页`}
          </button>
        )}
        <button type="button" className="ws-ng-pill-btn" onClick={() => onOpenCanvas?.()}>去画布</button>
      </>
    )
  }
  const hudHidden = stage === 'done'
  const plannerShown = planning

  return (
    <section className="ws-ng" data-stage={stage} aria-label="生成进度">
      <header className="ws-ng-bar">
        <button type="button" className="ws-ng-back" onClick={() => onBack?.()}>← 贴图作品库</button>
        <span className={`ws-ng-title${work?.title ? '' : ' is-placeholder'}`}>{title}</span>
      </header>

      <div className="ws-ng-canvas" ref={canvasRef}>
        <div className="ws-ng-stage">
          <div className="ws-ng-row" style={{ '--cols': cols, '--w': w }}>
            {slots.map((slot, i) => (
              <Sheet
                key={slot.key}
                slot={slot}
                index={i}
                stage={stage}
                payload={payload}
                cardIndex={slot.card ? payloadCards.findIndex(c => c?.id === slot.card.id) : -1}
                brand={brand}
                scale={w / 1080}
              />
            ))}
          </div>
        </div>

        <div className="ws-ng-acts" aria-hidden={hudHidden || undefined}>
          <span className={`ws-ng-act${planning ? ' is-on' : ''}`}>
            第一幕 · 策划{!planning && <i>✓</i>}
          </span>
          <span className={`ws-ng-wire${stage === 'plan' ? ' is-live' : ''}`} style={{ '--fill': planning ? 0.3 : 1 }} />
          <span className={`ws-ng-act${planning ? '' : ' is-on'}`}>
            第二幕 · 绘制{!planning && <i>{doneCount} / {total}</i>}
          </span>
        </div>

        <div
          className={`ws-ng-planner${plannerShown ? '' : ' is-gone'}${busy ? ' is-busy' : ''}`}
          aria-hidden={plannerShown ? undefined : true}
          inert={plannerShown ? undefined : ''}
        >
          <div className="ws-ng-planner-label">
            <span className="ws-ng-ink" />
            <span>{stage === 'planfail' ? '策划没有完成' : '正在通读素材，安排每一页'}</span>
          </div>
          <p className="ws-ng-quote">「{view.planner.quote}」</p>
          {stage === 'planfail' ? (
            <div className="ws-ng-planner-err">
              {view.error && <p className="ws-ng-planner-why">{view.error}</p>}
              <p>输入都还在，不会丢。</p>
              <div className="ws-ng-planner-acts">
                <button type="button" className="ws-ng-pill-btn is-primary" disabled={busy} onClick={() => onReplan?.()}>重新策划</button>
                <button type="button" className="ws-ng-pill-btn" disabled={busy} onClick={() => onOutlineFirst?.()}>先看大纲再生成</button>
                <button type="button" className="ws-ng-pill-btn" disabled={busy} onClick={() => onEditInput?.()}>回去改输入</button>
              </div>
            </div>
          ) : (
            <div className="ws-ng-chips">
              {view.planner.chips.map(chip => <span key={chip}>{chip}</span>)}
            </div>
          )}
          <div className="ws-ng-grain" aria-hidden="true" />
        </div>

        <p className="ws-ng-leave" aria-hidden={ticking ? undefined : true}>可以离开这个页面，回来会接着显示进度</p>

        <div
          className={`ws-ng-pill${actions ? '' : ' is-bare'}`}
          aria-hidden={hudHidden || undefined}
          inert={hudHidden ? '' : undefined}
        >
          {stage === 'planfail' ? (
            <span className="ws-ng-pill-step is-on is-bad" aria-live="polite">{pillStatus}</span>
          ) : (
            <>
              <span className={`ws-ng-pill-step${planning ? ' is-on' : ''}`}>
                {planning ? <><span className="ws-ng-ink" />策划</> : '✓ 策划'}
              </span>
              <span className="ws-ng-pill-seg">
                <span style={{ '--p': planning || !total ? 0 : doneCount / total }} />
              </span>
              <span className={`ws-ng-pill-step${planning ? '' : ' is-on'}`} aria-live="polite">{pillStatus}</span>
            </>
          )}
          <span className="ws-ng-pill-time">{elapsed}</span>
          {actions}
        </div>

        {stage === 'done' && (
          <div className="ws-ng-toast" role="status">{doneCount} 页已完成 · 用时 {elapsed}</div>
        )}
      </div>
    </section>
  )
}

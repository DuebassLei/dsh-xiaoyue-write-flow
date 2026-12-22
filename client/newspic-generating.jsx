/*! dsh-wechat-studio bb6351a
MIT License

Copyright (c) 2026 林月半子的AI笔记

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import React from 'react'
import { NEWSPIC_TEMPLATE_KINDS, projectRenderBase } from './newspic-model.js'
import css from './newspic-generating.css'

export function formatElapsed(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function plannerSummary(input = {}, templateName = '', projectTitle = '') {
  const count = Number.isInteger(input.referenceCount) && input.referenceCount > 0 ? input.referenceCount : 0
  const raw = String(input.prompt ?? '').trim() || String(projectTitle ?? '').trim()
  const quote = raw
    ? (raw.length > 80 ? `${raw.slice(0, 80)}…` : raw)
    : count ? `根据 ${count} 份素材策划` : '正在策划贴图'
  const n = input?.pageCount
  const chips = [
    templateName || '自动风格',
    Number.isInteger(n) ? `${n} 页` : '页数 AI 决定',
    ...(count ? [`${count} 份素材`] : []),
  ]
  return { quote, chips }
}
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

function Sheet({ slot, index, stage, project, author, scale, Artboard }) {
  const { state } = slot
  const hasFace = state === 'done'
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
            <div className="np-page-thumb-scale" style={{ transform: 'scale(' + scale + ')' }}>
              <Artboard page={project.pages[index]} options={projectRenderBase(project, { index, total: project.pages.length, author })} />
            </div>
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

export function NewspicGenerating({ project, job, author, Artboard, busy, onBack, onCancel, onReplan, onOutlineFirst, onEditInput }) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const [canvasWidth, setCanvasWidth] = React.useState(0)
  const canvasRef = React.useRef(null)

  const stage = job.status === 'succeeded' ? 'done' : job.status === 'failed' ? 'planfail' : job.stage === 'designing' ? 'draw' : 'plan'
  const planning = stage === 'plan' || stage === 'planfail'
  const pages = project.pages ?? []
  const activeIndices = Array.isArray(job.activeIndices) ? job.activeIndices : []
  // 重新进入时，绘制进度可能先于页面内容返回。
  const total = planning ? Number(job.pageCount) || 4 : Math.max(pages.length, job.pagesTotal || 0)
  const slots = Array.from({ length: total }, (_, index) => {
    const page = pages[index]
    const state = planning ? 'blank'
      : page && (page.html || stage === 'done') ? 'done'
        : activeIndices.includes(index) ? 'drawing' : 'queued'
    return { key: index, no: index + 1, state, heading: page?.heading, kindLabel: NEWSPIC_TEMPLATE_KINDS.find(t => t.kind === page?.kind)?.label }
  })
  const doneCount = slots.filter(slot => slot.state === 'done').length
  const view = { planner: plannerSummary(job, job.templateName, project.title), error: job.error, elapsedSec: ((job.finishedAt ?? nowMs) - job.startedAt) / 1000 }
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

  const { cols, w } = sheetLayout(canvasWidth, total)
  const elapsed = formatElapsed(view.elapsedSec)
  const title = job.prompt || project.title
  const pillStatus = stage === 'planfail' ? '策划失败' : planning ? '出图' : '出图 ' + doneCount + '/' + total
  const actions = ticking && <button type="button" className="ws-ng-pill-btn" disabled={busy} onClick={onCancel}>取消</button>
  const hudHidden = stage === 'done'
  const plannerShown = planning

  return (
    <section className="ws-ng" data-stage={stage} aria-label="生成进度">
      <style>{css}</style>
      <header className="ws-ng-bar">
        <button type="button" className="ws-ng-back" onClick={() => onBack?.()}>← 贴图作品库</button>
        <span className={`ws-ng-title${title ? '' : ' is-placeholder'}`}>{title}</span>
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
                project={project}
                Artboard={Artboard}
                author={author}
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

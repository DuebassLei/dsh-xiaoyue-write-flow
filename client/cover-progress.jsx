import React from 'react'
import { formatElapsed, resolveCoverProgress, resolveLocalElapsedOrigin } from './cover-progress-model.js'

const seenJobStarts = new Map()

function useElapsedClock(jobId, active) {
  const [now, setNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!active) {
      resolveLocalElapsedOrigin(null, false, Date.now(), seenJobStarts)
      return
    }
    const tickNow = Date.now()
    resolveLocalElapsedOrigin(jobId, true, tickNow, seenJobStarts)
    setNow(tickNow)
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, jobId])

  if (!active) return '00:00'
  const origin = resolveLocalElapsedOrigin(jobId, true, now, seenJobStarts) ?? now
  return formatElapsed(now - origin)
}

function StepCheckIcon() {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M2 5.3L4.1 7.4L8.2 2.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CropMarks() {
  return (
    <span className="ws-cover-crops" aria-hidden="true">
      <i className="is-tl" />
      <i className="is-tr" />
      <i className="is-bl" />
      <i className="is-br" />
    </span>
  )
}

export function CoverProofPlate({ cover, src, progress }) {
  const isDeveloping = Boolean(progress)
  const elapsed = useElapsedClock(progress?.job?.id ?? null, isDeveloping)

  if (!isDeveloping && cover) {
    return (
      <div className="ws-cover-preview">
        <img src={src} alt={cover.title} />
      </div>
    )
  }

  if (!isDeveloping) {
    return (
      <div className="ws-cover-preview is-plate-empty">
        <div className="ws-cover-plate is-empty">
          <CropMarks />
          <span className="ws-cover-safe-guide" aria-hidden="true" />
          <div className="ws-cover-empty-caption">
            <span className="ws-cover-ratio">2.35 : 1</span>
            <span className="ws-cover-sub">头条封面印样</span>
          </div>
        </div>
      </div>
    )
  }

  const { currentStage, stageNumber, totalStages, detail, job } = progress
  const batchTag = job.stage !== 'prompt' && job.count > 1 ? `第 ${job.index}/${job.count} 张` : null

  return (
    <div className={`ws-cover-preview is-developing${cover ? ' has-underlay' : ''}`}>
      {cover ? (
        <img className="ws-cover-underlay" src={src} alt={cover.title} aria-hidden="true" />
      ) : null}
      <div className="ws-cover-plate is-developing" aria-hidden="true">
        <span className="ws-cover-aura" />
        <span className="ws-cover-scan" />
        <CropMarks />
        <div className="ws-cover-stage-plaque">
          <div className="ws-cover-stage-eyebrow">
            <span className="ws-cover-live-dot" />
            <span className="ws-cover-stage-code">{stageNumber} / {totalStages}</span>
            {batchTag ? <span className="ws-cover-stage-batch">{batchTag}</span> : null}
            <span className="ws-cover-stage-timer">{elapsed}</span>
          </div>
          <strong className="ws-cover-stage-title">{currentStage.title}</strong>
          <span className="ws-cover-stage-detail">{detail}</span>
        </div>
      </div>
    </div>
  )
}

export function CoverJobProgress({
  job,
  runs = null,
  coverStyles = null,
  pending = null,
  progress: precomputed = null,
  variant = 'compact',
}) {
  const progress = precomputed ?? resolveCoverProgress(job, { runs, coverStyles, pending })
  const elapsed = useElapsedClock(progress?.job?.id ?? null, Boolean(progress))

  if (!progress) return null

  const { steps, frames, percent, styleLabel, specTags, currentStage, detail, statusLine } = progress
  const isWide = variant === 'wide'
  const hasMeta = isWide || Boolean(styleLabel) || specTags.length > 0

  return (
    <div
      className={`ws-cvp-ledger${isWide ? ' is-wide' : ' is-compact'}`}
      role="status"
      aria-live="polite"
    >
      <span className="ws-sr-only">{statusLine}</span>

      <div className="ws-cvp-rail" aria-hidden="true">
        <span className="ws-cvp-rail-fill" style={{ width: `${percent}%` }} />
      </div>

      {hasMeta ? (
        <div className="ws-cvp-head">
          {isWide ? (
            <div className="ws-cvp-head-main">
              <span className="ws-cover-live-dot" aria-hidden="true" />
              <strong className="ws-cvp-head-title">{currentStage.title}</strong>
              <span className="ws-cvp-head-detail">{detail}</span>
            </div>
          ) : (
            <div className="ws-cvp-tags">
              {styleLabel ? <span className="ws-cvp-style" title={styleLabel}>{styleLabel}</span> : null}
              {specTags.map(tag => (
                <span key={tag} className="ws-cvp-tag">{tag}</span>
              ))}
            </div>
          )}
          {isWide ? (
            <span className="ws-cvp-timer" aria-hidden="true">{elapsed}</span>
          ) : null}
        </div>
      ) : null}

      <ol className="ws-cvp-steps" aria-label="封面生成阶段">
        {steps.map((step, idx) => (
          <li key={step.id} className={`ws-cvp-step is-${step.state}`}>
            <span className="ws-cvp-node" aria-hidden="true">
              {step.state === 'done' ? (
                <StepCheckIcon />
              ) : step.state === 'active' ? (
                <i className="ws-cvp-node-core" />
              ) : (
                <span className="ws-cvp-node-num">{step.num}</span>
              )}
            </span>
            <span className="ws-cvp-step-label">{step.shortLabel}</span>
            {idx < steps.length - 1 ? (
              <span
                className={`ws-cvp-connector${step.state === 'done' ? ' is-done' : ''}`}
                aria-hidden="true"
              />
            ) : null}
          </li>
        ))}
      </ol>

      {frames.length > 1 ? (
        <div className="ws-cvp-frames" aria-label="本批印样进度">
          <span className="ws-cvp-frames-label">印样队列</span>
          <div className="ws-cvp-frames-strip">
            {frames.map(frame => (
              <span
                key={frame.number}
                className={`ws-cvp-frame is-${frame.state}`}
                title={`第 ${frame.number} 张`}
              >
                {frame.state === 'done' ? <StepCheckIcon /> : String(frame.number).padStart(2, '0')}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

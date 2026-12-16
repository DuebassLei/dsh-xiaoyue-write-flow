// 排版预览右侧「付梓送印单」：真实四道工序印记、暗房素材底片格、压图实况与失败就地指引。
import React from 'react'
import {
  formatElapsed,
  formatImageTileTooltip,
  IMAGE_STATUS_META,
  resolveDraftElapsedOrigin,
} from './draft-push-model.js'

const seenDraftStarts = new Map()

export function useDraftElapsedClock(jobId, active) {
  const [now, setNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!active) {
      resolveDraftElapsedOrigin(null, false, Date.now(), seenDraftStarts)
      return undefined
    }
    const tickNow = Date.now()
    resolveDraftElapsedOrigin(jobId, true, tickNow, seenDraftStarts)
    setNow(tickNow)
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [active, jobId])

  if (!active) return '00:00'
  const origin = resolveDraftElapsedOrigin(jobId, true, now, seenDraftStarts) ?? now
  return formatElapsed(now - origin)
}

function CheckGlyph({ size = 9 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M2 5.3L4.1 7.4L8.2 2.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CrossGlyph({ size = 9 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M2.6 2.6L7.4 7.4M7.4 2.6L2.6 7.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ProofTile({ image }) {
  const [broken, setBroken] = React.useState(false)
  const num = String(image.index + 1).padStart(2, '0')
  const isActive = image.status === 'rendering'
    || image.status === 'fetching'
    || image.status === 'compressing'
    || image.status === 'uploading'
    || image.status === 'retrying'
  const meta = IMAGE_STATUS_META[image.status] ?? IMAGE_STATUS_META.pending
  const tooltip = formatImageTileTooltip(image)
  const src = image.url ? image.url.replace(/&amp;/g, '&') : ''

  return (
    <span
      className={`ws-dp-tile is-${image.status}${isActive ? ' is-live' : ''}${image.compressed ? ' is-compressed' : ''}`}
      title={tooltip}
      aria-label={tooltip}
    >
      {src && !broken ? (
        <>
          <img
            className="ws-dp-tile-img"
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
          <span className="ws-dp-tile-num" aria-hidden="true">{num}</span>
        </>
      ) : (
        <span className="ws-dp-tile-fallback" aria-hidden="true">{num}</span>
      )}
      {isActive ? <span className="ws-dp-tile-scan" aria-hidden="true" /> : null}
      {image.status === 'failed' ? (
        <span className="ws-dp-tile-mark is-failed" aria-hidden="true">!</span>
      ) : isActive && meta.badge ? (
        <span className="ws-dp-tile-mark is-live" aria-hidden="true">{meta.badge}</span>
      ) : null}
    </span>
  )
}

export function DraftPushLedger({
  view,
  elapsed,
  onRetry,
  onRetryFailed,
  onDismiss,
  onCopyIp,
  onOpenColophon,
  canOpenColophon = false,
}) {
  const [copiedIp, setCopiedIp] = React.useState(false)
  const [sheetExpanded, setSheetExpanded] = React.useState(false)
  const copiedTimer = React.useRef(0)

  React.useEffect(() => () => clearTimeout(copiedTimer.current), [])
  React.useEffect(() => {
    setCopiedIp(false)
    setSheetExpanded(false)
  }, [view?.job?.id, view?.status])

  if (!view) return null

  const {
    job,
    status,
    isRunning,
    isSucceeded,
    isFailed,
    hasImages,
    steps,
    percent,
    headline,
    detail,
    counterText,
    imageStats,
    recoveryHint,
    whitelistIp,
    srText,
  } = view

  const compactGrid = imageStats.total > 12
  const canToggle = isSucceeded && imageStats.total > 0 && !imageStats.failed
  const showSheet = imageStats.total > 0 && (!canToggle || sheetExpanded)
  const showProof = isSucceeded && canOpenColophon && onOpenColophon
  const showRetry = isSucceeded && imageStats.failed > 0 && (onRetryFailed || onRetry)
  const failedImages = job.images.filter(item => item.status === 'failed')
  const visibleWarnings = showSheet && failedImages.length
    ? job.warnings.filter(w => !/^第 \d+ 张图没能转存/.test(w))
    : job.warnings

  const handleCopyIp = async () => {
    if (!whitelistIp || !onCopyIp) return
    const ok = await onCopyIp(whitelistIp)
    if (!ok) return
    setCopiedIp(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopiedIp(false), 1800)
  }

  const isNewspic = view.kind === 'newspic'
  const sheetTitle = isNewspic ? '贴图' : '正文图片'
  const accountName = typeof job.accountName === 'string' ? job.accountName.trim() : ''
  const sheetProgressText = isNewspic && job.stage === 'render'
    ? `${view.renderedCount ?? 0} / ${job.renderTotal || imageStats.total}`
    : `${imageStats.settled} / ${imageStats.total}`

  return (
    <div
      className={`ws-dp-ledger is-${status}${isNewspic ? ' is-newspic' : ''}`}
      role={isFailed ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span className="ws-sr">{srText}</span>

      {isRunning && (
        <div className="ws-dp-rail" aria-hidden="true">
          <span className="ws-dp-rail-fill" style={{ width: `${percent}%` }} />
        </div>
      )}

      <div className="ws-dp-head">
        <div className="ws-dp-head-main">
          {isRunning ? (
            <span className="ws-dp-beacon" aria-hidden="true" />
          ) : isSucceeded ? (
            <span className="ws-dp-seal is-ok" aria-hidden="true">
              <CheckGlyph size={13} />
            </span>
          ) : (
            <span className="ws-dp-seal is-bad" aria-hidden="true">
              <CrossGlyph size={8} />
            </span>
          )}
          <strong className="ws-dp-title">{headline}</strong>
          {accountName ? <span className="ws-dp-account" title={`目标公众号：${accountName}`}>{accountName}</span> : null}
        </div>

        <div className="ws-dp-head-end">
          <span className="ws-dp-counter" aria-hidden="true">
            {isRunning && !hasImages ? elapsed : counterText}
          </span>
          {!isRunning && onDismiss ? (
            <button
              type="button"
              className="ws-dp-close"
              aria-label="收起送印单"
              title="收起"
              onClick={onDismiss}
            >
              <CrossGlyph size={12} />
            </button>
          ) : null}
        </div>
      </div>

      {!isSucceeded && (
        <ol
          className={`ws-dp-steps is-c${steps.length}`}
          aria-label="推送草稿箱工序"
        >
          {steps.map((step, idx) => (
            <li key={step.id} className={`ws-dp-step is-${step.state}`}>
              <span className="ws-dp-node" aria-hidden="true">
                {step.state === 'done' ? (
                  <CheckGlyph size={9} />
                ) : step.state === 'failed' ? (
                  <CrossGlyph size={8} />
                ) : step.state === 'active' ? (
                  <i className="ws-dp-node-core" />
                ) : (
                  <span className="ws-dp-node-num">{step.num}</span>
                )}
              </span>
              <span className="ws-dp-step-label">{step.shortLabel}</span>
              {idx < steps.length - 1 ? (
                <span
                  className={`ws-dp-connector${step.state === 'done' ? ' is-done' : ''}`}
                  aria-hidden="true"
                />
              ) : null}
            </li>
          ))}
        </ol>
      )}

      {isFailed ? (
        <div className="ws-dp-error">
          <p className="ws-dp-error-text">{detail}</p>
          <div className="ws-dp-actions">
            {whitelistIp && onCopyIp ? (
              <button type="button" className="ws-dp-action-sub" onClick={() => void handleCopyIp()}>
                {copiedIp ? '已复制 IP ✓' : `复制 IP · ${whitelistIp}`}
              </button>
            ) : null}
            {onRetry ? (
              <button type="button" className="ws-dp-action-primary" onClick={onRetry}>
                重新推送
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="ws-dp-detail">{detail}</p>
      )}

      {isSucceeded && imageStats.total > 0 ? (
        <dl className="ws-dp-stats" aria-label={`${sheetTitle}统计`}>
          <div>
            <dt>{isNewspic ? (imageStats.cached > 0 ? '新传' : '上传成功') : '转存成功'}</dt>
            <dd>{isNewspic && imageStats.cached > 0 ? Math.max(0, imageStats.done - imageStats.cached) : imageStats.done}<small> / {imageStats.total}</small></dd>
          </div>
          <div><dt>复用</dt><dd>{imageStats.cached}</dd></div>
          <div><dt>压缩</dt><dd>{imageStats.compressed}</dd></div>
          {imageStats.retried > 0 && <div><dt>重试恢复</dt><dd>{imageStats.retried}</dd></div>}
        </dl>
      ) : null}

      {showSheet ? (
        <div className="ws-dp-sheet">
          {!canToggle && (
            <div className="ws-dp-sheet-head">
              <span className="ws-dp-sheet-label">{sheetTitle}</span>
              <span className="ws-dp-sheet-meta">
                {imageStats.failed > 0 && <span className="is-warn">{imageStats.failed} 张失败</span>}
                {!isSucceeded && sheetProgressText}
              </span>
            </div>
          )}
          <div
            className={`ws-dp-grid${compactGrid ? ' is-compact' : ''}`}
            aria-label={`${sheetTitle}同步明细`}
          >
            {job.images.map(image => (
              <ProofTile key={`${image.index}-${image.url}`} image={image} />
            ))}
          </div>
          {failedImages.length ? (
            <ul className="ws-dp-failed-list">
              {failedImages.map(item => (
                <li key={`fail-${item.index}`}>
                  <b>{String(item.index + 1).padStart(2, '0')}</b>
                  <span>{item.error || (isNewspic ? '上传失败，点击重新推送可续传' : '转存失败，草稿里保留原链')}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {isSucceeded && visibleWarnings.length ? (
        <ul className="ws-dp-warnings" aria-label="推送提醒">
          {visibleWarnings.map((warning, idx) => (
            <li key={`warn-${idx}`}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {(isSucceeded || isFailed) && recoveryHint ? (
        <p className="ws-dp-tip">{recoveryHint}</p>
      ) : null}

      {canToggle || showProof || showRetry ? (
        <div className="ws-dp-foot">
          {showProof && (
            <button type="button" className="ws-dp-colophon-btn" onClick={onOpenColophon}>
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 2.5h12V18l-3-2-3 2-3-2-3 2zM7 7h6M7 10.5h4" />
              </svg>
              查看校样单
            </button>
          )}
          {canToggle && (
            <button type="button" className="ws-dp-sheet-toggle" aria-expanded={sheetExpanded} onClick={() => setSheetExpanded(open => !open)}>
              {sheetExpanded ? '收起图片' : '图片明细'}
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
              </svg>
            </button>
          )}
          {showRetry ? (
            <button
              type="button"
              className="ws-dp-retry-link"
              title="跳过已成功素材，仅补传失败项并原地更新原草稿"
              onClick={onRetryFailed ?? onRetry}
            >
              补传 {imageStats.failed} 张失败素材
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

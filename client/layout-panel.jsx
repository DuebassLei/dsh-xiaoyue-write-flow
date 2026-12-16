// 排版预览右栏：全部排版设置。iframe 里的页面只负责画文章，风格 / 配色走 studioLayout，其余走 act。
import React from 'react'
import { newspicGuide } from './xhs-editor-model.js'
import { END_MARK_STYLES } from '../src/end-mark.js'
import { IMAGE_FRAME_STYLES } from '../src/image-frame.js'
import { hasEverPushedDraft, markDraftPushed } from './colophon-model.js'
import { primeCraftAudio } from './sound-craft.js'
import { act, copyRichText, copyText, getMpSelection, openColophonSlip, setState, toast, useStudio } from './state.js'
import { MpAccountPicker } from './mp-account-picker.jsx'
import { applyCustomPlan, bannerStatus, customSwatch, nextPending, reviewSummary, sectionSubtitleStats, subtitleStatus } from './layout-panel-model.js'
import { deriveCustomTheme, normalizeHex } from '../src/custom-theme.js'
import { MoreMenu } from './style-row.jsx'
import { SlidingTabs, usePresenceValue } from './motion.jsx'
import { DraftPushLedger, useDraftElapsedClock } from './draft-push-ledger.jsx'
import { resolveDraftPushView } from './draft-push-model.js'

export async function runSectionSubtitles(article) {
  await act('headings/subtitles', { id: article.id })
}

function Section({ title, aside, children, className = '' }) {
  return (
    <section className={`ws-lp-section ${className}`}>
      {title ? (
        <div className="ws-lp-head">
          <h3>{title}</h3>
          {aside ? <span className="ws-lp-aside">{aside}</span> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}

const TIP_ENTER_MS = 110
const TIP_LEAVE_MS = 80
const TIP_WARM_MS = 300
const TIP_EXIT_MS = 140

/** 查找 position:fixed 实际相对的包含块原点（祖先含 transform/filter/contain 时不为视口原点） */
function fixedOrigin(el) {
  let cur = el?.parentElement
  while (cur && cur !== document.documentElement && cur !== document.body) {
    const cs = window.getComputedStyle(cur)
    if (
      (cs.transform && cs.transform !== 'none') ||
      (cs.perspective && cs.perspective !== 'none') ||
      (cs.filter && cs.filter !== 'none') ||
      (cs.backdropFilter && cs.backdropFilter !== 'none') ||
      (cs.contain && /(paint|layout|strict|content)/.test(cs.contain)) ||
      (cs.willChange && /(transform|perspective|filter)/.test(cs.willChange))
    ) {
      const r = cur.getBoundingClientRect()
      return { left: r.left + cur.clientLeft, top: r.top + cur.clientTop }
    }
    cur = cur.parentElement
  }
  return { left: 0, top: 0 }
}

export function useArtTooltip() {
  const tipId = React.useId()
  const [active, setActive] = React.useState(null)
  const activeRef = React.useRef(null)
  const registryRef = React.useRef(new Map())
  const enterTimer = React.useRef(0)
  const leaveTimer = React.useRef(0)
  const lastVisibleAt = React.useRef(0)

  const clearTimers = React.useCallback(() => {
    clearTimeout(enterTimer.current)
    clearTimeout(leaveTimer.current)
    enterTimer.current = 0
    leaveTimer.current = 0
  }, [])

  const hideNow = React.useCallback(() => {
    clearTimers()
    if (activeRef.current) lastVisibleAt.current = Date.now()
    activeRef.current = null
    setActive(null)
  }, [clearTimers])

  const show = React.useCallback((anchor, id, fallback, immediate = false) => {
    if (!anchor || !id) return
    clearTimers()
    const commit = () => {
      const next = { anchor, id, fallback }
      activeRef.current = next
      lastVisibleAt.current = Date.now()
      setActive(next)
    }
    const warm = Boolean(activeRef.current) || (Date.now() - lastVisibleAt.current < TIP_WARM_MS)
    if (immediate || warm) {
      commit()
      return
    }
    enterTimer.current = setTimeout(() => {
      enterTimer.current = 0
      commit()
    }, TIP_ENTER_MS)
  }, [clearTimers])

  const scheduleHide = React.useCallback(anchor => {
    clearTimeout(enterTimer.current)
    enterTimer.current = 0
    clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => {
      leaveTimer.current = 0
      if (!anchor || activeRef.current?.anchor === anchor) {
        if (activeRef.current) lastVisibleAt.current = Date.now()
        activeRef.current = null
        setActive(null)
      }
    }, TIP_LEAVE_MS)
  }, [])

  React.useEffect(() => {
    const onDismiss = () => hideNow()
    const onKey = event => { if (event.key === 'Escape') hideNow() }
    window.addEventListener('resize', onDismiss)
    window.addEventListener('scroll', onDismiss, true)
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimers()
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [clearTimers, hideNow])

  const bind = data => {
    if (!data) return {}
    registryRef.current.set(data.id, data)
    return {
      'aria-describedby': active?.id === data.id ? tipId : undefined,
      onPointerEnter: event => { if (event.pointerType !== 'touch') show(event.currentTarget, data.id, data, false) },
      onPointerLeave: event => { if (event.pointerType !== 'touch') scheduleHide(event.currentTarget) },
      onFocus: event => {
        if (event.currentTarget.matches?.(':focus-visible')) show(event.currentTarget, data.id, data, true)
      },
      onBlur: event => scheduleHide(event.currentTarget),
    }
  }

  const resolve = item => (item ? { anchor: item.anchor, data: registryRef.current.get(item.id) ?? item.fallback } : null)

  return { id: tipId, active, resolve, bind, hideNow }
}

export function ArtTooltip({ id, active, resolve }) {
  const { mounted, closing, value } = usePresenceValue(active, TIP_EXIT_MS)
  const tipRef = React.useRef(null)
  const [pos, setPos] = React.useState(null)
  const [entered, setEntered] = React.useState(false)
  const [gliding, setGliding] = React.useState(false)
  const wasMeasured = React.useRef(false)
  const resolved = resolve(value)

  React.useLayoutEffect(() => {
    if (!mounted || !resolved?.anchor?.isConnected || !tipRef.current) {
      if (!mounted) {
        wasMeasured.current = false
        setGliding(false)
        setEntered(false)
        setPos(null)
      }
      return
    }
    const rect = resolved.anchor.getBoundingClientRect()
    const tip = tipRef.current
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    if (!w || !h) return
    const origin = fixedOrigin(tip)
    const vw = window.innerWidth
    const vh = window.innerHeight
    const margin = 10
    const gap = 10
    const centerX = rect.left + rect.width / 2
    let vx = Math.round(centerX - w / 2)
    vx = Math.max(margin, Math.min(vw - w - margin, vx))
    let below = false
    let vy = Math.round(rect.top - h - gap)
    if (vy < margin && rect.bottom + gap + h <= vh - margin) {
      below = true
      vy = Math.round(rect.bottom + gap)
    }
    const x = Math.round(vx - origin.left)
    const y = Math.round(vy - origin.top)
    const arrowX = Math.round(Math.max(14, Math.min(w - 14, centerX - vx)))
    setPos(prev => (prev && prev.x === x && prev.y === y && prev.arrowX === arrowX && prev.below === below ? prev : { x, y, arrowX, below }))
    if (wasMeasured.current) {
      setGliding(true)
    } else {
      wasMeasured.current = true
      setGliding(false)
    }
  }, [mounted, resolved?.anchor, resolved?.data?.id, resolved?.data?.title, resolved?.data?.desc, resolved?.data?.hex, resolved?.data?.active, resolved?.data?.rec])

  React.useEffect(() => {
    if (!mounted || !pos || entered) return undefined
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [mounted, pos, entered])

  if (!mounted || !resolved) return null
  const { data } = resolved
  const isClosing = closing && !active
  const isOpen = entered && !isClosing
  const style = pos
    ? { transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`, '--tip-arrow-x': `${pos.arrowX}px` }
    : { visibility: 'hidden', opacity: 0 }
  const swapKey = `${data.kind}:${data.id}:${data.hex ?? ''}`

  return (
    <div
      ref={tipRef}
      id={id}
      role="tooltip"
      className={`ws-lp-tip${isOpen ? ' is-open' : ''}${gliding ? ' is-gliding' : ''}${isClosing ? ' is-closing' : ''}${pos?.below ? ' is-below' : ''}`}
      style={style}
    >
      <div className={`ws-lp-tip-card is-${data.kind}`}>
        <div key={swapKey} className="ws-lp-tip-inner">
          {data.kind === 'palette' ? (
            <div className="ws-lp-tip-palette">
              <span
                className={`ws-lp-tip-jewel${data.empty ? ' is-empty' : ''}`}
                style={data.color ? { '--tip-swatch': data.color } : undefined}
              >
                {data.empty ? '+' : null}
              </span>
              <strong className="ws-lp-tip-name">{data.title}</strong>
              {data.hex ? (
                <>
                  <i className="ws-lp-tip-sep" />
                  <span className="ws-lp-tip-hex">{data.hex}</span>
                </>
              ) : data.sub ? (
                <>
                  <i className="ws-lp-tip-sep" />
                  <span className="ws-lp-tip-sub">{data.sub}</span>
                </>
              ) : null}
              {data.rec && !data.active ? <span className="ws-lp-tip-rec">推荐</span> : null}
              {data.active ? <span className="ws-lp-tip-now">当前</span> : null}
            </div>
          ) : (
            <div className="ws-lp-tip-choice">
              <div className="ws-lp-tip-choice-head">
                <strong className="ws-lp-tip-name">{data.title}</strong>
                {data.badge ? <span className="ws-lp-tip-badge">{data.badge}</span> : null}
                {data.active ? <span className="ws-lp-tip-now">当前</span> : null}
              </div>
              {data.desc ? <p className="ws-lp-tip-desc">{data.desc}</p> : null}
            </div>
          )}
        </div>
      </div>
      <span className="ws-lp-tip-arrow" />
    </div>
  )
}

function ChoiceGrid({ label, cols, items, value, onPick, disabled, tooltip }) {
  const focusable = items.some(item => item.id === value) ? value : items[0]?.id
  const onKeyDown = event => {
    const multiRow = cols > 1 && items.length > cols
    const step = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: multiRow ? cols : 1,
      ArrowUp: multiRow ? -cols : -1,
    }[event.key]
    if (!step || disabled) return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll('[role="radio"]')]
    const at = buttons.indexOf(document.activeElement)
    if (at < 0) return
    let next
    if (multiRow && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const candidate = at + step
      if (candidate >= 0 && candidate < buttons.length) {
        next = candidate
      } else {
        const col = at % cols
        next = step > 0
          ? (col < buttons.length ? col : 0)
          : col + Math.floor((buttons.length - 1 - col) / cols) * cols
      }
    } else {
      next = (at + step + buttons.length) % buttons.length
    }
    buttons[next]?.focus()
    if (items[next] && items[next].id !== value) onPick(items[next].id)
  }
  return (
    <SlidingTabs activeKey={value} selector='[aria-checked="true"]' role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}
      className={`ws-lp-seg is-c${cols}${disabled ? ' is-disabled' : ''}`} thumbClassName="ws-lp-seg-thumb" onKeyDown={onKeyDown}>
      {items.map(item => {
        const active = value === item.id
        const tipData = tooltip && item.title
          ? { kind: 'choice', id: `${label}:${item.id}`, title: item.name, badge: item.badge, desc: item.title, active }
          : null
        const tipProps = tipData ? tooltip.bind(tipData) : {}
        return (
          <button key={item.id} type="button" role="radio" aria-checked={active} className="ws-lp-seg-item"
            title={tipData ? undefined : item.title}
            tabIndex={item.id === focusable ? 0 : -1}
            {...tipProps}
            onClick={() => {
              if (!disabled && !active) onPick(item.id)
            }}>{item.name}</button>
        )
      })}
    </SlidingTabs>
  )
}

function AvatarField({ frameRef, ready, bad, onEdit, onFallback }) {
  const [value, setValue] = React.useState('')
  const [help, setHelp] = React.useState(false)
  const touched = React.useRef(false)
  const bridge = () => frameRef.current?.contentWindow?.studioLayout
  // 新 iframe 就绪后：用户改过就把输入带过去，没改过就读页面里记着的值
  React.useEffect(() => {
    if (!ready) return
    if (touched.current) bridge()?.setAvatar(value.trim())
    else setValue(bridge()?.avatar() ?? '')
  }, [ready])
  const onChange = event => {
    const next = event.target.value
    touched.current = true
    onEdit()
    setValue(next)
    bridge()?.setAvatar(next.trim())
  }
  return (
    <Section className="is-last">
      <label htmlFor="ws-lp-avatar" className="ws-lp-label">公众号头像</label>
      <input id="ws-lp-avatar" type="text" className="ws-lp-input" placeholder="https://mmbiz.qpic.cn/…" value={value} onChange={onChange}
        aria-invalid={bad || undefined} aria-describedby={bad ? 'ws-lp-avatar-bad' : undefined} />
      {bad ? (
        <p id="ws-lp-avatar-bad" className="ws-lp-note is-bad" role="alert">
          头像地址要以 https://mmbiz.qpic.cn/ 开头（公众号图库里的图）{' '}
          <button type="button" className="ws-lp-text" onClick={onFallback}>改用默认徽章直接复制</button>
        </p>
      ) : null}
      <p className="ws-lp-note">
        不填就用作者首字做徽章。地址要从公众号素材库复制，
        <button type="button" className="ws-lp-text" aria-expanded={help} onClick={() => setHelp(open => !open)}>怎么拿</button>
      </p>
      {help ? (
        <ol className="ws-lp-steps">
          <li>登录公众号后台，在「内容管理 → 素材库」上传头像图片</li>
          <li>点开图片后右键选择「复制图片地址」</li>
          <li>粘贴到上方输入框（以 <code>https://mmbiz.qpic.cn/</code> 开头）</li>
        </ol>
      ) : null}
    </Section>
  )
}

const CUSTOM_PARTS = [['main', '主色'], ['soft', '浅底'], ['tint', '淡色'], ['line', '线色'], ['mark', '高亮']]

function CustomEditor({ text, onText, canApply, busy, onApply, onCancel }) {
  const hex = normalizeHex(text.trim())
  const theme = hex ? deriveCustomTheme(hex) : null
  const bad = text.trim() !== '' && !hex
  return (
    <div className="ws-lp-custom" id="ws-lp-custom"
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }}>
      <div className="ws-lp-custom-row">
        <input type="color" className="ws-lp-picker" aria-label="取色器" value={(hex ?? '#000000').toLowerCase()} disabled={busy}
          onChange={event => onText(event.target.value.toUpperCase())} />
        <input type="text" className="ws-lp-input" aria-label="十六进制颜色" placeholder="#C9643E" spellCheck={false} autoFocus maxLength={12}
          value={text} aria-invalid={bad || undefined} aria-describedby={bad ? 'ws-lp-custom-bad' : undefined} disabled={busy}
          onChange={event => onText(event.target.value)}
          onBlur={() => { if (hex) onText(hex) }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (hex) onText(hex) } }} />
      </div>
      {bad ? <p id="ws-lp-custom-bad" className="ws-lp-note is-bad" role="alert">请输入 6 位十六进制颜色，例如 #C9643E</p> : null}
      {theme ? (
        <div className="ws-lp-custom-chips" role="img" aria-label="推导出的配色">
          {CUSTOM_PARTS.map(([key, name]) => <i key={key} title={name} style={{ background: theme[key] }} />)}
        </div>
      ) : null}
      {theme?.darkened ? <p className="ws-lp-note">这个颜色在白底上太浅，已自动加深到 {theme.main}，正文才看得清。</p> : null}
      <div className="ws-lp-custom-actions">
        <button type="button" className="ws-lp-text" onClick={onCancel}>取消</button>
        <button type="button" className="ws-btn ws-lp-apply" disabled={!canApply || busy} onClick={onApply}>应用</button>
      </div>
    </div>
  )
}

const PART = { copy: null, draft: null, banner: 'banner', body: 'body' }
const WHAT = { copy: '全文', banner: '横幅', body: '正文' }

function parseReviewStats(raw) {
  if (!raw) return []
  const items = String(raw)
    .split(/[，,]/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const m = part.match(/^(.+?)\s+(\d+)$/)
      return m ? { label: m[1].trim(), count: Number(m[2]) } : { label: part, count: null }
    })
  const nonZero = items.filter(item => item.count === null || item.count > 0)
  return nonZero.length ? nonZero : items
}

function SendSection({ info, ready, legacy, summary, open, queued, flash, draftView, onRequest, onRetryFailed, onToggle, onConfirm, onLook, onDismissDraft, onCopyIp, confirmRef, hasBanner, canOpenColophon, onOpenColophon }) {
  const gated = Boolean(queued)
  const drafting = Boolean(draftView?.isRunning)
  const draftElapsed = useDraftElapsedClock(draftView?.job?.id ?? null, drafting)
  const review = info?.review
  const beforeItems = review?.before ?? []
  const videoItems = review?.videos ?? []
  const noteItems = review?.notes ?? []
  const statItems = React.useMemo(() => parseReviewStats(review?.stats), [review?.stats])
  const summaryDetail = summary.text.replace(/^自查\s*·\s*/, '')
  const allClear = Boolean(review && !summary.expandable && !summary.dot)
  const showStandaloneColophon = canOpenColophon && !draftView?.isSucceeded
  return (
    <section className="ws-lp-section ws-lp-send" aria-label="发出去">
      <MpAccountPicker label="发布到" compact disabled={drafting} />
      <button type="button" className={`ws-lp-copy${gated ? ' is-secondary' : ''}`} disabled={!ready} onClick={() => onRequest('copy')}>
        {flash ? '已复制' : '复制全文到公众号'}
      </button>
      <div className="ws-lp-send-row">
        <button
          type="button"
          className={`ws-lp-push${drafting ? ' is-pushing' : ''}${draftView?.isSucceeded ? ' is-done' : ''}${draftView?.isFailed ? ' is-failed' : ''}`}
          style={drafting ? { '--dp-progress': `${draftView.percent}%` } : undefined}
          aria-busy={drafting || undefined}
          disabled={!ready || drafting}
          onClick={() => onRequest('draft')}
        >
          {drafting ? (
            <span className="ws-lp-push-live">
              <span className="ws-lp-push-live-main">
                <span className="ws-dp-beacon" aria-hidden="true" />
                <span className="ws-lp-push-live-text">{draftView.buttonLabel}</span>
              </span>
              <span className="ws-lp-push-timer" aria-hidden="true">{draftElapsed}</span>
            </span>
          ) : (
            <span className="ws-lp-push-label">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" aria-hidden="true">
                <path d="M10 2v10m-4-4 4 4 4-4M3 11v4.5A1.5 1.5 0 0 0 4.5 17h11a1.5 1.5 0 0 0 1.5-1.5V11" />
              </svg>
              {draftView?.isFailed ? '重新推送' : '推送草稿箱'}
            </span>
          )}
        </button>
        <MoreMenu label="其他复制方式" title="其他复制方式" disabled={!ready} items={[
          ...(hasBanner ? [{ label: '只复制横幅', onSelect: () => onRequest('banner') }] : []),
          { label: '只复制正文', onSelect: () => onRequest('body') },
          { label: '复制 Markdown', onSelect: () => onRequest('md') },
        ]} />
      </div>
      {draftView ? (
        <div className="ws-dp-wrap" data-open="true">
          <DraftPushLedger
            view={draftView}
            elapsed={draftElapsed}
            canOpenColophon={canOpenColophon}
            onRetry={() => onRequest('draft')}
            onRetryFailed={onRetryFailed}
            onDismiss={onDismissDraft}
            onCopyIp={onCopyIp}
            onOpenColophon={onOpenColophon}
          />
        </div>
      ) : null}
      {showStandaloneColophon ? (
        <button type="button" className="ws-lp-colophon-link" onClick={onOpenColophon}>
          查看出刊小票
        </button>
      ) : null}
      {legacy ? null : (
        <div className={`ws-lp-review${open ? ' is-open' : ''}${summary.dot ? ' has-alert' : ''}${allClear ? ' is-clear' : ''}`}>
          <button type="button" className={`ws-lp-review-row${summary.expandable ? '' : ' is-quiet'}`} aria-expanded={summary.expandable ? open : undefined}
            disabled={!ready || !summary.expandable} onClick={onToggle}>
            <i className={`ws-lp-dot${summary.dot ? ' is-warn' : allClear ? ' is-ok' : ' is-note'}`} aria-hidden="true" />
            <span className="ws-lp-review-title">
              <b>自查</b>
              <span className="ws-lp-review-sub">{summaryDetail}</span>
            </span>
            {summary.expandable ? (
              <svg className="ws-lp-chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4.5 6.25 8 9.75l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
          </button>
          {summary.expandable ? (
            <div className="ws-lp-review-collapse" data-open={open ? 'true' : 'false'} aria-live="polite">
              <div className="ws-lp-review-list">
                {open ? (
                  <>
                    {beforeItems.length ? (
                      <div className="ws-lp-review-group">
                        <div className="ws-lp-review-ghead">
                          <h4>复制前确认</h4>
                          <span className="ws-lp-review-badge is-warn">{beforeItems.length}</span>
                        </div>
                        <ul className="ws-lp-review-alerts">
                          {beforeItems.map((item, index) => (
                            <li key={`before-${index}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {videoItems.length ? (
                      <div className="ws-lp-review-group">
                        <div className="ws-lp-review-ghead">
                          <h4>到公众号编辑器插视频</h4>
                          <span className="ws-lp-review-badge">{videoItems.length}</span>
                          <span className="ws-lp-review-ghint">点击定位</span>
                        </div>
                        <ul className="ws-lp-review-videos">
                          {videoItems.map((item, index) => (
                            <li key={`video-${index}`}>
                              <button
                                type="button"
                                className="ws-lp-review-vitem"
                                disabled={!ready}
                                title={`定位到视频占位：${item}`}
                                onClick={() => onLook(index)}
                              >
                                <span className="ws-lp-review-vidx">{String(index + 1).padStart(2, '0')}</span>
                                <span className="ws-lp-review-vname">{item}</span>
                                <span className="ws-lp-review-vgo" aria-hidden="true">
                                  <span>定位</span>
                                  <svg viewBox="0 0 16 16" width="12" height="12">
                                    <path d="M3.5 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                  </svg>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {noteItems.length ? (
                      <div className="ws-lp-review-group">
                        <div className="ws-lp-review-ghead">
                          <h4>排版提示</h4>
                        </div>
                        <ul className="ws-lp-review-notes">
                          {noteItems.map((item, index) => (
                            <li key={`note-${index}`}>
                              <svg className="ws-lp-review-nico" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                                <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.35" />
                                <path d="M8 7.2v3.6M8 5.1h.01" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
                              </svg>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {statItems.length ? (
                      <dl className="ws-lp-review-stats" aria-label="版面统计">
                        {statItems.map((item, index) => (
                          <div key={`stat-${index}`}>
                            <dt>{item.label}</dt>
                            {item.count !== null ? <dd>{item.count}</dd> : null}
                          </div>
                        ))}
                      </dl>
                    ) : null}

                    {queued ? (
                      <button type="button" ref={confirmRef} className="ws-lp-confirm" disabled={!ready || (queued.kind === 'draft' && drafting)} onClick={onConfirm}>
                        {queued.kind === 'draft' ? '确认并推送草稿箱' : '确认并复制全文'}
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
      {legacy ? <p className="ws-lp-note">这份排版是旧版本，重启 DSH 后可用</p> : null}
    </section>
  )
}

function NewspicGuide({ article }) {
  const mpAppId = useStudio(s => s.settings?.mp?.appId)
  const drafts = useStudio(s => s.deriveDrafts)
  const [title, detail] = newspicGuide(article, mpAppId, drafts)
  return (
    <button type="button" className="ws-pic-guide" onClick={() => setState({ view: 'newspic', editing: null })}>
      <svg width="38" height="40" viewBox="0 0 38 40" fill="var(--card)" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
        <rect x="6" y="7" width="21" height="28" rx="2.5" transform="rotate(-12 16 21)" />
        <g><rect x="12" y="5" width="21" height="28" rx="2.5" />
          <circle cx="26" cy="12" r="2" fill="currentColor" stroke="none" />
          <path d="m12 23 7-8 5 6 4-4 5 6M16 27h11" />
        </g>
      </svg>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M2 8h12m-5-5 5 5-5 5" /></svg>
    </button>
  )
}

export function LayoutPanel({ article, frameRef, info, ready, legacy = false, onSelect, onApplyColor, onLook }) {
  const pending = useStudio(s => s.pending)
  const banner = article.banner
  const job = article.job
  const making = job?.kind === 'banner'
  const failed = Boolean(!making && !banner.ready && article.notice?.error && article.notice.text.startsWith('做开头横幅'))
  const bStatus = bannerStatus({ style: banner.style, ready: banner.ready, warnings: banner.warnings, making, failed })
  const h2Stats = sectionSubtitleStats(article)
  const generatingSubtitles = job?.kind === 'subtitles' || pending === 'headings/subtitles'
  const sStatus = subtitleStatus({ total: h2Stats.total, withSubtitle: h2Stats.withSubtitle, generating: generatingSubtitles })
  const imageFrame = article.imageFrame ?? 'window'
  const endMark = article.endMark ?? 'horizon'
  const paletteName = info?.palettes.find(item => item.id === info.theme)?.name
  const savedColor = article.layoutPreferences?.color ?? null
  const custom = customSwatch(info, savedColor)
  const [editing, setEditing] = React.useState(false)
  const [colorText, setColorText] = React.useState('')
  const swatchRef = React.useRef(null)
  const editBtnRef = React.useRef(null)
  const restoreFocus = React.useRef(null) // 'swatch' | 'edit'：编辑器关掉后把焦点还给打开它的控件
  const openEditor = from => {
    restoreFocus.current = from
    setColorText(savedColor ?? info?.palettes.find(item => item.id === info.theme)?.color ?? '')
    setEditing(true)
  }
  const applyColor = async () => {
    const color = normalizeHex(colorText.trim())
    if (!color || !info) return
    if (applyCustomPlan(savedColor, color) === 'switch') {
      if (info.theme !== 'custom') onSelect(info.style, 'custom')
      setEditing(false)
      return
    }
    if (await onApplyColor(info.style, color)) setEditing(false)
  }
  const onCustomClick = () => {
    if (!savedColor) { editing ? setEditing(false) : openEditor('swatch'); return }
    if (!custom.selected) { onSelect(info.style, 'custom'); return }
    editing ? setEditing(false) : openEditor('swatch')
  }
  React.useEffect(() => {
    if (editing || !restoreFocus.current || !ready) return
    const target = restoreFocus.current === 'edit' ? editBtnRef.current : null
    ;(target ?? swatchRef.current)?.focus()
    restoreFocus.current = null
  }, [editing, ready])
  const bridge = () => frameRef.current?.contentWindow?.studioLayout
  const [reviewOpen, setReviewOpen] = React.useState(false)
  const [queued, setQueued] = React.useState(null) // { kind, fallback }：等自查确认的复制 / 推送
  const [avatarBad, setAvatarBad] = React.useState(null) // 头像不合法时记下是哪个动作，好让「改用默认徽章」接着做
  const [flash, setFlash] = React.useState(false)
  const [pushedEpoch, setPushedEpoch] = React.useState(0)
  const flashTimer = React.useRef(0)
  const colophonTimer = React.useRef(0)
  const confirmRef = React.useRef(null)
  const draftJob = article.draftJob ?? null
  const draftView = React.useMemo(() => resolveDraftPushView(draftJob, { pending }), [draftJob, pending])
  const handledDraftJobRef = React.useRef(draftJob?.status === 'succeeded' ? draftJob.id : null)
  const lastArticleIdRef = React.useRef(article.id)
  if (lastArticleIdRef.current !== article.id) {
    lastArticleIdRef.current = article.id
    handledDraftJobRef.current = draftJob?.status === 'succeeded' ? draftJob.id : null
  }
  React.useEffect(() => () => {
    clearTimeout(flashTimer.current)
    clearTimeout(colophonTimer.current)
  }, [])
  React.useEffect(() => {
    if (!draftJob?.id || draftJob.status !== 'succeeded') return
    if (handledDraftJobRef.current === draftJob.id) return
    handledDraftJobRef.current = draftJob.id
    const styleName = info?.styles.find(item => item.id === info.style)?.name ?? ''
    const isFirstPush = markDraftPushed(article.id)
    setPushedEpoch(n => n + 1)
    if (isFirstPush) {
      clearTimeout(colophonTimer.current)
      colophonTimer.current = window.setTimeout(() => {
        openColophonSlip({
          articleId: article.id,
          mode: article.publishedAt ? 'published' : 'draft',
          styleName,
          paletteName: paletteName ?? '',
        })
      }, 720)
    } else {
      toast('已推送到公众号草稿箱，去后台「草稿箱」查看')
    }
  }, [draftJob?.id, draftJob?.status, article.id, article.publishedAt, info, paletteName])
  const summary = reviewSummary(info?.review)
  const open = reviewOpen || Boolean(queued)
  const collapse = () => { setReviewOpen(false); setQueued(nextPending(queued, { type: 'collapse' }).pending) }
  React.useEffect(() => {
    if (!open) return undefined
    const onKey = event => { if (event.key === 'Escape') collapse() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, queued])
  React.useEffect(() => { if (queued) confirmRef.current?.focus() }, [queued])
  const names = () => {
    const style = info?.styles.find(item => item.id === info.style)?.name ?? ''
    return `${style} · ${paletteName ?? ''}`
  }
  // 点击到剪贴板写入之间不能 await：content() / markdown() 都是同步的
  const perform = ({ kind, fallback, existingMediaId = null }) => {
    const studio = bridge()
    if (!studio) return
    if (kind === 'md') {
      const text = studio.markdown()
      void copyText(text, `已复制 Markdown（${text.length} 字），可以贴到朱雀做检测`, { onFail: () => setState({ manualCopy: text }) })
      return
    }
    const made = studio.content(PART[kind], { fallback })
    if (made.error) {
      setAvatarBad({ kind })
      document.getElementById('ws-lp-avatar')?.focus()
      return
    }
    setAvatarBad(null)
    if (kind === 'draft') {
      primeCraftAudio()
      const accountId = getMpSelection().id
      void act('wechat/draft/start', {
        id: article.id,
        html: made.html,
        ...(accountId ? { accountId } : {}),
        ...(existingMediaId ? { existingMediaId } : {}),
      })
      return
    }
    void copyRichText(made.html, `已复制${WHAT[kind]}（${names()}），去公众号编辑器正文里粘贴`, { onFail: () => setState({ manualCopy: made.html }) }).then(ok => {
      if (!ok || kind !== 'copy') return
      setFlash(true)
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlash(false), 1800)
    })
  }
  const request = (kind, fallback = false) => {
    if (kind === 'md' || (kind !== 'copy' && kind !== 'draft')) { perform({ kind, fallback }); return }
    // 先校验头像，通过了才看自查拦截
    const studio = bridge()
    if (!studio) return
    if (studio.content(null, { fallback }).error) { perform({ kind, fallback }); return }
    setAvatarBad(null)
    const next = nextPending(queued, { type: 'request', kind, fallback, gate: summary.gate })
    setQueued(next.pending)
    if (next.pending) setReviewOpen(true)
    if (next.run) { setReviewOpen(false); perform(next.run) }
  }
  const confirm = () => {
    const next = nextPending(queued, { type: 'confirm' })
    setQueued(next.pending)
    setReviewOpen(false)
    if (next.run) perform(next.run)
  }

  const tooltip = useArtTooltip()
  const recThemes = info?.styles.find(item => item.id === info.style)?.themes ?? []
  const recPrimary = recThemes.length && !recThemes.includes(info?.theme)
    ? info?.palettes.find(p => p.id === recThemes[0]) ?? null
    : null
  const customTipData = custom.color
    ? { kind: 'palette', id: 'custom', title: '自定义', color: custom.color, hex: custom.color.toUpperCase(), active: custom.selected }
    : { kind: 'palette', id: 'custom', title: '自定义配色', sub: '点击取色', empty: true, active: custom.selected }

  return (
    <aside className="ws-lp" aria-label="排版设置" onScroll={tooltip.hideNow}>
      <SendSection info={info} ready={ready} legacy={legacy} summary={summary} open={open} queued={queued} flash={flash}
        draftView={draftView} hasBanner={Boolean(info?.hasBanner)} confirmRef={confirmRef}
        canOpenColophon={Boolean(article.publishedAt) || pushedEpoch >= 0 && hasEverPushedDraft(article.id)}
        onDismissDraft={() => {
          if (!draftJob?.id) return
          void act('wechat/draft/dismiss', { id: article.id, jobId: draftJob.id }, { quiet: true })
        }}
        onCopyIp={ip => copyText(ip, `已复制白名单 IP：${ip}`)}
        onOpenColophon={() => {
          primeCraftAudio()
          openColophonSlip({
            articleId: article.id,
            mode: article.publishedAt ? 'published' : 'draft',
            styleName: info?.styles.find(item => item.id === info.style)?.name ?? '',
            paletteName: paletteName ?? '',
          })
        }}
        onRequest={request}
        onRetryFailed={() => perform({ kind: 'draft', fallback: false, existingMediaId: draftJob?.mediaId || null })}
        onConfirm={confirm} onLook={onLook}
        onToggle={() => (open ? collapse() : setReviewOpen(true))} />
      <NewspicGuide article={article} />
      {legacy ? null : (
        <>
          {info ? (
            <>
              <Section title="正文风格">
                <ChoiceGrid label="正文风格" cols={5} value={info.style} disabled={!ready} tooltip={tooltip}
                  items={info.styles.map(item => ({ id: item.id, name: item.name, badge: item.id.toUpperCase(), title: item.desc }))}
                  onPick={id => {
                    const picked = info.styles.find(item => item.id === id)
                    const rec = picked?.themes ?? []
                    const shouldAuto = Boolean(picked?.autoTheme) && info.theme !== 'custom' && rec.length && !rec.includes(info.theme) && info.palettes.some(p => p.id === rec[0])
                    onSelect(id, shouldAuto ? rec[0] : info.theme)
                  }} />
              </Section>
              <Section title="配色" aside={custom.selected && custom.color ? (
                <>自定义 · {custom.color} <button type="button" ref={editBtnRef} className="ws-lp-text" aria-expanded={editing} aria-controls="ws-lp-custom"
                  disabled={!ready} onClick={() => (editing ? setEditing(false) : openEditor('edit'))}>改色</button></>
              ) : recPrimary ? (
                <>
                  {paletteName}
                  <span className="ws-lp-aside-sep" aria-hidden="true">·</span>
                  <button type="button" className="ws-lp-text ws-lp-rec-btn" disabled={!ready}
                    onClick={() => onSelect(info.style, recPrimary.id)}>
                    推荐{recPrimary.name}
                  </button>
                </>
              ) : paletteName}>
                <div role="radiogroup" aria-label="配色" className="ws-lp-swatches">
                  {info.palettes.filter(item => item.id !== 'custom').map(item => {
                    const active = info.theme === item.id
                    const rec = recThemes.includes(item.id)
                    const tipData = { kind: 'palette', id: item.id, title: item.name, color: item.color, hex: item.color?.toUpperCase(), active, rec }
                    return (
                      <button key={item.id} type="button" role="radio" aria-checked={active} aria-label={item.name}
                        className="ws-lp-swatch" style={{ background: item.color }} disabled={!ready}
                        {...tooltip.bind(tipData)}
                        onClick={() => {
                          if (info.theme !== item.id) onSelect(info.style, item.id)
                        }} />
                    )
                  })}
                  <button type="button" ref={swatchRef} role="radio" aria-checked={custom.selected} aria-label="自定义"
                    className={`ws-lp-swatch${custom.color ? '' : ' is-empty'}`} style={custom.color ? { background: custom.color } : undefined}
                    disabled={!ready}
                    {...tooltip.bind(customTipData)}
                    onClick={onCustomClick}>{custom.color ? null : <span aria-hidden="true">+</span>}</button>
                </div>
                {editing ? <CustomEditor text={colorText} onText={setColorText} canApply={Boolean(normalizeHex(colorText.trim())) && ready}
                  busy={!ready} onApply={applyColor} onCancel={() => setEditing(false)} /> : null}
              </Section>
            </>
          ) : null}
          <Section title="开头横幅" aside={bStatus.text || bStatus.action ? (
            <span className={bStatus.bad ? 'is-bad' : ''} title={bStatus.title}>
              {bStatus.text}
              {bStatus.action ? <>{bStatus.text ? ' · ' : ''}<button type="button" className="ws-lp-text" disabled={Boolean(job)} onClick={() => act('banner/generate')}>{bStatus.action}</button></> : null}
            </span>
          ) : null}>
            <ChoiceGrid label="开头横幅" cols={4} value={banner.style} disabled={Boolean(job)} tooltip={tooltip}
              items={banner.choices.map(choice => ({ id: choice.id, name: choice.id === 'none' ? '不要' : choice.name, badge: choice.badge, title: choice.desc }))}
              onPick={id => act('banner/style', { style: id })} />
          </Section>
          <Section title="配图框">
            <ChoiceGrid label="配图框" cols={3} value={imageFrame} disabled={pending === 'layout/image-frame'} tooltip={tooltip}
              items={IMAGE_FRAME_STYLES.map(item => ({ id: item.id, name: item.id === 'default' ? '跟随风格' : item.name, title: item.desc }))}
              onPick={id => void act('layout/image-frame', { id: article.id, style: id })} />
          </Section>
          <Section title="文末标识">
            <ChoiceGrid label="文末标识" cols={3} value={endMark} disabled={pending === 'layout/end-mark'} tooltip={tooltip}
              items={END_MARK_STYLES.map(item => ({ id: item.id, name: item.id === 'none' ? '不加' : item.name, title: item.desc }))}
              onPick={id => void act('layout/end-mark', { id: article.id, style: id })} />
          </Section>
          <Section className="is-rows">
            {sStatus ? (
              <div className="ws-lp-row">
                <span className="ws-lp-row-text"><b>小节英文副标题</b><small>{sStatus.text}</small></span>
                {sStatus.action ? (
                  <button type="button" className="ws-lp-chip ws-lp-btn" disabled={Boolean(job) || generatingSubtitles}
                    title="按各小节正文内容，用 AI 自动生成或更新 ## 后的英文副标题（替代固定的 PART 01）"
                    onClick={() => void runSectionSubtitles(article)}>{sStatus.action}</button>
                ) : null}
              </div>
            ) : null}
            <div className="ws-lp-row">
              {typeof article.followCard === 'boolean' ? (
                <>
                  <span id="ws-lp-follow" className="ws-lp-row-text"><b>文末关注卡</b></span>
                  <button type="button" role="switch" aria-checked={article.followCard} aria-labelledby="ws-lp-follow" className="ws-lp-switch"
                    disabled={pending === 'layout/follow-card'}
                    onClick={() => act('layout/follow-card', { id: article.id, enabled: !article.followCard })}><span aria-hidden="true" /></button>
                </>
              ) : (
                <span className="ws-lp-note">文末关注卡 · 完全退出 DSH（⌘Q）并重新打开后可设置</span>
              )}
            </div>
          </Section>
          <AvatarField frameRef={frameRef} ready={ready} bad={Boolean(avatarBad)} onEdit={() => setAvatarBad(null)}
            onFallback={() => request(avatarBad.kind, true)} />
        </>
      )}
      <ArtTooltip id={tooltip.id} active={tooltip.active} resolve={tooltip.resolve} />
    </aside>
  )
}

import React from 'react'
import { parseDay } from '../src/schedule-time.js'
import { useDialogClose } from './motion.jsx'
import { formatDueCountdown } from './prep-model.js'
import { act, getState, prepAct, setState, toast } from './state.js'
import { apiUrl } from './runtime.js'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const PREP_ICONS = {
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  search: 'M7 2.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM10.4 10.4L13.5 13.5',
  spark: 'M7 2l1.3 3.7L12 7l-3.7 1.3L7 12l-1.3-3.7L2 7l3.7-1.3zM12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z',
  image: 'M2.5 3.5h11v9h-11zM5.2 6.8a1 1 0 100-2 1 1 0 000 2zM3.5 11.5l3.2-3.2 2.2 2.2 1.8-1.8 2.3 2.8',
  link: 'M6.8 9.2l2.4-2.4M5.4 10.6a2.5 2.5 0 010-3.5l1.4-1.4a2.5 2.5 0 013.5 0M10.6 5.4a2.5 2.5 0 010 3.5l-1.4 1.4a2.5 2.5 0 01-3.5 0',
  pin: 'M8 2.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 10.7l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z',
  trash: 'M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
  copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
  upload: 'M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10',
  archive: 'M2.5 3.5h11v2.5h-11zM3.5 6v6.5h9V6M6.5 8.5h3',
  folder: 'M2.5 4h4l1.2 1.5h5.8v7h-11z',
  check: 'M3 8.5l3.2 3.2L13 5',
  down: 'M4 6l4 4 4-4',
  arrow: 'M3.5 8h9M8.5 4l4 4-4 4',
  send: 'M8 13V3M3.5 7.5L8 3l4.5 4.5',
  edit: 'M10.8 2.8l2.4 2.4-7.4 7.4-2.8.4.4-2.8z',
  out: 'M9 3h4v4M13 3L7.5 8.5M12 9.5V13H3V4h3.5',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  more: 'M2.6 8a1.2 1.2 0 102.4 0 1.2 1.2 0 10-2.4 0zM6.8 8a1.2 1.2 0 102.4 0 1.2 1.2 0 10-2.4 0zM11 8a1.2 1.2 0 102.4 0 1.2 1.2 0 10-2.4 0z',
  flame: 'M8.4 1.8c.3 2 2.6 3 2.6 6.2a3 3 0 01-6 0c0-1.2.5-1.9 1-2.6.3.8.8 1.2 1.4 1.5-.2-1.8.4-3.7 1-5.1zM8 13.8v.6',
  refresh: 'M13 8a5 5 0 11-1.5-3.6M13 2.6v2.6h-2.6',
}

export function PrepIcon({ name, size = 15, filled = false }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PREP_ICONS[name]} />
    </svg>
  )
}

function isMacPlatform() {
  if (typeof navigator === 'undefined') return false
  const raw = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
  return /mac|iphone|ipad|ipod|darwin/i.test(String(raw))
}

export function quickShortcutLabel() {
  return isMacPlatform() ? '⌘J' : 'Alt+Shift+J'
}

export function prepAssetUrl(image) {
  if (!image?.assetId || !image?.ext) return ''
  return apiUrl(`prep/assets?${new URLSearchParams({ id: image.assetId, ext: image.ext })}`)
}

const PROMOTION_STORAGE_KEY = 'dsh-xiaoyue-write-flow.pending-promotion'

let promotionInFlight = false

function readPendingPromotion() {
  try {
    const payload = JSON.parse(sessionStorage.getItem(PROMOTION_STORAGE_KEY))
    return typeof payload?.operationId === 'string' ? payload : null
  } catch {
    return null
  }
}

export let pendingPromotion = readPendingPromotion()

export function savePendingPromotion(payload) {
  pendingPromotion = payload
  try {
    if (payload) sessionStorage.setItem(PROMOTION_STORAGE_KEY, JSON.stringify(payload))
    else sessionStorage.removeItem(PROMOTION_STORAGE_KEY)
  } catch {
    // 操作仍可在当前页面重试。
  }
  setState({ pendingPromotion: payload })
}

export async function submitPromotion(payload = null) {
  if (promotionInFlight) return null
  if (pendingPromotion) {
    const { operationId, ...previous } = pendingPromotion
    if (payload && JSON.stringify(previous) !== JSON.stringify(payload)) {
      toast('请先重试或关闭备稿首页上一次未确认的建稿操作。', true)
      return null
    }
  } else {
    if (!payload) return null
    const operationId = globalThis.crypto?.randomUUID?.() ?? `op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    savePendingPromotion({ ...payload, operationId })
  }
  promotionInFlight = true
  setState({ promotionInFlight: true })
  try {
    const result = await prepAct('prep/bags/promote', pendingPromotion, {
      onError: err => {
        const status = err?.status
        const isTransientLock = status === 409 && /锁超时/.test(String(err?.message ?? ''))
        if (status >= 400 && status < 500 && status !== 408 && status !== 429 && !isTransientLock) {
          savePendingPromotion(null)
        }
      },
    })
    if (!result?.articleId || !await openArticleInPaper(result.articleId)) return null
    savePendingPromotion(null)
    return result
  } finally {
    promotionInFlight = false
    setState({ promotionInFlight: false })
  }
}

export function formatRelativeTime(iso) {
  if (!iso) return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return '昨天'
  if (diffDay < 7) return `${diffDay} 天前`
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  if (d.getFullYear() === new Date().getFullYear()) return `${mm}-${dd}`
  return `${d.getFullYear()}-${mm}-${dd}`
}

export function formatDueBadge(targetDate, isSponsored) {
  if (!targetDate) return null
  const countdown = formatDueCountdown(targetDate)
  if (!countdown.label) return null
  let weekday = ''
  let md = ''
  try {
    const day = parseDay(targetDate)
    weekday = WEEKDAYS[day.getDay()] ?? ''
    md = `${String(day.getMonth() + 1).padStart(2, '0')}/${String(day.getDate()).padStart(2, '0')}`
  } catch {
    // fallback to raw countdown
  }
  if (countdown.overdue) {
    return { text: md ? `${md} · ${countdown.label}` : countdown.label, urgent: true, overdue: true }
  }
  if (countdown.label === '今天到期') {
    return { text: isSponsored ? '今天交稿' : '今天到期', urgent: true, overdue: false }
  }
  const prefix = isSponsored
    ? (weekday ? `${weekday}交稿` : md)
    : (md || weekday)
  return {
    text: prefix ? `${prefix} · ${countdown.label}` : countdown.label,
    urgent: countdown.urgent,
    overdue: false,
  }
}

export function extractImageFromTransfer(dataTransfer) {
  if (!dataTransfer) return null
  const item = [...(dataTransfer.items ?? [])].find(i => i.kind === 'file' && i.type.startsWith('image/'))
  const file = item?.getAsFile() ?? [...(dataTransfer.files ?? [])].find(f => f.type.startsWith('image/'))
  return file ?? null
}

export function validateImageFile(file) {
  if (!file) return '未选择图片。'
  if (file.size > MAX_IMAGE_BYTES) return '本地图片不能超过 10 MB。'
  return ''
}

export async function openArticleInPaper(articleId, { restore = false } = {}) {
  if (!articleId) return false
  if (restore) {
    const restored = await act('articles/restore', { id: articleId })
    if (!restored) return false
  }
  if (getState().data?.current?.id !== articleId) {
    const selected = await act('articles/select', { id: articleId })
    if (!selected) return false
  }
  setState({ module: 'paper', paperHome: false, view: 'paper', editing: null, activeBagId: null })
  return true
}

export function useFilePreview(file) {
  const [url, setUrl] = React.useState('')
  React.useEffect(() => {
    if (!file) { setUrl(''); return undefined }
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return url
}

export function ImageLightbox({ src, alt, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose])
  return (
    <div
      className={`ws-scrim ws-prep-lightbox-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget) requestClose() }}
    >
      <div className="ws-dialog ws-prep-lightbox" role="dialog" aria-modal="true" aria-label="图片预览">
        <div className="ws-dialog-head">
          <span className="ws-muted ws-small">{alt || '截图预览'}</span>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭预览" onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </div>
        <div className="ws-prep-lightbox-stage">
          <img src={src} alt={alt || '截图预览'} />
        </div>
      </div>
    </div>
  )
}

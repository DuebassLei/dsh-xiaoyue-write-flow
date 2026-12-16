// 推送公众号草稿箱的「付梓送印单」纯函数模型：阶段编排、权重进度、微文案、耗时与 40164 IP 提取。
import { formatElapsed } from './cover-progress-model.js'

export { formatElapsed }

const ALL_STAGES = Object.freeze([
  { id: 'auth', shortLabel: '验印', title: '校验公众号凭证' },
  { id: 'cover', shortLabel: '封样', title: '上传头条封面' },
  { id: 'images', shortLabel: '传图', title: '转存正文素材' },
  { id: 'draft', shortLabel: '入匣', title: '写入草稿箱' },
])

const NEWSPIC_STAGES = Object.freeze([
  { id: 'render', shortLabel: '制版', title: '光栅化高清卡片' },
  { id: 'auth', shortLabel: '验印', title: '校验公众号凭证' },
  { id: 'images', shortLabel: '传图', title: '上传永久卡片素材' },
  { id: 'draft', shortLabel: '入匣', title: '写入公众号草稿箱' },
])

const NEWSPIC_TEXT_ONLY_STAGES = Object.freeze([
  { id: 'auth', shortLabel: '验印', title: '校验公众号凭证' },
  { id: 'draft', shortLabel: '入匣', title: '原地更新贴图草稿' },
])

export const IMAGE_STATUS_META = Object.freeze({
  pending: { badge: '', verb: '待同步' },
  rendering: { badge: '绘', verb: '光栅化 2× 高清卡片' },
  fetching: { badge: '拉', verb: '拉取外链图' },
  compressing: { badge: '压', verb: '压缩至上限内' },
  uploading: { badge: '传', verb: '上传至微信图床' },
  retrying: { badge: '重', verb: '网络波动，正自动重试' },
  done: { badge: '✓', verb: '已同步至微信图床' },
  failed: { badge: '!', verb: '上传失败' },
})

const SUBMITTING_KEY = '__draft_submitting__'

export function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n >= 100 * 1024 ? 0 : 1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDurationCompact(ms) {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0
  if (safe < 1000) return `${Math.max(100, Math.round(safe / 100) * 100)}ms`
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`
  return formatElapsed(safe)
}

export function extractWhitelistIp(errorMessage) {
  const text = String(errorMessage ?? '')
  if (!text.includes('IP 白名单')) return null
  const match = text.match(/([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[0-9a-fA-F:]{3,}:[0-9a-fA-F:.]+)/)
  return match?.[1] ?? null
}

/**
 * 归一化后端 draftJob 与乐观提交态（pending === 'wechat/draft/start'）。
 * 返回 null 表示当前没有需要展示的送印单。
 */
export function normalizeDraftJob(job, pending = null, { kind = 'news', clientRender = null, previewUrls = null, textOnly = false } = {}) {
  const resolvedKind = (job?.kind === 'newspic' || kind === 'newspic') ? 'newspic' : 'news'
  const previews = Array.isArray(previewUrls) ? previewUrls : []

  if (resolvedKind === 'newspic' && !job && clientRender && (clientRender.active || clientRender.failed)) {
    const total = Math.max(0, Math.floor(Number(clientRender.total) || 0))
    const renderTotal = Math.max(0, Math.min(total, Number.isFinite(Number(clientRender.renderTotal)) ? Math.floor(Number(clientRender.renderTotal)) : total))
    const done = Math.max(0, Math.min(renderTotal, Math.floor(Number(clientRender.done) || 0)))
    const labels = Array.isArray(clientRender.labels) ? clientRender.labels : []
    const sizes = Array.isArray(clientRender.sizes) ? clientRender.sizes : []
    const reusedSet = new Set(Array.isArray(clientRender.reusedIndices) ? clientRender.reusedIndices : [])
    const hasExplicitRendered = Array.isArray(clientRender.renderedIndices)
    const renderedSet = new Set(hasExplicitRendered ? clientRender.renderedIndices : [])
    const isFailed = Boolean(clientRender.failed)
    let failedAssigned = false
    const images = Array.from({ length: total }, (_, idx) => {
      if (reusedSet.has(idx)) {
        return {
          index: idx,
          url: String(previews[idx] || ''),
          label: String(labels[idx] || `卡片 ${String(idx + 1).padStart(2, '0')}`),
          status: 'done',
          format: null,
          originalBytes: Number.isFinite(Number(sizes[idx])) ? Number(sizes[idx]) : null,
          finalBytes: Number.isFinite(Number(sizes[idx])) ? Number(sizes[idx]) : null,
          compressed: false,
          cached: true,
          reused: true,
          attempt: 1,
          maxAttempts: 1,
          retried: false,
          error: null,
        }
      }
      const isRendered = hasExplicitRendered ? renderedSet.has(idx) : idx < done
      let status = 'rendering'
      let error = null
      if (isRendered) {
        status = 'pending'
      } else if (isFailed) {
        if (!failedAssigned) {
          failedAssigned = true
          status = 'failed'
          error = String(clientRender.error || '卡片光栅化失败')
        } else {
          status = 'pending'
        }
      }
      return {
        index: idx,
        url: String(previews[idx] || ''),
        label: String(labels[idx] || `卡片 ${String(idx + 1).padStart(2, '0')}`),
        status,
        format: null,
        originalBytes: Number.isFinite(Number(sizes[idx])) ? Number(sizes[idx]) : null,
        finalBytes: null,
        compressed: false,
        cached: false,
        reused: false,
        attempt: 1,
        maxAttempts: 1,
        retried: false,
        error,
      }
    })
    return {
      id: null,
      kind: 'newspic',
      runId: clientRender.runId ?? null,
      textOnly: false,
      reusedMediaExpired: false,
      renderedCount: done,
      renderTotal,
      status: isFailed ? 'failed' : 'running',
      stage: 'render',
      failedStage: isFailed ? 'render' : null,
      startedAt: Number.isFinite(Number(clientRender.startedAt)) ? Number(clientRender.startedAt) : null,
      finishedAt: isFailed ? Date.now() : null,
      cover: { status: 'done', usingPlaceholder: false, bytes: null, error: null },
      totalImages: total,
      images,
      mediaId: null,
      updated: false,
      warnings: [],
      error: isFailed ? String(clientRender.error || '卡片光栅化失败') : null,
      errcode: null,
      remote: false,
      host: null,
      isSubmitting: false,
    }
  }

  if (job && typeof job === 'object') {
    const status = job.status === 'succeeded' || job.status === 'failed' ? job.status : 'running'
    const images = Array.isArray(job.images)
      ? job.images.map((item, idx) => ({
        index: Number.isInteger(item?.index) ? item.index : idx,
        url: String(item?.url || previews[idx] || ''),
        label: String(item?.label || (resolvedKind === 'newspic' ? `卡片 ${String(idx + 1).padStart(2, '0')}` : `素材 ${String(idx + 1).padStart(2, '0')}`)),
        status: Object.hasOwn(IMAGE_STATUS_META, item?.status) ? item.status : 'pending',
        format: item?.format ?? null,
        originalBytes: Number.isFinite(Number(item?.originalBytes)) ? Number(item.originalBytes) : null,
        finalBytes: Number.isFinite(Number(item?.finalBytes)) ? Number(item.finalBytes) : null,
        compressed: Boolean(item?.compressed),
        cached: Boolean(item?.cached),
        reused: Boolean(item?.reused),
        attempt: Number(item?.attempt) || 1,
        maxAttempts: Number(item?.maxAttempts) || 1,
        retried: Boolean(item?.retried),
        error: item?.error ? String(item.error) : null,
      }))
      : []
    const totalImages = Math.max(images.length, Number(job.totalImages) || 0)
    const stage = typeof job.stage === 'string' && job.stage ? job.stage : 'auth'
    return {
      id: job.id || null,
      kind: resolvedKind,
      runId: job.runId ?? null,
      textOnly: Boolean(job.textOnly),
      reusedMediaExpired: Boolean(job.reusedMediaExpired),
      renderedCount: totalImages,
      renderTotal: totalImages,
      status,
      stage,
      failedStage: job.failedStage || (status === 'failed' ? stage : null),
      startedAt: Number.isFinite(Number(job.startedAt)) ? Number(job.startedAt) : null,
      finishedAt: Number.isFinite(Number(job.finishedAt)) ? Number(job.finishedAt) : null,
      cover: {
        status: job.cover?.status ?? 'pending',
        usingPlaceholder: Boolean(job.cover?.usingPlaceholder),
        bytes: Number.isFinite(Number(job.cover?.bytes)) ? Number(job.cover.bytes) : null,
        error: job.cover?.error ?? null,
      },
      totalImages,
      images,
      mediaId: job.mediaId ?? null,
      updated: Boolean(job.updated),
      accountId: job.accountId ?? null,
      accountName: typeof job.accountName === 'string' ? job.accountName : '',
      warnings: Array.isArray(job.warnings) ? job.warnings.filter(Boolean).map(String) : [],
      error: job.error ? String(job.error) : null,
      errcode: job.errcode ?? null,
      remote: Boolean(job.remote),
      host: job.host ?? null,
      isSubmitting: false,
    }
  }
  if (resolvedKind === 'newspic' && pending === 'wechat/newspic/start') {
    const images = previews.map((url, idx) => ({
      index: idx,
      url: String(url || ''),
      label: `卡片 ${String(idx + 1).padStart(2, '0')}`,
      status: textOnly ? 'done' : 'pending',
      format: null,
      originalBytes: null,
      finalBytes: null,
      compressed: false,
      cached: Boolean(textOnly),
      reused: Boolean(textOnly),
      attempt: 1,
      maxAttempts: 1,
      retried: false,
      error: null,
    }))
    return {
      id: null,
      kind: 'newspic',
      runId: null,
      textOnly: Boolean(textOnly),
      reusedMediaExpired: false,
      renderedCount: images.length,
      renderTotal: textOnly ? 0 : images.length,
      status: 'running',
      stage: 'auth',
      failedStage: null,
      startedAt: null,
      finishedAt: null,
      cover: { status: 'done', usingPlaceholder: false, bytes: null, error: null },
      totalImages: images.length,
      images,
      mediaId: null,
      updated: false,
      warnings: [],
      error: null,
      errcode: null,
      remote: false,
      host: null,
      isSubmitting: true,
    }
  }
  if (resolvedKind === 'news' && (pending === 'wechat/draft/start' || pending === 'wechat/draft')) {
    return {
      id: null,
      kind: 'news',
      runId: null,
      renderedCount: 0,
      status: 'running',
      stage: 'auth',
      failedStage: null,
      startedAt: null,
      finishedAt: null,
      cover: { status: 'pending', usingPlaceholder: false, bytes: null, error: null },
      totalImages: 0,
      images: [],
      mediaId: null,
      warnings: [],
      error: null,
      errcode: null,
      remote: false,
      host: null,
      isSubmitting: true,
    }
  }
  return null
}

/** 锚定本地计时起点，确保从乐观态切到正式 jobId 时计时不跳变。 */
export function resolveDraftElapsedOrigin(jobId, active, nowMs, seenMap) {
  if (!active) {
    seenMap.delete(SUBMITTING_KEY)
    return null
  }
  const key = jobId || SUBMITTING_KEY
  if (seenMap.has(key)) return seenMap.get(key)
  if (jobId && seenMap.has(SUBMITTING_KEY)) {
    const carried = seenMap.get(SUBMITTING_KEY)
    seenMap.delete(SUBMITTING_KEY)
    seenMap.set(jobId, carried)
    return carried
  }
  if (seenMap.size >= 16) {
    const oldest = seenMap.keys().next().value
    if (oldest !== undefined) seenMap.delete(oldest)
  }
  seenMap.set(key, nowMs)
  return nowMs
}

function summarizeImageStats(images) {
  let done = 0
  let failed = 0
  let active = 0
  let compressed = 0
  let retried = 0
  let cached = 0
  const activeItems = []
  for (const img of images) {
    if (img.status === 'done') {
      done += 1
      if (img.compressed) compressed += 1
      if (img.retried) retried += 1
      if (img.cached) cached += 1
    } else if (img.status === 'failed') {
      failed += 1
    } else if (img.status === 'rendering' || img.status === 'fetching' || img.status === 'compressing' || img.status === 'uploading' || img.status === 'retrying') {
      active += 1
      activeItems.push(img)
    }
  }
  return {
    total: images.length,
    done,
    failed,
    settled: done + failed,
    active,
    compressed,
    retried,
    cached,
    activeItems,
  }
}

/**
 * 计算平滑、单调递增的进度百分比（0..100）。
 * 有外链图：auth 8% -> cover 20% -> images 20..88%（含单张子状态微权重）-> draft 94% -> done 100%
 * 无外链图：auth 18% -> cover 52% -> draft 86% -> done 100%
 */
export function computeDraftProgressPercent(job) {
  if (!job) return 0
  if (job.status === 'succeeded' || job.stage === 'done') return 100
  const hasImages = job.totalImages > 0
  const stage = job.status === 'failed' ? (job.failedStage || job.stage) : job.stage

  if (job.kind === 'newspic') {
    if (job.textOnly) {
      if (stage === 'auth') return job.isSubmitting ? 25 : 45
      if (stage === 'draft') return 85
      return 30
    }
    const total = Math.max(1, job.images.length || job.totalImages)
    if (stage === 'render') {
      const renderTotal = Math.max(1, Number(job.renderTotal) || total)
      const done = Math.max(0, Math.min(renderTotal, Number(job.renderedCount) || 0))
      return Math.min(22, Math.round(4 + (done / renderTotal) * 18))
    }
    if (stage === 'auth') return job.isSubmitting ? 24 : 28
    if (stage === 'images') {
      let credit = 0
      for (const img of job.images) {
        if (img.status === 'done' || img.status === 'failed') credit += 1
        else if (img.status === 'uploading') credit += 0.72
        else if (img.status === 'compressing') credit += 0.48
        else if (img.status === 'retrying') credit += 0.36
      }
      return Math.min(91, Math.round(28 + (credit / total) * 63))
    }
    if (stage === 'draft') return 96
    return 12
  }

  if (!hasImages) {
    if (stage === 'auth') return job.isSubmitting ? 8 : 18
    if (stage === 'cover') return job.cover.status === 'done' || job.cover.status === 'fallback' ? 68 : 48
    if (stage === 'draft') return 88
    return 18
  }

  if (stage === 'auth') return job.isSubmitting ? 5 : 10
  if (stage === 'cover') return job.cover.status === 'done' || job.cover.status === 'fallback' ? 22 : 17
  if (stage === 'images') {
    const total = Math.max(1, job.images.length || job.totalImages)
    let credit = 0
    for (const img of job.images) {
      if (img.status === 'done' || img.status === 'failed') credit += 1
      else if (img.status === 'uploading') credit += 0.72
      else if (img.status === 'compressing') credit += 0.48
      else if (img.status === 'retrying') credit += 0.36
      else if (img.status === 'fetching') credit += 0.22
    }
    return Math.min(89, Math.round(22 + (credit / total) * 66))
  }
  if (stage === 'draft') return 94
  return 10
}

function describeActiveImages(stats, kind = 'news') {
  const isNewspic = kind === 'newspic'
  const { activeItems, active } = stats
  if (!activeItems.length) {
    return isNewspic ? '正在准备永久卡片素材队列…' : '正在准备正文外链素材队列…'
  }
  // 优先展示「重试」「压图」这类最需要安抚的动作，其次上传，其次拉取
  const primary = activeItems.find(item => item.status === 'retrying')
    ?? activeItems.find(item => item.status === 'compressing')
    ?? activeItems.find(item => item.status === 'uploading')
    ?? activeItems[0]
  const num = String(primary.index + 1).padStart(2, '0')
  const parallelTail = active > 1 ? ` · ${active} 张并行` : ''

  if (primary.status === 'retrying') {
    const attemptNote = primary.maxAttempts > 1 ? `第 ${primary.attempt}/${primary.maxAttempts} 次` : ''
    return `第 ${num} 张网络波动，正自动${attemptNote}重试${parallelTail}`
  }
  if (primary.status === 'compressing') {
    const orig = formatBytes(primary.originalBytes)
    const limitLabel = isNewspic ? '10 MB' : '1 MB'
    return `第 ${num} 张超过 ${limitLabel}${orig ? `（${orig}）` : ''}，正压缩为 JPEG${parallelTail}`
  }
  if (primary.status === 'uploading') {
    const noun = isNewspic ? '永久卡片素材' : '素材至微信图床'
    if (primary.compressed && primary.originalBytes && primary.finalBytes) {
      return `第 ${num} 张已压至 ${formatBytes(primary.finalBytes)}（原 ${formatBytes(primary.originalBytes)}），正上传${isNewspic ? '永久卡片素材' : '至微信图床'}${parallelTail}`
    }
    const size = formatBytes(primary.finalBytes ?? primary.originalBytes)
    return `正上传第 ${num} 张${noun}${size ? `（${size}）` : ''}${parallelTail}`
  }
  return `正拉取第 ${num} 张外链素材${parallelTail}`
}

export function formatImageTileTooltip(image) {
  const num = String(image.index + 1).padStart(2, '0')
  const meta = IMAGE_STATUS_META[image.status] ?? IMAGE_STATUS_META.pending
  const parts = [`第 ${num} 张`, image.label, image.cached ? '已复用微信图床缓存' : meta.verb]
  if (image.compressed && image.originalBytes && image.finalBytes) {
    parts.push(`已压缩 ${formatBytes(image.originalBytes)} → ${formatBytes(image.finalBytes)}`)
  } else if (image.finalBytes || image.originalBytes) {
    parts.push(formatBytes(image.finalBytes ?? image.originalBytes))
  }
  if (image.error) parts.push(`原因：${image.error}`)
  return parts.filter(Boolean).join(' · ')
}

/**
 * 汇总「付梓送印单」所需的全部展示状态。
 */
export function resolveDraftPushView(rawJob, { pending = null, kind = 'news', clientRender = null, previewUrls = null, textOnly = false } = {}) {
  const job = normalizeDraftJob(rawJob, pending, { kind, clientRender, previewUrls, textOnly })
  if (!job) return null

  const isNewspic = job.kind === 'newspic'
  const hasImages = job.totalImages > 0
  const stageDefs = isNewspic
    ? (job.textOnly ? NEWSPIC_TEXT_ONLY_STAGES : NEWSPIC_STAGES)
    : (hasImages ? ALL_STAGES : ALL_STAGES.filter(item => item.id !== 'images'))
  const activeStageId = job.status === 'failed'
    ? (stageDefs.some(s => s.id === job.failedStage) ? job.failedStage : stageDefs[0].id)
    : (job.status === 'succeeded' ? 'done' : (stageDefs.some(s => s.id === job.stage) ? job.stage : stageDefs[0].id))
  const activeIdx = stageDefs.findIndex(item => item.id === activeStageId)

  const steps = stageDefs.map((item, idx) => {
    let state = 'pending'
    if (job.status === 'succeeded') {
      state = 'done'
    } else if (job.status === 'failed') {
      if (idx < activeIdx) state = 'done'
      else if (idx === activeIdx) state = 'failed'
    } else {
      if (idx < activeIdx) state = 'done'
      else if (idx === activeIdx) state = 'active'
    }
    return {
      ...item,
      num: String(idx + 1).padStart(2, '0'),
      state,
    }
  })

  const imageStats = summarizeImageStats(job.images)
  const percent = computeDraftProgressPercent(job)
  const currentStep = steps[activeIdx] ?? steps[steps.length - 1]
  const durationMs = job.startedAt && job.finishedAt ? Math.max(0, job.finishedAt - job.startedAt) : null

  let headline = currentStep.title
  let detail = ''
  let buttonLabel = '推送中…'
  let counterText = ''

  if (job.status === 'succeeded') {
    if (isNewspic) {
      headline = job.updated ? '已更新公众号贴图草稿' : '贴图已入公众号草稿箱'
      if (job.updated && job.textOnly) {
        detail = `标题、正文与 #话题 已原地同步至原草稿，全部 ${imageStats.total} 张卡片直接复用已有素材，0 重绘 0 重传。`
      } else if (job.updated && imageStats.cached > 0 && imageStats.cached < imageStats.total) {
        const uploadedNew = imageStats.total - imageStats.cached
        detail = `已原地更新原草稿：仅上传 ${uploadedNew} 张变动卡片，其余 ${imageStats.cached} 张复用已有微信素材。`
      } else {
        detail = '3:4 高清卡片组（首图即封面）与 #话题 文案已同步，可前往公众号后台校对发出。'
      }
      buttonLabel = '推送贴图草稿'
      counterText = durationMs != null ? formatDurationCompact(durationMs) : '已完成'
    } else {
      headline = job.updated ? '已更新公众号草稿' : '已入公众号草稿箱'
      const coverLabel = job.cover.usingPlaceholder ? '占位封面' : '头条封面'
      detail = imageStats.failed > 0
        ? `已使用${coverLabel}，${imageStats.failed} 张正文图片仍为原链，请补传。`
        : `${coverLabel}与正文已同步，可前往后台校对。`
      buttonLabel = '推送草稿箱'
      counterText = durationMs != null ? formatDurationCompact(durationMs) : '已完成'
    }
  } else if (job.status === 'failed') {
    headline = `${currentStep.shortLabel}受阻`
    detail = job.error || (isNewspic ? '推送公众号贴图草稿失败，请稍后重试。' : '推送到公众号草稿箱失败，请稍后重试。')
    buttonLabel = '重新推送'
    counterText = `${currentStep.num}/${String(steps.length).padStart(2, '0')}`
  } else if (job.remote) {
    headline = `其他端正在推送（${job.host || '外部'}）`
    detail = '另一端的草稿推送正在进行，完成后自动同步状态…'
    buttonLabel = '其他端推送中'
    counterText = '同步中'
  } else {
    counterText = `${currentStep.num}/${String(steps.length).padStart(2, '0')}`
    if (activeStageId === 'render') {
      const renderTotal = Math.max(1, Number(job.renderTotal) || job.totalImages)
      const doneCount = Math.max(0, Math.min(renderTotal, Number(job.renderedCount) || 0))
      if (job.renderTotal > 0 && job.renderTotal < job.totalImages) {
        const reusedCount = job.totalImages - job.renderTotal
        detail = `仅光栅化已改动的 ${doneCount} / ${job.renderTotal} 张卡片（其余 ${reusedCount} 张直接复用）…`
      } else {
        detail = `正在浏览器内光栅化 2× 高清 3:4 卡片（已完成 ${doneCount} / ${job.totalImages} 张）…`
      }
      buttonLabel = `制版 ${doneCount}/${renderTotal}`
      counterText = `${doneCount} / ${renderTotal}`
    } else if (activeStageId === 'auth') {
      detail = isNewspic
        ? (job.textOnly
          ? '卡片未改动，跳过制版与传图，正核验凭证准备原地同步文案…'
          : '卡片组已打包送达，正在核验公众号凭证并换取调用令牌…')
        : '正在与微信公众平台核验凭证并换取调用令牌…'
      buttonLabel = '校验凭证…'
    } else if (activeStageId === 'cover') {
      const sizeText = formatBytes(job.cover.bytes)
      detail = job.cover.usingPlaceholder
        ? '未检测到封面，正上传 2.35:1 纯色占位印样…'
        : `正在上传 2.35:1 头条封面印样${sizeText ? `（${sizeText}）` : ''}…`
      buttonLabel = job.cover.usingPlaceholder ? '上传占位封面…' : '上传封面…'
    } else if (activeStageId === 'images') {
      detail = describeActiveImages(imageStats, job.kind)
      buttonLabel = `同步素材 ${imageStats.settled}/${imageStats.total}`
      counterText = `${imageStats.settled} / ${imageStats.total}`
    } else if (activeStageId === 'draft') {
      detail = isNewspic
        ? (job.textOnly
          ? `已复用全部 ${imageStats.total} 张卡片素材，正原地更新贴图标题与文案…`
          : `全部 ${imageStats.total} 张永久卡片素材就绪，正封缄写入公众号草稿箱…`)
        : (hasImages
          ? (imageStats.failed > 0
            ? `素材处理完成（${imageStats.failed} 张保留原链），正封缄写入草稿箱…`
            : `全部 ${imageStats.total} 张素材就绪，正封缄写入草稿箱…`)
          : '封面与排版已就绪，正封缄写入公众号草稿箱…')
      buttonLabel = '写入草稿箱…'
    }
  }

  const receiptTags = []
  // 多公众号：推送成功后回执上标明落进了哪个号的草稿箱
  const accountLabel = typeof job.accountName === 'string' && job.accountName.trim() ? job.accountName.trim() : ''
  if (job.status === 'succeeded') {
    if (accountLabel) receiptTags.push(accountLabel)
    if (isNewspic) {
      receiptTags.push(`贴图 · ${imageStats.total} 张`)
      receiptTags.push('首图封面')
      if (job.textOnly && job.updated) {
        receiptTags.push('仅同步文案')
      }
    } else {
      receiptTags.push(job.cover.usingPlaceholder ? '占位封面' : '头条封面')
      if (hasImages) {
        receiptTags.push(imageStats.failed > 0 ? `素材 ${imageStats.done}/${imageStats.total}` : `素材 ${imageStats.total} 张`)
      }
    }
    if (imageStats.cached > 0) {
      receiptTags.push(`复用 ${imageStats.cached} 张`)
    }
    if (imageStats.compressed > 0) {
      receiptTags.push(`压图 ${imageStats.compressed} 张`)
    }
    if (imageStats.retried > 0) {
      receiptTags.push(`重试恢复 ${imageStats.retried} 张`)
    }
  }

  let recoveryHint = null
  if (isNewspic && job.status === 'failed' && activeStageId === 'images' && imageStats.done > 0) {
    recoveryHint = `已上传成功的 ${imageStats.done} 张卡片已记入 SHA-256 永久素材缓存，点「重新推送」将秒级跳过已传页、仅补传失败卡片。`
  } else if (!isNewspic && job.status === 'succeeded' && imageStats.failed > 0) {
    const hasNetIssue = job.images.some(
      img => img.status === 'failed' && /网络连接被重置|连接超时|网络请求中断|TLS/.test(img.error || ''),
    )
    if (imageStats.done > 0) {
      recoveryHint = `已成功的 ${imageStats.done} 张已自动缓存，点「补传失败素材」将直接跳过它们、仅补传失败项并原地更新这篇草稿${hasNetIssue ? '（若开着代理，建议打开 TUN 模式减少连接重置）' : ''}。`
    } else if (hasNetIssue) {
      recoveryHint = '外链图床下载被重置，点「补传失败素材」可原地更新草稿（若开着代理，建议开启 TUN 模式让后端走同一网络）。'
    }
  }

  return {
    job,
    kind: job.kind,
    renderedCount: job.renderedCount,
    status: job.status,
    isRunning: job.status === 'running',
    isSucceeded: job.status === 'succeeded',
    isFailed: job.status === 'failed',
    hasImages,
    steps,
    percent,
    headline,
    detail,
    buttonLabel,
    counterText,
    imageStats,
    receiptTags,
    recoveryHint,
    whitelistIp: job.status === 'failed' ? extractWhitelistIp(job.error) : null,
    durationText: durationMs != null ? formatDurationCompact(durationMs) : null,
    srText: `${headline}：${detail}`,
  }
}

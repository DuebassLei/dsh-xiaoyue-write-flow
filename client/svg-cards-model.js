import { blockKind, parseMarkdownGallery, parseMarkdownImage, plainOf } from '../src/article.js'

export function formatBlockPreview(block) {
  if (!block) return { kindLabel: '', text: '', isHeading: false, isMuted: false }
  const raw = String(block.text ?? '').trim()
  const kind = block.kind || blockKind(raw)
  if (kind === 'media') {
    const gallery = parseMarkdownGallery(raw)
    if (gallery?.length) return { kindLabel: '图集', text: `${gallery.length} 张正文配图`, isHeading: false, isMuted: true }
    const image = parseMarkdownImage(raw)
    if (image) return { kindLabel: '图片', text: image.caption || '正文插图', isHeading: false, isMuted: !image.caption }
    return { kindLabel: '图片', text: '正文插图', isHeading: false, isMuted: true }
  }
  const clean = plainOf(raw).replace(/\s+/g, ' ').trim()
  if (kind === 'heading') return { kindLabel: '小节', text: clean || '小节标题', isHeading: true, isMuted: false }
  if (kind === 'quote') return { kindLabel: '引用', text: clean || '引用内容', isHeading: false, isMuted: false }
  if (kind === 'code') return { kindLabel: '代码', text: clean || '代码块', isHeading: false, isMuted: true }
  if (kind === 'table') return { kindLabel: '表格', text: clean || '数据表格', isHeading: false, isMuted: true }
  if (kind === 'list') return { kindLabel: '列表', text: clean || '列表条目', isHeading: false, isMuted: false }
  if (kind === 'placeholder') return { kindLabel: '占位', text: clean || '配图占位', isHeading: false, isMuted: true }
  if (kind === 'rule') return { kindLabel: '分隔', text: '章节分割线', isHeading: false, isMuted: true }
  return { kindLabel: '', text: clean || '空白段落', isHeading: false, isMuted: !clean }
}

export function filterPickerItems(items, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return items
  return items.filter(item =>
    item.info.text.toLowerCase().includes(q)
    || item.info.kindLabel.toLowerCase().includes(q)
    || String(item.index + 1).includes(q)
  )
}

export function resolvePickerActiveId(filtered, activeId, value) {
  if (!filtered.length) return null
  if (activeId && filtered.some(item => item.block.id === activeId)) return activeId
  if (value && filtered.some(item => item.block.id === value)) return value
  return filtered[0].block.id
}

export function nextPickerKeyAction({ key, fromSearch = false, isComposing = false, filtered, activeId, value }) {
  if (isComposing || !filtered.length) return { type: 'noop' }
  const effectiveId = resolvePickerActiveId(filtered, activeId, value)
  if (fromSearch) {
    if (key === 'ArrowDown') return { type: 'focus', id: effectiveId }
    if (key === 'Enter') return { type: 'choose', id: effectiveId }
    return { type: 'noop' }
  }
  const current = Math.max(0, filtered.findIndex(item => item.block.id === effectiveId))
  if (key === 'ArrowDown') return { type: 'focus', id: filtered[Math.min(filtered.length - 1, current + 1)].block.id }
  if (key === 'ArrowUp') return { type: 'focus', id: filtered[Math.max(0, current - 1)].block.id }
  if (key === 'Home') return { type: 'focus', id: filtered[0].block.id }
  if (key === 'End') return { type: 'focus', id: filtered[filtered.length - 1].block.id }
  if (key === 'Enter' || key === ' ') return { type: 'choose', id: effectiveId }
  return { type: 'noop' }
}

export function isCandidateSelectionChanged(candidate, blockId, kind) {
  return Boolean(candidate && (candidate.blockId !== blockId || candidate.card?.kind !== kind))
}

export function resolveSvgPreviewStatus({ hasCard, busy, previewKey, renderedKey, previewError = null }) {
  if (!hasCard) return 'idle'
  if (busy === 'draft') return 'drafting'
  if (busy === 'preview') return 'rendering'
  if (renderedKey && renderedKey === previewKey) return 'ready'
  if (previewError) return 'error'
  return 'stale'
}

export function formatSvgElapsed(elapsedMs) {
  const safe = Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.floor(elapsedMs / 1000) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function svgCardError(message, name) {
  if (message?.includes('请选择有效的动画卡类型')) {
    return `当前服务未识别「${name}」。请确认插件已更新并重启服务，或先换一种版式。无需改写原段落。`
  }
  return message
}

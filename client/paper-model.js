// 稿面的纯函数：状态条、下一处待处理、模型标签、批注标签。不依赖 React 和运行时。
import { parseH2Block } from '../src/section-subtitles.js'

export function paperH2Display(text) {
  const h2 = parseH2Block(text)
  const title = h2?.title ?? text.replace(/^##\s+/, '')
  const display = title.replace(/^(?:\d+[、.．]|\d+\s+|PART\s*\d+(?:\s*[:：、.．]|\s+|$))\s*/i, '')
  return { title: display || title, subtitle: h2?.subtitle ?? '' }
}

export function stackPaperAnnotations(notes, gap = 8) {
  let bottom = -Infinity
  return notes.map(({ anchor, height }) => {
    const top = Math.max(anchor, bottom + gap)
    bottom = top + height
    return { top, bottom }
  })
}

export function paperStatus(article) {
  const blocks = article?.blocks || []
  if (!blocks.length) return null
  const flagged = blocks.filter(b => b.check?.status === 'flag').length
  if (flagged) return pack('bad', `标红 ${flagged} 段`, '跳到下一处', 'next')
  const blocking = article.preflight?.counts?.blocking ?? 0
  if (blocking) return pack('bad', `${blocking} 处发布阻断`, '打开质检', 'quality')
  const retest = blocks.filter(b => b.check?.status === 'fixed').length
  if (retest) return pack('muted', `${retest} 段待复测`, '打开质检', 'quality')
  if (!article.title) return pack('muted', '还没有标题', '打开文章信息', 'article')
  if (!(article.zhuque?.round > 0)) return pack('muted', '还没质检', '打开质检', 'quality')
  return pack('ok', '质检通过', '打开质检', 'quality')
}

function pack(tone, text, act, action) {
  return { tone, text, label: `${text}，${act}`, action }
}

export function nextFlaggedId(blocks, fromId) {
  const flagged = id => blocks.find(b => b.id === id)?.check?.status === 'flag'
  const from = blocks.findIndex(b => b.id === fromId)
  const after = blocks.slice(from + 1).find(b => flagged(b.id))
  return (after || blocks.find(b => flagged(b.id)))?.id ?? null
}

export function modelLabel(data, host) {
  const warn = data.modelOk === false
  const title = data.modelError ? `上次调用失败：${data.modelError}` : data.modelPinned ? '插件指定的模型，点击切换' : '跟随 DeepSeek Harness 默认模型，点击切换'
  return {
    label: data.model || '选择模型',
    title,
    warn: !data.model || warn,
    warnText: warn ? '模型不可用' : !data.model ? '选择模型' : '',
  }
}

export function noteLabel(check) {
  const label = check.level === 'ai' ? 'AI 特征' : '疑似 AI'
  return `${label} · ${check.source === 'api' ? `${Math.round(check.score * 100)}%` : `报告 ${check.score}`}`
}

// 这些保留键与实际正文块 ID 分开，新增段落用 original 记录插入位置。
export const TITLE = '@title'
export const SUMMARY = '@summary'
export const INSERT = '@insert'

export function paperInput(drafts, key, original) {
  const saved = drafts.get(key)
  const base = saved?.original ?? original
  return {
    value: saved?.text ?? (key === INSERT ? '' : original),
    conflict: base !== original,
    change(text) {
      const dirty = key === INSERT ? Boolean(text) : text !== original
      return dirty ? { text, original: base } : null
    },
    // 保存期间切页后可能已经有新输入，仅清除本次提交的那一版。
    canClear: () => drafts.get(key) === saved,
  }
}

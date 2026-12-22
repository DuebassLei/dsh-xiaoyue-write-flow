// 独立贴图素材角色与 @ 引用纯模型（零 node: / DOM 依赖）。

export const MATERIAL_ROLES = Object.freeze(['content', 'original', 'style', 'fixed'])

export const roles = ref => {
  if (!ref || typeof ref !== 'object') return []
  const list = ref.manual ?? ref.suggested ?? ref.roles ?? []
  return Array.isArray(list) ? list.filter(r => MATERIAL_ROLES.includes(r)) : []
}

export const refKey = (kind, id) => JSON.stringify([String(kind ?? ''), String(id ?? '')])

export function applyAsyncClassification(refs = [], updates = []) {
  const grouped = new Map()
  for (const update of updates ?? []) {
    if (!update?.refId) continue
    if (!grouped.has(update.refId)) grouped.set(update.refId, [])
    grouped.get(update.refId).push(update)
  }
  return (Array.isArray(refs) ? refs : []).map(ref => {
    const list = grouped.get(ref.id)
    if (!list?.length) return ref
    const next = { ...ref }
    for (const patch of list) {
      // 校验素材摘要一致，防止素材已被替换或删除后晚到结果污染
      if (patch.hash && ref.hash && patch.hash !== ref.hash) continue
      if (Array.isArray(patch.suggested)) {
        next.suggested = patch.suggested.filter(r => MATERIAL_ROLES.includes(r))
      }
      if (typeof patch.extractedText === 'string') {
        next.extractedText = patch.extractedText
      }
      if (typeof patch.parseError === 'string' || patch.parseError === null) {
        next.parseError = patch.parseError
      }
    }
    // 手动角色优先，绝不被异步建议覆盖
    next.roles = roles(next)
    return next
  })
}

export function matchMentionQuery(text, cursor, { composing = false } = {}) {
  if (composing) return null
  const src = String(text ?? '')
  const pos = Math.max(0, Math.min(src.length, Number(cursor) || 0))
  const before = src.slice(0, pos)
  const at = before.lastIndexOf('@')
  if (at === -1) return null
  if (at > 0 && !/[\s，。、；：！？(\[【]/.test(before[at - 1])) return null
  const query = before.slice(at + 1)
  if (/[\s\n]/.test(query)) return null
  return { start: at, end: pos, query }
}

export function searchMentionCandidates({
  query = '',
  attachments = [],
  prepNotes = [],
  articles = [],
  library = [],
  templates = [],
} = {}) {
  const q = String(query ?? '').trim().toLowerCase()
  const match = text => !q || String(text ?? '').toLowerCase().includes(q)
  const out = []

  for (const item of attachments ?? []) {
    const label = item.name || item.originalName || item.id
    if (match(label)) {
      out.push({ kind: 'asset', id: item.id, key: refKey('asset', item.id), label, sourceLabel: '本次附件', hash: item.hash ?? null, thumbnail: item.thumbnail ?? null })
    }
  }
  for (const item of prepNotes ?? []) {
    const label = item.name || item.title || item.text?.slice(0, 24) || item.id
    if (match(label)) {
      out.push({ kind: 'prep', id: item.id, key: refKey('prep', item.id), label, sourceLabel: '备稿' })
    }
  }
  for (const item of articles ?? []) {
    const label = item.title || '未命名文章'
    if (match(label)) {
      out.push({ kind: 'article', id: item.id, key: refKey('article', item.id), label, sourceLabel: '稿面' })
    }
  }
  for (const item of library ?? []) {
    const label = item.title || item.name || item.id
    if (match(label)) {
      out.push({ kind: 'library', id: item.id, key: refKey('library', item.id), label, sourceLabel: '图库', thumbnail: item.thumbnail ?? null })
    }
  }
  for (const item of templates ?? []) {
    const label = item.name || item.id
    if (match(label)) {
      out.push({ kind: 'template', id: item.id, key: refKey('template', item.id), label, sourceLabel: '模板', revision: item.revision ?? null })
    }
  }
  return out
}

export function insertMentionToken(text, range, candidate) {
  const src = String(text ?? '')
  const label = candidate.label || candidate.id
  const inserted = `@${label} `
  const nextText = src.slice(0, range.start) + inserted + src.slice(range.end)
  return {
    text: nextText,
    cursor: range.start + inserted.length,
    token: {
      key: refKey(candidate.kind, candidate.id),
      kind: candidate.kind,
      id: candidate.id,
      label,
      ...(candidate.hash ? { hash: candidate.hash } : {}),
      ...(candidate.revision != null ? { revision: candidate.revision } : {}),
    },
  }
}

// 异步等待后插入 @token：文本没变按原区间；变了就找回原 @query 片段；找不到则追加到末尾，绝不丢用户新输入
export function insertMentionAfterEdit(current, atPick, range, candidate) {
  const cur = String(current ?? '')
  if (cur === String(atPick ?? '')) return insertMentionToken(cur, range, candidate).text
  const span = String(atPick ?? '').slice(range.start, range.end)
  const at = span ? cur.indexOf(span) : -1
  if (at !== -1) return insertMentionToken(cur, { start: at, end: at + span.length }, candidate).text
  const token = insertMentionToken('', { start: 0, end: 0 }, candidate).text
  return cur && !/\s$/.test(cur) ? `${cur} ${token}` : cur + token
}

// 删掉文本里的 @label（字面量匹配，后面须是空白或结尾），并收拢它后面的空格；同一引用出现多次全部删掉
export function removeMentionToken(text, label) {
  const src = String(text ?? '')
  const needle = `@${label ?? ''}`
  if (needle === '@') return src
  let out = ''
  let i = 0
  for (;;) {
    const at = src.indexOf(needle, i)
    if (at === -1) return out + src.slice(i)
    const after = at + needle.length
    if (after < src.length && !/\s/.test(src[after])) {
      out += src.slice(i, after)
      i = after
      continue
    }
    let end = after
    while (end < src.length && /[ \t\u3000]/.test(src[end])) end++
    let head = src.slice(i, at)
    if (end >= src.length || src[end] === '\n' || src[end] === '\r') head = head.replace(/[ \t\u3000]+$/, '')
    out += head
    i = end
  }
}

// 移除一条引用，并删掉它插进 prompt 的 @文本；剩下的引用还用着同名文本时不删
export function removeRefAndMention(prompt, refs = [], id) {
  const target = refs.find(r => r.id === id)
  const rest = refs.filter(r => r.id !== id)
  if (!target) return { prompt, refs: rest }
  const inUse = new Set(rest.flatMap(r => [r.mentionLabel, r.originalName]).filter(Boolean))
  const labels = [...new Set([target.mentionLabel, target.originalName].filter(Boolean))].filter(l => !inUse.has(l))
  return { prompt: labels.reduce(removeMentionToken, String(prompt ?? '')), refs: rest }
}

// 引用在正文里可能出现的标签：@ 插入时记的 mentionLabel，旧草稿兜底 originalName
export function refMentionLabels(ref) {
  return [...new Set([ref?.mentionLabel, ref?.originalName].filter(l => typeof l === 'string' && l))]
}

// 草稿默认标题：引用写成标题本身（不带 @），打到一半的 @ 丢掉，空白压成一个，最多 32 字
export function autoWorkTitle(text, refs = []) {
  const plain = parsePromptSegments(text, refs).map(s => (s.type === 'mention' ? s.label : s.text)).join('')
  const cleaned = plain.replace(/@\S*\s*$/, '').replace(/\s+/g, ' ').trim()
  return Array.from(cleaned).slice(0, 32).join('').trim()
}

// 纯文本 prompt + refs -> 有序片段；字面量匹配，@label 后须是空白或结尾，同位置取最长标签，同标签归 refs 里第一个
export function parsePromptSegments(text, refs = []) {
  const src = String(text ?? '')
  const cands = []
  for (const ref of refs || []) {
    for (const label of refMentionLabels(ref)) cands.push({ ref, label })
  }
  const segs = []
  let buf = ''
  let i = 0
  while (i < src.length) {
    if (src[i] === '@') {
      let best = null
      for (const c of cands) {
        const end = i + 1 + c.label.length
        if (!src.startsWith(c.label, i + 1)) continue
        if (end < src.length && !/\s/.test(src[end])) continue
        if (!best || c.label.length > best.label.length) best = c
      }
      if (best) {
        if (buf) segs.push({ type: 'text', text: buf })
        buf = ''
        segs.push({ type: 'mention', refId: best.ref.id, kind: best.ref.kind, label: best.label, raw: `@${best.label}` })
        i += 1 + best.label.length
        continue
      }
    }
    buf += src[i++]
  }
  if (buf) segs.push({ type: 'text', text: buf })
  return segs
}

export function serializePromptSegments(segments = []) {
  return (segments || []).map(s => (s.type === 'mention' ? s.raw : s.text)).join('')
}

// 编辑器提交后：之前 DOM 里有胶囊、现在一个都没了的引用从 refs 移除（以真实胶囊为准，不看文本 diff）。
// 只移除 @ 插入的（有 mentionLabel）；上传素材删了胶囊仍留在托盘
export function refsAfterChipChange(refs = [], prevChipIds = [], nextChipIds = []) {
  const next = new Set(nextChipIds || [])
  const gone = new Set((prevChipIds || []).filter(id => !next.has(id)))
  if (!refs.some(r => gone.has(r.id) && r.mentionLabel)) return refs
  return refs.filter(r => !(gone.has(r.id) && r.mentionLabel))
}

// 素材托盘该显示的引用：图片（要缩略图）或正文里没有胶囊的
export function trayRefs(refs = [], segments = []) {
  const inline = new Set(segments.filter(s => s.type === 'mention').map(s => s.refId))
  return refs.filter(r => (r.hash && String(r.mimeType || '').startsWith('image/')) || !inline.has(r.id))
}

export function affectedPagesForAsset(assetId, pages = []) {
  if (!assetId || !Array.isArray(pages)) return []
  return pages.filter(page => Array.isArray(page?.assetIds) && page.assetIds.includes(assetId))
}

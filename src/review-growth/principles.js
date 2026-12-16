// 个人写作准则纯模型：按题材匹配、暂停/待复核过滤与按稿隐藏键（零 Node 依赖，前后端共用）。

export function dismissalKey(draftId, principleId) {
  if (![draftId, principleId].every(x => typeof x === 'string' && x.trim())) {
    throw new TypeError('缺少稿件或准则标识')
  }
  return JSON.stringify([draftId.trim(), principleId.trim()])
}

export function normalizePrincipleInput({ name, scope, action, exception = '', evidenceIds = [] } = {}) {
  const cleanName = typeof name === 'string' ? name.trim() : ''
  const cleanScope = typeof scope === 'string' ? scope.normalize('NFKC').trim().replace(/\s+/g, ' ') : ''
  const cleanAction = typeof action === 'string' ? action.trim() : ''
  const cleanException = typeof exception === 'string' ? exception.trim() : ''
  if (!cleanName || cleanName.length > 60) throw new TypeError('请填写 60 字以内的准则名称')
  if (!cleanScope || cleanScope.length > 40) throw new TypeError('请指定 40 字以内的适用题材场景')
  if (!cleanAction || cleanAction.length > 300) throw new TypeError('请填写 300 字以内的具体做法')
  if (cleanException.length > 300) throw new TypeError('例外说明不能超过 300 字')
  const cleanEvidenceIds = Array.isArray(evidenceIds)
    ? [...new Set(evidenceIds.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))].slice(0, 30)
    : []
  return {
    name: cleanName,
    scope: cleanScope,
    action: cleanAction,
    exception: cleanException,
    evidenceIds: cleanEvidenceIds,
  }
}

export function activePrinciples(items, scope, hidden = new Set()) {
  const blocked = hidden instanceof Set ? hidden : new Set(hidden ?? [])
  const cleanScope = typeof scope === 'string' ? scope.normalize('NFKC').trim().replace(/\s+/g, ' ') : ''
  if (!cleanScope) return []
  return (Array.isArray(items) ? items : []).filter(
    p => p && p.enabled === true && p.scope === cleanScope && !p.needsReview && !blocked.has(p.id),
  )
}

export const PRINCIPLES_SECTION_HEAD = '## 个人写作准则'

export function canApply(expectedHash, currentHash, confirmed) {
  return confirmed === true && typeof expectedHash === 'string' && expectedHash.length > 0 && expectedHash === currentHash
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sanitizeInlineText(value) {
  return String(value ?? '')
    .replace(/<!--|-->/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/^#+\s*/, '')
    .trim()
}

export function validPrincipleId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id.trim()) ? id.trim() : ''
}

export function renderPrincipleBlock(principle) {
  const id = validPrincipleId(principle?.id)
  if (!id) throw new TypeError('无效的准则标识')
  const name = sanitizeInlineText(principle.name)
  const scope = sanitizeInlineText(principle.scope)
  const action = sanitizeInlineText(principle.action)
  const exception = sanitizeInlineText(principle.exception)
  const revision = Number.isInteger(principle.revision) ? principle.revision : 0
  if (!name || !scope || !action) throw new TypeError('准则内容不完整，无法生成托管指令段')
  const lines = [
    `<!-- ws-principle:start:${id} -->`,
    `### ${name}（适用：${scope}）`,
    `- 做法：${action}`,
    ...(exception ? [`- 例外：${exception}`] : []),
    `- 准则版本：v${revision}`,
    `<!-- ws-principle:end:${id} -->`,
  ]
  return lines.join('\n')
}

function findPrinciplesSectionCharRange(normalized) {
  const headingRe = /^## 个人写作准则[ \t]*$/m
  const m = headingRe.exec(normalized)
  if (!m) return null
  const startChar = m.index
  const afterHeadingLine = normalized.indexOf('\n', startChar)
  if (afterHeadingLine === -1) {
    return { startChar, endChar: normalized.length }
  }
  const rest = normalized.slice(afterHeadingLine + 1)
  const nextH2 = /^## /m.exec(rest)
  const endChar = nextH2 ? afterHeadingLine + 1 + nextH2.index : normalized.length
  return { startChar, endChar }
}

export function extractPrinciplesSection(base) {
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const range = findPrinciplesSectionCharRange(normalized)
  if (!range) return null
  return normalized.slice(range.startChar, range.endChar).trimEnd()
}

export function replacePrinciplesSection(base, section) {
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const range = findPrinciplesSectionCharRange(normalized)

  if (!section || !String(section).trim()) {
    if (!range) return normalized
    const prefix = normalized.slice(0, range.startChar)
    const suffix = normalized.slice(range.endChar)
    if (suffix === '') {
      if (prefix === '') return ''
      if (normalized.endsWith('\n')) {
        return prefix.endsWith('\n') ? prefix.slice(0, -1) : prefix
      }
      if (prefix.endsWith('\n\n')) return prefix.slice(0, -2)
      return prefix.endsWith('\n') ? prefix.slice(0, -1) : prefix
    }
    return `${prefix}${suffix}`
  }

  const cleanSection = String(section).replace(/\r\n?/g, '\n').trimEnd()
  if (!range) {
    if (!normalized) return `${cleanSection}\n`
    if (normalized.endsWith('\n')) return `${normalized}\n${cleanSection}\n`
    return `${normalized}\n\n${cleanSection}`
  }

  const prefix = normalized.slice(0, range.startChar)
  const existing = normalized.slice(range.startChar, range.endChar)
  const suffix = normalized.slice(range.endChar)
  const trailingNl = existing.match(/\n*$/)?.[0] ?? ''
  return `${prefix}${cleanSection}${trailingNl || (suffix ? '\n\n' : '')}${suffix}`
}

export function extractPrincipleBlock(base, principleId) {
  const id = validPrincipleId(principleId)
  if (!id) return null
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const re = new RegExp(`<!-- ws-principle:start:${escapeRegExp(id)} -->[\\s\\S]*?<!-- ws-principle:end:${escapeRegExp(id)} -->`)
  const m = re.exec(normalized)
  return m ? m[0] : null
}

export function listAppliedPrincipleIds(base) {
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const ids = []
  const seen = new Set()
  for (const m of normalized.matchAll(/<!-- ws-principle:start:([a-zA-Z0-9_-]{1,80}) -->[\s\S]*?<!-- ws-principle:end:\1 -->/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1])
      ids.push(m[1])
    }
  }
  return ids
}

export function upsertPrincipleBlock(base, principle) {
  const block = renderPrincipleBlock(principle)
  const id = validPrincipleId(principle.id)
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const existingRe = new RegExp(`<!-- ws-principle:start:${escapeRegExp(id)} -->[\\s\\S]*?<!-- ws-principle:end:${escapeRegExp(id)} -->`)
  const match = existingRe.exec(normalized)
  if (match) {
    // 仅原位替换该准则托管段，绝不改动段外任何字符或空行
    return `${normalized.slice(0, match.index)}${block}${normalized.slice(match.index + match[0].length)}`
  }
  const range = findPrinciplesSectionCharRange(normalized)
  if (range) {
    // 在已有「个人写作准则」节内最后一个非换行字符之后精确插入，原样保留节尾连续空行与后续内容
    const sectionText = normalized.slice(range.startChar, range.endChar)
    const trailingNlLen = (sectionText.match(/\n*$/)?.[0] ?? '').length
    const insertAt = range.endChar - trailingNlLen
    return `${normalized.slice(0, insertAt)}\n\n${block}${normalized.slice(insertAt)}`
  }
  const freshSection = `${PRINCIPLES_SECTION_HEAD}\n\n> 以下由作者明确确认写入的个人写作准则，按准则 ID 独立管理与撤回。\n\n${block}`
  return replacePrinciplesSection(normalized, freshSection)
}

export function removePrincipleBlock(base, principleId) {
  const id = validPrincipleId(principleId)
  if (!id) throw new TypeError('无效的准则标识')
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const existingRe = new RegExp(`<!-- ws-principle:start:${escapeRegExp(id)} -->[\\s\\S]*?<!-- ws-principle:end:${escapeRegExp(id)} -->`)
  const match = existingRe.exec(normalized)
  if (!match) return normalized
  const start = match.index
  const end = start + match[0].length
  const prefix = normalized.slice(0, start)
  const suffix = normalized.slice(end)
  let stripped
  if (prefix.endsWith('\n\n')) {
    stripped = prefix.slice(0, -2) + suffix
  } else if (suffix.startsWith('\n\n')) {
    stripped = prefix + suffix.slice(2)
  } else if (prefix.endsWith('\n')) {
    stripped = prefix.slice(0, -1) + suffix
  } else if (suffix.startsWith('\n')) {
    stripped = prefix + suffix.slice(1)
  } else {
    stripped = prefix + suffix
  }
  const section = extractPrinciplesSection(stripped)
  if (section) {
    // 若 ## 个人写作准则 节内已无任何准则段或作者手写内容，则一并清理空标题与默认提示行
    const bodyLines = section
      .split('\n')
      .slice(1)
      .map(l => l.trim())
      .filter(l => l && l !== '> 以下由作者明确确认写入的个人写作准则，按准则 ID 独立管理与撤回。')
    if (bodyLines.length === 0) {
      return replacePrinciplesSection(stripped, null)
    }
  }
  return stripped
}

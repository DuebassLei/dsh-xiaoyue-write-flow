import { blockKind, plainOf } from './article.js'

export const SVG_SCOPE_MODES = { auto: '智能扩展', single: '仅当前段落', manual: '手动选择' }
export const SVG_SOURCE_LIMIT = 5000

const lengthOf = text => plainOf(text).replace(/\s/g, '').length
const isBoundary = type => type === 'heading' || type === 'rule'
const canAdd = type => ['para', 'list', 'table', 'quote'].includes(type)

// The anchor determines insertion. Only the selected text, in document order,
// is sent to the model. Both the pane and host resolve from saved blocks.
export function svgCardScope(blocks, blockId, selection = { mode: 'auto' }) {
  const index = blocks.findIndex(b => b.id === blockId)
  if (index < 0 || !Object.hasOwn(SVG_SCOPE_MODES, selection?.mode)) return null
  const mode = selection.mode
  const anchor = blocks[index]
  const type = blockKind(anchor.text)
  const items = [{ ...anchor, index }]
  for (const step of [-1, 1]) {
    if (step < 0 && isBoundary(type)) continue
    for (let i = index + step; blocks[i]; i += step) {
      const b = blocks[i]
      const kind = blockKind(b.text)
      if (isBoundary(kind)) break
      if (canAdd(kind) && plainOf(b.text)) items.push({ ...b, index: i })
    }
  }
  items.sort((a, b) => a.index - b.index)
  const pos = items.findIndex(b => b.id === blockId)
  const ids = new Set([blockId])
  const count = lengthOf(anchor.text)
  let size = anchor.text.length
  if (mode === 'manual') {
    if (!Array.isArray(selection.ids) || !selection.ids.includes(blockId)) return null
    for (const id of selection.ids) ids.add(id)
    if (ids.size !== selection.ids.length) return null
  } else if (mode === 'auto' && ['para', 'heading'].includes(type) && count < 120) {
    let total = count
    for (let distance = 1; distance <= 3 && total < 240; distance++) {
      for (const row of [items[pos - distance], items[pos + distance]]) {
        if (!row || size + row.text.length + 2 > SVG_SOURCE_LIMIT) continue
        ids.add(row.id)
        total += lengthOf(row.text)
        size += row.text.length + 2
      }
    }
  }
  const selected = items.filter(b => ids.has(b.id))
  if (selected.length !== ids.size) return null
  const combined = selected.map(b => b.text).join('\n\n')
  const overflow = combined.length > SVG_SOURCE_LIMIT && selected.length > 1
  const text = combined.slice(0, SVG_SOURCE_LIMIT)
  const first = selected[0].index + 1, last = selected.at(-1).index + 1
  const label = first === last ? `第 ${first} 段` : last - first + 1 === selected.length
    ? `第 ${first}–${last} 段` : `已选 ${selected.length} 段`
  return {
    scope: { mode, ids: selected.map(b => b.id) }, items, selected, text, label,
    count: lengthOf(text), overflow, truncated: !overflow && combined.length > text.length,
  }
}

export function sameSvgSources(a, b) {
  return Boolean(a && b && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]))
}

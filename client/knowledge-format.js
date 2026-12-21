const inline = new Map([
  ['bold', ['**', '粗体']], ['italic', ['*', '斜体']], ['strike', ['~~', '删除线']], ['code', ['`', '代码']],
])
const blocks = new Map([
  ['h1', '# '], ['h2', '## '], ['h3', '### '], ['quote', '> '], ['bullet', '- '], ['ordered', '1. '], ['task', '- [ ] '],
])

export function formatMarkdown(view, action) {
  const { doc, selection } = view.state
  const { from, to } = selection.main
  const text = doc.sliceString(from, to)
  function replace(start, end, insert, offset, length) {
    const anchor = start + offset
    view.dispatch({ changes: { from: start, to: end, insert }, selection: { anchor, head: anchor + length }, scrollIntoView: true })
    return true
  }
  if (inline.has(action)) {
    const [mark, hint] = inline.get(action)
    const n = mark.length
    if (text && mark[0] === '*') {
      const left = /\*+$/.exec(doc.sliceString(Math.max(0, from - 4), from))?.[0] ?? ''
      const right = /^\*+/.exec(doc.sliceString(to, to + 4))?.[0] ?? ''
      const outer = left === right && left.length <= 3 ? left.length : 0
      const inner = /^(\*{1,3})(?![\s*])([\s\S]+?)(?<![\s*\\])\1$/.exec(text)
      const label = inner?.[2] ?? text
      const count = outer + (inner?.[1].length ?? 0)
      if (count && count <= 3 && !/^[\s*]|[\s*\\]$/.test(label) && doc.sliceString(Math.max(0, from - outer - 1), from - outer) !== '\\') {
        // 一颗星表示斜体，两颗表示粗体，三颗同时包含两种格式。
        const next = '*'.repeat(count ^ n)
        return replace(from - outer, to + outer, next + label + next, next.length, label.length)
      }
      return replace(from, to, mark + text + mark, n, text.length)
    }
    if (text && from >= n && doc.sliceString(from - n, from) === mark && doc.sliceString(to, to + n) === mark) {
      return replace(from - n, to + n, text, 0, text.length)
    }
    if (text.length >= n * 2 && text.startsWith(mark) && text.endsWith(mark)) {
      return replace(from, to, text.slice(n, -n), 0, text.length - n * 2)
    }
    const label = text || hint
    return replace(from, to, mark + label + mark, n, label.length)
  }
  if (action === 'link' || action === 'image') {
    const label = action === 'image' ? `![${text || '图片描述'}](` : `[${text || '链接文字'}](`
    return replace(from, to, `${label}https://)`, label.length, 8)
  }
  const start = doc.lineAt(from).from
  const end = doc.lineAt(Math.max(from, to - 1)).to
  if (action === 'rule' || action === 'table') {
    const rule = action === 'rule'
    const prefix = end === 0 || (doc.lineAt(end).length === 0 && doc.lineAt(end - 1).length === 0) ? '' : doc.lineAt(end).length ? '\n\n' : '\n'
    const body = rule ? '---\n\n' : '| 表头 | 内容 |\n| --- | --- |\n|  |  |\n\n'
    return replace(end, end, prefix + body, prefix.length + (rule ? body.length : 2), rule ? 0 : 2)
  }
  const content = doc.sliceString(start, end)
  if (action === 'fence') return replace(start, end, '```\n' + content + '\n```', 4, content.length)
  if (!blocks.has(action)) return false
  const prefix = blocks.get(action)
  const lines = content.split('\n')
  const remove = lines.every(line => action === 'ordered' ? /^\d+\. /.test(line) : action === 'task' ? /^- \[[ xX]\] /.test(line) : line.startsWith(prefix) && !(action === 'bullet' && /^- \[[ xX]\] /.test(line)))
  const marker = action.startsWith('h') ? /^#{1,6} / : action === 'quote' ? /^> / : /^(?:[-+*] (?:\[[ xX]\] )?|\d+\. )/
  const value = lines.map((line, index) => {
    const next = action === 'ordered' ? `${index + 1}. ` : prefix
    return (remove ? '' : next) + line.replace(marker, '')
  }).join('\n')
  if (from === to) return replace(start, end, value, Math.max(0, value.length - (end - from)), 0)
  return replace(start, end, value, 0, value.length)
}

// 回车时续写列表、任务列表、有序列表和引用；空列表项上回车则退出列表。
export function continueBlock(view) {
  const { state } = view
  const { head, from, to } = state.selection.main
  if (from !== to) return false
  const line = state.doc.lineAt(head)
  const match = /^(\s*)(?:([-+*] )(\[[ xX]\] )?|(\d+)(\. )|(>) )/.exec(line.text)
  if (!match) return false
  const [, indent, bullet, task, num, dot, quote] = match
  if (!line.text.slice(match[0].length).trim()) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: indent },
      selection: { anchor: line.from + indent.length },
    })
    return true
  }
  const insert = bullet
    ? indent + bullet + (task ? '[ ] ' : '')
    : num ? `${indent}${Number(num) + 1}${dot}` : `${indent}${quote} `
  view.dispatch({
    changes: { from: head, to: head, insert: `\n${insert}` },
    selection: { anchor: head + 1 + insert.length },
    scrollIntoView: true,
  })
  return true
}

// Tab / Shift-Tab 对选区内所有行整体加、退两个空格缩进。
export function indentLines(view, outdent = false) {
  const { state } = view
  const { from, to } = state.selection.main
  const first = state.doc.lineAt(from).number
  const last = state.doc.lineAt(to).number
  const changes = []
  let anchorShift = 0
  let headShift = 0
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n)
    if (outdent) {
      const match = /^( {1,2}|\t)/.exec(line.text)
      if (!match) continue
      changes.push({ from: line.from, to: line.from + match[0].length, insert: '' })
      anchorShift -= Math.min(match[0].length, Math.max(0, from - line.from))
      headShift -= Math.min(match[0].length, Math.max(0, to - line.from))
    } else {
      changes.push({ from: line.from, insert: '  ' })
      if (line.from <= from) anchorShift += 2
      if (line.from <= to) headShift += 2
    }
  }
  if (!changes.length) return false
  view.dispatch({ changes, selection: { anchor: from + anchorShift, head: to + headShift }, scrollIntoView: true })
  return true
}

// 知识库预览用的轻量 Markdown 解析器：只产出数据结构，由 React 渲染成节点，
// 不拼接 HTML，原始 HTML 一律按普通文本显示，避免注入。
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/
const HEADING_RE = /^ {0,3}(#{1,6})\s*(.*)$/
const HR_RE = /^ {0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/
const QUOTE_RE = /^ {0,3}> ?(.*)$/
const UL_RE = /^(\s*)([-+*])\s+(.*)$/
const OL_RE = /^(\s*)(\d{1,9})[.)]\s+(.*)$/
const SETEXT_RE = /^ {0,3}(=+|-+)\s*$/
const TABLE_DIVIDER_CELL_RE = /^:?-{3,}:?$/

function leadingWhitespace(text) {
  return /^[ \t]*/.exec(text)[0]
}

function leadingIndent(text) {
  let width = 0
  for (const ch of leadingWhitespace(text)) width += ch === '\t' ? 2 : 1
  return width
}

function splitTableRow(line) {
  let text = line.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1)
  const cells = []
  let current = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\' && text[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

function tableAlignments(line) {
  const cells = splitTableRow(line)
  if (!cells.length) return null
  const aligns = []
  for (const cell of cells) {
    if (!TABLE_DIVIDER_CELL_RE.test(cell)) return null
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null)
  }
  return aligns
}

function isTableStart(lines, index) {
  if (!lines[index].includes('|') || index + 1 >= lines.length) return null
  const header = splitTableRow(lines[index])
  const align = tableAlignments(lines[index + 1])
  if (!align || align.length !== header.length) return null
  return { header, align }
}

function isBlockStart(line) {
  return FENCE_RE.test(line)
    || HEADING_RE.test(line)
    || HR_RE.test(line)
    || QUOTE_RE.test(line)
    || UL_RE.test(line)
    || OL_RE.test(line)
}

function buildListTree(items) {
  const root = { children: [] }
  const stack = [{ depth: -1, children: root.children }]
  for (const item of items) {
    while (stack.length > 1 && item.depth <= stack[stack.length - 1].depth) stack.pop()
    stack[stack.length - 1].children.push(item)
    stack.push({ depth: item.depth, children: item.children })
  }
  return root.children
}

function parseList(lines, start) {
  const first = UL_RE.exec(lines[start]) ?? OL_RE.exec(lines[start])
  const baseIndent = leadingIndent(first[1])
  const items = []
  let i = start
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      let next = i + 1
      while (next < lines.length && !lines[next].trim()) next += 1
      const nextIsItem = next < lines.length && (UL_RE.test(lines[next]) || OL_RE.test(lines[next]))
        && leadingIndent(lines[next]) >= baseIndent
      if (nextIsItem) {
        i = next
        continue
      }
      break
    }
    const ul = UL_RE.exec(line)
    const ol = ul ? null : OL_RE.exec(line)
    if (!ul && !ol) {
      if (items.length && leadingIndent(line) > baseIndent) {
        items[items.length - 1].text += `\n${line.trim()}`
        i += 1
        continue
      }
      break
    }
    const match = ul ?? ol
    const indent = leadingIndent(match[1])
    if (indent < baseIndent) break
    let text = (ol ? ol[3] : ul[3]).replace(/\s+$/, '')
    let checked = null
    const task = /^\[([ xX])\]\s*(.*)$/.exec(text)
    if (task) {
      checked = task[1].toLowerCase() === 'x'
      text = task[2]
    }
    items.push({
      depth: Math.max(0, Math.floor((indent - baseIndent) / 2)),
      ordered: Boolean(ol),
      number: ol ? Number(ol[2]) : null,
      checked,
      text,
      children: [],
    })
    i += 1
  }
  return { block: { type: 'list', items: buildListTree(items) }, next: i }
}

function parseBlocks(lines) {
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }

    const fence = FENCE_RE.exec(line)
    if (fence) {
      const marker = fence[1]
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`)
      const body = []
      i += 1
      while (i < lines.length && !close.test(lines[i])) {
        body.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ type: 'code', lang: sanitizeLang(fence[2]), text: body.join('\n') })
      continue
    }

    const heading = HEADING_RE.exec(line)
    if (heading) {
      const text = heading[2].trim().replace(/\s+#+\s*$/, '').trim()
      blocks.push({ type: 'heading', level: heading[1].length, text, line: i })
      i += 1
      continue
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    if (QUOTE_RE.test(line)) {
      const inner = []
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        inner.push(QUOTE_RE.exec(lines[i])[1])
        i += 1
      }
      blocks.push({ type: 'quote', blocks: parseBlocks(inner) })
      continue
    }

    const table = isTableStart(lines, i)
    if (table) {
      const rows = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i])
        rows.push(table.header.map((_, index) => cells[index] ?? ''))
        i += 1
      }
      blocks.push({ type: 'table', header: table.header, align: table.align, rows })
      continue
    }

    if (UL_RE.test(line) || OL_RE.test(line)) {
      const parsed = parseList(lines, i)
      blocks.push(parsed.block)
      i = parsed.next
      continue
    }

    if (i + 1 < lines.length && SETEXT_RE.test(lines[i + 1])) {
      blocks.push({ type: 'heading', level: lines[i + 1].trim().startsWith('=') ? 1 : 2, text: line.trim(), line: i })
      i += 2
      continue
    }

    const parts = [line.trim()]
    i += 1
    while (i < lines.length) {
      const current = lines[i]
      if (!current.trim() || isBlockStart(current)) break
      if (i + 1 < lines.length && SETEXT_RE.test(lines[i + 1])) break
      parts.push(current.trim())
      i += 1
    }
    blocks.push({ type: 'paragraph', text: parts.join('\n') })
  }
  return blocks
}

export function parseKnowledgeMarkdown(source) {
  const normalized = String(source ?? '').replace(/\r\n?/g, '\n')
  return parseBlocks(normalized.split('\n'))
}

// 文档目录：取一级到三级标题，按源文顺序返回行号与标题文本。
// 行号由解析器逐行记录，编辑器据此定位光标，预览据此生成锚点。
export function knowledgeOutline(source) {
  return parseKnowledgeMarkdown(source)
    .filter(block => block.type === 'heading' && block.level <= 3)
    .map(block => ({ level: block.level, text: block.text, line: block.line }))
}

function sanitizeLang(lang) {
  return /^[A-Za-z0-9_+#.-]{1,24}$/.test(lang) ? lang : ''
}

function isWordChar(ch) {
  return Boolean(ch) && /[\p{L}\p{N}]/u.test(ch)
}

function isEscaped(input, index) {
  let count = 0
  for (let i = index - 1; i >= 0 && input[i] === '\\'; i -= 1) count += 1
  return count % 2 === 1
}

function findClosing(input, marker, from) {
  let pos = input.indexOf(marker, from)
  while (pos !== -1) {
    const prev = input[pos - 1]
    const next = input[pos + marker.length]
    const adjacent = marker.length === 1 && (input[pos + 1] === marker || prev === marker)
    let valid = !isEscaped(input, pos) && pos > from && !/\s/.test(prev) && !adjacent
    if (valid && marker[0] === '_') valid = !isWordChar(next)
    if (valid) return pos
    pos = input.indexOf(marker, pos + marker.length)
  }
  return -1
}

export function safeUrl(raw, { image = false } = {}) {
  const value = String(raw ?? '').trim()
  if (!value || /[\u0000-\u001F\u007F]/.test(value)) return null
  const probe = value.replace(/[\u0000-\u0020]/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(probe)
  if (!scheme) return value
  const allowed = image ? ['http', 'https'] : ['http', 'https', 'mailto']
  return allowed.includes(scheme[1].toLowerCase()) ? value : null
}

export function parseInline(source) {
  const input = String(source ?? '')
  const tokens = []
  let text = ''
  const flushText = () => {
    if (text) {
      tokens.push({ type: 'text', value: text })
      text = ''
    }
  }
  const pushToken = token => {
    flushText()
    tokens.push(token)
  }
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\\' && i + 1 < input.length && /[\\`*_{}\[\]()#+\-.!|~>]/.test(input[i + 1])) {
      text += input[i + 1]
      i += 2
      continue
    }
    if (ch === '\n') {
      pushToken({ type: 'break' })
      i += 1
      continue
    }
    if (ch === '`') {
      let count = 1
      while (input[i + count] === '`') count += 1
      const marker = '`'.repeat(count)
      const end = input.indexOf(marker, i + count)
      if (end !== -1) {
        let code = input.slice(i + count, end)
        if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1)
        pushToken({ type: 'code', value: code })
        i = end + count
        continue
      }
      text += marker
      i += count
      continue
    }
    if (ch === '!' && input[i + 1] === '[') {
      const image = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(input.slice(i))
      if (image) {
        const url = safeUrl(image[2], { image: true })
        if (url) pushToken({ type: 'image', alt: image[1], url })
        else text += image[1]
        i += image[0].length
        continue
      }
    }
    if (ch === '[') {
      const link = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(input.slice(i))
      if (link) {
        const url = safeUrl(link[2])
        if (url) pushToken({ type: 'link', url, title: link[3] ?? '', children: parseInline(link[1]) })
        else text += link[1]
        i += link[0].length
        continue
      }
    }
    if (input.startsWith('***', i) && input[i - 1] !== '*' && !/[\s*]/.test(input[i + 3] ?? '')) {
      const end = findClosing(input, '***', i + 3)
      if (end !== -1 && input[end - 1] !== '*' && input[end + 3] !== '*') {
        const children = parseInline(input.slice(i + 3, end))
        pushToken({ type: 'strong', children: [{ type: 'em', children }] })
        i = end + 3
        continue
      }
    }
    const pair = input.startsWith('**', i) ? '**'
      : input.startsWith('__', i) ? '__'
        : input.startsWith('~~', i) ? '~~'
          : ''
    if (pair) {
      const canOpen = pair !== '__' || !isWordChar(input[i - 1])
      if (canOpen && !/\s/.test(input[i + 2] ?? '')) {
        const end = findClosing(input, pair, i + 2)
        if (end !== -1) {
          pushToken({ type: pair === '~~' ? 'strike' : 'strong', children: parseInline(input.slice(i + 2, end)) })
          i = end + 2
          continue
        }
      }
      text += pair
      i += 2
      continue
    }
    if (ch === '*' || ch === '_') {
      const canOpen = ch !== '_' || !isWordChar(input[i - 1])
      if (canOpen && !/\s/.test(input[i + 1] ?? '')) {
        const end = findClosing(input, ch, i + 1)
        if (end !== -1) {
          pushToken({ type: 'em', children: parseInline(input.slice(i + 1, end)) })
          i = end + 1
          continue
        }
      }
      text += ch
      i += 1
      continue
    }
    text += ch
    i += 1
  }
  flushText()
  return tokens
}

export function sanitizeFileName(title, ext = '') {
  const base = String(title ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim() || '未命名文档'
  return ext ? `${base}.${ext}` : base
}

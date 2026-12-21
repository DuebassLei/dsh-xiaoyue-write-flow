// 智能粘贴：把剪贴板里的 HTML 表格 / TSV / CSV 转成 Markdown 表格。
// 纯函数、无浏览器依赖（正则解析 HTML），Node 测试与浏览器均可运行。

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function cellText(html) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' '),
  ).trim()
}

/** 从 HTML 里提取第一个 <table> 并转成 Markdown；无表格返回 null */
export function htmlTableToMarkdown(html) {
  const source = String(html ?? '')
  if (!/<table[\s>]/i.test(source)) return null
  const tableMatch = /<table[\s\S]*?<\/table>/i.exec(source)
  if (!tableMatch) return null
  const rows = []
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
  let tr
  while ((tr = trRe.exec(tableMatch[0]))) {
    const cells = []
    const cellRe = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
    let cell
    while ((cell = cellRe.exec(tr[1]))) cells.push(cellText(cell[1]))
    if (cells.some(c => c)) rows.push(cells)
  }
  if (rows.length < 2 || rows[0].length < 2) return null
  return toMarkdownTable(rows)
}

function splitCsvLine(line) {
  const cells = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { current += '"'; i += 1 }
      else if (ch === '"') inQuotes = false
      else current += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === ',') { cells.push(current); current = '' }
    else current += ch
  }
  cells.push(current)
  return cells.map(c => c.trim())
}

function toMarkdownTable(rows) {
  const width = Math.max(...rows.map(r => r.length))
  const norm = rows.map(r => [...r, ...Array(width).fill('')].slice(0, width).map(c => c.replace(/\|/g, '\\|')))
  const head = norm[0]
  const sep = Array.from({ length: width }, (_, j) =>
    norm.slice(1).every(r => /^[-+¥$€￥£]?[\d,，.]+/.test(r[j]) && /[\d]/.test(r[j])) ? '---:' : '---')
  return [
    `| ${head.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...norm.slice(1).map(r => `| ${r.join(' | ')} |`),
  ].join('\n')
}

function fromGridText(text, delimiter) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim())
  if (lines.length < 2) return null
  const rows = lines.map(line => (delimiter === ',' ? splitCsvLine(line) : line.split('\t').map(c => c.trim())))
  const width = Math.max(...rows.map(r => r.length))
  if (width < 2) return null
  if (rows.some(r => r.length < width - 1)) return null // 列数太乱，不硬转
  return toMarkdownTable(rows)
}

/**
 * 剪贴板 → Markdown 表格。优先级：HTML 表格 > TSV > CSV。
 * 已是 Markdown 表格的纯文本不重复处理。无表格场景返回 null。
 */
export function clipboardToMarkdownTable({ html = '', text = '' } = {}) {
  const plain = String(text ?? '')
  const trimmed = plain.trim()
  if (trimmed.startsWith('|') && trimmed.includes('\n')) return null
  const fromHtml = htmlTableToMarkdown(html)
  if (fromHtml) return fromHtml
  if (plain.includes('\t')) {
    const tsv = fromGridText(plain, '\t')
    if (tsv) return tsv
  }
  const lines = trimmed.split('\n').filter(line => line.trim())
  const looksCsv = lines.length >= 2
    && lines.every(line => (line.match(/,/g) ?? []).length >= 1)
    && lines.every(line => !/^[#>*-]/.test(line.trim()))
  if (looksCsv) {
    const csv = fromGridText(plain, ',')
    if (csv) return csv
  }
  return null
}

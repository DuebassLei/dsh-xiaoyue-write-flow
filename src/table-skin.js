// 公众号表格皮肤体系：<!-- table style=... --> 指令 + 6 套皮肤渲染。
// 纯函数模块：输出全部内联样式、无 class 依赖，可直接粘贴进公众号编辑器；
// 供 vendor/layout/layout.js（排版指令识别）与 client（智能粘贴预览）共用。

export const TABLE_SKIN_IDS = ['warm', 'editorial', 'atelier', 'compare', 'noir', 'ledger']

export const TABLE_SKIN_LABELS = {
  warm: '暖米色',
  editorial: '报刊风',
  atelier: '工坊双线',
  compare: '左右对比',
  noir: '墨金夜色',
  ledger: '账本数字',
}

const DIRECTIVE_RE = /^\s*<!--\s*table\b([\s\S]*?)-->\s*$/i
const ATTR_RE = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))|([a-zA-Z_][\w-]*)(?=\s|$)/g

/** 解析 `<!-- table style=warm caption=xx note=yy em=1 total -->` 指令行；非指令返回 null */
export function parseTableDirective(line) {
  const m = DIRECTIVE_RE.exec(String(line ?? ''))
  if (!m) return null
  const attrs = {}
  for (const match of m[1].trim().matchAll(ATTR_RE)) {
    if (match[5]) attrs[match[5].toLowerCase()] = true
    else if (match[1]) attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  const style = String(attrs.style ?? 'warm').toLowerCase()
  const em = Number(attrs.em)
  return {
    style: TABLE_SKIN_IDS.includes(style) ? style : 'warm',
    caption: attrs.caption ? String(attrs.caption) : '',
    note: attrs.note ? String(attrs.note) : '',
    em: Number.isInteger(em) && em > 0 ? em - 1 : -1,
    total: attrs.total === true || attrs.total === 'true',
  }
}

/** 从表格首行往上找紧邻的指令行（最多隔 2 个空行）；找不到返回 null */
export function tableDirectiveAbove(lines, tableStartIndex, { maxBlank = 2 } = {}) {
  let blanks = 0
  for (let j = tableStartIndex - 1; j >= 0; j -= 1) {
    const trimmed = String(lines[j] ?? '').trim()
    if (!trimmed) {
      blanks += 1
      if (blanks > maxBlank) return null
      continue
    }
    return parseTableDirective(trimmed)
  }
  return null
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 表格单元格内的轻量行内 Markdown：`code`、**粗**、*斜*、[链接](url) */
function inlineMd(text, linkColor = '#2952B6') {
  let out = esc(text)
  out = out.replace(/`([^`]+)`/g, (_, code) => `<code style="padding:1px 5px;border-radius:4px;background:rgba(15,23,42,0.06);font-family:Menlo,Consolas,monospace;font-size:0.92em;">${code}</code>`)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong style="font-weight:700;">$1</strong>')
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => `<a href="${href}" style="color:${linkColor};text-decoration:none;border-bottom:1px solid currentColor;">${label}</a>`)
  return out
}

const NUMERIC_RE = /^[-+¥$€￥£]?[\d,，.]+(?:%|万|亿|元|条|人|次|天|分|秒|pt|px|kg|km)?$/i

function isNumericCell(text) {
  return NUMERIC_RE.test(String(text ?? '').trim())
}

function alignOf(colIndex, align) {
  const a = String(align?.[colIndex] ?? '').toLowerCase()
  if (a.includes('center')) return 'center'
  if (a.includes('right')) return 'right'
  return 'left'
}

function thHtml(cells, { align, headStyle, emCol, emHeadStyle }) {
  return '<tr>' + cells.map((cell, j) => {
    const base = `padding:11px 13px;font-weight:700;text-align:${alignOf(j, align)};${headStyle}`
    const extra = j === emCol ? emHeadStyle : ''
    return `<th style="${base}${extra}">${inlineMd(cell)}</th>`
  }).join('') + '</tr>'
}

function tdHtml(row, { align, cellStyle, firstColStyle, emCol, emCellStyle, isTotal, totalBorderStyle, numericRight }) {
  return '<tr>' + row.map((cell, j) => {
    let style = `padding:11px 13px;text-align:${alignOf(j, align)};${cellStyle}`
    if (j === emCol) style += emCellStyle
    if (j === 0 && firstColStyle) style += firstColStyle
    if (isTotal) style += totalBorderStyle
    if (isTotal) style += 'font-weight:700;'
    if (numericRight && isNumericCell(cell) && j > 0) style += 'font-family:Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;'
    return `<td style="${style}">${inlineMd(cell)}</td>`
  }).join('') + '</tr>'
}

function captionHtml(text, color, size = '15px') {
  if (!text) return ''
  return `<p style="text-align:center;font-weight:700;font-size:${size};color:${color};margin:0 0 10px;line-height:1.6;">${inlineMd(text)}</p>`
}

function noteHtml(text, color) {
  if (!text) return ''
  return `<p style="font-size:12px;color:${color};margin:10px 0 0;line-height:1.6;">${inlineMd(text)}</p>`
}

function totalRowStyle(borderTop) {
  return `border-top:2px solid ${borderTop};`
}

const SKINS = {
  warm: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `background:#F6E7D3;color:#8C4A21;font-size:13.5px;letter-spacing:0.5px;`
    const cellStyle = `color:#43301F;border-top:1px solid #F0E3CF;font-size:14px;line-height:1.75;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle: cellStyle + (i % 2 === 1 && !(totalRow && i === body.length - 1) ? 'background:#FBF4E8;' : ''),
      emCol, emCellStyle: 'color:#B45309;font-weight:700;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#D9A05B'),
    })).join('')
    return `<section style="margin:24px 0;">`
      + captionHtml(caption, '#8C4A21')
      + `<section style="border:1px solid #EAD9C2;border-radius:12px;overflow:hidden;background:#FFFDF8;"><section style="overflow-x:auto;">`
      + `<table style="width:100%;border-collapse:collapse;"><thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'background:#EFD6B4;' })}</thead><tbody>${rows}</tbody></table>`
      + `</section></section>${noteHtml(note, '#A1836B')}</section>`
  },

  editorial: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `color:#111111;font-size:12.5px;letter-spacing:2px;border-bottom:1px solid #111111;`
    const cellStyle = `color:#26251F;border-bottom:1px solid #DDDCD6;font-size:14px;line-height:1.8;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle, firstColStyle: 'font-weight:600;',
      emCol, emCellStyle: 'color:#8C1D18;font-weight:700;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#111111'),
    })).join('')
    return `<section style="margin:26px 0;border-top:2px solid #111111;border-bottom:2px solid #111111;padding:6px 0 10px;">`
      + captionHtml(caption, '#111111')
      + `<section style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;background:#FFFFFF;">`
      + `<thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'color:#8C1D18;' })}</thead><tbody>${rows}</tbody></table></section>`
      + noteHtml(note, '#8A877E') + `</section>`
  },

  atelier: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `background:#F5EFE4;color:#5B4327;font-size:13.5px;letter-spacing:1px;border-bottom:1px solid #D9C8A9;`
    const cellStyle = `color:#3A3229;border-top:1px solid #E7DCC8;font-size:14px;line-height:1.8;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle, firstColStyle: 'font-weight:700;',
      emCol, emCellStyle: 'color:#8A5A2B;font-weight:700;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#B08D57'),
    })).join('')
    return `<section style="margin:26px 0;">`
      + captionHtml(caption, '#5B4327')
      + `<section style="border:3px double #B08D57;border-radius:4px;background:#FDFBF6;"><section style="overflow-x:auto;">`
      + `<table style="width:100%;border-collapse:collapse;"><thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'background:#EDE0C8;' })}</thead><tbody>${rows}</tbody></table>`
      + `</section></section>${noteHtml(note, '#9A8A72')}</section>`
  },

  compare: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `background:#EEF2F7;color:#1E3A5F;font-size:13.5px;border-bottom:2px solid #1E3A5F;`
    const cellStyle = `color:#333B47;border-top:1px solid #E3E9F0;font-size:14px;line-height:1.75;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle: cellStyle + (i % 2 === 1 && !(totalRow && i === body.length - 1) ? 'background:#F7FAFD;' : ''),
      firstColStyle: 'background:#EEF2F7;font-weight:700;color:#1E3A5F;',
      emCol, emCellStyle: 'color:#0C7D6C;font-weight:700;background:#EFF8F5;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#1E3A5F'),
    })).join('')
    return `<section style="margin:24px 0;">`
      + captionHtml(caption, '#1E3A5F')
      + `<section style="border:1px solid #D8E0EA;border-radius:10px;overflow:hidden;background:#FFFFFF;"><section style="overflow-x:auto;">`
      + `<table style="width:100%;border-collapse:collapse;"><thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'background:#DCE8E4;color:#0C7D6C;' })}</thead><tbody>${rows}</tbody></table>`
      + `</section></section>${noteHtml(note, '#7C8A9B')}</section>`
  },

  noir: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `background:#1E1B18;color:#C9A96A;font-size:12.5px;letter-spacing:1.5px;border-bottom:1px solid #2E2A25;`
    const cellStyle = `color:#E8E3DB;border-top:1px solid #272420;font-size:14px;line-height:1.75;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle, firstColStyle: 'font-weight:700;color:#FFFFFF;',
      emCol, emCellStyle: 'color:#E29876;font-weight:700;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#C9A96A'),
    })).join('')
    return `<section style="margin:26px 0;">`
      + captionHtml(caption, '#C9A96A')
      + `<section style="border:1px solid #2E2A25;border-radius:4px;overflow:hidden;background:#161412;"><section style="overflow-x:auto;">`
      + `<table style="width:100%;border-collapse:collapse;"><thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'background:#2A2622;' })}</thead><tbody>${rows}</tbody></table>`
      + `</section></section>${noteHtml(note, '#8A8378')}</section>`
  },

  ledger: ({ head, body, emCol, totalRow, align, caption, note }) => {
    const headStyle = `background:#14231C;color:#D8E8DE;font-size:13px;letter-spacing:1px;`
    const cellStyle = `color:#26332B;border-bottom:1px solid #E4EBE6;font-size:13.5px;line-height:1.8;`
    const rows = body.map((row, i) => tdHtml(row, {
      align, cellStyle, firstColStyle: 'font-weight:700;color:#14231C;',
      emCol, emCellStyle: 'color:#0C7D6C;font-weight:700;',
      isTotal: totalRow && i === body.length - 1,
      totalBorderStyle: totalRowStyle('#0C7D6C'),
      numericRight: true,
    })).join('')
    return `<section style="margin:24px 0;">`
      + captionHtml(caption, '#14231C')
      + `<section style="border:1px solid #CBD9D1;border-top:3px solid #14231C;background:#FFFFFF;"><section style="overflow-x:auto;">`
      + `<table style="width:100%;border-collapse:collapse;"><thead>${thHtml(head, { align, headStyle, emCol, emHeadStyle: 'background:#1C3328;' })}</thead><tbody>${rows}</tbody></table>`
      + `</section></section>${noteHtml(note, '#6E8577')}</section>`
  },
}

/**
 * 渲染带皮肤的公众号表格。
 * rows: string[][]（首行为表头，分隔行由调用方剔除）；directive: parseTableDirective 的结果。
 */
export function renderTableSkin(rows, directive, opts = {}) {
  const dir = directive ?? {}
  const style = TABLE_SKIN_IDS.includes(dir.style) ? dir.style : 'warm'
  const head = (rows?.[0] ?? []).map(cell => String(cell ?? ''))
  if (!head.length) return ''
  const body = (rows ?? []).slice(1).map(row => {
    const r = Array.isArray(row) ? row.map(cell => String(cell ?? '')) : [String(row ?? '')]
    return [...r, ...Array(head.length).fill('')].slice(0, head.length)
  })
  return SKINS[style]({
    head, body,
    emCol: Number.isInteger(dir.em) && dir.em >= 0 && dir.em < head.length ? dir.em : -1,
    totalRow: Boolean(dir.total) && body.length > 0,
    align: opts.align,
    caption: dir.caption ?? '',
    note: dir.note ?? '',
  })
}

// 单篇文档导出：把 Markdown 渲染成静态打印 HTML，借助浏览器“另存为 PDF”。
import { parseInline, parseKnowledgeMarkdown } from './knowledge-markdown.js'
import { apiUrl } from './runtime.js'

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
}

function renderInline(tokens, options) {
  return tokens.map(token => {
    switch (token.type) {
      case 'text':
        return escapeHtml(token.value)
      case 'break':
        return '<br>'
      case 'code':
        return `<code>${escapeHtml(token.value)}</code>`
      case 'strong':
        return `<strong>${renderInline(token.children, options)}</strong>`
      case 'em':
        return `<em>${renderInline(token.children, options)}</em>`
      case 'strike':
        return `<del>${renderInline(token.children, options)}</del>`
      case 'link':
        return `<a href="${escapeHtml(token.url)}" title="${escapeHtml(token.title || '')}">${renderInline(token.children, options)}</a>`
      case 'image':
        return `<img src="${escapeHtml(options.resolveUrl(token.url))}" alt="${escapeHtml(token.alt)}">`
      default:
        return ''
    }
  }).join('')
}

function renderList(items, options) {
  if (!items.length) return ''
  const groups = []
  for (const item of items) {
    const last = groups[groups.length - 1]
    if (last && last.ordered === item.ordered) last.items.push(item)
    else groups.push({ ordered: item.ordered, items: [item] })
  }
  return groups.map(group => {
    const tag = group.ordered ? 'ol' : 'ul'
    const start = group.ordered ? (group.items[0].number ?? 1) : null
    const startAttr = group.ordered && start !== 1 ? ` start="${start}"` : ''
    const listClass = group.ordered ? ' class="md-ol"' : ' class="md-ul"'
    const body = group.items.map(item => {
      const box = item.checked === null ? '' : item.checked ? '☑ ' : '☐ '
      const children = item.children.length ? renderList(item.children, options) : ''
      return `<li>${box}${renderInline(parseInline(item.text), options)}${children}</li>`
    }).join('')
    return `<${tag}${startAttr}${listClass}>${body}</${tag}>`
  }).join('')
}

function renderBlock(block, options) {
  switch (block.type) {
    case 'heading':
      return `<h${block.level}>${renderInline(parseInline(block.text), options)}</h${block.level}>`
    case 'paragraph':
      return `<p>${renderInline(parseInline(block.text), options)}</p>`
    case 'code': {
      const cls = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : ''
      return `<pre><code${cls}>${escapeHtml(block.text)}</code></pre>`
    }
    case 'quote':
      return `<blockquote>${block.blocks.map(child => renderBlock(child, options)).join('')}</blockquote>`
    case 'list':
      return renderList(block.items, options)
    case 'table': {
      const alignStyle = align => align ? ` style="text-align:${align}"` : ''
      const head = block.header.map((cell, index) => `<th${alignStyle(block.align[index])}>${renderInline(parseInline(cell), options)}</th>`).join('')
      const rows = block.rows.map(row => `<tr>${row.map((cell, index) => `<td${alignStyle(block.align[index])}>${renderInline(parseInline(cell), options)}</td>`).join('')}</tr>`).join('')
      return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`
    }
    case 'hr':
      return '<hr>'
    default:
      return ''
  }
}

export function renderMarkdownHtml(source, { resolveUrl = url => url } = {}) {
  const blocks = parseKnowledgeMarkdown(source)
  const options = { resolveUrl }
  return blocks.map(block => renderBlock(block, options)).join('\n')
}

const PRINT_STYLES = `
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  color: #1f2738;
  font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.75;
  overflow-wrap: anywhere;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 { margin: 1.25em 0 .55em; font-weight: 700; line-height: 1.4; break-after: avoid; }
h1 { font-size: 24px; padding-bottom: 8px; border-bottom: 1px solid #d8deea; }
h2 { font-size: 19px; }
h3 { font-size: 16.5px; }
h4 { font-size: 15px; }
h5 { font-size: 14px; }
h6 { font-size: 13px; color: #505c73; }
p { margin: .7em 0; }
a { color: #494bb5; text-decoration: underline; }
del { color: #6b7589; }
code { padding: .12em .36em; border-radius: 4px; background: #f1f3f8; font: .9em/1.6 ui-monospace, SFMono-Regular, Consolas, monospace; }
pre { margin: .9em 0; padding: 12px 14px; border: 1px solid #d8deea; border-radius: 8px; background: #f7f8fc; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre code { padding: 0; background: transparent; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; }
blockquote { margin: .9em 0; padding: 2px 0 2px 14px; border-left: 3px solid #c9d0de; color: #505c73; }
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
ul, ol { margin: .7em 0; padding-left: 1.7em; }
ul { list-style: disc; }
ol { list-style: decimal; }
li { margin: .25em 0; }
li > ul, li > ol { margin: .25em 0; }
hr { margin: 1.5em 0; border: 0; border-top: 1px solid #d8deea; }
img { display: block; max-width: 100%; height: auto; margin: .8em 0; border-radius: 6px; break-inside: avoid; }
table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 1.6; margin: .9em 0; break-inside: auto; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { padding: 7px 9px; border: 1px solid #d8deea; text-align: left; vertical-align: top; }
th { background: #f1f4f9; font-weight: 600; }
`

export function buildPrintableHtml({ title, markdown, resolveUrl = url => url }) {
  const safeTitle = escapeHtml(String(title ?? '').trim() || '未命名文档')
  const body = renderMarkdownHtml(markdown, { resolveUrl })
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>${PRINT_STYLES}</style>
</head>
<body>
${body}
</body>
</html>`
}

// 浏览器端用隐藏 iframe 装载打印 HTML，等图片加载完成后唤起系统打印对话框，用户选择“另存为 PDF”。
export function openPrintDocument({ title, markdown }) {
  if (typeof document === 'undefined') return Promise.resolve(false)
  return new Promise(resolve => {
    const iframe = document.createElement('iframe')
    iframe.setAttribute('aria-hidden', 'true')
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none;z-index:-1;'
    document.body.appendChild(iframe)
    const frameDoc = iframe.contentDocument
    const frameWin = iframe.contentWindow
    if (!frameDoc || !frameWin) {
      iframe.remove()
      resolve(false)
      return
    }
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      frameWin.removeEventListener('afterprint', cleanup)
      iframe.remove()
      resolve(true)
    }
    frameWin.addEventListener('afterprint', cleanup)
    const html = buildPrintableHtml({
      title,
      markdown,
      resolveUrl: url => {
        try {
          return new URL(apiUrl(url), window.location.href).href
        } catch {
          return apiUrl(url)
        }
      },
    })
    frameDoc.open()
    frameDoc.write(html)
    frameDoc.close()
    const images = Array.from(frameDoc.images ?? [])
    const waits = images.map(img => {
      if (img.complete) return Promise.resolve()
      return new Promise(done => {
        img.addEventListener('load', done, { once: true })
        img.addEventListener('error', done, { once: true })
        setTimeout(done, 2500)
      })
    })
    Promise.all(waits).then(() => {
      setTimeout(() => {
        if (cleaned) return
        frameWin.focus()
        frameWin.print()
        // 某些环境不触发 afterprint，超时后兜底清理。
        setTimeout(cleanup, 60000)
      }, 60)
    })
  })
}

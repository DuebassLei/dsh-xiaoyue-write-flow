import React from 'react'
import { Check, Copy } from 'lucide-react'
import { parseInline, parseKnowledgeMarkdown } from './knowledge-markdown.js'
import { highlightCode } from './knowledge-highlight.js'
import { buildOutlineTree, visibleOutlineRows } from './knowledge-outline.js'
import { apiUrl } from './runtime.js'
import { copyText } from './state.js'

function renderInline(tokens, keyPrefix) {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`
    switch (token.type) {
      case 'text':
        return token.value
      case 'break':
        return <br key={key} />
      case 'code':
        return <code key={key}>{token.value}</code>
      case 'strong':
        return <strong key={key}>{renderInline(token.children, key)}</strong>
      case 'em':
        return <em key={key}>{renderInline(token.children, key)}</em>
      case 'strike':
        return <del key={key}>{renderInline(token.children, key)}</del>
      case 'link':
        return <a key={key} href={token.url} title={token.title || undefined} target="_blank" rel="noreferrer noopener">{renderInline(token.children, key)}</a>
      case 'image':
        return <img key={key} src={apiUrl(token.url)} alt={token.alt} loading="lazy" />
      default:
        return null
    }
  })
}

function alignStyle(align) {
  return align ? { textAlign: align } : undefined
}

// 预览态代码块：右上角复制按钮，点击后短暂显示「已复制」反馈。
function CodeBlock({ text, lang }) {
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef(null)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  const tokens = React.useMemo(() => highlightCode(text, lang), [text, lang])
  const copy = () => {
    void copyText(text, '代码已复制')
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1600)
  }
  return <div className="kb-code-block">
    <pre data-lang={lang || undefined}>
      <code className={lang ? `language-${lang}` : undefined}>
        {tokens.map((token, index) => token.type === 'plain'
          ? token.value
          : <span key={index} className={`kb-tok-${token.type}`}>{token.value}</span>)}
      </code>
    </pre>
    <button type="button" className="kb-code-copy" title="复制代码" aria-label="复制代码"
      aria-pressed={copied} onClick={copy}>
      {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  </div>
}

function renderListItems(items, key) {
  if (!items.length) return null
  const groups = []
  for (const item of items) {
    const last = groups[groups.length - 1]
    if (last && last.ordered === item.ordered) last.items.push(item)
    else groups.push({ ordered: item.ordered, items: [item] })
  }
  return groups.map((group, groupIndex) => {
    const Tag = group.ordered ? 'ol' : 'ul'
    const start = group.ordered ? (group.items[0].number ?? 1) : undefined
    return <Tag key={`${key}-${groupIndex}`} start={group.ordered && start !== 1 ? start : undefined}>
      {group.items.map((item, itemIndex) => {
        const itemKey = `${key}-${groupIndex}-${itemIndex}`
        return <li key={itemKey}>
          {item.checked === null ? null : <input type="checkbox" className="ws-knowledge-task" checked={item.checked} readOnly disabled />}
          {renderInline(parseInline(item.text), itemKey)}
          {item.children.length ? renderListItems(item.children, `${itemKey}-sub`) : null}
        </li>
      })}
    </Tag>
  })
}

function renderBlock(block, key) {
  switch (block.type) {
    case 'heading':
      return React.createElement(`h${block.level}`, { key }, renderInline(parseInline(block.text), key))
    case 'paragraph':
      return <p key={key}>{renderInline(parseInline(block.text), key)}</p>
    case 'code':
      // 零依赖词法高亮：把代码切成带类型的片段，拼回后与原文本逐字符一致。
      return <CodeBlock key={key} text={block.text} lang={block.lang} />
    case 'quote':
      return <blockquote key={key}>
        {block.blocks.map((child, index) => renderBlock(child, `${key}-${index}`))}
      </blockquote>
    case 'list':
      return <React.Fragment key={key}>{renderListItems(block.items, key)}</React.Fragment>
    case 'table':
      return <div key={key} className="ws-knowledge-table-wrap">
        <table>
          <thead>
            <tr>
              {block.header.map((cell, index) => <th key={index} style={alignStyle(block.align[index])}>{renderInline(parseInline(cell), `${key}-h-${index}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => <tr key={rowIndex}>
              {row.map((cell, cellIndex) => <td key={cellIndex} style={alignStyle(block.align[cellIndex])}>{renderInline(parseInline(cell), `${key}-${rowIndex}-${cellIndex}`)}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
    case 'hr':
      return <hr key={key} />
    default:
      return null
  }
}

export function KnowledgeMarkdown({ source, showToc = true }) {
  const blocks = React.useMemo(() => parseKnowledgeMarkdown(source), [source])
  // 预览正文里所有标题（一到六级）按出现顺序编号生成锚点；目录取其中一到三级。
  const anchors = React.useMemo(() => {
    const list = []
    for (const block of blocks) {
      if (block.type !== 'heading') continue
      list.push({ line: block.line, level: block.level, text: block.text, id: `kb-heading-${list.length}` })
    }
    return list
  }, [blocks])
  const toc = React.useMemo(() => anchors.filter(entry => entry.level <= 3), [anchors])
  const anchorByLine = React.useMemo(() => new Map(anchors.map(entry => [entry.line, entry])), [anchors])
  // 预览目录按标题层级组树，支持逐级折叠展开。
  const [collapsed, setCollapsed] = React.useState(() => new Set())
  const tocTree = React.useMemo(() => buildOutlineTree(toc, entry => entry.id), [toc])
  const tocRows = React.useMemo(() => visibleOutlineRows(tocTree, collapsed), [tocTree, collapsed])
  const toggleToc = key => setCollapsed(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  if (!blocks.length) {
    return <div className="ws-knowledge-preview is-empty" aria-label="Markdown 预览">
      <p className="ws-muted">还没有正文，切回编辑开始写。</p>
    </div>
  }
  function scrollTo(id) {
    const target = document.getElementById(id)
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return <div className="ws-knowledge-preview" aria-label="Markdown 预览">
    <div className="kb-preview-body">
      {blocks.map((block, index) => {
        if (block.type !== 'heading') return renderBlock(block, `block-${index}`)
        const anchor = anchorByLine.get(block.line)
        return React.createElement(`h${block.level}`, { key: `block-${index}`, id: anchor?.id },
          renderInline(parseInline(block.text), `block-${index}`))
      })}
    </div>
    {showToc && toc.length > 1 && <nav className="kb-toc" aria-label="文档目录">
      <h2>目录</h2>
      <ul>
        {tocRows.map(({ node, depth, hasChildren, open }) => <li key={node.key} className="kb-toc-row" style={{ paddingLeft: depth * 14 }}>
          {hasChildren
            ? <button type="button" className="kb-toc-toggle" aria-expanded={open} aria-label={open ? '折叠子目录' : '展开子目录'} onClick={() => toggleToc(node.key)}>{open ? '▾' : '▸'}</button>
            : <span className="kb-toc-spacer" aria-hidden="true" />}
          <button type="button" className={`kb-toc-link kb-toc-l${node.level}`} onClick={() => scrollTo(node.id)}>
            {node.text || `（第 ${node.line + 1} 行）`}
          </button>
        </li>)}
      </ul>
    </nav>}
  </div>
}

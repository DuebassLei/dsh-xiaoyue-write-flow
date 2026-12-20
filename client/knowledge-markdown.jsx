import React from 'react'
import { parseInline, parseKnowledgeMarkdown } from './knowledge-markdown.js'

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
        return <img key={key} src={token.url} alt={token.alt} loading="lazy" />
      default:
        return null
    }
  })
}

function alignStyle(align) {
  return align ? { textAlign: align } : undefined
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
      return <pre key={key} data-lang={block.lang || undefined}>
        <code className={block.lang ? `language-${block.lang}` : undefined}>{block.text}</code>
      </pre>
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

export function KnowledgeMarkdown({ source }) {
  const blocks = React.useMemo(() => parseKnowledgeMarkdown(source), [source])
  if (!blocks.length) {
    return <div className="ws-knowledge-preview is-empty" aria-label="Markdown 预览">
      <p className="ws-muted">还没有正文，切回编辑开始写。</p>
    </div>
  }
  return <div className="ws-knowledge-preview" aria-label="Markdown 预览">
    {blocks.map((block, index) => renderBlock(block, `block-${index}`))}
  </div>
}

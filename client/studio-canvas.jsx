import React from 'react'

// 分镜列表容器：保留卡片编辑、排序和逐页聚焦，不提供自由画布交互。
export function StudioBoardCanvas({ cards, onFocusCard, label, renderCard, focusRequest }) {
  const nodes = React.useRef(new Map())
  React.useEffect(() => {
    if (!focusRequest) return
    const node = nodes.current.get(focusRequest.key)
    node?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    node?.focus?.({ preventScroll: true })
  }, [focusRequest])
  return (
    <div className="ws-studio-board-list" aria-label={label || '分镜列表'}>
      {cards.map((card, index) => (
        <article
          key={card.key}
          ref={node => { if (node) nodes.current.set(card.key, node); else nodes.current.delete(card.key) }}
          tabIndex={-1}
          className="ws-studio-canvas-card"
          onClick={() => onFocusCard?.(card.key)}
        >
          <div className="ws-studio-canvas-card-head">
            <span className="ws-studio-canvas-card-no">{String(index + 1).padStart(2, '0')}</span>
            <span className="ws-studio-canvas-card-title">{card.title || '未命名'}</span>
          </div>
          <div className="ws-studio-canvas-card-body">{renderCard(card, index)}</div>
        </article>
      ))}
    </div>
  )
}

import React from 'react'
import { duplicateOutlinePage, moveOutlinePage, validateOutlineBeforeConfirm } from './newspic-outline-model.js'

export function NewspicOutlineEditor({
  outline,
  availableAssetIds = null,
  onChange,
  onConfirm,
  onUndo,
  canUndo = false,
  confirmLabel = '确认并开始设计',
}) {
  const [expandedIntents, setExpandedIntents] = React.useState({})
  const [moveError, setMoveError] = React.useState('')
  const pages = outline?.pages ?? []
  const check = React.useMemo(
    () => validateOutlineBeforeConfirm(outline, { availableAssetIds }),
    [outline, availableAssetIds],
  )

  const updatePage = (idx, patch) => {
    const nextPages = pages.map((p, i) => (i === idx ? { ...p, ...patch } : p))
    onChange?.({ ...outline, pages: nextPages })
  }

  const handleMove = (from, to) => {
    setMoveError('')
    try {
      const nextPages = moveOutlinePage(pages, from, to)
      onChange?.({ ...outline, pages: nextPages })
    } catch (err) {
      setMoveError(err.message)
    }
  }

  return (
    <section className="ws-newspic-outline" aria-label="大纲编辑器">
      <header className="ws-newspic-outline-head">
        <div>
          <h2>{outline?.title || '未命名大纲'}</h2>
          <p className="ws-muted ws-small">共 {pages.length} 页 · 确认后将严格按以下文字与绑定素材进入视觉设计</p>
        </div>
        <div className="ws-newspic-outline-acts">
          {canUndo ? <button type="button" className="ws-btn" onClick={onUndo}>撤销上次修改</button> : null}
          <button
            type="button"
            className="ws-btn is-primary"
            disabled={!check.ok}
            onClick={() => onConfirm?.(outline)}
          >
            {confirmLabel}
          </button>
        </div>
      </header>

      {moveError ? <p className="ws-warn" role="alert">{moveError}</p> : null}
      {!check.ok ? (
        <ul className="ws-warn" role="alert">
          {check.errors.map((err, i) => <li key={i}>{err}</li>)}
        </ul>
      ) : null}

      <div className="ws-newspic-outline-pages">
        {pages.map((page, idx) => {
          const intentOpen = Boolean(expandedIntents[page.id])
          return (
            <article key={page.id} className={`ws-newspic-outline-card${page.locked ? ' is-locked' : ''}`}>
              <div className="ws-newspic-outline-card-head">
                <strong>第 {idx + 1} 页 · {page.kind}</strong>
                <div>
                  <button type="button" className="ws-btn is-ghost" disabled={idx === 0} onClick={() => handleMove(idx, idx - 1)}>上移</button>
                  <button type="button" className="ws-btn is-ghost" disabled={idx === pages.length - 1} onClick={() => handleMove(idx, idx + 1)}>下移</button>
                  <button
                    type="button"
                    className="ws-btn is-ghost"
                    onClick={() => onChange?.({ ...outline, pages: duplicateOutlinePage(pages, idx) })}
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-ghost"
                    aria-pressed={Boolean(page.locked)}
                    onClick={() => updatePage(idx, { locked: !page.locked })}
                  >
                    {page.locked ? '已锁定' : '锁定'}
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={page.heading || ''}
                disabled={Boolean(page.locked)}
                onChange={e => updatePage(idx, { heading: e.target.value })}
                aria-label={`第 ${idx + 1} 页标题`}
              />
              <textarea
                rows={4}
                value={page.body || ''}
                disabled={Boolean(page.locked)}
                onChange={e => updatePage(idx, { body: e.target.value })}
                aria-label={`第 ${idx + 1} 页完整正文`}
              />
              <button
                type="button"
                className="ws-btn is-ghost"
                aria-expanded={intentOpen}
                onClick={() => setExpandedIntents(prev => ({ ...prev, [page.id]: !intentOpen }))}
              >
                {intentOpen ? '收起设计意图' : '展开设计意图'}
              </button>
              {intentOpen ? (
                <textarea
                  rows={2}
                  value={page.designIntent || ''}
                  disabled={Boolean(page.locked)}
                  onChange={e => updatePage(idx, { designIntent: e.target.value })}
                  aria-label={`第 ${idx + 1} 页设计意图`}
                />
              ) : null}
            </article>
          )
        })}
      </div>
    </section>
  )
}

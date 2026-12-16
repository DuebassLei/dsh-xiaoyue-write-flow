import React from 'react'
import { createPortal } from 'react-dom'
import { DialogIcon } from './model-dialog.jsx'
import { scrollBehavior } from './motion.jsx'
import { buildCompatModelCatalog, highlightModelText } from './settings-dialog-model.js'

function HighlightText({ text, tokens }) {
  const parts = highlightModelText(text, tokens)
  if (parts.length === 1 && !parts[0].hit) return text
  return parts.map((part, idx) => (
    part.hit
      ? <mark key={idx} className="ws-cm-hit">{part.text}</mark>
      : <React.Fragment key={idx}>{part.text}</React.Fragment>
  ))
}

function ChevronIcon({ size = 12 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 4.5L6 8l3.5-3.5" />
    </svg>
  )
}

export function CompatModelPicker({
  id = 'ws-st-compat-model',
  value,
  models = [],
  running = false,
  canPull = false,
  disabled = false,
  open = false,
  onOpenChange,
  onChange,
  onPull,
}) {
  const [scope, setScope] = React.useState('auto')
  const [vendor, setVendor] = React.useState('all')
  const [filterActive, setFilterActive] = React.useState(false)
  const [activeId, setActiveId] = React.useState(null)
  const [pos, setPos] = React.useState(null)
  const [vendorFade, setVendorFade] = React.useState({ left: false, right: false })

  const anchorRef = React.useRef(null)
  const inputRef = React.useRef(null)
  const popRef = React.useRef(null)
  const listRef = React.useRef(null)
  const vendorsRef = React.useRef(null)

  const hasModels = models.length > 0
  const isOpen = Boolean(open && hasModels && !disabled)
  const effectiveQuery = filterActive ? value : ''

  const catalog = React.useMemo(
    () => buildCompatModelCatalog(models, {
      query: effectiveQuery,
      scope,
      vendor,
      selectedValue: value,
    }),
    [models, effectiveQuery, scope, vendor, value],
  )

  const setOpen = React.useCallback(next => {
    onOpenChange?.(Boolean(next))
  }, [onOpenChange])

  const closePopover = React.useCallback(() => {
    setFilterActive(false)
    setOpen(false)
  }, [setOpen])

  const selectModel = React.useCallback(nextId => {
    onChange(nextId)
    setFilterActive(false)
    setOpen(false)
    inputRef.current?.focus({ preventScroll: true })
  }, [onChange, setOpen])

  // 当模型列表重新拉取完成时，重置筛选状态到最优默认视图
  React.useEffect(() => {
    if (!hasModels) {
      setScope('auto')
      setVendor('all')
      setFilterActive(false)
    }
  }, [hasModels])

  // 打开时保持高亮项合法，优先落到当前已选模型或首项
  React.useEffect(() => {
    if (!isOpen) return
    const items = catalog.flatItems
    if (!items.length) {
      setActiveId(null)
      return
    }
    setActiveId(prev => {
      if (prev && items.some(item => item.id === prev)) return prev
      const current = items.find(item => item.isSelected)
      return current ? current.id : items[0].id
    })
  }, [isOpen, catalog.flatItems])

  // 刚展开时把当前选中的模型滚动到视野内
  React.useEffect(() => {
    if (!isOpen) return
    const raf = requestAnimationFrame(() => {
      const root = listRef.current
      if (!root) return
      const selectedEl = root.querySelector('[aria-selected="true"]')
      selectedEl?.scrollIntoView({ block: 'nearest', behavior: 'auto' })
    })
    return () => cancelAnimationFrame(raf)
  }, [isOpen])

  const scrollItemIntoView = React.useCallback(targetId => {
    const root = listRef.current
    if (!root || !targetId) return
    const el = [...root.querySelectorAll('[data-cm-id]')].find(node => node.dataset.cmId === targetId)
    el?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
  }, [])

  // 计算浮层锚点位置：自动翻转（下方空间不足时向上展开），始终安全留在视口内
  const updatePosition = React.useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(540, Math.max(rect.width, 380), vw - 24)
    const left = Math.max(12, Math.min(rect.left, vw - width - 12))
    const spaceBelow = vh - rect.bottom - 14
    const spaceAbove = rect.top - 14
    const placement = (spaceBelow >= 280 || spaceBelow >= spaceAbove) ? 'bottom' : 'top'
    const avail = placement === 'bottom' ? spaceBelow : spaceAbove
    const maxHeight = Math.max(180, Math.min(408, avail - 6))
    setPos({
      left: Math.round(left),
      width: Math.round(width),
      maxHeight: Math.round(maxHeight),
      placement,
      top: placement === 'bottom' ? Math.round(rect.bottom + 7) : undefined,
      bottom: placement === 'top' ? Math.round(vh - rect.top + 7) : undefined,
    })
  }, [])

  React.useLayoutEffect(() => {
    if (!isOpen) {
      setPos(null)
      return undefined
    }
    updatePosition()
    const onScroll = event => {
      if (popRef.current && event.target instanceof Node && popRef.current.contains(event.target)) return
      updatePosition()
    }
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', onScroll, true)
    const ro = typeof ResizeObserver === 'function' && anchorRef.current
      ? new ResizeObserver(updatePosition)
      : null
    if (ro && anchorRef.current) ro.observe(anchorRef.current)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', onScroll, true)
      ro?.disconnect()
    }
  }, [isOpen, updatePosition])

  const syncVendorFade = React.useCallback(() => {
    const el = vendorsRef.current
    if (!el) {
      setVendorFade({ left: false, right: false })
      return
    }
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setVendorFade(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  React.useEffect(() => {
    if (!isOpen || catalog.vendors.length < 2) return undefined
    const raf = requestAnimationFrame(syncVendorFade)
    window.addEventListener('resize', syncVendorFade)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', syncVendorFade)
    }
  }, [isOpen, catalog.vendors.length, catalog.effectiveScope, pos?.width, syncVendorFade])

  // 点击浮层与输入区外部时收起
  React.useEffect(() => {
    if (!isOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (anchorRef.current?.contains(target) || popRef.current?.contains(target)) return
      closePopover()
    }
    window.addEventListener('mousedown', onPointerDown, true)
    return () => window.removeEventListener('mousedown', onPointerDown, true)
  }, [isOpen, closePopover])

  const handleInputChange = event => {
    onChange(event.target.value)
    if (hasModels) {
      setFilterActive(true)
      if (!open) setOpen(true)
    }
  }

  const handleInputKeyDown = event => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown') {
      if (!hasModels) return
      event.preventDefault()
      if (!isOpen) {
        setFilterActive(false)
        setOpen(true)
        return
      }
      const items = catalog.flatItems
      if (!items.length) return
      const idx = items.findIndex(item => item.id === activeId)
      const next = items[(idx + 1 + items.length) % items.length]
      setActiveId(next.id)
      scrollItemIntoView(next.id)
      return
    }
    if (event.key === 'ArrowUp') {
      if (!isOpen) return
      event.preventDefault()
      const items = catalog.flatItems
      if (!items.length) return
      const idx = items.findIndex(item => item.id === activeId)
      const next = items[(idx <= 0 ? items.length - 1 : idx - 1)]
      setActiveId(next.id)
      scrollItemIntoView(next.id)
      return
    }
    if (event.key === 'Enter' && isOpen) {
      event.preventDefault()
      event.stopPropagation()
      const hit = catalog.flatItems.find(item => item.id === activeId)
      if (hit) {
        selectModel(hit.id)
      } else if (catalog.showCustomOption) {
        selectModel(catalog.customValue)
      } else {
        closePopover()
      }
      return
    }
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      event.stopPropagation()
      closePopover()
      return
    }
    if (event.key === 'Tab' && isOpen) {
      closePopover()
    }
  }

  const switchScope = nextScope => {
    setScope(nextScope)
    setVendor('all')
    if (listRef.current) listRef.current.scrollTo({ top: 0, behavior: 'auto' })
  }

  const switchVendor = nextVendor => {
    setVendor(nextVendor)
    if (listRef.current) listRef.current.scrollTo({ top: 0, behavior: 'auto' })
  }

  const portalHost = anchorRef.current?.closest('.ws-root') ?? (typeof document !== 'undefined' ? document.body : null)

  const popover = isOpen && pos && portalHost ? createPortal(
    <div
      ref={popRef}
      id="ws-cm-popover"
      className={`ws-cm-pop is-${pos.placement}`}
      style={{
        left: `${pos.left}px`,
        width: `${pos.width}px`,
        maxHeight: `${pos.maxHeight}px`,
        top: pos.top !== undefined ? `${pos.top}px` : undefined,
        bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
      }}
      onMouseDown={e => {
        // 保持输入框焦点，避免点击筛选或选项时意外失焦
        if (e.target instanceof HTMLElement && !e.target.closest('input')) e.preventDefault()
      }}
    >
      {/* 顶栏：推荐生图 / 全部模型分段器 + 计数与刷新 */}
      <header className="ws-cm-head">
        <div className="ws-cm-bar">
          {catalog.imageCount > 0 ? (
            <div className="ws-cm-tabs" role="tablist" aria-label="模型筛选范围">
              <button
                type="button"
                role="tab"
                aria-selected={catalog.effectiveScope === 'image'}
                className={catalog.effectiveScope === 'image' ? 'is-on' : ''}
                onClick={() => switchScope('image')}
              >
                <span>推荐生图</span>
                <em>{catalog.imageCount}</em>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={catalog.effectiveScope === 'all'}
                className={catalog.effectiveScope === 'all' ? 'is-on' : ''}
                onClick={() => switchScope('all')}
              >
                <span>全部模型</span>
                <em>{catalog.totalCount}</em>
              </button>
            </div>
          ) : (
            <div className="ws-cm-heading">
              <strong>可用模型</strong>
              <em>{catalog.totalCount}</em>
            </div>
          )}

          <div className="ws-cm-head-ops">
            {filterActive && effectiveQuery.trim() ? (
              <span className="ws-cm-tally">
                {catalog.autoExpandedToAll ? '已在全部中匹配 ' : '匹配 '}
                <b>{catalog.matchedCount}</b>
              </span>
            ) : null}
            <button
              type="button"
              className={`ws-cm-ico-btn${running ? ' is-spinning' : ''}`}
              disabled={disabled || running || !canPull}
              title="重新拉取模型列表"
              aria-label="重新拉取模型列表"
              onClick={onPull}
            >
              <DialogIcon name="refresh" size={13} />
            </button>
            <button
              type="button"
              className="ws-cm-ico-btn"
              title="收起列表"
              aria-label="收起列表"
              onClick={closePopover}
            >
              <DialogIcon name="close" size={13} />
            </button>
          </div>
        </div>

        {/* 厂商横向筛选带：支持滚轮横滑、边缘柔雾渐隐与自动居中滚动 */}
        {catalog.vendors.length >= 2 ? (
          <div
            ref={vendorsRef}
            className={`ws-cm-vendors${vendorFade.left ? ' has-left' : ''}${vendorFade.right ? ' has-right' : ''}`}
            role="group"
            aria-label="按厂商筛选"
            onScroll={syncVendorFade}
            onWheel={e => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && vendorsRef.current) {
                vendorsRef.current.scrollLeft += e.deltaY
                e.preventDefault()
              }
            }}
          >
            <button
              type="button"
              className={`ws-cm-vendor-pill${catalog.effectiveVendor === 'all' ? ' is-on' : ''}`}
              aria-pressed={catalog.effectiveVendor === 'all'}
              onClick={e => {
                switchVendor('all')
                e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: scrollBehavior() })
              }}
            >
              <span>全部厂商</span>
            </button>
            {catalog.vendors.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-cm-vendor-pill${catalog.effectiveVendor === item.id ? ' is-on' : ''}`}
                aria-pressed={catalog.effectiveVendor === item.id}
                onClick={e => {
                  switchVendor(item.id)
                  e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: scrollBehavior() })
                }}
              >
                <span>{item.id}</span>
                <em>{item.count}</em>
              </button>
            ))}
          </div>
        ) : null}
      </header>

      {/* 模型清册主体 */}
      <div ref={listRef} className="ws-cm-list" role="listbox" aria-label="自定义接口可用模型">
        {catalog.sections.map(sec => (
          <div key={sec.id} className="ws-cm-sec">
            {sec.label ? (
              <div className="ws-cm-sec-head">
                <span>{sec.label}</span>
                <em>{sec.items.length}</em>
              </div>
            ) : null}
            <div className="ws-cm-rows">
              {sec.items.map(item => {
                const isActive = activeId === item.id
                const isDemoted = item.compatTier === 'gemini-image'
                const isQuiet = item.compatTier === 'other'
                const isPreferredImg = item.compatTier === 'openai-image' || item.compatTier === 'compat-image'
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    data-cm-id={item.id}
                    aria-selected={item.isSelected}
                    className={`ws-cm-row${item.isSelected ? ' is-on' : ''}${isActive ? ' is-active' : ''}${isDemoted ? ' is-demoted' : ''}${isQuiet ? ' is-quiet' : ''}`}
                    title={isDemoted ? 'Gemini 生图模型在中转站可能不兼容 OpenAI /images/edits，建议改用上方「Gemini」提供方' : (item.id.length > 42 ? item.id : undefined)}
                    onMouseEnter={() => setActiveId(item.id)}
                    onClick={() => selectModel(item.id)}
                  >
                    <span className={`ws-cm-seal${isPreferredImg ? ' is-img' : ''}`} aria-hidden="true">
                      {item.monogram}
                    </span>
                    <span className="ws-cm-name">
                      {item.vendor ? (
                        <span className="ws-cm-vendor">
                          <HighlightText text={item.vendor} tokens={catalog.tokens} />
                          <i aria-hidden="true">/</i>
                        </span>
                      ) : null}
                      <span className="ws-cm-model">
                        <HighlightText text={item.name} tokens={catalog.tokens} />
                      </span>
                    </span>
                    <span className="ws-cm-meta">
                      {isDemoted ? (
                        <span className="ws-cm-badge is-caution">建议走 Gemini 通道</span>
                      ) : isPreferredImg ? (
                        <span className="ws-cm-badge">生图</span>
                      ) : null}
                      {item.isSelected ? (
                        <span className="ws-cm-check" aria-label="当前选中">
                          <DialogIcon name="check" size={12} />
                        </span>
                      ) : (
                        <span className="ws-cm-pick-hint" aria-hidden="true">选用</span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        ))}

        {!catalog.flatItems.length ? (
          <div className="ws-cm-empty">
            <p>
              {effectiveQuery.trim()
                ? `没有找到包含「${effectiveQuery.trim()}」的模型`
                : '当前筛选条件下没有模型'}
            </p>
            <div className="ws-cm-empty-acts">
              {filterActive && effectiveQuery.trim() ? (
                <button
                  type="button"
                  className="ws-cm-empty-btn"
                  onClick={() => { setFilterActive(false); inputRef.current?.focus({ preventScroll: true }) }}
                >
                  浏览全部列表
                </button>
              ) : null}
              {catalog.effectiveVendor !== 'all' ? (
                <button type="button" className="ws-cm-empty-btn" onClick={() => switchVendor('all')}>
                  查看全部厂商
                </button>
              ) : null}
              {catalog.effectiveScope !== 'all' ? (
                <button type="button" className="ws-cm-empty-btn" onClick={() => switchScope('all')}>
                  查看全部 {catalog.totalCount} 个模型
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {filterActive && catalog.showCustomOption ? (
          <div className="ws-cm-custom-wrap">
            <button
              type="button"
              className="ws-cm-custom-row"
              onClick={() => selectModel(catalog.customValue)}
            >
              <span className="ws-cm-custom-label">原样使用输入值</span>
              <code>{catalog.customValue}</code>
            </button>
          </div>
        ) : null}
      </div>

      {/* 底部微注与键盘提示 */}
      <footer className="ws-cm-foot">
        <span className="ws-cm-foot-note">
          {catalog.effectiveScope === 'image'
            ? `已置顶 ${catalog.imageCount} 款疑似生图模型`
            : `共 ${catalog.totalCount} 款模型 · 也可手填任意名称`}
        </span>
        <span className="ws-cm-foot-keys" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> 移动</span>
          <span><kbd>↵</kbd> 选用</span>
          <span><kbd>Esc</kbd> 收起</span>
        </span>
      </footer>
    </div>,
    portalHost,
  ) : null

  return (
    <div className="ws-st-input-row">
      <div ref={anchorRef} className={`ws-cm-field${isOpen ? ' is-open' : ''}${hasModels ? ' has-list' : ''}`}>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={isOpen ? 'ws-cm-popover' : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={value}
          placeholder="例如 Qwen/Qwen-Image"
          onClick={() => {
            if (hasModels && !isOpen) {
              setFilterActive(false)
              setOpen(true)
            }
          }}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
        />
        {hasModels ? (
          <button
            type="button"
            className="ws-cm-trigger"
            disabled={disabled}
            tabIndex={-1}
            aria-label={isOpen ? '收起模型列表' : '展开已拉取的模型列表'}
            title={isOpen ? '收起模型列表' : `展开已拉取的 ${models.length} 个模型`}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                closePopover()
              } else {
                setFilterActive(false)
                setOpen(true)
                inputRef.current?.focus({ preventScroll: true })
              }
            }}
          >
            <span className="ws-cm-trigger-count">{models.length}</span>
            <ChevronIcon size={12} />
          </button>
        ) : null}
      </div>

      <button
        type="button"
        className="ws-btn ws-st-btn"
        disabled={disabled || running || !canPull}
        onClick={onPull}
      >
        {running ? '正在拉取…' : hasModels ? '刷新列表' : '拉取模型列表'}
      </button>

      {popover}
    </div>
  )
}

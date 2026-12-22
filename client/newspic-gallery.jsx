import React from 'react'
import { XHS_DECK_STYLES } from '../src/derive-shared.js'
import { resolveHtmlAssetUrls } from './runtime.js'
import { protectWechatImages } from './image-referrer.js'
import { previewIndex } from './newspic-home-model.js'
import { fetchNewspicRunPreview } from './state.js'
import { WorkTitleInput } from './newspic-title.jsx'
import { balanceXhsArtboard } from './xhs-card-balance.js'
import { renderCardAmbientDecor } from './xhs-card-decor.js'
import {
  buildCardStyleText,
  buildXhsRenderOptions,
  ensureCardHtml,
  resolveArtboardClassName,
  resolveXhsThemeVars,
  synthesizeCardHtml,
  themeVarsToCssText,
} from './xhs-card-html.js'
import { StyleTemplateThumbnail } from './xhs-style-thumbs.jsx'

const STATUS_BADGES = {
  draft: { label: '草稿', tone: 'muted' },
  'awaiting-review': { label: '待确认大纲', tone: 'accent' },
  generating: { label: '生成中', tone: 'accent' },
  error: { label: '有缺页', tone: 'warn' },
}

const STAGE_HINTS = {
  draft: '草稿 · 点击继续创作',
  'awaiting-review': '大纲已就绪 · 点击确认',
  generating: '正在逐页绘制…',
  error: '部分页面未完成 · 点击补绘',
}

export function formatRelativeDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin >= 0 && diffMin < 1) return '刚刚'
  if (diffMin >= 1 && diffMin < 60) return `${diffMin} 分钟前`
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const pad = n => String(n).padStart(2, '0')
  if (sameDay) return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return '昨天'
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

export function parseRunPayload(run) {
  if (!run?.payload) return null
  if (typeof run.payload === 'string') {
    try {
      return JSON.parse(run.payload)
    } catch {
      return null
    }
  }
  return run.payload
}

export const NewspicMiniArtboard = React.memo(function NewspicMiniArtboard({
  payload,
  cardIndex = 0,
  author = '',
  palette = null,
  scale = 0.22,
}) {
  const hostRef = React.useRef(null)
  const cards = Array.isArray(payload?.cards) ? payload.cards : []
  const safeIndex = Math.min(Math.max(cardIndex, 0), Math.max(cards.length - 1, 0))
  const card = cards[safeIndex] ?? null

  const renderSpec = React.useMemo(() => {
    if (!card || !payload) return null
    const baseOpts = buildXhsRenderOptions(payload, {
      index: safeIndex,
      total: cards.length,
      author,
      palette,
    })
    const deckStyle = XHS_DECK_STYLES.includes(baseOpts.deckStyle) ? baseOpts.deckStyle : 'tech'
    const tweaks = baseOpts.tweaks
    const designPrompt = baseOpts.designPrompt || ''
    const artDirection = baseOpts.artDirection || null
    const isPersonal = baseOpts.mode === 'personal' || Boolean(baseOpts.templateSnapshot)
    const options = { ...baseOpts, deckStyle, tweaks }
    const customCss = baseOpts.customCss || ''
    return {
      visualMatch: card.visualMatch,
      html: ensureCardHtml(card, options),
      fallbackHtml: card.html ? synthesizeCardHtml(card, options) : '',
      decorSvg: renderCardAmbientDecor({
        preset: tweaks.decor || 'auto',
        scope: tweaks.decorScope || 'smart',
        cardKind: card.kind,
        deckStyle,
        designPrompt: isPersonal ? '' : designPrompt,
        artDirection,
      }),
      className: resolveArtboardClassName(card, options),
      themeVars: resolveXhsThemeVars({ deckStyle, palette, tweaks, templateSnapshot: baseOpts.templateSnapshot }),
      styleText: buildCardStyleText({ customCss, pageCss: card.pageCss || '' }),
      fallbackStyleText: buildCardStyleText({ customCss, pageCss: '' }),
    }
  }, [payload, card, safeIndex, cards.length, author, palette])

  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!host || !renderSpec) return undefined
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
    let styleEl = shadow.querySelector('style[data-cd-style="1"]')
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.setAttribute('data-cd-style', '1')
      shadow.appendChild(styleEl)
    }
    if (styleEl.textContent !== renderSpec.styleText) {
      styleEl.textContent = renderSpec.styleText
    }
    let rootEl = shadow.querySelector('div[data-cd-root="1"]')
    if (!rootEl) {
      rootEl = document.createElement('div')
      rootEl.setAttribute('data-cd-root', '1')
      shadow.appendChild(rootEl)
    }
    if (rootEl.className !== renderSpec.className) {
      rootEl.className = renderSpec.className
    }
    const cssVars = themeVarsToCssText(renderSpec.themeVars)
    if (rootEl.style.cssText !== cssVars) {
      rootEl.style.cssText = cssVars
    }
    const combinedHtml = renderSpec.decorSvg ? `${renderSpec.decorSvg}${renderSpec.html}` : renderSpec.html
    if (rootEl.dataset.renderedHtml !== combinedHtml || rootEl.dataset.fallbackApplied === '1') {
      rootEl.innerHTML = resolveHtmlAssetUrls(combinedHtml)
      protectWechatImages(rootEl)
      rootEl.dataset.renderedHtml = combinedHtml
      rootEl.dataset.fallbackApplied = '0'
    }
    let balanceSheet = shadow.querySelector('style[data-balance]')
    if (!balanceSheet) {
      balanceSheet = document.createElement('style')
      balanceSheet.dataset.balance = '1'
      shadow.appendChild(balanceSheet)
    }
    const runBalance = () => {
      try {
        const report = balanceXhsArtboard(
          rootEl,
          balanceSheet,
          rootEl.dataset.fallbackApplied === '1' ? null : renderSpec.visualMatch,
        )
        if (
          report?.shouldFallback &&
          renderSpec.fallbackHtml &&
          renderSpec.fallbackHtml !== renderSpec.html &&
          rootEl.dataset.fallbackApplied !== '1'
        ) {
          rootEl.dataset.fallbackApplied = '1'
          if (renderSpec.fallbackStyleText) styleEl.textContent = renderSpec.fallbackStyleText
          const combinedFallback = renderSpec.decorSvg
            ? `${renderSpec.decorSvg}${renderSpec.fallbackHtml}`
            : renderSpec.fallbackHtml
          rootEl.innerHTML = resolveHtmlAssetUrls(combinedFallback)
          protectWechatImages(rootEl)
          balanceXhsArtboard(rootEl, balanceSheet)
        }
      } catch {
        // 缩略图排版兜底静默降级，不阻断展墙展示
      }
    }
    runBalance()
    let disposed = false
    if (document.fonts?.status === 'loading') {
      document.fonts.ready.then(() => {
        if (!disposed) runBalance()
      })
    }
    return () => {
      disposed = true
    }
  }, [renderSpec])

  if (!renderSpec) return null
  return (
    <div
      className="ws-newspic-mini-scale"
      style={{ transform: `scale(${scale})` }}
      aria-hidden="true"
      inert=""
    >
      <div ref={hostRef} className="ws-cd-shadow-host" />
    </div>
  )
})

// 直接生成的策划阶段：还没有大纲和页数，只说在策划
const isPlanning = item => item.status === 'generating' && item.jobPhase === 'planning'

function NewspicProofPlaceholder({ item, loading }) {
  const hint = loading
    ? '正在展开封面…'
    : isPlanning(item) ? '正在策划整套页面…' : (STAGE_HINTS[item.status] || (item.styleLabel ? item.styleLabel : '贴图样张'))
  return (
    <div className={`ws-newspic-proof-sheet${loading ? ' is-loading' : ''}`} aria-hidden="true">
      <span className="ws-newspic-proof-marks" />
      {item.styleId && item.styleId !== 'auto' && !loading ? (
        <span className="ws-newspic-proof-emblem">
          <StyleTemplateThumbnail id={item.styleId} />
        </span>
      ) : null}
      <strong className="ws-newspic-proof-title">{item.title || '未命名贴图'}</strong>
      <span className="ws-newspic-proof-hint">{hint}</span>
    </div>
  )
}

function NewspicWorkCard({
  item,
  brand,
  onOpenWork,
  onCopyWork,
  onRenameWork,
  onArchiveWork,
  onRestoreWork,
}) {
  const stageRef = React.useRef(null)
  const [visible, setVisible] = React.useState(false)
  const [runData, setRunData] = React.useState(null)
  const [fetching, setFetching] = React.useState(false)
  const [boxWidth, setBoxWidth] = React.useState(240)
  const [activeIdx, setActiveIdx] = React.useState(0)
  const [renaming, setRenaming] = React.useState(false)
  const [scrubbing, setScrubbing] = React.useState(false)

  React.useEffect(() => {
    const el = stageRef.current
    if (!el) return undefined
    const measure = () => {
      const w = el.clientWidth
      if (w > 0) setBoxWidth(prev => (Math.abs(prev - w) < 0.5 ? prev : w))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  React.useEffect(() => {
    if (visible || !item.activeRunId) return undefined
    const el = stageRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return undefined
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true)
          io.disconnect()
        }
      },
      { rootMargin: '280px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [visible, item.activeRunId])

  React.useEffect(() => {
    if (!visible || !item.activeRunId) return undefined
    let cancelled = false
    setFetching(true)
    fetchNewspicRunPreview(item.id, item.activeRunId, item.updatedAt)
      .then(run => {
        if (!cancelled) setRunData(run)
      })
      .finally(() => {
        if (!cancelled) setFetching(false)
      })
    return () => {
      cancelled = true
    }
  }, [visible, item.id, item.activeRunId, item.updatedAt])

  const payload = React.useMemo(() => parseRunPayload(runData), [runData])
  const liveCards = Array.isArray(payload?.cards) ? payload.cards : []
  const cardCount = liveCards.length || item.cardCount || 0
  const safeActiveIdx = cardCount > 0 ? Math.min(activeIdx, cardCount - 1) : 0
  const scale = boxWidth / 1080
  const statusBadge = item.archivedAt ? { label: '已归档', tone: 'muted' }
    : isPlanning(item) ? { label: '策划中', tone: 'accent' } : (STATUS_BADGES[item.status] || null)
  const relDate = formatRelativeDate(item.updatedAt || item.createdAt)
  const isRunning = item.jobStatus === 'running' && !isPlanning(item)
  const progressPct = isRunning && item.totalPages
    ? Math.min(100, Math.round(((item.completedPages || 0) / item.totalPages) * 100))
    : 0

  return (
    <article className={`ws-newspic-card${item.archivedAt ? ' is-archived' : ''}`}>
      <div
        ref={stageRef}
        className="ws-newspic-poster-wrap"
        onMouseEnter={() => {
          if (cardCount > 1) setScrubbing(true)
        }}
        onMouseLeave={() => {
          setScrubbing(false)
          if (activeIdx !== 0) setActiveIdx(0)
        }}
        onMouseMove={event => {
          if (cardCount <= 1) return
          const rect = event.currentTarget.getBoundingClientRect()
          const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0
          const nextIdx = previewIndex(ratio, cardCount)
          if (nextIdx !== null && nextIdx !== activeIdx) {
            setActiveIdx(nextIdx)
          }
        }}
      >
        <button
          type="button"
          className="ws-newspic-card-cover"
          aria-label={`打开「${item.title || '未命名贴图'}」`}
          onClick={() => void onOpenWork(item)}
          onKeyDown={event => {
            if (cardCount <= 1) return
            if (event.key === 'ArrowRight') {
              event.preventDefault()
              setActiveIdx(prev => (prev + 1) % cardCount)
            } else if (event.key === 'ArrowLeft') {
              event.preventDefault()
              setActiveIdx(prev => (prev - 1 + cardCount) % cardCount)
            }
          }}
        >
          {liveCards.length > 0 ? (
            <NewspicMiniArtboard
              payload={payload}
              cardIndex={safeActiveIdx}
              author={brand?.author || ''}
              palette={brand?.palette || null}
              scale={scale}
            />
          ) : (
            <NewspicProofPlaceholder item={item} loading={Boolean(item.activeRunId && fetching)} />
          )}

          {isRunning ? (
            <span className="ws-newspic-card-progress" aria-live="polite">
              <span className="ws-newspic-card-progress-text">
                已完成 {item.completedPages ?? 0} / {item.totalPages || '?'} 页
              </span>
              <span className="ws-newspic-card-progress-track">
                <span className="ws-newspic-card-progress-fill" style={{ width: `${progressPct}%` }} />
              </span>
            </span>
          ) : cardCount > 0 ? (
            <span className={`ws-newspic-card-count${scrubbing ? ' is-scrubbing' : ''}`}>
              {scrubbing && cardCount > 1 ? `${safeActiveIdx + 1} / ${cardCount}` : `${cardCount} 页`}
            </span>
          ) : null}

          {cardCount > 1 && liveCards.length > 0 ? (
            <span className="ws-newspic-scrub-rail" aria-hidden="true">
              {Array.from({ length: Math.min(cardCount, 12) }, (_, i) => {
                const segIdx = cardCount <= 12 ? i : Math.floor((i / 12) * cardCount)
                const active = cardCount <= 12
                  ? i === safeActiveIdx
                  : safeActiveIdx >= segIdx && safeActiveIdx < Math.floor(((i + 1) / 12) * cardCount)
                return <i key={i} className={active ? 'is-on' : ''} />
              })}
            </span>
          ) : null}
        </button>

        <div className="ws-newspic-card-float-ops" role="group" aria-label="作品操作">
          {onRenameWork ? (
            <button
              type="button"
              className="ws-newspic-micro-btn"
              data-tip="重命名"
              aria-label={`重命名「${item.title}」`}
              onClick={event => {
                event.stopPropagation()
                setRenaming(true)
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M10.6 2.9l2.5 2.5L5.6 12.9 2.5 13.5l.6-3.1 7.5-7.5z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
              </svg>
            </button>
          ) : null}
          <button
            type="button"
            className="ws-newspic-micro-btn"
            data-tip="复制一份"
            aria-label={`复制「${item.title}」`}
            onClick={event => {
              event.stopPropagation()
              void onCopyWork(item)
            }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
              <path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9V9.1A1.4 1.4 0 0 0 3.9 10.5H5.5" stroke="currentColor" strokeWidth="1.35" />
            </svg>
          </button>
          {item.archivedAt ? (
            <button
              type="button"
              className="ws-newspic-micro-btn"
              data-tip="恢复作品"
              aria-label={`恢复「${item.title}」`}
              onClick={event => {
                event.stopPropagation()
                void onRestoreWork(item)
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3.5 6.5H10A3.25 3.25 0 1 1 10 13H6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
                <path d="M6 4L3.5 6.5L6 9" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : (
            <button
              type="button"
              className="ws-newspic-micro-btn"
              data-tip="归档"
              aria-label={`归档「${item.title}」`}
              onClick={event => {
                event.stopPropagation()
                void onArchiveWork(item)
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2.25" y="3" width="11.5" height="2.75" rx="0.9" stroke="currentColor" strokeWidth="1.3" />
                <path d="M3.5 5.75V12.1A1.2 1.2 0 0 0 4.7 13.3H11.3A1.2 1.2 0 0 0 12.5 12.1V5.75" stroke="currentColor" strokeWidth="1.3" />
                <path d="M6.5 8.5H9.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="ws-newspic-plaque">
        {renaming ? (
          <WorkTitleInput
            initial={item.title || ''}
            className="is-plaque"
            onCommit={next => { setRenaming(false); void onRenameWork(item, next) }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <button
            type="button"
            className="ws-newspic-plaque-title"
            title={item.title}
            onClick={() => void onOpenWork(item)}
          >
            {item.title || '未命名贴图'}
          </button>
        )}
        <div className="ws-newspic-plaque-meta">
          <span className="ws-newspic-plaque-source" title={item.sourceTitle ? `来自《${item.sourceTitle}》` : '独立创作'}>
            {item.sourceTitle ? `稿面 · ${item.sourceTitle}` : '独立创作'}
          </span>
          {statusBadge ? (
            <span className={`ws-newspic-status-tag is-${statusBadge.tone}`}>
              {statusBadge.label}
            </span>
          ) : relDate ? (
            <span className="ws-newspic-plaque-time">{relDate}</span>
          ) : null}
        </div>
      </div>
    </article>
  )
}

export function NewspicGallery({
  works = [],
  allWorks = [],
  brand = null,
  loading = false,
  query,
  onQueryChange,
  sourceFilter,
  onSourceFilterChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortByChange,
  onOpenWork,
  onCopyWork,
  onRenameWork,
  onArchiveWork,
  onRestoreWork,
}) {
  const counts = React.useMemo(() => {
    const list = allWorks.length ? allWorks : works
    let active = 0
    let standalone = 0
    let article = 0
    let archived = 0
    const seen = new Set()
    for (const w of list) {
      if (!w?.id || seen.has(w.id)) continue
      seen.add(w.id)
      if (w.archivedAt) {
        archived += 1
      } else {
        active += 1
        if (w.sourceKind === 'article') article += 1
        else standalone += 1
      }
    }
    return { active, standalone, article, archived }
  }, [allWorks, works])

  const activeTab = statusFilter === 'archived'
    ? 'archived'
    : sourceFilter === 'standalone'
      ? 'standalone'
      : sourceFilter === 'article'
        ? 'article'
        : 'all'

  const selectTab = key => {
    if (key === 'archived') {
      onSourceFilterChange('all')
      onStatusFilterChange('archived')
      return
    }
    onStatusFilterChange('all')
    onSourceFilterChange(key)
  }

  const tabs = [
    { key: 'all', label: '全部', count: counts.active },
    { key: 'standalone', label: '独立创作', count: counts.standalone },
    { key: 'article', label: '来自稿面', count: counts.article },
    ...(counts.archived > 0 || statusFilter === 'archived'
      ? [{ key: 'archived', label: '已归档', count: counts.archived }]
      : []),
  ]

  const hasCustomStatus = statusFilter !== 'all' && statusFilter !== 'archived'

  return (
    <section className="ws-newspic-gallery" aria-label="作品展墙">
      <div className="ws-newspic-gallery-head">
        <div className="ws-newspic-gallery-left">
          <h2 className="ws-newspic-gallery-title">
            <span>作品展墙</span>
            <span className="ws-newspic-gallery-count">{works.length}</span>
          </h2>
          <div className="ws-newspic-tabs" role="tablist" aria-label="筛选作品">
            {tabs.map(tab => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={`ws-newspic-tab${activeTab === tab.key ? ' is-active' : ''}`}
                onClick={() => selectTab(tab.key)}
              >
                <span>{tab.label}</span>
                {tab.count > 0 ? <small>{tab.count}</small> : null}
              </button>
            ))}
          </div>
          {hasCustomStatus ? (
            <button
              type="button"
              className="ws-newspic-active-chip"
              onClick={() => onStatusFilterChange('all')}
              title="清除状态筛选"
            >
              {STATUS_BADGES[statusFilter]?.label || statusFilter} ×
            </button>
          ) : null}
        </div>

        <div className="ws-newspic-gallery-right">
          <label className="ws-newspic-search">
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
              <path d="M10.7 10.7L13.7 13.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              placeholder="搜索标题或来源"
              aria-label="搜索作品或来源"
              value={query}
              onChange={e => onQueryChange(e.target.value)}
            />
            {query ? (
              <button
                type="button"
                className="ws-newspic-search-clear"
                aria-label="清空搜索"
                onClick={() => onQueryChange('')}
              >
                ×
              </button>
            ) : null}
          </label>

          <div className="ws-newspic-seg ws-newspic-sort" role="radiogroup" aria-label="排序方式">
            <button
              type="button"
              role="radio"
              aria-checked={sortBy === 'updatedAt'}
              className={`ws-newspic-seg-btn${sortBy === 'updatedAt' ? ' is-active' : ''}`}
              onClick={() => onSortByChange('updatedAt')}
            >
              最近编辑
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={sortBy === 'createdAt'}
              className={`ws-newspic-seg-btn${sortBy === 'createdAt' ? ' is-active' : ''}`}
              onClick={() => onSortByChange('createdAt')}
            >
              创建时间
            </button>
          </div>
        </div>
      </div>

      {loading && works.length === 0 ? (
        <div className="ws-newspic-grid" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="ws-newspic-skeleton-card">
              <div className="ws-newspic-skeleton-poster" />
              <div className="ws-newspic-skeleton-line" />
              <div className="ws-newspic-skeleton-line is-short" />
            </div>
          ))}
        </div>
      ) : works.length === 0 ? (
        <div className="ws-newspic-empty">
          <p className="ws-newspic-empty-title">
            {query.trim()
              ? `没有找到包含「${query.trim()}」的作品`
              : activeTab === 'archived'
                ? '还没有归档的作品'
                : activeTab === 'article'
                  ? '还没有从文章稿面生成的贴图'
                  : '还没有贴图作品'}
          </p>
          <p className="ws-newspic-empty-sub">
            {query.trim() ? '换个关键词试试，或清空筛选查看全部。' : '在上方创作台输入一句想法、粘贴截图即可直接生成。'}
          </p>
        </div>
      ) : (
        <div className="ws-newspic-grid">
          {works.map(item => (
            <NewspicWorkCard
              key={item.id}
              item={item}
              brand={brand}
              onOpenWork={onOpenWork}
              onCopyWork={onCopyWork}
              onRenameWork={onRenameWork}
              onArchiveWork={onArchiveWork}
              onRestoreWork={onRestoreWork}
            />
          ))}
        </div>
      )}
    </section>
  )
}

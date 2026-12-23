import React from 'react'
import { COVER_PROVIDERS, modelsFor, providerMeta } from '../src/cover-options.js'
import { CUSTOM_INLINE_STYLE_LIMITS } from '../src/custom-inline-style-shared.js'
import { act, actResult, getState, loadSettings, openCustomInlineStyleWizard, setState, useStudio } from './state.js'
import { apiUrl } from './runtime.js'
import { useDialogClose } from './motion.jsx'
import { CustomInlineTestBanner } from './custom-inline-style.jsx'
import { inlineStylePreviews } from './inline-style-previews.js'

const KIND_NAMES = { concept: '概念图', flow: '流程图', comparison: '对比图', architecture: '架构图' }
const STATUS_NAMES = { suggested: '待生成', generating: '生成中', generated: '待插入', failed: '生成失败', interrupted: '已中断', inserted: '已插入' }
const IMAGE_PROVIDERS = Object.fromEntries(COVER_PROVIDERS.map(item => [item.id, item.name]))

function imageUrl(article, diagram, download = false, assetId = diagram.assetId) {
  return apiUrl(`inline-diagrams/image?${new URLSearchParams({ id: article.id, asset: assetId, diagram: diagram.id, ...(download ? { download: '1' } : {}) })}`)
}

function openDialog(mode, diagramId) {
  setState({ dialog: { type: 'inline-diagram', mode, diagramId } })
}

function openSettings(page) {
  setState({ dialog: 'settings', settingsPage: page })
}

function InlineModal({ label, children, onClose, className = '' }) {
  const modal = React.useRef(null)
  const { closing, requestClose } = useDialogClose(onClose)
  React.useEffect(() => {
    const previous = document.activeElement
    const dialog = modal.current
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={modal} className={`ws-dialog ws-inline-dialog ${className}${closing ? ' is-closing' : ''}`} aria-label={label}
    onCancel={event => { event.preventDefault(); requestClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
    }}>
    {typeof children === 'function' ? children(requestClose) : children}
  </dialog>
}

function CloseButton({ onClose }) {
  return <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={onClose}>×</button>
}

const IL_ICONS = {
  jump: 'M4.5 11.5L11.5 4.5M6 4.5h5.5V10',
  zoom: 'M9.5 3.5h3v3M6.5 12.5h-3v-3M12.5 3.5l-3.2 3.2M3.5 12.5l3.2-3.2',
  download: 'M8 2.8v7.2M5.2 7.5L8 10.3l2.8-2.8M3.2 12.8h9.6',
  refresh: 'M12.6 8a4.6 4.6 0 1 1-1.35-3.25L12.8 6.2M12.8 3.2v3h-3',
  ignore: 'M2.8 2.8l10.4 10.4M6.3 4.7A5.6 5.6 0 0 1 8 4.4c3 0 5.1 2.7 5.5 3.6a9.3 9.3 0 0 1-1.65 2.1M9.7 11.3A5.6 5.6 0 0 1 8 11.6c-3 0-5.1-2.7-5.5-3.6a9.6 9.6 0 0 1 2.2-2.5',
  trash: 'M3.5 4.5h9M6.2 4.5V3.3c0-.45.35-.8.8-.8h2c.45 0 .8.35.8.8v1.2M4.8 4.5l.55 8.2c.04.45.4.8.85.8h3.6c.45 0 .81-.35.85-.8l.55-8.2',
  prev: 'M10 3.5L5.5 8l4.5 4.5',
  next: 'M6 3.5L10.5 8 6 12.5',
}

const COMPACT_THRESHOLD = 3
const STATUS_FILTERS = [
  { id: 'all', label: '全部', match: () => true },
  { id: 'generating', label: '生成中', match: item => item.status === 'generating' },
  { id: 'generated', label: '待插入', match: item => item.status === 'generated' },
  { id: 'suggested', label: '待生成', match: item => item.status === 'suggested' && !item.pendingAnalysis },
  { id: 'inserted', label: '已插入', match: item => item.status === 'inserted' },
  { id: 'problem', label: '待处理', match: item => ['failed', 'interrupted'].includes(item.status) || Boolean(item.pendingAnalysis) },
]

function pickDefaultDiagramId(items) {
  if (!items.length) return null
  return (
    items.find(item => item.status === 'generating')
    ?? items.find(item => item.status === 'generated')
    ?? items.find(item => ['failed', 'interrupted'].includes(item.status) || item.pendingAnalysis)
    ?? items.find(item => item.status === 'suggested')
    ?? items[0]
  ).id
}

function diagramJumpTarget(diagram) {
  if (diagram.status === 'inserted' && diagram.insertedBlockExists) return diagram.insertedBlockId
  return diagram.anchorNumber ? diagram.anchorId : null
}

function IlIcon({ name, size = 14 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={IL_ICONS[name]} /></svg>
}

function DiagramCard({ article, diagram, onReviewJump, focused = false }) {
  const pending = useStudio(s => s.pending)
  const busy = Boolean(article.inlineDiagramJob)
  const analyzable = ['suggested', 'failed', 'interrupted'].includes(diagram.status)
  const canGenerate = analyzable && !diagram.pendingAnalysis
  const canRedraw = diagram.status === 'generated' && Boolean(diagram.anchorNumber) && !diagram.pendingAnalysis && !diagram.stale
  const hasImage = Boolean(diagram.assetId)
  const isInserted = diagram.status === 'inserted'
  const isGenerating = diagram.status === 'generating'
  const versions = Array.isArray(diagram.history) ? diagram.history.filter(item => item?.assetId) : []
  const activeVersionIndex = versions.findIndex(item => item.assetId === diagram.assetId)
  const styleName = article.inlineDiagramStyles?.find(style => style.id === diagram.style)?.name || diagram.styleName
  const engineSpec = [IMAGE_PROVIDERS[diagram.provider], diagram.model].filter(Boolean).join(' · ')
  const fullSpec = [styleName, engineSpec].filter(Boolean).join(' · ')
  const statusKey = diagram.pendingAnalysis ? 'pending' : diagram.status
  const statusLabel = diagram.pendingAnalysis ? '待分析' : STATUS_NAMES[diagram.status] ?? diagram.status

  const jumpTargetId = diagramJumpTarget(diagram)
  const jumpLabel = isInserted && diagram.insertedBlockExists ? '定位到图片' : '定位到正文'

  let primaryAction = null
  if (diagram.status === 'generated' && diagram.anchorNumber) {
    primaryAction = (
      <button type="button" className="ws-il-primary" disabled={busy || pending === 'inline-diagrams/insert'} onClick={() => openDialog('insert', diagram.id)}>
        插入正文
      </button>
    )
  } else if (canGenerate && diagram.anchorNumber) {
    primaryAction = (
      <button type="button" className="ws-il-primary" disabled={busy || pending === 'inline-diagrams/generate'} onClick={() => openDialog('generate', diagram.id)}>
        {diagram.status === 'suggested' ? '生成插图' : '重试生成'}
      </button>
    )
  } else if (!diagram.anchorNumber && !isInserted) {
    primaryAction = (
      <button type="button" className="ws-il-primary" disabled={busy || Boolean(pending)} onClick={() => openDialog('reanchor', diagram.id)}>
        重新选位置
      </button>
    )
  } else if (analyzable && diagram.pendingAnalysis && diagram.anchorNumber) {
    primaryAction = (
      <button type="button" className="ws-il-primary" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/analyze', { id: article.id, blockId: diagram.anchorId })}>
        刷新建议
      </button>
    )
  } else if (isInserted && diagram.insertedBlockExists) {
    primaryAction = (
      <button type="button" className="ws-il-secondary" onClick={() => onReviewJump(diagram.insertedBlockId)}>
        定位到图片
      </button>
    )
  }

  const showRefreshIcon = analyzable && diagram.stale && !diagram.pendingAnalysis && diagram.anchorNumber
  const showManageIcons = !isInserted && !isGenerating

  return <article className={`ws-inline-card ws-il-card is-${statusKey}${hasImage ? ' has-image' : ''}${focused ? ' is-focused' : ''}`}>
    {hasImage ? (
      <div className={`ws-il-stage${isGenerating ? ' is-redeveloping' : ''}`}>
        <button type="button" className="ws-inline-thumb ws-il-plate" disabled={isGenerating} onClick={() => openDialog('preview', diagram.id)} aria-label={`预览大图：${diagram.title}`}>
          <img src={imageUrl(article, diagram)} alt={diagram.title} loading="lazy" decoding="async" />
          {isGenerating ? (
            <span className="ws-il-redeveloping" role="status">
              <span className="ws-il-developing-dot" aria-hidden="true" />
              <span>正在重画，原图保留至历史…</span>
            </span>
          ) : (
            <span className="ws-il-zoom" aria-hidden="true">
              <IlIcon name="zoom" size={12} />
              <span>大图</span>
            </span>
          )}
        </button>
        {versions.length > 1 ? (
          <div className="ws-il-versions" aria-label="历史版本">
            <span className="ws-il-versions-label">
              历史 {activeVersionIndex >= 0 ? `${activeVersionIndex + 1}/${versions.length}` : versions.length}
            </span>
            <div className="ws-il-versions-strip" role="listbox" aria-label="切换插图历史版本">
              {versions.map((ver, idx) => {
                const isCurrent = ver.assetId === diagram.assetId
                const verStyle = article.inlineDiagramStyles?.find(s => s.id === ver.style)?.name || ver.styleName || '插图'
                return (
                  <button
                    key={ver.assetId}
                    type="button"
                    role="option"
                    aria-selected={isCurrent}
                    className={`ws-il-ver-btn${isCurrent ? ' is-on' : ''}`}
                    title={isInserted ? `第 ${idx + 1} 版 · ${verStyle}（已插入正文，如需切换请先删除正文图片）` : `第 ${idx + 1} 版 · ${verStyle}${isCurrent ? '（当前）' : ' · 点击切换'}`}
                    disabled={isCurrent || busy || Boolean(pending) || isInserted}
                    onClick={() => act('inline-diagrams/select-version', { id: article.id, diagramId: diagram.id, assetId: ver.assetId })}
                  >
                    <img src={imageUrl(article, diagram, false, ver.assetId)} alt={`第 ${idx + 1} 版`} loading="lazy" decoding="async" />
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
      </div>
    ) : isGenerating ? (
      <div className="ws-il-stage is-developing" role="status">
        <div className="ws-il-developing">
          <span className="ws-il-developing-dot" aria-hidden="true" />
          <span>正在绘制插图，正文可继续编辑…</span>
        </div>
      </div>
    ) : null}

    <div className="ws-il-body">
      <div className="ws-inline-card-head ws-il-meta">
        <div className="ws-il-anchor-group">
          {jumpTargetId ? (
            <button type="button" className="ws-il-anchor" title={`${jumpLabel}${diagram.anchorNumber ? `（第 ${diagram.anchorNumber} 段后）` : ''}`} onClick={() => onReviewJump(jumpTargetId)}>
              <span>{diagram.anchorNumber ? `第 ${diagram.anchorNumber} 段后` : '已插入正文'}</span>
              <IlIcon name="jump" size={11} />
            </button>
          ) : (
            <span className="ws-il-anchor is-missing">原段落已删除</span>
          )}
          <span className="ws-il-sep" aria-hidden="true">·</span>
          <span className="ws-il-kind">{KIND_NAMES[diagram.kind] ?? diagram.kind}</span>
        </div>
        <span className={`ws-il-status is-${statusKey}`}>
          <i aria-hidden="true" />
          {statusLabel}
        </span>
      </div>

      <h3 className="ws-il-title">{diagram.title}</h3>
      {diagram.reason ? <p className="ws-il-reason">{diagram.reason}</p> : null}
      {diagram.anchorExcerpt ? <blockquote className="ws-inline-excerpt ws-il-excerpt">{diagram.anchorExcerpt}</blockquote> : null}

      {diagram.pendingAnalysis ? (
        <p className="ws-il-alert">位置已更换，请按新段落刷新建议后再生图。</p>
      ) : diagram.stale && !isInserted ? (
        <p className="ws-il-alert">段落已改动{hasImage ? '，插入时需确认是否沿用旧图。' : '，建议先刷新。'}</p>
      ) : null}
      {diagram.error ? <p className="ws-il-alert" role="status">{diagram.error}</p> : null}

      {fullSpec ? (
        <div className="ws-il-colophon" title={fullSpec}>
          {styleName ? <span className="ws-il-style">{styleName}</span> : null}
          {styleName && engineSpec ? <span className="ws-il-sep" aria-hidden="true">·</span> : null}
          {engineSpec ? <span className="ws-il-engine">{engineSpec}</span> : null}
        </div>
      ) : null}

      {primaryAction || canRedraw || showRefreshIcon || hasImage || showManageIcons ? (
        <div className="ws-inline-actions ws-il-foot">
          <div className="ws-il-foot-main">
            {primaryAction}
            {canRedraw ? (
              <button type="button" className="ws-il-secondary" title="同风格重试或换一种风格重画" disabled={busy || pending === 'inline-diagrams/generate'} onClick={() => openDialog('generate', diagram.id)}>
                重画
              </button>
            ) : null}
          </div>
          <div className="ws-il-foot-tools">
            {showRefreshIcon ? (
              <button type="button" className="ws-il-icon-btn" title="按最新段落刷新建议" aria-label="刷新建议" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/analyze', { id: article.id, blockId: diagram.anchorId })}>
                <IlIcon name="refresh" />
              </button>
            ) : null}
            {hasImage ? (
              <a className="ws-il-icon-btn" title="下载原图 PNG" aria-label="下载插图" href={imageUrl(article, diagram, true)} download={`${diagram.title || '正文插图'}.png`}>
                <IlIcon name="download" />
              </a>
            ) : null}
            {showManageIcons ? (
              <>
                <button type="button" className="ws-il-icon-btn" title="暂不需要，移入已忽略" aria-label="忽略" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/ignore', { id: article.id, diagramId: diagram.id })}>
                  <IlIcon name="ignore" />
                </button>
                <button type="button" className="ws-il-icon-btn is-danger" title="删除这条插图" aria-label="删除" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/delete', { id: article.id, diagramId: diagram.id })}>
                  <IlIcon name="trash" />
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  </article>
}

export function InlineDiagramPane({ article, cloudinaryReady, onReviewJump, unsavedCount, focusBlockId, focusSequence }) {
  const pending = useStudio(s => s.pending)
  const diagrams = article.inlineDiagrams ?? []
  const active = React.useMemo(() => diagrams.filter(item => item.status !== 'ignored'), [diagrams])
  const ignored = React.useMemo(() => diagrams.filter(item => item.status === 'ignored'), [diagrams])
  const busy = Boolean(article.inlineDiagramJob)
  const insertedCount = active.filter(item => item.status === 'inserted').length
  const canAnalyze = !busy && !pending && unsavedCount === 0 && article.blocks.length > 0
  const isCompactMode = active.length > COMPACT_THRESHOLD

  const [filter, setFilter] = React.useState('all')
  const [selectedId, setSelectedId] = React.useState(null)
  const focusDiagramId = active.find(item => item.anchorId === focusBlockId)?.id
  const rowRefs = React.useRef(new Map())
  const paneRef = React.useRef(null)

  React.useEffect(() => {
    setFilter('all')
    setSelectedId(null)
  }, [article.id])

  React.useEffect(() => {
    if (!focusBlockId) return
    setFilter('all')
    setSelectedId(focusDiagramId ?? null)
    const frame = requestAnimationFrame(() => {
      const target = focusDiagramId && rowRefs.current.get(focusDiagramId)
      ;(target || paneRef.current)?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [article.id, focusBlockId, focusDiagramId, focusSequence])

  const filterCounts = React.useMemo(
    () => STATUS_FILTERS.map(entry => ({ ...entry, count: active.filter(entry.match).length })),
    [active],
  )
  const visibleFilters = React.useMemo(
    () => filterCounts.filter(entry => entry.id === 'all' || entry.count > 0),
    [filterCounts],
  )
  const activeFilterEntry = visibleFilters.find(entry => entry.id === filter) ?? visibleFilters[0]
  const visible = React.useMemo(
    () => (isCompactMode ? active.filter(activeFilterEntry.match) : active),
    [active, activeFilterEntry, isCompactMode],
  )

  React.useEffect(() => {
    if (filter !== 'all' && !visibleFilters.some(entry => entry.id === filter)) {
      setFilter('all')
    }
  }, [filter, visibleFilters])

  const currentId = visible.some(item => item.id === selectedId)
    ? selectedId
    : pickDefaultDiagramId(visible)
  const activeIndex = visible.findIndex(item => item.id === currentId)
  const focusedDiagram = activeIndex >= 0 ? visible[activeIndex] : null

  const selectDiagram = (diagram, scrollRow = false) => {
    if (!diagram) return
    setSelectedId(diagram.id)
    const target = diagramJumpTarget(diagram)
    if (target) onReviewJump(target)
    if (scrollRow) {
      requestAnimationFrame(() => rowRefs.current.get(diagram.id)?.scrollIntoView({ block: 'nearest' }))
    }
  }

  const pad2 = n => String(n).padStart(2, '0')
  const showFilterBar = isCompactMode && visibleFilters.length > 2

  return <section ref={paneRef} className="ws-sec ws-inline-pane">
    <div className="ws-sec-head ws-il-head">
      <div className="ws-il-heading">
        <h2 className="ws-pane-title">正文插图</h2>
        {active.length > 0 ? (
          <span className="ws-il-tally" aria-label={`共 ${active.length} 张插图，已插入 ${insertedCount} 张`}>
            {insertedCount > 0 ? `${insertedCount}/${active.length}` : active.length}
          </span>
        ) : null}
      </div>
      <div className="ws-il-head-actions">
        <button type="button" className="ws-link" disabled={!canAnalyze} onClick={() => setState({ dialog: { type: 'inline-diagram', mode: 'manual' } })}>手动添加</button>
        <span className="ws-il-head-sep" aria-hidden="true" />
        <button type="button" className="ws-link" disabled={!canAnalyze} onClick={() => act('inline-diagrams/analyze', { id: article.id })}>分析正文</button>
        <span className="ws-il-head-sep" aria-hidden="true" />
        <button type="button" className="ws-link" disabled={!canAnalyze} onClick={() => setState({ dialog: { type: 'inline-diagram', mode: 'blocks' } })}>指定段落</button>
      </div>
    </div>
    {focusBlockId && !active.some(item => item.anchorId === focusBlockId) ? <p className="ws-il-notice" role="status">该段落暂无可用插图候选。</p> : null}
    {unsavedCount ? <p className="ws-il-notice is-warn">有 {unsavedCount} 段未保存修改，请先保存再分析或添加插图。</p> : null}
    {article.inlineDiagramJob?.kind === 'analyze' ? <p className="ws-il-notice is-busy" role="status">正在通读正文并寻找配图节点…</p> : null}
    {article.inlineDiagramJob?.kind === 'insert' ? <p className="ws-il-notice is-busy" role="status">{article.inlineDiagramJob.stage === 'inserting' ? '正在核对锚点并插入正文…' : '正在上传图床并校验段落…'}</p> : null}
    {article.inlineDiagramMessage ? (
      <p className={`ws-il-notice${article.inlineDiagramMessage.error ? ' is-warn' : ''}`} role="status">
        {article.inlineDiagramMessage.text}
      </p>
    ) : null}
    {article.inlineDiagramStyleWarnings?.map((warning, index) => <p className="ws-il-notice is-warn" role="status" key={index}>{warning}</p>)}
    {!cloudinaryReady && active.some(item => item.assetId && !item.publicUrl) ? (
      <p className="ws-il-notice is-warn">
        图床尚未配置，生成图已暂存本机。
        <button type="button" className="ws-link" onClick={() => openSettings('storage')}>去设置</button>
      </p>
    ) : null}
    {active.length ? (
      isCompactMode ? (
        <div className="ws-il-focus-shell">
          {showFilterBar ? (
            <div className="ws-il-filters" role="tablist" aria-label="按状态筛选正文插图">
              {visibleFilters.map(entry => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={activeFilterEntry.id === entry.id}
                  className={`ws-il-filter${activeFilterEntry.id === entry.id ? ' is-on' : ''}`}
                  onClick={() => setFilter(entry.id)}
                >
                  {entry.label}
                  <em>{entry.count}</em>
                </button>
              ))}
            </div>
          ) : null}
          {focusedDiagram ? (
            <>
              <div className="ws-il-stage-nav">
                <span className="ws-il-stage-pos">
                  当前展台 <b>{pad2(activeIndex + 1)}</b> / {pad2(visible.length)}
                </span>
                <div className="ws-il-step-btns">
                  <button
                    type="button"
                    className="ws-il-step-btn"
                    disabled={activeIndex <= 0}
                    aria-label="上一张插图"
                    title="上一张"
                    onClick={() => selectDiagram(visible[activeIndex - 1], true)}
                  >
                    <IlIcon name="prev" size={13} />
                  </button>
                  <button
                    type="button"
                    className="ws-il-step-btn"
                    disabled={activeIndex >= visible.length - 1}
                    aria-label="下一张插图"
                    title="下一张"
                    onClick={() => selectDiagram(visible[activeIndex + 1], true)}
                  >
                    <IlIcon name="next" size={13} />
                  </button>
                </div>
              </div>
              <DiagramCard key={focusedDiagram.id} article={article} diagram={focusedDiagram} onReviewJump={onReviewJump} focused />
            </>
          ) : null}
          <div className="ws-il-ledger-wrap">
            <div className="ws-il-ledger-head">
              <span>插图目录</span>
              <span>{visible.length} 项</span>
            </div>
            <div className="ws-il-ledger" role="listbox" aria-label="正文插图目录">
              {visible.map(item => {
                const isOn = item.id === currentId
                const itemStatusKey = item.pendingAnalysis ? 'pending' : item.status
                const itemStatusLabel = item.pendingAnalysis ? '待分析' : STATUS_NAMES[item.status] ?? item.status
                return (
                  <button
                    key={item.id}
                    ref={node => {
                      if (node) rowRefs.current.set(item.id, node)
                      else rowRefs.current.delete(item.id)
                    }}
                    type="button"
                    role="option"
                    aria-selected={isOn}
                    className={`ws-il-row${isOn ? ' is-on' : ''}`}
                    onClick={() => selectDiagram(item, false)}
                  >
                    <span className="ws-il-row-thumb">
                      {item.assetId ? (
                        <img src={imageUrl(article, item)} alt="" loading="lazy" decoding="async" />
                      ) : (
                        <span>{item.anchorNumber ? `§${item.anchorNumber}` : '—'}</span>
                      )}
                    </span>
                    <span className="ws-il-row-copy">
                      <span className="ws-il-row-title">{item.title}</span>
                      <span className="ws-il-row-sub">
                        {item.anchorNumber ? `第 ${item.anchorNumber} 段后` : '原段落已删除'} · {KIND_NAMES[item.kind] ?? item.kind} · {itemStatusLabel}
                      </span>
                    </span>
                    <i className={`ws-il-row-dot is-${itemStatusKey}`} aria-hidden="true" title={itemStatusLabel} />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="ws-inline-list ws-il-list">
          {active.map(diagram => <div key={diagram.id} ref={node => {
            if (node) rowRefs.current.set(diagram.id, node)
            else rowRefs.current.delete(diagram.id)
          }}><DiagramCard article={article} diagram={diagram} onReviewJump={onReviewJump} focused={diagram.id === selectedId && Boolean(focusBlockId)} /></div>)}
        </div>
      )
    ) : !busy ? (
      <div className="ws-il-empty">
        <p className="ws-il-empty-title">先建议，再决定生成与插入</p>
        <p className="ws-il-empty-desc">分析后按段落列出配图建议，插入时自动上传至已配置的图床；短稿无需配图时不会强行凑图。</p>
        {canAnalyze ? (
          <div className="ws-il-empty-actions">
            <button type="button" className="ws-il-empty-btn" onClick={() => act('inline-diagrams/analyze', { id: article.id })}>分析正文插图</button>
            <button type="button" className="ws-link" onClick={() => setState({ dialog: { type: 'inline-diagram', mode: 'manual' } })}>手动添加</button>
          </div>
        ) : null}
      </div>
    ) : null}
    {ignored.length ? <details className="ws-manual ws-inline-ignored">
      <summary>已忽略（{ignored.length}）</summary>
      <div className="ws-il-ignored-list">
        {ignored.map(diagram => <div className="ws-inline-ignored-row" key={diagram.id}>
          <div className="ws-il-ignored-copy">
            <strong>{diagram.title}</strong>
            <span>{KIND_NAMES[diagram.kind] ?? diagram.kind}</span>
          </div>
          <div className="ws-il-ignored-ops">
            <button type="button" className="ws-link" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/restore', { id: article.id, diagramId: diagram.id })}>恢复</button>
            <button type="button" className="ws-link is-danger" disabled={busy || Boolean(pending)} onClick={() => act('inline-diagrams/delete', { id: article.id, diagramId: diagram.id })}>删除</button>
          </div>
        </div>)}
      </div>
    </details> : null}
  </section>
}

function GenerateDialog({ article, diagram, onClose }) {
  const settings = useStudio(s => s.settings)
  const selectedInlineStyleId = useStudio(s => s.selectedInlineStyleId)
  const styles = article.inlineDiagramStyles ?? []
  const customCount = styles.filter(item => item.source === 'custom').length
  const atLimit = customCount >= CUSTOM_INLINE_STYLE_LIMITS.maxStyles
  const [style, setStyle] = React.useState(selectedInlineStyleId ?? (styles.some(item => item.id === diagram.style) ? diagram.style : styles[0]?.id))
  const [filter, setFilter] = React.useState('all')
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => { loadSettings() }, [])
  React.useEffect(() => {
    if (selectedInlineStyleId && styles.some(item => item.id === selectedInlineStyleId)) {
      setStyle(selectedInlineStyleId)
      setState({ selectedInlineStyleId: null })
    }
  }, [selectedInlineStyleId, styles])
  React.useEffect(() => {
    if (style && !styles.some(item => item.id === style)) setStyle(styles[0]?.id)
  }, [styles, style])
  const builtinCount = styles.length - customCount
  const visibleStyles = filter === 'custom'
    ? styles.filter(item => item.source === 'custom')
    : filter === 'builtin'
      ? styles.filter(item => item.source !== 'custom')
      : styles
  const provider = settings?.coverProvider
  const meta = provider ? providerMeta(provider) : null
  const keyReady = meta ? settings?.[meta.keySetField] : false
  const model = meta ? settings?.[meta.modelField] : null
  const modelName = modelsFor(provider).find(item => item.id === model)?.name ?? model
  const isRedraw = Boolean(diagram.assetId)
  const submit = async event => {
    event.preventDefault()
    if (!style || !keyReady || busy) return
    setBusy(true)
    const ok = await act('inline-diagrams/generate', { id: article.id, diagramId: diagram.id, style })
    setBusy(false)
    if (ok) onClose()
  }
  return <InlineModal label={isRedraw ? '重画正文插图' : '生成正文插图'} onClose={onClose} className="ws-inline-generate-dialog">
    {requestClose => <form className="ws-inline-generate-form" onSubmit={submit}>
      <div className="ws-dialog-head ws-inline-generate-head">
        <div className="ws-inline-generate-title">
          <h2 className="ws-dialog-title">{isRedraw ? '重画 / 换风格' : '生成插图'}</h2>
          {diagram.title ? <span className="ws-inline-generate-subject" title={diagram.title}>{diagram.title}</span> : null}
        </div>
        <CloseButton onClose={requestClose} />
      </div>
      <div className="ws-inline-generate-body">
        <CustomInlineTestBanner returnTo="inline-generate" diagramId={diagram.id} />
        <fieldset className="ws-inline-style-gallery" disabled={busy}>
          <div className="ws-inline-style-bar">
            <legend>插图风格</legend>
            {customCount > 0 ? (
              <div className="ws-inline-style-filters" role="tablist" aria-label="按风格来源筛选">
                {[
                  { id: 'all', label: `全部 ${styles.length}` },
                  { id: 'builtin', label: `内置 ${builtinCount}` },
                  { id: 'custom', label: `自定义 ${customCount}` },
                ].map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab.id}
                    className={filter === tab.id ? 'is-on' : ''}
                    onClick={() => setFilter(tab.id)}
                  >{tab.label}</button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="ws-inline-style-grid">
            {visibleStyles.map(item => {
              const isCustom = item.source === 'custom'
              const preview = inlineStylePreviews[item.id] || item.previewUrl
              return <label key={item.id} className={`ws-inline-style-choice ${style === item.id ? 'is-on' : ''} ${isCustom ? 'is-custom' : ''}`}>
                <input type="radio" name="inline-diagram-style" value={item.id} checked={style === item.id} onChange={() => setStyle(item.id)} />
                <span className="ws-inline-style-body">
                  <span className="ws-inline-style-media">
                    {preview ? <img src={preview} alt={`${item.name}预览`} loading="lazy" />
                      : <span className="ws-inline-style-fallback"><strong>{item.name}</strong><small>{isCustom ? '自定义 · 无预览图' : '扩展风格 · 无预览图'}</small></span>}
                    {isCustom ? <span className="ws-cover-badge">自定义</span> : null}
                  </span>
                  <strong title={item.name}>{item.name}</strong>
                </span>
              </label>
            })}
            {filter !== 'builtin' ? (
              <button
                type="button"
                className="ws-inline-style-add"
                disabled={busy || atLimit}
                title={atLimit ? `已达 ${CUSTOM_INLINE_STYLE_LIMITS.maxStyles} 套自定义插图风格上限` : '上传参考图或写诉求，新建自定义插图风格'}
                onClick={() => openCustomInlineStyleWizard({ mode: 'create', returnTo: 'inline-generate', diagramId: diagram.id })}
              >
                <span className="ws-inline-style-add-plus">+</span>
                <strong>{atLimit ? `已达 ${CUSTOM_INLINE_STYLE_LIMITS.maxStyles} 套上限` : '自定义风格'}</strong>
              </button>
            ) : null}
          </div>
        </fieldset>
      </div>
      <div className="ws-dialog-foot ws-inline-generate-foot">
        <div className="ws-inline-generate-meta">
          {settings && !keyReady
            ? <p className="ws-warn">{meta?.authMode === 'subscription' ? '当前提供方尚未登录 ChatGPT 订阅账号。' : meta?.freeModel ? '自定义生图接口还没配置完整（地址、模型和 API Key）。' : '当前提供方还没有 API Key。'}<button type="button" className="ws-link" onClick={() => openSettings('cover')}>去设置</button></p>
            : settings
              ? <p className="ws-muted ws-small">{IMAGE_PROVIDERS[provider]} · {modelName} · 16:9 PNG · {isRedraw ? '重画后原图保留在最近 5 版历史中' : '仅生成一张，不修改正文'}</p>
              : <p className="ws-shimmer ws-small">正在读取生图设置…</p>}
        </div>
        <div className="ws-inline-generate-actions">
          <button type="button" className="ws-btn" disabled={busy} onClick={requestClose}>取消</button>
          <button type="submit" className="ws-btn is-primary" disabled={!style || !keyReady || busy}>{busy ? '正在提交…' : isRedraw ? '重新生成' : '生成插图'}</button>
        </div>
      </div>
    </form>}
  </InlineModal>
}

function ManualDialog({ article, onClose, initialBlockId }) {
  const occupied = new Set((article.inlineDiagrams ?? []).filter(item => item.status !== 'ignored').map(item => item.anchorId))
  const [selectedBlockId, setBlockId] = React.useState(initialBlockId)
  const blockId = article.blocks.some(block => block.id === selectedBlockId && !occupied.has(block.id))
    ? selectedBlockId : article.blocks.find(block => !occupied.has(block.id))?.id
  const initialBlock = article.blocks.find(block => block.id === initialBlockId)
  const [title, setTitle] = React.useState(() => initialBlock ? `第 ${article.blocks.indexOf(initialBlock) + 1} 段配图` : '')
  const [brief, setBrief] = React.useState(() => initialBlock ? initialBlock.text.slice(0, 1500) : '')
  const [busy, setBusy] = React.useState(false)
  const submit = async event => {
    event.preventDefault()
    if (!blockId || !title.trim() || !brief.trim() || busy) return
    const { dialog } = getState()
    setBusy(true)
    const data = await actResult('inline-diagrams/create', { id: article.id, blockId, title, brief })
    setBusy(false)
    if (data?.createdDiagramId && getState().dialog === dialog && data.current?.id === article.id) {
      openDialog('generate', data.createdDiagramId)
    }
  }
  return <InlineModal label="手动添加正文插图" onClose={onClose}>
    {requestClose => <form onSubmit={submit}>
      <div className="ws-dialog-head"><h2 className="ws-dialog-title">手动添加插图</h2><CloseButton onClose={requestClose} /></div>
      <p className="ws-muted ws-small">选一个正文段落，写下插图标题和画面说明，下一步会进入现有风格选择与生成流程。{initialBlock ? '已带入目标段落，请按需要修改画面说明。' : ''}</p>
      <label className="ws-field"><span>目标段落</span>
        <select value={blockId ?? ''} disabled={!blockId || busy} onChange={event => setBlockId(event.target.value)}>
          {!blockId ? <option value="">没有可用段落</option> : null}
          {article.blocks.map((block, index) => <option key={block.id} value={block.id} disabled={occupied.has(block.id)}>第 {index + 1} 段{occupied.has(block.id) ? '（已有插图候选）' : ''}：{block.text.replace(/\s+/g, ' ').slice(0, 80)}</option>)}
        </select>
      </label>
      <label className="ws-field"><span>插图标题</span><input value={title} maxLength={60} onChange={event => setTitle(event.target.value)} placeholder="例如：三个模块如何协作" /></label>
      <label className="ws-field"><span>画面说明</span><textarea value={brief} maxLength={1500} rows={5} onChange={event => setBrief(event.target.value)} placeholder="描述画面要表达的关系、结构、方向或重点元素" /></label>
      <div className="ws-dialog-foot"><button type="button" className="ws-btn" disabled={busy} onClick={requestClose}>取消</button><button type="submit" className="ws-btn is-primary" disabled={!blockId || !title.trim() || !brief.trim() || busy}>{busy ? '正在创建…' : '继续选择风格'}</button></div>
    </form>}
  </InlineModal>
}

function BlockDialog({ article, diagram, onClose, initialBlockId }) {
  const preferredId = diagram?.anchorId ?? initialBlockId
  const [blockId, setBlockId] = React.useState(article.blocks.some(block => block.id === preferredId) ? preferredId : article.blocks[0]?.id)
  const [busy, setBusy] = React.useState(false)
  const submit = async event => {
    event.preventDefault()
    if (!blockId || busy) return
    setBusy(true)
    const ok = await act(diagram ? 'inline-diagrams/reanchor' : 'inline-diagrams/analyze', { id: article.id, blockId, ...(diagram ? { diagramId: diagram.id } : {}) })
    setBusy(false)
    if (ok) {
      if (!diagram && initialBlockId) setState({ illustrationFocus: { articleId: article.id, blockId, at: Date.now() } })
      onClose()
    }
  }
  return <InlineModal label={diagram ? '重新选择插图位置' : '指定段落分析'} onClose={onClose}>
    {requestClose => <form onSubmit={submit}>
      <div className="ws-dialog-head"><h2 className="ws-dialog-title">{diagram ? '重新选位置' : '指定段落'}</h2><CloseButton onClose={requestClose} /></div>
      {diagram?.assetId ? <p className="ws-warn">只改变插入位置，旧图不会根据新段落重新生成。</p> : <p className="ws-muted ws-small">只分析所选段落的已保存内容，最多补充一条建议。</p>}
      {!diagram && initialBlockId ? <button type="button" className="ws-link" disabled={busy} onClick={() => {
        setState({ dialog: { type: 'inline-diagram', mode: 'manual', blockId } })
      }}>自己填写画面说明</button> : null}
      <div className="ws-inline-block-picker">
        {article.blocks.map((block, index) => <label key={block.id} className={blockId === block.id ? 'is-on' : ''}>
          <input type="radio" name="inline-block" value={block.id} checked={blockId === block.id} onChange={() => setBlockId(block.id)} />
          <strong>第 {index + 1} 段</strong><span>{block.text.replace(/\s+/g, ' ').slice(0, 140)}</span>
        </label>)}
      </div>
      <div className="ws-dialog-foot"><button type="button" className="ws-btn" disabled={busy} onClick={requestClose}>取消</button><button type="submit" className="ws-btn is-primary" disabled={!blockId || busy}>{busy ? '正在提交…' : diagram ? '保存位置' : '分析这一段'}</button></div>
    </form>}
  </InlineModal>
}

function InsertDialog({ article, diagram, cloudinaryReady, onClose }) {
  const [acceptStale, setAcceptStale] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const canInsert = cloudinaryReady || Boolean(diagram.publicUrl)
  const submit = async event => {
    event.preventDefault()
    if (!canInsert || !diagram.currentAnchorHash || (diagram.stale && !acceptStale) || busy) return
    setBusy(true)
    const ok = await act('inline-diagrams/insert', { id: article.id, diagramId: diagram.id, expectedAnchorHash: diagram.currentAnchorHash, acceptStale })
    setBusy(false)
    if (ok) onClose()
  }
  return <InlineModal label="确认插入正文插图" onClose={onClose}>
    {requestClose => <form onSubmit={submit}>
      <div className="ws-dialog-head"><h2 className="ws-dialog-title">确认插入正文</h2><CloseButton onClose={requestClose} /></div>
      <img className="ws-inline-confirm-image" src={imageUrl(article, diagram)} alt={diagram.title} />
      <div className="ws-inline-target"><strong>插入到第 {diagram.anchorNumber} 段后</strong><p>{diagram.anchorExcerpt}</p></div>
      <p className="ws-muted ws-small">{diagram.publicUrl ? '这张图片已有可发表的图床地址，本次直接复用，不会重复上传。' : '图床去向：设置中选用的图床。取得可发表的 HTTPS 地址后，才会在正文中插入普通 Markdown 图片。'}</p>
      {diagram.stale ? <label className="ws-inline-stale"><input type="checkbox" checked={acceptStale} onChange={event => setAcceptStale(event.target.checked)} />段落已改动，我确认继续使用这张按原文生成的旧图</label> : null}
      {!canInsert ? <p className="ws-warn">尚未配置图床。图片已保留，配置后可以直接插入。<button type="button" className="ws-link" onClick={() => openSettings('storage')}>去设置</button></p> : null}
      <div className="ws-dialog-foot">
        <a className="ws-btn" href={imageUrl(article, diagram, true)} download={`${diagram.title || '正文插图'}.png`}>下载生成图</a>
        <button type="button" className="ws-btn" disabled={busy} onClick={requestClose}>取消</button>
        <button type="submit" className="ws-btn is-primary" disabled={!canInsert || (diagram.stale && !acceptStale) || busy}>{busy ? '正在上传并核对…' : '确认插入'}</button>
      </div>
    </form>}
  </InlineModal>
}

function PreviewDialog({ article, diagram, onClose }) {
  const pending = useStudio(s => s.pending)
  const busy = Boolean(article.inlineDiagramJob)
  const isInserted = diagram.status === 'inserted'
  const versions = React.useMemo(() => {
    const list = Array.isArray(diagram.history) ? diagram.history.filter(item => item?.assetId) : []
    const currentFallback = diagram.assetId ? {
      assetId: diagram.assetId,
      style: diagram.style,
      styleName: diagram.styleName,
      provider: diagram.provider,
      model: diagram.model,
    } : null
    if (!list.length) return currentFallback ? [currentFallback] : []
    if (currentFallback && !list.some(item => item.assetId === currentFallback.assetId)) {
      return [...list, currentFallback]
    }
    return list
  }, [diagram.history, diagram.assetId, diagram.style, diagram.styleName, diagram.provider, diagram.model])

  const [previewAssetId, setPreviewAssetId] = React.useState(diagram.assetId)
  const [switching, setSwitching] = React.useState(false)

  React.useEffect(() => {
    setPreviewAssetId(diagram.assetId)
  }, [diagram.id])

  React.useEffect(() => {
    if (versions.length && !versions.some(item => item.assetId === previewAssetId)) {
      setPreviewAssetId(diagram.assetId || versions[versions.length - 1].assetId)
    }
  }, [versions, previewAssetId, diagram.assetId])

  const activeIndex = Math.max(0, versions.findIndex(item => item.assetId === previewAssetId))
  const activeVersion = versions[activeIndex] ?? versions[0]
  const multi = versions.length > 1
  const isCurrent = !activeVersion || activeVersion.assetId === diagram.assetId

  React.useEffect(() => {
    if (!multi) return
    const onKeyDown = event => {
      if (event.key === 'ArrowLeft' && activeIndex > 0) {
        event.preventDefault()
        setPreviewAssetId(versions[activeIndex - 1].assetId)
      } else if (event.key === 'ArrowRight' && activeIndex < versions.length - 1) {
        event.preventDefault()
        setPreviewAssetId(versions[activeIndex + 1].assetId)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [multi, activeIndex, versions])

  const styleName = article.inlineDiagramStyles?.find(style => style.id === activeVersion?.style)?.name || activeVersion?.styleName
  const engineSpec = [IMAGE_PROVIDERS[activeVersion?.provider], activeVersion?.model].filter(Boolean).join(' · ')
  const metaParts = [
    diagram.anchorNumber ? `第 ${diagram.anchorNumber} 段后` : null,
    KIND_NAMES[diagram.kind] ?? diagram.kind,
    styleName,
    engineSpec,
  ].filter(Boolean)
  const pad2 = n => String(n).padStart(2, '0')

  const adoptVersion = async () => {
    if (!activeVersion || isCurrent || isInserted || busy || Boolean(pending) || switching) return
    setSwitching(true)
    await act('inline-diagrams/select-version', { id: article.id, diagramId: diagram.id, assetId: activeVersion.assetId })
    setSwitching(false)
  }

  return <InlineModal label={`预览插图：${diagram.title}`} onClose={onClose} className="ws-inline-preview-dialog">
    {requestClose => <div className="ws-il-pv">
      <header className="ws-il-pv-head">
        <div className="ws-il-pv-heading">
          <h2 className="ws-il-pv-title">{diagram.title}</h2>
          {metaParts.length ? (
            <p className="ws-il-pv-meta" title={metaParts.join(' · ')}>
              {metaParts.map((part, idx) => (
                <React.Fragment key={idx}>
                  {idx > 0 ? <span className="ws-il-sep" aria-hidden="true">·</span> : null}
                  <span>{part}</span>
                </React.Fragment>
              ))}
            </p>
          ) : null}
        </div>
        <div className="ws-il-pv-head-right">
          {multi ? (
            <div className="ws-il-pv-counter">
              <span className={`ws-il-pv-state${isCurrent ? ' is-current' : ''}`}>
                <i aria-hidden="true" />
                {isCurrent ? '当前选用' : '历史对比'}
              </span>
              <span className="ws-il-pv-index">
                <b>{pad2(activeIndex + 1)}</b> / {pad2(versions.length)}
              </span>
            </div>
          ) : null}
          <CloseButton onClose={requestClose} />
        </div>
      </header>

      <div className="ws-il-pv-canvas">
        {multi ? (
          <button
            type="button"
            className="ws-il-pv-nav is-prev"
            disabled={activeIndex <= 0}
            aria-label="上一版（左方向键）"
            title="上一版（←）"
            onClick={() => setPreviewAssetId(versions[activeIndex - 1].assetId)}
          >
            <IlIcon name="prev" size={16} />
          </button>
        ) : null}

        <figure className="ws-il-pv-frame">
          <img
            key={activeVersion?.assetId}
            className="ws-inline-full-image ws-il-pv-img"
            src={imageUrl(article, diagram, false, activeVersion?.assetId)}
            alt={diagram.title}
          />
        </figure>

        {multi ? (
          <button
            type="button"
            className="ws-il-pv-nav is-next"
            disabled={activeIndex >= versions.length - 1}
            aria-label="下一版（右方向键）"
            title="下一版（→）"
            onClick={() => setPreviewAssetId(versions[activeIndex + 1].assetId)}
          >
            <IlIcon name="next" size={16} />
          </button>
        ) : null}
      </div>

      <footer className="ws-il-pv-dock">
        <div className="ws-il-pv-dock-left">
          {multi ? (
            <div className="ws-il-pv-strip" role="listbox" aria-label="切换预览历史版本">
              {versions.map((ver, idx) => {
                const isViewing = ver.assetId === activeVersion?.assetId
                const isAdopted = ver.assetId === diagram.assetId
                const verStyle = article.inlineDiagramStyles?.find(s => s.id === ver.style)?.name || ver.styleName || '插图'
                return (
                  <button
                    key={ver.assetId}
                    type="button"
                    role="option"
                    aria-selected={isViewing}
                    className={`ws-il-pv-thumb${isViewing ? ' is-viewing' : ''}${isAdopted ? ' is-adopted' : ''}`}
                    title={`第 ${idx + 1} 版 · ${verStyle}${isAdopted ? '（当前选用）' : ''}`}
                    onClick={() => setPreviewAssetId(ver.assetId)}
                  >
                    <img src={imageUrl(article, diagram, false, ver.assetId)} alt={`第 ${idx + 1} 版`} loading="lazy" decoding="async" />
                    <span className="ws-il-pv-thumb-no">{pad2(idx + 1)}</span>
                    {isAdopted ? <i className="ws-il-pv-thumb-dot" aria-label="当前选用" /> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <span className="ws-il-pv-hint">16:9 高清原图 · PNG</span>
          )}
        </div>

        <div className="ws-il-pv-actions">
          {multi && !isCurrent ? (
            isInserted ? (
              <span className="ws-il-pv-locked">已插入正文，删正文图后可切换</span>
            ) : (
              <button
                type="button"
                className="ws-il-primary ws-il-pv-adopt"
                disabled={busy || Boolean(pending) || switching}
                onClick={adoptVersion}
              >
                {switching ? '正在切换…' : '设为当前版本'}
              </button>
            )
          ) : null}
          <a
            className="ws-il-pv-dl"
            href={imageUrl(article, diagram, true, activeVersion?.assetId)}
            download={`${diagram.title || '正文插图'}${multi ? `-v${activeIndex + 1}` : ''}.png`}
          >
            <IlIcon name="download" size={14} />
            <span>下载 PNG</span>
          </a>
          <button type="button" className="ws-il-pv-close" onClick={requestClose}>关闭</button>
        </div>
      </footer>
    </div>}
  </InlineModal>
}

export function InlineDiagramDialog({ article, cloudinaryReady }) {
  const dialog = useStudio(s => s.dialog)
  const onClose = () => setState({ dialog: null })
  const diagram = dialog.diagramId ? article.inlineDiagrams?.find(item => item.id === dialog.diagramId) : null
  if (dialog.mode === 'blocks') return <BlockDialog article={article} initialBlockId={dialog.blockId} onClose={onClose} />
  if (dialog.mode === 'manual') return <ManualDialog article={article} initialBlockId={dialog.blockId} onClose={onClose} />
  if (!diagram) return null
  if (dialog.mode === 'reanchor') return <BlockDialog article={article} diagram={diagram} onClose={onClose} />
  if (dialog.mode === 'generate') return <GenerateDialog article={article} diagram={diagram} onClose={onClose} />
  if (dialog.mode === 'insert') return <InsertDialog article={article} diagram={diagram} cloudinaryReady={cloudinaryReady} onClose={onClose} />
  return <PreviewDialog article={article} diagram={diagram} onClose={onClose} />
}

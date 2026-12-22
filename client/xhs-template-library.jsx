import React from 'react'
import { createPortal } from 'react-dom'
import { hasPersonalTemplateSource, locatePersonalTemplateSource } from './newspic-template-model.js'
import { apiUrl } from './runtime.js'

export { hasPersonalTemplateSource, locatePersonalTemplateSource }

const ROLE_LABELS = {
  cover: '封面',
  interior: '内页',
  end: '尾页',
  quote: '金句',
}

const LAYOUT_KIND_LABELS = {
  cover: '主视觉',
  compare: '对比分栏',
  steps: '步骤流程',
  metrics: '数据看板',
  grid: '网格卡片',
  list: '要点清单',
  quote: '金句留白',
  end: '收尾行动',
}

function formatLayoutChipLabel(layout = {}) {
  const role = ROLE_LABELS[layout.role] || layout.role || '内页'
  const raw = String(layout.pattern || '').trim().toLowerCase()
  const head = raw.split(/[-_\s]+/)[0] || ''
  const archetype = LAYOUT_KIND_LABELS[head] || ''
  const slots = new Set((Array.isArray(layout.regions) ? layout.regions : []).map(r => r?.slot).filter(Boolean))
  const hasImage = Boolean(layout.requiresImage || slots.has('image') || raw.includes('image'))
  const hasArt = Boolean(slots.has('art') || raw.includes('art'))
  const parts = []
  if (archetype) parts.push(archetype)
  if (hasImage) parts.push('配图')
  else if (hasArt) parts.push('插画')
  else if (!parts.length) parts.push('纯文字')
  return `${role} · ${parts.join(' + ')}`
}

export function buildStyleInputKey(articleId, mode = 'auto', targetId = '') {
  return JSON.stringify([String(articleId ?? ''), String(mode ?? 'auto'), String(targetId ?? '')])
}

export function sortPersonalTemplates(templates = []) {
  return [...(Array.isArray(templates) ? templates : [])].sort((a, b) => {
    const aUsed = a?.lastUsedAt ? Date.parse(a.lastUsedAt) : 0
    const bUsed = b?.lastUsedAt ? Date.parse(b.lastUsedAt) : 0
    if (aUsed !== bUsed) return bUsed - aUsed
    const aCreated = a?.createdAt ? Date.parse(a.createdAt) : 0
    const bCreated = b?.createdAt ? Date.parse(b.createdAt) : 0
    if (aCreated !== bCreated) return bCreated - aCreated
    return String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
  })
}

function previewSrc(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return ''
  if (/^(?:https?:|blob:|data:)/i.test(rawUrl)) return rawUrl
  const rel = rawUrl.replace(/^\/?dsh-xiaoyue-write-flow\//, '')
  return apiUrl(rel)
}

function statusMeta(status) {
  if (status === 'ready') return { icon: '✦', text: '增强版', cls: 'is-ready' }
  if (status === 'queued' || status === 'running') return { icon: '◌', text: '提炼中', cls: 'is-busy' }
  if (status === 'failed') return { icon: '!', text: '基础版 · 提炼未完成', cls: 'is-warn' }
  return { icon: '◇', text: '基础版', cls: 'is-basic' }
}

function PaletteSwatchFallback({ palette = {}, tweaks = null, roleLabel = '' }) {
  const paper = tweaks?.surface || palette?.paper || '#F6F7FA'
  const ink = tweaks?.ink || palette?.ink || '#14151A'
  const accent = tweaks?.accent || palette?.primary || '#127C64'
  const accent2 = tweaks?.accent2 || palette?.accent || accent
  return (
    <div className="ws-xpt-swatch-fallback" style={{ background: paper, color: ink }}>
      <span className="ws-xpt-swatch-bar is-title" style={{ background: ink }} />
      <span className="ws-xpt-swatch-bar is-sub" style={{ background: accent }} />
      <div className="ws-xpt-swatch-dots">
        <i style={{ background: accent }} />
        <i style={{ background: accent2 }} />
        <i style={{ background: ink }} />
      </div>
      {roleLabel ? <span className="ws-xpt-swatch-role">{roleLabel}</span> : null}
    </div>
  )
}

function SafePreviewThumb({ url, alt, palette, tweaks, roleLabel }) {
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => { setFailed(false) }, [url])
  const src = previewSrc(url)
  if (!src || failed) {
    return <PaletteSwatchFallback palette={palette} tweaks={tweaks} roleLabel={roleLabel} />
  }
  return (
    <img
      src={src}
      alt={alt}
      className="ws-xpt-preview-img"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

export function XhsTemplateDetailDialog({
  template,
  loading = false,
  sourceAvailable = false,
  onClose,
  onSelect,
  onRename,
  onDelete,
  onLocateSource,
  onResampleSource,
  returnFocusTo = null,
}) {
  const [renaming, setRenaming] = React.useState(false)
  const [nameInput, setNameInput] = React.useState(template?.name || '')
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    setNameInput(template?.name || '')
    setRenaming(false)
    setConfirmDelete(false)
    setError('')
  }, [template?.id, template?.revision, template?.name])

  React.useEffect(() => {
    if (!template) return undefined
    const onKey = ev => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        onClose?.()
        returnFocusTo?.current?.focus?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [template, onClose, returnFocusTo])

  if (!template) return null

  const availableRoles = ['cover', 'interior', 'end'].filter(role => (
    template.previews?.[role]
    || template.layoutRoles?.includes(role)
    || template.spec?.layouts?.some(l => l.role === role)
  ))
  const meta = statusMeta(template.status || template.extraction?.status)
  const paletteEntries = Object.entries(template.spec?.palette || template.palette || {}).filter(([, v]) => Boolean(v))
  const motifs = Array.isArray(template.spec?.motifs) ? template.spec.motifs : []
  const layouts = Array.isArray(template.spec?.layouts) ? template.spec.layouts : []

  const handleRenameSubmit = async ev => {
    ev?.preventDefault?.()
    const clean = nameInput.trim()
    if (!clean || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await onRename?.({ id: template.id, name: clean, expectedRevision: template.revision })
      if (res?.outcome === 'conflict') {
        setError(res.error || '模板版本已更新，已为你刷新最新内容。')
      } else if (res?.outcome === 'not_found') {
        setError('模板已不存在。')
      } else {
        setRenaming(false)
      }
    } catch (err) {
      setError(err?.message || '重命名失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteConfirm = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = await onDelete?.({ id: template.id, expectedRevision: template.revision })
      if (res?.outcome === 'conflict') {
        setError(res.error || '模板版本已更新，请刷新后再试。')
        setConfirmDelete(false)
      } else {
        onClose?.()
        returnFocusTo?.current?.focus?.()
      }
    } catch (err) {
      setError(err?.message || '删除失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const dialogNode = (
    <div
      className="ws-xpt-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`模板详情：${template.name}`}
      onClick={event => {
        event.stopPropagation()
        if (event.target === event.currentTarget) {
          onClose?.()
          returnFocusTo?.current?.focus?.()
        }
      }}
    >
      <div className="ws-xpt-detail-dialog" onClick={event => event.stopPropagation()}>
        <div className="ws-xpt-detail-head">
          <div className="ws-xpt-detail-title-wrap">
            {renaming ? (
              <form className="ws-xpt-rename-form" onSubmit={handleRenameSubmit}>
                <input
                  type="text"
                  value={nameInput}
                  maxLength={48}
                  aria-label="模板名称"
                  autoFocus
                  onChange={e => setNameInput(e.target.value)}
                />
                <button type="submit" className="ws-xe-btn is-primary" disabled={busy || !nameInput.trim()}>保存</button>
                <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => { setRenaming(false); setNameInput(template.name) }}>取消</button>
              </form>
            ) : (
              <>
                <strong>{template.name}</strong>
                <span className={`ws-xpt-status-pill ${meta.cls}`}>
                  <span aria-hidden="true">{meta.icon}</span>
                  <span>{meta.text}</span>
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            className="ws-cd-icon-btn"
            aria-label="关闭模板详情"
            onClick={() => {
              onClose?.()
              returnFocusTo?.current?.focus?.()
            }}
          >
            ×
          </button>
        </div>

        <div className="ws-xpt-detail-body">
          {error ? <div className="ws-xpt-detail-error" role="alert">{error}</div> : null}
          {template.extraction?.status === 'basic' ? (
            <div className="ws-xpt-detail-note">已保存配色与布局，可直接用于跨文生成。</div>
          ) : null}

          <div className="ws-xpt-detail-previews">
            {availableRoles.map(role => (
              <figure key={role} className="ws-xpt-detail-preview-item" data-detail-role={role}>
                <div className="ws-xpt-preview-frame">
                  <SafePreviewThumb
                    url={template.previews?.[role]}
                    alt={`${template.name} ${ROLE_LABELS[role] || role}样张`}
                    palette={template.spec?.palette || template.palette}
                    tweaks={template.spec?.tweaks || template.tweaks}
                    roleLabel={ROLE_LABELS[role] || role}
                  />
                </div>
                <figcaption>{ROLE_LABELS[role] || role}</figcaption>
              </figure>
            ))}
          </div>

          {loading ? <div className="ws-muted ws-small">正在加载模板详情…</div> : null}

          <div className="ws-xpt-detail-meta">
            <div>
              <span className="ws-xpt-meta-label">配色</span>
              <div className="ws-xpt-palette-row">
                {paletteEntries.map(([k, color]) => (
                  <span key={k} className="ws-xpt-color-chip" title={`${k}: ${color}`}>
                    <i style={{ background: color }} />
                    <span>{color}</span>
                  </span>
                ))}
              </div>
            </div>

            {template.spec?.type ? (
              <div>
                <span className="ws-xpt-meta-label">字样</span>
                <p className="ws-xpt-meta-text">
                  {template.spec.type.title?.size ? `标题 ${template.spec.type.title.size}px` : ''}
                  {template.spec.type.title?.size && template.spec.type.body?.size ? ' · ' : ''}
                  {template.spec.type.body?.size ? `正文 ${template.spec.type.body.size}px` : ''}
                </p>
              </div>
            ) : null}

            {layouts.length ? (
              <div className="ws-xpt-meta-wide">
                <span className="ws-xpt-meta-label">已提取构图（{layouts.length}）</span>
                <div className="ws-xpt-layout-chips">
                  {layouts.map((l, idx) => (
                    <span key={`${l.role}-${l.pattern}-${idx}`} className="ws-xpt-layout-chip">
                      {formatLayoutChipLabel(l)}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {motifs.length ? (
              <div>
                <span className="ws-xpt-meta-label">插画母题</span>
                <ul className="ws-xpt-motif-list">
                  {motifs.map((m, idx) => (
                    <li key={idx}>
                      <strong>{m.name}</strong>
                      {m.variation ? ` — ${m.variation}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {template.extraction ? (
              <div>
                <span className="ws-xpt-meta-label">参考范围</span>
                <p className="ws-xpt-meta-text">
                  已参考 {template.extraction.eligiblePages} / {template.extraction.totalPages} 页
                  {template.extraction.referencePage ? ` · 参考第 ${template.extraction.referencePage} 页` : ''}
                </p>
              </div>
            ) : null}
          </div>

          {confirmDelete ? (
            <div className="ws-xpt-delete-confirm" role="alert">
              <p>确定删除「{template.name}」吗？<strong>已生成的图文仍可编辑和导出。</strong></p>
              <div className="ws-xpt-delete-confirm-actions">
                <button type="button" className="ws-xe-btn is-danger" disabled={busy} onClick={handleDeleteConfirm}>
                  确认删除
                </button>
                <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="ws-xpt-detail-foot">
          <div className="ws-xpt-detail-foot-left">
            {!renaming ? (
              <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => setRenaming(true)}>
                重命名
              </button>
            ) : null}
            {sourceAvailable ? (
              <>
                <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => onLocateSource?.(template)}>
                  查看来源
                </button>
                {onResampleSource ? (
                  <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => onResampleSource(template)}>
                    更换参考页另存
                  </button>
                ) : null}
              </>
            ) : null}
            {!confirmDelete ? (
              <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => setConfirmDelete(true)}>
                删除
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="ws-xe-btn is-primary"
            disabled={busy}
            onClick={() => {
              onSelect?.(template)
              onClose?.()
            }}
          >
            选用此模板
          </button>
        </div>
      </div>
    </div>
  )

  if (typeof document !== 'undefined') {
    const portalRoot = returnFocusTo?.current?.closest?.('.ws-root')
      || document.querySelector('.ws-root')
      || document.body
    return createPortal(dialogNode, portalRoot)
  }
  return dialogNode
}

export function XhsPersonalTemplateLibrary({
  templates = [],
  loading = false,
  selectedId = '',
  disabled = false,
  onSelect,
  onLoadDetail,
  onRename,
  onDelete,
  hasSource = () => false,
  onLocateSource,
  onResampleSource,
}) {
  const [query, setQuery] = React.useState('')
  const [hoveredId, setHoveredId] = React.useState('')
  const [detailTemplate, setDetailTemplate] = React.useState(null)
  const [detailLoading, setDetailLoading] = React.useState(false)
  const detailTriggerRef = React.useRef(null)

  const sorted = React.useMemo(() => sortPersonalTemplates(templates), [templates])
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(tpl => {
      const name = String(tpl.name || '').toLowerCase()
      const tags = (tpl.tags || []).join(' ').toLowerCase()
      return name.includes(q) || tags.includes(q)
    })
  }, [sorted, query])

  const openDetail = async (tpl, triggerEl) => {
    detailTriggerRef.current = triggerEl || null
    setDetailTemplate(tpl)
    if (typeof onLoadDetail !== 'function') return
    setDetailLoading(true)
    try {
      const full = await onLoadDetail(tpl.id)
      if (full) setDetailTemplate(full)
    } finally {
      setDetailLoading(false)
    }
  }

  if (loading && !sorted.length) {
    return <div className="ws-xpt-empty">正在加载我的模板…</div>
  }

  if (!sorted.length) {
    return (
      <div className="ws-xpt-empty" role="status">
        <span className="ws-xpt-empty-star" aria-hidden="true">☆</span>
        <p>在喜欢的自由发挥作品上，点 ☆ 收藏为我的模板</p>
      </div>
    )
  }

  return (
    <div className="ws-xpt-library">
      <div className="ws-xpt-library-bar">
        <input
          type="search"
          className="ws-xpt-search"
          aria-label="搜索我的模板"
          placeholder="按名称或风格标签搜索…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        {selectedId ? (
          <button
            type="button"
            className="ws-xe-btn is-muted"
            disabled={disabled}
            onClick={() => onSelect?.(null)}
          >
            取消选择
          </button>
        ) : null}
      </div>

      {!filtered.length ? (
        <div className="ws-xpt-empty">没有匹配「{query}」的个人模板</div>
      ) : (
        <div className="ws-xpt-grid" role="radiogroup" aria-label="我的小红书个人模板">
          {filtered.map(tpl => {
            const active = selectedId === tpl.id
            const showingInterior = hoveredId === tpl.id && Boolean(tpl.previews?.interior)
            const thumbUrl = showingInterior
              ? tpl.previews.interior
              : (tpl.previews?.cover || tpl.previews?.interior || tpl.previews?.end || '')
            const meta = statusMeta(tpl.status || tpl.extraction?.status)

            return (
              <div
                key={tpl.id}
                className={`ws-xpt-card ${active ? 'is-on' : ''}`}
                onMouseEnter={() => setHoveredId(tpl.id)}
                onMouseLeave={() => setHoveredId(prev => (prev === tpl.id ? '' : prev))}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-template-card={tpl.id}
                  className="ws-xpt-card-main"
                  disabled={disabled}
                  onFocus={() => setHoveredId(tpl.id)}
                  onBlur={() => setHoveredId(prev => (prev === tpl.id ? '' : prev))}
                  onClick={() => onSelect?.(active ? null : tpl)}
                >
                  <div className="ws-xpt-preview-frame">
                    <SafePreviewThumb
                      url={thumbUrl}
                      alt={`${tpl.name} 样张`}
                      palette={tpl.palette}
                      tweaks={tpl.tweaks}
                      roleLabel={showingInterior ? '内页' : '封面'}
                    />
                    {active ? <span className="ws-style-thumb-check" aria-hidden="true">✓</span> : null}
                  </div>
                  <span className="ws-xpt-card-name" title={tpl.name}>{tpl.name}</span>
                  <span className={`ws-xpt-status-pill ${meta.cls}`}>
                    <span aria-hidden="true">{meta.icon}</span>
                    <span>{meta.text}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="ws-xpt-detail-trigger"
                  data-template-detail={tpl.id}
                  aria-label={`查看「${tpl.name}」详情`}
                  onClick={e => {
                    e.stopPropagation()
                    void openDetail(tpl, e.currentTarget)
                  }}
                >
                  详情
                </button>
              </div>
            )
          })}
        </div>
      )}

      <XhsTemplateDetailDialog
        template={detailTemplate}
        loading={detailLoading}
        sourceAvailable={Boolean(detailTemplate && hasSource(detailTemplate.source))}
        onClose={() => setDetailTemplate(null)}
        onSelect={tpl => onSelect?.(tpl)}
        onRename={async args => {
          const res = await onRename?.(args)
          if (res?.template) setDetailTemplate(prev => (prev ? { ...prev, ...res.template } : res.template))
          else if (res?.outcome === 'conflict' && onLoadDetail) {
            const fresh = await onLoadDetail(args.id)
            if (fresh) setDetailTemplate(fresh)
          }
          return res
        }}
        onDelete={async args => {
          const res = await onDelete?.(args)
          if (res?.outcome === 'deleted' && selectedId === args.id) onSelect?.(null)
          return res
        }}
        onLocateSource={tpl => {
          setDetailTemplate(null)
          onLocateSource?.(tpl)
        }}
        onResampleSource={onResampleSource ? tpl => {
          setDetailTemplate(null)
          onResampleSource(tpl)
        } : null}
        returnFocusTo={detailTriggerRef}
      />
    </div>
  )
}

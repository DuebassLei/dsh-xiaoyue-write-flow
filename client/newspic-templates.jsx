import React from 'react'
import { apiUrl } from './runtime.js'
import { selectTemplateOption, templateMode } from './newspic-template-model.js'
import { StyleTemplateThumbnail } from './xhs-style-thumbs.jsx'

const SHORT_STYLE_LABELS = {
  swiss: '瑞士大字报',
  newyorker: '复古报纸',
  monocle: 'Monocle',
  manual: '工业手册',
  notebook: '红笔手账',
  tech: '工程报告',
  editorial: '编辑画报',
  vinyl: '黑胶 Zine',
  alpine: '瑞士山岳',
  shanshui: '青绿山水',
}

function previewUrl(rawUrl) {
  if (!rawUrl) return ''
  if (/^(https?:|data:|blob:)/.test(rawUrl)) return rawUrl
  return apiUrl(String(rawUrl).replace(/^\/?wechat-studio\//, ''))
}

function PersonalTemplatePreview({ tpl }) {
  const [broken, setBroken] = React.useState(false)
  const src = previewUrl(tpl?.previews?.cover)
  const palette = tpl?.palette || {}
  const paper = palette.paper || '#f6f2ea'
  const ink = palette.ink || '#1d1b18'
  const accent = palette.accent || '#2f6f55'

  if (src && !broken) {
    return (
      <img
        className="ws-newspic-specimen-img"
        src={src}
        alt=""
        loading="lazy"
        onError={() => setBroken(true)}
      />
    )
  }

  return (
    <div
      className="ws-newspic-specimen-swatch"
      style={{ '--sw-paper': paper, '--sw-ink': ink, '--sw-accent': accent }}
      aria-hidden="true"
    >
      <span className="ws-newspic-specimen-swatch-bar" />
      <span className="ws-newspic-specimen-swatch-title">{(tpl?.name || '模板').slice(0, 6)}</span>
      <span className="ws-newspic-specimen-swatch-lines">
        <i />
        <i />
      </span>
    </div>
  )
}

function SpecimenCheckSeal() {
  return (
    <span className="ws-newspic-specimen-check" aria-hidden="true">
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
        <path d="M2.5 6.2L5 8.7L9.5 3.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

export function NewspicTemplatesStrip({
  builtInKits = [],
  personalTemplates = [],
  selection = {},
  onSelect,
  onOpenAll,
}) {
  const mode = templateMode(selection)
  const railRef = React.useRef(null)
  const [scrollState, setScrollState] = React.useState({ left: false, right: false })

  const syncScroll = React.useCallback(() => {
    const el = railRef.current
    if (!el) return
    const left = el.scrollLeft > 4
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    setScrollState(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  React.useEffect(() => {
    syncScroll()
    const el = railRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(syncScroll)
    ro.observe(el)
    return () => ro.disconnect()
  }, [syncScroll, builtInKits.length, personalTemplates.length])

  const nudgeRail = delta => {
    railRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }

  let activeCaption = '按主题自动匹配版式、字形与纸色'
  if (mode === 'kit') {
    const kit = builtInKits.find(k => k.id === selection.kit)
    if (kit) activeCaption = kit.tagline ? `${kit.label} · ${kit.tagline}` : (kit.label || kit.id)
  } else if (mode === 'personal') {
    const tpl = personalTemplates.find(t => t.id === selection.templateId)
    if (tpl) activeCaption = `我的模板 · ${tpl.name}`
  }

  return (
    <section className="ws-newspic-templates" aria-label="视觉风格">
      <div className="ws-newspic-templates-head">
        <div className="ws-newspic-templates-heading">
          <span className="ws-newspic-templates-label">视觉风格</span>
          <span className="ws-newspic-templates-sep" aria-hidden="true" />
          <span className="ws-newspic-templates-caption" title={activeCaption}>{activeCaption}</span>
        </div>
        <div className="ws-newspic-templates-tools">
          {mode !== 'auto' ? (
            <button
              type="button"
              className="ws-newspic-templates-reset"
              onClick={() => onSelect?.(selectTemplateOption(selection, { kind: 'auto' }))}
            >
              恢复智能匹配
            </button>
          ) : null}
          {onOpenAll ? (
            <button type="button" className="ws-newspic-templates-reset" onClick={onOpenAll}>全部模板</button>
          ) : null}
          {scrollState.left || scrollState.right ? (
            <div className="ws-newspic-rail-nav" aria-hidden="true">
              <button
                type="button"
                className="ws-newspic-rail-arrow"
                disabled={!scrollState.left}
                tabIndex={-1}
                aria-label="向左浏览风格"
                onClick={() => nudgeRail(-260)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                className="ws-newspic-rail-arrow"
                disabled={!scrollState.right}
                tabIndex={-1}
                aria-label="向右浏览风格"
                onClick={() => nudgeRail(260)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className={`ws-newspic-rail-wrap${scrollState.left ? ' has-left' : ''}${scrollState.right ? ' has-right' : ''}`}
      >
        <div
          ref={railRef}
          className="ws-newspic-templates-rail"
          role="radiogroup"
          aria-label="选择视觉风格"
          onScroll={syncScroll}
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'auto'}
            title="智能匹配 — 按主题自动选版式与纸色"
            className={`ws-newspic-specimen${mode === 'auto' ? ' is-selected' : ''}`}
            onClick={() => onSelect?.(selectTemplateOption(selection, { kind: 'auto' }))}
          >
            <span className="ws-newspic-specimen-frame">
              <StyleTemplateThumbnail id="auto" />
              {mode === 'auto' ? <SpecimenCheckSeal /> : null}
            </span>
            <span className="ws-newspic-specimen-name">智能匹配</span>
          </button>

          {builtInKits.map(kit => {
            const active = mode === 'kit' && selection.kit === kit.id
            const shortName = SHORT_STYLE_LABELS[kit.id] || kit.label || kit.id
            const tip = kit.tagline ? `${kit.label} — ${kit.tagline}` : (kit.label || kit.id)
            return (
              <button
                key={kit.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={tip}
                className={`ws-newspic-specimen${active ? ' is-selected' : ''}`}
                onClick={() => onSelect?.(selectTemplateOption(selection, { kind: 'kit', kit: kit.id }))}
              >
                <span className="ws-newspic-specimen-frame">
                  <StyleTemplateThumbnail id={kit.id} />
                  {active ? <SpecimenCheckSeal /> : null}
                </span>
                <span className="ws-newspic-specimen-name">{shortName}</span>
              </button>
            )
          })}

          {personalTemplates.length > 0 ? (
            <span className="ws-newspic-specimen-divider" aria-hidden="true" />
          ) : null}

          {personalTemplates.map(tpl => {
            const active = mode === 'personal' && selection.templateId === tpl.id
            return (
              <button
                key={tpl.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={`我的模板 · ${tpl.name}`}
                className={`ws-newspic-specimen is-personal${active ? ' is-selected' : ''}`}
                onClick={() => onSelect?.(selectTemplateOption(selection, {
                  kind: 'personal',
                  templateId: tpl.id,
                  templateRevision: tpl.revision ?? null,
                }))}
              >
                <span className="ws-newspic-specimen-frame">
                  <PersonalTemplatePreview tpl={tpl} />
                  <span className="ws-newspic-specimen-mine" aria-hidden="true">自建</span>
                  {active ? <SpecimenCheckSeal /> : null}
                </span>
                <span className="ws-newspic-specimen-name">{tpl.name}</span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}

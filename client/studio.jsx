import React from 'react'
import { apiUrl, getApiTransport } from './runtime.js'
import { PromptLibrary } from './prompt-library.jsx'
import { CharacterEditor } from './character-editor.jsx'
import { StoryCast } from './story-cast.jsx'
import { ConsistencyCheck } from './consistency.jsx'
import { SceneLibrary } from './scene-library.jsx'
import { BookExport } from './book-export.jsx'
import { StudioBoardCanvas } from './studio-canvas.jsx'
import { confirmAction, copyText, postJson, saveSettings, toast } from './state.js'
import { brushRadius, maskDataUrl, renderMaskOverlay } from './canvas-mask.js'
import {
  COMIC_CHARACTER_LIMIT, COMIC_LAYOUT_MODE_OPTIONS, COMIC_LAYOUT_RECOMMENDATIONS, COMIC_TOGGLE_OPTIONS,
  SERIES_LAYOUT_MODE_OPTIONS, STUDIO_MODE_GUIDES, STUDIO_MODES_VIEW, applyPayload, catalogListFor, clampComicCount, clampSeriesCount,
  comicCharacterPayloads, comicPagePayload, createComicCharacter, createComicPage, createDraftCard, createModePrompts, patchModePrompts,
  attributionText, describePack, draftCardPayload, editPayload, filterCatalogItems, firstModelFor, groupOptions, jobModeLabel,
  layoutVariantLabel, layoutVariantOptions, moveDraftCard, normalizeLayoutVariant, providerModelList, studioScreenState, studioStateError,
  parseImportedRecipe, pickStageItem, progressLabel, recommendedText, selectionName, shareRecipeText,
  stitchFilename, studioImageUrl, studioVersionUrl,
  isCurrentStudioEdit, resultCanvasDrag, resultCanvasFit, studioJobMode, studioStatusLabel, validateComicCharacters, validateComicPages, validateDraftCards, zipFilename,
} from './studio-model.js'

const STUDIO_REQUEST_TIMEOUT_MS = 20_000

function withTimeout(promise, ms = STUDIO_REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('图室请求超时，请稍后重试')), ms)
    Promise.resolve(promise).then(
      value => { clearTimeout(timer); resolve(value) },
      err => { clearTimeout(timer); reject(err) },
    )
  })
}

// 与 client/state.js 的 request() 保持一致：优先走宿主注入的 transport，原生 fetch 带超时。
async function getJson(path) {
  const transport = getApiTransport()
  if (transport) return withTimeout(Promise.resolve().then(() => transport(path)))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STUDIO_REQUEST_TIMEOUT_MS)
  let res
  try {
    res = await fetch(apiUrl(path), { signal: controller.signal })
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('图室请求超时，请稍后重试')
    throw new Error('无法连接图室服务，请确认应用正在运行后重试')
  } finally {
    clearTimeout(timer)
  }
  let body = null
  try { body = await res.json() } catch { /* 非 JSON 响应 */ }
  if (!res.ok) throw new Error(body?.error || `请求失败（${res.status}）`)
  if (!body || typeof body !== 'object') throw new Error('图室接口返回异常，请稍后重试')
  return body
}

const newId = () => `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const KIND_LABELS = { style: '画风', layout: '图型', color: '主题色', tone: '影调' }
const KIND_GROUP_LABELS = { style: '画风风格', layout: '版式类型', color: '色系分组', tone: '影调分组' }

function recipeFromDefaults(options) {
  const d = options?.defaults ?? {}
  return {
    provider: d.provider || 'ark',
    model: d.model || '',
    resolution: d.resolution || '2K',
    ratio: d.ratio || '1:1',
    mode: d.mode || 'graphic-text',
    style: d.style || '',
    style2: d.style2 || '',
    fusion: d.fusion === true,
    layout: d.layout || 'none',
    layoutVariant: normalizeLayoutVariant(d.layoutVariant, 1),
    color: d.color || '',
    tone: d.tone || '',
    whitespace: d.whitespace || 'none',
    language: d.language || 'auto',
    extra: d.extra || '',
    mood: d.mood || '',
    comic: { narration: true, bubble: true, characterRefs: [] },
  }
}

function packImageUrl(kind, id) {
  return apiUrl(`studio/pack-image?${new URLSearchParams({ kind, id: String(id ?? '') }).toString()}`)
}

function Thumb({ kind, id, alt }) {
  const [failed, setFailed] = React.useState(false)
  if (failed) return <span className="ws-studio-thumb-fallback" aria-hidden="true">{String(id ?? '').slice(0, 2)}</span>
  return (
    <img
      className="ws-studio-thumb"
      src={packImageUrl(kind, id)}
      alt={alt || id}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

function Picker({ kind, catalog, current, onCancel, onConfirm, hideSpecial = false, hideAuto = false, sbOnly = false }) {
  const all = React.useMemo(() => catalogListFor(catalog, kind), [catalog, kind])
  const list = React.useMemo(
    () => (sbOnly ? all.filter(item => /^SB-\d{3}$/.test(String(item?.id ?? ''))) : all),
    [all, sbOnly],
  )
  const groups = React.useMemo(() => groupOptions(list), [list])
  const [group, setGroup] = React.useState('all')
  const [search, setSearch] = React.useState('')
  const [pending, setPending] = React.useState(current || '')
  const filtered = React.useMemo(() => filterCatalogItems(list, { group, search }), [list, group, search])
  const title = KIND_LABELS[kind] || '素材'
  const fixedOptions = kind === 'layout' && !hideSpecial
    ? [{ id: 'none', name: '不指定图型' }, ...(hideAuto ? [] : [{ id: 'auto', name: 'AI 自动图型' }])]
    : []

  React.useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <div className="ws-studio-modal" role="dialog" aria-modal="true" aria-label={`选择${title}`}>
        <header className="ws-studio-modal-head">
          <h3>选择{title}</h3>
          <input
            className="ws-studio-input ws-studio-search"
            type="search"
            value={search}
            placeholder={`搜索${KIND_GROUP_LABELS[kind] || '编号'}或名称`}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={`搜索${title}编号或名称`}
          />
          <button type="button" className="ws-btn ws-btn-line" onClick={onCancel}>关闭</button>
        </header>
        <div className="ws-studio-group-tabs" role="tablist" aria-label={`${title}分组`}>
          {groups.map(g => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={group === g.id}
              className={`ws-studio-chip${group === g.id ? ' is-active' : ''}`}
              onClick={() => setGroup(g.id)}
            >{g.label}</button>
          ))}
        </div>
        <div className="ws-studio-picker-body">
          {fixedOptions.length ? (
            <div className="ws-studio-fixed-row">
              {fixedOptions.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ws-studio-fixed-btn${pending === opt.id ? ' is-active' : ''}`}
                  onClick={() => setPending(opt.id)}
                >{opt.id} · {opt.name}</button>
              ))}
            </div>
          ) : null}
          {filtered.length ? (
            <div className="ws-studio-picker-grid">
              {filtered.map(item => {
                const active = pending === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`ws-studio-card${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setPending(item.id)}
                    title={`${item.id} · ${item.name ?? ''}`}
                  >
                    <span className="ws-studio-card-thumb"><Thumb kind={kind} id={item.local ? item.id : item.id} alt={item.name || item.id} /></span>
                    <span className="ws-studio-card-id">{item.id}</span>
                    <span className="ws-studio-card-name">{item.name || item.id}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="ws-empty">没有匹配的{title}。</p>
          )}
        </div>
        <footer className="ws-studio-modal-foot">
          <span className="ws-muted ws-small">当前：{pending ? `${pending}` : '未选择'}</span>
          <div className="ws-studio-modal-actions">
            <button
              type="button"
              className="ws-btn ws-btn-line"
              onClick={() => setPending(kind === 'layout' && !sbOnly ? 'none' : '')}
            >清除选择</button>
            <button type="button" className="ws-btn ws-btn-line" onClick={onCancel}>取消</button>
            <button type="button" className="ws-btn ws-btn-dark" onClick={() => onConfirm(pending)}>确认选用并返回</button>
          </div>
        </footer>
      </div>
    </div>
  )
}

function PackGuide({ pack, onRefresh }) {
  const [dir, setDir] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const saveDir = async () => {
    const value = dir.trim()
    if (!value) { toast('请填写本地资源目录', true); return }
    setBusy('dir')
    try {
      const ok = await saveSettings({ studio: { packDir: value } })
      if (ok) {
        toast('已保存本地资源目录')
        await onRefresh()
      }
    } catch (err) {
      toast(err?.message || '保存失败', true)
    } finally { setBusy('') }
  }
  const syncOfficial = async () => {
    setBusy('sync')
    try {
      const result = await postJson('studio/sync-pack', { source: 'auto' })
      toast(`资源包已同步${result?.version ? `（${result.version}）` : ''}`)
      await onRefresh()
    } catch (err) {
      toast(err?.message || '同步失败', true)
    } finally { setBusy('') }
  }
  const importZip = async (file) => {
    if (!file) return
    setBusy('zip')
    try {
      const res = await fetch(apiUrl('studio/import-pack'), { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error || `请求失败（${res.status}）`)
      toast(`资源包已导入${body?.version ? `（${body.version}）` : ''}`)
      await onRefresh()
    } catch (err) {
      toast(err?.message || '导入资源包失败', true)
    } finally { setBusy('') }
  }
  return (
    <div className="ws-studio-guide" role="status">
      <h3>{pack?.ready ? '图室资源包' : '图室资源包尚未就绪'}</h3>
      <p className="ws-muted">画风、图型、主题色与影调来自 handraw-style 资源包。插件已内置元数据与缩略图，开箱即用；也可以配置本地目录、同步官方资源或导入资源包 zip。</p>
      <ul className="ws-studio-guide-list">
        <li>内置资源：随插件包提供 handraw-style 元数据与缩略图，无需联网。</li>
        <li>本地资源目录：指向本机 handraw-style 目录（也支持环境变量 HANDRAW_PACK_DIR）。</li>
        <li>同步官方资源：从 GitHub Raw 下载到本机 DSH 目录，失败时自动回退 Gitee 镜像。</li>
        <li>导入资源包：选择 Release 附件的 handraw-style 资源包 zip，一键导入本机缓存。</li>
      </ul>
      <div className="ws-studio-guide-actions">
        <input
          className="ws-studio-input"
          type="text"
          value={dir}
          placeholder="本地资源目录，例如 D:/handraw-style"
          onChange={(event) => setDir(event.target.value)}
          aria-label="本地资源目录"
        />
        <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'dir'} onClick={() => void saveDir()}>{busy === 'dir' ? '保存中…' : '配置本地资源目录'}</button>
        <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'sync'} onClick={() => void syncOfficial()}>{busy === 'sync' ? '同步中…' : '同步官方资源'}</button>
        <label className="ws-btn ws-btn-line">
          {busy === 'zip' ? '导入中…' : '导入资源包（zip）'}
          <input
            type="file"
            accept=".zip,application/zip"
            hidden
            disabled={busy === 'zip'}
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void importZip(file) }}
          />
        </label>
      </div>
      {pack?.guide ? <p className="ws-muted ws-small">{pack.guide}</p> : null}
    </div>
  )
}

function Field({ label, hint, children, wide }) {
  return (
    <div className={`ws-studio-field${wide ? ' is-wide' : ''}`}>
      <span className="ws-studio-field-label">{label}{hint ? <em>{hint}</em> : null}</span>
      <div className="ws-studio-field-body">{children}</div>
    </div>
  )
}

function SelectorButton({ kind, value, catalog, onClick, placeholder }) {
  const name = value ? selectionName(catalog, kind, value) : (placeholder || '未选择')
  return (
    <button type="button" className="ws-studio-selector" onClick={onClick} title={name}>
      {value && kind !== 'layout' ? <Thumb kind={kind} id={value} alt={name} /> : null}
      <span>{name}</span>
    </button>
  )
}

function Segmented({ options, value, onChange, label }) {
  return (
    <div className="ws-studio-seg" role="group" aria-label={label}>
      {options.map(opt => (
        <button
          key={opt.id}
          type="button"
          className={`ws-studio-seg-btn${value === opt.id ? ' is-active' : ''}`}
          aria-pressed={value === opt.id}
          onClick={() => onChange(opt.id)}
        >{opt.label ?? opt}</button>
      ))}
    </div>
  )
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename || 'studio-recipe.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function downloadJson(filename, data) {
  downloadBlob(filename, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
}

function HistoryPreviewDialog({ preview, onClose, onSave }) {
  useDialogEscape(onClose)
  const src = apiUrl(studioImageUrl(preview.jobId, preview.itemId, preview.updatedAt || ''))
  const label = preview.title || `${preview.jobTitle || '未命名'} 第 ${preview.index + 1} 张`
  const prompt = typeof preview.prompt === 'string' ? preview.prompt.trim() : ''
  const filename = `${(preview.jobTitle || '图室').replace(/[\\/:*?"<>|]+/g, '-')}-${preview.index + 1}.png`
  async function downloadImage() {
    try {
      const res = await fetch(src)
      if (!res.ok) throw new Error('图片下载失败')
      const blob = await res.blob()
      const ext = ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif', 'image/png': 'png' })[blob.type] || 'png'
      downloadBlob(filename.replace(/\.[^.]+$/, `.${ext}`), blob)
    } catch (err) {
      toast(err.message || '图片下载失败')
    }
  }
  async function copyPrompt() {
    if (!prompt) return toast('这条结果没有提示词')
    const ok = await copyText(prompt, '提示词已复制')
    if (!ok) toast('复制失败，请手动选择')
  }
  return (
    <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-studio-modal ws-studio-history-preview" role="dialog" aria-modal="true" aria-label={label}>
        <div className="ws-studio-history-preview-main">
          <img className="ws-studio-history-preview-img" src={src} alt={label} />
        </div>
        <aside className="ws-studio-history-preview-side">
          <header className="ws-studio-history-preview-head">
            <h3>{label}</h3>
            <span className="ws-muted ws-small">{preview.jobTitle || '未命名'}</span>
          </header>
          <p className="ws-studio-history-preview-label">提示词</p>
          <pre className="ws-studio-history-preview-prompt">{prompt || '这条结果没有保存提示词。'}</pre>
          <div className="ws-studio-history-preview-acts">
            <button type="button" className="ws-btn ws-btn-line" onClick={() => void downloadImage()}>下载图片</button>
            <button type="button" className="ws-btn ws-btn-line" disabled={!prompt} onClick={() => void copyPrompt()}>复制提示词</button>
            <button type="button" className="ws-btn ws-btn-line" disabled={!prompt} onClick={() => onSave?.(preview, prompt)}>存入提示词库</button>
            <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>关闭</button>
          </div>
        </aside>
      </div>
    </div>
  )
}

function ResultCanvas({ job, selectedId, onSelect }) {
  const viewport = React.useRef(null)
  const drag = React.useRef(null)
  const suppressClick = React.useRef(false)
  const [scale, setScale] = React.useState(1)
  const items = job.items || []
  const columns = Math.min(items.length, 4)
  const fit = () => {
    const width = viewport.current?.clientWidth || 600
    const height = viewport.current?.clientHeight || 290
    setScale(resultCanvasFit(width, height, items.length))
    if (viewport.current) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0 }
  }
  React.useEffect(() => { fit() }, [job.id, items.length])
  return (
    <div className="ws-studio-result-canvas">
      <div className="ws-studio-result-tools" aria-label="画布缩放">
        <button type="button" onClick={() => setScale(v => Math.max(0.25, v - 0.15))} aria-label="缩小画布">−</button>
        <span>{Math.round(scale * 100)}%</span>
        <button type="button" onClick={() => setScale(v => Math.min(2, v + 0.15))} aria-label="放大画布">＋</button>
        <button type="button" onClick={fit}>适配</button>
        <span>拖动画布平移</span>
      </div>
      <div className="ws-studio-result-viewport" ref={viewport} role="region" aria-label="生成结果画布"
        onPointerDown={event => { if (!event.isPrimary || event.button !== 0) return; suppressClick.current = false; drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop, moved: false } }}
        onPointerMove={event => { const d = drag.current; if (!d || d.pointerId !== event.pointerId) return; const next = resultCanvasDrag(d, event.clientX, event.clientY); if (!d.moved && next.moved) { d.moved = true; event.currentTarget.setPointerCapture(event.pointerId) } if (next.moved) { event.currentTarget.scrollLeft = next.left; event.currentTarget.scrollTop = next.top } }}
        onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) { suppressClick.current = drag.current.moved; drag.current = null } }}
        onPointerCancel={() => { drag.current = null; suppressClick.current = false }}
        onClickCapture={event => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false } }}
        onDragStart={event => event.preventDefault()}>
        <div className="ws-studio-result-grid" style={{ gridTemplateColumns: `repeat(${columns}, ${200 * scale}px)`, gap: 12 * scale }}>
          {items.map(item => <button type="button" key={item.id} className={`ws-studio-result-board${selectedId === item.id ? ' is-active' : ''}`} aria-label={`第 ${item.index + 1} 张 · ${item.title || '未命名'} · ${studioStatusLabel(item.status)}`} aria-pressed={selectedId === item.id} onClick={() => onSelect(item.id)} style={{ height: 220 * scale }}>
            {item.status === 'succeeded' && item.file ? <img src={apiUrl(studioImageUrl(job.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))} alt={item.title || `第 ${item.index + 1} 张`} /> : <span>{studioStatusLabel(item.status)}</span>}
            <small>{item.index + 1} · {item.title || studioStatusLabel(item.status)}</small>
          </button>)}
        </div>
      </div>
    </div>
  )
}

function StagePreview({ job, item, zoomed, onToggleZoom, versionId = '', onRetry, retryDisabled = false }) {
  if (!item) {
    return (
      <div className="ws-studio-stage-empty">
        <p className="ws-muted">还没有可预览的画面。填写主题后点击「生成图片」，生成结果会显示在这里。</p>
      </div>
    )
  }
  const succeeded = item.status === 'succeeded' && item.file
  const version = versionId && (item.history ?? []).some(v => v.versionId === versionId) ? versionId : ''
  const url = succeeded
    ? (version
      ? apiUrl(studioVersionUrl(job.id, item.id, version))
      : apiUrl(studioImageUrl(job.id, item.id, item.updatedAt || item.attempts || item.createdAt || '')))
    : ''
  const developing = item.status === 'pending' || item.status === 'running'
  const jobItems = Array.isArray(job?.items) ? job.items : []
  const doneCount = jobItems.filter(it => it.status === 'succeeded').length
  return (
    <div className={`ws-studio-stage-box${zoomed ? ' is-zoomed' : ''}${developing ? ' is-developing' : ''}`}>
      {succeeded ? (
        <img
          className="ws-studio-stage-img"
          src={url}
          alt={item.title || item.theme || `第 ${item.index + 1} 张`}
          onClick={onToggleZoom}
          title={zoomed ? '点击还原' : '点击放大查看'}
        />
      ) : developing ? (
        <div className="ws-studio-stage-dev" role="status" aria-live="polite" aria-busy="true">
          <div className="ws-studio-stage-dev-orb" aria-hidden="true"><i /><i /><i /></div>
          <div className="ws-studio-stage-dev-note">
            <strong className="ws-studio-stage-dev-shine">{item.status === 'pending' ? '待生成' : '生成中'}</strong>
            <p>{item.status === 'pending' ? '排队等待，即将开始…' : '正在绘制，请稍候…'}</p>
            <span className="ws-studio-stage-dev-count"><i aria-hidden="true" />{doneCount} / {jobItems.length} 张</span>
          </div>
          <div className="ws-studio-stage-dev-bar" />
        </div>
      ) : item.status === 'failed' ? (
        <button
          type="button"
          className="ws-studio-stage-pending is-retryable"
          disabled={retryDisabled}
          onClick={onRetry}
          title="点击重试"
        >
          <strong>{studioStatusLabel(item.status)}</strong>
          {item.error ? <p role="alert">{item.error}</p> : null}
          <span className="ws-studio-stage-retry">点击重试</span>
        </button>
      ) : (
        <div className="ws-studio-stage-pending">
          <strong>{studioStatusLabel(item.status)}</strong>
          {item.error ? <p role="alert">{item.error}</p> : null}
        </div>
      )}
    </div>
  )
}

function useDialogEscape(onClose) {
  React.useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
}

function articleDefaultId(articles, preferred) {
  if (preferred && articles.some(a => a.id === preferred)) return preferred
  return articles[0]?.id || ''
}

function CoverApplyDialog({ job, item, articles, defaultArticleId, onClose, onDone }) {
  const [articleId, setArticleId] = React.useState(() => articleDefaultId(articles, defaultArticleId))
  const [offsetX, setOffsetX] = React.useState(0.5)
  const [offsetY, setOffsetY] = React.useState(0.5)
  const [busy, setBusy] = React.useState('')
  useDialogEscape(onClose)
  const src = apiUrl(studioImageUrl(job.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))
  const submit = async () => {
    if (busy) return
    if (!articleId) { toast('请先选择要设为封面的稿件', true); return }
    setBusy('apply')
    try {
      const payload = applyPayload({ jobId: job.id, itemId: item.id, target: 'cover', articleId, crop: { offsetX, offsetY } })
      const result = await postJson('studio/apply', payload)
      toast('已设为封面（图室原图与比例保持不变）')
      onDone(result)
    } catch (err) {
      toast(err?.message || '设为封面失败', true)
    } finally { setBusy('') }
  }
  return (
    <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-studio-modal ws-studio-apply-modal" role="dialog" aria-modal="true" aria-label="设为封面">
        <header className="ws-studio-modal-head">
          <h3>设为封面</h3>
          <span className="ws-muted ws-small">仅派生 47:20 封面副本，图室原图与比例保持不变</span>
          <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>关闭</button>
        </header>
        <div className="ws-studio-apply-body">
          <div className="ws-studio-crop-preview" aria-label="封面裁剪预览">
            <img
              src={src}
              alt="封面裁剪预览"
              style={{ objectPosition: `${Math.round(offsetX * 100)}% ${Math.round(offsetY * 100)}%` }}
            />
          </div>
          <div className="ws-studio-apply-fields">
            <label className="ws-studio-apply-field">
              <span>目标稿件</span>
              <select className="ws-studio-input" value={articleId} aria-label="目标稿件" onChange={(event) => setArticleId(event.target.value)}>
                {articles.length ? articles.map(a => <option key={a.id} value={a.id}>{a.title || '未命名稿件'}</option>) : <option value="">没有可用的稿件</option>}
              </select>
            </label>
            <label className="ws-studio-apply-field">
              <span>水平焦点（{Math.round(offsetX * 100)}%）</span>
              <input type="range" min="0" max="1" step="0.01" value={offsetX} aria-label="水平焦点" onChange={(event) => setOffsetX(Number(event.target.value))} />
            </label>
            <label className="ws-studio-apply-field">
              <span>垂直焦点（{Math.round(offsetY * 100)}%）</span>
              <input type="range" min="0" max="1" step="0.01" value={offsetY} aria-label="垂直焦点" onChange={(event) => setOffsetY(Number(event.target.value))} />
            </label>
            <p className="ws-muted ws-small">预览为 47:20 封面效果；焦点偏移只影响封面副本，可随时重新设为封面覆盖。</p>
          </div>
        </div>
        <footer className="ws-studio-modal-foot">
          <span className="ws-muted ws-small">{item.title || `第 ${item.index + 1} 张`}</span>
          <div className="ws-studio-modal-actions">
            <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>取消</button>
            <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'apply' || !articleId} onClick={() => void submit()}>
              {busy === 'apply' ? '回写中…' : '设为封面'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

function InlineApplyDialog({ job, item, articles, defaultArticleId, onClose, onDone }) {
  const [articleId, setArticleId] = React.useState(() => articleDefaultId(articles, defaultArticleId))
  const [blocks, setBlocks] = React.useState([])
  const [blocksError, setBlocksError] = React.useState('')
  const [loadingBlocks, setLoadingBlocks] = React.useState(false)
  const [blockId, setBlockId] = React.useState('')
  const [busy, setBusy] = React.useState('')
  useDialogEscape(onClose)
  React.useEffect(() => {
    let alive = true
    if (!articleId) { setBlocks([]); setBlockId(''); setBlocksError(''); return undefined }
    setLoadingBlocks(true)
    setBlocksError('')
    void (async () => {
      try {
        const result = await getJson(`library/blocks?id=${encodeURIComponent(articleId)}`)
        if (!alive) return
        const list = Array.isArray(result?.blocks) ? result.blocks : []
        setBlocks(list)
        setBlockId(list.find(b => !b.taken)?.id || '')
      } catch (err) {
        if (!alive) return
        setBlocks([])
        setBlockId('')
        setBlocksError(err?.message || '读取段落失败')
      } finally {
        if (alive) setLoadingBlocks(false)
      }
    })()
    return () => { alive = false }
  }, [articleId])
  const submit = async () => {
    if (busy) return
    if (!articleId) { toast('请先选择要插入插图的稿件', true); return }
    if (!blockId) { toast('请选择要插入的段落', true); return }
    setBusy('apply')
    try {
      const payload = applyPayload({ jobId: job.id, itemId: item.id, target: 'inline', articleId, blockId })
      const result = await postJson('studio/apply', payload)
      toast('已回写为正文插图候选，请到正文确认位置后插入')
      onDone(result)
    } catch (err) {
      toast(err?.message || '回写插图失败', true)
    } finally { setBusy('') }
  }
  return (
    <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-studio-modal ws-studio-apply-modal" role="dialog" aria-modal="true" aria-label="插入正文">
        <header className="ws-studio-modal-head">
          <h3>插入正文</h3>
          <span className="ws-muted ws-small">回写为插图候选，不改图室原图；之后到正文确认位置再插入</span>
          <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>关闭</button>
        </header>
        <div className="ws-studio-apply-fields">
          <label className="ws-studio-apply-field">
            <span>目标稿件</span>
            <select className="ws-studio-input" value={articleId} aria-label="目标稿件" onChange={(event) => setArticleId(event.target.value)}>
              {articles.length ? articles.map(a => <option key={a.id} value={a.id}>{a.title || '未命名稿件'}</option>) : <option value="">没有可用的稿件</option>}
            </select>
          </label>
          <label className="ws-studio-apply-field">
            <span>插入段落{loadingBlocks ? '（读取中…）' : ''}</span>
            <select className="ws-studio-input" value={blockId} aria-label="插入段落" disabled={loadingBlocks || !blocks.length} onChange={(event) => setBlockId(event.target.value)}>
              {!blocks.length ? <option value="">{blocksError || (loadingBlocks ? '正在读取段落…' : '这篇稿件还没有段落')}</option> : null}
              {blocks.map((block, index) => (
                <option key={block.id} value={block.id} disabled={block.taken}>
                  {index + 1}. {block.excerpt || '（空段落）'}{block.taken ? '（已有插图候选）' : ''}
                </option>
              ))}
            </select>
          </label>
          {blocksError ? <p className="ws-studio-item-error" role="alert">{blocksError}</p> : null}
          <p className="ws-muted ws-small">一个段落只保留一条插图候选；已有候选的段落需先在正文里忽略或插入后再选择。</p>
        </div>
        <footer className="ws-studio-modal-foot">
          <span className="ws-muted ws-small">{item.title || `第 ${item.index + 1} 张`}</span>
          <div className="ws-studio-modal-actions">
            <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>取消</button>
            <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'apply' || loadingBlocks || !articleId || !blockId} onClick={() => void submit()}>
              {busy === 'apply' ? '回写中…' : '插入正文'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

function EditDialog({ job, item, onClose, onDone }) {
  const [instruction, setInstruction] = React.useState('')
  const [mode, setMode] = React.useState('rewrite')
  const [strokes, setStrokes] = React.useState([])
  const [brush, setBrush] = React.useState(1.4)
  const [coverage, setCoverage] = React.useState(0)
  const [dims, setDims] = React.useState({ width: 0, height: 0 })
  const [busy, setBusy] = React.useState('')
  const baseRef = React.useRef(null)
  const overlayRef = React.useRef(null)
  const drawingRef = React.useRef(false)
  useDialogEscape(onClose)
  const src = apiUrl(studioImageUrl(job.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))

  React.useEffect(() => {
    let alive = true
    const img = new Image()
    img.onload = () => {
      if (!alive) return
      const nw = img.naturalWidth || 1
      const nh = img.naturalHeight || 1
      const scale = Math.min(1, 720 / Math.max(nw, nh))
      setDims({ width: Math.max(1, Math.round(nw * scale)), height: Math.max(1, Math.round(nh * scale)) })
    }
    img.onerror = () => { if (alive) setDims({ width: 1, height: 1 }) }
    img.src = src
    return () => { alive = false }
  }, [src])

  React.useEffect(() => {
    const canvas = baseRef.current
    if (!canvas || !dims.width || !dims.height) return
    canvas.width = dims.width
    canvas.height = dims.height
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, dims.width, dims.height)
    const img = new Image()
    img.onload = () => { try { ctx.drawImage(img, 0, 0, dims.width, dims.height) } catch { /* 忽略绘制失败 */ } }
    img.src = src
  }, [dims, src])

  React.useEffect(() => {
    const canvas = overlayRef.current
    if (!canvas || !dims.width || !dims.height) return
    if (canvas.width !== dims.width) canvas.width = dims.width
    if (canvas.height !== dims.height) canvas.height = dims.height
    const ctx = canvas.getContext('2d')
    const result = renderMaskOverlay(ctx, dims.width, dims.height, strokes)
    setCoverage(result?.coverage ?? 0)
  }, [strokes, dims])

  const pointAt = (event) => {
    const canvas = overlayRef.current
    if (!canvas) return [0, 0]
    const rect = canvas.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * canvas.width
    const y = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * canvas.height
    return [Math.min(Math.max(x, 0), canvas.width), Math.min(Math.max(y, 0), canvas.height)]
  }
  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    const canvas = overlayRef.current
    if (!canvas) return
    event.preventDefault()
    drawingRef.current = true
    try { canvas.setPointerCapture?.(event.pointerId) } catch { /* 忽略 */ }
    const p = pointAt(event)
    const r = brushRadius(canvas.width, canvas.height, brush)
    setStrokes(prev => [...prev, { points: [p], r }])
  }
  const onPointerMove = (event) => {
    if (!drawingRef.current) return
    const p = pointAt(event)
    setStrokes(prev => {
      if (!prev.length) return prev
      const last = prev[prev.length - 1]
      return [...prev.slice(0, -1), { ...last, points: [...last.points, p] }]
    })
  }
  const endStroke = (event) => {
    if (!drawingRef.current) return
    drawingRef.current = false
    try { overlayRef.current?.releasePointerCapture?.(event.pointerId) } catch { /* 忽略 */ }
  }

  const submit = async () => {
    if (busy) return
    const text = instruction.trim()
    if (!text) { toast('请先写一句改法', true); return }
    if (mode === 'inpaint' && !strokes.length) { toast('请先在图上涂出要修改的区域', true); return }
    setBusy('edit')
    try {
      const mask = mode === 'inpaint' ? maskDataUrl(dims.width, dims.height, strokes) : ''
      const payload = editPayload({ jobId: job.id, itemId: item.id, instruction: text, mode, ...(mode === 'inpaint' ? { mask } : {}) })
      const result = await postJson('studio/edit', payload)
      toast(mode === 'inpaint' ? '已完成局部重绘，旧图已存入历史版本' : '已完成整图改写，旧图已存入历史版本')
      onDone(result)
    } catch (err) {
      toast(err?.message || '改图失败', true)
    } finally { setBusy('') }
  }

  const historyCount = Array.isArray(item.history) ? item.history.length : 0
  return (
    <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-studio-modal ws-studio-edit-modal" role="dialog" aria-modal="true" aria-label="改图">
        <header className="ws-studio-modal-head">
          <h3>改图</h3>
          <span className="ws-muted ws-small">结果作为新图写回，旧图存入历史版本（最多保留 5 个）{historyCount ? `，当前已有 ${historyCount} 个` : ''}</span>
          <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>关闭</button>
        </header>
        <div className="ws-studio-edit-body">
          <div className="ws-studio-edit-side">
            <div className="ws-studio-inline-field">
              <span>改图方式</span>
              <Segmented
                options={[{ id: 'rewrite', label: '整图改写' }, { id: 'inpaint', label: '局部重绘' }]}
                value={mode}
                label="改图方式"
                onChange={(value) => setMode(value)}
              />
            </div>
            <label className="ws-studio-apply-field">
              <span>改法（≤1000 字）</span>
              <textarea
                className="ws-studio-input ws-studio-textarea"
                value={instruction}
                maxLength={1000}
                rows={4}
                placeholder={mode === 'inpaint' ? '描述涂抹区域要改成什么，例如：把这里换成一只橘猫' : '描述整张图要怎么改，例如：把背景换成黄昏的海边，人物保持不动'}
                aria-label="改法"
                onChange={(event) => setInstruction(event.target.value)}
              />
            </label>
            {mode === 'inpaint' ? (
              <>
                <label className="ws-studio-apply-field">
                  <span>笔刷大小（{brush.toFixed(1)}）</span>
                  <input type="range" min="0.6" max="3" step="0.1" value={brush} aria-label="笔刷大小" onChange={(event) => setBrush(Number(event.target.value))} />
                </label>
                <div className="ws-studio-mask-tools">
                  <span className="ws-muted ws-small">已涂抹 {coverage}%</span>
                  <button type="button" className="ws-btn ws-btn-line" disabled={!strokes.length} onClick={() => setStrokes([])}>清除涂抹</button>
                  <button type="button" className="ws-btn ws-btn-line" disabled={!strokes.length} onClick={() => setStrokes(prev => prev.slice(0, -1))}>撤销一笔</button>
                </div>
              </>
            ) : null}
          </div>
          <div className="ws-studio-edit-stage">
            <div className="ws-studio-mask-stage">
              <canvas ref={baseRef} className="ws-studio-mask-base" aria-label="待修改图片" />
              {mode === 'inpaint' ? (
                <canvas
                  ref={overlayRef}
                  className="ws-studio-mask-overlay"
                  aria-label="涂抹蒙版"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endStroke}
                  onPointerCancel={endStroke}
                />
              ) : null}
            </div>
            <p className="ws-muted ws-small">{mode === 'inpaint' ? '在图上按住拖动涂出要修改的区域，只有涂抹区域会被重绘。' : '整图改写会按改法重新生成整张图，未涂抹时无需蒙版。'}</p>
          </div>
        </div>
        <footer className="ws-studio-modal-foot">
          <span className="ws-muted ws-small">{item.title || `第 ${item.index + 1} 张`}</span>
          <div className="ws-studio-modal-actions">
            <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>取消</button>
            <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'edit'} onClick={() => void submit()}>
              {busy === 'edit' ? '改图中…' : mode === 'inpaint' ? '开始局部重绘' : '开始整图改写'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

function PagePrompt({ row, patch }) {
  return <div>
    <span>本页提示词 · {row.promptLibraryMode === 'raw' ? '原始' : '融合'}（优先于全局）</span>
    <button className="ws-prep-small-btn" type="button" onClick={() => patch(row.key, { promptLibraryText: '', promptLibraryMode: '' })}>移除</button>
    <textarea className="ws-studio-input ws-studio-textarea" rows={2} aria-label="本页提示词" value={row.promptLibraryText} onChange={e => patch(row.key, { promptLibraryText: e.target.value })} />
  </div>
}

function useStudioBrief() {
  const [title, setTitle] = React.useState('')
  const [topic, setTopic] = React.useState('')
  const [articleId, setArticleId] = React.useState('')
  return { title, setTitle, topic, setTopic, articleId, setArticleId }
}

function useStoryDraft() {
  const brief = useStudioBrief()
  const [pageKey, setPageKey] = React.useState('')
  const [chapter, setChapter] = React.useState('setup')
  const [comicPages, setComicPages] = React.useState([])
  const [comicOutline, setComicOutline] = React.useState('')
  const [comicCharacters, setComicCharacters] = React.useState([])
  const [sceneIds, setSceneIds] = React.useState([])
  const [comicCount, setComicCount] = React.useState(6)
  return { ...brief, pageKey, setPageKey, chapter, setChapter, comicPages, setComicPages, comicOutline, setComicOutline, comicCharacters, setComicCharacters, sceneIds, setSceneIds, comicCount, setComicCount }
}

export function StudioView({ data, promptItem = null }) {
  const [state, setState] = React.useState(null)
  const [loadError, setLoadError] = React.useState('')
  const [sharedRecipe, setRecipe] = React.useState(null)
  const [modePrompts, setModePrompts] = React.useState(null)
  const [picker, setPicker] = React.useState(null)
  const [activeJobId, setActiveJobId] = React.useState('')
  const [activeJob, setActiveJob] = React.useState(null)
  const [selectedItemId, setSelectedItemId] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [creativeMode, setCreativeMode] = React.useState('single')
  const currentMode = React.useRef('single')
  const modeJobs = React.useRef({})
  const setModeView = mode => {
    if (mode === currentMode.current) return
    currentMode.current = mode
    activeJobRequest.current += 1
    requestedJobId.current = ''
    setActiveJobId('')
    setActiveJob(null)
    setSelectedItemId('')
    setStageVersionId('')
    setApplyDialog(null)
    setEditTarget(null)
    setHistoryPreview(null)
    setCreativeMode(mode)
  }
  const isBook = creativeMode === 'book'
  const modeView = isBook ? 'comic' : creativeMode
  const recipe = sharedRecipe && modePrompts ? { ...sharedRecipe, ...modePrompts[creativeMode] } : null
  const activeJobRequest = React.useRef(0)
  const requestedJobId = React.useRef('')
  const storyLabel = isBook ? '绘本' : '漫图'
  const [multiTab, setMultiTab] = React.useState('plan')
  const [advanced, setAdvanced] = React.useState(false)
  const [zoomed, setZoomed] = React.useState(false)
  const [historyPreview, setHistoryPreview] = React.useState(null)
  const [promptLibrary, setPromptLibrary] = React.useState(null)
  const [seriesCount, setSeriesCount] = React.useState(4)
  const [layoutMode, setLayoutMode] = React.useState('ai')
  const [fixedLayout, setFixedLayout] = React.useState('')
  const [layoutRequirement, setLayoutRequirement] = React.useState('')
  const [seriesOutline, setSeriesOutline] = React.useState('')
  const [draftCards, setDraftCards] = React.useState([])
  const [recommended, setRecommended] = React.useState(null)
  const [csvOpen, setCsvOpen] = React.useState(false)
  const [csvText, setCsvText] = React.useState('')
  const [comicLayoutMode, setComicLayoutMode] = React.useState('ai')
  const [comicFixedLayout, setComicFixedLayout] = React.useState('')
  const regularDraft = useStoryDraft()
  const bookDraft = useStoryDraft()
  const singleDraft = useStudioBrief()
  const seriesDraft = useStudioBrief()
  const drafts = { single: singleDraft, series: seriesDraft, comic: regularDraft, book: bookDraft }
  const { title, setTitle, topic, setTopic, articleId, setArticleId } = drafts[creativeMode]
  const { chapter, setChapter, pageKey, setPageKey, comicPages, setComicPages, comicOutline, setComicOutline, comicCharacters, setComicCharacters, sceneIds, setSceneIds, comicCount, setComicCount } = isBook ? bookDraft : regularDraft
  const [showHistory, setShowHistory] = React.useState(false)
  const [seriesList, setSeriesList] = React.useState(false)
  const [storyCastOpen, setStoryCastOpen] = React.useState(false)
  const [sceneOpen, setSceneOpen] = React.useState(false)
  const scenes = state?.scenes ?? []
  const updateScenes = list => {
    setState(prev => ({ ...prev, scenes: list }))
    for (const draft of [regularDraft, bookDraft]) draft.setSceneIds(prev => prev.filter(id => list.some(scene => scene.id === id)))
  }
  const [characterLibrary, setCharacterLibrary] = React.useState([])
  const [characterManagerOpen, setCharacterManagerOpen] = React.useState(false)
  const [characterSearch, setCharacterSearch] = React.useState('')
  const [characterCategory, setCharacterCategory] = React.useState('全部')
  const [editingCharacter, setEditingCharacter] = React.useState(null)
  const [resultSource, setResultSource] = React.useState(null)
  const [loadingEditor, setLoadingEditor] = React.useState(false)
  const visibleCharacters = characterLibrary.filter(character => {
    if (characterCategory !== '全部' && (character.category || '未分类') !== characterCategory) return false
    const query = characterSearch.trim().toLowerCase()
    return !query || [character.name, character.identity, character.description, character.outfit, character.palette, ...(character.tags || [])].some(value => String(value ?? '').toLowerCase().includes(query))
  })
  const [replanKey, setReplanKey] = React.useState('')
  const [pageFocusRequest, setPageFocusRequest] = React.useState(null)
  const [stageVersionId, setStageVersionId] = React.useState('')
  const [applyDialog, setApplyDialog] = React.useState(null)
  const [editTarget, setEditTargetState] = React.useState(null)
  const editTargetRef = React.useRef(null)
  const setEditTarget = target => { editTargetRef.current = target; setEditTargetState(target) }
  const [zipStitch, setZipStitch] = React.useState(false)
  const [packGuideOpen, setPackGuideOpen] = React.useState(false)
  const [howtoOpen, setHowtoOpen] = React.useState(false)
  const [howtoMode, setHowtoMode] = React.useState('single')
  const howtoGuide = STUDIO_MODE_GUIDES.find(guide => guide.id === howtoMode) ?? STUDIO_MODE_GUIDES[0]
  React.useEffect(() => {
    if (promptItem) setPromptLibrary({ startItem: promptItem })
  }, [promptItem])
  React.useEffect(() => {
    if (!howtoOpen) return
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); setHowtoOpen(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [howtoOpen])
  const liveArticles = React.useMemo(
    () => (Array.isArray(data?.articles) ? data.articles : []).filter(a => a && a.id && !a.archivedAt),
    [data?.articles],
  )

  const openJob = React.useCallback(async (id, mode = currentMode.current) => {
    modeJobs.current[mode] = id
    if (mode !== currentMode.current) return
    const request = ++activeJobRequest.current
    if (requestedJobId.current !== id) {
      setApplyDialog(null)
      setEditTarget(null)
    }
    requestedJobId.current = id
    if (!id) { setActiveJobId(''); setActiveJob(null); setSelectedItemId(''); setStageVersionId(''); return }
    setActiveJobId(id)
    setActiveJob(prev => prev?.id === id ? prev : null)
    setSelectedItemId('')
    setStageVersionId('')
    setZoomed(false)
    try {
      const result = await getJson(`studio/job?id=${encodeURIComponent(id)}`)
      if (request === activeJobRequest.current && mode === currentMode.current && studioJobMode(result.job) === mode) setActiveJob(result.job)
    } catch (err) {
      if (request === activeJobRequest.current) toast(err?.message || '读取任务失败', true)
    }
  }, [])

  const refresh = React.useCallback(async ({ quiet = false } = {}) => {
    try {
      const next = await getJson('studio/state')
      const problem = studioStateError(next)
      if (problem) throw new Error(`${problem}，请重试`)
      setState(next)
      setCharacterLibrary(Array.isArray(next.characters) ? next.characters : [])
      setLoadError('')
      setRecipe(prev => prev ?? recipeFromDefaults(next.options))
      setModePrompts(prev => prev ?? createModePrompts(next.options?.defaults))
      return next
    } catch (err) {
      if (!quiet) setLoadError(err?.message || '加载图室失败')
      return null
    }
  }, [])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  React.useEffect(() => {
    if (!state || currentMode.current !== creativeMode) return
    const jobs = (state.jobs || []).filter(job => studioJobMode(job) === creativeMode)
    const remembered = modeJobs.current[creativeMode]
    const target = remembered === undefined ? jobs[0]?.id : remembered
    if (target && requestedJobId.current !== target) void openJob(target, creativeMode)
  }, [creativeMode, state, openJob])

  // 首次加载失败时自动重试，避免停在只有报错、无法恢复的界面。
  React.useEffect(() => {
    if (!loadError || state) return undefined
    const timer = setInterval(() => { void refresh() }, 4000)
    return () => { clearInterval(timer) }
  }, [loadError, state, refresh])

  const modeHistory = (state?.jobs ?? []).filter(job => studioJobMode(job) === creativeMode)
  const hasRunning = (state?.running?.length ?? 0) > 0
  const activeBusy = Boolean(activeJob && (activeJob.status === 'running' || activeJob.status === 'queued'))
  React.useEffect(() => {
    if (!hasRunning && !activeBusy) return undefined
    let stopped = false
    const tick = async () => {
      const request = activeJobRequest.current
      try {
        if (activeJobId) {
          const result = await getJson(`studio/job?id=${encodeURIComponent(activeJobId)}`)
          if (!stopped && request === activeJobRequest.current && activeJobId === requestedJobId.current) setActiveJob(result.job)
        }
        const next = await getJson('studio/state')
        if (!stopped) setState(next)
      } catch { /* 轮询失败时静默等待下一轮 */ }
    }
    const timer = setInterval(() => { void tick() }, 900)
    return () => { stopped = true; clearInterval(timer) }
  }, [hasRunning, activeBusy, activeJobId])

  const options = state?.options ?? null
  const catalog = state?.pack ?? null
  const screen = studioScreenState(state, loadError)
  const packInfo = describePack(catalog)
  const maxItems = options?.maxItems ?? 12
  const providerModels = React.useMemo(
    () => providerModelList(options?.models, recipe?.provider),
    [options, recipe?.provider],
  )
  const configuredModel = options?.configuredModels?.[recipe?.provider] || ''
  const stageItem = pickStageItem(activeJob, selectedItemId)
  const packReady = packInfo.ready

  const patchRecipe = (patch, mode = creativeMode) => {
    const { extra, mood, promptLibraryText, promptLibraryMode, ...shared } = patch
    setRecipe(prev => (prev ? { ...prev, ...shared } : prev))
    setModePrompts(prev => patchModePrompts(prev, mode, { extra, mood, promptLibraryText, promptLibraryMode }))
  }
  const target = promptLibrary?.target
  const selectedPage = target && (target.mode === 'series' ? draftCards : comicPages).find(row => row.key === target.key)
  const promptBindings = { 主题: selectedPage?.theme || topic, 标题: selectedPage?.title || title, 内容: selectedPage?.text || topic, 比例: recipe?.ratio || '1:1' }
  const applyPromptPick = async ({ item, text, mode }) => {
    const value = text.trim()
    if (!value || !recipe || (target && !selectedPage)) return false
    const previous = (selectedPage || recipe).promptLibraryText
    const fragment = item.type === 'fragment'
    if (fragment && !target && recipe.promptLibraryMode !== 'raw') {
      const extra = [recipe.extra, value].filter(Boolean).join('\n')
      if (extra.length > 1200) { toast('追加后补充说明超过 1200 字，请先精简。', true); return false }
      patchRecipe({ extra })
      setAdvanced(true)
    } else {
      if (!fragment && (previous || (mode === 'raw' && promptBindings.主题)) && !await confirmAction(
        mode === 'raw' ? '原始模式仅使用新提示词，不拼接主题和画风。保留原主题，继续应用？' : '替换已选提示词？原主题和分镜将保留。', { confirmText: '应用' })) return false
      const original = previous || ''
      const patch = fragment && original
        ? { promptLibraryText: `${original}\n${value}`, promptLibraryMode: selectedPage ? selectedPage.promptLibraryMode : recipe.promptLibraryMode }
        : { promptLibraryText: value, promptLibraryMode: mode }
      if (patch.promptLibraryText.length > 16000) { toast('追加后提示词超过 16000 字，请先精简。', true); return false }
      if (!target) patchRecipe(patch)
      else if (target.mode === 'series') patchCard(target.key, patch)
      else patchComicPage(target.key, patch)
    }
    setPromptLibrary(null)
    toast(`已应用「${item.name}」`)
    return true
  }
  const openPromptLibrary = () => setPromptLibrary({ picker: true })

  const patchComic = (patch) => setRecipe(prev => (prev ? {
    ...prev,
    comic: { ...(prev.comic || { narration: true, bubble: true, characterRefs: [] }), ...patch },
  } : prev))

  // 系列套图的图型由分镜工作区管理，配方里的图型与变体不参与多图模式
  const seriesRecipe = React.useMemo(
    () => (recipe ? { ...recipe, layout: 'none', layoutVariant: 1 } : {}),
    [recipe],
  )

  const characterThumb = character => character.refDataUrl || (character.hasImage && !character.omitStandard
    ? apiUrl(`studio/character/image?${new URLSearchParams({ id: character.id, v: character.updatedAt })}`) : '')
  const castMember = (character, key) => ({ ...createComicCharacter(character, key), hasImage: character.hasImage, updatedAt: character.updatedAt })

  const comicRecipe = React.useMemo(() => {
    if (!recipe) return {}
    const prevComic = recipe.comic && typeof recipe.comic === 'object' ? recipe.comic : {}
    return {
      ...recipe,
      mode: isBook ? 'pure-image' : 'graphic-text',
      ratio: isBook ? '3:4' : recipe.ratio,
      layout: 'none',
      layoutVariant: 1,
      comic: {
        ...prevComic,
        book: isBook,
        narration: !isBook && prevComic.narration !== false,
        bubble: !isBook && prevComic.bubble !== false,
        characterRefs: comicCharacterPayloads(comicCharacters).map(ref => {
          const member = comicCharacters.find(item => (item.id || item.key) === ref.characterId)
          return member?.omitStandard ? { ...ref, omitStandard: true } : ref
        }),
      },
    }
  }, [recipe, comicCharacters, isBook])

  const planningRecipe = () => ({
    ...comicRecipe,
    comic: { ...comicRecipe.comic, characterRefs: comicRecipe.comic.characterRefs.map(ref => ({ ...ref, refDataUrl: undefined })) },
  })

  const changeProvider = (provider) => {
    const fixed = firstModelFor(options?.models, provider)
    const configured = options?.configuredModels?.[provider] || ''
    patchRecipe({ provider, model: fixed || configured })
  }

  const runCreateSingle = async () => {
    if (!recipe) return
    const promptText = topic.trim() || String(recipe?.promptLibraryText || '').trim().slice(0, 4000)
    const jobTitle = title.trim() || promptText.slice(0, 28)
    const { job } = await postJson('studio/create', {
      mode: 'single',
      title: jobTitle,
      topic: promptText,
      ...(articleId ? { articleId } : {}),
      recipe: { ...recipe },
      items: [{ title: jobTitle, theme: promptText, extra: recipe.extra || '' }],
    })
    await postJson('studio/start', { id: job.id })
    await openJob(job.id, 'single')
    await refresh({ quiet: true })
  }

  const generateSingle = async () => {
    if (busy) return
    if (!topic.trim() && !String(recipe?.promptLibraryText || '').trim()) { toast('请先填写画面主题或选择提示词库内容', true); return }
    if (!packReady) { toast('资源包尚未就绪，请先配置本地资源目录或同步官方资源', true); return }
    const ok = await confirmAction(`将生成 1 张图片（${recipe.provider} · ${recipe.model}），是否继续？`, {
      title: '生成图片', confirmText: '开始生成',
    })
    if (!ok) return
    setBusy('create')
    try {
      await runCreateSingle()
      toast('已开始生成')
    } catch (err) {
      toast(err?.message || '生成失败', true)
    } finally { setBusy('') }
  }

  const makeCard = (raw) => createDraftCard(raw, newId())

  const patchCard = (key, patch) => setDraftCards(prev => prev.map(card => (card.key === key ? { ...card, ...patch } : card)))

  const replaceCards = (cards) => setDraftCards((Array.isArray(cards) ? cards : []).map(card => makeCard(card)))

  const addCard = () => {
    if (draftCards.length >= maxItems) { toast(`系列图最多 ${maxItems} 张`, true); return }
    const layout = layoutMode === 'fixed' && fixedLayout ? fixedLayout : 'none'
    setDraftCards(prev => [...prev, makeCard({ title: `第 ${prev.length + 1} 张`, theme: '', layout })])
  }

  const copyCard = (key) => {
    if (draftCards.length >= maxItems) { toast(`系列图最多 ${maxItems} 张`, true); return }
    setDraftCards(prev => {
      const index = prev.findIndex(card => card.key === key)
      if (index < 0) return prev
      const copy = makeCard(prev[index])
      const next = [...prev]
      next.splice(index + 1, 0, copy)
      return next
    })
  }

  const moveCard = (key, dir) => setDraftCards(prev => moveDraftCard(prev, key, dir))

  const removeCard = (key) => setDraftCards(prev => prev.filter(card => card.key !== key))

  const makeComicPage = (raw) => createComicPage(isBook ? { spread: false, ...raw } : raw, newId())

  const patchComicPage = (key, patch) => setComicPages(prev => prev.map(page => (page.key === key ? { ...page, ...patch } : page)))

  const setComicPageCharacters = (key, ids) => setComicPages(prev => prev.map(page => (page.key === key ? { ...page, characterIds: ids } : page)))

  const replaceComicPages = (pages) => setComicPages((Array.isArray(pages) ? pages : []).map(page => makeComicPage(page)))

  const addComicPage = () => {
    if (comicPages.length >= maxItems) { toast(`${storyLabel}最多 ${maxItems} 幅`, true); return }
    const layout = isBook ? 'none' : comicLayoutMode === 'fixed' && comicFixedLayout ? comicFixedLayout : 'SB-002'
    const page = makeComicPage({ title: `第 ${comicPages.length + 1} 页`, theme: '', layout })
    setComicPages(prev => [...prev, page])
    setPageKey(page.key)
    setChapter('pages')
  }

  const copyComicPage = (key) => {
    if (comicPages.length >= maxItems) { toast(`${storyLabel}最多 ${maxItems} 幅`, true); return }
    setComicPages(prev => {
      const index = prev.findIndex(page => page.key === key)
      if (index < 0) return prev
      const copy = makeComicPage(prev[index])
      const next = [...prev]
      next.splice(index + 1, 0, copy)
      return next
    })
  }

  const moveComicPage = (key, dir) => setComicPages(prev => moveDraftCard(prev, key, dir))
  // 画布拖拽落点换算：把 key 卡片移动到目标序号（与 ↑↓ 按钮同一套数组语义）
  const moveCardTo = (list, key, toIndex) => {
    const from = list.findIndex(item => item.key === key)
    if (from < 0 || toIndex < 0 || toIndex >= list.length || from === toIndex) return list
    const next = [...list]
    const [item] = next.splice(from, 1)
    next.splice(toIndex, 0, item)
    return next
  }

  const removeComicPage = (key) => setComicPages(prev => prev.filter(page => page.key !== key))

  const addComicCharacter = () => {
    if (comicCharacters.length >= COMIC_CHARACTER_LIMIT) { toast(`角色设定最多 ${COMIC_CHARACTER_LIMIT} 个`, true); return }
    setComicCharacters(prev => [...prev, createComicCharacter({}, newId())])
  }

  const patchComicCharacter = (key, patch) => setComicCharacters(prev => prev.map(item => (item.key === key ? { ...item, ...patch } : item)))

  const replaceCastMember = (member, replacement) => {
    const before = member.id || member.key
    setComicCharacters(prev => prev.flatMap(item => item.key !== member.key ? [item] : replacement ? [{ ...castMember(replacement, member.key), useReferences: member.useReferences }] : []))
    setComicPages(prev => prev.map(page => !page.characterIds?.includes(before) ? page : {
      ...page, characterIds: page.characterIds.flatMap(id => id !== before ? [id] : replacement ? [replacement.id] : []),
    }))
  }

  const invalidComicCharacterIds = React.useMemo(() => {
    const valid = new Set(characterLibrary.map(item => item.id))
    return comicCharacters.filter(item => item.id && !valid.has(item.id)).map(item => item.id)
  }, [characterLibrary, comicCharacters])

  const addLibraryCharacter = (character) => {
    if (comicCharacters.length >= COMIC_CHARACTER_LIMIT) { toast(`角色设定最多 ${COMIC_CHARACTER_LIMIT} 个`, true); return }
    if (comicCharacters.some(item => item.id && item.id === character.id)) return
    setComicCharacters(prev => [...prev, castMember(character, newId())])
    setChapter('cast')
    if (!isBook) setModeView('comic')
    setMultiTab('plan')
  }

  const closeCharacters = () => {
    setResultSource(null)
    setCharacterManagerOpen(false)
    setCharacterSearch('')
    setCharacterCategory('全部')
  }

  const openCharacterEditor = async (member = {}) => {
    if (loadingEditor) return
    setLoadingEditor(true)
    try {
      const [detail, result] = await Promise.all([
        member.id ? getJson(`studio/character/detail?id=${encodeURIComponent(member.id)}`) : null,
        resultSource ? getJson(`studio/character/result?${new URLSearchParams(resultSource)}`) : null,
      ])
      const draft = createComicCharacter(detail?.character ?? member, member.key || newId())
      if (member.key) {
        draft.name = member.name
        draft.description = member.description
        if (member.refDataUrl || member.omitStandard) draft.refDataUrl = member.refDataUrl
      }
      if (result) draft.refDataUrl = result.refDataUrl
      setEditingCharacter(draft)
    } catch (err) { toast(err.message, true) } finally { setLoadingEditor(false) }
  }

  const saveLibraryCharacter = async character => {
    const { character: saved } = await postJson('studio/character/save', character)
    setCharacterLibrary(prev => [saved, ...prev.filter(item => item.id !== saved.id)])
    const member = comicCharacters.find(item => item.id === saved.id || item.key === editingCharacter.key)
    if (member) replaceCastMember(member, saved)
    setEditingCharacter(null)
    setCharacterSearch('')
    setCharacterCategory('全部')
    if (resultSource) { setResultSource(null); setCharacterManagerOpen(false) }
    toast('角色已保存到角色库')
  }

  const deleteLibraryCharacter = async (id) => {
    const character = characterLibrary.find(item => item.id === id)
    if (!character || !await confirmAction(`确定删除角色「${character.name}」吗？删除后不会影响已经生成的漫图。`, { title: '删除角色', confirmText: '删除', cancelText: '取消', danger: true })) return
    try {
      await postJson('studio/character/delete', { id })
      setCharacterLibrary(prev => prev.filter(item => item.id !== id))
      setCharacterCategory('全部')
      toast('角色已从角色库删除')
    } catch (err) { toast(err?.message || '删除角色失败', true) }
  }

  const onComicCharacterFile = (key, file) => {
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) { toast('角色参考图仅支持 PNG、JPEG 或 WebP 格式', true); return }
    if (file.size > 24 * 1024 * 1024) { toast('参考图过大，请压缩到 24MB 以内后再使用', true); return }
    const reader = new FileReader()
    reader.onload = () => patchComicCharacter(key, { refDataUrl: String(reader.result || ''), omitStandard: false })
    reader.onerror = () => toast('读取角色参考图失败', true)
    reader.readAsDataURL(file)
  }

  const applyRecommended = () => {
    if (!recommended) return
    patchRecipe(recommended)
    setRecommended(null)
    toast('已采用 AI 推荐配方')
  }

  const planSeriesDraft = async () => {
    if (busy) return
    const topicText = topic.trim()
    if (!topicText) { toast('请先填写系列母题', true); return }
    if (layoutMode === 'fixed' && !fixedLayout) { toast('请选择固定图型', true); return }
    if (draftCards.length && !await confirmAction('重新规划会替换当前套图，包括手动编辑的内容。', { title: '重新规划套图？', confirmText: '重新规划' })) return
    setBusy('plan')
    try {
      const result = await postJson('studio/plan', {
        mode: 'series',
        topic: topicText,
        count: seriesCount,
        layoutMode,
        fixedLayout: layoutMode === 'fixed' ? fixedLayout : '',
        layoutRequirement: layoutRequirement.trim(),
        recipe: seriesRecipe,
      })
      const cards = Array.isArray(result?.cards) ? result.cards : []
      replaceCards(cards)
      setSeriesOutline(String(result?.seriesOutline ?? '').slice(0, 420))
      const rec = result?.recommended
      if (rec && typeof rec === 'object') {
        const { layout: _layout, layoutVariant: _layoutVariant, ...visual } = rec
        setRecommended(Object.keys(visual).length ? visual : null)
      } else {
        setRecommended(null)
      }
      toast(result?.source === 'ai' ? `AI 已规划 ${cards.length} 张分镜` : `未调用模型，已生成 ${cards.length} 张占位草稿`)
    } catch (err) {
      toast(err?.message || '规划失败', true)
    } finally { setBusy('') }
  }

  const applyStoryCast = async selected => {
    if (selected.length + comicCharacters.length > COMIC_CHARACTER_LIMIT) throw new Error('本篇最多 3 位角色，请减少勾选。')
    const { cast, characters } = await postJson('studio/character/confirm', { characters: selected })
    setCharacterLibrary(characters)
    setComicCharacters(prev => [...prev, ...cast.map(c => castMember(c, newId()))])
    setStoryCastOpen(false)
    toast(`已加入 ${cast.length} 位角色，点击「${isBook ? 'AI 故事分页' : 'AI 规划分镜'}」自动安排出场`)
  }

  const planComicDraft = async () => {
    if (busy) return
    const source = topic.trim()
    if (!source) { toast('请先填写故事梗概或原文', true); return }
    if (!isBook && comicLayoutMode === 'fixed' && !comicFixedLayout) { toast('请选择固定图型', true); return }
    if (invalidComicCharacterIds.length) { toast('请先重新绑定或移出失效角色', true); return }
    const charProblem = validateComicCharacters(comicCharacters)
    if (charProblem) { toast(charProblem, true); return }
    if (comicPages.length && !await confirmAction('重新规划将替换当前分镜和手动调整的出场角色。', { title: '重新规划分镜？', confirmText: '重新规划' })) return
    setBusy('plan-comic')
    try {
      const result = await postJson('studio/plan', {
        mode: 'comic',
        source,
        count: comicCount,
        sceneIds,
        layoutMode: isBook ? 'ai' : comicLayoutMode,
        fixedLayout: !isBook && comicLayoutMode === 'fixed' ? comicFixedLayout : '',
        recipe: planningRecipe(),
      })
      const pages = Array.isArray(result?.pages) ? result.pages : []
      if (comicPages.length && (result.source !== 'ai' || !pages.length)) {
        toast('未获得有效分镜，已保留原分镜和出场安排。', true)
        return
      }
      replaceComicPages(pages)
      setChapter('pages')
      setComicOutline(String(result?.outline ?? '').slice(0, 420))
      const assigned = pages.filter(page => Array.isArray(page.characterIds)).length
      toast(result?.source === 'ai' ? `AI 已规划 ${pages.length} 页分镜${comicCharacters.length ? `，其中 ${assigned} 页已分配角色，其余默认全员` : ''}` : `未获得有效分镜，已生成 ${pages.length} 页占位草稿`)
    } catch (err) {
      toast(err?.message || '规划失败', true)
    } finally { setBusy('') }
  }

  const replanComicPageAt = async (page, index) => {
    if (busy) return
    const source = topic.trim()
    if (!source) { toast('请先填写故事梗概或原文', true); return }
    setBusy('replan')
    setReplanKey(page.key)
    try {
      const result = await postJson('studio/replan-page', {
        source,
        pages: comicPages.map(comicPagePayload),
        pageIndex: index,
        outline: comicOutline.trim(),
        layoutMode: isBook ? 'ai' : comicLayoutMode,
        fixedLayout: !isBook && comicLayoutMode === 'fixed' ? comicFixedLayout : '',
        recipe: planningRecipe(),
      })
      const next = result?.page
      if (result.source === 'ai' && next && typeof next === 'object') {
        patchComicPage(page.key, {
          ...(page.characterIds == null && Array.isArray(next.characterIds) ? { characterIds: next.characterIds } : {}),
          title: String(next.title ?? '').slice(0, 60),
          theme: String(next.theme ?? '').slice(0, 300),
          text: String(next.text ?? '').slice(0, 400),
          layout: String(next.layout ?? page.layout ?? ''),
          ...(next.layoutVariant !== undefined && next.layoutVariant !== null && next.layoutVariant !== ''
            ? { layoutVariant: normalizeLayoutVariant(next.layoutVariant, 1) }
            : {}),
        })
      }
      toast(result?.source === 'ai' ? `已重新规划第 ${index + 1} 页` : `未调用模型，第 ${index + 1} 页保持原样`)
    } catch (err) {
      toast(err?.message || '单页重规划失败', true)
    } finally { setBusy(''); setReplanKey('') }
  }

  const generateComic = async (sampleOnly) => {
    if (busy || !recipe) return
    const castIds = new Set(comicCharacters.map(c => c.id || c.key))
    const invalidPage = comicPages.findIndex(page => page.characterIds?.some(id => !castIds.has(id)))
    if (invalidPage >= 0) { toast(`请先处理第 ${invalidPage + 1} 页失效的出场角色`, true); return }
    const missingScene = comicPages.findIndex(page => page.sceneId && !scenes.some(s => s.id === page.sceneId))
    if (missingScene >= 0) { toast(`第 ${missingScene + 1} 页的场景已失效，请重新选择或取消绑定`, true); return }
    const problem = validateComicPages(comicPages, maxItems)
    if (problem) { toast(problem, true); return }
    if (invalidComicCharacterIds.length) { toast('请先重新绑定或移出失效角色', true); return }
    const charProblem = validateComicCharacters(comicCharacters)
    if (charProblem) { toast(charProblem, true); return }
    if (!packReady) { toast('资源包尚未就绪，请先配置本地资源目录或同步官方资源', true); return }
    const count = comicPages.length
    const ok = sampleOnly
      ? await confirmAction(`将先生成第 1 页样张（${recipe.provider} · ${recipe.model}），确认满意后再生成其余 ${Math.max(count - 1, 0)} 页。`, {
        title: '先出样张', confirmText: '生成样张',
      })
      : await confirmAction(`将生成 ${count} 幅${storyLabel}插画（${recipe.provider} · ${recipe.model}），是否继续？`, {
        title: `生成全套${storyLabel}`, confirmText: '开始生成',
      })
    if (!ok) return
    setBusy(sampleOnly ? 'sample' : 'create')
    try {
      const jobTitle = title.trim() || topic.trim().slice(0, 28) || `${storyLabel} ${count} 幅`
      const { job } = await postJson('studio/create', {
        mode: 'comic',
        title: jobTitle,
        topic: topic.trim(),
        ...(articleId ? { articleId } : {}),
        seriesOutline: comicOutline.trim(),
        recipe: comicRecipe,
        items: comicPages.map(comicPagePayload),
        page: { sampleOnly: !!sampleOnly, anchorIndex: 0 },
      })
      await postJson('studio/start', { id: job.id, sampleOnly: !!sampleOnly })
      await openJob(job.id, isBook ? 'book' : 'comic')
      if (currentMode.current === (isBook ? 'book' : 'comic')) setMultiTab('preview')
      await refresh({ quiet: true })
      toast(sampleOnly ? '样张生成中，完成后可确认再生成其余页' : `已开始生成${storyLabel}`)
    } catch (err) {
      toast(err?.message || '生成失败', true)
    } finally { setBusy('') }
  }

  const importCsvText = async (raw) => {
    if (busy) return
    const text = String(raw ?? '')
    if (!text.trim()) { toast('请粘贴或选择 CSV 内容', true); return }
    setBusy('csv')
    try {
      const result = await postJson('studio/csv', { csv: text })
      const cards = Array.isArray(result?.cards) ? result.cards : []
      replaceCards(cards)
      setRecommended(null)
      setCsvOpen(false)
      setCsvText('')
      toast(`已导入 ${cards.length} 张分镜`)
    } catch (err) {
      toast(err?.message || 'CSV 导入失败', true)
    } finally { setBusy('') }
  }

  const onCsvFile = async (file) => {
    try {
      const text = await file.text()
      setCsvText(text)
      await importCsvText(text)
    } catch (err) {
      toast(err?.message || '读取 CSV 文件失败', true)
    }
  }

  const generateSeries = async (sampleOnly) => {
    if (busy || !recipe) return
    const problem = validateDraftCards(draftCards, maxItems)
    if (problem) { toast(problem, true); return }
    if (!packReady) { toast('资源包尚未就绪，请先配置本地资源目录或同步官方资源', true); return }
    const count = draftCards.length
    const ok = sampleOnly
      ? await confirmAction(`将先生成第 1 张样张（${recipe.provider} · ${recipe.model}），确认满意后再生成其余 ${Math.max(count - 1, 0)} 张。`, {
        title: '先出样张', confirmText: '生成样张',
      })
      : await confirmAction(`将生成 ${count} 张系列图（${recipe.provider} · ${recipe.model}），是否继续？`, {
        title: '生成全套系列图', confirmText: '开始生成',
      })
    if (!ok) return
    setBusy(sampleOnly ? 'sample' : 'create')
    try {
      const jobTitle = title.trim() || topic.trim().slice(0, 28) || `系列 ${count} 张`
      const { job } = await postJson('studio/create', {
        mode: 'series',
        title: jobTitle,
        topic: topic.trim(),
        ...(articleId ? { articleId } : {}),
        seriesOutline: seriesOutline.trim(),
        recipe: seriesRecipe,
        items: draftCards.map(draftCardPayload),
        page: { sampleOnly: !!sampleOnly, anchorIndex: 0 },
      })
      await postJson('studio/start', { id: job.id, sampleOnly: !!sampleOnly })
      await openJob(job.id, 'series')
      if (currentMode.current === 'series') setMultiTab('preview')
      await refresh({ quiet: true })
      toast(sampleOnly ? '样张生成中，完成后可确认再生成其余' : '已开始生成系列套图')
    } catch (err) {
      toast(err?.message || '生成失败', true)
    } finally { setBusy('') }
  }

  const exportZip = async () => {
    if (!activeJob) return
    setBusy('zip')
    try {
      const stitchQuery = zipStitch ? '&stitch=1' : ''
      const res = await fetch(apiUrl(`studio/zip?id=${encodeURIComponent(activeJob.id)}${stitchQuery}`))
      if (!res.ok) {
        let body = null
        try { body = await res.json() } catch { /* 非 JSON 响应 */ }
        throw new Error(body?.error || `导出失败（${res.status}）`)
      }
      downloadBlob(zipFilename(activeJob.id), await res.blob())
      toast(zipStitch ? '已导出 ZIP（含竖条长图 long.png）' : '已导出 ZIP')
    } catch (err) {
      toast(err?.message || '导出 ZIP 失败', true)
    } finally { setBusy('') }
  }

  const importRecipeFile = async (file) => {
    let doc = null
    try {
      doc = JSON.parse(await file.text())
    } catch {
      toast('配方文件格式不正确：不是合法 JSON', true)
      return
    }
    try {
      const parsed = parseImportedRecipe(doc, maxItems)
      if (parsed.total > maxItems) {
        toast(`配方文件包含 ${parsed.total} 张分镜，系列图最多 ${maxItems} 张，请删减后再导入`, true)
        return
      }
      const rawComic = doc?.recipe?.comic ?? doc?.comic
      const importingBook = parsed.characters && rawComic?.book === true
      const destinationMode = parsed.characters ? (importingBook ? 'book' : 'comic') : parsed.cards.length ? 'series' : creativeMode
      patchRecipe(parsed.fields, destinationMode)
      setRecipe(prev => {
        if (!prev) return prev
        const next = { ...prev, ...parsed.fields }
        if (rawComic) {
          next.comic = {
            narration: rawComic.narration !== false,
            bubble: rawComic.bubble !== false,
            characterRefs: [],
          }
        }
        return next
      })
      const destination = parsed.characters ? (importingBook ? bookDraft : regularDraft) : parsed.cards.length ? seriesDraft : drafts[creativeMode]
      if (parsed.title) destination.setTitle(parsed.title.slice(0, 120))
      if (parsed.topic) destination.setTopic(parsed.topic.slice(0, parsed.characters ? 8000 : 4000))
      if (parsed.characters) {
        if (parsed.cards.length) {
          destination.setComicPages(parsed.cards.map(card => makeComicPage({
            ...card,
            layout: card.layout === 'none' ? '' : card.layout,
            ...(card.layoutVariant !== undefined ? { layoutVariant: card.layoutVariant } : {}),
          })))
        }
        destination.setSceneIds([...new Set(parsed.cards.map(card => card.sceneId).filter(id => scenes.some(s => s.id === id)))])
        destination.setComicCharacters(parsed.characters.map(c => {
          const entry = characterLibrary.find(item => item.id === c.id)
          return { ...c, hasImage: entry?.hasImage, updatedAt: entry?.updatedAt }
        }))
        setMultiTab('plan')
        destination.setChapter(parsed.cards.length ? 'pages' : 'cast')
        destination.setComicOutline(parsed.outline || '')
        setModeView(importingBook ? 'book' : 'comic')
        setRecommended(null)
        toast(parsed.cards.length ? `已导入配方与 ${parsed.cards.length} 幅${importingBook ? '绘本' : '漫图'}分镜` : '已导入配方')
        return
      }
      if (parsed.cards.length) {
        setDraftCards(parsed.cards.map(card => ({ ...card, key: newId() })))
        setMultiTab('plan')
        setSeriesOutline(parsed.outline)
        setModeView('series')
        setRecommended(null)
        toast(`已导入配方与 ${parsed.cards.length} 张分镜`)
      } else {
        toast('已导入配方')
      }
    } catch (err) {
      toast(err?.message || '导入配方失败', true)
    }
  }

  const jobAction = async (kind, payload = {}, confirmText = '') => {
    if (!activeJob) return
    if (confirmText) {
      const ok = await confirmAction(confirmText, { title: '图室操作', confirmText: '继续' })
      if (!ok) return
    }
    setBusy(kind)
    try {
      await postJson(`studio/${kind}`, { id: activeJob.id, ...payload })
      if (currentMode.current === studioJobMode(activeJob) && requestedJobId.current === activeJob.id) await openJob(activeJob.id, studioJobMode(activeJob))
      await refresh({ quiet: true })
    } catch (err) {
      toast(err?.message || '操作失败', true)
    } finally { setBusy('') }
  }

  const retryItem = async (item) => {
    if (!activeJob) return
    const unit = activeJob.mode === 'comic' ? '页' : '张'
    const ok = await confirmAction(`将重新生成第 ${item.index + 1} ${unit}（${item.title || '未命名'}），是否继续？`, {
      title: unit === '页' ? '重试单页' : '重试单张', confirmText: '重新生成',
    })
    if (!ok) return
    setBusy('retry')
    try {
      await postJson('studio/retry', { id: activeJob.id, itemId: item.id, all: false })
      if (currentMode.current === studioJobMode(activeJob) && requestedJobId.current === activeJob.id) await openJob(activeJob.id, studioJobMode(activeJob))
      await refresh({ quiet: true })
    } catch (err) {
      toast(err?.message || '重试失败', true)
    } finally { setBusy('') }
  }

  const exportRecipe = async () => {
    if (!activeJob) return
    setBusy('export')
    try {
      const result = await postJson('studio/export-recipe', { id: activeJob.id })
      downloadJson(result?.filename, result?.recipe)
      toast('已导出配方 JSON')
    } catch (err) {
      toast(err?.message || '导出失败', true)
    } finally { setBusy('') }
  }

  const deleteJob = async () => {
    if (!activeJob) return
    const ok = await confirmAction('删除这个图室任务及其全部图片？此操作不可撤销。', {
      title: '删除任务', confirmText: '删除', danger: true,
    })
    if (!ok) return
    setBusy('delete')
    try {
      await postJson('studio/delete', { id: activeJob.id })
      const mode = studioJobMode(activeJob)
      if (modeJobs.current[mode] === activeJob.id) modeJobs.current[mode] = ''
      if (currentMode.current === mode && requestedJobId.current === activeJob.id) void openJob('', mode)
      await refresh({ quiet: true })
      toast('任务已删除')
    } catch (err) {
      toast(err?.message || '删除失败', true)
    } finally { setBusy('') }
  }

  const bringArticle = async (nextId) => {
    setArticleId(nextId)
    if (!nextId) return
    const meta = liveArticles.find(a => a.id === nextId)
    try {
      const result = await getJson(`markdown?id=${encodeURIComponent(nextId)}`)
      const markdown = String(result?.markdown ?? '').trim()
      const limit = modeView === 'comic' ? 8000 : 4000
      if (markdown) {
        setTopic(markdown.slice(0, limit))
        if (meta?.title) setTitle(prev => prev || String(meta.title).slice(0, 120))
        toast(`已带入稿件《${meta?.title || '未命名'}》的正文（${Math.min(markdown.length, limit)} 字）`)
      } else {
        toast('这篇稿件正文为空，未带入内容', true)
      }
    } catch (err) {
      toast(err?.message || '读取稿件正文失败', true)
    }
  }

  const applyLibrary = async (item) => {
    if (!activeJob || !item || busy) return
    setBusy('apply')
    try {
      await postJson('studio/apply', applyPayload({ jobId: activeJob.id, itemId: item.id, target: 'library' }))
      toast('已存入图库（图室原图保持不变）')
    } catch (err) {
      toast(err?.message || '存入图库失败', true)
    } finally { setBusy('') }
  }

  const exportStitch = async () => {
    if (!activeJob) return
    setBusy('stitch')
    try {
      const res = await fetch(apiUrl(`studio/stitch?id=${encodeURIComponent(activeJob.id)}`))
      if (!res.ok) {
        let body = null
        try { body = await res.json() } catch { /* 非 JSON 响应 */ }
        throw new Error(body?.error || `拼长图失败（${res.status}）`)
      }
      downloadBlob(stitchFilename(activeJob.id), await res.blob())
      toast('已导出竖条长图（不改变单页原图）')
    } catch (err) {
      toast(err?.message || '拼长图失败', true)
    } finally { setBusy('') }
  }

  const shareRecipe = async () => {
    if (!activeJob) return
    setBusy('share')
    try {
      const result = await postJson('studio/export-recipe', { id: activeJob.id })
      const text = shareRecipeText(result?.recipe)
      copyText(text, '已复制脱敏配方，可直接分享', {
        onFail: () => {
          try { downloadJson('studio-recipe-share.json', JSON.parse(text)) } catch { /* 忽略 */ }
        },
      })
    } catch (err) {
      toast(err?.message || '分享配方失败', true)
    } finally { setBusy('') }
  }

  if (screen === 'loading') {
    return <main className="ws-page ws-studio-page"><div className="ws-studio-loading"><span className="ws-shimmer">正在打开图室…</span></div></main>
  }
  if (screen === 'error') {
    const message = loadError || studioStateError(state) || '加载图室失败'
    return (
      <main className="ws-page ws-studio-page">
        <div className="ws-studio-loading">
          <div className="ws-studio-error" role="alert">
            <span>图室加载失败：{message}，4 秒后自动重试。</span>
            <button type="button" className="ws-btn" onClick={() => void refresh()}>立即重试</button>
          </div>
        </div>
      </main>
    )
  }

  const activeItems = Array.isArray(activeJob?.items) ? activeJob.items : []
  const failedItems = activeItems.filter(it => it.status === 'failed')
  const okCount = activeItems.filter(it => it.status === 'succeeded').length
  const remainingItems = activeItems.filter(it => it.status === 'pending' || it.status === 'interrupted')
  const isActiveBusy = activeJob?.status === 'running' || activeJob?.status === 'queued'
  const samplePending = activeJob?.sampleOnly === true && !activeJob?.anchorItemId
  const visibleCount = modeView === 'single' ? 1 : modeView === 'series' ? draftCards.length : modeView === 'comic' ? comicPages.length : 0
  const itemUnit = activeJob?.mode === 'comic' ? '页' : '张'
  const isSingle = modeView === 'single'
  const isMulti = !isSingle
  const generateBatch = modeView === 'series' ? generateSeries : generateComic
  const isSeries = modeView === 'series'
  const currentPage = comicPages.find(page => page.key === pageKey) || comicPages[0]
  const planDraft = isSeries ? planSeriesDraft : planComicDraft
  const planLabel = isSeries ? 'AI 规划套图' : isBook ? 'AI 故事分页' : 'AI 规划分镜'
  const needsPlan = isMulti && !visibleCount
  const planning = busy === 'plan' || busy === 'plan-comic'
  const historyVisible = showHistory || isSingle || multiTab === 'preview'
  const applyGuideExample = (modeId, exampleTopic) => {
    setModeView(modeId)
    if (modeId !== 'single') setMultiTab('plan')
    const destination = drafts[modeId]
    destination.setTopic(exampleTopic)
    setHowtoOpen(false)
    toast('已填入示例主题，可按需修改后生成')
  }

  const workspaceHeader = (
    <>
      <header className="ws-studio-top">
        <div className="ws-studio-top-title">
          <h1>图室</h1>
          <div className="ws-studio-mode-tabs" role="group" aria-label="创作模式">
            {STUDIO_MODES_VIEW.map(m => (
              <button key={m.id} type="button" aria-pressed={creativeMode === m.id}
                className={`ws-studio-mode-tab${creativeMode === m.id ? ' is-active' : ''}`}
                onClick={() => { if (creativeMode !== m.id) { setModeView(m.id); setMultiTab('plan') } }}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ws-studio-top-actions">
          {isMulti && multiTab === 'plan' && <button type="button" className="ws-btn ws-btn-line" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>{showHistory ? '收起历史' : '任务与历史'}</button>}
          <button type="button" className="ws-btn ws-btn-line" onClick={() => setCharacterManagerOpen(true)}>角色库{characterLibrary.length ? ` · ${characterLibrary.length}` : ''}</button>
          <button type="button" className="ws-btn ws-btn-line" onClick={openPromptLibrary}>提示词库</button>
          <button type="button" className="ws-btn ws-btn-line" disabled={!topic.trim() && !recipe?.promptLibraryText && !recipe?.extra} onClick={() => setPromptLibrary({ initial: {
            name: title || topic.slice(0, 28), type: recipe.promptLibraryMode === 'raw' ? 'full' : 'template',
            content: recipe.promptLibraryMode === 'raw' ? recipe.promptLibraryText : [topic, recipe.promptLibraryText, recipe.extra].filter(Boolean).join('\n'),
            model: recipe.model ? `${recipe.provider}:${recipe.model}` : '', ratio: recipe.ratio, quality: recipe.resolution,
          } })}>存入提示词库</button>
          <button type="button" className="ws-btn ws-btn-line" aria-haspopup="dialog" onClick={() => setSceneOpen(true)}>场景库</button>
          <button type="button" className="ws-btn ws-btn-line" aria-haspopup="dialog" onClick={() => { setHowtoMode(creativeMode); setHowtoOpen(true) }}>使用说明</button>
          <button type="button" className="ws-btn ws-btn-line" onClick={() => setPackGuideOpen(v => !v)}>{packGuideOpen ? '收起资源包' : '资源包'}</button>
          <button type="button" className="ws-btn ws-btn-line" onClick={() => void refresh()}>刷新</button>
        </div>
      </header>
      {loadError ? (
        <div className="ws-studio-error" role="alert">
          <span>加载失败：{loadError}</span>
          <button type="button" className="ws-btn" onClick={() => void refresh()}>重试</button>
        </div>
      ) : null}
      {(!packReady || packGuideOpen) && catalog ? (
        <div>
          <p className={`ws-studio-pack-line${packReady ? '' : ' is-warn'}`}>{packInfo.text}{catalog.attribution && ` · 画风来源：${attributionText(catalog.attribution)}`}</p>
          <PackGuide pack={catalog} onRefresh={() => refresh()} />
        </div>
      ) : null}
      <div className="ws-studio-compose" key={creativeMode}>
        <label className="ws-studio-compose-field">
          <span>{modeView === 'series' ? '系列名称' : isBook ? '绘本书名' : modeView === 'comic' ? '漫图名称' : '图片名称'}</span>
          <input className="ws-studio-input" type="text" value={title} maxLength={120} placeholder="可选，默认取主题前几个字" onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="ws-studio-compose-field is-grow">
          <span>{modeView === 'series' ? '系列母题' : modeView === 'comic' ? '故事梗概 / 原文' : '画面主题'}</span>
          <textarea
            className="ws-studio-input ws-studio-textarea"
            rows={3}
            value={topic}
            maxLength={modeView === 'comic' ? 8000 : 4000}
            placeholder={
              modeView === 'series' ? '整套图共同的主题，例如：山间咖啡馆的四季'
                : modeView === 'comic' ? '粘贴故事梗概或原文，例如：一只小狐狸在雪夜里寻找走丢的月亮'
                  : '描述想画的画面，例如：清晨窗边喝咖啡的橘猫，阳光斜照'
            }
            onChange={(event) => setTopic(event.target.value)}
          />
        </label>
        {recipe?.promptLibraryText ? (
          <label className="ws-studio-compose-field is-grow">
            <span>已选提示词 · {recipe.promptLibraryMode === 'raw' ? '原始模式（不拼接主题）' : '融合模式'} <button type="button" className="ws-btn ws-btn-line" onClick={() => patchRecipe({ promptLibraryText: '', promptLibraryMode: '' })}>移除</button></span>
            <textarea className="ws-studio-input ws-studio-textarea" rows={2} value={recipe.promptLibraryText} onChange={event => patchRecipe({ promptLibraryText: event.target.value })} aria-label="已选提示词" />
          </label>
        ) : null}
        <label className="ws-studio-compose-field ws-studio-article-field">
          <span>从稿件带入</span>
          <select
            className="ws-studio-input"
            value={articleId}
            aria-label="从稿件带入"
            onChange={(event) => void bringArticle(event.target.value)}
          >
            <option value="">不使用稿件</option>
            {liveArticles.map(a => <option key={a.id} value={a.id}>{a.title || '未命名稿件'}</option>)}
          </select>
        </label>
        <div className="ws-studio-compose-actions" role="group" aria-label="生成操作">
          <button type="button" className="ws-btn ws-btn-dark is-primary" disabled={Boolean(busy) || !packReady} onClick={() => {
            if (needsPlan) { setMultiTab('plan'); void planDraft() }
            else if (isSingle) void generateSingle()
            else void generateBatch(false)
          }}>
            {planning ? '规划中…' : busy === 'create' ? '生成中…' : needsPlan ? planLabel : isSingle ? '生成图片' : `生成全套 · ${visibleCount}${isSeries ? '张' : '页'}`}
          </button>
          {isMulti && !needsPlan ? (
            <button type="button" className="ws-btn ws-btn-line" disabled={Boolean(busy) || !packReady} onClick={() => void generateBatch(true)}>
              {busy === 'sample' ? '生成样张中…' : '先出样张'}
            </button>
          ) : null}
        </div>
      </div>
    </>
  )

  const storyboard = modeView === 'series' ? (
        <section className="ws-studio-board" aria-label="系列分镜草稿">
          <div className="ws-studio-board-body">
            <div className="ws-studio-board-block ws-studio-board-setup">
              <label className="ws-studio-inline-field">
                <span>规划张数</span>
                <input
                  className="ws-studio-input ws-studio-num"
                  type="number"
                  min="1"
                  max={maxItems}
                  value={seriesCount}
                  aria-label="规划张数"
                  onChange={(event) => setSeriesCount(clampSeriesCount(event.target.value, maxItems))}
                />
              </label>
              <div className="ws-studio-inline-field">
                <span>图型策略</span>
                <Segmented options={SERIES_LAYOUT_MODE_OPTIONS} value={layoutMode} label="图型策略" onChange={(value) => setLayoutMode(value)} />
              </div>
              {layoutMode === 'fixed' ? (
                <div className="ws-studio-inline-field is-layout">
                  <span>固定图型</span>
                  <SelectorButton
                    kind="layout"
                    value={fixedLayout}
                    catalog={catalog}
                    placeholder="选择固定图型"
                    onClick={() => (packReady ? setPicker({ kind: 'layout', scope: 'fixed' }) : toast('资源包尚未就绪', true))}
                  />
                </div>
              ) : null}
              <label className="ws-studio-inline-field ws-studio-board-req">
                <span>图型要求（可选）</span>
                <input
                  className="ws-studio-input"
                  type="text"
                  value={layoutRequirement}
                  maxLength={600}
                  placeholder="例如：每张都带右下角小标题；统一不出现人物"
                  onChange={(event) => setLayoutRequirement(event.target.value)}
                  aria-label="图型要求"
                />
              </label>
            </div>
            {recommended ? (
              <div className="ws-studio-recommend" role="status">
                <span>AI 推荐：{recommendedText(recommended)}</span>
                <button type="button" className="ws-btn ws-btn-line" onClick={applyRecommended}>采用推荐</button>
                <button type="button" className="ws-btn ws-btn-line" onClick={() => setRecommended(null)}>忽略</button>
              </div>
            ) : null}
            {csvOpen ? (
              <div className="ws-studio-csv">
                <p className="ws-muted ws-small">首行可为表头（主题 / 标题 / 文案 / 图型），也兼容无表头（按 主题,文案,图型 列序）；最多 {maxItems} 行，超过会整体拒绝、不会截断。</p>
                <textarea
                  className="ws-studio-input ws-studio-textarea"
                  value={csvText}
                  rows={4}
                  placeholder={'主题,文案,图型\n雨夜霓虹下的便利店,尝试新品咖啡,SC-001'}
                  onChange={(event) => setCsvText(event.target.value)}
                  aria-label="CSV 内容"
                />
                <div className="ws-studio-csv-actions">
                  <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'csv'} onClick={() => void importCsvText(csvText)}>
                    {busy === 'csv' ? '导入中…' : '导入 CSV'}
                  </button>
                  <label className="ws-btn ws-btn-line">
                    选择 CSV 文件
                    <input
                      type="file"
                      accept=".csv,.tsv,text/csv,text/plain"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void onCsvFile(file)
                      }}
                    />
                  </label>
                  <button type="button" className="ws-btn ws-btn-line" onClick={() => { setCsvOpen(false); setCsvText('') }}>取消</button>
                </div>
              </div>
            ) : null}
            {draftCards.length ? (
              <StudioBoardCanvas
                cards={draftCards}
                label="系列分镜列表"
                renderCard={(card, index) => (
                  <div className="ws-studio-draft-card-body">
                    <input
                      className="ws-studio-input ws-studio-draft-title"
                      type="text"
                      value={card.title}
                      maxLength={60}
                      placeholder="标题（可选）"
                      aria-label={`第 ${index + 1} 张标题`}
                      onChange={(event) => patchCard(card.key, { title: event.target.value })}
                    />
                    <textarea
                      className="ws-studio-input ws-studio-textarea ws-studio-draft-theme"
                      value={card.theme}
                      maxLength={300}
                      rows={2}
                      placeholder="画面主题：描述这一张看得见的画面、动作与氛围"
                      aria-label={`第 ${index + 1} 张主题`}
                      onChange={(event) => patchCard(card.key, { theme: event.target.value })}
                    />
                    <div className="ws-studio-draft-meta">
                      <input
                        className="ws-studio-input ws-studio-draft-text"
                        type="text"
                        value={card.text}
                        maxLength={600}
                        placeholder="画面文案/文字（纯图可留空）"
                        aria-label={`第 ${index + 1} 张文案`}
                        onChange={(event) => patchCard(card.key, { text: event.target.value })}
                      />
                      <button type="button" className="ws-btn ws-btn-line" onClick={() => setPromptLibrary({ target: { mode: 'series', key: card.key } })}>提示词库</button>
                      {card.promptLibraryText && <PagePrompt row={card} patch={patchCard} />}
                      <SelectorButton
                        kind="layout"
                        value={card.layout}
                        catalog={catalog}
                        placeholder="不指定图型"
                        onClick={() => (packReady ? setPicker({ kind: 'layout', scope: 'card', key: card.key }) : toast('资源包尚未就绪', true))}
                      />
                      {card.layout === 'SC-021' ? (
                        <div className="ws-studio-variant-row">
                          <span className="ws-muted ws-small">构图变体</span>
                          <Segmented
                            options={layoutVariantOptions()}
                            value={normalizeLayoutVariant(card.layoutVariant, 1)}
                            label={`第 ${index + 1} 张构图变体`}
                            onChange={(value) => patchCard(card.key, { layoutVariant: Number(value) })}
                          />
                        </div>
                      ) : null}
                    </div>
                    <div className="ws-studio-draft-ops">
                      <button type="button" className="ws-btn ws-btn-line" title="前移" aria-label={`第 ${index + 1} 张前移`} disabled={index === 0} onClick={() => moveCard(card.key, -1)}>↑</button>
                      <button type="button" className="ws-btn ws-btn-line" title="后移" aria-label={`第 ${index + 1} 张后移`} disabled={index === draftCards.length - 1} onClick={() => moveCard(card.key, 1)}>↓</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`复制第 ${index + 1} 张`} onClick={() => copyCard(card.key)}>复制</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`删除第 ${index + 1} 张`} onClick={() => removeCard(card.key)}>删除</button>
                    </div>
                  </div>
                )}
              />
            ) : (
              <div className="ws-studio-board-empty">
                <strong>计划制作 {seriesCount} 张图</strong>
                <p>填写母题后用「AI 规划套图」拆分内容，或导入 CSV。所有图片共用一套配方。</p>
                <div className="ws-studio-contact-sheet">
                  {Array.from({ length: seriesCount }, (_, i) => <span key={i}>{String(i + 1).padStart(2, '0')}</span>)}
                </div>
              </div>
            )}
            <label className="ws-studio-board-outline">
              <span>全套统一要求 · 应用于每张图</span>
              <textarea
                className="ws-studio-input ws-studio-textarea"
                value={seriesOutline}
                maxLength={420}
                rows={2}
                placeholder="留空时自动生成整套风格与版式一致性约束（不含各张内容）"
                aria-label="系列总纲"
                onChange={(event) => setSeriesOutline(event.target.value)}
              />
            </label>
          </div>
        </section>
  ) : modeView === 'comic' ? (
        <section className="ws-studio-board" aria-label={`${storyLabel}分镜草稿`}>
          <div className="ws-studio-chapters" role="group" aria-label="故事编辑">
            {Object.entries({ setup: '故事设定', cast: '角色与场景', pages: isBook ? '逐幅插画' : '逐页分镜' }).map(([id, name], i) => (
              <button key={id} type="button" aria-pressed={chapter === id} onClick={() => setChapter(id)}>
                <span>0{i + 1}</span>{name}
              </button>
            ))}
          </div>
          <div className="ws-studio-board-body" key={chapter}>
            {chapter === 'setup' && <>
            <p className="ws-studio-board-hint">{isBook ? '每幅插画独立生成，不在图中绘制文字。单页为 3:4，跨页横图拆成两页。完成后在画面预览里排版并导出 PDF。' : '先确定页数和叙事方式，再选角色与场景。AI 会按故事规划分镜，也可以手动添加页面。'}</p>
            <div className="ws-studio-board-block ws-studio-board-setup">
              <label className="ws-studio-inline-field">
                <span>{isBook ? '插画数' : '页数'}</span>
                <input
                  className="ws-studio-input ws-studio-num"
                  type="number"
                  min="2"
                  max={maxItems}
                  value={comicCount}
                  aria-label="规划页数"
                  onChange={(event) => setComicCount(clampComicCount(event.target.value, maxItems))}
                />
              </label>
              {isBook ? <span className="ws-studio-board-hint">{comicPages.length} 幅插画 · {comicPages.reduce((n, p) => n + (p.spread ? 2 : 1), 0)} 页内文起，另含封面</span> : <div className="ws-studio-inline-field">
                <span>图型策略</span>
                <Segmented options={COMIC_LAYOUT_MODE_OPTIONS} value={comicLayoutMode} label="漫图图型策略" onChange={(value) => setComicLayoutMode(value)} />
              </div>}
              {!isBook && comicLayoutMode === 'fixed' ? (
                <div className="ws-studio-inline-field is-layout">
                  <span>固定图型</span>
                  <SelectorButton
                    kind="layout"
                    value={comicFixedLayout}
                    catalog={catalog}
                    placeholder="选择固定分镜图型"
                    onClick={() => (packReady ? setPicker({ kind: 'layout', scope: 'comicFixed', sbOnly: true }) : toast('资源包尚未就绪', true))}
                  />
                </div>
              ) : null}
            </div>
            {!isBook && <div className="ws-studio-board-block ws-studio-comic-rules">
              <div className="ws-studio-inline-field">
                <span>旁白</span>
                <Segmented
                  options={COMIC_TOGGLE_OPTIONS}
                  value={recipe?.comic?.narration === false ? 'off' : 'on'}
                  label="旁白开关"
                  onChange={(value) => patchComic({ narration: value === 'on' })}
                />
              </div>
              <div className="ws-studio-inline-field">
                <span>对话气泡</span>
                <Segmented
                  options={COMIC_TOGGLE_OPTIONS}
                  value={recipe?.comic?.bubble === false ? 'off' : 'on'}
                  label="对话气泡开关"
                  onChange={(value) => patchComic({ bubble: value === 'on' })}
                />
              </div>
              <span className="ws-muted ws-small">常用分镜图型（点击设为固定图型）：</span>
              {COMIC_LAYOUT_RECOMMENDATIONS.map(id => (
                <button
                  key={id}
                  type="button"
                  className={`ws-studio-chip${comicLayoutMode === 'fixed' && comicFixedLayout === id ? ' is-active' : ''}`}
                  title={selectionName(catalog, 'layout', id)}
                  onClick={() => { setComicLayoutMode('fixed'); setComicFixedLayout(id) }}
                >{id} · {selectionName(catalog, 'layout', id)}</button>
              ))}
            </div>}
            </>}
            {chapter === 'cast' && <>
            <div className="ws-studio-board-block ws-studio-comic-characters">
              <div className="ws-studio-board-section-head">
                <div className="ws-studio-board-title">
                  <h3>角色设定</h3>
                  <span className="ws-studio-board-cap">最多 {COMIC_CHARACTER_LIMIT} 个 · 跨页保持一致</span>
                </div>
                <div className="ws-studio-board-actions">
                  <button type="button" className="ws-btn ws-btn-line" onClick={() => setCharacterManagerOpen(true)}>角色库{characterLibrary.length ? ` · ${characterLibrary.length}` : ''}</button>
                  <button type="button" className="ws-btn ws-btn-line" onClick={addComicCharacter}>新建角色</button>
                  <button type="button" className="ws-btn ws-btn-dark" disabled={!!busy || comicCharacters.length >= COMIC_CHARACTER_LIMIT} onClick={() => topic.trim() ? setStoryCastOpen(true) : toast('请先填写故事梗概或原文', true)}>AI 提取角色</button>
                </div>
              </div>
              {invalidComicCharacterIds.length ? <p className="ws-studio-character-warning">有角色已不在角色库中。请在下方重新绑定以保留分镜出场安排，或将其移出本篇。</p> : null}
              {comicCharacters.length ? (
                <ul className="ws-studio-character-list">
                  {comicCharacters.map((character, index) => (
                    <li key={character.key} className="ws-studio-character">
                      <div className="ws-studio-character-row">
                        <input
                          className="ws-studio-input"
                          type="text"
                          value={character.name}
                          maxLength={60}
                          placeholder={`角色 ${index + 1} 名称`}
                          aria-label={`角色 ${index + 1} 名称`}
                          onChange={(event) => patchComicCharacter(character.key, { name: event.target.value })}
                        />
                        <input
                          className="ws-studio-input"
                          type="text"
                          value={character.description}
                          maxLength={400}
                          placeholder="外貌、服装、配色等稳定特征"
                          aria-label={`角色 ${index + 1} 描述`}
                          onChange={(event) => patchComicCharacter(character.key, { description: event.target.value })}
                        />
                        {invalidComicCharacterIds.includes(character.id) ? (
                          <select className="ws-studio-input" aria-label={`重新绑定${character.name}`} value="" onChange={e => replaceCastMember(character, characterLibrary.find(c => c.id === e.target.value))}>
                            <option value="" disabled>已失效 · 重新绑定</option>
                            {characterLibrary.filter(c => !comicCharacters.some(item => item.id === c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        ) : <button type="button" className="ws-btn ws-btn-line" disabled={loadingEditor} onClick={() => void openCharacterEditor(character)}>{character.id ? '编辑库角色' : '存入角色库'}</button>}
                        <label className="ws-muted ws-small"><input type="checkbox" checked={character.useReferences !== false} onChange={e => patchComicCharacter(character.key, { useReferences: e.target.checked })} />使用参考图</label>
                        <label className="ws-btn ws-btn-line">
                          {characterThumb(character) ? '更换参考图' : '角色参考图（可选）'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            hidden
                            onChange={(event) => {
                              const file = event.target.files?.[0]
                              event.target.value = ''
                              if (file) onComicCharacterFile(character.key, file)
                            }}
                          />
                        </label>
                        {characterThumb(character) ? (
                          <>
                            <img className="ws-studio-char-preview" src={characterThumb(character)} alt={`角色 ${index + 1} 参考图`} />
                            <button type="button" className="ws-btn ws-btn-line" onClick={() => patchComicCharacter(character.key, { refDataUrl: '', omitStandard: true })}>清除本篇标准图</button>
                          </>
                        ) : null}
                        <button type="button" className="ws-btn ws-btn-line" aria-label={`删除角色 ${index + 1}`} onClick={() => replaceCastMember(character, null)}>移出本篇</button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ws-studio-board-hint">从角色库加入或新建角色，再逐页选择出场人物。角色关系仅在双方同页时生效；参考图按模型上限优先使用标准图。</p>
              )}
            </div>
            <section className="ws-studio-board-block ws-studio-comic-characters" aria-label="场景选择">
              <div className="ws-studio-board-section-head">
                <h3>本篇场景 · {sceneIds.length}/12</h3>
                <button type="button" className="ws-btn ws-btn-line" onClick={() => setSceneOpen(true)}>管理场景</button>
              </div>
              <p className="ws-studio-board-hint">勾选后，AI 规划时会读取这些场景的名称和描述。也可直接给每页指定场景。</p>
              <div className="ws-studio-board-actions">
                {scenes.map(scene => <button type="button" key={scene.id} aria-pressed={sceneIds.includes(scene.id)} title={scene.description}
                  className={`ws-studio-chip${sceneIds.includes(scene.id) ? ' is-active' : ''}`}
                  disabled={!sceneIds.includes(scene.id) && sceneIds.length >= 12}
                  onClick={() => setSceneIds(ids => ids.includes(scene.id) ? ids.filter(id => id !== scene.id) : [...ids, scene.id])}>{scene.name}</button>)}
              </div>
            </section>
            </>}
            {chapter === 'pages' && (comicPages.length ? (
              <div className="ws-studio-page-editor">
              <nav aria-label="页面目录" className="ws-studio-page-index">
                {comicPages.map((page, index) => (
                  <button key={page.key} type="button" aria-current={page === currentPage ? 'page' : undefined} onClick={() => { setPageKey(page.key); setPageFocusRequest({ key: page.key }) }}>
                    <span>{String(index + 1).padStart(2, '0')}</span>{page.title || '未命名'}
                  </button>
                ))}
              </nav>
              <StudioBoardCanvas
                cards={comicPages}
                label={`${storyLabel}分镜列表`}
                focusRequest={pageFocusRequest}
                onFocusCard={setPageKey}
                renderCard={(page, index) => (
                  <div className="ws-studio-draft-card-body">
                    <input
                      className="ws-studio-input ws-studio-draft-title"
                      type="text"
                      value={page.title}
                      maxLength={60}
                      placeholder="标题（可选）"
                      aria-label={`第 ${index + 1} 页标题`}
                      onChange={(event) => patchComicPage(page.key, { title: event.target.value })}
                    />
                    <textarea
                      className="ws-studio-input ws-studio-textarea ws-studio-draft-theme"
                      value={page.theme}
                      maxLength={300}
                      rows={2}
                      placeholder="本页画面：看得见的动作、表情与环境"
                      aria-label={`第 ${index + 1} 页画面`}
                      onChange={(event) => patchComicPage(page.key, { theme: event.target.value })}
                    />
                    <div className="ws-studio-page-characters">
                      <label className="ws-muted ws-small">场景 <select className="ws-studio-input" aria-label={`第 ${index + 1} 页场景`} value={page.sceneId || ''} onChange={event => patchComicPage(page.key, { sceneId: event.target.value })}>
                        <option value="">不绑定场景</option>
                        {page.sceneId && !scenes.some(s => s.id === page.sceneId) && <option disabled value={page.sceneId}>场景已失效，请重选</option>}
                        {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
                      </select></label>
                      {isBook && <label className="ws-muted ws-small"><input type="checkbox" checked={!!page.spread} onChange={e => patchComicPage(page.key, { spread: e.target.checked })} /> 跨页画面 · 3:2</label>}
                    </div>
                    {page.characterIds?.some(id => !comicCharacters.some(c => (c.id || c.key) === id)) && (
                      <div className="ws-studio-character-warning">
                        部分出场角色已失效。
                        <button type="button" className="ws-btn ws-btn-line" onClick={() => setComicPageCharacters(page.key, page.characterIds.filter(id => comicCharacters.some(c => (c.id || c.key) === id)))}>清除失效项</button>
                        <button type="button" className="ws-btn ws-btn-line" onClick={() => setComicPageCharacters(page.key, undefined)}>改用本篇全部角色</button>
                      </div>
                    )}
                    {comicCharacters.length ? (
                      <div className="ws-studio-page-characters" aria-label={`第 ${index + 1} 页出场角色`}>
                        <span className="ws-muted ws-small">出场角色 · {page.characterIds == null ? '默认全员' : page.characterIds.length ? `${page.characterIds.length} 人` : '空镜'}</span>
                        <button type="button" className="ws-studio-chip" onClick={() => setComicPageCharacters(page.key, comicCharacters.map(c => c.id || c.key))}>全员</button>
                        <button type="button" className="ws-studio-chip" onClick={() => setComicPageCharacters(page.key, [])}>空镜</button>
                        {comicCharacters.map(character => {
                          const id = character.id || character.key
                          const selected = (page.characterIds ?? comicCharacters.map(item => item.id || item.key)).includes(id)
                          return <button key={character.key} type="button" aria-pressed={selected} className={`ws-studio-chip${selected ? ' is-active' : ''}`} onClick={() => {
                            const current = page.characterIds ?? comicCharacters.map(item => item.id || item.key)
                            setComicPageCharacters(page.key, selected ? current.filter(itemId => itemId !== id) : [...current, id])
                          }}>{character.name || '未命名角色'}</button>
                        })}
                      </div>
                    ) : null}
                    <div className="ws-studio-draft-meta">
                      {isBook ? <textarea className="ws-studio-input ws-studio-textarea" rows={3} maxLength={1600} value={page.text}
                        placeholder="本页朗读文字，排版时再叠加，不写进插画" aria-label={`第 ${index + 1} 幅故事文字`}
                        onChange={event => patchComicPage(page.key, { text: event.target.value })} /> : <input
                        className="ws-studio-input ws-studio-draft-text"
                        type="text"
                        value={page.text}
                        maxLength={400}
                        placeholder="页内文字（旁白/对白/标题，可留空）"
                        aria-label={`第 ${index + 1} 页文字`}
                        onChange={(event) => patchComicPage(page.key, { text: event.target.value })}
                      />}
                      <button type="button" className="ws-btn ws-btn-line" onClick={() => setPromptLibrary({ target: { mode: 'comic', key: page.key } })}>提示词库</button>
                      {page.promptLibraryText && <PagePrompt row={page} patch={patchComicPage} />}
                      {!isBook && <SelectorButton
                        kind="layout"
                        value={page.layout}
                        catalog={catalog}
                        placeholder="不指定图型"
                        onClick={() => (packReady ? setPicker({ kind: 'layout', scope: 'comicPage', key: page.key, sbOnly: true }) : toast('资源包尚未就绪', true))}
                      />}
                      {!isBook && page.layout === 'SC-021' ? (
                        <div className="ws-studio-variant-row">
                          <span className="ws-muted ws-small">构图变体</span>
                          <Segmented
                            options={layoutVariantOptions()}
                            value={normalizeLayoutVariant(page.layoutVariant, 1)}
                            label={`第 ${index + 1} 页构图变体`}
                            onChange={(value) => patchComicPage(page.key, { layoutVariant: Number(value) })}
                          />
                        </div>
                      ) : null}
                    </div>
                    <div className="ws-studio-draft-ops">
                      <button
                        type="button"
                        className="ws-btn ws-btn-line"
                        disabled={busy === 'replan'}
                        onClick={() => void replanComicPageAt(page, index)}
                      >{busy === 'replan' && replanKey === page.key ? '重规划中…' : '重规划'}</button>
                      <button type="button" className="ws-btn ws-btn-line" title="前移" aria-label={`第 ${index + 1} 页前移`} disabled={index === 0} onClick={() => moveComicPage(page.key, -1)}>↑</button>
                      <button type="button" className="ws-btn ws-btn-line" title="后移" aria-label={`第 ${index + 1} 页后移`} disabled={index === comicPages.length - 1} onClick={() => moveComicPage(page.key, 1)}>↓</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`复制第 ${index + 1} 页`} onClick={() => copyComicPage(page.key)}>复制</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`删除第 ${index + 1} 页`} onClick={() => removeComicPage(page.key)}>删除</button>
                    </div>
                  </div>
                )}
              />
              </div>
            ) : (
              <div className="ws-studio-board-empty">
                <strong>从第一页开始</strong>
                <p>填写故事后点击「{planLabel}」，或用「添加一页」手动安排画面、出场角色和文字。</p>
              </div>
            ))}
            {chapter === 'setup' && <label className="ws-studio-board-outline">
              <span>{storyLabel}总纲（用于{isBook ? '单页重规划' : '每页提示词'}，≤420 字，可编辑）</span>
              <textarea
                className="ws-studio-input ws-studio-textarea"
                value={comicOutline}
                maxLength={420}
                rows={2}
                placeholder="留空时由规划结果或故事梗概自动生成"
                aria-label={`${storyLabel}总纲`}
                onChange={(event) => setComicOutline(event.target.value)}
              />
            </label>}
          </div>
        </section>
  ) : null

  const stage = (
        <section className="ws-studio-stage" aria-label="画面舞台">
          <div className="ws-studio-stage-head">
            <span className="ws-studio-progress">{activeJob ? progressLabel(activeJob) : '尚无任务'}</span>
            {activeJob ? <span className="ws-studio-stage-job">{activeJob.recipe?.comic?.book ? '绘本' : jobModeLabel(activeJob.mode)} · {activeJob.title}</span> : null}
            {stageItem?.status === 'succeeded' ? (
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setZoomed(v => !v)}>{zoomed ? '还原' : '放大'}</button>
            ) : null}
          </div>
          {activeJob && stageItem?.status === 'succeeded' ? (
            <div className="ws-studio-item-actions" aria-label="成品去向与改图">
              <button type="button" className="ws-btn ws-btn-dark" onClick={() => setApplyDialog({ kind: 'cover', item: stageItem })}>设为封面</button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setApplyDialog({ kind: 'inline', item: stageItem })}>插入正文</button>
              <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'apply'} onClick={() => void applyLibrary(stageItem)}>存入图库</button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => {
                setResultSource({ job: activeJob.id, item: stageItem.id, version: stageVersionId || '' })
                setCharacterManagerOpen(true)
              }}>设为角色标准形象</button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setEditTarget({ item: stageItem, jobId: activeJob.id, mode: creativeMode, request: activeJobRequest.current })}>改图</button>
              {activeJob.mode === 'comic' && !stageVersionId && !activeBusy && <ConsistencyCheck key={activeJob.id} job={activeJob} item={stageItem} onSelect={id => { setSelectedItemId(id); setZoomed(false) }} />}
              {activeJob.recipe?.comic?.book && !activeBusy && <BookExport key={`book-${activeJob.id}`} job={activeJob} />}
              {stageVersionId ? (
                <button type="button" className="ws-btn ws-btn-line" onClick={() => setStageVersionId('')}>回到当前版本</button>
              ) : null}
            </div>
          ) : null}
          {activeJob && activeItems.length ? <ResultCanvas key={activeJob.id} job={activeJob} selectedId={stageItem?.id} onSelect={id => { setSelectedItemId(id); setStageVersionId(''); setZoomed(false) }} /> : null}
          <StagePreview
            job={activeJob}
            item={stageItem}
            zoomed={zoomed}
            onToggleZoom={() => setZoomed(v => !v)}
            versionId={stageVersionId}
            onRetry={() => { if (stageItem && busy !== 'retry' && !activeBusy) void retryItem(stageItem) }}
            retryDisabled={busy === 'retry' || activeBusy}
          />
          {activeJob && stageItem?.status === 'succeeded' && Array.isArray(stageItem.history) && stageItem.history.length ? (
            <div className="ws-studio-version-strip" aria-label="历史版本">
              <span className="ws-muted ws-small">历史版本（{stageItem.history.length}）</span>
              {stageItem.history.map(version => {
                const active = stageVersionId === version.versionId
                return (
                  <button
                    key={version.versionId}
                    type="button"
                    className={`ws-studio-version-thumb${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    title={`${version.instruction || '历史版本'} · ${String(version.createdAt || '').slice(0, 16).replace('T', ' ')}`}
                    onClick={() => setStageVersionId(active ? '' : version.versionId)}
                  >
                    <img
                      src={apiUrl(studioVersionUrl(activeJob.id, stageItem.id, version.versionId))}
                      alt={`历史版本 ${version.instruction || ''}`}
                      loading="lazy"
                    />
                  </button>
                )
              })}
            </div>
          ) : null}
          {activeJob && activeItems.length ? (
            <div className="ws-studio-rail" aria-label="缩略图轨">
              {activeItems.map(item => {
                const active = stageItem?.id === item.id
                const developing = item.status === 'pending' || item.status === 'running'
                const failed = item.status === 'failed'
                const canRetry = failed && busy !== 'retry' && !activeBusy
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`ws-studio-rail-item${active ? ' is-active' : ''}${developing ? ' is-developing' : ''}${failed ? ' is-failed' : ''}`}
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedItemId(item.id); setStageVersionId(''); setZoomed(false)
                      if (canRetry) void retryItem(item)
                    }}
                    title={`第 ${item.index + 1} 张 · ${failed ? '失败 · 点击重试' : studioStatusLabel(item.status)}`}
                  >
                    {item.status === 'succeeded' && item.file ? (
                      <img src={apiUrl(studioImageUrl(activeJob.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))} alt={item.title || `第 ${item.index + 1} 张`} loading="lazy" />
                    ) : failed ? (
                      <span className="ws-studio-rail-status">失败<small>点击重试</small></span>
                    ) : <span className="ws-studio-rail-status">{item.status === 'running' ? '生成中' : studioStatusLabel(item.status)}</span>}
                    <span className="ws-studio-rail-index">{item.index + 1}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </section>
  )

  return (
    <main className="ws-page ws-studio-page is-fill">
      {workspaceHeader}
      <div className={`ws-studio-layout is-${creativeMode}${historyVisible ? '' : ' is-focused'}${seriesList ? ' is-list' : ''}`}>
        <aside className="ws-studio-left" aria-label="图室配方">
          {!recipe || !options ? (
            <p className="ws-muted">正在读取配方选项…</p>
          ) : (
            <div className="ws-studio-form">
              <div className="ws-studio-recipe-bar">
                <span className="ws-studio-recipe-title">配方</span>
                <div className="ws-studio-recipe-tools">
                  <label className="ws-btn ws-btn-line">
                    导入配方
                    <input
                      type="file"
                      accept="application/json,.json"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void importRecipeFile(file)
                      }}
                    />
                  </label>
                  <button type="button" className="ws-btn ws-btn-line" disabled={!activeJob || busy === 'export'} onClick={() => void exportRecipe()}>导出配方</button>
                </div>
              </div>
              <Field label="画风">
                <SelectorButton kind="style" value={recipe.style} catalog={catalog} placeholder="不指定画风" onClick={() => packReady ? setPicker({ kind: 'style' }) : toast('资源包尚未就绪', true)} />
              </Field>
              <Field label="双画风融合">
                <button
                  type="button"
                  className={`ws-studio-switch${recipe.fusion ? ' is-on' : ''}`}
                  role="switch"
                  aria-checked={recipe.fusion}
                  onClick={() => patchRecipe({ fusion: !recipe.fusion, style2: !recipe.fusion ? recipe.style2 : '' })}
                >{recipe.fusion ? '已开启' : '关闭'}</button>
              </Field>
              {recipe.fusion ? (
                <Field label="第二画风">
                  <SelectorButton kind="style" value={recipe.style2} catalog={catalog} placeholder="选择第二个画风" onClick={() => packReady ? setPicker({ kind: 'style' }) : toast('资源包尚未就绪', true)} />
                </Field>
              ) : null}
              {isSingle ? (
                <>
                  <Field label="图型" hint="不套用版式可保持不指定">
                    <SelectorButton kind="layout" value={recipe.layout} catalog={catalog} placeholder="不指定图型" onClick={() => packReady ? setPicker({ kind: 'layout' }) : toast('资源包尚未就绪', true)} />
                  </Field>
                  {recipe.layout === 'SC-021' ? (
                    <Field label="构图变体" hint={layoutVariantLabel(recipe.layoutVariant)}>
                      <Segmented
                        options={layoutVariantOptions()}
                        value={normalizeLayoutVariant(recipe.layoutVariant, 1)}
                        label="构图变体"
                        onChange={(value) => patchRecipe({ layoutVariant: Number(value) })}
                      />
                    </Field>
                  ) : null}
                </>
              ) : null}
              <Field label="主题色">
                <SelectorButton kind="color" value={recipe.color} catalog={catalog} placeholder="自动配色" onClick={() => packReady ? setPicker({ kind: 'color' }) : toast('资源包尚未就绪', true)} />
              </Field>
              <Field label="影调">
                <SelectorButton kind="tone" value={recipe.tone} catalog={catalog} placeholder="默认影调" onClick={() => packReady ? setPicker({ kind: 'tone' }) : toast('资源包尚未就绪', true)} />
              </Field>
              {isBook ? <Field label="绘本画幅"><span className="ws-muted ws-small">单页 3:4 · 跨页 3:2</span></Field> : <Field label="比例">
                <select className="ws-studio-input" value={recipe.ratio} onChange={(event) => patchRecipe({ ratio: event.target.value })} aria-label="画面比例">
                  {(options.ratios ?? []).map(r => <option key={r.id} value={r.id}>{r.label || r.id}</option>)}
                </select>
              </Field>}
              {modeView !== 'comic' ? (
                <Field label="模式">
                  <Segmented options={options.modes ?? []} value={recipe.mode} label="生成模式" onChange={(value) => patchRecipe({ mode: value })} />
                </Field>
              ) : null}
              <button type="button" className="ws-studio-advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced(v => !v)}>
                {advanced ? '收起高级选项' : '展开高级选项'}
              </button>
              {advanced ? (
                <div className="ws-studio-advanced">
                  <Field label="清晰度">
                    <Segmented options={options.resolutions ?? []} value={recipe.resolution} label="清晰度" onChange={(value) => patchRecipe({ resolution: value })} />
                  </Field>
                  <Field label="模型提供方">
                    <select className="ws-studio-input" value={recipe.provider} onChange={(event) => changeProvider(event.target.value)} aria-label="模型提供方">
                      {(options.providers ?? []).map(p => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
                    </select>
                  </Field>
                  <Field label="模型">
                    {providerModels.length ? (
                      <select className="ws-studio-input" value={recipe.model} onChange={(event) => patchRecipe({ model: event.target.value })} aria-label="模型">
                        {providerModels.map(m => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                      </select>
                    ) : (
                      <input
                        className="ws-studio-input"
                        type="text"
                        value={recipe.model}
                        maxLength={200}
                        placeholder={configuredModel ? `留空使用设置中已保存的模型：${configuredModel}` : '填写模型名称（可在设置中配置自定义模型）'}
                        aria-label="模型"
                        onChange={(event) => patchRecipe({ model: event.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="留白">
                    <Segmented options={options.whitespaceModes ?? []} value={recipe.whitespace} label="留白" onChange={(value) => patchRecipe({ whitespace: value })} />
                  </Field>
                  <Field label="文字语言">
                    <select className="ws-studio-input" value={recipe.language} onChange={(event) => patchRecipe({ language: event.target.value })} aria-label="文字语言">
                      {(options.languages ?? []).map(l => <option key={l.id} value={l.id}>{l.label || l.id}</option>)}
                    </select>
                  </Field>
                  <Field label="补充说明" wide>
                    <textarea className="ws-studio-input ws-studio-textarea" value={recipe.extra} maxLength={1200} placeholder="补充构图、文字、情绪等要求（可选）" onChange={(event) => patchRecipe({ extra: event.target.value })} aria-label="补充说明" />
                  </Field>
                </div>
              ) : null}
            </div>
          )}
        </aside>
        {isMulti ? (
          <section className="ws-studio-work">
            <div className="ws-studio-work-bar">
              <div className="ws-studio-work-tabs" role="tablist" aria-label="工作区视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={multiTab === 'plan'}
                  className={`ws-studio-work-tab${multiTab === 'plan' ? ' is-active' : ''}`}
                  onClick={() => setMultiTab('plan')}
                >
                  {isSeries ? '套图编排' : isBook ? '绘本创作' : '漫画脚本'}<span className="ws-studio-work-count">{visibleCount} {isSeries ? '张' : isBook ? '幅' : '页'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={multiTab === 'preview'}
                  className={`ws-studio-work-tab${multiTab === 'preview' ? ' is-active' : ''}`}
                  onClick={() => setMultiTab('preview')}
                >
                  {activeJob && (activeJob.recipe?.comic?.book ? 'book' : activeJob.mode) !== creativeMode ? '上次作品' : '画面预览'}{activeJob ? <span className="ws-studio-work-count">{okCount}/{activeItems.length}</span> : null}
                </button>
              </div>
              {multiTab === 'plan' ? (
                <div className="ws-studio-work-actions" role="group" aria-label="分镜操作">
                  {!needsPlan && <button type="button" className="ws-btn ws-btn-line" disabled={Boolean(busy)} onClick={() => void planDraft()}>重新规划</button>}
                  {isSeries ? (
                    <>
                      {visibleCount > 1 && <button type="button" className="ws-btn ws-btn-line" onClick={() => setSeriesList(v => !v)}>{seriesList ? '并排对照' : '列表编辑'}</button>}
                      <button type="button" className="ws-btn ws-btn-line" onClick={() => setCsvOpen(v => !v)}>
                        {csvOpen ? '收起 CSV 导入' : 'CSV 导入'}
                      </button>
                      <button type="button" className="ws-btn ws-btn-line" onClick={() => addCard()}>添加一张</button>
                    </>
                  ) : (
                    <button type="button" className="ws-btn ws-btn-line" onClick={addComicPage}>添加一页</button>
                  )}
                </div>
              ) : null}
            </div>
            <div className="ws-studio-work-pane" role="tabpanel">
              {multiTab === 'plan' ? storyboard : stage}
            </div>
          </section>
        ) : stage}
        <aside className="ws-studio-right" aria-label="任务与历史" hidden={!historyVisible}>
          <section className="ws-studio-panel">
            <h2>当前任务</h2>
            {activeJob ? (
              <>
                <div className="ws-studio-job-meta">
                  <strong>{activeJob.title}</strong>
                  <span className={`ws-studio-status is-${activeJob.status}`}>{studioStatusLabel(activeJob.status)}</span>
                </div>
                <p className="ws-muted ws-small">{activeJob.recipe?.comic?.book ? '绘本' : jobModeLabel(activeJob.mode)} · 已完成 {okCount}/{activeItems.length} {itemUnit}</p>
                <div className="ws-studio-job-actions">
                  {isActiveBusy ? (
                    <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'cancel'} onClick={() => void jobAction('cancel')}>取消</button>
                  ) : null}
                  {!isActiveBusy && samplePending ? (
                    <button
                      type="button"
                      className="ws-btn ws-btn-dark"
                      disabled={busy === 'retry'}
                      onClick={() => void jobAction('retry', { all: true }, '首张样张尚未成功，将重新生成样张（不会运行批量）。')}
                    >重试样张</button>
                  ) : null}
                  {!isActiveBusy && !samplePending && remainingItems.length > 0 && activeJob.status !== 'canceled' && (activeJob.mode !== 'single' || activeJob.status === 'interrupted') ? (
                    <button
                      type="button"
                      className="ws-btn ws-btn-dark"
                      disabled={busy === 'continue'}
                      onClick={() => void jobAction('continue', {}, `将继续生成剩余 ${remainingItems.length} ${itemUnit}，是否继续？`)}
                    >继续生成剩余（{remainingItems.length}）</button>
                  ) : null}
                  {failedItems.length && !samplePending ? (
                    <button type="button" className="ws-btn ws-btn-dark" disabled={busy === 'retry'} onClick={() => void jobAction('retry', { all: true }, `将重新生成 ${failedItems.length} ${itemUnit}失败图片，是否继续？`)}>重试全部失败（{failedItems.length}）</button>
                  ) : null}
                  {okCount > 0 ? (
                    <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'zip'} onClick={() => void exportZip()}>导出 ZIP</button>
                  ) : null}
                  {okCount > 1 && (activeJob.mode === 'comic' || activeJob.mode === 'series') ? (
                    <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'stitch'} onClick={() => void exportStitch()}>
                      {busy === 'stitch' ? '拼接中…' : '导出竖条长图'}
                    </button>
                  ) : null}
                  <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'share'} onClick={() => void shareRecipe()}>
                    {busy === 'share' ? '整理中…' : '分享配方'}
                  </button>
                  <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'delete'} onClick={() => void deleteJob()}>删除</button>
                </div>
                {okCount > 1 && (activeJob.mode === 'comic' || activeJob.mode === 'series') ? (
                  <label className="ws-studio-zip-stitch">
                    <input type="checkbox" checked={zipStitch} onChange={(event) => setZipStitch(event.target.checked)} />
                    <span>导出 ZIP 时附竖条长图（long.png）</span>
                  </label>
                ) : null}
                <ul className="ws-studio-item-list">
                  {activeItems.map(item => (
                    <li key={item.id} className={stageItem?.id === item.id ? 'is-active' : ''}>
                      <button type="button" className="ws-studio-item-main" onClick={() => { setSelectedItemId(item.id); setStageVersionId(''); setZoomed(false); setMultiTab('preview') }}>
                        <span className="ws-studio-item-title">{item.index + 1}. {item.title || '未命名'}</span>
                        <span className={`ws-studio-status is-${item.status}`}>{studioStatusLabel(item.status)}</span>
                      </button>
                      {item.error ? <p className="ws-studio-item-error">{item.error}</p> : null}
                      {item.status === 'failed' && !samplePending ? (
                        <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'retry'} onClick={() => void retryItem(item)}>重试此{itemUnit}</button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="ws-empty">还没有进行中的任务。</p>
            )}
          </section>
          <section className="ws-studio-panel">
            <h2>历史结果</h2>
            {modeHistory.length ? (
              <ul className="ws-studio-history">
                {modeHistory.flatMap(job => {
                  const previews = Array.isArray(job.previews) ? job.previews : []
                  const rows = previews.length ? previews : [null]
                  return rows.map((preview, rowIndex) => {
                    const label = preview?.title || job.title || '未命名'
                    const prompt = typeof preview?.prompt === 'string' ? preview.prompt.trim() : ''
                    return (
                      <li key={preview ? preview.itemId : job.id}>
                        <button
                          type="button"
                          className="ws-studio-history-thumb"
                          disabled={!preview}
                          title={preview ? '点击放大预览' : '还没有成品图'}
                          onClick={() => preview && setHistoryPreview({
                            jobId: job.id,
                            jobTitle: job.title || '未命名',
                            ...preview,
                          })}
                        >
                          {preview ? (
                            <img
                              src={apiUrl(studioImageUrl(job.id, preview.itemId, preview.updatedAt || ''))}
                              alt={label}
                              loading="lazy"
                            />
                          ) : <span>无图</span>}
                        </button>
                        <button
                          type="button"
                          className={`ws-studio-history-btn${activeJobId === job.id && rowIndex === 0 ? ' is-active' : ''}`}
                          onClick={() => { setMultiTab('preview'); void openJob(job.id) }}
                        >
                          <span className="ws-studio-history-title">{label}</span>
                          <span className="ws-muted ws-small">{job.book ? '绘本' : jobModeLabel(job.mode)} · {studioStatusLabel(job.status)} · {String(job.createdAt || '').slice(0, 16).replace('T', ' ')}</span>
                          <span className="ws-studio-history-prompt">{prompt || '还没有提示词'}</span>
                        </button>
                      </li>
                    )
                  })
                })}
              </ul>
            ) : (
              <p className="ws-empty">还没有图室作品。</p>
            )}
          </section>
        </aside>
      </div>
      {historyPreview ? (
        <HistoryPreviewDialog preview={historyPreview} onClose={() => setHistoryPreview(null)} onSave={(preview, prompt) => setPromptLibrary({ initial: { historyJobId: preview.jobId, historyItemId: preview.itemId, name: preview.title || preview.jobTitle || '图室历史提示词', content: prompt, type: 'full' } })} />
      ) : null}
      {promptLibrary ? (
        <PromptLibrary
          startItem={promptLibrary.startItem}
          initial={promptLibrary.initial}
          bindings={promptBindings}
          onClose={() => setPromptLibrary(null)}
          onPick={applyPromptPick}
        />
      ) : null}
      {applyDialog?.kind === 'cover' && activeJob ? (
        <CoverApplyDialog
          job={activeJob}
          item={applyDialog.item}
          articles={liveArticles}
          defaultArticleId={articleId}
          onClose={() => setApplyDialog(null)}
          onDone={() => { setApplyDialog(null); void refresh({ quiet: true }) }}
        />
      ) : null}
      {applyDialog?.kind === 'inline' && activeJob ? (
        <InlineApplyDialog
          job={activeJob}
          item={applyDialog.item}
          articles={liveArticles}
          defaultArticleId={articleId}
          onClose={() => setApplyDialog(null)}
          onDone={() => { setApplyDialog(null); void refresh({ quiet: true }) }}
        />
      ) : null}
      {editTarget && activeJob ? (
        <EditDialog
          job={activeJob}
          item={editTarget.item}
          onClose={() => { if (editTargetRef.current === editTarget) setEditTarget(null) }}
          onDone={async () => {
            if (isCurrentStudioEdit(editTarget, { edit: editTargetRef.current, jobId: requestedJobId.current, mode: currentMode.current, request: activeJobRequest.current })) {
              setEditTarget(null)
              setStageVersionId('')
              await openJob(editTarget.jobId, editTarget.mode)
            }
            await refresh({ quiet: true })
          }}
        />
      ) : null}
      {picker && catalog ? (
        <Picker
          kind={picker.kind}
          catalog={catalog}
          sbOnly={picker.sbOnly === true}
          hideSpecial={picker.scope === 'fixed' || picker.scope === 'comicFixed'}
          hideAuto={picker.scope === 'card' || picker.scope === 'comicPage'}
          current={
            picker.scope === 'fixed' ? fixedLayout
              : picker.scope === 'comicFixed' ? comicFixedLayout
                : picker.scope === 'comicPage' ? (comicPages.find(page => page.key === picker.key)?.layout || 'none')
                  : picker.scope === 'card' ? (draftCards.find(card => card.key === picker.key)?.layout || 'none')
                    : (recipe?.[picker.kind] || '')
          }
          onCancel={() => setPicker(null)}
          onConfirm={(value) => {
            if (picker.scope === 'fixed') setFixedLayout(value === 'none' || value === 'auto' ? '' : value)
            else if (picker.scope === 'comicFixed') setComicFixedLayout(value === 'none' || value === 'auto' ? '' : value)
            else if (picker.scope === 'comicPage' || picker.scope === 'card') {
              const layout = !value || value === 'auto' ? 'none' : value
              if (picker.scope === 'comicPage') patchComicPage(picker.key, { layout })
              else patchCard(picker.key, { layout })
            } else patchRecipe({ [picker.kind]: value })
            setPicker(null)
          }}
        />
      ) : null}
      {sceneOpen && <SceneLibrary scenes={scenes} onChange={updateScenes} onClose={() => setSceneOpen(false)} />}
      {storyCastOpen && <StoryCast source={topic.trim()} library={characterLibrary} members={comicCharacters} onClose={() => setStoryCastOpen(false)} onApply={applyStoryCast} />}
      {characterManagerOpen && !editingCharacter ? (
        <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (!loadingEditor && event.target === event.currentTarget) closeCharacters() }}>
          <div className="ws-studio-modal ws-studio-character-library-modal" role="dialog" aria-modal="true" aria-label="角色库">
            <header className="ws-studio-modal-head">
              <div>
                <h3>{resultSource ? '选择要更新的角色' : '角色库'}</h3>
                <p className="ws-muted ws-small">{loadingEditor ? '正在读取角色与图片…' : resultSource ? '当前画面将作为标准形象，保存后才会生效。' : '按角色管理参考图和关系，加入漫图后可逐页指定出场。'}</p>
              </div>
              <button type="button" className="ws-btn is-primary" disabled={loadingEditor} onClick={() => void openCharacterEditor()}>新建角色</button>
              <button type="button" className="ws-btn ws-btn-line" disabled={loadingEditor} onClick={closeCharacters}>关闭</button>
            </header>
            <div className="ws-studio-character-library-toolbar">
              <input
                className="ws-studio-input ws-studio-search"
                type="search"
                value={characterSearch}
                placeholder="搜索角色名称、身份或特征…"
                aria-label="搜索角色库"
                onChange={event => setCharacterSearch(event.target.value)}
              />
              <select className="ws-studio-input ws-studio-character-filter" value={characterCategory} onChange={event => setCharacterCategory(event.target.value)} aria-label="角色分类">
                <option value="全部">全部分类</option>
                {[...new Set(characterLibrary.map(character => character.category || '未分类'))].map(category => <option key={category} value={category}>{category}</option>)}
              </select>
              <button type="button" className="ws-btn ws-btn-line" title="只导出角色文字资料，不包含图片与历史" onClick={async () => {
                try {
                  const data = await getJson('studio/characters/export')
                  downloadJson('characters.json', data)
                } catch (err) { toast(err.message, true) }
              }}>导出文字设定</button>
              <label className="ws-btn ws-btn-line">导入角色库<input type="file" accept="application/json,.json" hidden onChange={async event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                try {
                  const parsed = JSON.parse(await file.text())
                  const result = await postJson('studio/character/import', parsed)
                  setCharacterLibrary(result.characters)
                  setCharacterSearch('')
                  setCharacterCategory('全部')
                  toast(`导入完成，角色库共 ${result.characters.length} 个角色`)
                } catch (err) { toast(err?.message || '导入失败', true) }
              }} /></label>
              <span className="ws-muted ws-small">{characterLibrary.length} 个角色</span>
            </div>
            <div className="ws-studio-character-library">
              {visibleCharacters.length ? visibleCharacters.map(character => (
                <article key={character.id} className="ws-studio-character-library-card">
                  {characterThumb(character) ? <img src={characterThumb(character)} loading="lazy" alt="" /> : <div className="ws-studio-character-library-placeholder">{character.name.slice(0, 1)}</div>}
                  <div className="ws-studio-character-library-copy">
                    <strong>{character.name}</strong>
                    <small>{character.category || '未分类'} · {character.refCount || 0} 张参考图 · {character.versionCount || 0} 版历史</small>
                    {character.identity ? <span>{character.identity}</span> : null}
                    <span className="ws-studio-character-role">{character.role === 'protagonist' ? '主角' : character.role === 'background' ? '背景角色' : '配角'}</span>
                    {character.tags?.length ? <small>{character.tags.join(' · ')}</small> : null}
                    <p>{character.description}</p>
                    {character.outfit || character.palette ? <small>{[character.outfit, character.palette].filter(Boolean).join(' · ')}</small> : null}
                  </div>
                  <div className="ws-studio-character-library-actions">
                    {!resultSource && <button type="button" className="ws-btn is-primary" disabled={comicCharacters.length >= COMIC_CHARACTER_LIMIT || comicCharacters.some(item => item.id === character.id)} onClick={() => addLibraryCharacter(character)}>{comicCharacters.some(item => item.id === character.id) ? '已加入' : isBook ? '加入绘本' : '加入漫图'}</button>}
                    <button type="button" className="ws-btn ws-btn-line" disabled={loadingEditor} onClick={() => void openCharacterEditor(character)}>{resultSource ? '使用此图' : '编辑'}</button>
                    {!resultSource && <button type="button" className="ws-btn ws-btn-line is-danger" disabled={loadingEditor} onClick={() => void deleteLibraryCharacter(character.id)}>删除</button>}
                  </div>
                </article>
              )) : <p className="ws-studio-board-hint">{characterLibrary.length ? '没有匹配的角色，换个关键词试试。' : '点击「新建角色」，手动填写或用 AI 从故事生成角色卡。'}</p>}
            </div>
          </div>
        </div>
      ) : null}
      {editingCharacter ? (
        <CharacterEditor initial={editingCharacter} library={characterLibrary} recipe={recipe} brief={topic}
          onSave={saveLibraryCharacter} onClose={() => setEditingCharacter(null)} />
      ) : null}
      {howtoOpen ? (
        <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setHowtoOpen(false) }}>
          <div className="ws-studio-modal ws-studio-howto-modal" role="dialog" aria-modal="true" aria-labelledby="ws-studio-howto-title">
            <header className="ws-studio-modal-head ws-studio-howto-head">
              <div className="ws-studio-howto-heading">
                <h3 id="ws-studio-howto-title">使用说明</h3>
                <span className="ws-muted ws-small">按创作方式查看步骤与示例，点「填入示例」可直接写进对应模式的输入框。</span>
              </div>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setHowtoOpen(false)}>关闭</button>
            </header>
            <div className="ws-studio-howto-body">
              <nav className="ws-studio-howto-nav" aria-label="创作方式">
                {STUDIO_MODE_GUIDES.map(guide => (
                  <button
                    key={guide.id}
                    type="button"
                    className={`ws-studio-howto-nav-item${howtoGuide.id === guide.id ? ' is-active' : ''}`}
                    aria-current={howtoGuide.id === guide.id ? 'true' : undefined}
                    onClick={() => setHowtoMode(guide.id)}
                  >
                    <strong>{guide.label}</strong>
                    <span>{guide.summary}</span>
                  </button>
                ))}
              </nav>
              <section className="ws-studio-howto-panel" aria-live="polite">
                <div className="ws-studio-howto-panel-head">
                  <h4>{howtoGuide.label}</h4>
                  <p>{howtoGuide.summary}</p>
                  <p className="ws-studio-howto-fit">适合：{howtoGuide.fit}</p>
                </div>
                <div className="ws-studio-howto-section">
                  <span className="ws-studio-howto-section-title">操作步骤</span>
                  <ol className="ws-studio-howto-steps">
                    {howtoGuide.steps.map((step, index) => <li key={index}>{step}</li>)}
                  </ol>
                </div>
                <div className="ws-studio-howto-section">
                  <span className="ws-studio-howto-section-title">示例主题</span>
                  <div className="ws-studio-howto-examples">
                    {howtoGuide.examples.map(example => (
                      <div key={example.label} className="ws-studio-howto-example">
                        <div className="ws-studio-howto-example-head">
                          <span>{example.label}</span>
                          <button type="button" className="ws-btn ws-btn-line" onClick={() => applyGuideExample(howtoGuide.id, example.topic)}>填入示例</button>
                        </div>
                        <p>{example.topic}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}

export default StudioView

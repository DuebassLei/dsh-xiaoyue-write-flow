import React from 'react'
import { apiUrl, getApiTransport } from './runtime.js'
import { confirmAction, copyText, postJson, saveSettings, toast } from './state.js'
import { brushRadius, maskDataUrl, renderMaskOverlay } from './canvas-mask.js'
import {
  COMIC_CHARACTER_LIMIT, COMIC_LAYOUT_MODE_OPTIONS, COMIC_LAYOUT_RECOMMENDATIONS, COMIC_TOGGLE_OPTIONS,
  SERIES_LAYOUT_MODE_OPTIONS, STUDIO_MODE_GUIDES, STUDIO_MODES_VIEW, applyPayload, catalogListFor, clampComicCount, clampSeriesCount,
  comicCharacterPayloads, comicPagePayload, createComicCharacter, createComicPage, createDraftCard,
  attributionText, describePack, draftCardPayload, editPayload, filterCatalogItems, firstModelFor, groupOptions, jobModeLabel,
  layoutVariantLabel, layoutVariantOptions, moveDraftCard, normalizeLayoutVariant, providerModelList, studioScreenState, studioStateError,
  parseImportedRecipe, pickStageItem, progressLabel, recommendedText, selectionName, shareRecipeText,
  stitchFilename, studioImageUrl, studioVersionUrl,
  studioStatusLabel, validateComicCharacters, validateComicPages, validateDraftCards, zipFilename,
} from './studio-model.js'

const STUDIO_REQUEST_TIMEOUT_MS = 20_000

function withTimeout(promise, ms = STUDIO_REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('画室请求超时，请稍后重试')), ms)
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
    if (err?.name === 'AbortError') throw new Error('画室请求超时，请稍后重试')
    throw new Error('无法连接画室服务，请确认应用正在运行后重试')
  } finally {
    clearTimeout(timer)
  }
  let body = null
  try { body = await res.json() } catch { /* 非 JSON 响应 */ }
  if (!res.ok) throw new Error(body?.error || `请求失败（${res.status}）`)
  if (!body || typeof body !== 'object') throw new Error('画室接口返回异常，请稍后重试')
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

function Picker({ kind, catalog, current, onCancel, onConfirm, hideSpecial = false, sbOnly = false }) {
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
  const fixedOptions = kind === 'layout' && !hideSpecial ? [{ id: 'none', name: '不指定图型' }, { id: 'auto', name: 'AI 自动图型' }] : []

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
      <h3>{pack?.ready ? '画室资源包' : '画室资源包尚未就绪'}</h3>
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

function HistoryPreviewDialog({ preview, onClose }) {
  useDialogEscape(onClose)
  const src = apiUrl(studioImageUrl(preview.jobId, preview.itemId, preview.updatedAt || ''))
  const label = preview.title || `${preview.jobTitle || '未命名'} 第 ${preview.index + 1} 张`
  const prompt = typeof preview.prompt === 'string' ? preview.prompt.trim() : ''
  const filename = `${(preview.jobTitle || '画室').replace(/[\\/:*?"<>|]+/g, '-')}-${preview.index + 1}.png`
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
            <button type="button" className="ws-btn ws-btn-line" onClick={onClose}>关闭</button>
          </div>
        </aside>
      </div>
    </div>
  )
}

function StagePreview({ job, item, zoomed, onToggleZoom, versionId = '' }) {
  if (!item) {
    return (
      <div className="ws-studio-stage-empty">
        <p className="ws-muted">还没有可预览的画面。填写主题后点击「生成单张」，生成结果会显示在这里。</p>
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
  return (
    <div className={`ws-studio-stage-box${zoomed ? ' is-zoomed' : ''}`}>
      {succeeded ? (
        <img
          className="ws-studio-stage-img"
          src={url}
          alt={item.title || item.theme || `第 ${item.index + 1} 张`}
          onClick={onToggleZoom}
          title={zoomed ? '点击还原' : '点击放大查看'}
        />
      ) : (
        <div className="ws-studio-stage-pending">
          <strong>{studioStatusLabel(item.status)}</strong>
          {item.error ? <p role="alert">{item.error}</p> : null}
          {item.status === 'pending' ? <p className="ws-muted">等待开始生成…</p> : null}
          {item.status === 'running' ? <p className="ws-muted">正在绘制，请稍候…</p> : null}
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
      toast('已设为封面（画室原图与比例保持不变）')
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
          <span className="ws-muted ws-small">仅派生 47:20 封面副本，画室原图与比例保持不变</span>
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
          <span className="ws-muted ws-small">回写为插图候选，不改画室原图；之后到正文确认位置再插入</span>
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

export function StudioView({ data }) {
  const [state, setState] = React.useState(null)
  const [loadError, setLoadError] = React.useState('')
  const [recipe, setRecipe] = React.useState(null)
  const [picker, setPicker] = React.useState(null)
  const [title, setTitle] = React.useState('')
  const [topic, setTopic] = React.useState('')
  const [activeJobId, setActiveJobId] = React.useState('')
  const [activeJob, setActiveJob] = React.useState(null)
  const [selectedItemId, setSelectedItemId] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [modeView, setModeView] = React.useState('single')
  const [storyboardOpen, setStoryboardOpen] = React.useState(false)
  const storyboardRef = React.useRef(null)
  const [advanced, setAdvanced] = React.useState(false)
  const [zoomed, setZoomed] = React.useState(false)
  const [historyPreview, setHistoryPreview] = React.useState(null)
  const [seriesCount, setSeriesCount] = React.useState(4)
  const [layoutMode, setLayoutMode] = React.useState('ai')
  const [fixedLayout, setFixedLayout] = React.useState('')
  const [layoutRequirement, setLayoutRequirement] = React.useState('')
  const [seriesOutline, setSeriesOutline] = React.useState('')
  const [draftCards, setDraftCards] = React.useState([])
  const [recommended, setRecommended] = React.useState(null)
  const [csvOpen, setCsvOpen] = React.useState(false)
  const [csvText, setCsvText] = React.useState('')
  const [comicCount, setComicCount] = React.useState(6)
  const [comicLayoutMode, setComicLayoutMode] = React.useState('ai')
  const [comicFixedLayout, setComicFixedLayout] = React.useState('')
  const [comicPages, setComicPages] = React.useState([])
  const [comicOutline, setComicOutline] = React.useState('')
  const [comicCharacters, setComicCharacters] = React.useState([])
  const [replanKey, setReplanKey] = React.useState('')
  const [articleId, setArticleId] = React.useState('')
  const [stageVersionId, setStageVersionId] = React.useState('')
  const [applyDialog, setApplyDialog] = React.useState(null)
  const [editTarget, setEditTarget] = React.useState(null)
  const [zipStitch, setZipStitch] = React.useState(false)
  const [packGuideOpen, setPackGuideOpen] = React.useState(false)
  const [howtoOpen, setHowtoOpen] = React.useState(false)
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

  const openJob = React.useCallback(async (id) => {
    if (!id) { setActiveJobId(''); setActiveJob(null); setSelectedItemId(''); setStageVersionId(''); return }
    setActiveJobId(id)
    setSelectedItemId('')
    setStageVersionId('')
    setZoomed(false)
    try {
      const result = await getJson(`studio/job?id=${encodeURIComponent(id)}`)
      setActiveJob(result.job)
    } catch (err) {
      toast(err?.message || '读取任务失败', true)
    }
  }, [])

  const refresh = React.useCallback(async ({ quiet = false } = {}) => {
    try {
      const next = await getJson('studio/state')
      const problem = studioStateError(next)
      if (problem) throw new Error(`${problem}，请重试`)
      setState(next)
      setLoadError('')
      setRecipe(prev => prev ?? recipeFromDefaults(next.options))
      return next
    } catch (err) {
      if (!quiet) setLoadError(err?.message || '加载画室失败')
      return null
    }
  }, [])

  React.useEffect(() => {
    let alive = true
    void (async () => {
      const next = await refresh()
      if (!alive || !next) return
      const target = next.running?.[0]?.id || next.jobs?.[0]?.id || ''
      if (target) void openJob(target)
    })()
    return () => { alive = false }
  }, [refresh, openJob])

  // 首次加载失败时自动重试，避免停在只有报错、无法恢复的界面。
  React.useEffect(() => {
    if (!loadError || state) return undefined
    const timer = setInterval(() => { void refresh() }, 4000)
    return () => { clearInterval(timer) }
  }, [loadError, state, refresh])

  const hasRunning = (state?.running?.length ?? 0) > 0
  const activeBusy = Boolean(activeJob && (activeJob.status === 'running' || activeJob.status === 'queued'))
  React.useEffect(() => {
    if (!hasRunning && !activeBusy) return undefined
    let stopped = false
    const tick = async () => {
      try {
        if (activeJobId) {
          const result = await getJson(`studio/job?id=${encodeURIComponent(activeJobId)}`)
          if (!stopped) setActiveJob(result.job)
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

  const patchRecipe = (patch) => setRecipe(prev => (prev ? { ...prev, ...patch } : prev))

  const patchComic = (patch) => setRecipe(prev => (prev ? {
    ...prev,
    comic: { ...(prev.comic || { narration: true, bubble: true, characterRefs: [] }), ...patch },
  } : prev))

  const comicRecipe = React.useMemo(() => {
    if (!recipe) return {}
    const prevComic = recipe.comic && typeof recipe.comic === 'object' ? recipe.comic : {}
    return {
      ...recipe,
      comic: {
        ...prevComic,
        narration: prevComic.narration !== false,
        bubble: prevComic.bubble !== false,
        characterRefs: comicCharacterPayloads(comicCharacters),
      },
    }
  }, [recipe, comicCharacters])

  const changeProvider = (provider) => {
    const fixed = firstModelFor(options?.models, provider)
    const configured = options?.configuredModels?.[provider] || ''
    patchRecipe({ provider, model: fixed || configured })
  }

  const runCreateSingle = async () => {
    if (!recipe) return
    const promptText = topic.trim()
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
    await openJob(job.id)
    await refresh({ quiet: true })
  }

  const generateSingle = async () => {
    if (busy) return
    if (!topic.trim()) { toast('请先填写画面主题', true); return }
    if (!packReady) { toast('资源包尚未就绪，请先配置本地资源目录或同步官方资源', true); return }
    const ok = await confirmAction(`将生成 1 张图片（${recipe.provider} · ${recipe.model}），是否继续？`, {
      title: '生成单张图片', confirmText: '开始生成',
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
    setDraftCards(prev => [...prev, makeCard({ title: `第 ${prev.length + 1} 张`, theme: '' })])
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

  const makeComicPage = (raw) => createComicPage(raw, newId())

  const patchComicPage = (key, patch) => setComicPages(prev => prev.map(page => (page.key === key ? { ...page, ...patch } : page)))

  const replaceComicPages = (pages) => setComicPages((Array.isArray(pages) ? pages : []).map(page => makeComicPage(page)))

  const addComicPage = () => {
    if (comicPages.length >= maxItems) { toast(`漫图最多 ${maxItems} 页`, true); return }
    setComicPages(prev => [...prev, makeComicPage({ title: `第 ${prev.length + 1} 页`, theme: '' })])
  }

  const copyComicPage = (key) => {
    if (comicPages.length >= maxItems) { toast(`漫图最多 ${maxItems} 页`, true); return }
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

  const removeComicPage = (key) => setComicPages(prev => prev.filter(page => page.key !== key))

  const addComicCharacter = () => {
    if (comicCharacters.length >= COMIC_CHARACTER_LIMIT) { toast(`角色设定最多 ${COMIC_CHARACTER_LIMIT} 个`, true); return }
    setComicCharacters(prev => [...prev, createComicCharacter({}, newId())])
  }

  const patchComicCharacter = (key, patch) => setComicCharacters(prev => prev.map(item => (item.key === key ? { ...item, ...patch } : item)))

  const removeComicCharacter = (key) => setComicCharacters(prev => prev.filter(item => item.key !== key))

  const onComicCharacterFile = (key, file) => {
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) { toast('角色参考图仅支持 PNG、JPEG 或 WebP 格式', true); return }
    if (file.size > 24 * 1024 * 1024) { toast('参考图过大，请压缩到 24MB 以内后再使用', true); return }
    const reader = new FileReader()
    reader.onload = () => patchComicCharacter(key, { refDataUrl: String(reader.result || '') })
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
    setBusy('plan')
    try {
      const result = await postJson('studio/plan', {
        mode: 'series',
        topic: topicText,
        count: seriesCount,
        layoutMode,
        fixedLayout: layoutMode === 'fixed' ? fixedLayout : '',
        layoutRequirement: layoutRequirement.trim(),
        recipe: recipe ? { ...recipe } : {},
      })
      const cards = Array.isArray(result?.cards) ? result.cards : []
      replaceCards(cards)
      setSeriesOutline(String(result?.seriesOutline ?? '').slice(0, 420))
      setRecommended(result?.recommended ?? null)
      toast(result?.source === 'ai' ? `AI 已规划 ${cards.length} 张分镜` : `未调用模型，已生成 ${cards.length} 张占位草稿`)
    } catch (err) {
      toast(err?.message || '规划失败', true)
    } finally { setBusy('') }
  }

  const planComicDraft = async () => {
    if (busy) return
    const source = topic.trim()
    if (!source) { toast('请先填写故事梗概或原文', true); return }
    if (comicLayoutMode === 'fixed' && !comicFixedLayout) { toast('请选择固定图型', true); return }
    const charProblem = validateComicCharacters(comicCharacters)
    if (charProblem) { toast(charProblem, true); return }
    setBusy('plan-comic')
    try {
      const result = await postJson('studio/plan', {
        mode: 'comic',
        source,
        count: comicCount,
        layoutMode: comicLayoutMode,
        fixedLayout: comicLayoutMode === 'fixed' ? comicFixedLayout : '',
        recipe: comicRecipe,
      })
      const pages = Array.isArray(result?.pages) ? result.pages : []
      replaceComicPages(pages)
      setComicOutline(String(result?.outline ?? '').slice(0, 420))
      toast(result?.source === 'ai' ? `AI 已规划 ${pages.length} 页分镜` : `未调用模型，已生成 ${pages.length} 页占位草稿`)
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
        layoutMode: comicLayoutMode,
        fixedLayout: comicLayoutMode === 'fixed' ? comicFixedLayout : '',
        recipe: comicRecipe,
      })
      const next = result?.page
      if (next && typeof next === 'object') {
        patchComicPage(page.key, {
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
    const problem = validateComicPages(comicPages, maxItems)
    if (problem) { toast(problem, true); return }
    const charProblem = validateComicCharacters(comicCharacters)
    if (charProblem) { toast(charProblem, true); return }
    if (!packReady) { toast('资源包尚未就绪，请先配置本地资源目录或同步官方资源', true); return }
    const count = comicPages.length
    const ok = sampleOnly
      ? await confirmAction(`将先生成第 1 页样张（${recipe.provider} · ${recipe.model}），确认满意后再生成其余 ${Math.max(count - 1, 0)} 页。`, {
        title: '先出样张', confirmText: '生成样张',
      })
      : await confirmAction(`将生成 ${count} 页漫图（${recipe.provider} · ${recipe.model}），是否继续？`, {
        title: '生成全套漫图', confirmText: '开始生成',
      })
    if (!ok) return
    setBusy(sampleOnly ? 'sample' : 'create')
    try {
      const jobTitle = title.trim() || topic.trim().slice(0, 28) || `漫图 ${count} 页`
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
      setComicCharacters(prev => prev.map(item => ({ ...item, refDataUrl: '' })))
      await openJob(job.id)
      await refresh({ quiet: true })
      toast(sampleOnly ? '样张生成中，完成后可确认再生成其余页' : '已开始生成漫图')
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
        recipe: { ...recipe },
        items: draftCards.map(draftCardPayload),
        page: { sampleOnly: !!sampleOnly, anchorIndex: 0 },
      })
      await postJson('studio/start', { id: job.id, sampleOnly: !!sampleOnly })
      await openJob(job.id)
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
      const rawComic = doc?.recipe?.comic && typeof doc.recipe.comic === 'object' ? doc.recipe.comic : null
      setRecipe(prev => {
        if (!prev) return prev
        const next = { ...prev, ...parsed.fields }
        if (rawComic) {
          next.comic = {
            narration: rawComic.narration !== false,
            bubble: rawComic.bubble !== false,
            characterRefs: Array.isArray(rawComic.characterRefs) ? rawComic.characterRefs : [],
          }
        }
        return next
      })
      if (parsed.title) setTitle(parsed.title.slice(0, 120))
      if (parsed.topic) setTopic(parsed.topic.slice(0, 4000))
      if (parsed.outline) setSeriesOutline(parsed.outline)
      const isComicDoc = doc?.mode === 'comic' || Boolean(rawComic)
      if (isComicDoc) {
        if (parsed.cards.length) {
          setComicPages(parsed.cards.map(card => makeComicPage({
            title: card.title,
            theme: card.theme,
            text: card.text,
            layout: card.layout === 'none' ? '' : card.layout,
            ...(card.layoutVariant !== undefined ? { layoutVariant: card.layoutVariant } : {}),
          })))
        }
        if (rawComic) {
          const chars = Array.isArray(rawComic.characterRefs)
            ? rawComic.characterRefs.filter(c => c && typeof c === 'object' && c.name && c.description)
            : []
          setComicCharacters(chars.slice(0, COMIC_CHARACTER_LIMIT).map(c => createComicCharacter({ name: c.name, description: c.description }, newId())))
        }
        if (parsed.outline) setComicOutline(parsed.outline)
        setModeView('comic')
        setRecommended(null)
        toast(parsed.cards.length ? `已导入配方与 ${parsed.cards.length} 页漫图分镜` : '已导入配方')
        return
      }
      if (parsed.cards.length) {
        setDraftCards(parsed.cards.map(card => ({ ...card, key: newId() })))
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
      const ok = await confirmAction(confirmText, { title: '画室操作', confirmText: '继续' })
      if (!ok) return
    }
    setBusy(kind)
    try {
      await postJson(`studio/${kind}`, { id: activeJob.id, ...payload })
      await openJob(activeJob.id)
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
      await openJob(activeJob.id)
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
    const ok = await confirmAction('删除这个画室任务及其全部图片？此操作不可撤销。', {
      title: '删除任务', confirmText: '删除', danger: true,
    })
    if (!ok) return
    setBusy('delete')
    try {
      await postJson('studio/delete', { id: activeJob.id })
      setActiveJob(null)
      setActiveJobId('')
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
      toast('已存入图库（画室原图保持不变）')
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
    return <main className="ws-page ws-studio-page"><div className="ws-studio-loading"><span className="ws-shimmer">正在打开画室…</span></div></main>
  }
  if (screen === 'error') {
    const message = loadError || studioStateError(state) || '加载画室失败'
    return (
      <main className="ws-page ws-studio-page">
        <div className="ws-studio-loading">
          <div className="ws-studio-error" role="alert">
            <span>画室加载失败：{message}，4 秒后自动重试。</span>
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
  const generateBatch = modeView === 'series' ? generateSeries : generateComic
  const revealStoryboard = () => {
    if (storyboardOpen) return
    setStoryboardOpen(true)
    setTimeout(() => storyboardRef.current?.scrollIntoView({ block: 'nearest' }), 60)
  }
  const toggleStoryboard = () => {
    if (storyboardOpen) setStoryboardOpen(false)
    else revealStoryboard()
  }
  const applyGuideExample = (modeId, exampleTopic) => {
    setModeView(modeId)
    setStoryboardOpen(false)
    setTopic(exampleTopic)
    setHowtoOpen(false)
    toast('已填入示例主题，可按需修改后生成')
  }

  const workspaceHeader = (
    <>
      <header className="ws-studio-top">
        <div className="ws-studio-top-title">
          <span className="ws-studio-badge">画室</span>
          <div>
            <h1>画室</h1>
            <p className={`ws-studio-pack-line${packReady ? '' : ' is-warn'}`}>{packInfo.text}</p>
          </div>
        </div>
        <div className="ws-studio-top-actions">
          {catalog?.attribution ? <span className="ws-muted ws-small" title={attributionText(catalog.attribution)}>画风来源：{attributionText(catalog.attribution)}</span> : null}
          <button type="button" className="ws-btn ws-btn-line" aria-haspopup="dialog" onClick={() => setHowtoOpen(true)}>使用说明</button>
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
        <PackGuide pack={catalog} onRefresh={() => refresh()} />
      ) : null}
      <div className="ws-studio-mode-tabs" role="tablist" aria-label="创作模式">
        {STUDIO_MODES_VIEW.map(m => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={modeView === m.id}
            className={`ws-studio-mode-tab${modeView === m.id ? ' is-active' : ''}`}
            onClick={() => { if (modeView !== m.id) { setModeView(m.id); setStoryboardOpen(false) } }}
          >{m.label}</button>
        ))}
      </div>
      <div className="ws-studio-compose">
        <label className="ws-studio-compose-field">
          <span>标题</span>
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
        <span className="ws-studio-count">{modeView === 'comic' ? '页数' : '张数'} {visibleCount}/{maxItems}</span>
        <div className="ws-studio-compose-actions" role="group" aria-label="生成操作">
          <button type="button" className="ws-btn ws-btn-dark" disabled={Boolean(busy) || !packReady} onClick={() => void (isSingle ? generateSingle() : generateBatch(false))}>
            {isSingle ? (busy === 'create' ? '生成中…' : '生成单张') : (busy === 'create' ? '提交中…' : '生成全套')}
          </button>
          {!isSingle ? (
            <button type="button" className="ws-btn ws-btn-line" disabled={Boolean(busy) || !packReady} onClick={() => void generateBatch(true)}>
              {busy === 'sample' ? '生成样张中…' : '先出样张'}
            </button>
          ) : null}
        </div>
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
    </>
  )

  const storyboard = modeView === 'series' ? (
        <section ref={storyboardRef} className={`ws-studio-series${storyboardOpen ? '' : ' is-collapsed'}`} aria-label="系列分镜草稿">
          <div className="ws-studio-series-head">
            <h2>系列分镜草稿（{draftCards.length}/{maxItems}）</h2>
            <div className="ws-studio-series-controls">
              <label className="ws-studio-inline-field">
                <span>张数</span>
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
              <button type="button" className="ws-btn ws-btn-dark ws-studio-series-peek" disabled={busy === 'plan'} onClick={() => { revealStoryboard(); void planSeriesDraft() }}>
                {busy === 'plan' ? '规划中…' : 'AI 规划分镜'}
              </button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => { setStoryboardOpen(true); setCsvOpen(v => !v) }}>
                {csvOpen ? '收起 CSV 导入' : 'CSV 导入'}
              </button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => { setStoryboardOpen(true); addCard() }}>添加一张</button>
              <button type="button" className="ws-btn ws-btn-line ws-studio-series-toggle" aria-expanded={storyboardOpen} onClick={toggleStoryboard}>
                {storyboardOpen ? '收起分镜草稿' : '展开分镜草稿'}
              </button>
            </div>
          </div>
          {storyboardOpen ? (
            <>
          <label className="ws-studio-compose-field is-wide">
            <span>图型要求（可选）</span>
            <input
              className="ws-studio-input"
              type="text"
              value={layoutRequirement}
              maxLength={600}
              placeholder="例如：每张都带右下角小标题；前两张用大留白；统一不出现人物"
              onChange={(event) => setLayoutRequirement(event.target.value)}
              aria-label="图型要求"
            />
          </label>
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
            <ol className="ws-studio-draft-list">
              {draftCards.map((card, index) => (
                <li key={card.key} className="ws-studio-draft-card">
                  <div className="ws-studio-draft-row">
                    <span className="ws-studio-draft-index">{index + 1}</span>
                    <input
                      className="ws-studio-input ws-studio-draft-title"
                      type="text"
                      value={card.title}
                      maxLength={60}
                      placeholder="标题（可选）"
                      aria-label={`第 ${index + 1} 张标题`}
                      onChange={(event) => patchCard(card.key, { title: event.target.value })}
                    />
                    <SelectorButton
                      kind="layout"
                      value={card.layout}
                      catalog={catalog}
                      placeholder="继承配方图型"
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
                    <div className="ws-studio-draft-ops">
                      <button type="button" className="ws-btn ws-btn-line" title="前移" aria-label={`第 ${index + 1} 张前移`} disabled={index === 0} onClick={() => moveCard(card.key, -1)}>↑</button>
                      <button type="button" className="ws-btn ws-btn-line" title="后移" aria-label={`第 ${index + 1} 张后移`} disabled={index === draftCards.length - 1} onClick={() => moveCard(card.key, 1)}>↓</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`复制第 ${index + 1} 张`} onClick={() => copyCard(card.key)}>复制</button>
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`删除第 ${index + 1} 张`} onClick={() => removeCard(card.key)}>删除</button>
                    </div>
                  </div>
                  <textarea
                    className="ws-studio-input ws-studio-textarea ws-studio-draft-theme"
                    value={card.theme}
                    maxLength={300}
                    rows={2}
                    placeholder="画面主题：描述这一张看得见的画面、动作与氛围"
                    aria-label={`第 ${index + 1} 张主题`}
                    onChange={(event) => patchCard(card.key, { theme: event.target.value })}
                  />
                  <input
                    className="ws-studio-input"
                    type="text"
                    value={card.text}
                    maxLength={600}
                    placeholder="画面文案/文字（纯图可留空）"
                    aria-label={`第 ${index + 1} 张文案`}
                    onChange={(event) => patchCard(card.key, { text: event.target.value })}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="ws-empty">还没有分镜草稿。填写系列母题后点击「AI 规划分镜」，或用 CSV 导入、手动添加一张。</p>
          )}
          <label className="ws-studio-compose-field is-wide">
            <span>系列总纲（注入每张提示词，≤420 字，可编辑）</span>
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
            </>
          ) : null}
        </section>
  ) : modeView === 'comic' ? (
        <section ref={storyboardRef} className={`ws-studio-comic ws-studio-series${storyboardOpen ? '' : ' is-collapsed'}`} aria-label="漫图分镜草稿">
          <div className="ws-studio-series-head">
            <h2>漫图分镜（{comicPages.length}/{maxItems} 页）</h2>
            <div className="ws-studio-series-controls">
              <label className="ws-studio-inline-field">
                <span>页数</span>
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
              <div className="ws-studio-inline-field">
                <span>图型策略</span>
                <Segmented options={COMIC_LAYOUT_MODE_OPTIONS} value={comicLayoutMode} label="漫图图型策略" onChange={(value) => setComicLayoutMode(value)} />
              </div>
              {comicLayoutMode === 'fixed' ? (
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
              <button type="button" className="ws-btn ws-btn-dark ws-studio-series-peek" disabled={busy === 'plan-comic'} onClick={() => { revealStoryboard(); void planComicDraft() }}>
                {busy === 'plan-comic' ? '规划中…' : 'AI 规划分镜'}
              </button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => { setStoryboardOpen(true); addComicPage() }}>添加一页</button>
              <button type="button" className="ws-btn ws-btn-line ws-studio-series-toggle" aria-expanded={storyboardOpen} onClick={toggleStoryboard}>
                {storyboardOpen ? '收起分镜草稿' : '展开分镜草稿'}
              </button>
            </div>
          </div>
          {storyboardOpen ? (
            <>
          <p className="ws-studio-mode-note">漫图为 2–12 页分镜/漫画，默认使用 SB-* 漫画分镜图型；可逐页编辑、单页重规划后再生成。</p>
          <div className="ws-studio-comic-rules">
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
          </div>
          <div className="ws-studio-comic-characters">
            <div className="ws-studio-series-head">
              <h3>角色设定（最多 {COMIC_CHARACTER_LIMIT} 个，跨页保持一致）</h3>
              <div className="ws-studio-series-controls">
                <button type="button" className="ws-btn ws-btn-line" onClick={addComicCharacter}>添加角色</button>
              </div>
            </div>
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
                      <label className="ws-btn ws-btn-line">
                        {character.refDataUrl ? '更换参考图' : '角色参考图（可选）'}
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
                      {character.refDataUrl ? (
                        <>
                          <img className="ws-studio-char-preview" src={character.refDataUrl} alt={`角色 ${index + 1} 参考图`} />
                          <button type="button" className="ws-btn ws-btn-line" onClick={() => patchComicCharacter(character.key, { refDataUrl: '' })}>清除参考图</button>
                        </>
                      ) : null}
                      <button type="button" className="ws-btn ws-btn-line" aria-label={`删除角色 ${index + 1}`} onClick={() => removeComicCharacter(character.key)}>删除</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ws-muted ws-small">角色设定与角色参考图会注入每一页提示词；参考图会占用每页的参考图名额，超出时按顺位裁剪。</p>
            )}
          </div>
          {comicPages.length ? (
            <ol className="ws-studio-draft-list ws-studio-comic-pages">
              {comicPages.map((page, index) => (
                <li key={page.key} className="ws-studio-draft-card">
                  <div className="ws-studio-draft-row">
                    <span className="ws-studio-draft-index">{index + 1}</span>
                    <input
                      className="ws-studio-input ws-studio-draft-title"
                      type="text"
                      value={page.title}
                      maxLength={60}
                      placeholder="标题（可选）"
                      aria-label={`第 ${index + 1} 页标题`}
                      onChange={(event) => patchComicPage(page.key, { title: event.target.value })}
                    />
                    <SelectorButton
                      kind="layout"
                      value={page.layout}
                      catalog={catalog}
                      placeholder="继承配方图型"
                      onClick={() => (packReady ? setPicker({ kind: 'layout', scope: 'comicPage', key: page.key, sbOnly: true }) : toast('资源包尚未就绪', true))}
                    />
                    {page.layout === 'SC-021' ? (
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
                  <textarea
                    className="ws-studio-input ws-studio-textarea ws-studio-draft-theme"
                    value={page.theme}
                    maxLength={300}
                    rows={2}
                    placeholder="本页画面：看得见的动作、表情与环境"
                    aria-label={`第 ${index + 1} 页画面`}
                    onChange={(event) => patchComicPage(page.key, { theme: event.target.value })}
                  />
                  <input
                    className="ws-studio-input"
                    type="text"
                    value={page.text}
                    maxLength={400}
                    placeholder="页内文字（旁白/对白/标题，可留空）"
                    aria-label={`第 ${index + 1} 页文字`}
                    onChange={(event) => patchComicPage(page.key, { text: event.target.value })}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="ws-empty">还没有分镜页。填写故事梗概后点击「AI 规划分镜」，或手动添加一页。</p>
          )}
          <label className="ws-studio-compose-field is-wide">
            <span>漫图总纲（注入每页提示词，≤420 字，可编辑）</span>
            <textarea
              className="ws-studio-input ws-studio-textarea"
              value={comicOutline}
              maxLength={420}
              rows={2}
              placeholder="留空时由规划结果或故事梗概自动生成"
              aria-label="漫图总纲"
              onChange={(event) => setComicOutline(event.target.value)}
            />
          </label>
            </>
          ) : null}
        </section>
  ) : null

  return (
    <main className={`ws-page ws-studio-page${modeView === 'single' || !storyboardOpen ? ' is-fill' : ''}`}>
      {workspaceHeader}
      <div className="ws-studio-layout">
        <aside className="ws-studio-left" aria-label="画室配方">
          {!recipe || !options ? (
            <p className="ws-muted">正在读取配方选项…</p>
          ) : (
            <div className="ws-studio-form">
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
              <Field label="图型" hint="漫画默认 SB-*">
                <SelectorButton kind="layout" value={recipe.layout} catalog={catalog} placeholder="不指定图型" onClick={() => packReady ? setPicker({ kind: 'layout', ...(modeView === 'comic' ? { sbOnly: true } : {}) }) : toast('资源包尚未就绪', true)} />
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
              <Field label="主题色">
                <SelectorButton kind="color" value={recipe.color} catalog={catalog} placeholder="自动配色" onClick={() => packReady ? setPicker({ kind: 'color' }) : toast('资源包尚未就绪', true)} />
              </Field>
              <Field label="影调">
                <SelectorButton kind="tone" value={recipe.tone} catalog={catalog} placeholder="默认影调" onClick={() => packReady ? setPicker({ kind: 'tone' }) : toast('资源包尚未就绪', true)} />
              </Field>
              <Field label="比例">
                <select className="ws-studio-input" value={recipe.ratio} onChange={(event) => patchRecipe({ ratio: event.target.value })} aria-label="画面比例">
                  {(options.ratios ?? []).map(r => <option key={r.id} value={r.id}>{r.label || r.id}</option>)}
                </select>
              </Field>
              <Field label="模式">
                <Segmented options={options.modes ?? []} value={recipe.mode} label="生成模式" onChange={(value) => patchRecipe({ mode: value })} />
              </Field>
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
        <section className="ws-studio-stage" aria-label="画面舞台">
          <div className="ws-studio-stage-head">
            <span className="ws-studio-progress">{activeJob ? progressLabel(activeJob) : '尚无任务'}</span>
            {activeJob ? <span className="ws-studio-stage-job">{jobModeLabel(activeJob.mode)} · {activeJob.title}</span> : null}
            {stageItem?.status === 'succeeded' ? (
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setZoomed(v => !v)}>{zoomed ? '还原' : '放大'}</button>
            ) : null}
          </div>
          {activeJob && stageItem?.status === 'succeeded' ? (
            <div className="ws-studio-item-actions" aria-label="成品去向与改图">
              <button type="button" className="ws-btn ws-btn-dark" onClick={() => setApplyDialog({ kind: 'cover', item: stageItem })}>设为封面</button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setApplyDialog({ kind: 'inline', item: stageItem })}>插入正文</button>
              <button type="button" className="ws-btn ws-btn-line" disabled={busy === 'apply'} onClick={() => void applyLibrary(stageItem)}>存入图库</button>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setEditTarget(stageItem)}>改图</button>
              {stageVersionId ? (
                <button type="button" className="ws-btn ws-btn-line" onClick={() => setStageVersionId('')}>回到当前版本</button>
              ) : null}
            </div>
          ) : null}
          <StagePreview job={activeJob} item={stageItem} zoomed={zoomed} onToggleZoom={() => setZoomed(v => !v)} versionId={stageVersionId} />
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
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`ws-studio-rail-item${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => { setSelectedItemId(item.id); setStageVersionId(''); setZoomed(false) }}
                    title={`第 ${item.index + 1} 张 · ${studioStatusLabel(item.status)}`}
                  >
                    {item.status === 'succeeded' && item.file ? (
                      <img src={apiUrl(studioImageUrl(activeJob.id, item.id, item.updatedAt || item.attempts || item.createdAt || ''))} alt={item.title || `第 ${item.index + 1} 张`} loading="lazy" />
                    ) : <span className="ws-studio-rail-status">{studioStatusLabel(item.status)}</span>}
                    <span className="ws-studio-rail-index">{item.index + 1}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </section>
        <aside className="ws-studio-right" aria-label="任务与历史">
          <section className="ws-studio-panel">
            <h2>当前任务</h2>
            {activeJob ? (
              <>
                <div className="ws-studio-job-meta">
                  <strong>{activeJob.title}</strong>
                  <span className={`ws-studio-status is-${activeJob.status}`}>{studioStatusLabel(activeJob.status)}</span>
                </div>
                <p className="ws-muted ws-small">{jobModeLabel(activeJob.mode)} · 已完成 {okCount}/{activeItems.length} {itemUnit}</p>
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
                      <button type="button" className="ws-studio-item-main" onClick={() => { setSelectedItemId(item.id); setStageVersionId(''); setZoomed(false) }}>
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
            {(state?.jobs ?? []).length ? (
              <ul className="ws-studio-history">
                {(state.jobs ?? []).flatMap(job => {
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
                          onClick={() => void openJob(job.id)}
                        >
                          <span className="ws-studio-history-title">{label}</span>
                          <span className="ws-muted ws-small">{jobModeLabel(job.mode)} · {studioStatusLabel(job.status)} · {String(job.createdAt || '').slice(0, 16).replace('T', ' ')}</span>
                          <span className="ws-studio-history-prompt">{prompt || '还没有提示词'}</span>
                        </button>
                      </li>
                    )
                  })
                })}
              </ul>
            ) : (
              <p className="ws-empty">还没有画室作品。</p>
            )}
          </section>
        </aside>
      </div>
      {storyboard}
      {historyPreview ? (
        <HistoryPreviewDialog preview={historyPreview} onClose={() => setHistoryPreview(null)} />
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
          item={editTarget}
          onClose={() => setEditTarget(null)}
          onDone={async () => {
            setEditTarget(null)
            setStageVersionId('')
            await openJob(activeJob.id)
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
          current={
            picker.scope === 'fixed' ? fixedLayout
              : picker.scope === 'comicFixed' ? comicFixedLayout
                : picker.scope === 'comicPage' ? (comicPages.find(page => page.key === picker.key)?.layout || '')
                  : picker.scope === 'card' ? (draftCards.find(card => card.key === picker.key)?.layout || 'none')
                    : (recipe?.[picker.kind] || '')
          }
          onCancel={() => setPicker(null)}
          onConfirm={(value) => {
            if (picker.scope === 'fixed') setFixedLayout(value === 'none' || value === 'auto' ? '' : value)
            else if (picker.scope === 'comicFixed') setComicFixedLayout(value === 'none' || value === 'auto' ? '' : value)
            else if (picker.scope === 'comicPage') patchComicPage(picker.key, { layout: value === 'none' || value === 'auto' ? '' : value })
            else if (picker.scope === 'card') patchCard(picker.key, { layout: value })
            else patchRecipe({ [picker.kind]: value })
            setPicker(null)
          }}
        />
      ) : null}
      {howtoOpen ? (
        <div className="ws-studio-modal-mask" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setHowtoOpen(false) }}>
          <div className="ws-studio-modal ws-studio-howto-modal" role="dialog" aria-modal="true" aria-labelledby="ws-studio-howto-title">
            <header className="ws-studio-modal-head">
              <h3 id="ws-studio-howto-title">使用说明</h3>
              <button type="button" className="ws-btn ws-btn-line" onClick={() => setHowtoOpen(false)}>关闭</button>
            </header>
            <div className="ws-studio-howto-body">
              <p className="ws-studio-howto-intro">单张画一张图；系列做一套统一风格的套图；漫图把故事拆成多格分镜。点「填入示例」可直接把示例主题写进输入框。</p>
              <div className="ws-studio-howto-grid">
                {STUDIO_MODE_GUIDES.map(guide => (
                  <article key={guide.id} className={`ws-studio-howto-card${modeView === guide.id ? ' is-active' : ''}`}>
                    <div className="ws-studio-howto-card-head">
                      <h3>{guide.label}</h3>
                      <span className="ws-muted ws-small">{guide.summary}</span>
                    </div>
                    <p className="ws-studio-howto-fit">适合：{guide.fit}</p>
                    <ol className="ws-studio-howto-steps">
                      {guide.steps.map((step, index) => <li key={index}>{step}</li>)}
                    </ol>
                    <div className="ws-studio-howto-examples">
                      {guide.examples.map(example => (
                        <div key={example.label} className="ws-studio-howto-example">
                          <div className="ws-studio-howto-example-head">
                            <span>{example.label}</span>
                            <button type="button" className="ws-btn ws-btn-line" onClick={() => applyGuideExample(guide.id, example.topic)}>填入示例</button>
                          </div>
                          <p>{example.topic}</p>
                        </div>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}

export default StudioView

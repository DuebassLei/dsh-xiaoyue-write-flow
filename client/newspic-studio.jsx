// 独立贴图工作台：脱离文章派生链路的贴图项目管理与公众号推送。
// 复用既有基建：cardKey 增量指纹（computeNewspicCardKey）、客户端 foreignObject 光栅化
// （renderCardDownload）、zip + manifest 推送协议与异步 job 进度（wechat/newspic/start 项目模式）。
import React from 'react'
import { NewspicGenerating } from './newspic-generating.jsx'
import { postJson } from './state.js'
import { apiUrl, resolveHtmlAssetUrls } from './runtime.js'
import {
  confirmAction, deleteNewspicProjectRemote, dismissNewspicProjectJob, downloadBlob, generateNewspicFromIdea,
  importPrepBriefFile, loadLibrary, loadPrep,
  loadNewspicWorkspace, loadXhsTemplateDetail, loadXhsTemplates, previewNewspicOutline, saveNewspicProjectRemote,
  setState, startNewspicProjectDraft, toast, useStudio,
} from './state.js'
import { compressReferenceImageFile, extractClipboardImageFiles } from './image-input.js'
import { MpAccountPicker, useMpAccounts } from './mp-account-picker.jsx'
import { renderCardDownload } from './xhs-card-render.js'
import { createZip } from '../src/zip.js'
import { XHS_DECOR_PRESETS, XHS_DECOR_SCOPES, renderCardAmbientDecor } from './xhs-card-decor.js'
import { balanceXhsArtboard } from './xhs-card-balance.js'
import { NEWSPIC_PALETTES } from '../src/newspic-palettes.js'
import {
  DEFAULT_XHS_TWEAKS, FONT_FAMILIES, XHS_STYLE_PRESETS, buildCardStyleText, buildXhsRenderOptions,
  ensureCardHtml, resolveArtboardClassName, resolveXhsThemeVars, themeVarsToCssText,
} from './xhs-card-html.js'
import {
  NEWSPIC_MAX_PAGES, NEWSPIC_TEMPLATE_KINDS, NP_PAGE_COUNT_OPTIONS, NP_STYLE_CARDS,
  npStyleCardDeckStyle, npStyleCardPrompt, npStyleCardTweaks, newPageId, newspicImagePageHtml,
  newspicPageFromCard, newspicPageFromImage, pageToRenderCard, planProjectIncrementalPush,
  projectContent, projectPageLabel, projectRenderBase,
} from './newspic-model.js'
import { newspicPalette } from '../src/newspic-palettes.js'

const DECK_STYLE_OPTIONS = [
  { id: 'tech', label: '冷白科技风' },
  { id: 'editorial', label: '杂志几何风' },
  { id: 'bold', label: '撞色海报风' },
]

const SURFACE_OPTIONS = [
  { hex: '#F7F7FA', label: '冷灰白' },
  { hex: '#FAF7F2', label: '暖米纸' },
  { hex: '#F6F8FC', label: '极客白' },
  { hex: '#FFFFFF', label: '纯白' },
]

const ACCENT_SWATCHES = ['#6D3BF2', '#C85A32', '#2563EB', '#059669', '#E11D48', '#D97706']

const THUMB_ZOOM = 0.16
const THUMB_W = Math.round(1080 * THUMB_ZOOM)
const THUMB_H = Math.round(1440 * THUMB_ZOOM)

function emptyProject() {
  const now = new Date().toISOString()
  return {
    id: `np${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: '',
    content: '',
    body: '',
    tags: [],
    deckStyle: 'tech',
    paletteId: 'orange',
    origin: 'independent',
    tweaks: null,
    templateSnapshot: null,
    templateId: '',
    templateName: '',
    createdAt: now,
    updatedAt: now,
    pages: [],
    push: null,
  }
}

// 风格画廊真实缩略：每种风格画一页迷你 list 卡，套用该风格套件的
// defaultTweaks（preset/纸色/强调色），与文章贴图生成的套件观感一致（非示意图）。
const SC_GALLERY_PAGE = {
  id: 'sc', kind: 'list',
  heading: '标题占两行示意',
  badge: '01',
  accent: '风格预览',
  callout: '',
  lines: ['要点一 | 用一行说明讲清楚', '要点二 | 再补一句实测细节', '要点三 | 排版密度在这里看'],
  html: '', pageCss: '', imageUrl: '', sourceLabel: '',
}
const SC_THUMB_ZOOM = 64 / 1080
const SC_THUMB_W = 64
const SC_THUMB_H = Math.round(1440 * SC_THUMB_ZOOM)

// 创作台试示例：点击回填输入框（与参考项目「试试示例」一致）
const NP_IDEA_SAMPLES = [
  '把「新手 3 步跑通 n8n 自动化」拆成 6 页公众号贴图，每页一个核心动作',
  '给「Claude Code 上手指南」做一套 8 页贴图，重点是命令清单和避坑提示',
  '把「AI 编程 5 个误区」做成风格鲜明的观点海报贴图',
]

function StyleGalleryCard({ card, active, onSelect }) {
  const options = React.useMemo(() => {
    const prompt = npStyleCardPrompt(card)
    return buildXhsRenderOptions({}, {
      index: 0, total: 1,
      palette: newspicPalette(card.kitId === 'notebook' ? 'orange' : card.kitId === 'monocle' ? 'amber' : card.kitId === 'newyorker' ? 'rose' : 'orange'),
      author: '',
      deckStyle: npStyleCardDeckStyle(card),
      tweaks: npStyleCardTweaks(card),
      customCss: '',
      ...(card.kitId ? { mode: 'kit', styleId: card.kitId, kitId: card.kitId, designPrompt: prompt } : {}),
    })
  }, [card])
  return (
    <button type="button"
      className={`np-style-card${active ? ' is-on' : ''}`}
      title={card.hint ?? card.label}
      onClick={() => onSelect(card.id)}>
      <span className="np-sc-frame" style={{ width: SC_THUMB_W, height: SC_THUMB_H }}>
        <span className="np-sc-scale" style={{ transform: `scale(${SC_THUMB_ZOOM})` }}>
          <NewspicArtboard page={SC_GALLERY_PAGE} options={options} />
        </span>
      </span>
      <span className="np-sc-label">{card.label}</span>
    </button>
  )
}

// 简化版 shadow-host 画板：与 derive 的 XhsArtboardShadow 同一套 CSS/主题变量，
// 独立实现避免从巨型 derive.jsx 反向导出。
function NewspicArtboard({ page, options }) {
  const hostRef = React.useRef(null)
  const card = React.useMemo(() => pageToRenderCard(page), [page])
  const html = React.useMemo(() => ensureCardHtml(card, options), [card, options])
  const themeVars = React.useMemo(() => resolveXhsThemeVars({
    deckStyle: options.deckStyle, palette: options.palette, tweaks: options.tweaks,
  }), [options.deckStyle, options.palette, options.tweaks])
  const styleText = React.useMemo(() => buildCardStyleText({ customCss: options.customCss || '', pageCss: page.pageCss || '' }), [options.customCss, page.pageCss])
  const decorSvg = React.useMemo(() => renderCardAmbientDecor({
    preset: options.tweaks?.decor || 'auto', scope: options.tweaks?.decorScope || 'smart',
    cardKind: card.kind, deckStyle: options.deckStyle, designPrompt: options.designPrompt || '', artDirection: options.artDirection || null,
  }), [card.kind, options.deckStyle, options.tweaks?.decor, options.tweaks?.decorScope, options.designPrompt, options.artDirection])
  const className = React.useMemo(() => resolveArtboardClassName(card, options), [card, options])

  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
    let styleEl = shadow.querySelector('style[data-np-style="1"]')
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.setAttribute('data-np-style', '1')
      shadow.appendChild(styleEl)
    }
    if (styleEl.textContent !== styleText) styleEl.textContent = styleText
    let rootEl = shadow.querySelector('div[data-np-root="1"]')
    if (!rootEl) {
      rootEl = document.createElement('div')
      rootEl.setAttribute('data-np-root', '1')
      shadow.appendChild(rootEl)
    }
    if (rootEl.className !== className) rootEl.className = className
    const cssVars = themeVarsToCssText(themeVars)
    if (rootEl.style.cssText !== cssVars) rootEl.style.cssText = cssVars
    const combined = decorSvg ? `${decorSvg}${html}` : html
    if (rootEl.dataset.renderedHtml !== combined) {
      rootEl.innerHTML = resolveHtmlAssetUrls(combined)
      rootEl.dataset.renderedHtml = combined
    }
    let balanceSheet = shadow.querySelector('style[data-balance]')
    if (!balanceSheet) {
      balanceSheet = document.createElement('style')
      balanceSheet.dataset.balance = '1'
      shadow.appendChild(balanceSheet)
    }
    const balance = () => balanceXhsArtboard(rootEl, balanceSheet, null)
    balance()
    let disposed = false
    if (document.fonts?.status === 'loading') document.fonts.ready.then(() => { if (!disposed) balance() })
    rootEl.addEventListener('load', balance, true)
    rootEl.addEventListener('error', balance, true)
    return () => {
      disposed = true
      rootEl.removeEventListener('load', balance, true)
      rootEl.removeEventListener('error', balance, true)
    }
  }, [html, decorSvg, className, themeVars, styleText])

  return <div ref={hostRef} className="ws-cd-shadow-host" />
}

function PageThumb({ page, options, onClick, status }) {
  return (
    <button type="button" className="np-page-thumb" onClick={onClick} title={page.heading || '点击编辑'}>
      <span className="np-page-thumb-frame" style={{ width: THUMB_W, height: THUMB_H }}>
        <span className="np-page-thumb-scale" style={{ transform: `scale(${THUMB_ZOOM})` }}>
          <NewspicArtboard page={page} options={options} />
        </span>
      </span>
      <span className="np-page-thumb-meta">
        <span className="np-page-thumb-label">{projectPageLabel(page, Number(options.index) || 0)}</span>
        {status ? <span className={`np-page-status is-${status}`}>{status === 'reused' ? '复用' : status === 'dirty' ? '重绘' : ''}</span> : null}
      </span>
    </button>
  )
}

function PageEditor({ page, index, onChange, onClose, libraryItems, onPickImage }) {
  const isImage = page.kind === 'image'
  const template = NEWSPIC_TEMPLATE_KINDS.find(item => item.kind === page.kind)
  const update = patch => onChange({ ...page, ...patch })
  return (
    <aside className="np-editor" aria-label="页面编辑">
      <div className="np-editor-head">
        <b>{projectPageLabel(page, index)}</b>
        <button type="button" className="ws-btn" onClick={onClose}>收起</button>
      </div>
      {!isImage ? (
        <>
          <label className="np-field">
            <span>页面类型</span>
            <select value={page.kind} onChange={e => update({ kind: e.target.value })}>
              {NEWSPIC_TEMPLATE_KINDS.filter(item => item.kind !== 'image').map(item => (
                <option key={item.kind} value={item.kind}>{item.label} · {item.hint}</option>
              ))}
            </select>
          </label>
          <label className="np-field"><span>标题</span>
            <input value={page.heading} maxLength={60} onChange={e => update({ heading: e.target.value })} placeholder="页面标题" />
          </label>
          <div className="np-field-row">
            <label className="np-field"><span>角标</span>
              <input value={page.badge} maxLength={24} onChange={e => update({ badge: e.target.value })} placeholder="如 01 / 必看" />
            </label>
            <label className="np-field"><span>副题</span>
              <input value={page.accent} maxLength={60} onChange={e => update({ accent: e.target.value })} placeholder="一句话副题" />
            </label>
          </div>
          <label className="np-field"><span>正文行（每行一条，支持 | 分隔）</span>
            <textarea rows={6} value={page.lines.join('\n')} onChange={e => update({ lines: e.target.value.split('\n').map(l => l.trim()).filter(Boolean) })} placeholder={template?.hint ?? ''} />
          </label>
          <div className="np-field"><span>配图（可选，展示在卡面截图窗口）</span>
            {page.imageUrl ? (
              <span className="np-image-clear">
                <img src={page.imageUrl} alt="" className="np-image-chip" />
                <button type="button" className="ws-btn" onClick={() => update({ imageUrl: '' })}>移除配图</button>
              </span>
            ) : null}
            <div className="np-pick-grid">
              {libraryItems.slice(0, 24).map(item => (
                <button key={item.key} type="button"
                  className={`np-pick-item${page.imageUrl === apiUrl(item.url) ? ' is-on' : ''}`}
                  onClick={() => onPickImage(item)}>
                  <img src={apiUrl(item.url)} alt="" loading="lazy" />
                </button>
              ))}
              {!libraryItems.length ? <p className="np-muted">图库还没有图片。</p> : null}
            </div>
            <input value={page.imageUrl} onChange={e => update({ imageUrl: e.target.value.trim() })} placeholder="或直接填图片地址 https://…" />
          </div>
          <label className="np-field"><span>自由 HTML（可选，优先于上方字段）</span>
            <textarea rows={5} className="np-editor-html" value={page.html} onChange={e => update({ html: e.target.value.slice(0, 65000) })} placeholder='可用 .cd-* 组件类，留空则按页面类型自动排版' />
          </label>
        </>
      ) : (
        <>
          <div className="np-field"><span>整图来源</span>
            {page.imageUrl ? <p className="np-muted">已绑定图库图片，可重新选择替换。</p> : <p className="np-muted">从图库选择一张图铺满整页。</p>}
          </div>
          <div className="np-pick-grid">
            {libraryItems.slice(0, 24).map(item => (
              <button key={item.key} type="button"
                className={`np-pick-item${page.imageUrl && page.imageUrl.includes(encodeURIComponent(item.ref?.assetId ?? '')) ? ' is-on' : ''}`}
                onClick={() => onPickImage(item)}>
                <img src={apiUrl(item.url)} alt="" loading="lazy" />
              </button>
            ))}
            {!libraryItems.length ? <p className="np-muted">图库还没有图片，先到「图库」上传或生成。</p> : null}
          </div>
          <label className="np-field"><span>或直接填图片地址</span>
            <input value={page.imageUrl} onChange={e => {
              const url = e.target.value.trim()
              update({ imageUrl: url, html: newspicImagePageHtml(url) })
            }} placeholder="https://… 或从图库选择" />
          </label>
          <label className="np-field"><span>页面 HTML</span>
            <textarea rows={4} className="np-editor-html" value={page.html} onChange={e => update({ html: e.target.value.slice(0, 65000) })} />
          </label>
        </>
      )}
      <label className="np-field"><span>页级 CSS（可选）</span>
        <textarea rows={3} className="np-editor-html" value={page.pageCss} onChange={e => update({ pageCss: e.target.value.slice(0, 4000) })} />
      </label>
    </aside>
  )
}

export function NewspicStudio() {
  const current = useStudio(s => s.current)
  const articles = useStudio(s => s.data?.articles)
  const prepNotes = useStudio(s => s.prep?.notes)
  const libraryState = useStudio(s => s.library)
  const mpSelection = useMpAccounts()
  const mpAppId = mpSelection.account?.appId ?? ''
  const mpAccountId = mpSelection.id
  const mpReady = mpSelection.ready

  const [workspace, setWorkspace] = React.useState(null) // { projects, detail, jobs }
  const [activeId, setActiveId] = React.useState('')
  const [draft, setDraft] = React.useState(null) // 本地编辑中的项目
  const [saving, setSaving] = React.useState(false)
  const [editingIndex, setEditingIndex] = React.useState(-1)
  const [pushState, setPushState] = React.useState(null) // 光栅化/提交进度
  const [textOnlySubmitting, setTextOnlySubmitting] = React.useState(false)
  const autoHealRef = React.useRef('')

  const activeJob = workspace?.jobs?.[activeId] ?? null
  // 生成 job（kind=generate）与推送 job（无 kind）共用 jobs 字段，按 kind 区分展示
  const generateJob = activeJob?.kind === 'generate' ? activeJob : null
  const pushJob = activeJob?.kind === 'generate' ? null : activeJob
  // 工作台渲染与指纹统一使用项目自身 paletteId 的主题色，不跟随当前文章
  const author = useStudio(s => s.data?.brand?.author ?? '')

  const [panel, setPanel] = React.useState(null) // 'style'（主题色+细调）| 'template'（个人模板）
  const [templatesState, setTemplatesState] = React.useState(null)
  const [previewIndex, setPreviewIndex] = React.useState(-1) // lightbox 大图页码
  const [exporting, setExporting] = React.useState(false)
  const [view, setView] = React.useState('gallery') // gallery（创作台+展墙）| editor（项目编辑）
  const [ideaInput, setIdeaInput] = React.useState('')
  const [styleCardId, setStyleCardId] = React.useState('auto')
  const [pageCount, setPageCount] = React.useState('auto') // auto | 6 | 8
  const [generating, setGenerating] = React.useState(false)
  const [refImages, setRefImages] = React.useState([]) // 参考图素材：[{ dataUrl, name, role }]，最多 10 份
  const [dragging, setDragging] = React.useState(false) // 整页拖入素材时的遮罩
  const dragDepthRef = React.useRef(0)
  const [mention, setMention] = React.useState(null) // { start, query } 输入 @ 时的候选状态
  const [outlineState, setOutlineState] = React.useState(null) // { loading, data, error } 大纲确认弹层
  const [galleryScrolled, setGalleryScrolled] = React.useState(false) // 画廊翻页箭头显隐
  const galleryRef = React.useRef(null)
  const [wallFilter, setWallFilter] = React.useState('all') // all | independent | article
  const [wallQuery, setWallQuery] = React.useState('')
  const [wallSort, setWallSort] = React.useState('updated') // updated | created
  const [draftState, setDraftState] = React.useState('idle') // idle | saving | saved | error 创作台草稿状态
  const [draftError, setDraftError] = React.useState('')
  const [useBrand, setUseBrand] = React.useState(true) // 末页是否署名当前品牌
  const [templateId, setTemplateId] = React.useState('') // 个人模板 id（创作台直接生成时套用）

  const optionsFor = React.useCallback((index) => {
    if (!draft) return null
    return projectRenderBase(draft, {
      index, total: draft.pages.length, author,
    })
  }, [draft, author])

  const refresh = React.useCallback(async () => {
    try {
      const data = await loadNewspicWorkspace()
      setWorkspace(data)
      return data
    } catch (err) {
      toast(err.message || '读取贴图项目失败', true)
      return null
    }
  }, [])

  React.useEffect(() => { void refresh() }, [refresh])

  // 创作台草稿回填：刷新或切回后，想法、素材、风格与模板都还在
  const draftRestoredRef = React.useRef(false)
  React.useEffect(() => {
    const saved = workspace?.composerDraft
    if (draftRestoredRef.current || !saved) return
    draftRestoredRef.current = true
    if (saved.idea) setIdeaInput(saved.idea)
    if (Array.isArray(saved.referenceImages) && saved.referenceImages.length) {
      setRefImages(saved.referenceImages.map((dataUrl, index) => ({ dataUrl, name: `素材 ${index + 1}`, role: '风格' })))
    }
    if (saved.styleCardId) setStyleCardId(saved.styleCardId)
    if (saved.pageCount) setPageCount(saved.pageCount)
    if (saved.templateId) setTemplateId(saved.templateId)
    if (saved.useBrand === false) setUseBrand(false)
    setDraftState('saved')
  }, [workspace?.composerDraft])

  // 图库未加载时静默加载一次，供整图页选择
  // 创作台的个人模板下拉需要模板清单，进入展墙即静默加载一次
  React.useEffect(() => {
    if (templatesState) return
    void loadXhsTemplates().then(res => { if (res) setTemplatesState(res) })
  }, [templatesState])

  React.useEffect(() => { if (!libraryState) void loadLibrary({ quiet: true }) }, [libraryState])
  React.useEffect(() => { if (prepNotes === undefined) void loadPrep() }, [prepNotes])

  // 有运行中任务时轮询进度
  React.useEffect(() => {
    const running = workspace?.jobs ? Object.values(workspace.jobs).some(job => job?.status === 'running') : false
    if (!running) return undefined
    const timer = setInterval(() => { void refresh() }, 1000)
    return () => clearInterval(timer)
  }, [workspace, refresh])

  const liveProject = workspace?.detail?.[activeId]
  React.useEffect(() => {
    if (view !== 'generating') return
    if (!generateJob || generateJob.status === 'cancelled') {
      setView('gallery')
      return
    }
    if (generateJob.status !== 'succeeded') return
    const timer = setTimeout(() => {
      setDraft(liveProject)
      setView('editor')
    }, 1600)
    return () => clearTimeout(timer)
  }, [view, generateJob?.status, liveProject])

  const cancelGeneration = async () => {
    setGenerating(true)
    try {
      await postJson('newspic/cancel', { projectId: activeId, jobId: generateJob.id })
      await refresh()
    } catch (err) { toast(err.message, true) }
    finally { setGenerating(false) }
  }

  // 40007 复用素材失效的自动重推在 pushProject 定义之后注册（见下方 effect）

  const selectProject = (project) => {
    setActiveId(project.id)
    setEditingIndex(-1)
    setDraft(workspace?.detail?.[project.id]
      ? JSON.parse(JSON.stringify(workspace.detail[project.id]))
      : { ...emptyProject(), id: project.id, title: project.title })
    const task = workspace.jobs?.[project.id]
    setView(task?.kind === 'generate' && task.status === 'running' ? 'generating' : 'editor')
  }

  // 创作台公共入参：想法 + 风格套件 + 页数 + 参考图 + 个人模板
  const composerParams = () => {
    const card = NP_STYLE_CARDS.find(item => item.id === styleCardId) ?? NP_STYLE_CARDS[0]
    return {
      idea: ideaInput.trim(),
      kitId: card.kitId ?? 'auto',
      pageCount,
      referenceImages: refImages.map(item => item.dataUrl),
      templateId,
      useBrand,
    }
  }

  // 直接生成：异步 job → 进入编辑视图随进度逐页出现
  const generateFromIdea = async ({ outline = null } = {}) => {
    const params = composerParams()
    if (!params.idea && !(outline?.confirmed)) { toast('先输入一句想法，例如「把新手 3 步跑通自动化拆成 6 页贴图」。'); return }
    if (generating) return
    setGenerating(true)
    try {
      const res = await generateNewspicFromIdea({ ...params, outline })
      if (!res?.ok) return
      const data = await refresh()
      const project = data?.projects?.find(item => item.id === res.projectId)
      if (project) {
        setActiveId(project.id)
        setOutlineState(null)
        setEditingIndex(-1)
        setDraft(null)
        setView('generating')
      } else {
        toast('AI 生成已启动，请稍候…')
      }
    } finally {
      setGenerating(false)
    }
  }

  // 先看大纲：Stage1 dry-run → 展示确认弹层
  const previewOutline = async () => {
    const params = composerParams()
    if (!params.idea) { toast('先输入一句想法，再看 AI 策划的大纲。'); return }
    setOutlineState({ loading: true, data: null, error: null })
    try {
      const res = await previewNewspicOutline(params)
      if (res?.ok) setOutlineState({ loading: false, data: res.outline, error: null })
      else setOutlineState({ loading: false, data: null, error: null })
    } catch (err) {
      setOutlineState({ loading: false, data: null, error: err?.message ?? '大纲生成失败' })
    }
  }

  // 添加素材：图片进参考图托盘，文档解析正文并入想法（与备稿同一解析接口）
  const addFiles = async files => {
    const list = [...(files ?? [])]
    if (!list.length) return
    const room = 10 - refImages.length
    if (room <= 0) { toast('素材最多 10 份，请先移除几份。', true); return }
    const picked = list.slice(0, room)
    const images = picked.filter(file => /^image\//i.test(file.type))
    const docs = picked.filter(file => !/^image\//i.test(file.type))
    try {
      const dataUrls = await Promise.all(images.map(file => compressReferenceImageFile(file)))
      const added = images
        .map((file, index) => ({ dataUrl: dataUrls[index], name: file.name, role: '风格' }))
        .filter(item => item.dataUrl)
      if (added.length) setRefImages(prev => [...prev, ...added])
      // 文档走与备稿同一个解析接口（pdf / docx / md / txt），正文并入想法作为资料
      const texts = []
      for (const file of docs) {
        const parsed = await importPrepBriefFile(file)
        if (parsed?.text) texts.push(parsed.text)
        if (parsed?.warning) toast(parsed.warning, true)
      }
      if (texts.length) {
        const merged = texts.join('\n\n').slice(0, 6000)
        setIdeaInput(prev => (prev.trim() ? `${prev.trim()}\n\n${merged}` : merged))
      }
      const total = added.length + texts.length
      if (total) toast(`已添加 ${total} 份素材。`)
    } catch (err) {
      toast(err?.message || '素材处理失败', true)
    }
  }

  const onComposerPaste = async event => {
    const files = extractClipboardImageFiles(event)
    if (!files.length) return
    event.preventDefault()
    await addFiles(files)
  }

  // 整页拖入：与参考项目一致，拖到创作台即添加
  const onComposerDragEnter = event => {
    event.preventDefault()
    dragDepthRef.current += 1
    setDragging(true)
  }
  const onComposerDragLeave = event => {
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (!dragDepthRef.current) setDragging(false)
  }
  const onComposerDrop = event => {
    event.preventDefault()
    dragDepthRef.current = 0
    setDragging(false)
    void addFiles([...(event.dataTransfer?.files ?? [])])
  }

  const removeRefImage = index => setRefImages(prev => prev.filter((_, i) => i !== index))

  // 创作台草稿：想法 + 素材 + 风格随输入存到本机，刷新后回来还在
  const draftTimerRef = React.useRef(null)
  const saveComposerDraft = React.useCallback(async () => {
    if (!ideaInput.trim() && !refImages.length) return
    setDraftState('saving')
    setDraftError('')
    try {
      await postJson('newspic/composer-draft', {
        idea: ideaInput, styleCardId, pageCount, templateId, useBrand,
        referenceImages: refImages.map(item => item.dataUrl),
      })
      setDraftState('saved')
    } catch (err) {
      setDraftState('error')
      setDraftError(err?.message || '草稿保存失败')
    }
  }, [ideaInput, styleCardId, pageCount, templateId, useBrand, refImages])

  React.useEffect(() => {
    if (!ideaInput.trim() && !refImages.length) return undefined
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    draftTimerRef.current = setTimeout(() => { void saveComposerDraft() }, 1200)
    return () => { if (draftTimerRef.current) clearTimeout(draftTimerRef.current) }
  }, [ideaInput, refImages, styleCardId, pageCount, templateId, useBrand, saveComposerDraft])

  // @ 候选：稿面、备稿、图库、个人模板。稿面与备稿会进入生成素材；图库和模板只作引用标记。
  const mentionCandidates = React.useMemo(() => {
    if (!mention) return []
    const query = mention.query.trim().toLowerCase()
    const hit = text => !query || String(text ?? '').toLowerCase().includes(query)
    const out = []
    for (const item of articles ?? []) {
      if (item.archivedAt || !item.title || !hit(item.title)) continue
      out.push({ key: `article:${item.id}`, label: item.title, source: '稿面', kind: 'article' })
    }
    for (const note of prepNotes ?? []) {
      const label = String(note.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 24)
      if (!label || !hit(label)) continue
      out.push({ key: `prep:${note.id}`, label, source: '备稿', kind: 'prep' })
    }
    for (const item of libraryState?.items ?? []) {
      if (item.kind !== 'asset') continue
      const label = item.title || '未命名图片'
      if (!hit(label)) continue
      out.push({ key: `library:${item.key}`, label, source: '图库', kind: 'library' })
    }
    for (const item of templatesState?.templates ?? []) {
      const label = item.nameCustomized || item.name
      if (!label || !hit(label)) continue
      out.push({ key: `template:${item.id}`, label, source: '模板', kind: 'template' })
    }
    return out.slice(0, 8)
  }, [mention, articles, prepNotes, libraryState, templatesState])

  const applyMention = item => {
    if (!mention || !item) return
    const token = `@${item.label} `
    setIdeaInput(prev => `${prev.slice(0, mention.start)}${token}${prev.slice(mention.start + 1 + mention.query.length)}`)
    if (item.kind === 'template') {
      const id = String(item.key).slice('template:'.length)
      if (id) setTemplateId(id)
    }
    setMention(null)
  }

  const onIdeaChange = event => {
    const value = event.target.value
    const caret = event.target.selectionStart ?? value.length
    setIdeaInput(value)
    const before = value.slice(0, caret)
    const at = before.lastIndexOf('@')
    const query = at === -1 ? '' : before.slice(at + 1)
    setMention(at !== -1 && !/[\s\n]/.test(query) ? { start: at, query } : null)
  }

  const scrollGallery = direction => {
    const el = galleryRef.current
    if (!el) return
    el.scrollBy({ left: direction * 260, behavior: 'smooth' })
  }

  const persist = React.useCallback(async (next = draft) => {
    if (!next) return null
    setSaving(true)
    const clean = {
      ...next,
      title: String(next.title ?? '').trim().slice(0, 64) || '未命名贴图',
      content: String(next.content ?? '').slice(0, 1000),
      pages: (next.pages ?? []).slice(0, NEWSPIC_MAX_PAGES),
    }
    const res = await saveNewspicProjectRemote(clean)
    setSaving(false)
    if (res?.ok) {
      if (res.warning) toast(res.warning, true)
      setDraft(res.project ? JSON.parse(JSON.stringify(res.project)) : clean)
      await refresh()
      return res.project
    }
    return null
  }, [draft, refresh])

  const patchDraft = patch => setDraft(prev => prev ? { ...prev, ...patch } : prev)

  const patchTweaks = patch => setDraft(prev => prev
    ? { ...prev, tweaks: { ...DEFAULT_XHS_TWEAKS, ...(prev.tweaks ?? {}), ...patch } }
    : prev)

  const mutatePages = updater => setDraft(prev => prev ? { ...prev, pages: updater(prev.pages ?? []) } : prev)

  const addPage = (kind) => {
    if (!draft) return
    if (draft.pages.length >= NEWSPIC_MAX_PAGES) { toast(`每个贴图项目最多 ${NEWSPIC_MAX_PAGES} 页。`, true); return }
    const base = { id: newPageId(), kind, heading: '', badge: '', accent: '', callout: '', lines: [], html: '', pageCss: '', imageUrl: '', sourceLabel: '' }
    if (kind === 'image') Object.assign(base, newspicPageFromImage(''))
    mutatePages(pages => [...pages, base])
    setEditingIndex(draft.pages.length)
  }

  const importCurrentCards = () => {
    const runs = current?.xhsRuns ?? []
    const run = runs.find(r => r.active) ?? runs.at(-1)
    const cards = run?.payload?.cards ?? []
    if (!cards.length) { toast('当前文章还没有可导入的图卡，先在文章的「贴图」页生成。', true); return }
    if (!draft) return
    const room = NEWSPIC_MAX_PAGES - draft.pages.length
    if (room <= 0) { toast(`每个贴图项目最多 ${NEWSPIC_MAX_PAGES} 页。`, true); return }
    const imports = cards.slice(0, room).map(card => newspicPageFromCard(card))
    mutatePages(pages => [...pages, ...imports])
    // 从文章导入图卡后，该项目在展墙按「来自稿面」归类
    if (draft.origin !== 'article' && draft.pages.length === 0) patchDraft({ origin: 'article' })
    toast(`已导入 ${imports.length} 页图卡，可继续编辑或直接推送。`)
  }

  const openTemplates = async () => {
    const next = panel === 'template' ? null : 'template'
    setPanel(next)
    if (next === 'template' && !templatesState) {
      const res = await loadXhsTemplates()
      if (res) setTemplatesState(res)
    }
  }

  const applyTemplate = async (summary) => {
    if (summary.id === draft?.templateId) {
      patchDraft({ templateSnapshot: null, templateId: '', templateName: '' })
      toast('已取消套用个人模板')
      return
    }
    const res = await loadXhsTemplateDetail(summary.id)
    const template = res?.template ?? null
    if (!template?.spec) { toast('模板详情读取失败，请重试。', true); return }
    patchDraft({
      templateSnapshot: template,
      templateId: template.id,
      templateName: template.nameCustomized || template.name || '个人模板',
      deckStyle: ['tech', 'editorial', 'bold'].includes(template.spec?.deckStyle) ? template.spec.deckStyle : draft.deckStyle,
    })
    toast(`已套用模板「${template.nameCustomized || template.name}」，页面将按模板风格渲染。`)
  }

  const removePage = async (index) => {
    const ok = await confirmAction(`删除第 ${index + 1} 页？该页在公众号草稿里的素材不会删除。`, { danger: true })
    if (!ok) return
    mutatePages(pages => pages.filter((_, i) => i !== index))
    setEditingIndex(-1)
  }

  const movePage = (index, direction) => {
    mutatePages(pages => {
      const next = [...pages]
      const target = index + direction
      if (target < 0 || target >= next.length) return pages
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    if (editingIndex === index) setEditingIndex(editingIndex + direction)
  }

  const pickLibraryImage = (page, item) => {
    const url = apiUrl(item.url)
    if (page.kind === 'image') {
      mutatePages(pages => pages.map(p => p.id === page.id
        ? { ...p, imageUrl: url, html: newspicImagePageHtml(url), sourceLabel: item.title || '图库' }
        : p))
      return
    }
    // 结构化卡型：只更新配图字段，合成器按 renderImageTag 渲染截图窗口
    mutatePages(pages => pages.map(p => p.id === page.id
      ? { ...p, imageUrl: url, sourceLabel: item.title || '图库' }
      : p))
  }

  const exportPagePng = async (index) => {
    if (!draft) return
    setExporting(true)
    try {
      const opts = projectRenderBase(draft, { index, total: draft.pages.length, author })
      const { blob, extension } = await renderCardDownload(pageToRenderCard(draft.pages[index]), opts)
      const safe = String(draft.title || '贴图').replace(/[\\/:*?"<>|\r\n]+/g, '-').trim().slice(0, 50) || '贴图'
      downloadBlob(blob, `${safe}-${String(index + 1).padStart(2, '0')}.${extension}`)
    } catch (err) {
      toast(err?.message || '导出失败，请重试', true)
    } finally {
      setExporting(false)
    }
  }

  const exportAllPagesPng = async () => {
    if (!draft?.pages?.length) return
    setExporting(true)
    try {
      const safe = String(draft.title || '贴图').replace(/[\\/:*?"<>|\r\n]+/g, '-').trim().slice(0, 50) || '贴图'
      for (let i = 0; i < draft.pages.length; i++) {
        const opts = projectRenderBase(draft, { index: i, total: draft.pages.length, author })
        const { blob, extension } = await renderCardDownload(pageToRenderCard(draft.pages[i]), opts)
        downloadBlob(blob, `${safe}-${String(i + 1).padStart(2, '0')}.${extension}`)
        await new Promise(resolve => setTimeout(resolve, 300)) // 浏览器下载节流
      }
    } catch (err) {
      toast(err?.message || '批量导出失败，请重试', true)
    } finally {
      setExporting(false)
    }
  }

  const pushProject = async (sourceDraft, { forceFullRender = false } = {}) => {
    const target = sourceDraft ?? draft
    if (!target) return
    if (!target.pages?.length) { toast('先添加至少一个页面再推送。', true); return }
    if (!mpReady) {
      toast('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret')
      setState({ dialog: 'settings', settingsPage: 'mp' })
      return
    }
    if (target.pages.length > NEWSPIC_MAX_PAGES) { toast(`贴图最多 ${NEWSPIC_MAX_PAGES} 张图片。`, true); return }
    if (pushJob?.id && pushJob.status !== 'running') {
      void dismissNewspicProjectJob(target.id, pushJob.id)
    }
    const saved = await persist(target)
    if (!saved) return
    const pages = saved.pages ?? []
    const deckStyle = ['tech', 'editorial', 'bold'].includes(saved.deckStyle) ? saved.deckStyle : 'tech'
    const plan = planProjectIncrementalPush({
      pages, project: saved, mpAppId, author, deckStyle, forceFullRender,
    })
    const labels = pages.map((page, index) => projectPageLabel(page, index))
    const manifestBase = {
      projectId: saved.id,
      title: saved.title || '未命名贴图',
      content: projectContent(saved),
    }

    const finishUpload = async (cards, files = []) => {
      const manifestBytes = new TextEncoder().encode(JSON.stringify({
        ...manifestBase,
        forceNew: forceFullRender,
        warnings: [],
        cards,
      }))
      const zipBytes = createZip([{ name: 'manifest.json', data: manifestBytes }, ...files])
      const res = await startNewspicProjectDraft(new Blob([zipBytes], { type: 'application/zip' }), { accountId: mpAccountId })
      if (res?.ok) await refresh()
      return res
    }

    if (plan.textOnly) {
      setPushState(null)
      setTextOnlySubmitting(true)
      const cards = plan.items.map(item => ({
        label: labels[item.index],
        cardKey: item.cardKey,
        reuseMediaId: item.saved.mediaId,
        ...(item.saved.format ? { format: item.saved.format } : {}),
        ...(item.saved.finalBytes ? { finalBytes: item.saved.finalBytes } : {}),
        ...(item.saved.compressed ? { compressed: true } : {}),
      }))
      const res = await finishUpload(cards)
      if (!res?.ok) setTextOnlySubmitting(false)
      return
    }

    setTextOnlySubmitting(false)
    const startedAt = Date.now()
    const dirtyIndices = plan.dirtyIndices
    setPushState({
      active: true, failed: false, error: null, startedAt,
      done: 0, total: pages.length, renderTotal: dirtyIndices.length,
      reusedIndices: plan.reusedIndices, renderedIndices: [], labels,
    })
    const renderedFiles = new Map()
    let completed = 0
    const concurrency = Math.min(3, dirtyIndices.length)
    let cursor = 0
    try {
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < dirtyIndices.length) {
          const i = dirtyIndices[cursor++]
          const opts = projectRenderBase(saved, { index: i, total: pages.length, author })
          const { blob, extension } = await renderCardDownload(pageToRenderCard(pages[i]), opts)
          const data = new Uint8Array(await blob.arrayBuffer())
          completed += 1
          renderedFiles.set(i, { file: `card-${String(i + 1).padStart(2, '0')}.${extension}`, data })
          setPushState(prev => prev ? {
            ...prev, done: completed, renderedIndices: [...renderedFiles.keys()],
          } : prev)
        }
      }))
      setPushState(null)
      const cards = plan.items.map(item => {
        if (item.reused && item.saved?.mediaId) {
          return {
            label: labels[item.index],
            cardKey: item.cardKey,
            reuseMediaId: item.saved.mediaId,
            ...(item.saved.format ? { format: item.saved.format } : {}),
            ...(item.saved.finalBytes ? { finalBytes: item.saved.finalBytes } : {}),
            ...(item.saved.compressed ? { compressed: true } : {}),
          }
        }
        const rendered = renderedFiles.get(item.index)
        return { file: rendered.file, label: labels[item.index], cardKey: item.cardKey }
      })
      await finishUpload(cards, dirtyIndices.map(idx => ({ name: renderedFiles.get(idx).file, data: renderedFiles.get(idx).data })))
    } catch (err) {
      setPushState({
        active: false, failed: true, error: err?.message || '页面光栅化失败，请重试',
        startedAt, done: completed, total: pages.length, renderTotal: dirtyIndices.length,
        reusedIndices: plan.reusedIndices, renderedIndices: [...renderedFiles.keys()], labels,
      })
    }
  }

  // 复用素材在公众号侧失效（40007）时：自动全量重推一次，只此一次，避免死循环
  React.useEffect(() => {
    if (!pushJob?.id || pushJob.status !== 'failed' || !pushJob.reusedMediaExpired) return
    if (autoHealRef.current === pushJob.id) return
    autoHealRef.current = pushJob.id
    setTextOnlySubmitting(false)
    void pushProject(draft, { forceFullRender: true })
  }, [pushJob?.id, pushJob?.status, pushJob?.reusedMediaExpired, draft])

  const removeProject = async (project) => {
    const ok = await confirmAction(`删除贴图项目「${project.title}」？公众号草稿不受影响。`, { danger: true })
    if (!ok) return
    await deleteNewspicProjectRemote(project.id)
    if (activeId === project.id) { setActiveId(''); setDraft(null) }
    await refresh()
  }

  const libraryItems = (libraryState?.items ?? []).filter(item => item.kind === 'asset' && /^image\//.test(item.format ?? '')).slice(0, 60)
  const plan = draft?.pages?.length
    ? planProjectIncrementalPush({ pages: draft.pages, project: draft, mpAppId, author, deckStyle: draft.deckStyle })
    : null
  const jobRunning = pushJob?.status === 'running'
  const job = pushJob

  const wallProjects = (workspace?.projects ?? [])
    .filter(item => wallFilter === 'all'
      ? true
      : wallFilter === 'article'
        ? item.origin === 'article'
        : item.origin !== 'article')
    .filter(item => !wallQuery.trim() || item.title.includes(wallQuery.trim()))
    .sort((a, b) => wallSort === 'created'
      ? String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
      : String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))

  if (view === 'generating' && liveProject && generateJob) {
    return <NewspicGenerating key={generateJob.id} project={liveProject} job={generateJob} author={author}
      Artboard={NewspicArtboard} busy={generating} onBack={() => setView('gallery')}
      onCancel={cancelGeneration} onEditInput={() => setView('gallery')}
      onReplan={() => void generateFromIdea()}
      onOutlineFirst={() => { setView('gallery'); void previewOutline() }} />
  }

  if (view !== 'editor' || !draft) {
    return (
      <div className="np-studio np-studio-gallery">
        <header className="np-hero">
          <h2>贴图</h2>
          <p className="np-hero-sub">把任意主题自由拼页，直接排成 3:4 公众号贴图并推送到草稿箱。</p>
        </header>

        <section className="np-composer" onPaste={e => void onComposerPaste(e)}
          onDragEnter={onComposerDragEnter} onDragOver={e => e.preventDefault()}
          onDragLeave={onComposerDragLeave} onDrop={onComposerDrop}>
          {dragging ? (
            <div className="np-drop-veil" aria-hidden="true">松开添加截图或参考文档</div>
          ) : null}
          <div className="np-idea-field">
            <input className="np-idea" value={ideaInput} maxLength={6000}
              placeholder="输入一句想法、粘贴截图，或输入 @ 引用稿件与文章…"
              onChange={onIdeaChange}
              onBlur={() => setMention(null)}
              onKeyDown={e => {
                if (e.key === 'Escape') setMention(null)
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void generateFromIdea()
              }} />
            {mention && mentionCandidates.length ? (
              <div className="np-mention-menu" role="listbox" aria-label="引用素材">
                {mentionCandidates.map(item => (
                  <button key={item.key} type="button" role="option" aria-selected={false}
                    className={`np-mention-item is-${item.kind}`} onMouseDown={e => { e.preventDefault(); applyMention(item) }}>
                    <b>{item.label}</b>
                    <span>{item.source}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="np-idea-samples">
            <span className="np-idea-samples-label">✨ 试试示例</span>
            {NP_IDEA_SAMPLES.map(sample => (
              <button key={sample} type="button" className="np-idea-sample"
                onClick={() => setIdeaInput(sample)}>{sample}</button>
            ))}
          </div>
          {refImages.length ? (
            <div className="np-ref-strip" aria-label="已添加素材">
              {refImages.map((item, index) => (
                <span key={`${index}-${item.dataUrl.slice(-12)}`} className="np-ref-chip">
                  <img src={item.dataUrl} alt={item.name || `素材 ${index + 1}`} />
                  <span className="np-ref-copy">
                    <b>{item.name || `素材 ${index + 1}`}</b>
                    <em>{item.role}</em>
                  </span>
                  <button type="button" className="np-ref-remove" title="移除素材"
                    onClick={() => removeRefImage(index)}>×</button>
                </span>
              ))}
              <span className="np-ref-hint">AI 将模仿这些截图的版式风格</span>
            </div>
          ) : null}
          <div className="np-style-gallery">
            <div className="np-style-gallery-head">
              <b>视觉风格</b>
              <span className="np-muted">AI 按想法匹配套件版式与纸色，进入编辑后可细调</span>
            </div>
            <div className="np-style-gallery-strip">
              {galleryScrolled ? null : null}
              <button type="button" className="np-gallery-arrow is-left" aria-label="向左翻页"
                onClick={() => scrollGallery(-1)}>‹</button>
              <div className="np-style-cards" ref={galleryRef}
                onScroll={e => setGalleryScrolled(e.currentTarget.scrollLeft > 4)}>
                {NP_STYLE_CARDS.map(card => (
                  <StyleGalleryCard key={card.id} card={card} active={styleCardId === card.id}
                    onSelect={id => setStyleCardId(id)} />
                ))}
              </div>
              <button type="button" className="np-gallery-arrow is-right" aria-label="向右翻页"
                onClick={() => scrollGallery(1)}>›</button>
            </div>
          </div>
          <div className="np-composer-ops">
            <div className="np-composer-meta-group">
              <div className="np-page-count" role="radiogroup" aria-label="页数">
                {NP_PAGE_COUNT_OPTIONS.map(item => (
                  <button key={String(item.id)} type="button" role="radio" aria-checked={pageCount === item.id}
                    className={`np-count-pill${pageCount === item.id ? ' is-on' : ''}`}
                    onClick={() => setPageCount(item.id)}>{item.label}</button>
                ))}
              </div>
              <label className="ws-btn np-attach" title="上传截图或 md / txt / pdf / docx 资料">
                添加素材
                <input type="file" multiple hidden accept="image/*,.md,.markdown,.txt,.pdf,.docx"
                  onChange={e => { const files = [...e.target.files]; e.target.value = ''; void addFiles(files) }} />
              </label>
              <label className="np-inline-select" title="套用个人模板，优先于视觉风格">
                <span className="np-inline-label">模板</span>
                <select value={templateId} onChange={e => setTemplateId(e.target.value)} aria-label="选择个人模板">
                  <option value="">不用模板</option>
                  {(templatesState?.templates ?? []).map(item => (
                    <option key={item.id} value={item.id}>{item.nameCustomized || item.name || item.id}</option>
                  ))}
                </select>
              </label>
              <label className="np-inline-select" title="末页是否署当前品牌名">
                <span className="np-inline-label">品牌</span>
                <select value={useBrand ? 'on' : 'off'} onChange={e => setUseBrand(e.target.value === 'on')} aria-label="末页署名">
                  <option value="on">{author ? `署名 @${author}` : '署名当前品牌'}</option>
                  <option value="off">不署名</option>
                </select>
              </label>
              <span className="np-composer-meta">3:4 · 1080×1440</span>
              {draftState === 'saving' ? <span className="np-save-status">保存中…</span> : null}
              {draftState === 'saved' ? <span className="np-save-status is-saved">已存草稿</span> : null}
              {draftState === 'error' ? (
                <span className="np-save-status is-error">{draftError}
                  <button type="button" className="np-save-retry" onClick={() => void saveComposerDraft()}>重试</button>
                </span>
              ) : null}
            </div>
            <div className="np-composer-actions">
              <button type="button" className="ws-btn" onClick={importCurrentCards}
                disabled={!current?.xhsRuns?.length} title="把当前文章的图卡追加为新页面">导入稿面图卡</button>
              <button type="button" className="ws-btn np-outline-btn" disabled={generating || outlineState?.loading || !ideaInput.trim()}
                onClick={() => void previewOutline()}
                title="先看 AI 策划的每页大纲，确认后再生成">
                {outlineState?.loading ? '大纲生成中…' : '先看大纲'}
              </button>
              <button type="button" className="ws-btn is-primary np-go" disabled={generating} onClick={() => void generateFromIdea()}>
                {generating ? '生成中…' : '直接生成 →'}
              </button>
            </div>
          </div>

          {outlineState?.data ? (
            <div className="np-outline-layer" role="dialog" aria-label="页面大纲确认" onClick={() => setOutlineState(null)}>
              <div className="np-outline-card" onClick={e => e.stopPropagation()}>
                <div className="np-outline-head">
                  <b>页面大纲 · {outlineState.data.pages.length} 页</b>
                  <button type="button" className="ws-btn" onClick={() => setOutlineState(null)}>关闭</button>
                </div>
                <p className="np-outline-title">标题：{outlineState.data.title || '（未定）'}</p>
                <ol className="np-outline-list">
                  {outlineState.data.pages.map((page, index) => (
                    <li key={index} className="np-outline-item">
                      <span className="np-outline-kind">{NEWSPIC_TEMPLATE_KINDS.find(item => item.kind === page.kind)?.label ?? page.kind}</span>
                      <b>{page.heading || '（未命名）'}</b>
                      {page.badge ? <span className="np-outline-badge">{page.badge}</span> : null}
                      {page.lines?.length ? <span className="np-outline-lines">{page.lines.join(' / ')}</span> : null}
                    </li>
                  ))}
                </ol>
                <div className="np-outline-ops">
                  <button type="button" className="ws-btn" onClick={() => setOutlineState(null)}>重新想</button>
                  <button type="button" className="ws-btn is-primary" disabled={generating}
                    onClick={() => void generateFromIdea({ outline: { ...outlineState.data, confirmed: true } })}>
                    {generating ? '生成中…' : '按这套大纲生成 →'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        <section className="np-wall">
          <div className="np-wall-head">
            <h3>作品展墙 <i className="np-wall-count">{workspace?.projects?.length ?? 0}</i></h3>
            <div className="np-wall-filters" role="group" aria-label="作品过滤">
              {[['all', '全部'], ['independent', '独立创作'], ['article', '来自稿面']].map(([id, label]) => (
                <button key={id} type="button" className={`np-wall-tab${wallFilter === id ? ' is-on' : ''}`}
                  onClick={() => setWallFilter(id)}>{label}</button>
              ))}
            </div>
            <input className="np-wall-search" value={wallQuery} placeholder="搜索标题或来源"
              onChange={e => setWallQuery(e.target.value)} />
            <div className="np-wall-filters">
              {[['updated', '最近编辑'], ['created', '创建时间']].map(([id, label]) => (
                <button key={id} type="button" className={`np-wall-tab${wallSort === id ? ' is-on' : ''}`}
                  onClick={() => setWallSort(id)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="np-wall-grid">
            {wallProjects.map(project => {
              const detail = workspace?.detail?.[project.id]
              const coverPage = detail?.pages?.[0]
              const task = workspace.jobs?.[project.id]
              const drawing = task?.kind === 'generate' && task.status === 'running'
              return (
                <div key={project.id} className="np-wall-card" onClick={() => selectProject(project)} role="button" tabIndex={0}
                  onKeyDown={e => { if (e.key === 'Enter') selectProject(project) }}>
                  <div className="np-wall-cover">
                    {drawing ? <div className="np-wall-cover-empty">{task.pagesTotal ? `绘制中 ${task.pagesDone}/${task.pagesTotal}` : '策划中…'}</div> : coverPage
                      ? <PageThumb page={coverPage} options={projectRenderBase(detail, { index: 0, total: detail.pages.length, author })} onClick={() => selectProject(project)} />
                      : <div className="np-wall-cover-empty">空项目</div>}
                  </div>
                  <div className="np-wall-meta">
                    <b className="np-wall-title">{project.title}</b>
                    <span className="np-wall-sub">
                      {project.pageCount} 页 · {project.origin === 'article' ? '来自稿面' : '独立创作'} · {project.pushedAt ? '已推送' : '草稿'}
                      {job?.status === 'running' && project.id === activeId ? ' · 推送中' : ''}
                    </span>
                  </div>
                  <button type="button" className="np-wall-delete" disabled={drawing} title="删除项目"
                    onClick={e => { e.stopPropagation(); void removeProject(project) }}>×</button>
                </div>
              )
            })}
            {!wallProjects.length ? (
              <div className="np-wall-empty">
                <b>还没有贴图作品</b>
                <p>在上方创作台输入一句想法，选择视觉风格即可开始。</p>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="np-studio np-studio-editor">
      <div className="np-editor-topbar">
        <button type="button" className="ws-btn" onClick={() => { setView('gallery'); void refresh() }}>← 返回展墙</button>
        <b className="np-editor-name">{draft.title || '未命名贴图'}</b>
        <span className="np-muted">{draft.pages.length} 页 · 3:4 · 1080×1440</span>
      </div>
      <section className="np-main">
          <div className="np-toolbar">
            <input className="np-title" value={draft.title} maxLength={64} placeholder="贴图标题"
              onChange={e => patchDraft({ title: e.target.value })} />
            <select value={draft.deckStyle} onChange={e => patchDraft({ deckStyle: e.target.value })} aria-label="页面风格">
              {DECK_STYLE_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <button type="button" className="ws-btn" onClick={importCurrentCards}
              disabled={!current?.xhsRuns?.length} title="把当前文章的图卡追加为新页面">导入文章图卡</button>
            <button type="button" className="ws-btn" disabled={saving} onClick={() => void persist()}>
              {saving ? '保存中…' : '保存'}
            </button>
            <MpAccountPicker compact />
            <button type="button" className={`ws-btn${panel === 'style' ? ' is-on' : ''}`} onClick={() => setPanel(panel === 'style' ? null : 'style')}
              title="主题色与页面细调">样式</button>
            <button type="button" className={`ws-btn${panel === 'template' ? ' is-on' : ''}`} onClick={() => void openTemplates()}
              title="套用个人模板">{draft.templateName ? `模板·${draft.templateName}` : '套模板'}</button>
            <button type="button" className="ws-btn" disabled={exporting || !draft.pages.length} onClick={() => void exportAllPagesPng()}
              title="把每一页导出为 PNG 图片">批量导出</button>
            <button type="button" className="ws-btn is-primary" disabled={saving || jobRunning || !draft.pages.length}
              onClick={() => void pushProject()}>
              {jobRunning ? '推送中…' : draft.push?.mediaId && (!mpAppId || draft.push.appId === mpAppId) ? '更新贴图' : '推送贴图'}
            </button>
          </div>

          {panel === 'style' ? (
            <div className="np-style-panel">
              <div className="np-palette-row">
                <span className="np-palette-label">主题色</span>
                {NEWSPIC_PALETTES.map(item => (
                  <button key={item.id} type="button"
                    className={`np-palette-dot${(draft.paletteId ?? 'orange') === item.id ? ' is-on' : ''}`}
                    style={{ background: item.main }} title={item.label}
                    onClick={() => patchDraft({ paletteId: item.id })} />
                ))}
              </div>
              <details className="np-tune">
                <summary>页面细调</summary>
                <div className="np-tune-rows">
                  <div className="np-tune-row"><span>色板</span>
                    <div className="np-tune-opts">
                      {XHS_STYLE_PRESETS.map(p => (
                        <button key={p.id} type="button" className={`np-tune-chip${(draft.tweaks?.preset ?? '') === p.id ? ' is-on' : ''}`}
                          onClick={() => patchTweaks({ preset: p.id })}>{p.label}</button>
                      ))}
                    </div>
                  </div>
                  <div className="np-tune-row"><span>强调色</span>
                    <div className="np-tune-opts">
                      <input type="color" value={draft.tweaks?.accent || '#C9643E'} onChange={e => patchTweaks({ accent: e.target.value })} />
                      {ACCENT_SWATCHES.map(hex => (
                        <button key={hex} type="button" className={`np-tune-dot${(draft.tweaks?.accent ?? '').toUpperCase() === hex ? ' is-on' : ''}`}
                          style={{ background: hex }} onClick={() => patchTweaks({ accent: hex })} />
                      ))}
                    </div>
                  </div>
                  <div className="np-tune-row"><span>底色</span>
                    <div className="np-tune-opts">
                      {SURFACE_OPTIONS.map(item => (
                        <button key={item.hex} type="button" className={`np-tune-chip${(draft.tweaks?.surface ?? '').toUpperCase() === item.hex ? ' is-on' : ''}`}
                          onClick={() => patchTweaks({ surface: item.hex })}>{item.label}</button>
                      ))}
                    </div>
                  </div>
                  <div className="np-tune-row"><span>字号</span>
                    <input type="range" min="0.85" max="1.2" step="0.05" value={draft.tweaks?.scale ?? 1}
                      onChange={e => patchTweaks({ scale: Number(e.target.value) })} />
                  </div>
                  <div className="np-tune-row"><span>疏密</span>
                    <input type="range" min="0.8" max="1.15" step="0.05" value={draft.tweaks?.density ?? 1}
                      onChange={e => patchTweaks({ density: Number(e.target.value) })} />
                  </div>
                  <div className="np-tune-row"><span>圆角</span>
                    <input type="range" min="0" max="32" step="2" value={draft.tweaks?.radius ?? 20}
                      onChange={e => patchTweaks({ radius: Number(e.target.value) })} />
                  </div>
                  <div className="np-tune-row"><span>字体</span>
                    <select value={draft.tweaks?.font ?? 'noto'} onChange={e => patchTweaks({ font: e.target.value })}>
                      {Object.keys(FONT_FAMILIES).map(id => <option key={id} value={id}>{id}</option>)}
                    </select>
                  </div>
                  <div className="np-tune-row"><span>装饰</span>
                    <select value={draft.tweaks?.decor ?? 'auto'} onChange={e => patchTweaks({ decor: e.target.value })}>
                      {XHS_DECOR_PRESETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                    <select value={draft.tweaks?.decorScope ?? 'smart'} onChange={e => patchTweaks({ decorScope: e.target.value })}>
                      {XHS_DECOR_SCOPES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </div>
                  <div className="np-tune-row"><span />
                    <button type="button" className="ws-btn" onClick={() => patchDraft({ tweaks: null })}>恢复默认</button>
                  </div>
                </div>
              </details>
            </div>
          ) : null}

          {panel === 'template' ? (
            <div className="np-template-panel">
              {templatesState?.templates?.length
                ? templatesState.templates.map(item => (
                  <button key={item.id} type="button"
                    className={`np-template-item${draft.templateId === item.id ? ' is-on' : ''}`}
                    onClick={() => void applyTemplate(item)}>
                    <b>{item.nameCustomized || item.name}</b>
                    <span>{item.deckStyle ?? ''} · 模板快照 v{item.revision ?? 1}</span>
                  </button>
                ))
                : <p className="np-muted">还没有个人模板。在文章「贴图」页把满意的图卡收藏为模板后，可在这里一键套用。</p>}
            </div>
          ) : null}

          <label className="np-field np-content-field"><span>贴图文案（发布时随图片一起进入草稿）</span>
            <textarea rows={3} value={draft.body ?? ''} maxLength={2000} onChange={e => patchDraft({ body: e.target.value })}
              placeholder="正文文案，支持 Markdown" />
          </label>
          <label className="np-field np-content-field"><span>话题标签（自动转公众号话题链接）</span>
            <input value={(draft.tags ?? []).join(' ')} placeholder="如：效率工具 AI，空格或逗号分隔"
              onChange={e => patchDraft({ tags: e.target.value.split(/[\s,，、#]+/).map(t => t.trim()).filter(Boolean).slice(0, 20) })} />
          </label>

          <div className="np-add-row">
            {NEWSPIC_TEMPLATE_KINDS.map(item => (
              <button key={item.kind} type="button" className="ws-btn" disabled={draft.pages.length >= NEWSPIC_MAX_PAGES}
                title={item.hint} onClick={() => addPage(item.kind)}>+ {item.label}</button>
            ))}
            {plan ? (
              <span className="np-plan-summary">
                {plan.reuseCount ? `可复用 ${plan.reuseCount} 页 · ` : ''}{plan.renderCount ? `需重绘 ${plan.renderCount} 页` : plan.reuseCount ? '零重绘' : ''}
              </span>
            ) : null}
          </div>


          {generateJob?.status === 'failed' ? (
            <div className="np-push-error" role="alert">AI 生成失败：{generateJob.error ?? '未知错误'}</div>
          ) : null}

          {pushState?.active ? (
            <div className="np-push-progress" role="status">
              正在光栅化页面 {pushState.done}/{pushState.renderTotal}
              {pushState.reusedIndices?.length ? `（复用 ${pushState.reusedIndices.length} 页素材）` : ''}…
            </div>
          ) : null}
          {pushState?.failed ? <div className="np-push-error" role="alert">{pushState.error}</div> : null}
          {textOnlySubmitting || jobRunning ? (
            <div className="np-push-progress" role="status">
              {jobRunning ? `正在推送公众号草稿：${job?.stage ?? '处理中'}（${job?.images?.filter(i => i.status === 'done')?.length ?? 0}/${job?.images?.length ?? draft.pages.length} 张完成）` : '正在提交更新…'}
            </div>
          ) : null}
          {job?.status === 'failed' && !job.reusedMediaExpired ? (
            <div className="np-push-error" role="alert">推送失败：{job.error ?? '未知错误'}</div>
          ) : null}
          {job?.status === 'succeeded' ? (
            <div className="np-push-ok" role="status">
              草稿已{job.updated ? '更新' : '创建'}（{job.mediaId}），请到公众号后台查看。
            </div>
          ) : null}

          <div className="np-pages">
            {draft.pages.map((page, index) => {
              const item = plan?.items?.[index]
              const status = item?.reused ? 'reused' : item ? 'dirty' : ''
              return (
                <div key={page.id} className="np-page-unit">
                  <PageThumb page={page} options={{ ...optionsFor(index), index, total: draft.pages.length }}
                    onClick={() => setEditingIndex(index)} status={status} />
                  <div className="np-page-ops">
                    <button type="button" className="ws-btn" onClick={() => setPreviewIndex(index)} aria-label="大图预览" title="大图预览">⤢</button>
                    <button type="button" className="ws-btn" disabled={exporting} onClick={() => void exportPagePng(index)} aria-label="导出 PNG" title="导出 PNG">⇩</button>
                    <button type="button" className="ws-btn" disabled={index === 0} onClick={() => movePage(index, -1)} aria-label="上移">↑</button>
                    <button type="button" className="ws-btn" disabled={index === draft.pages.length - 1} onClick={() => movePage(index, 1)} aria-label="下移">↓</button>
                    <button type="button" className="ws-btn ws-delete-block" onClick={() => void removePage(index)} aria-label="删除">×</button>
                  </div>
                </div>
              )
            })}
            {!draft.pages.length ? <p className="np-muted">从上方「+ 页面类型」添加第一页，或点「导入文章图卡」。</p> : null}
          </div>

          {editingIndex >= 0 && draft.pages[editingIndex] ? (
            <PageEditor page={draft.pages[editingIndex]} index={editingIndex}
              onChange={next => mutatePages(pages => pages.map((p, i) => i === editingIndex ? next : p))}
              onClose={() => setEditingIndex(-1)}
              libraryItems={libraryItems}
              onPickImage={item => pickLibraryImage(draft.pages[editingIndex], item)} />
          ) : null}

          {previewIndex >= 0 && draft.pages[previewIndex] ? (
            <div className="np-lightbox" role="dialog" aria-label="页面大图预览" onClick={() => setPreviewIndex(-1)}>
              <div className="np-lightbox-body" onClick={e => e.stopPropagation()}>
                <div className="np-lightbox-art" style={{ width: Math.round(1080 * 0.5), height: Math.round(1440 * 0.5) }}>
                  <div style={{ transform: 'scale(0.5)', transformOrigin: 'top left', width: 1080, height: 1440 }}>
                    <NewspicArtboard page={draft.pages[previewIndex]} options={{ ...optionsFor(previewIndex), index: previewIndex, total: draft.pages.length }} />
                  </div>
                </div>
                <div className="np-lightbar">
                  <span>{projectPageLabel(draft.pages[previewIndex], previewIndex)}</span>
                  <button type="button" className="ws-btn" disabled={exporting} onClick={() => void exportPagePng(previewIndex)}>导出 PNG</button>
                  <button type="button" className="ws-btn" onClick={() => setPreviewIndex(previewIndex > 0 ? previewIndex - 1 : draft.pages.length - 1)}>上一页</button>
                  <button type="button" className="ws-btn" onClick={() => setPreviewIndex(previewIndex < draft.pages.length - 1 ? previewIndex + 1 : 0)}>下一页</button>
                  <button type="button" className="ws-btn" onClick={() => setPreviewIndex(-1)}>关闭</button>
                </div>
              </div>
            </div>
          ) : null}
        </section>
    </div>
  )
}

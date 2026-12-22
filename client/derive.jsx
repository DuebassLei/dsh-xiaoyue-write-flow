import { XHS_DESIGN_STYLE_OPTIONS, resolveXhsLayoutStyle } from '../src/xhs-style-kits.js'
import { styleChoiceFromGenerate } from './newspic-home-model.js'
import { StyleTemplateThumbnail } from './xhs-style-thumbs.jsx'
import { MpAccountPicker, useMpAccounts } from './mp-account-picker.jsx'
import { XhsProofPanel } from './xhs-proof-panel.jsx'
import { applyDeckMatches } from './xhs-deck-style.js'
import { readXhsProofPage } from './xhs-free-layout.js'
import { auditXhsDeck, qualityPrompt, groupXhsWarnings } from './xhs-quality.js'
import { balanceXhsArtboard } from './xhs-card-balance.js'
import { DraftPushLedger, useDraftElapsedClock } from './draft-push-ledger.jsx'
import { WorkScheduleButton } from './newspic-schedule.jsx'
import { resolveDraftPushView } from './draft-push-model.js'
import { fitGrid, fitPreview, newspicActionLabel, planNewspicIncrementalPush, workRunNewspicReceipt } from './xhs-editor-model.js'
import React from 'react'
import { compressReferenceImageFile, extractClipboardImageFiles, loadBrowserImage } from './image-input.js'
import { apiUrl, getHostKind, resolveHtmlAssetUrls, wechatImageFetchUrl } from './runtime.js'
import { protectWechatImages } from './image-referrer.js'
import { isWechatImageUrl } from '../src/wechat-image-url.js'
import { animateValues, SlidingTabs, useDirection, usePresence, usePresenceValue } from './motion.jsx'
import {
  DERIVE_LIMITS,
  XHS_CARD_KINDS,
  XHS_DECK_STYLES,
  cardContentVersion,
  charCount,
  measureXhsPromptPaste,
  threadClipboardText,
  weightedLength,
  xhsClipboardText,
  xhsNewspicContent,
} from '../src/derive-shared.js'
import {
  buildMarkdownRefreshKey,
  canExportMarkdown,
  deriveDraftKey,
  hasUnsavedPlatformDraft,
  hasUnsavedXhsCardDraft,
  recordVersion,
  resolveComparedXhsRuns,
  resolveThreadEditorState,
  resolveXhsEditorState,
  shouldConfirmDeriveAction,
  summarizeCardPreviews,
  xhsCardDraftSignature,
} from './derive-draft-model.js'
import {
  act,
  clearDeriveDraft,
  collectXhsPersonalTemplate,
  copyText,
  deleteDerivative,
  deleteXhsPersonalTemplate,
  deleteNewspicRunAction,
  deleteXhsRun,
  dismissWechatNewspicDraft,
  dismissXhsError,
  downloadBlob,
  generateDerivative,
  getState,
  importLibraryImageAction,
  takePendingNewspicImage,
  loadNewspicWorks,
  loadPortableMarkdown,
  loadXhsTemplateDetail,
  loadXhsTemplates,
  redesignXhsCard,
  renameXhsPersonalTemplate,
  renderNewspicWorkAction,
  adoptNewspicOutlineFromRunAction,
  openNewspicWork,
  saveDerivative,
  saveNewspicRunAction,
  selectNewspicRunAction,
  selectXhsRun,
  setDeriveDraft,
  setState,
  setXhsTemplateCaptureState,
  startWechatNewspicDraft,
  toast,
  uploadNewspicAssetAction,
  useStudio,
  visibleXhsError,
} from './state.js'
import { renderCardDownload } from './xhs-card-render.js'
import { XHS_DECOR_PRESETS, XHS_DECOR_SCOPES, renderCardAmbientDecor } from './xhs-card-decor.js'
import {
  DEFAULT_XHS_TWEAKS,
  FONT_FAMILIES,
  XHS_STYLE_PRESETS,
  applyXhsPresetSwitch,
  buildCardStyleText,
  buildXhsRenderOptions,
  ensureCardHtml,
  resolveArtboardClassName,
  resolveXhsThemeVars,
  synthesizeCardHtml,
  themeVarsToCssText,
} from './xhs-card-html.js'
import { freezeXhsTemplateCapture } from './xhs-template-capture.js'
import { XhsTemplateCollectBanner, XhsTemplateCollectButton } from './xhs-template-actions.jsx'
import {
  buildStyleInputKey,
  hasPersonalTemplateSource,
  locatePersonalTemplateSource,
  XhsPersonalTemplateLibrary,
} from './xhs-template-library.jsx'
import {
  annotateArtboardDom,
  applyDomImageFraming,
  applyElementMutation,
  buildLayerTree,
  readDomImageFraming,
  readElementInspectorState,
  serializeArtboardHtml,
} from './xhs-dom-inspector.js'
import {
  CROP_ASPECT_PRESETS,
  DEFAULT_CROP_RECT,
  cropRectToPixels,
  fitCropToAspect,
  moveCropRect,
  resizeCropRect,
} from './xhs-image-crop.js'
import { createZip } from '../src/zip.js'
import { isImagePage } from '../src/newspic-model.js'
import {
  canEditPages, insertAiPage, insertImagePage, lastPageHidesBrand, liveStaleIds, moveRunPage, newPageId,
  pageAssetChoices, placeholderState, removeRunPage, replaceWithImagePage, restoreReplacedPage, versionGenerating,
} from './newspic-page-ops.js'
import { LibraryPicker } from './library-picker.jsx'
import { EditableWorkTitle } from './newspic-title.jsx'
import { XhsMovedNotice } from './xhs-moved-notice.jsx'
import { pageFitLabel } from './library-model.js'
import { NewspicAiPageDialog, NewspicPageStrip, NewspicPageThumb } from './newspic-page-strip.jsx'

const SUB_TABS = [
  { id: 'markdown', label: 'Markdown' },
  { id: 'thread', label: '串推' },
  { id: 'xhs', label: '小红书' },
  { id: 'article', label: '资讯平台' },
]

const MD_TARGETS = [
  { id: 'blog', label: '博客 / Obsidian' },
  { id: 'zhihu', label: '知乎' },
  { id: 'juejin', label: '掘金' },
]

const THREAD_VARIANTS = [
  { id: 'jike', label: '即刻' },
  { id: 'x', label: 'X' },
]

const CARD_KIND_LABELS = {
  cover: '封面',
  compare: '对比',
  steps: '流程',
  metrics: '数据',
  grid: '矩阵',
  list: '清单',
  quote: '金句',
  end: '尾页',
}

const CARD_LINE_HINTS = {
  cover: '支持用 | 分隔副标题，例如：核心亮点 | 一句话说明',
  compare: '支持用 | 分隔对比项与说明，例如：以前手调 | 耗时半小时以上',
  steps: '支持用 | 分隔步骤名与说明，例如：锁定样式表 | 确定主色与字号',
  metrics: '支持用 2 个 | 分隔数字、指标名与说明，例如：30s | 导出耗时 | 缩短 90%',
  grid: '支持用 | 分隔卡片小标题与详情，例如：主题隔离 | 切换配色不改内容',
  list: '支持用 | 分隔加粗关键词与正文，例如：先定主题 | 再导正文与代码块',
  quote: '提炼有力的核心金句，每行不宜过长',
  end: '支持用 | 分隔指令名称与提示，例如：即刻收藏 | 下次写稿直接套用',
}

const DECK_STYLE_OPTIONS = [
  { id: 'tech', label: '冷白科技风' },
  { id: 'editorial', label: '杂志几何风' },
  { id: 'bold', label: '撞色海报风' },
]

async function compressImageFileToDataUrl(file) {
  if (!file) return ''
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('图片文件超过 4MB，请换一张小一点的截图')
  }
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
  const img = await loadBrowserImage(rawUrl)
  if (
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(rawUrl)
    && rawUrl.length <= 750_000
    && img.width <= 1080
    && img.height <= 1440
  ) {
    return rawUrl
  }
  const scale = Math.min(1, 960 / Math.max(1, img.width), 1280 / Math.max(1, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持画布压缩')
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  for (const quality of [0.86, 0.72, 0.56]) {
    const out = canvas.toDataURL('image/jpeg', quality)
    if (out.length <= 920_000) return out
  }
  throw new Error('图片压缩后仍过大，请裁剪后重试')
}

const DEFAULT_PALETTE = {
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

function safeFileBase(title) {
  return String(title || '未命名').replace(/[\\/:*?"<>|\r\n]+/g, '-').trim().slice(0, 60) || '未命名'
}

function formatXhsRunTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mo}-${dd} ${hh}:${mm}`
}

const ARTICLE_TARGET_OPTIONS = [
  { id: 'toutiao', label: '头条号' },
  { id: 'baijiahao', label: '百家号' },
]

function ArticlePanel({ article, pending, onGenerate, onDelete }) {
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const record = article.derivatives?.find(item => item.platform === 'article') ?? null
  const draftEntry = deriveDrafts[deriveDraftKey(article.id, 'article')] ?? null
  const payload = record?.payload ?? draftEntry?.payload ?? null

  const [target, setTarget] = React.useState(record?.target ?? 'toutiao')
  const versionKey = `${article.id}:${recordVersion(record)}`
  React.useEffect(() => {
    setTarget(record?.target ?? 'toutiao')
  }, [versionKey])

  const [draft, setDraft] = React.useState(payload)
  React.useEffect(() => { setDraft(payload) }, [versionKey])

  const busy = pending === 'derive/article' || pending === 'derive/update' || pending === 'derive/delete'
  const archived = Boolean(article.archivedAt)
  const limits = DERIVE_LIMITS.article
  const label = ARTICLE_TARGET_OPTIONS.find(item => item.id === target)?.label ?? '头条号'

  const writeDraft = patch => {
    setDraft(prev => {
      const next = { ...(prev ?? { title: '', summary: '', body: '', tags: [] }), ...patch }
      setDeriveDraft(article.id, 'article', { baseVersion: recordVersion(record), target, payload: next })
      return next
    })
  }

  const current = draft ?? { title: '', summary: '', body: '', tags: [] }
  const dirty = Boolean(draft) && JSON.stringify(draft) !== JSON.stringify(payload)
  const baseChanged = Boolean(draftEntry && draftEntry.baseVersion !== recordVersion(record))
  const tags = Array.isArray(current.tags) ? current.tags : []

  const updateTag = (index, value) => {
    const next = tags.map((item, i) => (i === index ? value : item))
    writeDraft({ tags: next })
  }

  const handleSave = async () => {
    const ok = await saveDerivative({ id: article.id, platform: 'article', payload: current })
    if (ok) toast('已保存资讯平台稿修改')
  }

  const copyAll = () => {
    const text = [current.title, '', current.summary, '', current.body, '', tags.map(tag => `#${tag}`).join(' ')].filter(Boolean).join('\n')
    copyText(text, `已复制${label}图文`)
  }

  return (
    <section className="ws-derive-section" aria-label="资讯平台派生">
      <div className="ws-derive-bar">
        <span className="ws-derive-choice-row">
          <div className="ws-derive-choice" role="radiogroup" aria-label="资讯平台">
            {ARTICLE_TARGET_OPTIONS.map(item => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={target === item.id}
                disabled={busy}
                onClick={() => setTarget(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="ws-derive-note">{`标题不超过 ${limits.title} 字，摘要 ${limits.summary[0]}–${limits.summary[1]} 字，标签 ${limits.tags[0]}–${limits.tags[1]} 个`}</span>
        </span>
        {record ? (
          <span className="ws-derive-actions">
            <button type="button" className="ws-btn" disabled={busy || !current.title} onClick={copyAll}>复制全文</button>
            {dirty ? (
              <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'article')}>放弃修改</button>
            ) : null}
            <button type="button" className="ws-btn" disabled={busy || archived || !dirty} onClick={handleSave}>保存修改</button>
            <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('article', null, { dirty, record, target })}>
              {pending === 'derive/article' ? '正在生成…' : target !== record.target ? `按 ${label} 生成` : '重新生成'}
            </button>
            <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onDelete('article', { dirty, record })}>删除</button>
          </span>
        ) : null}
      </div>

      {archived ? <div className="ws-banner is-error"><span>归档稿件不能生成或修改派生，请先恢复。</span></div> : null}

      {dirty && baseChanged ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>后台版本已更新，当前保留着你的未保存草稿。你可以保存覆盖，或放弃本地修改。</span>
          <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'article')}>放弃本地修改</button>
        </div>
      ) : null}

      {record?.stale ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>母稿已修改，这份资讯平台稿可能已过期。</span>
          <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onGenerate('article', null, { dirty, record, target })}>按最新母稿重新生成</button>
        </div>
      ) : null}

      {record?.warnings?.length ? (
        <div className="ws-derive-warnings" role="status">
          <strong>✓ 已生成成功 · 质量与事实提醒（可选微调）</strong>
          <ul>{record.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </div>
      ) : null}

      {!record ? (
        <div className="ws-derive-empty">
          <h2>把这篇压成一条{label}图文</h2>
          <p>{`生成短标题、摘要、正文和 ${limits.tags[0]}–${limits.tags[1]} 个话题标签，读者在信息流里划过时先看标题和摘要。`}</p>
          <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('article', null, { dirty: false, record: null, target })}>
            {pending === 'derive/article' ? '正在生成…' : '生成资讯平台稿'}
          </button>
          <span className="ws-derive-note">大约 20 到 60 秒</span>
        </div>
      ) : (
        <div className="ws-derive-article">
          <label className="ws-derive-field">
            <span>标题<span className={`ws-derive-count ${charCount(current.title) > limits.title ? 'is-over' : ''}`}>{charCount(current.title)} / {limits.title}</span></span>
            <input value={current.title} aria-label="标题" onChange={event => writeDraft({ title: event.target.value })} />
          </label>
          <label className="ws-derive-field">
            <span>摘要<span className={`ws-derive-count ${charCount(current.summary) > limits.summary[1] ? 'is-over' : ''}`}>{charCount(current.summary)} / {limits.summary[1]}</span></span>
            <textarea rows={2} value={current.summary} aria-label="摘要" onChange={event => writeDraft({ summary: event.target.value })} />
          </label>
          <label className="ws-derive-field">
            <span>正文<span className={`ws-derive-count ${charCount(current.body) > limits.body[1] ? 'is-over' : ''}`}>{charCount(current.body)} / {limits.body[1]}</span></span>
            <textarea rows={16} value={current.body} aria-label="正文" onChange={event => writeDraft({ body: event.target.value })} />
          </label>
          <div className="ws-derive-field">
            <span>话题标签</span>
            <div className="ws-derive-tags">
              {tags.map((tag, index) => (
                <span className="ws-derive-tag" key={index}>
                  <span className={`ws-derive-count ${charCount(tag) > limits.tagChars ? 'is-over' : ''}`}>{tag}</span>
                  <button type="button" className="ws-link" onClick={() => updateTag(index, prompt('修改标签', tag) ?? tag)}>改</button>
                  <button type="button" className="ws-link" onClick={() => writeDraft({ tags: tags.filter((_, i) => i !== index) })}>删</button>
                </span>
              ))}
              {tags.length < limits.tags[1] ? (
                <button type="button" className="ws-link" onClick={() => writeDraft({ tags: [...tags, ''] })}>+ 加一个</button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}


function MarkdownPanel({ article }) {
  const settingsFixedLines = useStudio(s => s.settings?.fixedLines)
  const stateFixedLines = useStudio(s => s.data?.fixedLines)
  const fixedLines = settingsFixedLines ?? stateFixedLines ?? []

  const [target, setTarget] = React.useState('blog')
  const [result, setResult] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [retryNonce, setRetryNonce] = React.useState(0)

  const refreshKey = React.useMemo(
    () => buildMarkdownRefreshKey({ article, target, fixedLines }),
    [article, target, fixedLines],
  )

  React.useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setResult(null)
    loadPortableMarkdown(article.id, target, controller.signal)
      .then(res => {
        if (cancelled) return
        setResult(res)
        setLoading(false)
      })
      .catch(err => {
        if (cancelled || err.name === 'AbortError') return
        setResult(null)
        setError(err.message || '导出 Markdown 失败')
        setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [article.id, target, refreshKey, retryNonce])

  const exportable = canExportMarkdown({ loading, error, result })

  const exportFile = async () => {
    if (!exportable) return
    try {
      const blob = new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' })
      const saved = await downloadBlob(blob, `${safeFileBase(result.title || article.title)}-${target}.md`)
      if (saved?.displayPath) toast(`已保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else toast('已开始下载 Markdown')
    } catch (err) {
      toast(err.message || '导出 Markdown 失败', true)
    }
  }

  return (
    <section className="ws-derive-section" aria-label="Markdown 导出">
      <div className="ws-derive-bar">
        <div className="ws-derive-choice" role="radiogroup" aria-label="目标平台">
          {MD_TARGETS.map(item => (
            <button key={item.id} type="button" role="radio" aria-checked={target === item.id} onClick={() => setTarget(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="ws-grow" />
        <span className="ws-derive-actions">
          <button type="button" className="ws-btn" disabled={!exportable} onClick={exportFile}>
            下载 .md
          </button>
          <button type="button" className="ws-btn is-primary" disabled={!exportable} onClick={() => copyText(result.markdown, '已复制 Markdown')}>
            复制 Markdown
          </button>
        </span>
      </div>

      {error ? (
        <div className="ws-banner is-error" role="status">
          <span>{error}</span>
          <button type="button" className="ws-btn" onClick={() => setRetryNonce(n => n + 1)}>重试</button>
        </div>
      ) : null}

      {result?.warnings?.length ? (
        <div className="ws-derive-warnings" role="status">
          <strong>导出提醒</strong>
          <ul>
            {result.warnings.map(w => <li key={w}>{w}</li>)}
          </ul>
        </div>
      ) : null}

      {error ? null : (
        <article className="ws-derive-md-card" aria-label="Markdown 预览">
          <div className="ws-derive-md-head">
            <span className="ws-derive-md-name">{`${safeFileBase(result?.title || article.title)}-${target}.md`}</span>
            <span className="ws-grow" />
            <span className="ws-derive-md-note">实时转换，不调用模型</span>
          </div>
          {loading ? (
            <p className="ws-derive-md-state"><span className="ws-shimmer">正在转换…</span></p>
          ) : result?.markdown ? (
            <pre className="ws-derive-md-pre">{result.markdown}</pre>
          ) : (
            <p className="ws-derive-md-state ws-muted">正文是空的，没有可以导出的内容。</p>
          )}
        </article>
      )}

      {result?.markdown && !error ? (
        <p className="ws-derive-foot">
          已去掉固定引导语和公众号的高亮、下划线；动画卡转成了清单或表格。
          {target === 'zhihu' ? '知乎正文不重复一级标题，标题请贴到知乎的标题栏。' : ''}
        </p>
      ) : null}
    </section>
  )
}

function ThreadPanel({ article, pending, onGenerate, onDelete }) {
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const record = article.derivatives?.find(item => item.platform === 'thread') ?? null
  const draftEntry = deriveDrafts[deriveDraftKey(article.id, 'thread')] ?? null
  const { variant: draftVariant, posts, dirty, baseChanged } = resolveThreadEditorState(record, draftEntry)

  const [targetVariant, setTargetVariant] = React.useState(record?.variant ?? 'jike')
  const versionKey = `${article.id}:${recordVersion(record)}`
  React.useEffect(() => {
    setTargetVariant(record?.variant ?? 'jike')
  }, [versionKey])

  const busy = pending === 'derive/thread' || pending === 'derive/update' || pending === 'derive/delete'
  const archived = Boolean(article.archivedAt)
  const displayVariant = record?.variant ?? draftVariant ?? targetVariant
  const maxLen = displayVariant === 'x' ? DERIVE_LIMITS.thread.x.maxWeighted : DERIVE_LIMITS.thread.jike.maxChars
  const countFn = displayVariant === 'x' ? weightedLength : charCount
  const unitLabel = displayVariant === 'x' ? '加权字' : '字'

  const writeDraftPosts = nextPosts => {
    setDeriveDraft(article.id, 'thread', {
      baseVersion: recordVersion(record),
      variant: record?.variant ?? 'jike',
      payload: { posts: nextPosts },
    })
  }

  const updatePost = (index, text) => {
    writeDraftPosts(posts.map((item, i) => (i === index ? { ...item, text } : item)))
  }

  const addPostAfter = index => {
    if (posts.length >= DERIVE_LIMITS.thread.maxPosts) return
    const next = posts.map(item => ({ ...item }))
    next.splice(index + 1, 0, { text: '', source: [] })
    writeDraftPosts(next)
  }

  const removePost = index => {
    if (posts.length <= DERIVE_LIMITS.thread.minPosts) return
    writeDraftPosts(posts.filter((_, i) => i !== index))
  }

  const handleSave = async () => {
    const ok = await saveDerivative({ id: article.id, platform: 'thread', payload: { posts } })
    if (ok) toast('已保存串推修改')
  }

  return (
    <section className="ws-derive-section" aria-label="串推派生">
      <div className="ws-derive-bar">
        <span className="ws-derive-choice-row">
          <div className="ws-derive-choice" role="radiogroup" aria-label="串推平台">
            {THREAD_VARIANTS.map(item => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={targetVariant === item.id}
                disabled={busy}
                onClick={() => setTargetVariant(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="ws-derive-note">{`每条不超过 ${targetVariant === 'x' ? DERIVE_LIMITS.thread.x.maxWeighted + ' 加权字' : DERIVE_LIMITS.thread.jike.maxChars + ' 字'}`}</span>
        </span>
        {record ? (
          <span className="ws-derive-actions">
            <button type="button" className="ws-btn" disabled={busy || !posts.length} onClick={() => copyText(threadClipboardText(posts), '已复制全部串推（带编号）')}>
              复制全部（带 1/n）
            </button>
            {dirty ? (
              <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'thread')}>
                放弃修改
              </button>
            ) : null}
            <button type="button" className="ws-btn" disabled={busy || archived || !dirty} onClick={handleSave}>
              保存修改
            </button>
            <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty, record })}>
              {pending === 'derive/thread' ? '正在生成…' : targetVariant !== record.variant ? `按 ${THREAD_VARIANTS.find(v => v.id === targetVariant)?.label} 生成` : '重新生成'}
            </button>
            <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onDelete('thread', { dirty, record })}>
              删除
            </button>
          </span>
        ) : null}
      </div>

      {archived ? <div className="ws-banner is-error"><span>归档稿件不能生成或修改派生，请先恢复。</span></div> : null}

      {dirty && baseChanged ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>后台串推版本已更新，当前保留着你的未保存草稿。你可以保存覆盖，或放弃本地修改。</span>
          <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'thread')}>
            放弃本地修改
          </button>
        </div>
      ) : null}

      {record?.stale ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>母稿已修改，这份串推可能已过期。</span>
          <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty, record })}>
            按最新母稿重新生成
          </button>
        </div>
      ) : null}

      {record?.warnings?.length ? (
        <div className="ws-derive-warnings" role="status">
          <strong>✓ 已生成成功 · 质量与事实提醒（可选微调）</strong>
          <ul>
            {record.warnings.map(w => <li key={w}>{w}</li>)}
          </ul>
        </div>
      ) : null}

      {!record ? (
        <div className="ws-derive-empty">
          <h2>{targetVariant === 'x' ? '把这篇拆成一串 X 推文' : '把这篇拆成一串即刻短动态'}</h2>
          <p>{`挑出文章的核心观点，拆成 ${DERIVE_LIMITS.thread.minPosts} 到 ${DERIVE_LIMITS.thread.maxPosts} 条，每条都能单独读懂。生成后可以逐条改。`}</p>
          <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty: false, record: null })}>
            {pending === 'derive/thread' ? '正在生成…' : '生成串推'}
          </button>
          <span className="ws-derive-note">大约 30 到 90 秒</span>
        </div>
      ) : (
        <div className="ws-derive-thread-list">
          {posts.map((post, index) => {
            const count = countFn(post.text)
            const over = count > maxLen
            return (
              <div className="ws-derive-post" key={`${index}-${post.source?.join(',') ?? ''}`}>
                <div className="ws-derive-post-head">
                  <strong>第 {index + 1} / {posts.length} 条</strong>
                  <span className={`ws-derive-count ${over ? 'is-over' : ''}`}>
                    {count} / {maxLen} {unitLabel}
                  </span>
                  <span className="ws-grow" />
                  <button type="button" className="ws-link" onClick={() => copyText(post.text, `已复制第 ${index + 1} 条`)}>复制本条</button>
                  {posts.length < DERIVE_LIMITS.thread.maxPosts ? (
                    <button type="button" className="ws-link" onClick={() => addPostAfter(index)}>+ 下方加一条</button>
                  ) : null}
                  {posts.length > DERIVE_LIMITS.thread.minPosts ? (
                    <button type="button" className="ws-link" onClick={() => removePost(index)}>删除</button>
                  ) : null}
                </div>
                <textarea
                  rows={3}
                  value={post.text}
                  onChange={event => updatePost(index, event.target.value)}
                  aria-label={`第 ${index + 1} 条串推`}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

const TEXT_STYLE_PRESETS = [
  { id: 'custom', label: '自定义样式' },
  { id: 'display', label: '大标题（70px）', fontSize: '70px', fontWeight: '900', lineHeight: '1.18' },
  { id: 'h1', label: '标题（56px）', fontSize: '56px', fontWeight: '900', lineHeight: '1.2' },
  { id: 'h2', label: '小标题（36px）', fontSize: '36px', fontWeight: '900', lineHeight: '1.3' },
  { id: 'h9', label: '次级标题（30px）', fontSize: '30px', fontWeight: '700', lineHeight: '1.35' },
  { id: 'body', label: '正文（23px）', fontSize: '23px', fontWeight: '500', lineHeight: '1.48' },
  { id: 'caption', label: '注释（19px）', fontSize: '19px', fontWeight: '600', lineHeight: '1.4' },
  { id: 'code', label: '代码胶囊（21px）', fontSize: '21px', fontWeight: '700', fontFamily: FONT_FAMILIES.mono },
]

const QUICK_TEXT_COLORS = ['#0A0A0A', '#525263', '#6D3BF2', '#2563EB', '#15803D', '#E11D48', '#C85A32', '#FFFFFF']
const QUICK_FILL_COLORS = ['#FFFFFF', '#F2EEFF', '#F1F1F6', '#EDF3FF', '#E5F7ED', '#FFF1F0', '#160B38', '#1C1E2A']

function renderLayerTreeNodes(node, selectedElId, onSelect, collapsedIds, onToggleCollapse, depth = 0) {
  if (!node) return null
  const hasChildren = Array.isArray(node.children) && node.children.length > 0
  const isCollapsed = hasChildren && collapsedIds.has(node.id)
  const iconSvg = { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }
  const icon = node.kind === 'text'
    ? <svg {...iconSvg}><path d="M5 6h14" /><path d="M12 6v13" /></svg>
    : node.kind === 'image' || node.kind === 'slot'
      ? <svg {...iconSvg}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-9 9" /></svg>
      : <svg {...iconSvg}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12h16" /></svg>
  const isSelected = node.id === selectedElId
  return (
    <React.Fragment key={node.id}>
      <div className="ws-cd-tree-row" style={{ paddingLeft: `${4 + depth * 13}px` }}>
        {hasChildren ? (
          <button
            type="button"
            className={`ws-cd-tree-caret${isCollapsed ? ' is-collapsed' : ''}`}
            aria-label={isCollapsed ? '展开子图层' : '折叠子图层'}
            onClick={e => {
              e.stopPropagation()
              onToggleCollapse(node.id)
            }}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
        ) : (
          <span className="ws-cd-tree-caret" />
        )}
        <button
          type="button"
          data-tree-id={node.id}
          className={`ws-cd-tree-node ${isSelected ? 'is-on' : ''}`}
          onClick={() => onSelect(node.id)}
        >
          <span className="ws-cd-tree-icon">{icon}</span>
          <span>{node.label}</span>
        </button>
      </div>
      {hasChildren && !isCollapsed && node.children.map(child =>
        renderLayerTreeNodes(child, selectedElId, onSelect, collapsedIds, onToggleCollapse, depth + 1),
      )}
    </React.Fragment>
  )
}

const DESIGN_PROMPT_CHIPS = XHS_DESIGN_STYLE_OPTIONS.map(({ designPrompt, ...option }) => ({
  ...option,
  value: designPrompt,
}))

const CROP_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

function XhsImageCropModal({ src, onCancel, onApply, initialAspect = 'free', compress = true }) {
  const stageRef = React.useRef(null)
  const imgRef = React.useRef(null)
  const [naturalSize, setNaturalSize] = React.useState({ w: 0, h: 0 })
  const [aspectId, setAspectId] = React.useState(initialAspect)
  const [cropRect, setCropRect] = React.useState(DEFAULT_CROP_RECT)
  const [error, setError] = React.useState('')
  const [applying, setApplying] = React.useState(false)

  const activePreset = CROP_ASPECT_PRESETS.find(p => p.id === aspectId) || CROP_ASPECT_PRESETS[0]

  React.useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  const handleImageLoad = e => {
    const el = e.currentTarget
    const w = el.naturalWidth || el.width || 1
    const h = el.naturalHeight || el.height || 1
    setNaturalSize({ w, h })
    if (activePreset.ratio) setCropRect(fitCropToAspect({ x: 0, y: 0, w: 1, h: 1 }, activePreset.ratio, w, h))
    setError('')
  }

  const selectAspect = nextId => {
    setAspectId(nextId)
    const preset = CROP_ASPECT_PRESETS.find(p => p.id === nextId)
    if (preset?.ratio && naturalSize.w && naturalSize.h) {
      setCropRect(prev => fitCropToAspect(prev, preset.ratio, naturalSize.w, naturalSize.h))
    }
  }

  const startDrag = (mode, handle, event) => {
    event.preventDefault()
    event.stopPropagation()
    const stageEl = stageRef.current
    if (!stageEl) return
    const bounds = stageEl.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return

    const startX = event.clientX
    const startY = event.clientY
    const startRect = cropRect
    const aspectRatio = activePreset.ratio

    const onMouseMove = moveEv => {
      const dx = (moveEv.clientX - startX) / bounds.width
      const dy = (moveEv.clientY - startY) / bounds.height
      if (mode === 'move') {
        setCropRect(moveCropRect(startRect, dx, dy))
      } else {
        setCropRect(resizeCropRect(startRect, handle, dx, dy, {
          aspectRatio,
          naturalWidth: naturalSize.w || 1,
          naturalHeight: naturalSize.h || 1,
        }))
      }
    }
    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const pixelRect = naturalSize.w > 0 ? cropRectToPixels(cropRect, naturalSize.w, naturalSize.h) : null

  const confirmCrop = () => {
    const imgEl = imgRef.current
    if (!imgEl || !naturalSize.w || !naturalSize.h || !pixelRect) return
    setApplying(true)
    setError('')
    try {
      const { sx, sy, sw, sh } = pixelRect
      const scale = Math.min(1, 1080 / sw, 1440 / sh)
      const outW = Math.max(1, Math.round(sw * scale))
      const outH = Math.max(1, Math.round(sh * scale))
      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('浏览器不支持画布剪裁')
      ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, outW, outH)

      let dataUrl = canvas.toDataURL('image/png')
      // 内嵌进卡片的 data URL 要压体积；整页图进素材池，保持 PNG 不压
      if (compress && dataUrl.length > 750_000) {
        const jpgCanvas = document.createElement('canvas')
        jpgCanvas.width = outW
        jpgCanvas.height = outH
        const jpgCtx = jpgCanvas.getContext('2d')
        jpgCtx.fillStyle = '#FFFFFF'
        jpgCtx.fillRect(0, 0, outW, outH)
        jpgCtx.drawImage(canvas, 0, 0)
        for (const q of [0.9, 0.8, 0.68]) {
          dataUrl = jpgCanvas.toDataURL('image/jpeg', q)
          if (dataUrl.length <= 750_000) break
        }
      }
      onApply(dataUrl)
    } catch (err) {
      const isCorsError = err?.name === 'SecurityError' || /tainted|cross-origin/i.test(err?.message || '')
      const msg = isCorsError
        ? '该外部图片因跨域限制无法像素剪裁；请下载后点「上传本地截图」再剪裁，或使用右侧的构图缩放调节。'
        : (err?.message || '剪裁图片失败，请重试')
      setError(msg)
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="ws-scrim" role="presentation" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="ws-dialog ws-crop-dialog" role="dialog" aria-modal="true" aria-label="剪裁卡片图片">
        <div className="ws-dialog-head">
          <strong className="ws-dialog-title">✂️ 剪裁图片</strong>
          <span className="ws-muted ws-small">
            {pixelRect ? `选区尺寸：${pixelRect.sw} × ${pixelRect.sh} px（原图 ${naturalSize.w} × ${naturalSize.h}）` : '正在加载图片…'}
          </span>
          <button type="button" className="ws-btn" onClick={onCancel}>关闭</button>
        </div>

        <div className="ws-crop-toolbar">
          <div className="ws-chips" role="group" aria-label="剪裁比例">
            {CROP_ASPECT_PRESETS.map(p => (
              <button
                key={p.id}
                type="button"
                className={aspectId === p.id ? 'is-on' : ''}
                onClick={() => selectAspect(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ws-btn"
            onClick={() => {
              setAspectId('free')
              setCropRect(DEFAULT_CROP_RECT)
            }}
          >
            重置选区
          </button>
        </div>

        {error ? <div className="ws-banner is-error"><span>{error}</span></div> : null}

        <div className="ws-crop-canvas-wrap">
          <div ref={stageRef} className="ws-crop-stage">
            <img
              ref={imgRef}
              src={src}
              alt="待剪裁图片"
              crossOrigin={/^https?:\/\//i.test(src) && !isWechatImageUrl(src) ? 'anonymous' : undefined}
              referrerPolicy={isWechatImageUrl(src) ? 'no-referrer' : undefined}
              draggable={false}
              onLoad={handleImageLoad}
              onError={() => setError('图片加载失败，无法剪裁。')}
            />
            {naturalSize.w > 0 ? (
              <div
                className="ws-crop-box"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
                onMouseDown={e => startDrag('move', '', e)}
              >
                <div className="ws-crop-grid" aria-hidden="true">
                  <span className="ws-crop-grid-v1" />
                  <span className="ws-crop-grid-v2" />
                  <span className="ws-crop-grid-h1" />
                  <span className="ws-crop-grid-h2" />
                </div>
                {CROP_HANDLES.map(h => (
                  <span
                    key={h}
                    className={`ws-crop-handle is-${h}`}
                    onMouseDown={e => startDrag('resize', h, e)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className="ws-dialog-foot">
          <span className="ws-muted ws-small">拖动选区移动位置，拖动四角或边缘调整剪裁范围</span>
          <span className="ws-grow" />
          <button type="button" className="ws-btn" onClick={onCancel}>取消</button>
          <button
            type="button"
            className="ws-btn is-primary"
            disabled={!pixelRect || applying}
            onClick={confirmCrop}
          >
            {applying ? '剪裁中…' : '应用剪裁'}
          </button>
        </div>
      </div>
    </div>
  )
}

function resolveShadowTarget(event, rootEl) {
  const path = event?.nativeEvent?.composedPath?.() || []
  for (const node of path) {
    if (node === rootEl) return rootEl
    if (node && node.nodeType === 1 && rootEl?.contains(node)) {
      return node
    }
  }
  return event?.target || rootEl
}

function XhsArtboardShadow({ visualMatch, html, fallbackHtml = '', decorSvg = '', className, themeVars, styleText, fallbackStyleText = '', onArtboardReady }) {
  const hostRef = React.useRef(null)
  const trackArtboard = Boolean(onArtboardReady)
  const onReadyRef = React.useRef(onArtboardReady)
  onReadyRef.current = onArtboardReady

  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
    let styleEl = shadow.querySelector('style[data-cd-style="1"]')
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.setAttribute('data-cd-style', '1')
      shadow.appendChild(styleEl)
    }
    if (styleEl.textContent !== styleText) {
      styleEl.textContent = styleText
    }
    let rootEl = shadow.querySelector('div[data-cd-root="1"]')
    if (!rootEl) {
      rootEl = document.createElement('div')
      rootEl.setAttribute('data-cd-root', '1')
      shadow.appendChild(rootEl)
    }
    if (rootEl.className !== className) {
      rootEl.className = className
    }
    const cssVars = themeVarsToCssText(themeVars)
    if (rootEl.style.cssText !== cssVars) {
      rootEl.style.cssText = cssVars
    }
    const combinedHtml = decorSvg ? `${decorSvg}${html}` : html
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
    const balance = () => {
      let finalReport = balanceXhsArtboard(rootEl, balanceSheet, rootEl.dataset.fallbackApplied === '1' ? null : visualMatch)
      if (finalReport?.shouldFallback && fallbackHtml && fallbackHtml !== html && rootEl.dataset.fallbackApplied !== '1') {
        rootEl.dataset.fallbackApplied = '1'
        if (fallbackStyleText) styleEl.textContent = fallbackStyleText
        const combinedFallback = decorSvg ? `${decorSvg}${fallbackHtml}` : fallbackHtml
        rootEl.innerHTML = resolveHtmlAssetUrls(combinedFallback)
        protectWechatImages(rootEl)
        finalReport = balanceXhsArtboard(rootEl, balanceSheet)
      }
      if (finalReport) {
        host.closest('.ws-cd-card-unit')?.toggleAttribute('data-wide-gap', Boolean(finalReport.metrics?.wideGap))
        rootEl.dataset.layoutChanges = finalReport.metrics?.layoutChanges || ''
        rootEl.dataset.balanceOk = finalReport.ok ? '1' : '0'
        rootEl.dataset.balanceViolations = finalReport.violations.join(',')
        if (!finalReport.ok) {
          console.warn('[wechat-studio] 图卡仍存在版式告警:', finalReport.violations, finalReport.metrics)
        }
      }
    }
    balance()
    let disposed = false
    if (document.fonts?.status === 'loading') document.fonts.ready.then(() => {
      if (!disposed) balance()
    })
    rootEl.addEventListener('load', balance, true)
    rootEl.addEventListener('error', balance, true)
    onReadyRef.current?.(rootEl)
    return () => {
      disposed = true
      rootEl.removeEventListener('load', balance, true)
      rootEl.removeEventListener('error', balance, true)
    }
  }, [visualMatch, html, fallbackHtml, decorSvg, className, themeVars, styleText, fallbackStyleText, trackArtboard])

  React.useLayoutEffect(() => () => {
    onReadyRef.current?.(null)
  }, [])

  return <div ref={hostRef} className="ws-cd-shadow-host" />
}

// Only mount visible covers. Keep the original 1080 × 1440 layout inside the crop.
const HistoryCover = React.memo(function HistoryCover({ payload, styleId, author, palette }) {
  const ref = React.useRef(null)
  const [visible, setVisible] = React.useState(false)
  const card = payload?.cards?.[0]
  React.useEffect(() => {
    if (!card || visible) return
    if (typeof IntersectionObserver === 'undefined') return setVisible(true)
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [card, visible])

  const renderCover = () => {
    const baseOpts = buildXhsRenderOptions(payload, { index: 0, total: payload.cards.length, author, palette })
    const deckStyle = XHS_DECK_STYLES.includes(baseOpts.deckStyle) ? baseOpts.deckStyle : 'tech'
    const tweaks = baseOpts.tweaks
    const designPrompt = baseOpts.designPrompt || ''
    const artDirection = baseOpts.artDirection || null
    const isPersonal = baseOpts.mode === 'personal' || Boolean(baseOpts.templateSnapshot)
    const options = { ...baseOpts, deckStyle, tweaks }
    const customCss = baseOpts.customCss || ''
    return (
      <div className="ws-cd-scale-layer">
        <XhsArtboardShadow visualMatch={card?.visualMatch}
          html={ensureCardHtml(card, options)}
          fallbackHtml={card.html ? synthesizeCardHtml(card, options) : ''}
          decorSvg={renderCardAmbientDecor({
            preset: tweaks.decor || 'auto', scope: tweaks.decorScope || 'smart',
            cardKind: card.kind, deckStyle, designPrompt: isPersonal ? '' : designPrompt, artDirection,
          })}
          className={resolveArtboardClassName(card, options)}
          themeVars={resolveXhsThemeVars({ deckStyle, palette, tweaks, templateSnapshot: baseOpts.templateSnapshot })}
          styleText={buildCardStyleText({ customCss, pageCss: card.pageCss || '' })}
          fallbackStyleText={buildCardStyleText({ customCss, pageCss: '' })}
        />
      </div>
    )
  }
  return (
    <div className="ws-cd-history-cover" ref={ref} aria-hidden="true" inert="">
      {visible && card ? renderCover() : <StyleTemplateThumbnail id={styleId} />}
    </div>
  )
})

function PreviewStage({ children }) {
  const ref = React.useRef(null)
  const [frame, setFrame] = React.useState(null)
  React.useLayoutEffect(() => {
    const stage = ref.current
    const measure = () => {
      const next = fitPreview(stage.clientWidth, stage.clientHeight)
      setFrame(prev => prev?.zoom === next.zoom ? prev : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])
  return (
    <div className="ws-derive-lightbox-body">
      <div className="ws-lb-stage" ref={ref}>
        {frame?.zoom > 0 && children(frame)}
      </div>
    </div>
  )
}

function PreviewEditions({ runs, selectedId, order, payloadFor, onSelect, author, palette }) {
  const list = React.useRef(null)
  React.useLayoutEffect(() => {
    const node = list.current
    const selected = node.querySelector('[aria-pressed="true"]')
    if (!selected || !node.clientHeight) return
    if (node.contains(document.activeElement)) selected.focus({ preventScroll: true })
    const top = selected.offsetTop
    const bottom = top + selected.offsetHeight
    if (top < node.scrollTop) node.scrollTop = top
    else if (bottom > node.scrollTop + node.clientHeight) node.scrollTop = bottom - node.clientHeight
  }, [selectedId, runs])
  return (
    <aside className="ws-lb-editions" aria-label="切换版本对比同页">
      <div className="ws-lb-title">风格版本 <span>{runs.length}</span></div>
      <div className="ws-cd-lightbox-runs" ref={list}>
        {runs.map(run => {
          const payload = payloadFor(run)
          const ord = order.get(run.id) ?? 1
          const label = run.styleLabel || '未命名'
          return (
            <button key={run.id} type="button" className="ws-lb-edition"
              aria-pressed={run.id === selectedId}
              title={run.styleId === 'custom' ? payload?.designPrompt || label : label}
              onClick={() => onSelect(run.id)}>
              <HistoryCover payload={payload} styleId={run.styleId} author={author} palette={palette} />
              <span><small>#{String(ord).padStart(2, '0')}　{payload?.cards?.length || 0} 页</small><b>{label}</b></span>
            </button>
          )
        })}
      </div>
      <div className="ws-lb-keys">↑ ↓ 切换风格　 ← → 翻页</div>
    </aside>
  )
}

const XE_ICON = {
  chevron: 'm6 9 6 6 6-6',
  layout: 'M4.5 3h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 3 10.5v-6A1.5 1.5 0 0 1 4.5 3zM15.5 3h4A1.5 1.5 0 0 1 21 4.5v2A1.5 1.5 0 0 1 19.5 8h-4A1.5 1.5 0 0 1 14 6.5v-2A1.5 1.5 0 0 1 15.5 3zM15.5 12h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5zM4.5 16h4A1.5 1.5 0 0 1 10 17.5v2A1.5 1.5 0 0 1 8.5 21h-4A1.5 1.5 0 0 1 3 19.5v-2A1.5 1.5 0 0 1 4.5 16z',
  compare: 'M4.5 4h15A1.5 1.5 0 0 1 21 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 8.5v-3A1.5 1.5 0 0 1 4.5 4zM4.5 14h15a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-3A1.5 1.5 0 0 1 4.5 14z',
  refresh: 'M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  close: 'M6 6l12 12M18 6 6 18',
}

function XeIcon({ d, size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function usePageQuality(draft, refs, stageMode, zoom, palette, comparedRuns, reference) {
  const [snapshot, setSnapshot] = React.useState(null)
  React.useEffect(() => {
    if (!draft) {
      setSnapshot(null)
      return
    }
    const roots = draft.cards.map((_, index) => refs.current[index])
    let disposed = false
    let timeout
    const schedule = () => {
      if (disposed) return
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        const pages = roots.map(root => root?.isConnected ? readXhsProofPage(root) : null)
        setSnapshot({ draft, pages })
      }, 120)
    }
    for (const root of roots) {
      root?.addEventListener('load', schedule, true)
      root?.addEventListener('error', schedule, true)
    }
    schedule()
    document.fonts?.ready.then(schedule)
    return () => {
      disposed = true
      clearTimeout(timeout)
      for (const root of roots) {
        root?.removeEventListener('load', schedule, true)
        root?.removeEventListener('error', schedule, true)
      }
    }
  }, [draft, refs, stageMode, zoom, palette, comparedRuns])
  return React.useMemo(() => {
    if (!draft) return null
    return snapshot?.draft === draft ? auditXhsDeck(draft.cards, snapshot.pages, reference, draft.templateSnapshot || null) : { pending:true, pages:[] }
  }, [snapshot, draft, reference])
}

function XhsPanel({ article, brand, newspic, pending, onGenerate, onDelete }) {
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const dismissedXhsErrors = useStudio(s => s.dismissedXhsErrors)
  const collabWatch = useStudio(s => s.collabWatch)
  const modelSupportsImages = useStudio(s => s.data?.modelSupportsImages ?? null)
  const activeModelLabel = useStudio(s => s.data?.model?.model || s.data?.model?.name || '')
  const xhsTemplateCaptures = useStudio(s => s.xhsTemplateCaptures || {})
  const xhsTemplatesState = useStudio(s => s.xhsTemplates)
  const allArticles = useStudio(s => s.data?.articles || [])
  const newspicWorks = useStudio(s => s.newspicWorks)
  const personalTemplates = xhsTemplatesState?.templates ?? []
  const [collectNotice, setCollectNotice] = React.useState(null)
  const [stylePickerTab, setStylePickerTab] = React.useState('builtin')
  const [selectedPersonalTemplateId, setSelectedPersonalTemplateId] = React.useState('')
  const [stylePromptMap, setStylePromptMap] = React.useState({})
  const mpSelection = useMpAccounts()
  const notesLabel = newspic ? '贴图文案' : '笔记文案'
  const mpAppId = mpSelection.account?.appId ?? ''
  const mpAccountId = mpSelection.id
  const mpReady = mpSelection.ready
  const record = article.derivatives?.find(item => item.platform === 'xhs') ?? null
  const xhsHistorySupported = Array.isArray(article.xhsRuns)
  const xhsRuns = React.useMemo(() => {
    if (Array.isArray(article.xhsRuns) && article.xhsRuns.length > 0) return article.xhsRuns
    return record ? [{ ...record, active: true, cardCount: record.payload?.cards?.length ?? 0 }] : []
  }, [article.xhsRuns, record])
  const activeRunId = record?.id ?? xhsRuns.find(r => r.active)?.id ?? xhsRuns.at(-1)?.id ?? ''
  const activeRun = xhsRuns.find(r => r.id === activeRunId) ?? record
  const activeRunOrder = Math.max(1, xhsRuns.findIndex(r => r.id === activeRunId) + 1)
  const runOrderMap = React.useMemo(() => {
    const map = new Map()
    xhsRuns.forEach((r, idx) => map.set(r.id, idx + 1))
    return map
  }, [xhsRuns])
  const draftEntry = deriveDrafts[deriveDraftKey(article.id, 'xhs', activeRunId)] ?? null
  const { draft, dirty, baseChanged } = resolveXhsEditorState(record, draftEntry)

  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const [selectedElId, setSelectedElId] = React.useState('root')
  const [collapsedTreeIds, setCollapsedTreeIds] = React.useState(() => new Set())
  const [tallTree, setTallTree] = React.useState(false)
  const [panelMode, setPanelMode] = React.useState('card')
  const [inspectorOpen, setInspectorOpen] = React.useState(false)
  const [stageMode, setStageMode] = React.useState('grid')
  const [zoom, setZoom] = React.useState(0.18)
  const [pan, setPan] = React.useState({ x: 40, y: 56 })
  const [canvasTool, setCanvasTool] = React.useState('select')
  const [spacePressed, setSpacePressed] = React.useState(false)
  const [isPanning, setIsPanning] = React.useState(false)
  const [promptPopoverOpen, setPromptPopoverOpen] = React.useState(false)
  const [historyPopoverOpen, setHistoryPopoverOpen] = React.useState(false)
  const [exportMenuOpen, setExportMenuOpen] = React.useState(false)
  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const [comparedRunIds, setComparedRunIds] = React.useState(null)
  const [runDeleteConfirm, setRunDeleteConfirm] = React.useState(null)
  const [styleSource, setStyleSource] = React.useState(null)
  const reference = styleSource && styleSource.articleId === article.id && styleSource.run === activeRunId ? styleSource.index : null
  const [warningsOpen, setWarningsOpen] = React.useState(false)
  const [layerTree, setLayerTree] = React.useState(null)
  const [inspector, setInspector] = React.useState(null)
  const [tagInput, setTagInput] = React.useState('')
  const [coverTagInput, setCoverTagInput] = React.useState('')
  const [designPrompt, setDesignPrompt] = React.useState(draft?.designPrompt || '')
  const [designPasteOver, setDesignPasteOver] = React.useState(null)
  const [deckRefImages, setDeckRefImages] = React.useState([])
  const [cardPrompt, setCardPrompt] = React.useState('')
  const [cardPasteOver, setCardPasteOver] = React.useState(null)
  const [cardRefImages, setCardRefImages] = React.useState([])
  const [redesignConfirm, setRedesignConfirm] = React.useState(null)
  const [pendingRedesignOffer, setPendingRedesignOffer] = React.useState(null)
  const [lightboxIndex, setLightboxIndex] = React.useState(null)
  const [lightboxRunId, setLightboxRunId] = React.useState(null)
  const [cropImageSrc, setCropImageSrc] = React.useState('')
  // false | 'card'（配图位 / 换整页图）| 'insert'（加一页）
  const [libraryPickerOpen, setLibraryPickerOpen] = React.useState(false)
  const [libraryChoice, setLibraryChoice] = React.useState(null)
  // 图库「绑定 → 贴图」带来的待放图（已导入素材池），打开作品时取走一次
  const [pendingAsset, setPendingAsset] = React.useState(null)
  const pendingWorkId = article.isStandaloneWork ? article.workId || article.id : null
  // 换作品先清掉上一个作品的待放图（放在这里而不是 [article.id] 复位里：那个后跑，会把刚取到的图清掉）
  React.useEffect(() => {
    const asset = pendingWorkId ? takePendingNewspicImage(pendingWorkId) : null
    setPendingAsset(asset)
    if (asset) toast('从图库带来 1 张图：选一页，在「这一页的配图」里放进去')
  }, [pendingWorkId])
  const [pageCrop, setPageCrop] = React.useState(null)
  const [pageOpBusy, setPageOpBusy] = React.useState(false)
  const pageOpBusyRef = React.useRef(false)
  const [aiPageOpen, setAiPageOpen] = React.useState(false)
  const pageUploadInputRef = React.useRef(null)
  const closeLibraryPicker = React.useCallback(() => setLibraryPickerOpen(false), [])
  const closeAiPage = React.useCallback(() => setAiPageOpen(false), [])
  const errorOnExit = React.useMemo(() => ({ articleId: article.id, text: null }), [article.id])
  React.useLayoutEffect(() => {
    errorOnExit.text = article.xhsError
  }, [errorOnExit, article.xhsError])
  const [packing, setPacking] = React.useState(false)
  const [exportingRunId, setExportingRunId] = React.useState(null)
  const [downloadingCard, setDownloadingCard] = React.useState(null)
  const [newspicRender, setNewspicRender] = React.useState(null)
  const [newspicTextOnlySubmit, setNewspicTextOnlySubmit] = React.useState(false)
  const [newspicPreviews, setNewspicPreviews] = React.useState([])
  const newspicPreviewsRef = React.useRef([])
  const newspicSessionRef = React.useRef(0)
  const lastNewspicRunIdRef = React.useRef('')
  const autoRehealNewspicJobRef = React.useRef(null)
  const exportingCards = packing || downloadingCard !== null
  const imageInputRef = React.useRef(null)
  const deckRefInputRef = React.useRef(null)
  const cardRefInputRef = React.useRef(null)
  const promptPopoverRef = React.useRef(null)
  const promptTriggerRef = React.useRef(null)
  const historyPopoverRef = React.useRef(null)
  const historyTriggerRef = React.useRef(null)
  const palettePopoverRef = React.useRef(null)
  const paletteTriggerRef = React.useRef(null)
  const exportMenuRef = React.useRef(null)
  const exportTriggerRef = React.useRef(null)
  const warningsTriggerRef = React.useRef(null)
  const warningsPopoverRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const worldRef = React.useRef(null)
  const panRef = React.useRef(pan)
  const zoomRef = React.useRef(zoom)
  const canvasAnimCancelRef = React.useRef(null)
  const panRafRef = React.useRef(0)
  const wheelCommitTimerRef = React.useRef(null)
  const treeWrapRef = React.useRef(null)
  const artboardRefs = React.useRef({})
  const prevLatestRunIdRef = React.useRef(xhsRuns.at(-1)?.id ?? '')

  panRef.current = pan
  zoomRef.current = zoom

  const { mounted: promptPopoverMounted, closing: promptPopoverClosing } = usePresence(promptPopoverOpen)
  const { mounted: historyPopoverMounted, closing: historyPopoverClosing } = usePresence(historyPopoverOpen)
  const { mounted: paletteMounted, closing: paletteClosing } = usePresence(paletteOpen)
  const { mounted: exportMenuMounted, closing: exportMenuClosing } = usePresence(exportMenuOpen)
  const { mounted: redesignConfirmMounted, closing: redesignConfirmClosing, value: activeRedesignConfirm } = usePresenceValue(redesignConfirm)
  const { mounted: runDeleteMounted, closing: runDeleteClosing, value: activeRunDelete } = usePresenceValue(runDeleteConfirm)

  React.useEffect(() => {
    if (!promptPopoverOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (target.closest?.('.ws-xpt-detail-backdrop')) return
      if (promptPopoverRef.current?.contains(target) || promptTriggerRef.current?.contains(target)) return
      setPromptPopoverOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        if (document.querySelector('.ws-xpt-detail-backdrop')) return
        event.preventDefault()
        event.stopPropagation()
        setPromptPopoverOpen(false)
        promptTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [promptPopoverOpen])

  React.useEffect(() => {
    if (!historyPopoverOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (historyPopoverRef.current?.contains(target) || historyTriggerRef.current?.contains(target)) return
      setHistoryPopoverOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setHistoryPopoverOpen(false)
        historyTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [historyPopoverOpen])

  React.useEffect(() => {
    if (!paletteOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (palettePopoverRef.current?.contains(target) || paletteTriggerRef.current?.contains(target)) return
      setPaletteOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setPaletteOpen(false)
        paletteTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [paletteOpen])

  // 配色浮层挂在配色按钮正下方
  React.useLayoutEffect(() => {
    const pop = palettePopoverRef.current
    const trigger = paletteTriggerRef.current
    const host = pop?.offsetParent
    if (!pop || !trigger || !host) return
    pop.style.setProperty('--xe-anchor', `${trigger.getBoundingClientRect().left - host.getBoundingClientRect().left}px`)
  }, [paletteMounted])

  // 导出与推送共用吸附工具组，菜单跟随导出按钮右缘。
  React.useLayoutEffect(() => {
    if (!exportMenuMounted) return
    const menu = exportMenuRef.current
    const trigger = exportTriggerRef.current
    const host = menu?.offsetParent
    if (!menu || !trigger || !host) return
    const align = () => {
      const right = host.getBoundingClientRect().right - trigger.getBoundingClientRect().right
      menu.style.setProperty('--xe-export-right', `${right}px`)
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(host)
    observer.observe(trigger.parentElement)
    return () => observer.disconnect()
  }, [exportMenuMounted])

  React.useEffect(() => {
    if (!exportMenuOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (exportMenuRef.current?.contains(target) || exportTriggerRef.current?.contains(target)) return
      setExportMenuOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setExportMenuOpen(false)
        exportTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [exportMenuOpen])

  React.useEffect(() => {
    if (!warningsOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (warningsPopoverRef.current?.contains(target) || warningsTriggerRef.current?.contains(target)) return
      setWarningsOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setWarningsOpen(false)
        warningsTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [warningsOpen])

  // 「换个风格」浮层挂在触发按钮正下方
  React.useLayoutEffect(() => {
    const pop = promptPopoverRef.current
    const trigger = promptTriggerRef.current
    const host = pop?.offsetParent
    if (!pop || !trigger || !host) return
    pop.style.setProperty('--xe-anchor', `${trigger.getBoundingClientRect().left - host.getBoundingClientRect().left}px`)
  }, [promptPopoverMounted])

  // 当新版本生成入库时，重置自定义参比筛选以便第一时间在对比视图中看到最新风格
  React.useEffect(() => {
    const latestId = xhsRuns.at(-1)?.id ?? ''
    if (latestId && prevLatestRunIdRef.current && latestId !== prevLatestRunIdRef.current) {
      setComparedRunIds(null)
    }
    prevLatestRunIdRef.current = latestId
  }, [xhsRuns])

  const stopCanvasAnim = React.useCallback(() => {
    canvasAnimCancelRef.current?.()
    canvasAnimCancelRef.current = null
  }, [])

  const applyLivePan = React.useCallback((nextX, nextY) => {
    const x = Math.round(nextX)
    const y = Math.round(nextY)
    panRef.current = { x, y }
    if (!panRafRef.current) {
      panRafRef.current = requestAnimationFrame(() => {
        panRafRef.current = 0
        const node = worldRef.current
        if (node) {
          node.style.transform = `translate3d(${panRef.current.x}px, ${panRef.current.y}px, 0)`
        }
      })
    }
  }, [])

  const revokeNewspicPreviews = React.useCallback(() => {
    for (const u of newspicPreviewsRef.current) {
      if (u && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(u) } catch {}
      }
    }
    newspicPreviewsRef.current = []
    setNewspicPreviews([])
  }, [])

  React.useEffect(() => () => {
    stopCanvasAnim()
    cancelAnimationFrame(panRafRef.current)
    clearTimeout(wheelCommitTimerRef.current)
    newspicSessionRef.current += 1
    for (const u of newspicPreviewsRef.current) {
      if (u && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(u) } catch {}
      }
    }
    newspicPreviewsRef.current = []
  }, [stopCanvasAnim])

  React.useEffect(() => {
    setSelectedIndex(0)
    setSelectedElId('root')
    setStageMode('grid')
    setTagInput('')
    setCoverTagInput('')
    setCardPrompt('')
    setCardPasteOver(null)
    setDeckRefImages([])
    setCardRefImages([])
    setPromptPopoverOpen(false)
    setHistoryPopoverOpen(false)
    setComparedRunIds(null)
    setRunDeleteConfirm(null)
    setWarningsOpen(false)
    setRedesignConfirm(null)
    setPendingRedesignOffer(null)
    setDesignPrompt(record?.payload?.designPrompt || '')
    setDesignPasteOver(null)
    setLightboxIndex(null)
    setLightboxRunId(null)
    setCropImageSrc('')
    setLibraryPickerOpen(false)
    setLibraryChoice(null)
    setPageCrop(null)
    setAiPageOpen(false)
    setInspectorOpen(false)
    setPanelMode('card')
    newspicSessionRef.current += 1
    setNewspicRender(null)
    revokeNewspicPreviews()
  }, [article.id])
  // 图库带来待放图：展开右侧面板，配图区才看得见（放在复位之后，免得同一轮被收起）
  React.useEffect(() => {
    if (!pendingAsset) return
    setPanelMode('card')
    setInspectorOpen(true)
  }, [pendingAsset])
  const pendingTileRef = React.useRef(null)
  React.useEffect(() => {
    if (!pendingAsset || !inspectorOpen) return undefined
    const raf = requestAnimationFrame(() => pendingTileRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    return () => cancelAnimationFrame(raf)
  }, [pendingAsset, inspectorOpen])

  React.useEffect(() => () => dismissXhsError(errorOnExit.articleId, errorOnExit.text), [errorOnExit])

  React.useEffect(() => {
    if (record?.payload?.designPrompt !== undefined) {
      setDesignPrompt(record.payload.designPrompt || '')
      setDesignPasteOver(null)
    }
  }, [record?.id, record?.createdAt])

  const palette = article.xhsPalette ?? DEFAULT_PALETTE
  const author = brand?.author || ''
  const draftRenderBase = React.useMemo(() => buildXhsRenderOptions(draft || {}), [draft])
  const deckStyle = XHS_DECK_STYLES.includes(draftRenderBase.deckStyle) ? draftRenderBase.deckStyle : 'tech'
  const tweaks = draftRenderBase.tweaks
  const currentPreset = XHS_STYLE_PRESETS.find(p => p.id === (tweaks.preset || 'claude')) || XHS_STYLE_PRESETS[0]
  const themeVars = React.useMemo(
    () => resolveXhsThemeVars({ deckStyle, palette, tweaks, templateSnapshot: draftRenderBase.templateSnapshot }),
    [deckStyle, palette, tweaks, draftRenderBase.templateSnapshot],
  )
  const allRunsStale = xhsRuns.every(run => run.stale)
  React.useLayoutEffect(() => {
    if (!historyPopoverOpen || !historyPopoverMounted) return
    const current = historyPopoverRef.current?.querySelector('[aria-current="true"]')
    current?.focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
  }, [historyPopoverOpen, historyPopoverMounted])

  const maxCompareRuns = DERIVE_LIMITS.xhs.maxCompareRuns ?? 4
  const comparedRuns = React.useMemo(
    () => resolveComparedXhsRuns(xhsRuns, comparedRunIds, maxCompareRuns),
    [xhsRuns, comparedRunIds, maxCompareRuns],
  )
  const getRunDisplayPayload = React.useCallback(run => {
    if (!run) return null
    if (run.id === activeRunId && draft) return draft
    const local = deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)]
    return resolveXhsEditorState(run, local).draft
  }, [activeRunId, draft, deriveDrafts, article.id])

  const freezeRunForTemplate = React.useCallback((targetRunId = activeRunId, operationId = '') => (
    freezeXhsTemplateCapture({
      articleId: article.id,
      runId: targetRunId || activeRunId,
      xhsRuns,
      activeRecord: record,
      deriveDrafts,
      styleSource,
      palette,
      operationId,
    })
  ), [article.id, activeRunId, xhsRuns, record, deriveDrafts, styleSource, palette])
  void freezeRunForTemplate
  const cards = draft?.cards ?? []
  const safeSelected = Math.min(selectedIndex, Math.max(0, cards.length - 1))
  const lightboxRuns = React.useMemo(
    () => (stageMode === 'compare' && comparedRuns.length > 0 ? comparedRuns : [...xhsRuns].reverse()),
    [stageMode, comparedRuns, xhsRuns],
  )
  const activeLightboxRun = (lightboxRunId && xhsRuns.find(r => r.id === lightboxRunId)) || activeRun
  const lightboxPayload = getRunDisplayPayload(activeLightboxRun) || draft
  const lightboxCards = lightboxPayload?.cards ?? []
  const safeLightbox = lightboxIndex !== null && lightboxCards.length > 0
    ? Math.max(0, Math.min(lightboxIndex, lightboxCards.length - 1))
    : null
  const { mounted: lightboxMounted, closing: lightboxClosing, value: activeLightbox } = usePresenceValue(safeLightbox)
  const lightboxDir = useDirection(activeLightbox ?? 0)
  const lightboxSlideClass = lightboxDir > 0 ? 'ws-slide-next' : lightboxDir < 0 ? 'ws-slide-prev' : 'ws-view-enter'
  const selectedCard = cards[safeSelected] ?? null
  // 独立贴图的图片页：按卡片 id 查本版大纲快照（文章衍生画布没有这些入口）
  const runPages = article.isStandaloneWork ? activeRun?.outlineSnapshot?.pages ?? [] : []
  const isImagePageId = id => isImagePage(runPages.find(p => p.id === id))
  const isImageCardAt = index => isImagePageId(cards[index]?.id)
  const selectedIsImagePage = isImageCardAt(safeSelected)
  const selectedReplacedFrom = selectedIsImagePage ? runPages.find(p => p.id === selectedCard?.id)?.replacedFrom ?? null : null
  const pageOpsReady = article.isStandaloneWork && canEditPages({ outlineSnapshot: activeRun?.outlineSnapshot, payload: { cards } })
  const articleImages = article.articleImages ?? []

  const openLightbox = React.useCallback((index, runId = activeRunId) => {
    setLightboxRunId(runId || activeRunId)
    setLightboxIndex(index)
  }, [activeRunId])

  const closeLightbox = React.useCallback(() => {
    setLightboxIndex(null)
    setLightboxRunId(null)
  }, [])

  React.useEffect(() => {
    setCoverTagInput('')
    setCardPrompt('')
    setCardPasteOver(null)
    setCardRefImages([])
    setSelectedElId('root')
    setCollapsedTreeIds(new Set())
  }, [safeSelected])

  // 当在画布上点选元素时，自动展开其所有祖先节点并将图层树滚动到该行
  React.useEffect(() => {
    if (!selectedElId || selectedElId === 'root') return
    const parts = selectedElId.split('.')
    if (parts.length > 1) {
      setCollapsedTreeIds(prev => {
        let changed = false
        const next = new Set(prev)
        for (let i = 1; i < parts.length; i++) {
          const ancestorId = parts.slice(0, i).join('.')
          if (next.has(ancestorId)) {
            next.delete(ancestorId)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }
    const wrapEl = treeWrapRef.current
    if (wrapEl) {
      const targetBtn = wrapEl.querySelector(`[data-tree-id="${selectedElId}"]`)
      if (targetBtn && typeof targetBtn.scrollIntoView === 'function') {
        targetBtn.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [selectedElId])

  React.useEffect(() => {
    if (safeLightbox === null) return undefined
    const onKeyDown = event => {
      if (event.defaultPrevented || (event.target?.tagName === 'SELECT' && event.key !== 'Escape')) return
      if (event.key === 'Escape') {
        closeLightbox()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setLightboxIndex(Math.max(0, safeLightbox - 1))
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        setLightboxIndex(Math.min(lightboxCards.length - 1, safeLightbox + 1))
      } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && lightboxRuns.length > 1) {
        event.preventDefault()
        const curIdx = lightboxRuns.findIndex(r => r.id === activeLightboxRun?.id)
        const base = curIdx >= 0 ? curIdx : 0
        const nextIdx = event.key === 'ArrowUp'
          ? (base - 1 + lightboxRuns.length) % lightboxRuns.length
          : (base + 1) % lightboxRuns.length
        setLightboxRunId(lightboxRuns[nextIdx].id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [safeLightbox, lightboxCards.length, lightboxRuns, activeLightboxRun?.id, closeLightbox])

  // Esc 先关浮层、再关面板；有对话框、剪裁框或大图时不动面板
  const panelEscBlocked = promptPopoverOpen || historyPopoverOpen || paletteOpen || exportMenuOpen || warningsOpen
    || redesignConfirmMounted || runDeleteMounted || Boolean(cropImageSrc) || Boolean(pageCrop) || Boolean(libraryPickerOpen) || aiPageOpen || safeLightbox !== null
  React.useEffect(() => {
    if (!inspectorOpen || panelEscBlocked) return undefined
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !event.defaultPrevented) {
        setInspectorOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inspectorOpen, panelEscBlocked])

  const selectedCardHtml = React.useMemo(() => {
    if (!selectedCard) return ''
    return ensureCardHtml(selectedCard, {
      ...draftRenderBase,
      index: safeSelected,
      total: cards.length,
      author,
      palette,
      deckStyle,
      tweaks,
    })
  }, [selectedCard, safeSelected, cards.length, author, palette, deckStyle, tweaks, draftRenderBase])

  // 当选中卡片、选中元素、HTML 或缩放变化时，标注 DOM 并读取计算样式与坐标框
  React.useLayoutEffect(() => {
    const rootEl = artboardRefs.current[safeSelected]
    if (!rootEl) {
      setLayerTree(null)
      setInspector(null)
      return
    }
    annotateArtboardDom(rootEl)
    setLayerTree(buildLayerTree(rootEl))
    setInspector(readElementInspectorState(rootEl, selectedElId))
  }, [safeSelected, selectedElId, selectedCardHtml, selectedCard?.pageCss, draft?.customCss, zoom, stageMode, themeVars])

  const collabXhsActive = Boolean(
    collabWatch
    && collabWatch.task === 'xhs'
    && (!collabWatch.articleId || collabWatch.articleId === article.id),
  )
  const xhsJob = article.xhsJob ?? (collabXhsActive ? {
    stage: 'planning',
    totalCards: 0,
    completedCards: [],
    activeCardIndex: 0,
    message: collabWatch.phase || '正在策划整套图卡文案与每页版式蓝图…',
    collab: true,
  } : null)
  const xhsError = visibleXhsError(article, dismissedXhsErrors)
  // 稿面协作一次只补一页；独立作品的协作会把缺页排成队列逐页补完
  const singleRepair = !article.isStandaloneWork && getHostKind() === 'antigravity' && !getState().data?.model
  const [repair, setRepair] = React.useState(null)
  const [collabDrawingIds, setCollabDrawingIds] = React.useState([])
  React.useEffect(() => { setCollabDrawingIds([]) }, [article.id])
  const repairGuard = React.useRef(null)
  React.useEffect(() => () => { repairGuard.current = null }, [article.id, activeRunId])
  const activeVisible = stageMode !== 'compare' || comparedRuns.some(run => run.id === activeRunId)
  const freeDesign = activeVisible && cards.length > 0 && !resolveXhsLayoutStyle(draft.designPrompt)
  const quality = usePageQuality(freeDesign && !xhsJob ? draft : null, artboardRefs, stageMode, zoom, palette, comparedRuns, reference)
  const pageIssues = index => quality?.pages.find(p => p.index === index)?.issues
  const qualityMark = index => {
    const issues = pageIssues(index)
    if (!issues?.length || !cards[index]?.html) return null
    const tip = issues.map(issue => issue.label).join('、')
    return <span className={`ws-xq-mark ${issues.some(issue => issue.critical) ? 'is-critical' : ''}`} title={tip} aria-label={tip} />
  }
  const adviceGroups = React.useMemo(() => groupXhsWarnings(record?.warnings || [], record?.payload?.cards || []), [record])
  const hasAdvice = Boolean(quality || adviceGroups.length)
  const { mounted: warningsMounted, closing: warningsClosing } = usePresence(warningsOpen && hasAdvice)
  const missingPages = xhsJob ? [] : cards.flatMap((card, i) => card?.html ? [] : [i])
  const repairable = missingPages.filter(i => record?.payload?.cards?.[i] &&
    !record.payload.cards[i].html && !hasUnsavedXhsCardDraft(record, draftEntry, i))
  const newspicJob = article.newspicJob ?? null
  const pushingNewspic = Boolean(newspicRender?.active)
    || pending === 'wechat/newspic/start'
    || newspicJob?.status === 'running'
  const newspicView = React.useMemo(
    () => resolveDraftPushView(newspicJob, {
      pending,
      kind: 'newspic',
      clientRender: newspicRender,
      previewUrls: newspicPreviews,
      textOnly: newspicTextOnlySubmit,
    }),
    [newspicJob, pending, newspicRender, newspicPreviews, newspicTextOnlySubmit],
  )
  const newspicElapsed = useDraftElapsedClock(
    newspicView?.job?.id || (newspicRender?.active ? 'newspic-render' : null),
    Boolean(newspicView?.isRunning),
  )
  const handledNewspicJobRef = React.useRef(newspicJob?.status === 'succeeded' ? newspicJob.id : null)
  const lastNewspicArticleIdRef = React.useRef(article.id)
  if (lastNewspicArticleIdRef.current !== article.id) {
    lastNewspicArticleIdRef.current = article.id
    handledNewspicJobRef.current = newspicJob?.status === 'succeeded' ? newspicJob.id : null
    autoRehealNewspicJobRef.current = null
  }
  React.useEffect(() => {
    if (!newspicJob?.id || newspicJob.status !== 'succeeded') return
    if (handledNewspicJobRef.current === newspicJob.id) return
    handledNewspicJobRef.current = newspicJob.id
    setNewspicTextOnlySubmit(false)
    if (newspicJob.updated && newspicJob.textOnly) {
      toast('已原地同步贴图文案（复用全部图卡），去后台「草稿箱」查看')
    } else if (newspicJob.updated) {
      toast('已更新公众号贴图草稿，去后台「草稿箱」查看')
    } else {
      toast('贴图已推送至公众号草稿箱，去后台「草稿箱」查看')
    }
  }, [newspicJob?.id, newspicJob?.status, newspicJob?.updated, newspicJob?.textOnly])

  const busy = Boolean(repair) || pending === 'derive/xhs'
    || Boolean(xhsJob)
    || Boolean(pending?.startsWith('derive/xhs/card/'))
    || pending === 'derive/xhs/select'
    || pending === 'derive/xhs/delete-run'
    || pending === 'derive/update'
    || pending === 'derive/delete'
    || packing
    || pushingNewspic
  const archived = Boolean(article.archivedAt)
  // 页面条：本版在后台生成时保存会 409，所有页面操作一起锁住
  const runGenerating = pageOpsReady && versionGenerating(article.newspicWorkJob, activeRunId)
  const pageOpsLocked = !pageOpsReady || pageOpBusy || busy || archived || runGenerating
  // 页面条缩略图：整套样式（去掉 cards）不变就复用同一个对象，改某页只重画那一页的缩略图
  const thumbStyleKey = pageOpsReady && draft ? JSON.stringify({ ...draft, cards: undefined }) : ''
  const thumbStyle = React.useMemo(() => (thumbStyleKey ? JSON.parse(thumbStyleKey) : null), [thumbStyleKey])
  const stalePageIds = pageOpsReady ? liveStaleIds(activeRun?.stalePageIds, cards) : []
  const brandHiddenOnLast = pageOpsReady && lastPageHidesBrand(runPages, activeRun?.outlineSnapshot?.brandSnapshot ?? activeRun?.brandSnapshot)
  // 协作派出的页拿到 HTML 后自然不再是占位页
  const collabIds = collabDrawingIds.filter(id => cards.some(c => c?.id === id && !c.html))
  const pagePlaceholder = id => placeholderState({ job: article.newspicWorkJob, runId: activeRunId, pageId: id, drawingIds: repair?.ids ?? [], collabIds })
  const showPagePlaceholder = card => pageOpsReady && !card?.html && !isImagePageId(card?.id)

  const updateDraft = updater => {
    if (!draft) return
    const next = updater(draft)
    setDeriveDraft(article.id, 'xhs', {
      baseVersion: recordVersion(record),
      payload: next,
    }, activeRunId)
  }

  const updateCard = (idx, patch) => {
    updateDraft(prev => ({
      ...prev,
      cards: prev.cards.map((card, i) => (i === idx ? { ...card, ...patch } : card)),
    }))
  }

  const updateTweaks = patch => {
    updateDraft(prev => ({
      ...prev,
      tweaks: { ...DEFAULT_XHS_TWEAKS, ...(prev.tweaks || {}), ...patch },
    }))
  }

  // 配色主题与版式 HTML 完全正交：切换配色仅更新 --xhs-* CSS 变量，绝不覆盖卡片 HTML
  const switchStylePreset = presetId => {
    updateDraft(prev => ({
      ...prev,
      tweaks: applyXhsPresetSwitch(prev.tweaks, presetId),
    }))
  }

  const appendRefImages = async (fileList, { max, currentCount, setter, label }) => {
    const files = [...(fileList || [])].filter(Boolean)
    if (!files.length) return
    const remaining = Math.max(0, max - currentCount)
    if (remaining <= 0) {
      toast(`${label}最多上传 ${max} 张参考图，请先移除已有图片`, true)
      return
    }
    const added = []
    for (const file of files.slice(0, remaining)) {
      try {
        const dataUrl = await compressReferenceImageFile(file)
        if (dataUrl) added.push(dataUrl)
      } catch (err) {
        toast(err.message || '参考图处理失败', true)
      }
    }
    if (added.length) {
      setter(prev => [...prev, ...added].slice(0, max))
      if (modelSupportsImages === false) {
        toast(`已添加 ${added.length} 张参考图（当前模型不支持识图，建议切换支持视觉的模型）`)
      } else {
        toast(`已添加 ${added.length} 张${label}参考图`)
      }
    }
  }

  const executeRedesignCard = async (index, customPrompt = '', { saveFirst = false, referenceImages = [] } = {}) => {
    if (busy || archived) return
    let targetServerCard = record?.payload?.cards?.[index] || cards[index]
    let expectedDraftCardHash = xhsCardDraftSignature(draftEntry?.payload?.cards?.[index])
    if (saveFirst && draft) {
      const saved = await saveCurrentXhsRun(draft, activeRunId)
      if (!saved) return
      const freshRecord = getState().data?.current?.derivatives?.find(item => item.platform === 'xhs') ?? null
      targetServerCard = freshRecord?.payload?.cards?.[index] || targetServerCard
      expectedDraftCardHash = ''
    }
    if (!targetServerCard) return
    if (article.isStandaloneWork) {
      await redrawWorkPages([targetServerCard.id], { cardPrompt: customPrompt, pages: String(index + 1) })
      setSelectedIndex(index)
      setCardPrompt('')
      return
    }
    const res = await redesignXhsCard({
      id: article.id,
      cardIndex: index,
      cardPrompt: customPrompt,
      styleReferenceIndex: reference === index ? null : reference,
      referenceImages,
      baseCardHash: cardContentVersion(targetServerCard),
      expectedDraftCardHash,
      runId: activeRunId,
    })
    if (res.ok && !res.collab) {
      setSelectedIndex(index)
      setSelectedElId('root')
      setCardPrompt('')
      setCardPasteOver(null)
      setCardRefImages([])
      if (res.localChanged && res.card) {
        setPendingRedesignOffer({ index, card: res.card })
        toast(`第 ${index + 1} 页在等待期间有新修改，已保留你的草稿，可在上方选择采用新版`)
      } else {
        setPendingRedesignOffer(prev => (prev?.index === index ? null : prev))
        toast(`已重设计第 ${index + 1} 页卡片（其余页面保持不变）`)
      }
    }
  }

  const handleRedesignCard = async (index, customPrompt = '', referenceImages = []) => {
    const serverCard = record?.payload?.cards?.[index] || cards[index]
    if (!serverCard || busy || archived) return
    if (isImageCardAt(index)) {
      toast('图片页不需要 AI 出图')
      return
    }
    const promptLen = charCount(customPrompt)
    if (promptLen > DERIVE_LIMITS.xhs.cardPrompt) {
      toast(`单页重绘提示词超出 ${DERIVE_LIMITS.xhs.cardPrompt} 字上限（当前 ${promptLen} 字，多出 ${promptLen - DERIVE_LIMITS.xhs.cardPrompt} 字），未自动截断，请精简后再重做。`, true)
      return
    }
    if (hasUnsavedXhsCardDraft(record, draftEntry, index)) {
      setRedesignConfirm({ index, cardPrompt: customPrompt, referenceImages })
      return
    }
    await executeRedesignCard(index, customPrompt, { referenceImages })
  }

  // 独立作品的单页重绘与补绘走作品渲染任务：只重画目标页，按该版本的大纲快照合并回同一版本
  const redrawWorkPages = async (pageIds, { cardPrompt = '', pages = '' } = {}) => {
    const ids = pageIds.filter(Boolean)
    if (!ids.length) {
      toast('这一页缺少页 ID，无法单独重绘；请整套重新生成后再试', true)
      return
    }
    setRepair({ page: pages, ids })
    try {
      const res = await renderNewspicWorkAction({ workId: article.workId || article.id, runId: activeRunId, targetPageIds: ids, cardPrompt, wait: true })
      if (res?.collab) {
        // 零 key 协作没有本机任务：记下已派出的页，占位页保持「出图中」，免得误点重试再派一次
        setCollabDrawingIds(prev => [...new Set([...prev, ...ids])])
        return
      }
      if (res?.status === 'completed') toast(`已重绘第 ${pages} 页（其余页面保持不变）`)
      else toast(`重绘未全部完成（${res?.status || '未知状态'}），可稍后再试`, true)
    } catch (err) {
      toast(err?.message || '重绘失败', true)
    } finally {
      setRepair(null)
    }
  }

  const repairMissingPages = async () => {
    if (busy || archived || repairGuard.current || !repairable.length) return
    if (article.isStandaloneWork) {
      await redrawWorkPages(repairable.map(i => cards[i]?.id), { pages: repairable.map(i => i + 1).join('、') })
      return
    }
    const batch = {}
    if (singleRepair) {
      await executeRedesignCard(repairable[0])
      return
    }
    repairGuard.current = batch
    let completed = 0
    try {
      for (const index of repairable) {
        const state = getState()
        const current = state.data?.current
        const live = current?.derivatives?.find(item => item.platform === 'xhs')
        if (repairGuard.current !== batch || current?.id !== article.id || live?.id !== activeRunId || current.archivedAt) break
        const target = live.payload.cards[index]
        const local = state.deriveDrafts?.[deriveDraftKey(article.id, 'xhs', activeRunId)]
        if (!target || target.html || hasUnsavedXhsCardDraft(live, local, index)) continue
        setRepair({ page: index + 1 })
        const result = await redesignXhsCard({
          id: article.id, cardIndex: index, runId: activeRunId,
          repairOnly: true, baseCardHash: cardContentVersion(target),
          expectedDraftCardHash: xhsCardDraftSignature(local?.payload?.cards?.[index] || target),
        })
        if (result.collab || result.conflict || repairGuard.current !== batch) break
        if (result.localChanged) {
          setPendingRedesignOffer({ index, card: result.card })
          toast('补绘期间有本地修改，已暂停并保留草稿')
          return
        }
        if (result.ok) completed++
      }
      if (repairGuard.current === batch) toast(`已补绘 ${completed} / ${repairable.length} 页`, completed !== repairable.length)
    } finally {
      if (repairGuard.current === batch) repairGuard.current = null
      setRepair(null)
    }
  }

  const mutateSelectedElement = mutation => {
    const rootEl = artboardRefs.current[safeSelected]
    if (!rootEl) return
    annotateArtboardDom(rootEl)
    const nextHtml = applyElementMutation(rootEl, selectedElId, mutation)
    if (mutation.type === 'delete-element') {
      setSelectedElId('root')
    }
    updateCard(safeSelected, { html: nextHtml })
  }

  const rebuildCardHtml = (idx, overrideCard = null) => {
    const targetCard = overrideCard || cards[idx]
    if (!targetCard) return
    const freshHtml = synthesizeCardHtml(targetCard, {
      index: idx,
      total: cards.length,
      author,
      palette,
      deckStyle,
      tweaks,
      designPrompt: draft?.designPrompt || '',
      artDirection: draft?.artDirection || null,
    })
    updateCard(idx, { ...(overrideCard || {}), html: freshHtml, visualMatch:undefined })
    setSelectedElId('root')
  }

  const rebuildAllCardsHtml = () => {
    if (!cards.length) return
    updateDraft(prev => ({
      ...prev,
      // 图片页是用户整页图，重排整套时原样保留
      cards: prev.cards.map((card, idx) => (isImagePageId(card?.id) ? card : {
        ...card,
        visualMatch:undefined,
        html: synthesizeCardHtml(card, {
          index: idx,
          total: prev.cards.length,
          author,
          palette,
          deckStyle,
          tweaks,
          designPrompt: prev?.designPrompt || '',
          artDirection: prev?.artDirection || null,
        }),
      })),
    }))
    setSelectedElId('root')
    toast('已按 Claude Design 布局重排全部卡片')
  }

  const addTagsFromInput = () => {
    const tokens = tagInput.split(/[\s,，、#]+/).map(t => t.trim()).filter(Boolean)
    if (!tokens.length) return
    updateDraft(prev => {
      const next = [...prev.tags]
      for (const t of tokens) {
        if (!next.includes(t) && next.length < DERIVE_LIMITS.xhs.tags[1]) next.push(t)
      }
      return { ...prev, tags: next }
    })
    setTagInput('')
  }

  const removeTag = tag => {
    updateDraft(prev => ({ ...prev, tags: prev.tags.filter(t => t !== tag) }))
  }

  const addCoverTagsFromInput = () => {
    if (!selectedCard) return
    const maxCoverTags = DERIVE_LIMITS.xhs.coverTags ?? 4
    const tokens = coverTagInput.split(/[\s,，、#]+/).map(t => t.trim()).filter(Boolean)
    if (!tokens.length) return
    const next = [...(selectedCard.tags ?? [])]
    for (const t of tokens) {
      if (!next.includes(t) && next.length < maxCoverTags) next.push(t)
    }
    const nextCard = { ...selectedCard, tags: next }
    rebuildCardHtml(safeSelected, nextCard)
    setCoverTagInput('')
  }

  const applyImageToCard = (imageUrl, caption = '') => {
    const rootEl = artboardRefs.current[safeSelected]
    const framing = selectedCard?.imageFraming || inspector?.imageFraming || undefined
    if (rootEl) {
      annotateArtboardDom(rootEl)
      const nextHtml = applyElementMutation(rootEl, selectedElId, {
        type: 'set-image',
        src: imageUrl,
        caption: caption || selectedCard?.heading || '实拍配图',
        framing,
      })
      updateCard(safeSelected, { imageUrl, html: nextHtml })
    } else {
      const nextCard = { ...selectedCard, imageUrl }
      rebuildCardHtml(safeSelected, nextCard)
    }
  }

  const updateCardImageFraming = patch => {
    if (!selectedCard) return
    const baseFraming = inspector?.imageFraming || selectedCard.imageFraming || {
      fit: 'cover',
      posX: 50,
      posY: 50,
      zoom: 100,
      panX: 0,
      panY: 0,
    }
    const nextFraming = { ...baseFraming, ...patch }
    const rootEl = artboardRefs.current[safeSelected]
    if (rootEl) {
      annotateArtboardDom(rootEl)
      const nextHtml = applyElementMutation(rootEl, selectedElId, {
        type: 'image-framing',
        framing: nextFraming,
      })
      updateCard(safeSelected, { imageFraming: nextFraming, html: nextHtml })
    } else {
      rebuildCardHtml(safeSelected, { ...selectedCard, imageFraming: nextFraming })
    }
  }

  const handleViewportMouseDown = (index, event) => {
    if (event.button !== 0 || canvasTool === 'hand' || spacePressed) return
    const rootEl = artboardRefs.current[index]
    if (!rootEl) return
    const realTarget = resolveShadowTarget(event, rootEl)
    const imgEl = realTarget?.tagName === 'IMG' ? realTarget : null
    if (!imgEl || isImageCardAt(index)) return

    event.preventDefault()
    if (index !== safeSelected) {
      setSelectedIndex(index)
    }
    annotateArtboardDom(rootEl)
    const cdId = imgEl.getAttribute('data-cd-id') || 'root'
    setSelectedElId(cdId)
    setPanelMode('card')

    const startX = event.clientX
    const startY = event.clientY
    const startFraming = readDomImageFraming(imgEl) || {
      fit: 'cover',
      posX: 50,
      posY: 50,
      zoom: 100,
      panX: 0,
      panY: 0,
    }
    const imgRect = imgEl.getBoundingClientRect()
    let latestFraming = startFraming
    let moved = false

    const onMouseMove = moveEv => {
      const dx = moveEv.clientX - startX
      const dy = moveEv.clientY - startY
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !moved) return
      moved = true

      // 往左拖（dx < 0）时，焦点 X 增大（向 100% 移动），从而把图片往左拉、露出右侧人物
      const pctDeltaX = Math.round((-dx / Math.max(80, imgRect.width)) * 100)
      const pctDeltaY = Math.round((-dy / Math.max(80, imgRect.height)) * 100)
      const rawPosX = startFraming.posX + pctDeltaX
      const rawPosY = startFraming.posY + pctDeltaY

      if (startFraming.fit === 'cover' && startFraming.zoom === 100 && startFraming.panX === 0 && startFraming.panY === 0) {
        latestFraming = {
          ...startFraming,
          posX: Math.max(0, Math.min(100, rawPosX)),
          posY: Math.max(0, Math.min(100, rawPosY)),
        }
      } else {
        const artDx = Math.round(dx / Math.max(0.15, zoom))
        const artDy = Math.round(dy / Math.max(0.15, zoom))
        latestFraming = {
          ...startFraming,
          panX: Math.max(-400, Math.min(400, startFraming.panX + artDx)),
          panY: Math.max(-400, Math.min(400, startFraming.panY + artDy)),
        }
      }
      applyDomImageFraming(imgEl, latestFraming)
    }

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      if (!moved) return
      const nextHtml = serializeArtboardHtml(rootEl)
      updateCard(index, { imageFraming: latestFraming, html: nextHtml })
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const handleLocalImageSelect = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const dataUrl = await compressImageFileToDataUrl(file)
      if (dataUrl) {
        applyImageToCard(dataUrl, file.name.replace(/\.[^.]+$/, ''))
        toast('已将截图嵌入当前卡片画布')
      }
    } catch (err) {
      toast(err.message || '图片处理失败', true)
    }
  }

  const saveCurrentXhsRun = async (payloadToSave, targetRunId = activeRunId, { outlineSnapshot } = {}) => {
    if (article.isStandaloneWork) {
      try {
        const currentRun = xhsRuns.find(r => r.id === targetRunId) || activeRun || { id: targetRunId || undefined }
        await saveNewspicRunAction({
          workId: article.workId || article.id,
          expectedRev: article.rev,
          run: { ...currentRun, ...(outlineSnapshot ? { outlineSnapshot } : {}), payload: payloadToSave, editedAt: new Date().toISOString() },
          setActive: true,
        })
        clearDeriveDraft(article.id, 'xhs', targetRunId)
        return true
      } catch (err) {
        toast(err?.message || '保存独立贴图失败', true)
        // 版本冲突 / 正在生成：拉回最新作品，按最新状态再操作
        if (err?.status === 409) void openNewspicWork(article.workId || article.id).catch(() => {})
        return false
      }
    }
    return saveDerivative({ id: article.id, platform: 'xhs', payload: payloadToSave, runId: targetRunId })
  }

  // 页面操作：以当前草稿 cards（含未保存修改）+ 本版大纲快照为一对，整版保存；成功返回新的一对
  const savePagePair = async (op, doneText) => {
    if (!draft || archived) return null
    let next
    try {
      next = op({ outlineSnapshot: activeRun?.outlineSnapshot, cards })
    } catch (err) {
      toast(err?.message || '页面操作失败', true)
      return null
    }
    const ok = await saveCurrentXhsRun({ ...draft, cards: next.cards }, activeRunId, { outlineSnapshot: next.outlineSnapshot })
    if (ok && doneText) toast(doneText)
    return ok ? next : null
  }

  // 同一时刻只跑一个页面操作（含上传、导入、AI 新页启动出图）
  const withPageOp = async fn => {
    if (pageOpBusyRef.current) {
      toast('上一步还在处理，请稍候')
      return undefined
    }
    pageOpBusyRef.current = true
    setPageOpBusy(true)
    // 页序可能变：待放的图和待裁切目标都按旧页码记的，先清掉
    setLibraryChoice(null)
    setPageCrop(null)
    try {
      return await fn()
    } finally {
      pageOpBusyRef.current = false
      setPageOpBusy(false)
    }
  }

  // target: { mode: 'replace' | 'insert', index }；insert 插在 index 之后并选中新页
  const commitPageImage = async (target, { hash, url }) => {
    if (target.mode === 'insert') {
      const next = await savePagePair(pair => insertImagePage(pair, target.index, { id: newPageId(pair), hash, url }), `已在第 ${target.index + 2} 页加入图片页`)
      if (next) setSelectedIndex(target.index + 1)
      return
    }
    await savePagePair(pair => replaceWithImagePage(pair, target.index, { hash, url }), `第 ${target.index + 1} 页已换成整页图片`)
  }

  // 图片不是 3:4 时先按 3:4 裁切，裁好的图再进贴图素材池
  const placePageImage = async (target, asset) => {
    if (!pageFitLabel(asset.width, asset.height).fits) {
      setPageCrop({ ...target, runId: activeRunId, src: wechatImageFetchUrl(asset.url) })
      return
    }
    await commitPageImage(target, asset)
  }

  const restoreImagePage = index => withPageOp(() =>
    savePagePair(pair => restoreReplacedPage(pair, index), `第 ${index + 1} 页已恢复原页`))

  const fillPageWithImage = (index, asset) => withPageOp(() => placePageImage({ mode: 'replace', index }, asset))

  const handlePageCropApply = dataUrl => withPageOp(async () => {
    const target = pageCrop
    setPageCrop(null)
    if (!target || target.runId !== activeRunId) return
    try {
      const [head, b64] = dataUrl.split(',')
      const blob = new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: head.slice(5).split(';')[0] })
      const { asset } = await uploadNewspicAssetAction(blob)
      await commitPageImage(target, asset)
    } catch (err) {
      toast(err?.message || '上传裁切后的图片失败', true)
    }
  })

  const handleLibraryPick = async item => {
    const index = safeSelected
    if (libraryPickerOpen === 'insert') {
      await withPageOp(async () => {
        let asset
        try {
          ;({ asset } = await importLibraryImageAction(item.id))
        } catch (err) {
          toast(err?.message || '图库图片导入失败', true)
          return
        }
        setLibraryPickerOpen(false)
        await placePageImage({ mode: 'insert', index }, asset)
      })
      return
    }
    let asset
    try {
      ;({ asset } = await importLibraryImageAction(item.id))
    } catch (err) {
      toast(err?.message || '图库图片导入失败', true)
      return
    }
    setLibraryPickerOpen(false)
    if (pageOpsReady && selectedIsImagePage) await fillPageWithImage(index, asset)
    else if (pageOpsReady) setLibraryChoice({ runId: activeRunId, index, asset })
    else applyImageToCard(asset.url, item.title)
  }

  const handlePageUpload = event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const index = safeSelected
    void withPageOp(async () => {
      let asset
      try {
        ;({ asset } = await uploadNewspicAssetAction(file))
      } catch (err) {
        toast(err?.message || '上传图片失败', true)
        return
      }
      if (asset?.kind && asset.kind !== 'image') {
        toast('请选择图片文件', true)
        return
      }
      await placePageImage({ mode: 'insert', index }, asset)
    })
  }

  const handleMovePage = (from, to) => withPageOp(async () => {
    const next = await savePagePair(pair => moveRunPage(pair, from, to))
    if (next) setSelectedIndex(to)
  })

  const handleDeletePage = index => withPageOp(async () => {
    const next = await savePagePair(pair => removeRunPage(pair, index), `已删除第 ${index + 1} 页`)
    if (next) setSelectedIndex(Math.min(index, next.cards.length - 1))
  })

  // AI 新页：先存占位页，再只画这一页（不等出图结束就放开页面操作，出图期间按「生成中」锁住）
  const handleAddAiPage = ({ body, assetIds }) => withPageOp(async () => {
    const index = safeSelected
    const id = newPageId({ outlineSnapshot: activeRun?.outlineSnapshot, cards })
    // 先记成「出图中」，免得存好占位页到任务启动之间闪一下「出图失败」
    setRepair({ page: String(index + 2), ids: [id] })
    const next = await savePagePair(pair => insertAiPage(pair, index, { id, body, assetIds }))
    if (!next) {
      setRepair(null)
      return
    }
    setAiPageOpen(false)
    setSelectedIndex(index + 1)
    void redrawWorkPages([id], { pages: String(index + 2) })
  })

  const redrawStalePages = () => {
    const ids = [...stalePageIds]
    void redrawWorkPages(ids, { pages: ids.map(id => cards.findIndex(c => c.id === id) + 1).join('、') })
  }

  const handleSave = async () => {
    if (!draft) return
    const ok = await saveCurrentXhsRun(draft, activeRunId)
    if (ok) toast('已保存图卡修改')
  }

  const handleSelectRun = async (runId, { exitCompare = false } = {}) => {
    if (!runId || busy || archived) return
    const target = xhsRuns.find(r => r.id === runId)
    if (runId !== activeRunId) {
      let ok = false
      if (article.isStandaloneWork) {
        try {
          await selectNewspicRunAction({ workId: article.workId || article.id, expectedRev: article.rev, runId })
          ok = true
        } catch (err) {
          toast(err?.message || '切换版本失败', true)
        }
      } else {
        ok = await selectXhsRun({ id: article.id, runId })
      }
      if (!ok) return
      toast(`已切换至「${target?.styleLabel || '历史版本'}」`)
    }
    setSelectedIndex(0)
    setSelectedElId('root')
    setPanelMode('card')
    setHistoryPopoverOpen(false)
    if (exitCompare) {
      switchStageMode('grid')
      setInspectorOpen(true)
    }
  }

  const toggleCompareRun = runId => {
    const currentIds = comparedRuns.map(r => r.id)
    if (currentIds.includes(runId)) {
      if (currentIds.length <= 1) {
        toast('对比视图至少需要保留 1 套版本')
        return
      }
      setComparedRunIds(currentIds.filter(id => id !== runId))
      return
    }
    if (currentIds.length >= maxCompareRuns) {
      toast(`同屏最多对比 ${maxCompareRuns} 套风格，请先取消勾选一套`, true)
      return
    }
    setComparedRunIds([...currentIds, runId])
  }

  const downloadRunCard = async (index, targetRun = activeRun, targetPayload = draft) => {
    const targetCards = targetPayload?.cards ?? []
    const card = targetCards[index]
    if (!card || exportingCards) return
    const targetRenderOpts = buildXhsRenderOptions(targetPayload || {}, {
      index,
      total: targetCards.length,
      palette,
      author,
    })
    setDownloadingCard(`${targetRun?.id ?? 'active'}:${index}`)
    try {
      const { blob, extension } = await renderCardDownload(card, {
        ...targetRenderOpts,
        deckStyle: XHS_DECK_STYLES.includes(targetRenderOpts.deckStyle) ? targetRenderOpts.deckStyle : 'tech',
      })
      const num = String(index + 1).padStart(2, '0')
      const styleSuffix = xhsRuns.length > 1 && targetRun?.styleLabel ? `-${safeFileBase(targetRun.styleLabel)}` : ''
      const saved = await downloadBlob(blob, `${safeFileBase(targetPayload.title || article.title)}${styleSuffix}-${num}.${extension}`)
      if (saved?.displayPath) toast(`已保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else if (saved?.method === 'host') toast(`已导出 ${saved.filename}`)
    } catch (err) {
      toast(err.message || '导出图片失败', true)
    } finally {
      setDownloadingCard(null)
    }
  }

  const downloadOneCard = index => downloadRunCard(index, activeRun, draft)

  const downloadRunZip = async (targetRun = activeRun, targetPayload = draft) => {
    const targetCards = targetPayload?.cards ?? []
    if (!targetCards.length || exportingCards) return
    const targetRenderBase = buildXhsRenderOptions(targetPayload || {}, {
      total: targetCards.length,
      palette,
      author,
    })
    const targetDeckStyle = XHS_DECK_STYLES.includes(targetRenderBase.deckStyle) ? targetRenderBase.deckStyle : 'tech'
    setPacking(true)
    setExportingRunId(targetRun?.id ?? 'active')
    try {
      const base = safeFileBase(targetPayload.title || article.title)
      const styleSuffix = xhsRuns.length > 1 && targetRun?.styleLabel ? `-${safeFileBase(targetRun.styleLabel)}` : ''
      const files = new Array(targetCards.length)
      const concurrency = Math.min(3, targetCards.length)
      let cursor = 0
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < targetCards.length) {
          const i = cursor++
          const { blob, extension } = await renderCardDownload(targetCards[i], {
            ...targetRenderBase,
            index: i,
            deckStyle: targetDeckStyle,
          })
          const data = new Uint8Array(await blob.arrayBuffer())
          files[i] = { name: `${base}${styleSuffix}-${String(i + 1).padStart(2, '0')}.${extension}`, data }
        }
      }))
      const zipBytes = createZip(files)
      const saved = await downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), `${base}${styleSuffix}-${newspic ? '公众号贴图' : '小红书卡片'}.zip`)
      if (saved?.displayPath) toast(`已打包 ${files.length} 张卡片并保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else toast(`已打包 ${files.length} 张卡片`)
    } catch (err) {
      toast(err.message || '打包卡片失败', true)
    } finally {
      setPacking(false)
      setExportingRunId(null)
    }
  }

  const downloadAllZip = () => downloadRunZip(activeRun, draft)

  const handleDismissNewspic = React.useCallback(() => {
    newspicSessionRef.current += 1
    setNewspicRender(null)
    setNewspicTextOnlySubmit(false)
    revokeNewspicPreviews()
    if (newspicJob?.id) {
      void dismissWechatNewspicDraft({ id: article.id, jobId: newspicJob.id })
    }
  }, [article.id, newspicJob?.id, revokeNewspicPreviews])

  const pushRunToNewspic = async (targetRun = activeRun, targetPayload = draft, { forceFullRender = false } = {}) => {
    const targetCards = targetPayload?.cards ?? []
    if (!targetCards.length || busy || archived || exportingCards) return
    if (!mpReady) {
      toast('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret')
      setState({ dialog: 'settings', settingsPage: 'mp' })
      return
    }
    if (targetCards.length > 20) {
      toast('公众号贴图最多支持 20 张图片，请精简卡片页数后再推送', true)
      return
    }
    const targetRunId = targetRun?.id || activeRunId || ''
    lastNewspicRunIdRef.current = targetRunId
    const hasUnsaved = Boolean(deriveDrafts[deriveDraftKey(article.id, 'xhs', targetRunId)])
    if (hasUnsaved) {
      const saved = await saveCurrentXhsRun(targetPayload, targetRunId)
      if (!saved) return
    }
    if (newspicJob?.id && newspicJob.status !== 'running') {
      void dismissWechatNewspicDraft({ id: article.id, jobId: newspicJob.id })
    }
    revokeNewspicPreviews()

    const session = ++newspicSessionRef.current
    const targetDeckStyle = XHS_DECK_STYLES.includes(targetPayload?.deckStyle) ? targetPayload.deckStyle : 'tech'
    const targetTweaks = { ...DEFAULT_XHS_TWEAKS, ...(targetPayload?.tweaks || {}) }
    const labels = targetCards.map((card, idx) => `${String(idx + 1).padStart(2, '0')} · ${CARD_KIND_LABELS[card?.kind] || '卡片'}`)
    const plan = planNewspicIncrementalPush({
      cards: targetCards,
      run: targetRun,
      mpAppId,
      palette,
      author,
      deckStyle: targetDeckStyle,
      tweaks: targetTweaks,
      customCss: targetPayload?.customCss || '',
      designPrompt: targetPayload?.designPrompt || '',
      artDirection: targetPayload?.artDirection || null,
      forceFullRender,
    })

    const resolvedTitle = String(targetPayload?.title || article.title || '未命名').trim()
    const content = xhsNewspicContent({
      body: targetPayload?.body ?? '',
      tags: targetPayload?.tags ?? [],
      fallbackTitle: resolvedTitle,
    })

    // 仅文案/标题/话题变更：全部卡片逻辑指纹命中已存永久素材，0 重绘 0 重传，秒级原地更新
    if (plan.textOnly) {
      setNewspicRender(null)
      setNewspicTextOnlySubmit(true)
      const manifestBytes = new TextEncoder().encode(JSON.stringify({
        ...(article.isStandaloneWork ? { workId: article.workId || article.id } : { id: article.id }),
        runId: targetRunId,
        title: resolvedTitle,
        content,
        warnings: [],
        cards: plan.items.map(item => ({
          label: labels[item.index],
          cardKey: item.cardKey,
          reuseMediaId: item.saved.mediaId,
          ...(item.saved.format ? { format: item.saved.format } : {}),
          ...(item.saved.finalBytes ? { finalBytes: item.saved.finalBytes } : {}),
          ...(item.saved.compressed ? { compressed: true } : {}),
        })),
      }))
      const zipBytes = createZip([{ name: 'manifest.json', data: manifestBytes }])
      if (newspicSessionRef.current !== session) return
      const res = await startWechatNewspicDraft(
        new Blob([zipBytes], { type: 'application/zip' }),
        article.isStandaloneWork ? { workId: article.workId || article.id, accountId: mpAccountId } : { id: article.id, accountId: mpAccountId },
      )
      if (!res?.ok) setNewspicTextOnlySubmit(false)
      return
    }

    setNewspicTextOnlySubmit(false)
    const sizes = targetCards.map((_, idx) => plan.items[idx]?.saved?.finalBytes ?? null)
    const previewList = new Array(targetCards.length).fill('')
    const startedAt = Date.now()
    const dirtyIndices = plan.dirtyIndices
    const renderedIndices = []
    let completedCount = 0

    setNewspicRender({
      active: true,
      failed: false,
      error: null,
      startedAt,
      runId: targetRunId,
      done: 0,
      total: targetCards.length,
      renderTotal: dirtyIndices.length,
      reusedIndices: plan.reusedIndices,
      renderedIndices: [],
      labels,
      sizes: [...sizes],
    })

    const renderedFiles = new Map()
    const concurrency = Math.min(3, dirtyIndices.length)
    let cursor = 0
    try {
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < dirtyIndices.length) {
          const i = dirtyIndices[cursor++]
          if (newspicSessionRef.current !== session) return
          const newspicRenderOpts = buildXhsRenderOptions(targetPayload || {}, {
            index: i,
            total: targetCards.length,
            palette,
            author,
            deckStyle: targetDeckStyle,
            tweaks: targetTweaks,
          })
          const { blob, extension } = await renderCardDownload(targetCards[i], newspicRenderOpts)
          if (newspicSessionRef.current !== session) return
          const data = new Uint8Array(await blob.arrayBuffer())
          const objUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(blob)
            : ''
          if (newspicSessionRef.current !== session) {
            if (objUrl) {
              try { URL.revokeObjectURL(objUrl) } catch {}
            }
            return
          }
          previewList[i] = objUrl
          newspicPreviewsRef.current = [...previewList]
          sizes[i] = data.byteLength
          completedCount += 1
          renderedIndices.push(i)
          const num = String(i + 1).padStart(2, '0')
          renderedFiles.set(i, { file: `card-${num}.${extension}`, label: labels[i], data })
          setNewspicPreviews([...previewList])
          setNewspicRender({
            active: true,
            failed: false,
            error: null,
            startedAt,
            runId: targetRunId,
            done: completedCount,
            total: targetCards.length,
            renderTotal: dirtyIndices.length,
            reusedIndices: plan.reusedIndices,
            renderedIndices: [...renderedIndices],
            labels,
            sizes: [...sizes],
          })
        }
      }))
      if (newspicSessionRef.current !== session) return

      const missingPagesList = dirtyIndices
        .filter(idx => !targetCards[idx]?.html)
        .map(idx => idx + 1)
      const clientWarnings = missingPagesList.length
        ? [`第 ${missingPagesList.join('、')} 页尚未生成自由 HTML，已按默认结构化卡片光栅化推送。`]
        : []
      const manifestCards = plan.items.map(item => {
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
        return {
          file: rendered.file,
          label: rendered.label,
          cardKey: item.cardKey,
        }
      })
      const manifestBytes = new TextEncoder().encode(JSON.stringify({
        ...(article.isStandaloneWork ? { workId: article.workId || article.id } : { id: article.id }),
        runId: targetRunId,
        title: resolvedTitle,
        content,
        warnings: clientWarnings,
        cards: manifestCards,
      }))
      const zipBytes = createZip([
        { name: 'manifest.json', data: manifestBytes },
        ...dirtyIndices.map(idx => {
          const item = renderedFiles.get(idx)
          return { name: item.file, data: item.data }
        }),
      ])
      if (newspicSessionRef.current !== session) return
      setNewspicRender(null)
      await startWechatNewspicDraft(
        new Blob([zipBytes], { type: 'application/zip' }),
        article.isStandaloneWork ? { workId: article.workId || article.id, accountId: mpAccountId } : { id: article.id, accountId: mpAccountId },
      )
    } catch (err) {
      if (newspicSessionRef.current !== session) return
      setNewspicRender({
        active: false,
        failed: true,
        error: err?.message || '卡片光栅化失败，请重试',
        startedAt,
        runId: targetRunId,
        done: completedCount,
        total: targetCards.length,
        renderTotal: dirtyIndices.length,
        reusedIndices: plan.reusedIndices,
        renderedIndices: [...renderedIndices],
        labels,
        sizes: [...sizes],
      })
    }
  }

  const handleRetryNewspic = () => {
    const retryRunId = newspicJob?.runId || lastNewspicRunIdRef.current || activeRunId
    const retryRun = xhsRuns.find(r => r.id === retryRunId) || activeRun
    const retryPayload = getRunDisplayPayload(retryRun) || draft
    void pushRunToNewspic(retryRun, retryPayload, { forceFullRender: Boolean(newspicJob?.reusedMediaExpired) })
  }

  React.useEffect(() => {
    if (!newspicJob?.id || newspicJob.status !== 'failed' || !newspicJob.reusedMediaExpired) return
    if (autoRehealNewspicJobRef.current === newspicJob.id) return
    autoRehealNewspicJobRef.current = newspicJob.id
    setNewspicTextOnlySubmit(false)
    const retryRunId = newspicJob.runId || lastNewspicRunIdRef.current || activeRunId
    const retryRun = xhsRuns.find(r => r.id === retryRunId) || activeRun
    const retryPayload = getRunDisplayPayload(retryRun) || draft
    if (!retryPayload?.cards?.length) return
    toast('检测到部分旧贴图素材已在微信后台失效，正自动重新制版补传…')
    void pushRunToNewspic(retryRun, retryPayload, { forceFullRender: true })
  }, [newspicJob?.id, newspicJob?.status, newspicJob?.reusedMediaExpired])

  const generatingXhs = Boolean(xhsJob) || pending === 'derive/xhs'
  const openNotes = () => {
    setPanelMode('notes')
    setInspectorOpen(true)
  }

  const titleCount = charCount(draft?.title ?? '')
  const bodyCount = charCount(draft?.body ?? '')
  const baseKinds = safeSelected === 0
    ? ['cover']
    : safeSelected === cards.length - 1
      ? XHS_CARD_KINDS.filter(k => k !== 'cover')
      : XHS_CARD_KINDS.filter(k => k !== 'cover' && k !== 'end')
  const kindOptions = selectedCard && !baseKinds.includes(selectedCard.kind)
    ? [selectedCard.kind, ...baseKinds]
    : baseKinds
  const badgeMax = DERIVE_LIMITS.xhs.badge ?? 20
  const accentMax = DERIVE_LIMITS.xhs.accent ?? 24
  const calloutMax = DERIVE_LIMITS.xhs.callout ?? 48
  const coverTagMax = DERIVE_LIMITS.xhs.coverTags ?? 4
  const isCardPendingAt = (index, card) => Boolean(
    xhsJob
    && xhsJob.stage === 'designing'
    && !card?.html
    && !(xhsJob.completedCards || []).includes(index),
  )
  const isCardActiveAt = index => (
    Array.isArray(xhsJob?.activeCardIndices)
      ? xhsJob.activeCardIndices.includes(index)
      : xhsJob?.activeCardIndex === index
  )
  const lightboxCard = activeLightbox !== null ? lightboxCards[activeLightbox] : null
  const lightboxPending = activeLightbox !== null && lightboxCard
    ? (activeLightboxRun?.id === activeRunId && isCardPendingAt(activeLightbox, lightboxCard))
    : false
  const visibleIndexes = cards.map((_, i) => i)
  const gridCols = fitGrid({ width: 1, count: cards.length }).cols
  const stageGap = (stageMode === 'row' || stageMode === 'compare') && zoom < 0.2 ? 14 : 18

  const animateCanvasTo = React.useCallback((nextZoom, nextPan, animate = false) => {
    stopCanvasAnim()
    const targetZ = Math.round(nextZoom * 100) / 100
    const targetX = Math.round(nextPan.x)
    const targetY = Math.round(nextPan.y)
    if (!animate) {
      zoomRef.current = targetZ
      panRef.current = { x: targetX, y: targetY }
      setZoom(targetZ)
      setPan({ x: targetX, y: targetY })
      return
    }
    const from = { x: panRef.current.x, y: panRef.current.y, zoom: zoomRef.current }
    const to = { x: targetX, y: targetY, zoom: targetZ }
    if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 && Math.abs(from.zoom - to.zoom) < 0.005) {
      setZoom(targetZ)
      setPan({ x: targetX, y: targetY })
      return
    }
    canvasAnimCancelRef.current = animateValues({
      from,
      to,
      onUpdate: frame => {
        const z = Math.round(frame.zoom * 1000) / 1000
        const x = Math.round(frame.x)
        const y = Math.round(frame.y)
        zoomRef.current = z
        panRef.current = { x, y }
        setZoom(z)
        setPan({ x, y })
      },
      onComplete: () => {
        canvasAnimCancelRef.current = null
        zoomRef.current = targetZ
        panRef.current = { x: targetX, y: targetY }
        setZoom(targetZ)
        setPan({ x: targetX, y: targetY })
      },
    })
  }, [stopCanvasAnim])

  const stageModeRef = React.useRef(stageMode)
  stageModeRef.current = stageMode
  const comparedRunsRef = React.useRef(comparedRuns)
  comparedRunsRef.current = comparedRuns

  const fitCanvas = React.useCallback((modeOverride = stageModeRef.current, countOverride = null, { animate = true, revealIndex = null } = {}) => {
    const el = canvasRef.current
    const cw = el?.clientWidth || 960
    const ch = el?.clientHeight || 700
    const padX = 40
    const padTop = 56
    const padBottom = 84
    const availW = Math.max(240, cw - padX * 2)
    const availH = Math.max(220, ch - padTop - padBottom)
    const totalCount = countOverride ?? Math.max(1, cards.length || 3)
    const clampZoom = (v, min, max) => Math.round(Math.max(min, Math.min(max, v)) * 100) / 100

    let nextZoom = 0.22
    let totalW = 0
    let gridCols = 1
    let totalH = 0
    if (modeOverride === 'compare') {
      const rowsList = comparedRunsRef.current
      const rowCount = Math.max(1, rowsList.length)
      const maxCols = Math.max(1, ...rowsList.map(r => getRunDisplayPayload(r)?.cards?.length || 0), cards.length || 3)
      const gap = maxCols >= 6 ? 14 : 18
      const rowHeaderH = 42
      const cardHeadH = 26
      const rowGap = 28
      const filterBarH = xhsRuns.length > 2 ? 42 : 0
      const zW = (availW - Math.max(0, maxCols - 1) * gap) / (maxCols * 1080)
      const zH = (availH - filterBarH - rowCount * (rowHeaderH + cardHeadH) - Math.max(0, rowCount - 1) * rowGap) / (rowCount * 1440)
      nextZoom = clampZoom(Math.min(zW, zH, 0.28), 0.1, 0.42)
      totalW = maxCols * Math.round(1080 * nextZoom) + Math.max(0, maxCols - 1) * gap
      totalH = filterBarH + rowCount * (rowHeaderH + cardHeadH + Math.round(1440 * nextZoom)) + Math.max(0, rowCount - 1) * rowGap
    } else if (modeOverride === 'grid') {
      const grid = fitGrid({ width: availW, count: totalCount })
      nextZoom = grid.zoom
      totalW = grid.totalWidth
      gridCols = grid.cols
    } else {
      const gap = totalCount >= 6 ? 14 : 18
      const zW = (availW - Math.max(0, totalCount - 1) * gap) / (totalCount * 1080)
      const zH = (availH - 64) / 1440
      nextZoom = clampZoom(Math.min(zW, zH, 0.34), 0.11, 0.52)
      totalW = totalCount * Math.round(1080 * nextZoom) + Math.max(0, totalCount - 1) * gap
      totalH = 26 + Math.round(1440 * nextZoom)
    }
    const nextX = Math.max(24, Math.round((cw - totalW) / 2))
    let nextY = Math.max(padTop, Math.round(padTop + (availH - totalH) / 2))
    if (modeOverride === 'grid') {
      // 大卡片网格顶部对齐，纵向靠平移浏览；缩放后让选中卡片完整落在画布内
      nextY = padTop
      if (revealIndex !== null) {
        const unitH = 30 + Math.round(1440 * nextZoom)
        const rel = Math.floor(revealIndex / gridCols) * (unitH + 24)
        nextY = Math.min(nextY, ch - 24 - rel - unitH)
        nextY = Math.max(nextY, 16 - rel)
      }
    }
    animateCanvasTo(nextZoom, { x: nextX, y: nextY }, animate)
  }, [cards.length, xhsRuns.length, getRunDisplayPayload, animateCanvasTo])

  const zoomAroundPoint = React.useCallback((rawNextZoom, clientPoint = null, { animate = false } = {}) => {
    const prevZ = zoomRef.current
    const nextZ = Math.round(Math.max(0.1, Math.min(1.2, rawNextZoom)) * 100) / 100
    if (nextZ === prevZ) return
    const el = canvasRef.current
    const rect = el?.getBoundingClientRect()
    const cx = clientPoint && rect ? clientPoint.x - rect.left : (rect ? rect.width / 2 : 480)
    const cy = clientPoint && rect ? clientPoint.y - rect.top : (rect ? rect.height / 2 : 340)
    const prevPan = panRef.current
    const ratio = nextZ / Math.max(0.05, prevZ)
    animateCanvasTo(nextZ, {
      x: Math.round(cx - (cx - prevPan.x) * ratio),
      y: Math.round(cy - (cy - prevPan.y) * ratio),
    }, animate)
  }, [animateCanvasTo])

  // 首次加载卡片、切换稿件/版本、进入阶段 1 规划或变更对比集时自动适配画布居中
  const isPlanningStage = xhsJob?.stage === 'planning'
  const compareKey = stageMode === 'compare' ? comparedRuns.map(r => r.id).join(',') : activeRunId
  const fitKey = `${article.id}:${isPlanningStage ? 'planning' : `${compareKey}:${cards.length > 0 ? cards.length : (xhsJob ? 'job' : 'empty')}`}`
  React.useEffect(() => {
    if (xhsJob && stageMode === 'compare') {
      setStageMode('grid')
    }
  }, [Boolean(xhsJob), stageMode])
  React.useLayoutEffect(() => {
    if (!cards.length && !xhsJob) return
    const raf = window.requestAnimationFrame(() => {
      const targetMode = isPlanningStage ? 'row' : stageModeRef.current
      const targetCount = isPlanningStage ? 3 : (cards.length || 3)
      fitCanvas(targetMode, targetCount, { animate: false })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [fitKey, fitCanvas, isPlanningStage])

  // 网格模式下画布宽度变化（如右侧面板开合）时重新铺满，并让选中卡片保持在可视范围内；
  // 等面板收展动画停稳后只铺一次。规划阶段是单行骨架，自有适配，不按网格重铺
  const safeSelectedRef = React.useRef(safeSelected)
  safeSelectedRef.current = safeSelected
  React.useEffect(() => {
    const el = canvasRef.current
    if (!el || stageMode !== 'grid' || typeof ResizeObserver === 'undefined') return undefined
    if (isPlanningStage) return undefined
    let lastW = el.clientWidth
    let timer = 0
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastW) return
      lastW = el.clientWidth
      clearTimeout(timer)
      timer = setTimeout(() => fitCanvas('grid', null, { animate: true, revealIndex: safeSelectedRef.current }), 120)
    })
    ro.observe(el)
    return () => {
      clearTimeout(timer)
      ro.disconnect()
    }
  }, [stageMode, fitCanvas, isPlanningStage])

  // 绑定非 passive 滚轮事件：双指滑动直接 rAF 跟手平移，双指捏合 / Ctrl(Cmd)+滚轮 围绕光标平滑缩放
  React.useEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const onWheel = event => {
      if (event.target?.closest?.('.ws-cd-hud-scrollable')) return
      if (!record && !xhsJob) return
      event.preventDefault()
      stopCanvasAnim()
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.008)
        zoomAroundPoint(zoomRef.current * factor, { x: event.clientX, y: event.clientY }, { animate: false })
      } else {
        applyLivePan(panRef.current.x - event.deltaX, panRef.current.y - event.deltaY)
        clearTimeout(wheelCommitTimerRef.current)
        wheelCommitTimerRef.current = setTimeout(() => {
          setPan({ ...panRef.current })
        }, 120)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [record, xhsJob, zoomAroundPoint, stopCanvasAnim, applyLivePan])

  // 快捷键：按住 Space 临时抓手平移，V 选择，H 抓手，+/- 缩放，0 适配画布
  React.useEffect(() => {
    const isTypingTarget = target => Boolean(
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
    )
    const onKeyDown = event => {
      if (safeLightbox !== null || isTypingTarget(event.target)) return
      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault()
        setSpacePressed(true)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'v' || event.key === 'V') setCanvasTool('select')
        else if (event.key === 'h' || event.key === 'H') setCanvasTool('hand')
        else if (event.key === '=' || event.key === '+') {
          event.preventDefault()
          zoomAroundPoint(zoomRef.current + 0.05, null, { animate: true })
        } else if (event.key === '-') {
          event.preventDefault()
          zoomAroundPoint(zoomRef.current - 0.05, null, { animate: true })
        } else if (event.key === '0') {
          event.preventDefault()
          fitCanvas(stageMode, null, { animate: true })
        }
      }
    }
    const onKeyUp = event => {
      if (event.code === 'Space') setSpacePressed(false)
    }
    const onBlur = () => setSpacePressed(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [safeLightbox, stageMode, fitCanvas, zoomAroundPoint])

  const handleCanvasMouseDown = event => {
    if (!record && !xhsJob) return
    if (event.target?.closest?.('.ws-cd-hud')) return
    const isHand = canvasTool === 'hand' || spacePressed
    const onEmptyBg = !event.target?.closest?.('.ws-cd-viewport, .ws-cd-card-head, .ws-cd-card-foot, button, input, select, textarea, a')
    const shouldPan = event.button === 1 || (event.button === 0 && (isHand || onEmptyBg))
    if (!shouldPan) return

    event.preventDefault()
    stopCanvasAnim()
    const startX = event.clientX
    const startY = event.clientY
    const startPan = { ...panRef.current }
    let moved = isHand || event.button === 1
    if (moved) setIsPanning(true)

    const onMove = moveEv => {
      const dx = moveEv.clientX - startX
      const dy = moveEv.clientY - startY
      if (!moved) {
        if (Math.hypot(dx, dy) < 3) return
        moved = true
        setIsPanning(true)
      }
      applyLivePan(startPan.x + dx, startPan.y + dy)
    }
    const onUp = () => {
      if (moved) {
        setIsPanning(false)
        setPan({ ...panRef.current })
      }
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const switchStageMode = nextMode => {
    setStageMode(nextMode)
    fitCanvas(nextMode, cards.length, { animate: true })
  }

  const zoomPresets = [0.14, 0.18, 0.22, 0.26, 0.32, 0.45, 0.6, 0.8, 1]
  const roundedZoom = Math.round(zoom * 100) / 100
  const zoomOptions = zoomPresets.some(v => Math.abs(v - roundedZoom) < 0.005)
    ? zoomPresets
    : [...zoomPresets, roundedZoom].sort((a, b) => a - b)

  const selectedStyle = selectedPersonalTemplateId ? 'personal' : (resolveXhsLayoutStyle(designPrompt)?.id || 'auto')
  const selectedPersonalTemplate = React.useMemo(
    () => (selectedPersonalTemplateId ? personalTemplates.find(t => t.id === selectedPersonalTemplateId) ?? null : null),
    [personalTemplates, selectedPersonalTemplateId],
  )
  const activeGenerationMode = stylePickerTab === 'personal' && selectedPersonalTemplate
    ? 'personal'
    : (selectedStyle === 'auto' ? 'auto' : 'kit')
  const awaitingPersonalTemplate = stylePickerTab === 'personal' && !selectedPersonalTemplate
  const activePromptInputKey = buildStyleInputKey(
    article.id,
    activeGenerationMode,
    activeGenerationMode === 'personal' ? selectedPersonalTemplate.id : (activeGenerationMode === 'kit' ? selectedStyle : ''),
  )
  const activePromptValue = activeGenerationMode === 'personal'
    ? (stylePromptMap[activePromptInputKey] ?? '')
    : designPrompt
  const updateActivePrompt = nextValue => {
    if (activeGenerationMode === 'personal') {
      setStylePromptMap(prev => ({ ...prev, [activePromptInputKey]: nextValue }))
    } else {
      setDesignPrompt(nextValue)
      setStylePromptMap(prev => ({ ...prev, [activePromptInputKey]: nextValue }))
    }
    if (charCount(nextValue) <= DERIVE_LIMITS.xhs.designPrompt) {
      setDesignPasteOver(null)
    }
  }

  React.useEffect(() => {
    if (!record || promptPopoverOpen || stylePickerTab === 'personal') {
      void loadXhsTemplates()
    }
  }, [record, promptPopoverOpen, stylePickerTab])

  const designPromptCount = charCount(activePromptValue)
  const designPromptOver = designPromptCount > DERIVE_LIMITS.xhs.designPrompt
  const cardPromptCount = charCount(cardPrompt)
  const cardPromptOver = cardPromptCount > DERIVE_LIMITS.xhs.cardPrompt
  const renderPromptBar = () => (
    <div className="ws-cd-prompt-bar" aria-label="视觉设计想法">
      <div className="ws-cd-prompt-head">
        <span className="ws-cd-prompt-label">版式</span>
        <div className="ws-xpt-picker-tabs" role="tablist" aria-label="选择版式来源">
          <button
            type="button"
            role="tab"
            aria-selected={stylePickerTab === 'builtin'}
            className={`ws-xpt-picker-tab ${stylePickerTab === 'builtin' ? 'is-on' : ''}`}
            onClick={() => {
              setStylePickerTab('builtin')
              setSelectedPersonalTemplateId('')
              setDesignPasteOver(null)
            }}
          >
            自由与内置
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stylePickerTab === 'personal'}
            className={`ws-xpt-picker-tab ${stylePickerTab === 'personal' ? 'is-on' : ''}`}
            onClick={() => {
              setStylePickerTab('personal')
              void loadXhsTemplates()
              if (!Array.isArray(newspicWorks)) void loadNewspicWorks({ includeArchived: true }).catch(() => {})
            }}
          >
            我的模板（{personalTemplates.length}）
          </button>
        </div>
      </div>

      {stylePickerTab === 'personal' ? (
        <XhsPersonalTemplateLibrary
          templates={personalTemplates}
          loading={Boolean(xhsTemplatesState?.loading)}
          selectedId={selectedPersonalTemplate?.id || ''}
          disabled={busy || archived}
          onSelect={tpl => {
            setSelectedPersonalTemplateId(tpl?.id || '')
            setDesignPasteOver(null)
          }}
          onLoadDetail={loadXhsTemplateDetail}
          onRename={renameXhsPersonalTemplate}
          onDelete={deleteXhsPersonalTemplate}
          hasSource={src => hasPersonalTemplateSource(src, {
            isStandaloneWork: Boolean(article.isStandaloneWork),
            currentId: article.isStandaloneWork ? (article.workId || article.id) : article.id,
            currentRuns: xhsRuns,
            allArticles,
            newspicWorks,
          })}
          onLocateSource={tpl => {
            setPromptPopoverOpen(false)
            void locatePersonalTemplateSource(tpl, {
              isStandaloneWork: Boolean(article.isStandaloneWork),
              currentId: article.isStandaloneWork ? (article.workId || article.id) : article.id,
              currentRev: article.rev,
              activeRunId,
              getCurrentArticle: () => getState().data?.current ?? null,
              selectArticle: payload => act('articles/select', payload),
              setStudioState: patch => setState(patch),
              selectArticleXhsRun: payload => selectXhsRun(payload),
              openWork: (workId, opts) => openNewspicWork(workId, opts),
              selectWorkRun: payload => selectNewspicRunAction(payload),
              onError: (err, fallback) => toast(err?.message || fallback, true),
            })
          }}
        />
      ) : (
        <div className="ws-style-gallery" role="radiogroup" aria-label="图卡视觉风格模板">
          {DESIGN_PROMPT_CHIPS.map(chip => {
            const active = activeGenerationMode !== 'personal' && selectedStyle === chip.id
            return (
              <button
                key={chip.id}
                data-style={chip.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`ws-style-card ${active ? 'is-on' : ''}`}
                disabled={busy || archived}
                onClick={() => {
                  setSelectedPersonalTemplateId('')
                  const nextKey = buildStyleInputKey(article.id, chip.id === 'auto' ? 'auto' : 'kit', chip.id === 'auto' ? '' : chip.id)
                  if (chip.id === 'auto' && Object.hasOwn(stylePromptMap, nextKey)) {
                    setDesignPrompt(stylePromptMap[nextKey])
                  } else {
                    setDesignPrompt(chip.value)
                  }
                  setDesignPasteOver(null)
                }}
              >
                <div className="ws-style-thumb-frame">
                  <StyleTemplateThumbnail id={chip.id} />
                  {active ? (
                    <span className="ws-style-thumb-check">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                    </span>
                  ) : null}
                </div>
                <span className="ws-style-card-title">{chip.label}</span>
                {chip.id === 'auto' && <span className="ws-style-auto-note">{chip.tagline}</span>}
              </button>
            )
          })}
        </div>
      )}

      {awaitingPersonalTemplate ? (
        personalTemplates.length > 0 ? (
          <p className="ws-cd-vision-hint">{article.isStandaloneWork ? '先在上方点选一套模板，选中后即可生成。' : '先在上方点选一套模板，选中后可直接生成或填写本次补充要求。'}</p>
        ) : null
      ) : article.isStandaloneWork ? null : (
        <>
          <div className="ws-cd-prompt-head">
            <span className="ws-cd-prompt-label is-section">
              {selectedPersonalTemplate
                ? `本次补充要求（可选） · 已选「${selectedPersonalTemplate.name}」`
                : '设计想法（可选）'}
            </span>
            <span
              className={`ws-derive-count ${designPromptOver ? 'is-over' : ''}`}
              aria-live="polite"
            >
              {designPromptCount} / {DERIVE_LIMITS.xhs.designPrompt} 字
            </span>
          </div>
          <textarea
            aria-label={selectedPersonalTemplate ? '本次补充要求（可选）' : '设计想法（可选）'}
            aria-invalid={designPromptOver || undefined}
            className={`ws-cd-prompt-input ${designPromptOver ? 'is-over' : ''}`}
            rows={3}
            placeholder={selectedPersonalTemplate
              ? '比如：这次用暖色落日、少用插画。不写就完整沿用所选模板。'
              : '比如：深色底，大号数字，少用图标。不写就按文章内容自己定。'}
            value={activePromptValue}
            disabled={busy || archived}
            onChange={e => updateActivePrompt(e.target.value)}
            onPaste={event => {
              const files = extractClipboardImageFiles(event)
              if (files.length) {
                event.preventDefault()
                void appendRefImages(files, { max: DERIVE_LIMITS.xhs.referenceImages, currentCount: deckRefImages.length, setter: setDeckRefImages, label: '整套设计' })
                return
              }
              const pastedText = event.clipboardData?.getData('text/plain') || ''
              if (!pastedText) return
              const check = measureXhsPromptPaste({
                currentValue: activePromptValue,
                pastedText,
                selectionStart: event.currentTarget.selectionStart,
                selectionEnd: event.currentTarget.selectionEnd,
                limit: DERIVE_LIMITS.xhs.designPrompt,
              })
              if (check.exceeded) {
                setDesignPasteOver({ count: check.count, over: check.over })
                toast(`粘贴内容超出整套设计提示词 ${check.limit} 字上限（当前 ${check.count} 字，多出 ${check.over} 字），已完整保留未截断，请精简后再生成。`, true)
              } else {
                setDesignPasteOver(null)
              }
            }}
          />
          {designPromptOver ? (
            <p className="ws-cd-prompt-alert" role="alert">
              {designPasteOver
                ? `粘贴内容超出 ${DERIVE_LIMITS.xhs.designPrompt} 字上限（当前 ${designPromptCount} 字，多出 ${designPromptCount - DERIVE_LIMITS.xhs.designPrompt} 字），已完整保留未截断，请精简后再生成。`
                : `设计想法超出 ${DERIVE_LIMITS.xhs.designPrompt} 字上限（当前 ${designPromptCount} 字，多出 ${designPromptCount - DERIVE_LIMITS.xhs.designPrompt} 字），请精简后再生成。`}
            </p>
          ) : null}
          <div className="ws-cd-prompt-row">
            <input
              ref={deckRefInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              onChange={event => {
                const files = event.target.files
                void appendRefImages(files, { max: DERIVE_LIMITS.xhs.referenceImages, currentCount: deckRefImages.length, setter: setDeckRefImages, label: '整套设计' })
                event.target.value = ''
              }}
            />
            <button
              type="button"
              className="ws-btn"
              disabled={busy || archived || deckRefImages.length >= DERIVE_LIMITS.xhs.referenceImages}
              onClick={() => deckRefInputRef.current?.click()}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><polyline points="21 15 16 10 5 21" /></svg>
              添加参考图{deckRefImages.length > 0 ? ` ${deckRefImages.length}/${DERIVE_LIMITS.xhs.referenceImages}` : ''}
            </button>
            <span className="ws-cd-vision-hint">{`最多 ${DERIVE_LIMITS.xhs.referenceImages} 张，也可以直接粘贴截图`}</span>
            {activePromptValue ? (
              <button
                type="button"
                className="ws-link"
                disabled={busy}
                onClick={() => {
                  updateActivePrompt('')
                  setDesignPasteOver(null)
                }}
              >
                清空
              </button>
            ) : null}
          </div>
          {deckRefImages.length > 0 ? (
            <div className="ws-cd-ref-strip" aria-label="已上传的整套设计参考图">
              {deckRefImages.map((src, idx) => (
                <div key={`${idx}-${src.slice(-16)}`} className="ws-cd-ref-thumb">
                  <img src={src} alt={`参考图 ${idx + 1}`} />
                  <button
                    type="button"
                    className="ws-cd-ref-remove"
                    aria-label={`移除第 ${idx + 1} 张参考图`}
                    disabled={busy}
                    onClick={() => setDeckRefImages(prev => prev.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                <span className={`ws-cd-vision-hint ${modelSupportsImages === false ? 'is-warn' : modelSupportsImages === true ? 'is-ok' : ''}`}>
                  {modelSupportsImages === false
                    ? '当前模型看不了图，生成时会忽略参考图。想用参考图请换一个能识图的模型。'
                    : modelSupportsImages === true
                      ? '当前模型能看图，会参考这些图的版式和气质，文字仍按原文。'
                      : '能识图的模型会参考这些图；不能识图的只按文字生成。'}
                </span>
                <button
                  type="button"
                  className="ws-link"
                  style={{ fontSize: '11.5px', alignSelf: 'flex-start' }}
                  disabled={busy}
                  onClick={() => setDeckRefImages([])}
                >
                  清空参考图
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  )

  return (
    <section className="ws-xhs-studio" aria-label="图文画布">
      <div className="ws-xhs-studio-main">
        {record && draft ? (
          <div className="ws-cd-topbar ws-derive-bar">
            <button
              ref={historyTriggerRef}
              type="button"
              className={`ws-xe-btn ws-xe-ver ${historyPopoverOpen ? 'is-on' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={historyPopoverOpen}
              onClick={() => setHistoryPopoverOpen(v => !v)}
            >
              <strong>第 {activeRunOrder} 套</strong>
              <span className="ws-xe-muted ws-xe-ver-sub">· {activeRun?.styleLabel || '当前风格'} · 共 {xhsRuns.length} 套</span>
              <XeIcon d={XE_ICON.chevron} size={14} />
            </button>
            <span className="ws-xe-sep" aria-hidden="true" />

            <button
              ref={paletteTriggerRef}
              type="button"
              className={`ws-xe-btn ${paletteOpen ? 'is-on' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={paletteOpen}
              onClick={() => setPaletteOpen(v => !v)}
            >
              <span className="ws-xe-swatch-dot" style={{ background: currentPreset.accent }} aria-hidden="true" />
              <span>{stageMode === 'compare' ? '当前这套配色：' : '配色：'}{currentPreset.label}</span>
              <XeIcon d={XE_ICON.chevron} size={14} />
            </button>

            <button
              ref={promptTriggerRef}
              type="button"
              className={`ws-xe-btn ${promptPopoverOpen ? 'is-on' : ''}`}
              aria-expanded={promptPopoverOpen}
              disabled={generatingXhs}
              onClick={() => setPromptPopoverOpen(v => !v)}
            >
              <XeIcon d={XE_ICON.layout} />
              {generatingXhs
                ? (xhsJob?.totalCards ? `精绘 ${xhsJob.completedCards?.length || 0}/${xhsJob.totalCards}…` : '正在设计…')
                : '换个风格'}
              {designPrompt.trim() || deckRefImages.length ? <span className="ws-xe-dot" aria-hidden="true" /> : null}
            </button>

            {(missingPages.length > 0 || repair) && (
              <button type="button" className="ws-xe-btn ws-xe-repair"
                disabled={busy || archived || !repairable.length}
                title={!repairable.length ? '请先保存本地修改' : `调用模型补绘第 ${repairable.map(i => i + 1).join('、')} 页，保留已完成页和未保存的修改`}
                onClick={repairMissingPages}>
                <XeIcon d={XE_ICON.refresh} />
                {repair ? `补绘第 ${repair.page} 页…` : singleRepair && repairable.length ? `补绘第 ${repairable[0] + 1} 页` : `一键补绘 · ${repairable.length || missingPages.length} 页`}
              </button>
            )}
            {stalePageIds.length > 0 ? (
              <span className="ws-np-notice">
                <span>{stalePageIds.length} 页因顺序变化需要更新</span>
                <button type="button" className="ws-xe-btn ws-xe-repair" disabled={pageOpsLocked} onClick={redrawStalePages}>
                  <XeIcon d={XE_ICON.refresh} />
                  一键重画
                </button>
              </span>
            ) : null}
            {brandHiddenOnLast ? <span className="ws-np-notice is-muted">最后一页是图片页，二维码不会出现</span> : null}
            {hasAdvice ? (
              <button
                ref={warningsTriggerRef}
                type="button"
                className="ws-xe-btn is-muted"
                aria-expanded={warningsOpen}
                onClick={() => setWarningsOpen(v => !v)}
              >
                {quality ? (quality.pending ? '质检中…' : quality.pages.length ? `质检 · ${quality.pages.length} 页待核对` : '质检完成') : `${adviceGroups.length} 组建议`}
              </button>
            ) : null}

            {activeRun ? (
              <XhsTemplateCollectButton
                sourceKind={article.isStandaloneWork ? 'work' : 'article'}
                articleId={article.id}
                run={activeRun}
                runOrder={activeRunOrder}
                xhsRuns={xhsRuns}
                activeRecord={record}
                deriveDrafts={deriveDrafts}
                styleSource={styleSource}
                palette={palette}
                captureState={xhsTemplateCaptures[`${article.id}:${activeRun.id}`] || null}
                onCaptureState={setXhsTemplateCaptureState}
                onNotice={setCollectNotice}
                collectFn={collectXhsPersonalTemplate}
                modelLabel={activeModelLabel}
                disabled={generatingXhs}
              />
            ) : null}

            <span className="ws-grow" />

            {dirty ? (
              <>
                <span className="ws-xe-status">有未保存的修改</span>
                <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'xhs', activeRunId)}>
                  放弃
                </button>
                <button type="button" className="ws-xe-btn is-primary" disabled={busy || archived} onClick={handleSave}>
                  保存修改
                </button>
              </>
            ) : null}
            <button type="button" className="ws-xe-btn is-outline" onClick={openNotes}>
              {notesLabel}
            </button>
            {newspic ? <MpAccountPicker label="发布到" compact disabled={busy || archived} /> : null}
            <div className="ws-xe-output">
              <button
                ref={exportTriggerRef}
                type="button"
                className={`ws-xe-btn ${dirty || newspic ? 'is-outline' : 'is-primary'}`}
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => setExportMenuOpen(v => !v)}
              >
                {packing && exportingRunId === (activeRun?.id ?? 'active') ? '打包中…' : '导出'}
                <XeIcon d={XE_ICON.chevron} size={14} />
              </button>
              <button
                type="button"
                className={`ws-xe-btn ws-pic-push ${newspic && !dirty ? 'is-primary' : 'is-outline'}`}
                disabled={busy || archived || exportingCards || !cards.length}
                title={`推送至公众号贴图（小绿书）草稿箱 · 第 ${activeRunOrder} 套 · ${cards.length} 张${dirty ? ' · 将先保存修改' : ''}`}
                onClick={() => void pushRunToNewspic(activeRun, draft)}
              >
                {pushingNewspic ? '推送中…' : newspicActionLabel(activeRun, mpAppId)}
              </button>
            </div>
          </div>
        ) : null}

        <XhsTemplateCollectBanner
          notice={collectNotice?.articleId && collectNotice.articleId !== article.id ? null : collectNotice}
          onDismiss={() => setCollectNotice(null)}
          onView={() => {
            setCollectNotice(null)
            setStylePickerTab('personal')
            setPromptPopoverOpen(true)
            void loadXhsTemplates()
            if (!Array.isArray(newspicWorks)) void loadNewspicWorks({ includeArchived: true }).catch(() => {})
          }}
          onUndo={async ({ id, articleId: undoArticleId, runId: undoRunId }) => {
            // 撤销只针对刚建的这条记录：后台提炼或改名会推高修订号，这里不做修订校验，并按真实结果提示
            const result = await deleteXhsPersonalTemplate({ id, expectedRevision: null })
            if (result?.outcome === 'deleted' || result?.outcome === 'not_found') {
              setXhsTemplateCaptureState(`${undoArticleId}:${undoRunId}`, null)
              toast('已撤销本次个人模板收藏')
            } else {
              toast(result?.error || '撤销失败，请在我的模板中手动删除')
            }
          }}
          collectFn={collectXhsPersonalTemplate}
          onNotice={setCollectNotice}
          onCaptureState={setXhsTemplateCaptureState}
        />

        {record && draft && paletteMounted ? (
          <div
            ref={palettePopoverRef}
            className={`ws-cd-floating-popover ws-xe-palette ws-cd-hud-scrollable${paletteClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-label="配色"
          >
            <div className="ws-cd-floating-popover-head">
              <strong>配色</strong>
              <button type="button" className="ws-cd-icon-btn" aria-label="关闭" onClick={() => setPaletteOpen(false)}>
                <XeIcon d={XE_ICON.close} size={14} />
              </button>
            </div>
            <div className="ws-cd-floating-popover-body">
              <div className="ws-xe-palette-grid" role="radiogroup" aria-label="全套配色">
                {XHS_STYLE_PRESETS.map(p => {
                  const on = currentPreset.id === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      title={p.desc}
                      disabled={busy || archived}
                      className={`ws-xe-palette-swatch ${on ? 'is-on' : ''}`}
                      onClick={() => switchStylePreset(p.id)}
                    >
                      <span className="ws-xe-palette-bar" aria-hidden="true">
                        <i style={{ background: p.darkBg }} />
                        <i style={{ background: p.accent }} />
                        <i style={{ background: p.accentSoft }} />
                      </span>
                      <span className="ws-xe-palette-name">{p.label}</span>
                    </button>
                  )
                })}
              </div>
              <details className="ws-xe-palette-tune">
                <summary>整套细调</summary>
                <div className="ws-xe-palette-rows">
                  <div className="ws-cd-prop-row">
                    <span>强调色</span>
                    <div className="ws-cd-color-row">
                      <input
                        type="color"
                        className="ws-cd-color-swatch"
                        value={themeVars['--xhs-accent']}
                        onChange={e => updateTweaks({ accent: e.target.value })}
                      />
                      <div className="ws-cd-swatches">
                        {['#6D3BF2', '#C85A32', '#2563EB', '#059669', '#E11D48', '#D97706'].map(hex => (
                          <button
                            key={hex}
                            type="button"
                            className={`ws-cd-dot ${themeVars['--xhs-accent'].toUpperCase() === hex ? 'is-on' : ''}`}
                            style={{ background: hex }}
                            onClick={() => updateTweaks({ accent: hex })}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>底色</span>
                    <div className="ws-cd-swatches">
                      {[
                        { hex: '#F7F7FA', label: '冷灰白' },
                        { hex: '#FAF7F2', label: '暖米纸' },
                        { hex: '#F6F8FC', label: '极客白' },
                        { hex: '#FFFFFF', label: '纯白' },
                      ].map(item => (
                        <button
                          key={item.hex}
                          type="button"
                          className="ws-btn"
                          style={{ padding: '4px 8px', fontSize: '11px' }}
                          onClick={() => updateTweaks({ surface: item.hex })}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>文字大小</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0.85}
                        max={1.2}
                        step={0.05}
                        value={tweaks.scale ?? 1}
                        onChange={e => updateTweaks({ scale: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{Math.round((tweaks.scale ?? 1) * 100)}%</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>疏密</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0.8}
                        max={1.15}
                        step={0.05}
                        value={tweaks.density ?? 1}
                        onChange={e => updateTweaks({ density: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{Math.round((tweaks.density ?? 1) * 100)}%</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>圆角</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0}
                        max={32}
                        step={2}
                        value={tweaks.radius ?? 20}
                        onChange={e => updateTweaks({ radius: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{tweaks.radius ?? 20}px</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>字体</span>
                    <select
                      value={tweaks.font || 'noto'}
                      onChange={e => updateTweaks({ font: e.target.value })}
                    >
                      <option value="noto">Noto Sans SC (现代黑体)</option>
                      <option value="pingfang">PingFang SC (苹方)</option>
                      <option value="serif">Noto Serif SC (杂志宋体)</option>
                      <option value="mono">JetBrains Mono (极客等宽)</option>
                    </select>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>背景装饰</span>
                    <select
                      value={tweaks.decor || 'auto'}
                      onChange={e => {
                        const nextDecor = e.target.value
                        updateTweaks({
                          decor: nextDecor,
                          ...(nextDecor !== 'none' && (tweaks.decorScope || 'smart') === 'none' ? { decorScope: 'smart' } : {}),
                        })
                      }}
                    >
                      {XHS_DECOR_PRESETS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>装饰范围</span>
                    <select
                      value={tweaks.decorScope || 'smart'}
                      onChange={e => updateTweaks({ decorScope: e.target.value })}
                      disabled={(tweaks.decor || 'auto') === 'none'}
                    >
                      {XHS_DECOR_SCOPES.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </details>
            </div>
          </div>
        ) : null}

        {record && draft && exportMenuMounted ? (
          <div
            ref={exportMenuRef}
            className={`ws-xe-menu ws-xe-export-menu${exportMenuClosing ? ' is-closing' : ''}`}
            role="menu"
            aria-label="导出"
          >
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy || exportingCards}
              onClick={() => {
                setExportMenuOpen(false)
                downloadAllZip()
              }}
            >
              <span>
                <strong>下载全部图片（.zip）</strong>
                <span className="ws-xe-menu-sub">{cards.length} 张 1080 × 1440</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy}
              onClick={() => {
                setExportMenuOpen(false)
                copyText(xhsClipboardText(draft), '已复制标题、正文与标签')
              }}
            >
              <span>
                {newspic ? '复制贴图文案' : '复制笔记文案'}
                <span className="ws-xe-menu-sub">标题、正文和话题标签</span>
              </span>
            </button>
          </div>
        ) : null}

        {record && draft && promptPopoverMounted ? (
          <div
            ref={promptPopoverRef}
            className={`ws-cd-floating-popover ws-xe-style-pop ws-cd-hud-scrollable${promptPopoverClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-label="换个风格"
          >
            <div className="ws-cd-floating-popover-head">
              <div>
                <strong>换个风格</strong>
                <div className="ws-xe-menu-sub">{article.isStandaloneWork ? '选一个版式，会另外做一套，不会覆盖现在这套' : '选一个版式或写下想法，会另外做一套，不会覆盖现在这套'}</div>
              </div>
              <button
                type="button"
                className="ws-cd-icon-btn"
                aria-label="关闭"
                onClick={() => setPromptPopoverOpen(false)}
              >
                <XeIcon d={XE_ICON.close} size={14} />
              </button>
            </div>
            <div className="ws-cd-floating-popover-body">
              {renderPromptBar()}
            </div>
            <div className="ws-cd-floating-popover-foot">
              <span className="ws-grow" />
              <button
                type="button"
                className="ws-xe-btn is-outline"
                disabled={busy || archived || designPromptOver || awaitingPersonalTemplate}
                onClick={() => {
                  setPromptPopoverOpen(false)
                  onGenerate('xhs', undefined, {
                    dirty,
                    record,
                    draft,
                    runId: activeRunId,
                    mode: activeGenerationMode,
                    templateId: selectedPersonalTemplate?.id || '',
                    templateRevision: selectedPersonalTemplate?.revision ?? null,
                    designPrompt: activePromptValue,
                    referenceImages: deckRefImages,
                  })
                }}
              >
                按这个风格再做一套
              </button>
            </div>
          </div>
        ) : null}

        {historyPopoverMounted && xhsRuns.length > 0 ? (
          <div
            ref={historyPopoverRef}
            className={`ws-cd-history-popover ws-xe-menu ws-cd-hud-scrollable${historyPopoverClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-label="生成历史"
          >
            <div className="ws-cd-history-popover-head">
              <div>
                <strong>生成历史</strong>
                <span className="ws-cd-history-count">{xhsRuns.length} / {DERIVE_LIMITS.xhs.maxRuns} 套</span>
              </div>
              <button type="button" aria-label="关闭生成历史" onClick={() => {
                setHistoryPopoverOpen(false)
                historyTriggerRef.current?.focus()
              }}><XeIcon d={XE_ICON.close} size={17} /></button>
            </div>
            <div className="ws-cd-history-guide">
              <span>{allRunsStale ? '原文已改，以下版本均基于旧稿' : '点击封面或标题切换版本'}</span>
              {xhsRuns.length >= 2 && <span>勾选对比 · 最多 {maxCompareRuns} 套</span>}
            </div>
            <div className="ws-cd-history-list">
              {[...xhsRuns].reverse().map(run => {
                const order = runOrderMap.get(run.id) ?? 1
                const isActive = run.id === activeRunId
                const inCompare = comparedRuns.some(item => item.id === run.id)
                const runPayload = getRunDisplayPayload(run)
                const runHasUnsaved = Boolean(deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)])
                return (
                  <div key={run.id} className={`ws-cd-history-item ${isActive ? 'is-active' : ''}`}>
                    <button
                      type="button"
                      className="ws-cd-history-item-main"
                      disabled={busy || archived}
                      aria-current={isActive ? 'true' : undefined}
                      title={run.styleLabel}
                      onClick={() => void handleSelectRun(run.id, { exitCompare: stageMode === 'compare' })}
                    >
                      <HistoryCover payload={runPayload} styleId={run.styleId} author={author} palette={palette} />
                      <span className="ws-cd-history-copy">
                        <span className="ws-cd-history-item-top">
                          <span>第 {String(order).padStart(2, '0')} 套</span>
                          {isActive && <b>当前</b>}
                          {runHasUnsaved ? <em>未保存</em> : run.editedAt ? <span>改过</span> : null}
                          {run.stale && !allRunsStale && <em>原文已改</em>}
                        </span>
                        <strong className="ws-cd-history-style">{run.styleLabel || '未命名风格'}</strong>
                        <span className="ws-cd-history-item-sub">
                          {formatXhsRunTime(run.createdAt)}　·　{runPayload?.cards?.length ?? run.cardCount ?? 0} 页
                        </span>
                      </span>
                    </button>
                    <XhsTemplateCollectButton
                      sourceKind={article.isStandaloneWork ? 'work' : 'article'}
                      articleId={article.id}
                      run={run}
                      runOrder={order}
                      xhsRuns={xhsRuns}
                      activeRecord={record}
                      deriveDrafts={deriveDrafts}
                      styleSource={styleSource}
                      palette={palette}
                      captureState={xhsTemplateCaptures[`${article.id}:${run.id}`] || null}
                      onCaptureState={setXhsTemplateCaptureState}
                      onNotice={setCollectNotice}
                      collectFn={collectXhsPersonalTemplate}
                      modelLabel={activeModelLabel}
                      compact
                      disabled={generatingXhs}
                    />
                    <button
                      type="button"
                      className="ws-cd-history-delete"
                      aria-label={`删除第 ${order} 套`}
                      title={isActive ? '删除这一套' : `删除第 ${order} 套`}
                      disabled={busy || archived}
                      onClick={() => {
                        setHistoryPopoverOpen(false)
                        if (xhsRuns.length === 1) onDelete('xhs', { dirty, record })
                        else setRunDeleteConfirm({ mode: isActive ? 'topbar' : 'single', run })
                      }}
                    >
                      <XeIcon d={XE_ICON.trash} size={16} />
                    </button>
                    {xhsRuns.length >= 2 && (
                      <button
                        type="button"
                        className="ws-cd-history-compare-btn"
                        role="checkbox"
                        aria-checked={inCompare}
                        aria-label={`第 ${order} 套加入对比`}
                        title={inCompare ? '取消对比' : '加入对比'}
                        onClick={() => toggleCompareRun(run.id)}
                      >
                        <span>{inCompare && <XeIcon d="m5 12 4.5 4.5L19 7" size={14} />}</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="ws-cd-history-foot">
              <button
                type="button"
                title="按默认模板重排这一套"
                disabled={busy || archived}
                onClick={() => {
                  setHistoryPopoverOpen(false)
                  rebuildAllCardsHtml()
                }}
              >
                <XeIcon d={XE_ICON.refresh} />重排当前套
              </button>
              <button
                type="button"
                disabled={busy || archived}
                onClick={() => {
                  setHistoryPopoverOpen(false)
                  setPromptPopoverOpen(true)
                }}
              >
                <XeIcon d={XE_ICON.plus} />再做一套
              </button>
              {xhsRuns.length >= 2 && (
                <button
                  type="button"
                  className="is-compare"
                  title="上下并排对比"
                  disabled={comparedRuns.length < 2}
                  onClick={() => {
                    setHistoryPopoverOpen(false)
                    switchStageMode('compare')
                  }}
                >
                  <XeIcon d={XE_ICON.compare} />{comparedRuns.length < 2 ? '再选一套' : `对比 ${comparedRuns.length} 套`}
                </button>
              )}
            </div>
          </div>
        ) : null}

        <div
          ref={canvasRef}
          className={`ws-cd-canvas ${(canvasTool === 'hand' || spacePressed) ? 'is-hand' : ''} ${isPanning ? 'is-panning' : ''}`}
          aria-label="图文自由设计画布"
          onMouseDown={handleCanvasMouseDown}
        >
          {/* 悬浮通知栈（进度条、冲突提示、排版建议弹层等，不挤压画布空间） */}
          {(archived || Boolean(newspicView) || (record && !xhsHistorySupported) || pendingRedesignOffer || (dirty && baseChanged && !pendingRedesignOffer) || record?.stale || (xhsError && !xhsJob) || xhsJob || warningsMounted) ? (
            <div className="ws-cd-canvas-notices ws-cd-hud">
              {newspicView ? (
                <DraftPushLedger
                  view={newspicView}
                  elapsed={newspicElapsed}
                  onRetry={handleRetryNewspic}
                  onDismiss={handleDismissNewspic}
                  onCopyIp={ip => copyText(ip, `已复制白名单 IP：${ip}`)}
                />
              ) : null}

              {archived ? <div className="ws-banner is-error"><span>归档稿件不能生成或修改派生，请先恢复。</span></div> : null}

              {record && !xhsHistorySupported ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>检测到 DSH 后台服务仍是旧版本，图卡多版本历史尚未生效。请完全退出 DSH（⌘Q）后重新打开，避免新生成覆盖当前版本。</span>
                </div>
              ) : null}

              {pendingRedesignOffer ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>第 {pendingRedesignOffer.index + 1} 页在重设计期间你继续做了本地编辑，系统已保留你的当前草稿。</span>
                  <div style={{ display: 'inline-flex', gap: '8px', flex: 'none' }}>
                    <button
                      type="button"
                      className="ws-btn is-primary"
                      disabled={busy}
                      onClick={() => {
                        const offer = pendingRedesignOffer
                        setPendingRedesignOffer(null)
                        updateCard(offer.index, offer.card)
                        setSelectedIndex(offer.index)
                        setSelectedElId('root')
                        toast(`已采用第 ${offer.index + 1} 页的新版重设计`)
                      }}
                    >
                      采用新版重设计
                    </button>
                    <button
                      type="button"
                      className="ws-btn"
                      disabled={busy}
                      onClick={() => setPendingRedesignOffer(null)}
                    >
                      保留当前草稿
                    </button>
                  </div>
                </div>
              ) : null}

              {dirty && baseChanged && !pendingRedesignOffer ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>后台图卡内容已更新，当前保留着你的未保存草稿。</span>
                  <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'xhs', activeRunId)}>
                    放弃本地修改
                  </button>
                </div>
              ) : null}

              {record?.stale ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>母稿已修改，这套图卡可能已过期。</span>
                  <button type="button" className="ws-btn" disabled={busy || archived || designPromptOver} onClick={() => onGenerate('xhs', undefined, { dirty, record, draft, runId: activeRunId, designPrompt, referenceImages: deckRefImages })}>
                    按最新母稿生成新版
                  </button>
                </div>
              ) : null}

              {xhsError && !xhsJob ? (
                <div className="ws-banner is-error" role="status">
                  <span>{xhsError}</span>
                  <button type="button" className="ws-cd-icon-btn" aria-label="关闭错误提示" onClick={() => dismissXhsError(article.id, xhsError)}>×</button>
                </div>
              ) : null}

              {xhsJob ? (
                <div className="ws-cd-progress-banner" role="status" aria-live="polite">
                  <div className="ws-cd-progress-head">
                    <strong>{(newspic ? xhsJob.message?.replaceAll('小红书笔记', '贴图').replaceAll('小红书', '贴图') : xhsJob.message) || '正在设计图卡…'}</strong>
                    <span className="ws-muted">
                      {xhsJob.totalCards > 0
                        ? `${xhsJob.completedCards?.length || 0} / ${xhsJob.totalCards} 页已完成`
                        : '阶段 1 / 2 · 策划版式蓝图'}
                    </span>
                  </div>
                  <div className="ws-cd-progress-track">
                    <div
                      className={`ws-cd-progress-fill ${xhsJob.totalCards > 0 ? '' : 'is-indeterminate'}`}
                      style={xhsJob.totalCards > 0
                        ? { width: `${Math.max(8, Math.round(((xhsJob.completedCards?.length || 0) / xhsJob.totalCards) * 100))}%` }
                        : undefined}
                    />
                  </div>
                </div>
              ) : null}

              {warningsMounted && hasAdvice ? (
                <div ref={warningsPopoverRef} className={`ws-cd-warnings-popover ws-cd-hud-scrollable${warningsClosing ? ' is-closing' : ''}`} role="dialog" aria-label="版面质检">
                  <XhsProofPanel key={activeRunId} report={quality} groups={adviceGroups} cards={cards}
                    selectReference={index => setStyleSource({ articleId:article.id, run:activeRunId, index })}
                    align={(pages, reset) => updateDraft(prev => ({ ...prev, cards:applyDeckMatches(prev.cards, pages, reset) }))}
                    smartLayout={tweaks.smartLayout !== false}
                    toggleLayout={cards.some(card => resolveArtboardClassName(card, draft).includes('is-free')) ?
                      () => updateTweaks({ smartLayout: tweaks.smartLayout === false }) : null}
                    disabled={busy || archived}
                    close={() => { setWarningsOpen(false); warningsTriggerRef.current?.focus() }}
                    inspect={index => { setWarningsOpen(false); openLightbox(index) }}
                    edit={index => {
                      setSelectedIndex(index)
                      setSelectedElId('root')
                      setPanelMode('card')
                      setInspectorOpen(true)
                      setWarningsOpen(false)
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {!record || !draft || isPlanningStage ? (
            xhsJob ? (
              <div
                ref={worldRef}
                className="ws-cd-canvas-world"
                style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0)` }}
              >
                <div className="ws-cd-deck-label">
                  <strong>正在规划整套图文画布…</strong>
                </div>
                <div className="ws-cd-artboard-stage is-row" aria-label="图卡规划中">
                  {[0, 1, 2].map(idx => {
                    const scaledW = Math.round(1080 * zoom)
                    const scaledH = Math.round(1440 * zoom)
                    return (
                      <div key={idx} className="ws-cd-card-unit" style={{ width: `${scaledW}px` }}>
                        <div className="ws-cd-card-head">
                          <span className="ws-cd-card-title">0{idx + 1} · 规划中</span>
                        </div>
                        <div className="ws-cd-skeleton-card" style={{ width: `${scaledW}px`, height: `${scaledH}px` }}>
                          <div className="ws-cd-skel-line is-short" />
                          <div className="ws-cd-skel-line is-title" />
                          <div className="ws-cd-skel-block" />
                          <div className="ws-cd-skel-status">正在策划版式蓝图…</div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="ws-cd-empty-canvas">
                <div className="ws-cd-empty-card">
                  <div className="ws-cd-empty-card-head">
                    <h3>{newspic ? '做一套公众号贴图' : '做一套小红书图文'}</h3>
                    <p className="ws-muted ws-small">
                      {newspic ? 'AI 提炼文章，排成一组竖版图卡，可直接推送到公众号草稿箱。' : '按文章内容排成 1080 × 1440 的竖版卡片，先选一种版式。'}
                    </p>
                  </div>
                  {renderPromptBar()}
                  <div className="ws-cd-empty-card-foot">
                    <span className="ws-muted ws-small">{newspic ? '与小红书共用画布和版本，可逐页编辑' : '生成后可以逐页调整，也能换风格再出一套'}</span>
                    <button
                      type="button"
                      className="ws-btn is-primary"
                      disabled={busy || archived || designPromptOver || awaitingPersonalTemplate}
                      onClick={() => onGenerate('xhs', undefined, {
                        dirty: false,
                        record: null,
                        mode: activeGenerationMode,
                        templateId: selectedPersonalTemplate?.id || '',
                        templateRevision: selectedPersonalTemplate?.revision ?? null,
                        designPrompt: activePromptValue,
                        referenceImages: deckRefImages,
                      })}
                    >
                      {pending === 'derive/xhs' ? '正在启动…' : newspic ? '生成贴图' : '生成小红书图文'}
                    </button>
                  </div>
                </div>
              </div>
            )
          ) : (
            <>
              {/* 右下角悬浮缩放条：网格 / 单行、缩放、适配、抓手状态 */}
              <div className="ws-cd-zoom-pill ws-cd-hud" role="toolbar" aria-label="画布缩放控制" title="按住空格拖动画布">
                {canvasTool === 'hand' ? (
                  <button
                    type="button"
                    className="ws-xe-hand-chip"
                    title="退出抓手，回到选择 (V)"
                    onClick={() => setCanvasTool('select')}
                  >
                    抓手
                    <XeIcon d={XE_ICON.close} size={12} />
                  </button>
                ) : null}
                <div className="ws-xe-seg" role="group" aria-label="排布方式">
                  <button type="button" className={stageMode === 'grid' ? 'is-on' : ''} aria-pressed={stageMode === 'grid'} onClick={() => switchStageMode('grid')}>
                    网格
                  </button>
                  <button type="button" className={stageMode === 'row' ? 'is-on' : ''} aria-pressed={stageMode === 'row'} onClick={() => switchStageMode('row')}>
                    单行
                  </button>
                </div>
                <span className="ws-cd-zoom-divider" />
                <button
                  type="button"
                  title="缩小画布 (-)"
                  aria-label="缩小画布"
                  onClick={() => zoomAroundPoint(zoomRef.current - 0.04, null, { animate: true })}
                >
                  −
                </button>
                <select
                  aria-label="画布缩放比例"
                  value={String(Math.round(zoom * 100) / 100)}
                  onChange={e => zoomAroundPoint(Number(e.target.value), null, { animate: true })}
                >
                  {zoomOptions.map(v => (
                    <option key={v} value={String(v)}>{Math.round(v * 100)}%</option>
                  ))}
                </select>
                <button
                  type="button"
                  title="放大画布 (+)"
                  aria-label="放大画布"
                  onClick={() => zoomAroundPoint(zoomRef.current + 0.04, null, { animate: true })}
                >
                  +
                </button>
                <span className="ws-cd-zoom-divider" />
                <button
                  type="button"
                  title="居中适配全览 (0)"
                  onClick={() => fitCanvas(stageMode, null, { animate: true })}
                >
                  适配
                </button>
              </div>

              {pageOpsReady && stageMode !== 'compare' ? (
                <NewspicPageStrip
                  cards={cards}
                  pages={runPages}
                  selectedIndex={safeSelected}
                  staleIds={stalePageIds}
                  locked={pageOpsLocked}
                  placeholderOf={pagePlaceholder}
                  renderThumb={thumbStyle ? index => (
                    <NewspicPageThumb card={cards[index]} index={index} cards={cards} style={thumbStyle} author={author} palette={palette} />
                  ) : null}
                  onSelect={setSelectedIndex}
                  onMove={(from, to) => void handleMovePage(from, to)}
                  onDelete={index => void handleDeletePage(index)}
                  onAddLibrary={() => setLibraryPickerOpen('insert')}
                  onAddUpload={() => pageUploadInputRef.current?.click()}
                  onAddAi={() => setAiPageOpen(true)}
                />
              ) : null}

              {/* 可自由平移的无限画布世界 */}
              <div
                ref={worldRef}
                className="ws-cd-canvas-world"
                style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0)` }}
              >
                {stageMode === 'compare' ? (
                  <div className="ws-cd-compare-stack" aria-label="图卡多风格同屏对比画布">
                    <div className="ws-cd-compare-toolbar">
                      {xhsRuns.length > 2 ? (
                        <>
                          <span className="ws-muted">同屏对比（最多 {maxCompareRuns} 套）：</span>
                          {[...xhsRuns].reverse().map(run => {
                            const order = runOrderMap.get(run.id) ?? 1
                            const on = comparedRuns.some(item => item.id === run.id)
                            return (
                              <button
                                key={run.id}
                                type="button"
                                className={`ws-cd-compare-toggle ${on ? 'is-on' : ''}`}
                                aria-pressed={on}
                                onClick={() => toggleCompareRun(run.id)}
                              >
                                #{order} {run.styleLabel || '未命名'}
                              </button>
                            )
                          })}
                        </>
                      ) : xhsRuns.length === 1 ? (
                        <>
                          <span>现在只有 1 套，点顶部「换个风格」再做一套，就能在这里上下并排对比。</span>
                          <button
                            type="button"
                            className="ws-xe-btn is-outline"
                            disabled={busy || archived}
                            onClick={() => setPromptPopoverOpen(true)}
                          >
                            再做一套
                          </button>
                        </>
                      ) : null}
                      <button type="button" className="ws-xe-btn is-outline" onClick={() => switchStageMode('grid')}>
                        退出对比
                      </button>
                    </div>

                    {comparedRuns.map(run => {
                      const isActiveRun = run.id === activeRunId
                      const runOrder = runOrderMap.get(run.id) ?? 1
                      const runPayload = getRunDisplayPayload(run)
                      if (!runPayload) return null
                      const runCards = runPayload.cards ?? []
                      const runRenderBase = buildXhsRenderOptions(runPayload, { palette, author, total: runCards.length })
                      const runDeckStyle = XHS_DECK_STYLES.includes(runRenderBase.deckStyle) ? runRenderBase.deckStyle : 'tech'
                      const runTweaks = runRenderBase.tweaks
                      const runIsPersonal = runRenderBase.mode === 'personal' || Boolean(runRenderBase.templateSnapshot)
                      const runThemeVars = isActiveRun
                        ? themeVars
                        : resolveXhsThemeVars({ deckStyle: runDeckStyle, palette, tweaks: runTweaks, templateSnapshot: runRenderBase.templateSnapshot })
                      const runHasUnsaved = Boolean(deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)])
                      const scaledW = Math.round(1080 * zoom)
                      const scaledH = Math.round(1440 * zoom)
                      const isCompactHead = scaledW < 235

                      return (
                        <section
                          key={run.id}
                          className={`ws-cd-compare-row ${isActiveRun ? 'is-active' : ''}`}
                          aria-label={`版本 ${runOrder} · ${run.styleLabel || '未命名风格'}`}
                        >
                          <div className="ws-cd-compare-row-head">
                            <span className="ws-cd-history-seq">#{runOrder}</span>
                            <strong>{run.styleLabel || '未命名风格'}</strong>
                            {isActiveRun ? <span className="ws-cd-badge is-active">当前</span> : null}
                            {runHasUnsaved ? <span className="ws-cd-badge is-dirty">未保存</span> : null}
                            {!runHasUnsaved && run.editedAt ? <span className="ws-cd-badge is-edited">改过</span> : null}
                            {run.stale ? <span className="ws-cd-badge is-stale">原文已改</span> : null}
                            <span className="ws-muted">
                              《{runPayload.title || article.title || '未命名'}》 · {runCards.length} 页 · {formatXhsRunTime(run.createdAt)}
                            </span>
                            <div className="ws-cd-compare-row-actions">
                              <XhsTemplateCollectButton
                                sourceKind={article.isStandaloneWork ? 'work' : 'article'}
                                articleId={article.id}
                                run={run}
                                runOrder={runOrder}
                                xhsRuns={xhsRuns}
                                activeRecord={record}
                                deriveDrafts={deriveDrafts}
                                styleSource={styleSource}
                                palette={palette}
                                captureState={xhsTemplateCaptures[`${article.id}:${run.id}`] || null}
                                onCaptureState={setXhsTemplateCaptureState}
                                onNotice={setCollectNotice}
                                collectFn={collectXhsPersonalTemplate}
                                modelLabel={activeModelLabel}
                                compact
                                disabled={generatingXhs}
                              />
                              {!isActiveRun ? (
                                <button
                                  type="button"
                                  className="ws-btn"
                                  disabled={busy || archived}
                                  onClick={() => void handleSelectRun(run.id)}
                                >
                                  设为当前
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || archived}
                                onClick={() => void handleSelectRun(run.id, { exitCompare: true })}
                              >
                                单行精修
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy}
                                onClick={() => copyText(xhsClipboardText(runPayload), `已复制「${run.styleLabel || `#${runOrder}`}」${notesLabel}`)}
                              >
                                复制文案
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || archived || exportingCards}
                                onClick={() => void pushRunToNewspic(run, runPayload)}
                              >
                                {newspicActionLabel(run, mpAppId)}
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || exportingCards}
                                onClick={() => downloadRunZip(run, runPayload)}
                              >
                                {packing && exportingRunId === run.id ? '打包中…' : '导出 .zip'}
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || archived}
                                onClick={() => setRunDeleteConfirm({ mode: 'single', run })}
                              >
                                删除
                              </button>
                            </div>
                          </div>

                          <div
                            className="ws-cd-artboard-stage is-row"
                            style={{ gap: `${stageGap}px` }}
                            role="list"
                            aria-label={`版本 ${runOrder} 卡片列表`}
                          >
                            {runCards.map((card, index) => {
                              const isSelected = isActiveRun && index === safeSelected
                              const isCardRedesigning = isActiveRun && pending === `derive/xhs/card/${index}`
                              const isCardPending = isActiveRun && isCardPendingAt(index, card)
                              const isCardActive = isCardPending && isCardActiveAt(index)
                              const pageNo = String(index + 1).padStart(2, '0')
                              const cardRenderOpts = { ...runRenderBase, index, deckStyle: runDeckStyle }
                              const cardHtml = isCardPending
                                ? ''
                                : ensureCardHtml(card, cardRenderOpts)
                              const cardStyleText = isCardPending
                                ? ''
                                : buildCardStyleText({
                                  customCss: runRenderBase.customCss || '',
                                  pageCss: card.pageCss || '',
                                })

                              const isMissing = !card.html && !isCardPending && !(isActiveRun && xhsJob)
                              return (
                                <div
                                  key={`${run.id}-${index}`}
                                  role="listitem"
                                  className={`ws-cd-card-unit ${isSelected ? 'is-selected' : ''} ${isCompactHead ? 'is-compact' : ''} ${isMissing ? 'is-missing' : ''} ${isCardRedesigning ? 'is-redesigning' : ''} ${isCardPending ? 'is-pending' : 'ws-cd-card-ready'}`}
                                  style={{ width: `${scaledW}px` }}
                                >
                                  <div
                                    className="ws-cd-card-head"
                                    onDoubleClick={() => {
                                      if (isCardPending) return
                                      openLightbox(index, run.id)
                                    }}
                                    title="双击放大检视，按上下方向键可切换风格对比同页"
                                  >
                                    {isActiveRun && qualityMark(index)}
                                    <span className="ws-cd-card-title" title={`${pageNo} ${card.heading || CARD_KIND_LABELS[card.kind] || card.kind}`}>
                                      <b className="ws-cd-card-no">{pageNo}</b> {CARD_KIND_LABELS[card.kind] ?? card.kind}{card.heading ? ` · ${card.heading}` : ''}
                                    </span>
                                    <div className="ws-cd-card-actions">
                                      {isActiveRun ? (
                                        <button
                                          type="button"
                                          className="ws-cd-act-text"
                                          aria-label={`重设计第 ${index + 1} 页卡片`}
                                          title={isImageCardAt(index) ? '图片页不需要 AI 出图' : undefined}
                                          disabled={busy || archived || isCardPending || isImageCardAt(index)}
                                          onClick={() => handleRedesignCard(index, '')}
                                        >
                                          {isCardRedesigning ? '重做中…' : '重做这页'}
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        className="ws-cd-icon-btn"
                                        data-tip="放大对比"
                                        aria-label={`放大版本 ${runOrder} 第 ${index + 1} 页`}
                                        disabled={isCardPending}
                                        onClick={() => openLightbox(index, run.id)}
                                      >
                                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
                                      </button>
                                      <button
                                        type="button"
                                        className="ws-cd-icon-btn"
                                        data-tip="下载图片"
                                        aria-label={`下载版本 ${runOrder} 第 ${index + 1} 页`}
                                        disabled={isCardPending || exportingCards}
                                        onClick={() => downloadRunCard(index, run, runPayload)}
                                      >
                                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
                                      </button>
                                    </div>
                                  </div>

                                  {isCardPending ? (
                                    <div
                                      className={`ws-cd-skeleton-card ${isCardActive ? 'is-active' : ''}`}
                                      style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                      aria-label={`第 ${index + 1} 页正在精绘`}
                                    >
                                      <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[card.kind] ?? card.kind}</span>
                                      <strong className="ws-cd-skel-heading">{card.heading || `第 ${index + 1} 页`}</strong>
                                      <div className="ws-cd-skel-line is-short" />
                                      <div className="ws-cd-skel-block" />
                                      <div className="ws-cd-skel-status">
                                        {isCardActive ? `正在精绘第 ${index + 1} 页…` : `排队等待精绘（第 ${index + 1} 页）…`}
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      className="ws-cd-viewport"
                                      style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                      onMouseDown={isActiveRun ? (event => handleViewportMouseDown(index, event)) : undefined}
                                      onClick={event => {
                                        if (canvasTool === 'hand' || spacePressed) return
                                        if (!isActiveRun) {
                                          openLightbox(index, run.id)
                                          return
                                        }
                                        const rootEl = artboardRefs.current[index]
                                        if (index !== safeSelected) {
                                          setSelectedIndex(index)
                                        }
                                        if (rootEl) {
                                          annotateArtboardDom(rootEl)
                                          const realTarget = resolveShadowTarget(event, rootEl)
                                          const hit = realTarget?.closest?.('[data-cd-id]') || rootEl
                                          const cdId = hit.getAttribute?.('data-cd-id') || 'root'
                                          setSelectedElId(cdId)
                                        }
                                        setPanelMode('card')
                                        setInspectorOpen(true)
                                      }}
                                    >
                                      <div
                                        className="ws-cd-scale-layer"
                                        style={{ transform: `scale(${zoom})` }}
                                      >
                                        <XhsArtboardShadow visualMatch={card?.visualMatch}
                                          html={cardHtml}
                                          fallbackHtml={card?.html ? synthesizeCardHtml(card, cardRenderOpts) : ''}
                                          decorSvg={renderCardAmbientDecor({
                                            preset: runTweaks.decor || 'auto',
                                            scope: runTweaks.decorScope || 'smart',
                                            cardKind: card.kind,
                                            deckStyle: runDeckStyle,
                                            designPrompt: runIsPersonal ? '' : (runRenderBase.designPrompt || ''),
                                            artDirection: runRenderBase.artDirection || null,
                                          })}
                                          className={resolveArtboardClassName(card, cardRenderOpts)}
                                          themeVars={runThemeVars}
                                          styleText={cardStyleText}
                                          fallbackStyleText={buildCardStyleText({ customCss: runRenderBase.customCss || '', pageCss: '' })}
                                          onArtboardReady={isActiveRun ? (el => { artboardRefs.current[index] = el }) : undefined}
                                        />
                                        {isSelected && inspector?.rect ? (
                                          <div
                                            className="ws-cd-selection-box"
                                            style={{
                                              left: `${inspector.rect.x}px`,
                                              top: `${inspector.rect.y}px`,
                                              width: `${inspector.rect.width}px`,
                                              height: `${inspector.rect.height}px`,
                                            }}
                                          >
                                            <span className="ws-cd-handle is-tl" />
                                            <span className="ws-cd-handle is-tr" />
                                            <span className="ws-cd-handle is-bl" />
                                            <span className="ws-cd-handle is-br" />
                                          </div>
                                        ) : null}
                                      </div>
                                    </div>
                                  )}
                                  {isMissing ? (
                                    <div className="ws-cd-card-foot">
                                      <span className="ws-xe-missing" title="此页未完成 AI 精绘，正在使用打底模板">
                                        <i className="ws-xe-missing-dot" aria-hidden="true" />
                                        <span>精绘未完成</span>
                                      </span>
                                      {isActiveRun && !busy && !archived ? (
                                        <button
                                          type="button"
                                          className="ws-xe-missing-action"
                                          onClick={() => handleRedesignCard(index, '')}
                                        >
                                          补绘
                                        </button>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              )
                            })}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                ) : (
                  <>
                    <div
                      className={`ws-cd-artboard-stage is-${stageMode}`}
                      style={{
                        ...(stageMode === 'grid' ? { '--cd-cols': gridCols } : { gap: `${stageGap}px` }),
                      }}
                      role="list"
                      aria-label="图文画布"
                    >
                      {visibleIndexes.map(index => {
                        const card = cards[index]
                        if (!card) return null
                        const isSelected = index === safeSelected
                        const isCardRedesigning = pending === `derive/xhs/card/${index}`
                        const isCardPending = isCardPendingAt(index, card)
                        const isCardActive = isCardPending && isCardActiveAt(index)
                        const pageNo = String(index + 1).padStart(2, '0')
                        const cardRenderOpts = { ...draftRenderBase, index, total: cards.length, author, palette, deckStyle, tweaks }
                        const draftIsPersonal = draftRenderBase.mode === 'personal' || Boolean(draftRenderBase.templateSnapshot)
                        const cardHtml = isCardPending
                          ? ''
                          : ensureCardHtml(card, cardRenderOpts)
                        const cardStyleText = isCardPending
                          ? ''
                          : buildCardStyleText({
                            customCss: draftRenderBase.customCss || '',
                            pageCss: card.pageCss || '',
                          })
                        const scaledW = Math.round(1080 * zoom)
                        const scaledH = Math.round(1440 * zoom)
                        const isCompactHead = scaledW < 235
                        const isMissing = !card.html && !isCardPending && !xhsJob && !showPagePlaceholder(card)
                        const hold = showPagePlaceholder(card) ? pagePlaceholder(card.id) : null
                        // 大纲页有标题的是普通页（之前出图失败），只有无标题的才是 AI 新页
                        const holdPage = hold ? runPages.find(p => p.id === card.id) : null
                        const holdIsAiPage = Boolean(hold) && !holdPage?.heading
                        const holdHeading = hold ? card.heading || holdPage?.heading || '' : ''
                        const cardLabel = card.heading || (isImageCardAt(index) ? '图片页' : CARD_KIND_LABELS[card.kind] || card.kind || '')

                        return (
                          <div
                            key={index}
                            role="listitem"
                            className={`ws-cd-card-unit ${isSelected ? 'is-selected' : ''} ${inspectorOpen && panelMode === 'card' && !isSelected && !isCardPending ? 'is-dimmed' : ''} ${isCompactHead ? 'is-compact' : ''} ${isMissing ? 'is-missing' : ''} ${isCardRedesigning ? 'is-redesigning' : ''} ${isCardPending ? 'is-pending' : 'ws-cd-card-ready'}`}
                            style={{ width: `${scaledW}px` }}
                          >
                            <div
                              className="ws-cd-card-head"
                              onDoubleClick={() => {
                                if (isCardPending) return
                                setSelectedIndex(index)
                                openLightbox(index, activeRunId)
                              }}
                              title="双击放大检视"
                            >
                              {qualityMark(index)}
                              <span className="ws-cd-card-title" title={`${pageNo} ${cardLabel}`}>
                                <b className="ws-cd-card-no">{pageNo}</b> {cardLabel}
                              </span>
                              <div className="ws-cd-card-actions">
                                <button
                                  type="button"
                                  className="ws-cd-act-text"
                                  title={isImageCardAt(index) ? '图片页不需要 AI 出图' : undefined}
                                  disabled={busy || archived || isCardPending || isImageCardAt(index)}
                                  onClick={() => handleRedesignCard(index, '')}
                                >
                                  {isCardRedesigning ? '重做中…' : '重做这页'}
                                </button>
                                <button
                                  type="button"
                                  className="ws-cd-icon-btn"
                                  data-tip="放大"
                                  aria-label={`放大第 ${index + 1} 页`}
                                  disabled={isCardPending}
                                  onClick={() => openLightbox(index, activeRunId)}
                                >
                                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
                                </button>
                                <button
                                  type="button"
                                  className="ws-cd-icon-btn"
                                  data-tip="下载"
                                  aria-label={`下载第 ${index + 1} 页`}
                                  disabled={isCardPending || exportingCards}
                                  onClick={() => downloadOneCard(index)}
                                >
                                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
                                </button>
                              </div>
                            </div>

                            {hold ? (
                              <div
                                className={`ws-cd-skeleton-card ws-np-hold ${hold === 'drawing' ? 'is-active' : ''}`}
                                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                aria-label={`第 ${index + 1} 页${hold === 'drawing' ? '出图中' : '出图失败'}`}
                                onClick={() => setSelectedIndex(index)}
                              >
                                {holdIsAiPage ? <span className="ws-cd-skel-badge">AI 新页</span> : null}
                                <strong className="ws-cd-skel-heading">{(holdIsAiPage ? '' : holdHeading) || holdPage?.body || `第 ${index + 1} 页`}</strong>
                                <div className="ws-cd-skel-line is-short" />
                                <div className="ws-cd-skel-block" />
                                <div className="ws-cd-skel-status">
                                  {hold === 'drawing' ? '出图中' : (
                                    <button
                                      type="button"
                                      className="ws-xe-missing-action"
                                      disabled={pageOpsLocked}
                                      onClick={event => { event.stopPropagation(); void redrawWorkPages([card.id], { pages: String(index + 1) }) }}
                                    >
                                      出图失败，重试
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : isCardPending ? (
                              <div
                                className={`ws-cd-skeleton-card ${isCardActive ? 'is-active' : ''}`}
                                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                aria-label={`第 ${index + 1} 页正在精绘`}
                              >
                                <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[card.kind] ?? card.kind}</span>
                                <strong className="ws-cd-skel-heading">{card.heading || `第 ${index + 1} 页`}</strong>
                                <div className="ws-cd-skel-line is-short" />
                                <div className="ws-cd-skel-block" />
                                <div className="ws-cd-skel-status">
                                  {isCardActive ? `正在精绘第 ${index + 1} 页…` : `排队等待精绘（第 ${index + 1} 页）…`}
                                </div>
                              </div>
                            ) : (
                              <div
                                className="ws-cd-viewport"
                                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                onMouseDown={event => handleViewportMouseDown(index, event)}
                                onClick={event => {
                                  if (canvasTool === 'hand' || spacePressed) return
                                  const rootEl = artboardRefs.current[index]
                                  if (index !== safeSelected) {
                                    setSelectedIndex(index)
                                  }
                                  if (rootEl) {
                                    annotateArtboardDom(rootEl)
                                    const realTarget = resolveShadowTarget(event, rootEl)
                                    const hit = realTarget?.closest?.('[data-cd-id]') || rootEl
                                    const cdId = hit.getAttribute?.('data-cd-id') || 'root'
                                    setSelectedElId(cdId)
                                  }
                                  setPanelMode('card')
                                  setInspectorOpen(true)
                                }}
                              >
                                <div
                                  className="ws-cd-scale-layer"
                                  style={{ transform: `scale(${zoom})` }}
                                >
                                  <XhsArtboardShadow visualMatch={card?.visualMatch}
                                    html={cardHtml}
                                    fallbackHtml={card?.html ? synthesizeCardHtml(card, cardRenderOpts) : ''}
                                    decorSvg={renderCardAmbientDecor({
                                      preset: tweaks.decor || 'auto',
                                      scope: tweaks.decorScope || 'smart',
                                      cardKind: card.kind,
                                      deckStyle,
                                      designPrompt: draftIsPersonal ? '' : (draftRenderBase.designPrompt || ''),
                                      artDirection: draftRenderBase.artDirection || null,
                                    })}
                                    className={resolveArtboardClassName(card, cardRenderOpts)}
                                    themeVars={themeVars}
                                    styleText={cardStyleText}
                                    fallbackStyleText={buildCardStyleText({ customCss: draftRenderBase.customCss || '', pageCss: '' })}
                                    onArtboardReady={el => { artboardRefs.current[index] = el }}
                                  />
                                  {isSelected && inspector?.rect ? (
                                    <div
                                      className="ws-cd-selection-box"
                                      style={{
                                        left: `${inspector.rect.x}px`,
                                        top: `${inspector.rect.y}px`,
                                        width: `${inspector.rect.width}px`,
                                        height: `${inspector.rect.height}px`,
                                      }}
                                    >
                                      <span className="ws-cd-handle is-tl" />
                                      <span className="ws-cd-handle is-tr" />
                                      <span className="ws-cd-handle is-bl" />
                                      <span className="ws-cd-handle is-br" />
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            )}
                            {isMissing ? (
                              <div className="ws-cd-card-foot">
                                <span className="ws-xe-missing" title="此页未完成 AI 精绘，正在使用打底模板">
                                  <i className="ws-xe-missing-dot" aria-hidden="true" />
                                  <span>精绘未完成</span>
                                </span>
                                {!busy && !archived ? (
                                  <button
                                    type="button"
                                    className="ws-xe-missing-action"
                                    onClick={() => handleRedesignCard(index, '')}
                                  >
                                    补绘
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {record && draft ? (
        <div className={`ws-cd-inspector-shell${inspectorOpen ? '' : ' is-collapsed'}`} aria-hidden={!inspectorOpen || undefined} inert={!inspectorOpen ? '' : undefined}>
        {(() => {
          const svg = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }
          const chevronIcon = <svg {...svg} className="ws-xe-fold-chevron"><path d="m9 6 6 6-6 6" /></svg>
          const closeIcon = <svg {...svg} width={16} height={16}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
          const minusIcon = <svg {...svg}><path d="M5 12h14" /></svg>
          const plusIcon = <svg {...svg}><path d="M12 5v14" /><path d="M5 12h14" /></svg>
          const imageIcon = <svg {...svg}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-9 9" /></svg>
          const cropIcon = <svg {...svg}><path d="M6 2v14a2 2 0 0 0 2 2h14" /><path d="M18 22V8a2 2 0 0 0-2-2H2" /></svg>
          const fold = (label, body, { inline = false, aside = null, open = false } = {}) => (
            <details key={label} open={open || undefined} className={`ws-xe-fold${inline ? ' is-inline' : ''}`}>
              <summary>
                <span>{label}</span>
                <span className="ws-xe-fold-aside">{aside}{chevronIcon}</span>
              </summary>
              <div className="ws-xe-fold-body">{body}</div>
            </details>
          )

          // 选中整页、或还没读到元素时按整页处理
          const elKind = selectedElId === 'root' || !inspector ? 'page' : inspector.kind
          const mode = elKind === 'text' ? 'text'
            : elKind === 'slot' || elKind === 'image' ? 'image'
              : elKind === 'page' ? 'page'
                : 'box'
          const subLine = {
            text: '选中的是一段文字',
            image: '选中的是截图位',
            box: '选中的是一组元素',
            page: '选中的是整页',
          }[mode]
          const st = inspector?.styles

          const applyTextPreset = id => {
            const preset = TEXT_STYLE_PRESETS.find(p => p.id === id)
            if (!preset || preset.id === 'custom') return
            const patch = { fontSize: preset.fontSize, fontWeight: preset.fontWeight, lineHeight: preset.lineHeight }
            if (preset.fontFamily) patch.fontFamily = preset.fontFamily
            mutateSelectedElement({ type: 'style', styles: patch })
          }
          const setStyle = styles => mutateSelectedElement({ type: 'style', styles })
          const fontPx = Number.parseFloat(st?.fontSize) || 0
          const stepFont = delta => setStyle({ fontSize: `${Math.min(120, Math.max(12, Math.round(fontPx + delta)))}px` })

          const rows = {
            textStyle: () => (
              <div className="ws-cd-prop-row" key="textStyle">
                <span>文字样式</span>
                <select aria-label="文字样式" defaultValue="custom" onChange={e => applyTextPreset(e.target.value)}>
                  {TEXT_STYLE_PRESETS.map(p => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              </div>
            ),
            font: () => (
              <div className="ws-cd-prop-row" key="font">
                <span>字体</span>
                <select
                  aria-label="字体"
                  value={
                    st.fontFamily.includes('Serif') || st.fontFamily.includes('Song')
                      ? 'serif'
                      : st.fontFamily.includes('Mono')
                        ? 'mono'
                        : st.fontFamily.includes('PingFang')
                          ? 'pingfang'
                          : 'noto'
                  }
                  onChange={e => setStyle({ fontFamily: FONT_FAMILIES[e.target.value] })}
                >
                  <option value="noto">思源黑体</option>
                  <option value="pingfang">苹方</option>
                  <option value="serif">思源宋体</option>
                  <option value="mono">等宽字体</option>
                </select>
              </div>
            ),
            weight: () => (
              <div className="ws-cd-prop-row" key="weight">
                <span>粗细</span>
                {weightSelect()}
              </div>
            ),
            size: () => (
              <div className="ws-cd-prop-row" key="size">
                <span>字号</span>
                {fontStepper()}
              </div>
            ),
            spacing: () => (
              <div className="ws-cd-prop-row" key="spacing">
                <span>行距 / 字距</span>
                <div className="ws-cd-prop-pair">
                  <input type="text" aria-label="行距" title="行距" placeholder="行距 1.4" value={st.lineHeight} onChange={e => setStyle({ lineHeight: e.target.value })} />
                  <input type="text" aria-label="字距" title="字距" placeholder="字距 normal" value={st.letterSpacing} onChange={e => setStyle({ letterSpacing: e.target.value })} />
                </div>
              </div>
            ),
            color: () => (
              <div className="ws-cd-prop-row" key="color">
                <span>颜色</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div className="ws-cd-color-row">
                    <input
                      type="color"
                      aria-label="文字颜色"
                      className="ws-cd-color-swatch"
                      value={/^#[0-9A-F]{6}$/i.test(st.color) ? st.color : '#0A0A0A'}
                      onChange={e => setStyle({ color: e.target.value })}
                    />
                    <input type="text" aria-label="文字颜色值" value={st.color} onChange={e => setStyle({ color: e.target.value })} />
                  </div>
                  <div className="ws-cd-swatches">
                    {QUICK_TEXT_COLORS.map(hex => (
                      <button
                        key={hex}
                        type="button"
                        className={`ws-cd-dot ${st.color.toUpperCase() === hex ? 'is-on' : ''}`}
                        style={{ background: hex }}
                        title={hex}
                        aria-label={`文字颜色 ${hex}`}
                        onClick={() => setStyle({ color: hex })}
                      />
                    ))}
                  </div>
                </div>
              </div>
            ),
            align: () => (
              <div className="ws-cd-prop-row" key="align">
                <span>对齐</span>
                <SlidingTabs activeKey={st.textAlign} className="ws-cd-seg">
                  {[
                    { id: 'left', label: '左' },
                    { id: 'center', label: '中' },
                    { id: 'right', label: '右' },
                    { id: 'justify', label: '两端' },
                  ].map(al => (
                    <button
                      key={al.id}
                      type="button"
                      className={st.textAlign === al.id ? 'is-on' : ''}
                      onClick={() => setStyle({ textAlign: al.id })}
                    >
                      {al.label}
                    </button>
                  ))}
                </SlidingTabs>
              </div>
            ),
            width: () => (
              <div className="ws-cd-prop-row" key="width">
                <span>宽</span>
                <div className="ws-cd-prop-pair">
                  <input type="text" aria-label="宽" value={st.width} onChange={e => setStyle({ width: e.target.value })} />
                  <select
                    aria-label="宽度方式"
                    value={st.widthMode}
                    onChange={e => mutateSelectedElement({ type: 'size-mode', axis: 'width', mode: e.target.value, value: st.width })}
                  >
                    <option value="auto">自动</option>
                    <option value="hug">随内容</option>
                    <option value="fill">撑满（100%）</option>
                    <option value="fixed">固定</option>
                  </select>
                </div>
              </div>
            ),
            height: () => (
              <div className="ws-cd-prop-row" key="height">
                <span>高</span>
                <div className="ws-cd-prop-pair">
                  <input type="text" aria-label="高" value={st.height} onChange={e => setStyle({ height: e.target.value })} />
                  <select
                    aria-label="高度方式"
                    value={st.heightMode}
                    onChange={e => mutateSelectedElement({ type: 'size-mode', axis: 'height', mode: e.target.value, value: st.height })}
                  >
                    <option value="auto">自动</option>
                    <option value="hug">随内容</option>
                    <option value="fill">撑满（100%）</option>
                    <option value="fixed">固定</option>
                  </select>
                </div>
              </div>
            ),
            grow: () => (
              <div className="ws-cd-prop-row" key="grow">
                <span>撑满</span>
                <select
                  aria-label="纵向撑满"
                  value={String(st.flexGrow || '0')}
                  onChange={e => setStyle({ flexGrow: e.target.value, flex: e.target.value === '1' ? '1' : '' })}
                >
                  <option value="0">不撑满（按内容高度）</option>
                  <option value="1">纵向撑满（防止留白）</option>
                </select>
              </div>
            ),
            padding: () => (
              <div className="ws-cd-prop-row" key="padding">
                <span>内边距</span>
                <input type="text" aria-label="内边距" placeholder="如 24px 28px" value={st.padding} onChange={e => setStyle({ padding: e.target.value })} />
              </div>
            ),
            gap: () => (
              <div className="ws-cd-prop-row" key="gap">
                <span>间距</span>
                <input type="text" aria-label="间距" placeholder="如 16px" value={st.gap} onChange={e => setStyle({ gap: e.target.value })} />
              </div>
            ),
            fill: () => (
              <div className="ws-cd-prop-row" key="fill">
                <span>背景</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div className="ws-cd-color-row">
                    <input
                      type="color"
                      aria-label="背景颜色"
                      className="ws-cd-color-swatch"
                      value={/^#[0-9A-F]{6}$/i.test(st.backgroundColor) ? st.backgroundColor : '#FFFFFF'}
                      onChange={e => setStyle({ backgroundColor: e.target.value })}
                    />
                    <input
                      type="text"
                      aria-label="背景颜色值"
                      placeholder="无"
                      value={st.backgroundColor || ''}
                      onChange={e => {
                        const v = e.target.value.trim()
                        setStyle({ backgroundColor: v === '' || v === '无' ? 'transparent' : v })
                      }}
                    />
                    <button type="button" className="ws-link" onClick={() => setStyle({ backgroundColor: 'transparent' })}>
                      无
                    </button>
                  </div>
                  <div className="ws-cd-swatches">
                    {QUICK_FILL_COLORS.map(hex => (
                      <button
                        key={hex}
                        type="button"
                        className={`ws-cd-dot ${st.backgroundColor.toUpperCase() === hex ? 'is-on' : ''}`}
                        style={{ background: hex }}
                        title={hex}
                        aria-label={`背景颜色 ${hex}`}
                        onClick={() => setStyle({ backgroundColor: hex })}
                      />
                    ))}
                  </div>
                </div>
              </div>
            ),
            opacity: () => (
              <div className="ws-cd-prop-row" key="opacity">
                <span>不透明度</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    type="range"
                    aria-label="不透明度"
                    min={0}
                    max={100}
                    value={st.opacity}
                    onChange={e => setStyle({ opacity: String(Number(e.target.value) / 100) })}
                  />
                  <span style={{ minWidth: '36px', textAlign: 'right' }}>{st.opacity}%</span>
                </div>
              </div>
            ),
            radius: () => (
              <div className="ws-cd-prop-row" key="radius">
                <span>圆角</span>
                <input
                  type="number"
                  aria-label="圆角（px）"
                  min={0}
                  max={120}
                  value={st.borderRadius}
                  onChange={e => setStyle({ borderRadius: `${e.target.value}px` })}
                />
              </div>
            ),
          }
          const renderRows = keys => <div className="ws-xe-prop-rows">{keys.map(k => rows[k]())}</div>

          function weightSelect() {
            return (
              <select aria-label="粗细" value={st.fontWeight} onChange={e => setStyle({ fontWeight: e.target.value })}>
                <option value="400">常规</option>
                <option value="500">中等</option>
                <option value="600">半粗</option>
                <option value="700">粗</option>
                <option value="800">特粗</option>
                <option value="900">最粗</option>
              </select>
            )
          }
          function fontStepper() {
            return (
              <div className="ws-xe-stepper">
                <button type="button" aria-label="字号减小" onClick={() => stepFont(-1)}>{minusIcon}</button>
                <input
                  type="number"
                  aria-label="字号（px）"
                  min={12}
                  max={120}
                  value={st.fontSize}
                  onChange={e => setStyle({ fontSize: `${e.target.value}px` })}
                />
                <button type="button" aria-label="字号增大" onClick={() => stepFont(1)}>{plusIcon}</button>
              </div>
            )
          }
          const deleteButton = (
            <button type="button" className="ws-xe-danger" onClick={() => mutateSelectedElement({ type: 'delete-element' })}>
              删除这个元素
            </button>
          )

          const renderTextBlock = () => (
            <section className="ws-xe-panel-sec" aria-label="文字">
              <label className="ws-xe-field">
                <span className="ws-xe-panel-label">选中的文字</span>
                <textarea
                  rows={2}
                  aria-label="选中元素文本内容"
                  value={inspector.text}
                  onChange={e => mutateSelectedElement({ type: 'text', value: e.target.value })}
                />
              </label>
              <div className="ws-xe-pair">
                <div className="ws-xe-field">
                  <span className="ws-xe-field-label">字号</span>
                  {fontStepper()}
                </div>
                <label className="ws-xe-field">
                  <span className="ws-xe-field-label">粗细</span>
                  {weightSelect()}
                </label>
              </div>
              <div className="ws-xe-chips" role="group" aria-label="快捷字号">
                {[
                  ['display', '大标题'],
                  ['h1', '标题'],
                  ['h2', '小标题'],
                  ['body', '正文'],
                  ['caption', '注释'],
                ].map(([id, label]) => {
                  const preset = TEXT_STYLE_PRESETS.find(p => p.id === id)
                  const on = Number.parseFloat(preset.fontSize) === fontPx
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`ws-xe-chip${on ? ' is-on' : ''}`}
                      aria-pressed={on}
                      title={`${preset.fontSize}`}
                      onClick={() => applyTextPreset(id)}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {fold('更多样式：字体、颜色、对齐、间距、背景', renderRows(['textStyle', 'font', 'spacing', 'color', 'align', 'width', 'height', 'grow', 'padding', 'gap', 'fill', 'opacity', 'radius']), { inline: true })}
              {deleteButton}
            </section>
          )

          const renderBoxBlock = () => (
            <section className="ws-xe-panel-sec" aria-label="元素样式">
              <span className="ws-xe-panel-label">这一组的样式</span>
              {renderRows(['fill', 'padding', 'gap', 'width', 'height', 'grow', 'radius', 'opacity'])}
              {fold('更多样式：文字、字体、颜色、对齐', renderRows(['textStyle', 'font', 'weight', 'size', 'spacing', 'color', 'align']), { inline: true })}
              {deleteButton}
            </section>
          )

          // 配图绑在整页（selectedCard.imageUrl），截图位和「这一页的配图」共用这一块
          const renderImageBlock = () => {
            const activeImageSrc = inspector?.imageSrc || selectedCard.imageUrl || ''
            const activeFraming = inspector?.imageFraming || selectedCard.imageFraming || {
              fit: 'cover',
              posX: 50,
              posY: 50,
              zoom: 100,
              panX: 0,
              panY: 0,
            }
            const libraryTile = article.isStandaloneWork ? (
              <button
                type="button"
                className="ws-xe-img-tile is-upload"
                aria-label="从图库选"
                title="从图库选"
                disabled={selectedIsImagePage ? pageOpsLocked : busy || archived}
                onClick={() => { setLibraryChoice(null); setLibraryPickerOpen('card') }}
              >
                {imageIcon}
                <span>从图库选</span>
              </button>
            ) : null
            const usePendingAsset = () => {
              const asset = pendingAsset
              setPendingAsset(null)
              if (selectedIsImagePage) void fillPageWithImage(safeSelected, asset)
              else if (pageOpsReady) setLibraryChoice({ runId: activeRunId, index: safeSelected, asset })
              else applyImageToCard(asset.url)
            }
            const pendingTile = pendingAsset ? (
              <button
                ref={pendingTileRef}
                type="button"
                className="ws-xe-img-tile is-on"
                aria-label="待放：从图库带来的图"
                title="待放：从图库带来的图"
                disabled={selectedIsImagePage ? pageOpsLocked : busy || archived}
                onClick={usePendingAsset}
              >
                <img src={apiUrl(pendingAsset.url)} alt="" />
                <span>待放</span>
              </button>
            ) : null
            const choice = libraryChoice?.runId === activeRunId && libraryChoice.index === safeSelected ? libraryChoice : null
            if (selectedIsImagePage) {
              return (
                <section className="ws-xe-panel-sec" aria-label="整页图片">
                  <span className="ws-xe-panel-label">放一张图进去</span>
                  {pageOpsReady ? <div className="ws-xe-img-grid">{pendingTile}{libraryTile}</div> : null}
                  {pageOpsReady ? <span className="ws-xe-panel-hint">这是一张图片页，可换图或恢复原页</span> : null}
                  {selectedReplacedFrom && pageOpsReady ? (
                    <div className="ws-xe-row">
                      <button type="button" className="ws-xe-btn is-outline" disabled={pageOpsLocked} onClick={() => void restoreImagePage(safeSelected)}>
                        恢复原页
                      </button>
                    </div>
                  ) : null}
                </section>
              )
            }
            return (
              <>
                <section className="ws-xe-panel-sec" aria-label="配图">
                  <span className="ws-xe-panel-label">放一张图进去</span>
                  <div className="ws-xe-img-grid" role="radiogroup" aria-label="选一张文章里的图">
                    {pendingTile}
                    {articleImages.map((img, idx) => {
                      const active = selectedCard.imageUrl === img.url || inspector?.imageSrc === img.url
                      const name = img.caption || (img.kind === 'cover' ? '文章封面' : '文内配图')
                      return (
                        <button
                          key={`${img.url}-${idx}`}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-label={name}
                          title={name}
                          className={`ws-xe-img-tile${active ? ' is-on' : ''}`}
                          onClick={() => applyImageToCard(active ? '' : img.url, img.caption)}
                        >
                          <img src={apiUrl(img.url)} alt="" referrerPolicy={isWechatImageUrl(img.url) ? 'no-referrer' : undefined} />
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      className="ws-xe-img-tile is-upload"
                      aria-label="上传图片"
                      title="上传图片"
                      onClick={() => imageInputRef.current?.click()}
                    >
                      {plusIcon}
                      <span>上传图片</span>
                    </button>
                    {libraryTile}
                  </div>
                  {choice ? (
                    <div className="ws-xe-libchoice" role="group" aria-label="这张图怎么用">
                      <img src={apiUrl(choice.asset.url)} alt="" />
                      <div className="ws-xe-row">
                        <button type="button" className="ws-xe-btn is-outline" onClick={() => { setLibraryChoice(null); applyImageToCard(choice.asset.url) }}>
                          放进配图位
                        </button>
                        <button type="button" className="ws-xe-btn is-outline" disabled={pageOpsLocked} onClick={() => void fillPageWithImage(safeSelected, choice.asset)}>
                          铺满整页
                        </button>
                        <button type="button" className="ws-link" onClick={() => setLibraryChoice(null)}>取消</button>
                      </div>
                    </div>
                  ) : null}
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={handleLocalImageSelect}
                  />
                  <span className="ws-xe-panel-hint">文章封面和文内配图都在这里，也可以上传截图</span>
                  <div className="ws-xe-row">
                    <button
                      type="button"
                      className="ws-xe-btn is-outline"
                      disabled={!selectedCard.imageUrl && !inspector?.imageSrc}
                      onClick={() => setCropImageSrc(wechatImageFetchUrl(activeImageSrc))}
                    >
                      {cropIcon}
                      剪裁
                    </button>
                    <button
                      type="button"
                      className="ws-xe-btn is-muted"
                      disabled={!selectedCard.imageUrl && !inspector?.imageSrc}
                      onClick={() => applyImageToCard('')}
                    >
                      移除图片
                    </button>
                  </div>
                </section>

                {activeImageSrc ? (
                  <section className="ws-xe-panel-sec" aria-label="构图">
                    <span className="ws-xe-panel-label">怎么放</span>
                    <div className="ws-xe-seg3" role="radiogroup" aria-label="显示方式">
                      {[
                        ['cover', '填满'],
                        ['contain', '完整显示'],
                        ['fill', '拉伸'],
                      ].map(([fit, label]) => (
                        <button
                          key={fit}
                          type="button"
                          role="radio"
                          aria-checked={activeFraming.fit === fit}
                          className={activeFraming.fit === fit ? 'is-on' : ''}
                          onClick={() => updateCardImageFraming({ fit })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="ws-xe-sliders">
                      <span>缩放</span>
                      <input type="range" aria-label="图片缩放" min={60} max={200} step={5} value={activeFraming.zoom} onChange={e => updateCardImageFraming({ zoom: Number(e.target.value) })} />
                      <em>{activeFraming.zoom}%</em>
                      <span>左右</span>
                      <input type="range" aria-label="图片左右位置" min={0} max={100} value={activeFraming.posX} onChange={e => updateCardImageFraming({ posX: Number(e.target.value) })} />
                      <em>{activeFraming.posX}%</em>
                      <span>上下</span>
                      <input type="range" aria-label="图片上下位置" min={0} max={100} value={activeFraming.posY} onChange={e => updateCardImageFraming({ posY: Number(e.target.value) })} />
                      <em>{activeFraming.posY}%</em>
                    </div>
                    <div className="ws-xe-chips" role="group" aria-label="快捷位置">
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'cover', posX: 0, panX: 0 })}>最左</button>
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'cover', posX: 50, panX: 0 })}>居中</button>
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'cover', posX: 85, panX: 0 })}>偏右</button>
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'cover', posX: 100, panX: 0 })}>最右</button>
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'contain', zoom: 100, panX: 0, panY: 0 })}>完整不裁切</button>
                      <button type="button" className="ws-xe-chip" onClick={() => updateCardImageFraming({ fit: 'cover', posX: 50, posY: 50, zoom: 100, panX: 0, panY: 0 })}>重置</button>
                    </div>
                    {fold('微调位置', (
                      <div className="ws-xe-sliders">
                        <span>水平平移</span>
                        <input type="range" aria-label="图片水平平移" min={-300} max={300} step={4} value={activeFraming.panX} onChange={e => updateCardImageFraming({ panX: Number(e.target.value) })} />
                        <em>{activeFraming.panX}px</em>
                        <span>垂直平移</span>
                        <input type="range" aria-label="图片垂直平移" min={-300} max={300} step={4} value={activeFraming.panY} onChange={e => updateCardImageFraming({ panY: Number(e.target.value) })} />
                        <em>{activeFraming.panY}px</em>
                      </div>
                    ), { inline: true })}
                    <span className="ws-xe-panel-hint">也可以直接在卡片上按住图片拖动</span>
                  </section>
                ) : null}
              </>
            )
          }

          const renderCopyForm = () => (
            <div className="ws-derive-xhs-editor">
              <label className="ws-field">
                <span>
                  顶部角标
                  <em className={`ws-derive-count ${charCount(selectedCard.badge ?? '') > badgeMax ? 'is-over' : ''}`}>
                    {charCount(selectedCard.badge ?? '')} / {badgeMax}
                  </em>
                </span>
                <input
                  type="text"
                  value={selectedCard.badge ?? ''}
                  onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, badge: event.target.value })}
                />
              </label>

              <label className="ws-field">
                <span>
                  卡片标题{selectedCard.kind === 'quote' ? '（可选）' : ''}
                  <em className={`ws-derive-count ${charCount(selectedCard.heading) > DERIVE_LIMITS.xhs.heading ? 'is-over' : ''}`}>
                    {charCount(selectedCard.heading)} / {DERIVE_LIMITS.xhs.heading}
                  </em>
                </span>
                <input
                  type="text"
                  value={selectedCard.heading}
                  onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, heading: event.target.value })}
                />
              </label>

              <label className="ws-field">
                <span>
                  高光句（可选）
                  <em className={`ws-derive-count ${charCount(selectedCard.accent ?? '') > accentMax ? 'is-over' : ''}`}>
                    {charCount(selectedCard.accent ?? '')} / {accentMax}
                  </em>
                </span>
                <input
                  type="text"
                  value={selectedCard.accent ?? ''}
                  onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, accent: event.target.value })}
                />
              </label>

              {selectedCard.kind === 'cover' ? (
                <div className="ws-derive-tags-wrap">
                  <div className="ws-derive-lines-head">
                    <span>封面胶囊标签（最多 {coverTagMax} 个）</span>
                    <span className="ws-derive-count">{(selectedCard.tags ?? []).length} / {coverTagMax}</span>
                  </div>
                  {(selectedCard.tags ?? []).length > 0 ? (
                    <div className="ws-derive-tag-chips">
                      {(selectedCard.tags ?? []).map(tag => (
                        <span className="ws-derive-tag" key={tag}>
                          {tag}
                          <button
                            type="button"
                            aria-label={`移除封面标签 ${tag}`}
                            onClick={() => rebuildCardHtml(safeSelected, {
                              ...selectedCard,
                              tags: (selectedCard.tags ?? []).filter(t => t !== tag),
                            })}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {(selectedCard.tags ?? []).length < coverTagMax ? (
                    <div className="ws-derive-line-row">
                      <input
                        type="text"
                        placeholder="空格或逗号分隔后回车"
                        value={coverTagInput}
                        onChange={event => setCoverTagInput(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            addCoverTagsFromInput()
                          }
                        }}
                      />
                      <button type="button" className="ws-btn" onClick={addCoverTagsFromInput}>添加</button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="ws-derive-lines-edit">
                <div className="ws-derive-lines-head">
                  <span>正文条目（每行 ≤ {DERIVE_LIMITS.xhs[selectedCard.kind]?.lineChars ?? 28} 字）</span>
                  {selectedCard.lines.length < (DERIVE_LIMITS.xhs[selectedCard.kind]?.lines[1] ?? 5) ? (
                    <button
                      type="button"
                      className="ws-link"
                      onClick={() => rebuildCardHtml(safeSelected, {
                        ...selectedCard,
                        lines: [...selectedCard.lines, ''],
                      })}
                    >
                      + 加一行
                    </button>
                  ) : null}
                </div>
                {CARD_LINE_HINTS[selectedCard.kind] ? (
                  <p className="ws-derive-line-hint">{CARD_LINE_HINTS[selectedCard.kind]}</p>
                ) : null}
                {selectedCard.lines.map((line, lineIndex) => {
                  const lineMax = DERIVE_LIMITS.xhs[selectedCard.kind]?.lineChars ?? 28
                  const lineLen = charCount(line)
                  return (
                    <div className="ws-derive-line-row" key={lineIndex}>
                      <input
                        type="text"
                        value={line}
                        onChange={event => {
                          const next = selectedCard.lines.map((item, idx) => (idx === lineIndex ? event.target.value : item))
                          rebuildCardHtml(safeSelected, { ...selectedCard, lines: next })
                        }}
                      />
                      <span className={`ws-derive-count ${lineLen > lineMax ? 'is-over' : ''}`}>{lineLen}/{lineMax}</span>
                      {selectedCard.lines.length > (DERIVE_LIMITS.xhs[selectedCard.kind]?.lines[0] ?? 0) ? (
                        <button
                          type="button"
                          className="ws-derive-line-del"
                          aria-label={`删除第 ${lineIndex + 1} 行`}
                          title="删除这一行"
                          onClick={() => rebuildCardHtml(safeSelected, {
                            ...selectedCard,
                            lines: selectedCard.lines.filter((_, idx) => idx !== lineIndex),
                          })}
                        >
                          <svg {...svg} width={14} height={14}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                        </button>
                      ) : null}
                    </div>
                  )
                })}
              </div>

              <label className="ws-field">
                <span>
                  底部要点框（可选）
                  <em className={`ws-derive-count ${charCount(selectedCard.callout ?? '') > calloutMax ? 'is-over' : ''}`}>
                    {charCount(selectedCard.callout ?? '')} / {calloutMax}
                  </em>
                </span>
                <input
                  type="text"
                  value={selectedCard.callout ?? ''}
                  onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, callout: event.target.value })}
                />
              </label>

              <button type="button" className="ws-xe-btn is-outline ws-xe-self-start" onClick={() => rebuildCardHtml(safeSelected)}>
                按默认模板重排这一页
              </button>
            </div>
          )

          const submitRedesign = () => handleRedesignCard(safeSelected, cardPrompt, cardRefImages)
          const imagePageRedesignHint = (
            <div className="ws-xe-row">
              <button type="button" className="ws-xe-btn is-outline" disabled title="图片页不需要 AI 出图">重做这页</button>
              <span className="ws-xe-panel-hint">图片页不需要 AI 出图</span>
            </div>
          )
          const redesignBody = (
            <>
              <div className="ws-cd-prompt-head">
                <span className="ws-xe-panel-hint">只改这一页，其他页不动</span>
                <span
                  className={`ws-derive-count ${cardPromptOver ? 'is-over' : ''}`}
                  aria-live="polite"
                >
                  {cardPromptCount} / {DERIVE_LIMITS.xhs.cardPrompt} 字
                </span>
              </div>
              {selectedCard.html && pageIssues(safeSelected)?.length && !cardPrompt && (
                <button type="button" className="ws-link" disabled={busy || archived}
                  onClick={() => {
                    setCardPrompt(qualityPrompt(pageIssues(safeSelected)))
                    setCardPasteOver(null)
                  }}>
                  填入质检建议
                </button>
              )}
              <textarea
                rows={3}
                aria-label="这一页想怎么改"
                aria-invalid={cardPromptOver || undefined}
                className={cardPromptOver ? 'is-over' : undefined}
                placeholder="想怎么改？比如：标题再大一点，换成左右对比（Shift+Enter 换行）"
                value={cardPrompt}
                disabled={busy || archived}
                onChange={e => {
                  const nextValue = e.target.value
                  setCardPrompt(nextValue)
                  if (charCount(nextValue) <= DERIVE_LIMITS.xhs.cardPrompt) {
                    setCardPasteOver(null)
                  }
                }}
                onPaste={event => {
                  const files = extractClipboardImageFiles(event)
                  if (files.length) {
                    event.preventDefault()
                    void appendRefImages(files, { max: 2, currentCount: cardRefImages.length, setter: setCardRefImages, label: '单页重设计' })
                    return
                  }
                  const pastedText = event.clipboardData?.getData('text/plain') || ''
                  if (!pastedText) return
                  const check = measureXhsPromptPaste({
                    currentValue: cardPrompt,
                    pastedText,
                    selectionStart: event.currentTarget.selectionStart,
                    selectionEnd: event.currentTarget.selectionEnd,
                    limit: DERIVE_LIMITS.xhs.cardPrompt,
                  })
                  if (check.exceeded) {
                    setCardPasteOver({ count: check.count, over: check.over })
                    toast(`粘贴内容超出单页重绘提示词 ${check.limit} 字上限（当前 ${check.count} 字，多出 ${check.over} 字），已完整保留未截断，请精简后再重做。`, true)
                  } else {
                    setCardPasteOver(null)
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    submitRedesign()
                  }
                }}
              />
              {cardPromptOver ? (
                <p className="ws-cd-prompt-alert" role="alert">
                  {cardPasteOver
                    ? `粘贴内容超出 ${DERIVE_LIMITS.xhs.cardPrompt} 字上限（当前 ${cardPromptCount} 字，多出 ${cardPromptCount - DERIVE_LIMITS.xhs.cardPrompt} 字），已完整保留未截断，请精简后再重做。`
                    : `单页重绘提示词超出 ${DERIVE_LIMITS.xhs.cardPrompt} 字上限（当前 ${cardPromptCount} 字，多出 ${cardPromptCount - DERIVE_LIMITS.xhs.cardPrompt} 字），请精简后再重做。`}
                </p>
              ) : null}
              <input
                ref={cardRefInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={event => {
                  const files = event.target.files
                  void appendRefImages(files, { max: 2, currentCount: cardRefImages.length, setter: setCardRefImages, label: '单页重设计' })
                  event.target.value = ''
                }}
              />
              {cardRefImages.length > 0 ? (
                <>
                  <div className="ws-cd-ref-strip is-compact" aria-label="已添加的参考图">
                    {cardRefImages.map((src, idx) => (
                      <div key={`${idx}-${src.slice(-16)}`} className="ws-cd-ref-thumb">
                        <img src={src} alt={`参考图 ${idx + 1}`} />
                        <button
                          type="button"
                          className="ws-cd-ref-remove"
                          aria-label={`移除第 ${idx + 1} 张参考图`}
                          disabled={busy}
                          onClick={() => setCardRefImages(prev => prev.filter((_, i) => i !== idx))}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                  {modelSupportsImages === false ? (
                    <span className="ws-cd-vision-hint is-warn">
                      当前模型看不了图，重做时会忽略参考图（换一个能识图的模型）
                    </span>
                  ) : null}
                </>
              ) : null}
              <div className="ws-xe-row">
                <button
                  type="button"
                  className="ws-xe-btn is-outline"
                  disabled={busy || archived || cardRefImages.length >= 2}
                  onClick={() => cardRefInputRef.current?.click()}
                  title="最多 2 张，也可以在上面的输入框里直接粘贴截图"
                >
                  {imageIcon}
                  添加参考图
                </button>
                <span className="ws-xe-panel-hint">{cardRefImages.length > 0 ? `${cardRefImages.length} / 2 张` : '最多 2 张'}</span>
                <span className="ws-grow" />
                <button
                  type="button"
                  className="ws-xe-btn is-outline"
                  disabled={busy || archived || cardPromptOver}
                  onClick={submitRedesign}
                >
                  {pending === `derive/xhs/card/${safeSelected}` ? '正在重做…' : '重做这页'}
                </button>
              </div>
            </>
          )

          const layersBody = (
            <>
              <div className="ws-xe-row">
                {collapsedTreeIds.size > 0 ? (
                  <button type="button" className="ws-link" onClick={() => setCollapsedTreeIds(new Set())}>
                    展开全部
                  </button>
                ) : null}
                <button type="button" className="ws-link" onClick={() => setTallTree(v => !v)}>
                  {tallTree ? '收起高度' : '展开大图层'}
                </button>
              </div>
              <div
                ref={treeWrapRef}
                className={`ws-cd-tree-wrap ${tallTree ? 'is-tall' : ''}`}
                aria-label="图层"
              >
                {renderLayerTreeNodes(
                  layerTree,
                  selectedElId,
                  id => setSelectedElId(id),
                  collapsedTreeIds,
                  id => setCollapsedTreeIds(prev => {
                    const next = new Set(prev)
                    if (next.has(id)) next.delete(id)
                    else next.add(id)
                    return next
                  }),
                )}
              </div>
              <div className="ws-xe-chips">
                <button type="button" className="ws-xe-chip" onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'text' })}>+ 文本</button>
                <button type="button" className="ws-xe-chip" onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'pill' })}>+ 胶囊</button>
                <button type="button" className="ws-xe-chip" onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'slot' })}>+ 截图位</button>
                <button type="button" className="ws-xe-chip" onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'callout' })}>+ 结论框</button>
              </div>
            </>
          )

          const layoutBody = (
            <>
              <select
                aria-label="页面版式"
                value={selectedCard?.kind}
                disabled={safeSelected === 0}
                onChange={event => {
                  const nextCard = { ...selectedCard, kind: event.target.value }
                  rebuildCardHtml(safeSelected, nextCard)
                }}
              >
                {kindOptions.map(k => (
                  <option key={k} value={k}>{CARD_KIND_LABELS[k] ?? k}</option>
                ))}
              </select>
              {safeSelected === 0 ? <span className="ws-xe-panel-hint">封面页的版式固定，不能换</span> : null}
              <button type="button" className="ws-xe-btn is-outline ws-xe-self-start" onClick={() => rebuildCardHtml(safeSelected)}>
                按这个版式重排这一页
              </button>
            </>
          )

          const codeBody = (
            <>
              <span className="ws-xe-panel-label">这一页的 HTML</span>
              <span className="ws-xe-panel-hint">卡片尺寸 1080 × 1440，改完画布马上更新。颜色写成 var(--xhs-accent) 这类变量，换配色时会跟着变。</span>
              <textarea
                className="ws-cd-code-editor"
                style={{ minHeight: '280px' }}
                aria-label="这一页的 HTML"
                value={selectedCardHtml}
                onChange={e => updateCard(safeSelected, { html: e.target.value })}
              />
              <span className="ws-xe-panel-label">只给这一页用的 CSS（可不填）</span>
              <textarea
                className="ws-cd-code-editor"
                style={{ minHeight: '110px' }}
                aria-label="这一页专属 CSS"
                placeholder=".my-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }"
                value={selectedCard?.pageCss || ''}
                onChange={e => updateCard(safeSelected, { pageCss: e.target.value })}
              />
              <span className="ws-xe-panel-label">整套共用的 CSS</span>
              <span className="ws-xe-panel-hint">写在这里的样式对每一页都生效。</span>
              <textarea
                className="ws-cd-code-editor"
                style={{ minHeight: '110px' }}
                aria-label="整套共用 CSS"
                placeholder=".story-kicker { color: var(--xhs-accent); font-weight: 800; }"
                value={draft.customCss || ''}
                onChange={e => updateDraft(prev => ({ ...prev, customCss: e.target.value }))}
              />
            </>
          )

          const notesBody = (
            <section className="ws-xe-panel-sec" aria-label={notesLabel}>
              <div className="ws-derive-xhs-editor">
                <label className="ws-field">
                  <span>
                    {newspic ? '贴图标题' : '笔记标题'}
                    <em className={`ws-derive-count ${titleCount === 0 || titleCount > DERIVE_LIMITS.xhs.title ? 'is-over' : ''}`}>
                      {titleCount} / {DERIVE_LIMITS.xhs.title}
                    </em>
                  </span>
                  <input
                    type="text"
                    value={draft.title}
                    onChange={event => updateDraft(prev => ({ ...prev, title: event.target.value }))}
                  />
                </label>

                <label className="ws-field">
                  <span>
                    正文
                    <em className={`ws-derive-count ${bodyCount < DERIVE_LIMITS.xhs.body[0] || bodyCount > DERIVE_LIMITS.xhs.body[1] ? 'is-over' : ''}`}>
                      {bodyCount} / {DERIVE_LIMITS.xhs.body[1]}
                    </em>
                  </span>
                  <textarea
                    rows={8}
                    value={draft.body}
                    onChange={event => updateDraft(prev => ({ ...prev, body: event.target.value }))}
                  />
                </label>

                <div className="ws-derive-tags-wrap">
                  <div className="ws-derive-lines-head">
                    <span>标签（3–10 个）</span>
                    <span className={`ws-derive-count ${draft.tags.length < 3 || draft.tags.length > 10 ? 'is-over' : ''}`}>
                      {draft.tags.length} / {DERIVE_LIMITS.xhs.tags[1]}
                    </span>
                  </div>
                  <div className="ws-derive-tag-chips">
                    {draft.tags.map(tag => (
                      <span className="ws-derive-tag" key={tag}>
                        #{tag}
                        <button type="button" aria-label={`移除标签 ${tag}`} onClick={() => removeTag(tag)}>×</button>
                      </span>
                    ))}
                  </div>
                  <div className="ws-derive-line-row">
                    <input
                      type="text"
                      placeholder="输入标签，空格或逗号分隔后回车添加"
                      value={tagInput}
                      onChange={event => setTagInput(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          addTagsFromInput()
                        }
                      }}
                    />
                    <button type="button" className="ws-btn" onClick={addTagsFromInput}>添加</button>
                  </div>
                </div>

                <button
                  type="button"
                  className="ws-xe-btn is-outline ws-xe-self-start"
                  disabled={busy}
                  onClick={() => copyText(xhsClipboardText(draft), '已复制标题、正文与标签')}
                >
                  {newspic ? '复制贴图文案' : '复制笔记文案'}
                </button>
              </div>
            </section>
          )

          const isNotes = panelMode === 'notes'
          const kindLabel = CARD_KIND_LABELS[selectedCard?.kind] ?? selectedCard?.kind ?? ''
          return (
            <aside className="ws-cd-inspector is-docked" aria-label={isNotes ? notesLabel : `第 ${safeSelected + 1} 页`}>
              <div className="ws-xe-panel-head">
                <div className="ws-xe-panel-titles">
                  <strong>{isNotes ? notesLabel : `第 ${safeSelected + 1} 页 · ${kindLabel}`}</strong>
                  <span>{isNotes ? '发布时用的标题、正文和标签' : subLine}</span>
                </div>
                <button
                  type="button"
                  className="ws-xe-icon-btn"
                  title="收起面板（Esc）"
                  aria-label="收起面板"
                  onClick={() => setInspectorOpen(false)}
                >
                  {closeIcon}
                </button>
              </div>

              <div className="ws-cd-inspector-body ws-view-enter" key={panelMode}>
                {isNotes ? notesBody : selectedCard && selectedIsImagePage ? (
                  <>
                    {renderImageBlock()}
                    <section className="ws-xe-panel-sec" aria-label="重做这页">
                      <span className="ws-xe-panel-label">重做这页</span>
                      {imagePageRedesignHint}
                    </section>
                  </>
                ) : selectedCard ? (
                  <>
                    {mode === 'text' ? renderTextBlock()
                      : mode === 'image' ? renderImageBlock()
                        : mode === 'box' ? renderBoxBlock()
                          : (
                            <section className="ws-xe-panel-sec" aria-label="这一页的文案">
                              <span className="ws-xe-panel-label">这一页的文案</span>
                              {renderCopyForm()}
                            </section>
                          )}
                    {mode === 'image' ? (
                      <section className="ws-xe-panel-sec" aria-label="截图位样式">
                        {fold('更多样式：大小、背景、圆角、文字', renderRows(['width', 'height', 'grow', 'padding', 'fill', 'opacity', 'radius', 'textStyle', 'font', 'weight', 'size', 'spacing', 'color', 'align']), { inline: true })}
                        {deleteButton}
                      </section>
                    ) : (
                      <section className="ws-xe-panel-sec" aria-label="重做这页">
                        <span className="ws-xe-panel-label">重做这页</span>
                        {redesignBody}
                      </section>
                    )}
                    <nav className="ws-xe-folds" aria-label="更多">
                      {mode === 'image' ? fold('重做这页', redesignBody) : null}
                      {fold('图层和添加元素（文本、胶囊、截图位、结论框）', layersBody)}
                      {fold('换一种页面版式', layoutBody, { aside: kindLabel })}
                      {mode === 'page' && st ? fold('整页样式', renderRows(['fill', 'padding', 'gap', 'width', 'height', 'grow', 'radius', 'opacity', 'textStyle', 'font', 'weight', 'size', 'spacing', 'color', 'align'])) : null}
                      {mode !== 'page' ? fold('这一页的文案', renderCopyForm()) : null}
                      {mode !== 'image' ? fold('这一页的配图', renderImageBlock(), { open: Boolean(pendingAsset || libraryChoice) }) : null}
                      {fold('这一页的代码', codeBody)}
                    </nav>
                  </>
                ) : null}
              </div>
            </aside>
          )
        })()}
        </div>
      ) : null}

      {redesignConfirmMounted && activeRedesignConfirm ? (
        <div className={`ws-scrim${redesignConfirmClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setRedesignConfirm(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label={`确认重设计第 ${activeRedesignConfirm.index + 1} 页`}>
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">第 {activeRedesignConfirm.index + 1} 页有未保存修改</h2>
            </div>
            <p>
              你在第 {activeRedesignConfirm.index + 1} 页有尚未保存的本地修改。直接重设计会基于服务端已保存版本重新生成并替换这一页（其他页的未保存修改不受影响）。你可以先保存再基于你的修改重设计，或直接覆盖本页。
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setRedesignConfirm(null)}>取消</button>
              <button
                type="button"
                className="ws-btn"
                onClick={() => {
                  const target = activeRedesignConfirm
                  setRedesignConfirm(null)
                  void executeRedesignCard(target.index, target.cardPrompt, { saveFirst: false, referenceImages: target.referenceImages || [] })
                }}
              >
                覆盖本页并重设计
              </button>
              <button
                type="button"
                className="ws-btn is-primary"
                onClick={() => {
                  const target = activeRedesignConfirm
                  setRedesignConfirm(null)
                  void executeRedesignCard(target.index, target.cardPrompt, { saveFirst: true, referenceImages: target.referenceImages || [] })
                }}
              >
                先保存再重设计
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {runDeleteMounted && activeRunDelete ? (
        <div className={`ws-scrim${runDeleteClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setRunDeleteConfirm(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label="删除图卡版本">
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">
                {activeRunDelete.mode === 'topbar' ? '删除图卡' : `删除版本「${activeRunDelete.run?.styleLabel || '未命名风格'}」`}
              </h2>
            </div>
            <p>
              贴图和小红书共用版本，删除后两处都会移除。
              {activeRunDelete.mode === 'topbar'
                ? `当前共有 ${xhsRuns.length} 套历史风格。你可以仅删除当前版本「${activeRunDelete.run?.styleLabel || '当前风格'}」（自动保留其余 ${xhsRuns.length - 1} 套），或一次性清空全部记录。`
                : xhsRuns.length > 1
                  ? `确定删除版本 #${runOrderMap.get(activeRunDelete.run?.id) ?? ''}「${activeRunDelete.run?.styleLabel || '未命名风格'}」？其余 ${xhsRuns.length - 1} 套历史版本不受影响。`
                  : '确定删除这套图卡？'}
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setRunDeleteConfirm(null)}>取消</button>
              {activeRunDelete.mode === 'topbar' ? (
                <>
                  <button
                    type="button"
                    className="ws-btn"
                    style={{ color: 'var(--bad)' }}
                    disabled={busy}
                    onClick={async () => {
                      setRunDeleteConfirm(null)
                      const ok = await deleteDerivative({ id: article.id, platform: 'xhs' })
                      if (ok) toast('已清空全部图卡版本')
                    }}
                  >
                    清空全部 {xhsRuns.length} 套
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-primary"
                    disabled={busy}
                    onClick={async () => {
                      const targetId = activeRunDelete.run?.id
                      setRunDeleteConfirm(null)
                      if (!targetId) return
                      if (article.isStandaloneWork) {
                        try {
                          await deleteNewspicRunAction({ workId: article.workId || article.id, expectedRev: article.rev, runId: targetId })
                          clearDeriveDraft(article.id, 'xhs', targetId)
                          toast('已删除当前版本，已自动切换到其他版本')
                        } catch (err) {
                          toast(err?.message || '删除版本失败', true)
                        }
                        return
                      }
                      if (await deleteXhsRun({ id: article.id, runId: targetId })) {
                        toast('已删除当前版本，已自动切换到其他版本')
                      }
                    }}
                  >
                    仅删除当前版本
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={busy}
                  onClick={async () => {
                    const targetRun = activeRunDelete.run
                    setRunDeleteConfirm(null)
                    if (!targetRun?.id) return
                    if (article.isStandaloneWork) {
                      try {
                        await deleteNewspicRunAction({ workId: article.workId || article.id, expectedRev: article.rev, runId: targetRun.id })
                        clearDeriveDraft(article.id, 'xhs', targetRun.id)
                        toast(`已删除版本「${targetRun.styleLabel || '历史版本'}」`)
                      } catch (err) {
                        toast(err?.message || '删除版本失败', true)
                      }
                      return
                    }
                    if (await deleteXhsRun({ id: article.id, runId: targetRun.id })) {
                      toast(`已删除版本「${targetRun.styleLabel || '历史版本'}」`)
                    }
                  }}
                >
                  确定删除
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {lightboxMounted && activeLightbox !== null && lightboxCard && lightboxPayload ? (() => {
        const lbRenderOpts = buildXhsRenderOptions(lightboxPayload, {
          index: activeLightbox,
          total: lightboxCards.length,
          author,
          palette,
        })
        const lbDeckStyle = XHS_DECK_STYLES.includes(lbRenderOpts.deckStyle) ? lbRenderOpts.deckStyle : 'tech'
        const lbTweaks = lbRenderOpts.tweaks
        const lbIsPersonal = lbRenderOpts.mode === 'personal' || Boolean(lbRenderOpts.templateSnapshot)
        const lbFinalOpts = { ...lbRenderOpts, deckStyle: lbDeckStyle }
        const lbThemeVars = activeLightboxRun?.id === activeRunId
          ? themeVars
          : resolveXhsThemeVars({ deckStyle: lbDeckStyle, palette, tweaks: lbTweaks, templateSnapshot: lbRenderOpts.templateSnapshot })
        const lbRunOrder = runOrderMap.get(activeLightboxRun?.id) ?? 1
        const lbIsActive = activeLightboxRun?.id === activeRunId
        const multiple = lightboxRuns.length > 1
        const label = activeLightboxRun?.styleLabel || '图文预览'
        return (
          <div className={`ws-scrim ws-lb-scrim${lightboxClosing ? ' is-closing' : ''}`} onClick={closeLightbox}>
            <div
              className={`ws-dialog ws-derive-lightbox${multiple ? ' has-editions' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-label={`第 ${activeLightbox + 1} 页卡片大图预览`}
              onKeyDown={event => {
                if (event.key !== 'Tab') return
                const stops = [...event.currentTarget.querySelectorAll('button:enabled, select:enabled')]
                  .filter(el => el.offsetWidth > 0)
                const first = stops[0]
                const last = stops[stops.length - 1]
                if (event.target === (event.shiftKey ? first : last)) {
                  event.preventDefault()
                  ;(event.shiftKey ? last : first).focus()
                }
              }}
              onClick={event => event.stopPropagation()}
            >
              <header className="ws-lb-head">
                <strong title={label}>#{lbRunOrder}　{label}</strong>
                {multiple && (
                  <select aria-label="选择风格版本" value={activeLightboxRun?.id}
                    onChange={event => {
                      setLightboxRunId(event.target.value)
                      event.currentTarget.closest('header').querySelector('button').focus({ preventScroll: true })
                    }}>
                    {lightboxRuns.map(run => (
                      <option key={run.id} value={run.id}>#{runOrderMap.get(run.id)}　{run.styleLabel || '未命名'}</option>
                    ))}
                  </select>
                )}
                <span className="ws-lb-kind">{CARD_KIND_LABELS[lightboxCard.kind] ?? lightboxCard.kind}</span>
                <button type="button" className="ws-lb-icon" aria-label="关闭" title="关闭 (Esc)" autoFocus onClick={closeLightbox}>
                  <XeIcon d={XE_ICON.close} size={18} />
                </button>
              </header>
              {multiple && <PreviewEditions runs={lightboxRuns} selectedId={activeLightboxRun?.id}
                order={runOrderMap} payloadFor={getRunDisplayPayload} onSelect={setLightboxRunId} author={author} palette={palette} />}
              <PreviewStage>{frame => (
                <div key={`${activeLightboxRun?.id ?? 'active'}-${activeLightbox}`} className={lightboxSlideClass}>
                  {lightboxPending ? (
                    <div
                      className={`ws-cd-skeleton-card ${isCardActiveAt(activeLightbox) ? 'is-active' : ''}`}
                      style={{ width: frame.width, height: frame.height }}
                      aria-label={`第 ${activeLightbox + 1} 页正在精绘`}
                    >
                      <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[lightboxCard.kind] ?? lightboxCard.kind}</span>
                      <strong className="ws-cd-skel-heading" style={{ fontSize: '20px' }}>{lightboxCard.heading || `第 ${activeLightbox + 1} 页`}</strong>
                      <div className="ws-cd-skel-line is-short" />
                      <div className="ws-cd-skel-block" />
                      <div className="ws-cd-skel-status" style={{ fontSize: '14px' }}>
                        {isCardActiveAt(activeLightbox)
                          ? `正在精绘第 ${activeLightbox + 1} 页，完成后自动展示…`
                          : `排队等待精绘（第 ${activeLightbox + 1} 页），完成后自动展示…`}
                      </div>
                    </div>
                  ) : (
                    <div
                      className="ws-cd-viewport"
                      style={{ width: frame.width, height: frame.height }}
                    >
                      <div className="ws-cd-scale-layer" style={{ transform: `scale(${frame.zoom})` }}>
                        <XhsArtboardShadow visualMatch={lightboxCard?.visualMatch}
                          html={ensureCardHtml(lightboxCard, lbFinalOpts)}
                          fallbackHtml={lightboxCard?.html ? synthesizeCardHtml(lightboxCard, lbFinalOpts) : ''}
                          decorSvg={renderCardAmbientDecor({
                            preset: lbTweaks.decor || 'auto',
                            scope: lbTweaks.decorScope || 'smart',
                            cardKind: lightboxCard.kind,
                            deckStyle: lbDeckStyle,
                            designPrompt: lbIsPersonal ? '' : (lbFinalOpts.designPrompt || ''),
                            artDirection: lbFinalOpts.artDirection || null,
                          })}
                          className={resolveArtboardClassName(lightboxCard, lbFinalOpts)}
                          themeVars={lbThemeVars}
                          styleText={buildCardStyleText({
                            customCss: lbFinalOpts.customCss || '',
                            pageCss: lightboxCard.pageCss || '',
                          })}
                          fallbackStyleText={buildCardStyleText({
                            customCss: lbFinalOpts.customCss || '',
                            pageCss: '',
                          })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}</PreviewStage>
              <div className="ws-lb-foot">
                <button type="button" className="ws-lb-icon" aria-label="上一页" title="上一页 (←)"
                  disabled={activeLightbox === 0} onClick={() => setLightboxIndex(activeLightbox - 1)}>
                  <XeIcon d="m15 5-7 7 7 7" size={17} />
                </button>
                <span className="ws-lb-page" aria-live="polite">
                  <b>{String(activeLightbox + 1).padStart(2, '0')}</b> / {String(lightboxCards.length).padStart(2, '0')}
                </span>
                <button type="button" className="ws-lb-icon" aria-label="下一页" title="下一页 (→)"
                  disabled={activeLightbox >= lightboxCards.length - 1} onClick={() => setLightboxIndex(activeLightbox + 1)}>
                  <XeIcon d="m9 5 7 7-7 7" size={17} />
                </button>
                <span className="ws-grow" />
                {!lbIsActive && activeLightboxRun ? (
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={busy || archived}
                    onClick={async () => {
                      const targetIndex = activeLightbox
                      const targetId = activeLightboxRun.id
                      closeLightbox()
                      await handleSelectRun(targetId, { exitCompare: true })
                      setSelectedIndex(targetIndex)
                    }}
                  >
                    设为当前并编辑
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={lightboxPending}
                    onClick={() => {
                      setSelectedIndex(activeLightbox)
                      setPanelMode('card')
                      setInspectorOpen(true)
                      closeLightbox()
                    }}
                  >
                    编辑此页
                  </button>
                )}
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={lightboxPending || exportingCards}
                  onClick={() => downloadRunCard(activeLightbox, activeLightboxRun, lightboxPayload)}
                >
                  {downloadingCard === `${activeLightboxRun?.id ?? 'active'}:${activeLightbox}` ? '导出中…' : '下载图片'}
                </button>
              </div>
            </div>
          </div>
        )
      })() : null}

      <LibraryPicker
        open={Boolean(libraryPickerOpen)}
        mode={libraryPickerOpen === 'insert' ? 'insert' : 'card'}
        pageIndex={safeSelected}
        pageCount={cards.length}
        onPick={handleLibraryPick}
        onClose={closeLibraryPicker}
      />
      <NewspicAiPageDialog
        open={aiPageOpen}
        choices={pageAssetChoices(article.inputRefs)}
        onSubmit={handleAddAiPage}
        onClose={closeAiPage}
      />
      {pageOpsReady ? (
        <input ref={pageUploadInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={handlePageUpload} />
      ) : null}
      {pageCrop ? (
        <XhsImageCropModal
          src={pageCrop.src}
          initialAspect="3:4"
          compress={false}
          onCancel={() => setPageCrop(null)}
          onApply={dataUrl => void handlePageCropApply(dataUrl)}
        />
      ) : null}
      {cropImageSrc ? (
        <XhsImageCropModal
          src={cropImageSrc}
          onCancel={() => setCropImageSrc('')}
          onApply={croppedDataUrl => {
            const resetFraming = { fit: 'cover', posX: 50, posY: 50, zoom: 100, panX: 0, panY: 0 }
            const rootEl = artboardRefs.current[safeSelected]
            if (rootEl) {
              annotateArtboardDom(rootEl)
              const nextHtml = applyElementMutation(rootEl, selectedElId, {
                type: 'replace-image-src',
                src: croppedDataUrl,
                framing: resetFraming,
              })
              updateCard(safeSelected, { imageUrl: croppedDataUrl, imageFraming: resetFraming, html: nextHtml })
            } else if (selectedCard) {
              rebuildCardHtml(safeSelected, { ...selectedCard, imageUrl: croppedDataUrl, imageFraming: resetFraming })
            }
            setCropImageSrc('')
            toast('已应用剪裁后的图片')
          }}
        />
      ) : null}
    </section>
  )
}

export function DeriveView({ article, brand, newspic }) {
  const pending = useStudio(s => s.pending)
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const [selectedTab, setTab] = React.useState('markdown')
  const tab = newspic ? 'xhs' : selectedTab
  const [confirmState, setConfirmState] = React.useState(null)
  const { mounted: confirmMounted, closing: confirmClosing, value: activeConfirm } = usePresenceValue(confirmState)

  const runGenerate = async (platform, variant, confirmOverwrite, {
    designPrompt = '',
    referenceImages = [],
    runId = '',
    mode = null,
    templateId = '',
    templateRevision = null,
    target = 'toutiao',
  } = {}) => {
    const res = await generateDerivative({
      id: article.id,
      platform,
      variant,
      target,
      mode,
      templateId,
      templateRevision,
      designPrompt,
      referenceImages,
      confirmOverwrite,
      runId,
    })
    if (res.needsConfirm) {
      setConfirmState({
        type: 'generate',
        platform,
        variant,
        mode,
        templateId,
        templateRevision,
        designPrompt,
        referenceImages,
        runId,
        reason: 'edited',
      })
    }
  }

  const handleGenerate = async (platform, variant, {
    dirty = false,
    record = null,
    draft = null,
    runId = '',
    mode = null,
    templateId = '',
    templateRevision = null,
    designPrompt = '',
    referenceImages = [],
    target = 'toutiao',
  } = {}) => {
    if (platform === 'xhs') {
      const promptLen = charCount(designPrompt)
      if (promptLen > DERIVE_LIMITS.xhs.designPrompt) {
        toast(`整套设计提示词超出 ${DERIVE_LIMITS.xhs.designPrompt} 字上限（当前 ${promptLen} 字，多出 ${promptLen - DERIVE_LIMITS.xhs.designPrompt} 字），未自动截断，请精简后再生成。`, true)
        return
      }
    }
    const check = shouldConfirmDeriveAction({ action: 'generate', platform, dirty, record })
    if (check.confirm) {
      setConfirmState({
        type: 'generate',
        platform,
        variant,
        mode,
        templateId,
        templateRevision,
        designPrompt,
        referenceImages,
        draft,
        runId,
        target,
        styleLabel: record?.styleLabel || '',
        reason: check.reason,
      })
      return
    }
    await runGenerate(platform, variant, false, { designPrompt, referenceImages, runId, mode, templateId, templateRevision, target })
  }

  const handleDelete = async (platform, { dirty = false, record = null } = {}) => {
    const check = shouldConfirmDeriveAction({ action: 'delete', platform, dirty, record })
    if (check.confirm) {
      setConfirmState({ type: 'delete', platform, reason: check.reason })
      return
    }
    await deleteDerivative({ id: article.id, platform })
  }

  const confirmAction = async ({ saveFirst = false } = {}) => {
    if (!confirmState) return
    const current = confirmState
    setConfirmState(null)
    if (current.type === 'delete') {
      await deleteDerivative({ id: article.id, platform: current.platform })
      return
    }
    if (saveFirst && current.platform === 'xhs' && current.draft) {
      const saved = await saveDerivative({
        id: article.id,
        platform: 'xhs',
        payload: current.draft,
        runId: current.runId || '',
      })
      if (!saved) return
    }
    await runGenerate(current.platform, current.variant, true, {
      designPrompt: current.designPrompt || '',
      referenceImages: current.referenceImages || [],
      runId: current.runId || '',
      mode: current.mode ?? null,
      templateId: current.templateId || '',
      templateRevision: current.templateRevision ?? null,
      target: current.target || 'toutiao',
    })
  }

  return (
    <div className="ws-derive">
      {!newspic && <div className="ws-derive-head">
        <SlidingTabs activeKey={tab} className="ws-tabs" role="tablist" aria-label="派生形态">
          {SUB_TABS.map(item => {
            const hasDraft = item.id !== 'markdown' && hasUnsavedPlatformDraft(article.id, item.id, deriveDrafts)
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? 'is-on' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                {hasDraft ? <span className="ws-derive-dirty-tag">未保存</span> : null}
              </button>
            )
          })}
        </SlidingTabs>
        <span className="ws-lp-hint">{tab === 'xhs' ? '与公众号贴图共用画布和版本' : '复制或下载后直接发，不进排期'}</span>
      </div>}

      <div key={tab} className={`ws-derive-body ws-view-enter ${tab === 'xhs' ? 'is-xhs-studio' : ''}`}>
        {tab === 'markdown' ? <MarkdownPanel article={article} /> : null}
        {tab === 'thread' ? <ThreadPanel article={article} pending={pending} onGenerate={handleGenerate} onDelete={handleDelete} /> : null}
        {tab === 'xhs' ? (article.xhsWorkId
          ? <XhsMovedNotice workId={article.xhsWorkId} brand={brand} />
          : <XhsPanel newspic={newspic} article={article} brand={brand} pending={pending} onGenerate={handleGenerate} onDelete={handleDelete} />) : null}
        {tab === 'article' ? <ArticlePanel article={article} pending={pending} onGenerate={handleGenerate} onDelete={handleDelete} /> : null}
      </div>

      {confirmMounted && activeConfirm ? (
        <div className={`ws-scrim${confirmClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setConfirmState(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label={activeConfirm.type === 'delete' ? '确认删除派生' : activeConfirm.reason === 'unsaved-before-new-run' ? '当前版本有未保存修改' : '确认覆盖修改'}>
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">
                {activeConfirm.type === 'delete'
                  ? '确认删除派生'
                  : activeConfirm.reason === 'unsaved-before-new-run'
                    ? '当前版本有未保存修改'
                    : '确认覆盖修改'}
              </h2>
            </div>
            <p>
              {activeConfirm.type === 'delete'
                ? (activeConfirm.reason === 'unsaved'
                  ? '你还有未保存的手改内容，删除后本地修改与这份派生稿都会清空，确定继续吗？'
                  : '这份派生稿你手动改过，删除后无法恢复，确定继续吗？')
                : activeConfirm.reason === 'unsaved-before-new-run'
                  ? `生成新风格会自动保留所有历史版本，不会覆盖已保存的内容。但你当前在${activeConfirm.styleLabel ? `「${activeConfirm.styleLabel}」` : '当前版本'}上有尚未保存的本地修改，生成前是否先保存？`
                  : activeConfirm.platform === 'xhs' && activeConfirm.reason === 'edited'
                    ? '检测到 DSH 后台服务尚未重启（仍在使用旧版单槽位接口），此时继续生成会覆盖当前已修改的版本。建议先取消，按 ⌘Q 完全退出 DSH 并重新打开后再生成，即可保留历史版本。'
                    : (activeConfirm.reason === 'unsaved'
                      ? '你还有未保存的手改内容，重新生成会丢弃当前修改并覆盖，确定继续吗？'
                      : '这份派生稿你手动改过，重新生成会覆盖当前内容，确定继续吗？')}
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setConfirmState(null)}>取消</button>
              {activeConfirm.reason === 'unsaved-before-new-run' ? (
                <>
                  <button type="button" className="ws-btn" onClick={() => void confirmAction({ saveFirst: false })}>
                    放弃未保存修改并生成
                  </button>
                  <button type="button" className="ws-btn is-primary" onClick={() => void confirmAction({ saveFirst: true })}>
                    保存当前版本并生成新风格
                  </button>
                </>
              ) : (
                <button type="button" className="ws-btn is-primary" onClick={() => void confirmAction()}>
                  {activeConfirm.type === 'delete' ? '确定删除' : '确定重新生成'}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** 将独立作品及其版本投影为共享画布（XhsPanel）可直接消费的上下文，避免复制编辑器。 */
export function workToCanvasArticle(work, runs = [], pushJob = null) {
  const list = Array.isArray(runs) ? runs : []
  const activeRun = list.find(r => r.id === work?.activeRunId) ?? list.at(-1) ?? null
  const normalizedRuns = list.map(run => ({
    ...run,
    platform: 'xhs',
    active: run.id === activeRun?.id,
    cardCount: run.payload?.cards?.length ?? 0,
    wechatNewspic: workRunNewspicReceipt(work, run.id),
  }))
  return {
    id: work?.id ?? '',
    workId: work?.id ?? '',
    rev: work?.rev ?? 1,
    isStandaloneWork: true,
    title: work?.title || activeRun?.payload?.title || '未命名贴图',
    archivedAt: work?.archivedAt ?? null,
    source: work?.source ?? null,
    derivatives: activeRun ? [{ ...activeRun, platform: 'xhs', active: true }] : [],
    xhsRuns: normalizedRuns,
    newspicJob: pushJob,
    // 画布页面操作：本作品渲染任务（判断本版是否在生成）与可 @ 的素材
    newspicWorkJob: work?.jobs?.active ?? null,
    inputRefs: work?.input?.refs ?? [],
    blocks: [],
    images: [],
  }
}

export function WorkCanvasView({ work, runs = [], pushJob = null, brand, pending = null, onGenerate, onDelete, onBack }) {
  const canvasArticle = React.useMemo(() => workToCanvasArticle(work, runs, pushJob), [work, runs, pushJob])
  // 推草稿在服务端后台跑：推送中每 1.5 秒拉一次作品详情，进度条、成功 / 失败提示才会更新
  const pushRunning = pushJob?.status === 'running'
  React.useEffect(() => {
    if (!pushRunning || !work?.id) return undefined
    const timer = setInterval(() => { void openNewspicWork(work.id).catch(() => {}) }, 1500)
    return () => clearInterval(timer)
  }, [pushRunning, work?.id])
  // 旧版迁移作品没有大纲：先按现有图卡整理成待确认大纲，确认后再生成新版本（旧版本原样保留）
  const adoptLegacyOutline = React.useCallback(async () => {
    await adoptNewspicOutlineFromRunAction({ workId: work.id, expectedRev: work.rev, runId: work.activeRunId })
    toast('这是旧版作品，已按现有图卡整理出大纲，确认后会生成新版本，旧版本保留')
  }, [work?.id, work?.rev, work?.activeRunId])
  // 「换个风格」传来的选项要带上，否则服务端沿用作品原先冻结的风格
  const defaultGenerate = React.useCallback(async (_platform, _extra, opts) => {
    if (!work?.id) return
    try {
      if (!work.outline?.pages?.length && work.activeRunId) {
        await adoptLegacyOutline()
        return
      }
      const style = styleChoiceFromGenerate(opts)
      const res = await renderNewspicWorkAction({ workId: work.id, ...(style ? { style } : {}) })
      if (!res?.collab) toast('已开始重新生成贴图卡片')
    } catch (err) {
      if (err?.code === 'NEWSPIC_OUTLINE_MISSING') {
        await adoptLegacyOutline().catch(e => toast(e?.message || '整理大纲失败', true))
        return
      }
      toast(err?.message || '重新生成失败', true)
    }
  }, [work?.id, work?.outline, work?.activeRunId, adoptLegacyOutline])
  const defaultDelete = React.useCallback(async () => {
    if (!work?.id || !work?.activeRunId) return
    try {
      await deleteNewspicRunAction({ workId: work.id, expectedRev: work.rev, runId: work.activeRunId })
      toast('已删除当前版本')
    } catch (err) {
      toast(err?.message || '删除版本失败', true)
    }
  }, [work?.id, work?.rev, work?.activeRunId])
  return (
    <div className="ws-derive is-newspic is-standalone-work">
      {onBack ? (
        <div className="ws-newspic-canvas-bar">
          <button type="button" className="ws-btn is-ghost" onClick={onBack}>← 返回贴图作品库</button>
          <EditableWorkTitle work={work} fallback={canvasArticle.title} />
          <WorkScheduleButton work={work} />
        </div>
      ) : null}
      <div className="ws-derive-body ws-view-enter is-xhs-studio">
        <XhsPanel
          newspic
          article={canvasArticle}
          brand={brand}
          pending={pending}
          onGenerate={onGenerate ?? defaultGenerate}
          onDelete={onDelete ?? defaultDelete}
        />
      </div>
    </div>
  )
}

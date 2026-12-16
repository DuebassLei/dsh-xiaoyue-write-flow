// client/library.jsx
// 图库：展册（catalogue）布局，每篇文章一页跨页：左侧展签，右侧封面主图 + 齐边胶片条；支持生图、上传、绑定与灯箱预览。
import React from 'react'
import { focusTabByKey } from './tab-keys.js'
import { formatMastheadDate } from './ui-skin.js'
import { MastheadArt } from './editorial-chrome.jsx'
import { ImageCanvas } from './image-canvas.jsx'
import { BindDialog } from './library-bind.jsx'
import { GenerateDrawer } from './library-generate.jsx'
import { buildLibrarySections, cardKind, groupByChain, KIND_LABELS, LIBRARY_FILTERS, plainTitle, splitArticleCards } from './library-model.js'
import { openArticleInPaper } from './prep-shared.jsx'
import { apiUrl } from './runtime.js'
import { confirmAction, copyText, libraryPost, loadInlineStyles, loadLibrary, loadSettings, requestLibraryJobMask, setState, toast, uploadLibraryImage, useStudio } from './state.js'
import { acceptsReferenceImage } from '../src/cover-options.js'

const JOB_ASPECT_AR = { cover: 2.35, inline: 1.777, square: 1, portrait: 0.75 }
const ARTICLE_PAGE_SIZE = 6
const FLAT_PAGE_SIZE = 48
const STRIP_COLLAPSE_THRESHOLD = 10
const STRIP_PREVIEW_COUNT = 8
const LOOSE_COLLAPSE_THRESHOLD = 8
const LOOSE_PREVIEW_COUNT = 6
const EXCEPTION_LABELS = { cover: '候选', inline: '未插入', body: '未引用' }

function hiddenCardsLabel(cards) {
  const counts = { cover: 0, inline: 0, body: 0, asset: 0 }
  for (const card of cards) counts[cardKind(card)] += 1
  const parts = []
  if (counts.inline) parts.push(`${counts.inline} 张插图`)
  if (counts.body) parts.push(`${counts.body} 张正文图`)
  if (counts.cover) parts.push(`${counts.cover} 张封面`)
  if (counts.asset) parts.push(`${counts.asset} 张素材`)
  return parts.length ? parts.join('、') : `${cards.length} 张印样`
}

function shortDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(5, 10).replace('-', '/')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}/${dd}`
}

function shortDateTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return shortDate(iso)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

function articleStatusInfo(meta, fallbackUpdatedAt) {
  if (meta?.publishedAt) {
    const when = shortDate(meta.publishedAt)
    return { text: when ? `已发布 · ${when}` : '已发布', tone: 'muted' }
  }
  if (meta?.scheduledFor) {
    const when = shortDateTime(meta.scheduledFor)
    return { text: when ? `已排期 · ${when}` : '已排期', tone: 'ok' }
  }
  const updatedAt = meta?.updatedAt || fallbackUpdatedAt
  if (!updatedAt) return { text: '在写', tone: 'muted' }
  const d = new Date(updatedAt)
  if (!Number.isNaN(d.getTime())) {
    const now = new Date()
    const sameDay = d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate()
    if (sameDay) {
      const hh = String(d.getHours()).padStart(2, '0')
      const mi = String(d.getMinutes()).padStart(2, '0')
      return { text: `在写 · 今天 ${hh}:${mi}`, tone: 'muted' }
    }
  }
  const when = shortDate(updatedAt)
  return { text: when ? `在写 · ${when} 改过` : '在写', tone: 'muted' }
}

function initialAspect(card) {
  const lead = card.lead
  if (lead.width > 0 && lead.height > 0) {
    return Math.min(2.45, Math.max(0.65, lead.width / lead.height))
  }
  const kind = cardKind(card)
  if (kind === 'cover') return 2.35
  if (kind === 'inline') return 1.777
  if (kind === 'asset') return 1.2
  return 1.65
}

function cardTitle(card) {
  const lead = card.lead
  const kind = cardKind(card)
  if (lead.title) return plainTitle(lead.title)
  if (lead.anchorText) return lead.anchorText
  if (lead.prompt) return lead.prompt.length > 26 ? `${lead.prompt.slice(0, 26)}…` : lead.prompt
  if (card.root?.title) return plainTitle(card.root.title)
  if (kind === 'cover') return plainTitle(card.articleTitle) || '文章封面'
  if (kind === 'inline') return '正文插图'
  if (kind === 'body') return '正文图片'
  return '未命名素材'
}

function cardDescriptor(card, broken) {
  const lead = card.lead
  const kind = cardKind(card)
  const when = shortDate(lead.createdAt)
  if (broken) {
    return lead.url ? '图片无法加载 · 建议去稿面替换' : '本地路径无法解析 · 建议去稿面替换'
  }
  const parts = []
  if (lead.origin === 'refine') parts.push('精修版')
  else if (lead.origin === 'inpaint') parts.push('局部重绘')
  else if (lead.origin === 'rewrite') parts.push('整图改写')
  else if (lead.origin === 'img2img') parts.push('图生图')
  else if (lead.origin === 'upload') parts.push('上传')
  else if (lead.origin === 'generate') parts.push('文生图')
  else if (kind === 'cover') parts.push(card.inUse ? '在用封面' : '历史候选')
  else if (kind === 'inline') parts.push(card.inUse ? '已插入正文' : '待插入正文')
  else if (kind === 'body') parts.push(/^https?:/.test(lead.url) ? '正文外链' : '本地正文图')
  if (lead.model) parts.push(lead.model)
  if (when) parts.push(when)
  return parts.join(' · ')
}

function usePoll(active, fn, ms) {
  React.useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(fn, ms)
    return () => clearInterval(timer)
  }, [active, ms])
}

const EMPTY_LIST = Object.freeze([])

export function LibraryView() {
  const library = useStudio(s => s.library)
  const studioArticles = useStudio(s => s.data?.articles ?? EMPTY_LIST)
  const currentArticleId = useStudio(s => s.data?.current?.id ?? null)
  const error = useStudio(s => s.libraryError)
  const inlineStyles = useStudio(s => s.inlineStyles?.styles ?? EMPTY_LIST)
  const settings = useStudio(s => s.settings)
  const img2imgBlocked = settings ? !acceptsReferenceImage(settings.coverProvider, settings) : false
  const [kind, setKind] = React.useState('all')
  const [query, setQuery] = React.useState('')
  const [layout, setLayout] = React.useState('article')
  const [historyOpen, setHistoryOpen] = React.useState(() => new Set())
  const [expandedArticles, setExpandedArticles] = React.useState(() => new Set())
  const [showAllHistory, setShowAllHistory] = React.useState(false)
  const [freeOpen, setFreeOpen] = React.useState(true)
  const [articleLimit, setArticleLimit] = React.useState(ARTICLE_PAGE_SIZE)
  const [flatLimit, setFlatLimit] = React.useState(FLAT_PAGE_SIZE)
  const [brokenKeys, setBrokenKeys] = React.useState(() => new Set())
  const [onlyBroken, setOnlyBroken] = React.useState(false)
  const [lightbox, setLightbox] = React.useState(null)
  const [drawer, setDrawer] = React.useState(null)
  const [bindCard, setBindCard] = React.useState(null)
  const [canvasCard, setCanvasCard] = React.useState(null)
  const [canvasEdit, setCanvasEdit] = React.useState(null)
  const [dragOver, setDragOver] = React.useState(false)
  const searchRef = React.useRef(null)
  const uploadInputRef = React.useRef(null)

  React.useEffect(() => {
    setArticleLimit(ARTICLE_PAGE_SIZE)
    setFlatLimit(FLAT_PAGE_SIZE)
  }, [kind, query, layout, onlyBroken])

  React.useEffect(() => {
    loadLibrary()
    loadInlineStyles?.({ quiet: true })
    loadSettings()
  }, [])
  usePoll(Boolean(library?.jobs?.some(job => job.status === 'running')), () => loadLibrary({ quiet: true }), 1500)

  const overlay = useStudio(s => Boolean(s.dialog || s.quickCaptureOpen || s.confirmDialog || s.manualCopy != null || s.customInlineWizard?.open || s.customCoverWizard?.open))
  const modalOpen = Boolean(overlay || lightbox || drawer || bindCard || canvasCard)

  React.useEffect(() => {
    const onKeyDown = event => {
      if (modalOpen || event.defaultPrevented || event.isComposing) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen])

  const markBroken = React.useCallback(key => {
    setBrokenKeys(prev => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      return next
    })
  }, [])

  const uploadFiles = React.useCallback(async files => {
    const valid = [...(files ?? [])].filter(file => /^image\/(png|jpeg)$/.test(file.type))
    if (!valid.length) {
      if (files?.length) toast('只支持上传 PNG 或 JPEG 图片。', true)
      return
    }
    let count = 0
    for (const file of valid) {
      if (await uploadLibraryImage(file, { origin: 'upload' })) count += 1
    }
    if (count > 0) toast(count === 1 ? '已上传到散页' : `已上传 ${count} 张到散页`)
  }, [])

  const handleDeleteAsset = React.useCallback(async card => {
    const assetId = card.lead?.ref?.assetId
    if (!assetId) return
    const ok = await confirmAction('删除这张素材？已经绑定到文章的副本不受影响。', {
      title: '删除素材',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    const done = await libraryPost('library/delete', { assetId })
    if (done) {
      if (lightbox?.chainKey === card.chainKey) setLightbox(null)
      toast('已删除素材')
    }
  }, [lightbox])

  const stats = React.useMemo(() => {
    const items = library?.items ?? []
    const allCards = groupByChain(items)
    const cardCounts = { cover: 0, inline: 0, body: 0, asset: 0 }
    for (const card of allCards) cardCounts[cardKind(card)] += 1
    const inUseCovers = allCards.filter(card => cardKind(card) === 'cover' && card.inUse).length
    const hiddenCovers = allCards.filter(card => cardKind(card) === 'cover' && !card.inUse).length
    const refinedUnused = items.filter(item => item.kind === 'asset' && item.origin === 'refine' && !item.inUse).length
    const brokenCards = allCards.filter(card => Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)).length
    const runningJobs = (library?.jobs ?? []).filter(job => job.status === 'running').length
    const catalogNos = new Map()
    allCards.forEach((card, index) => {
      catalogNos.set(card.chainKey, String(allCards.length - index).padStart(4, '0'))
    })
    return {
      totalCards: allCards.length,
      cardCounts,
      inUseCovers,
      hiddenCovers,
      refinedUnused,
      brokenCards,
      runningJobs,
      catalogNos,
    }
  }, [library, brokenKeys])

  const sections = React.useMemo(() => {
    const raw = buildLibrarySections(library?.items ?? [], {
      kind,
      query,
      layout,
      historyOpen,
      showAllHistory,
    })
    if (!onlyBroken) return raw
    return raw
      .map(section => ({
        ...section,
        cards: section.cards.filter(card => Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)),
        hiddenCovers: 0,
        hiddenCards: [],
      }))
      .filter(section => section.cards.length > 0)
  }, [library, kind, query, layout, historyOpen, showAllHistory, onlyBroken, brokenKeys])

  const toggleHistory = id => setHistoryOpen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleArticleExpanded = id => setExpandedArticles(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  if (!library) {
    return (
      <div className="ws-center">
        {error ? <><p className="ws-muted" role="alert">图库加载失败：{error}</p><button type="button" className="ws-btn" onClick={() => void loadLibrary()}>重试</button></> : <span className="ws-shimmer">正在整理图库…</span>}
      </div>
    )
  }

  const totalItems = library.items.length
  const filterCounts = {
    all: stats.totalCards,
    cover: stats.cardCounts.cover,
    inline: stats.cardCounts.inline,
    body: stats.cardCounts.body,
    asset: stats.cardCounts.asset,
  }
  const runningJobs = (library.jobs ?? []).filter(job => job.status === 'running')
  const failedJobs = (library.jobs ?? []).filter(job => job.status === 'failed' || (job.status === 'partial' && (job.errors?.length || job.bindErrors?.length)))
  const globalHistoryOpen = showAllHistory || kind === 'cover'
  const findRefItem = ref => {
    if (!ref) return null
    return library.items.find(item => {
      const r = item.ref
      if (!r || r.kind !== ref.kind) return false
      if (r.kind === 'asset') return r.assetId === ref.assetId
      if (r.kind === 'cover') return r.articleId === ref.articleId && r.imageId === ref.imageId
      if (r.kind === 'inline') return r.articleId === ref.articleId && r.diagramId === ref.diagramId
      if (r.kind === 'body') return r.articleId === ref.articleId && r.blockId === ref.blockId && r.index === ref.index
      return false
    }) ?? null
  }
  const retryJob = async job => {
    if (job.kind === 'inpaint' || job.kind === 'rewrite') {
      const refItem = findRefItem(job.referenceRef)
      const targetCard = refItem ? groupByChain(library.items).find(card => card.chainKey === refItem.chainKey) ?? null : null
      if (!targetCard) {
        toast('原图已不存在，无法重试。', true)
        return
      }
      let mask = null
      if (job.kind === 'inpaint' && job.hasMask) {
        mask = await requestLibraryJobMask(job.id)
        if (!mask) return
      }
      setCanvasEdit({
        mode: job.kind,
        instruction: job.prompt || '',
        assetId: job.referenceRef?.kind === 'asset' ? job.referenceRef.assetId : null,
        mask,
        retryJobId: job.id,
      })
      setCanvasCard(targetCard)
      return
    }
    setDrawer({
      reference: findRefItem(job.referenceRef),
      initialPrompt: job.prompt || '',
      initialAspect: job.aspect || 'inline',
      initialCount: job.count || 1,
      initialStyleId: job.styleId || '',
      initialBindTo: job.bindTo || null,
      retryJobId: job.id,
    })
  }
  let articleOrdinal = 0

  return (
    <section
      className={`ws-lib${dragOver ? ' is-dragover' : ''}`}
      aria-label="图库"
      onDragOver={event => {
        if (modalOpen || event.defaultPrevented) return
        if (event.dataTransfer?.types?.includes('Files')) {
          event.preventDefault()
          if (!dragOver) setDragOver(true)
        }
      }}
      onDragLeave={event => {
        if (event.currentTarget === event.target) setDragOver(false)
      }}
      onDrop={event => {
        setDragOver(false)
        if (modalOpen || event.defaultPrevented) return
        event.preventDefault()
        if (event.dataTransfer?.files?.length) uploadFiles(event.dataTransfer.files)
      }}
      onPaste={event => {
        if (modalOpen) return
        const files = [...(event.clipboardData?.files ?? [])].filter(f => /^image\/(png|jpeg)$/.test(f.type))
        if (files.length) {
          event.preventDefault()
          uploadFiles(files)
        }
      }}
    >
      <div className="ws-lib-col">
        {error ? <div className="ws-banner is-error" role="status">
          <span>图库更新失败，仍显示上次加载的内容。{error}</span>
          <button type="button" className="ws-btn" onClick={() => void loadLibrary()}>重试</button>
        </div> : null}
        <header className="ws-lib-mast-row" data-window-drag="">
          <div className="ws-lib-mast">
            <MastheadArt title="图库" />
            <h1>图库</h1>
            <span className="ws-lib-date">{formatMastheadDate()}</span>
          </div>
          <div className="ws-lib-tools">
            <label className="ws-lib-search">
              <span className="ws-sr">搜索图库</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4.5-4.5" />
              </svg>
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder="搜标题或提示词"
                onChange={event => { setQuery(event.target.value); if (onlyBroken) setOnlyBroken(false) }}
              />
              {query
                ? <button type="button" className="ws-lib-search-clear" aria-label="清空搜索" onClick={() => setQuery('')}>×</button>
                : <kbd>⌘K</kbd>}
            </label>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/png,image/jpeg"
              multiple
              hidden
              onChange={event => {
                uploadFiles(event.target.files)
                event.target.value = ''
              }}
            />
            <button type="button" className="ws-lib-btn is-line" onClick={() => uploadInputRef.current?.click()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M12 16V5M7 10l5-5 5 5M5 19h14" />
              </svg>
              上传
            </button>
            <button type="button" className="ws-lib-btn is-dark" onClick={() => setDrawer({ reference: null })}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
              </svg>
              生图
            </button>
          </div>
        </header>

        <div className="ws-lib-rule" aria-hidden="true" />

        {failedJobs.length > 0 ? (
          <div className="ws-lib-failed-jobs" role="alert">
            {failedJobs.map(job => {
              const bindOnly = Boolean(job.bindErrors?.length) && !job.errors?.length
              const failPrefix = job.kind === 'inpaint' ? '局部重绘未完成' : job.kind === 'rewrite' ? '整图改写未完成' : '生图未完成'
              return (
                <div key={job.id} className="ws-lib-failed-row">
                  <span>{bindOnly ? `生图已入库，但绑定失败：${job.bindErrors[0]}` : `${failPrefix}：${job.errors?.[0] || job.bindErrors?.[0] || '请重试'}`}</span>
                  <div className="ws-lib-failed-ops">
                    {!bindOnly ? (
                      <button type="button" className="ws-lib-ulink" onClick={() => retryJob(job)}>
                        重试
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ws-lib-failed-close"
                      aria-label="关闭错误提示"
                      onClick={() => libraryPost('library/dismiss-job', { jobId: job.id })}
                    >
                      ×
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}

        <div className="ws-lib-bar">
          <div className="ws-lib-tabs-left" role="tablist" aria-label="图片类型" onKeyDown={focusTabByKey}>
            {LIBRARY_FILTERS.map(filter => (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={kind === filter.id && !onlyBroken}
                className={`ws-lib-tab${kind === filter.id && !onlyBroken ? ' is-on' : ''}`}
                onClick={() => {
                  setKind(filter.id)
                  setOnlyBroken(false)
                  if (filter.id === 'asset') setFreeOpen(true)
                }}
              >
                {filter.label}
                {filterCounts[filter.id] ? <sup>{filterCounts[filter.id]}</sup> : null}
              </button>
            ))}
          </div>
          <div className="ws-lib-tabs-right">
            {stats.brokenCards || library.failedArticles || stats.runningJobs || stats.refinedUnused ? (
              <div className="ws-lib-notes" role="status">
                {stats.brokenCards > 0 ? (
                  <button
                    type="button"
                    className={`ws-lib-note is-alert${onlyBroken ? ' is-on' : ''}`}
                    aria-pressed={onlyBroken}
                    title={onlyBroken ? '回到全部印样' : '只看链接失效的图'}
                    onClick={() => setOnlyBroken(prev => !prev)}
                  >
                    <b>{stats.brokenCards}</b>张失效{onlyBroken ? <em>显示全部</em> : null}
                  </button>
                ) : null}
                {library.failedArticles > 0 ? (
                  <span className="ws-lib-note is-alert"><b>{library.failedArticles}</b>篇读取失败</span>
                ) : null}
                {stats.runningJobs > 0 ? (
                  <span className="ws-lib-note"><b>{stats.runningJobs}</b>张显影中</span>
                ) : null}
                {stats.refinedUnused > 0 ? (
                  <span className="ws-lib-note" title="精修版还没用到文章"><b>{stats.refinedUnused}</b>张精修待用</span>
                ) : null}
              </div>
            ) : null}
            <div className="ws-lib-lay" role="tablist" aria-label="排列方式">
              <button type="button" role="tab" aria-selected={layout === 'article'} className={layout === 'article' ? 'is-on' : ''} onClick={() => setLayout('article')}>按文章</button>
              <button type="button" role="tab" aria-selected={layout === 'flat'} className={layout === 'flat' ? 'is-on' : ''} onClick={() => setLayout('flat')}>平铺</button>
            </div>
            {stats.hiddenCovers > 0 ? (
              <button
                type="button"
                className="ws-lib-toggle"
                aria-pressed={showAllHistory}
                onClick={() => setShowAllHistory(prev => !prev)}
              >
                <i aria-hidden="true" />
                <span>历史候选 {stats.hiddenCovers}</span>
              </button>
            ) : null}
          </div>
        </div>

        {!sections.length && !runningJobs.length ? (
          <div className="ws-lib-empty">
            <p className="ws-lib-empty-title">
              {onlyBroken
                ? '目前没有失效链接。'
                : totalItems
                  ? '没有符合条件的印样。'
                  : '这里会收齐你的封面、插图和正文图片，也可以直接拖入图片或点右上角生图。'}
            </p>
            {(query || kind !== 'all' || onlyBroken) ? (
              <button
                type="button"
                className="ws-lib-ulink"
                onClick={() => { setQuery(''); setKind('all'); setOnlyBroken(false) }}
              >
                重置筛选
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {runningJobs.length > 0 && !sections.some(s => s.id === 'assets') && layout === 'article' && (kind === 'all' || kind === 'asset') ? (
              <LibrarySection
                section={{ id: 'assets', title: '散页', cards: [], hiddenCovers: 0, hiddenCards: [] }}
                ordinal="00"
                isLoose
                isFlat={false}
                runningJobs={runningJobs}
                collapsed={false}
                brokenKeys={brokenKeys}
                onMarkBroken={markBroken}
                onPreview={setLightbox}
                onRefine={card => { setCanvasEdit(null); setCanvasCard(card) }}
                onImg2Img={lead => setDrawer({ reference: lead })}
                onBind={setBindCard}
                onDelete={handleDeleteAsset}
              />
            ) : null}

            {(() => {
              const articleMetaById = new Map()
              for (const a of library?.articles ?? []) articleMetaById.set(a.id, a)
              for (const a of studioArticles) {
                const prev = articleMetaById.get(a.id)
                articleMetaById.set(a.id, prev ? { ...prev, ...a } : a)
              }
              const deskSource = studioArticles.length ? studioArticles : (library?.articles ?? [])
              const activeUnpublished = deskSource.filter(a => !a.archivedAt && !a.publishedAt)
              const deskArticleId = activeUnpublished.find(a => a.id === currentArticleId)?.id ?? activeUnpublished[0]?.id ?? null
              const looseSections = sections.filter(s => s.id === 'assets')
              const flatSections = sections.filter(s => s.id === 'flat')
              const articleSections = sections.filter(s => s.id !== 'assets' && s.id !== 'flat')
              const visibleArticleSections = articleSections.slice(0, articleLimit)
              const remainingArticles = Math.max(0, articleSections.length - visibleArticleSections.length)
              const visibleFlatSections = flatSections.map(s => (s.cards.length > flatLimit ? { ...s, cards: s.cards.slice(0, flatLimit) } : s))
              const remainingFlatCards = flatSections.reduce((sum, s) => sum + Math.max(0, s.cards.length - flatLimit), 0)
              const renderedSections = [...looseSections, ...visibleFlatSections, ...visibleArticleSections]
              return (
                <div className="ws-lib-book">
                  {renderedSections.map(section => {
                    const isLoose = section.id === 'assets'
                    const isFlat = section.id === 'flat'
                    const forceExpand = Boolean(query.trim()) || onlyBroken || (isLoose && kind === 'asset')
                    const looseCollapsible = isLoose && !forceExpand
                    if (!isLoose && !isFlat) articleOrdinal += 1
                    const ordinal = isLoose ? '00' : String(articleOrdinal).padStart(2, '0')
                    return (
                      <LibrarySection
                        key={section.id}
                        section={section}
                        ordinal={ordinal}
                        isLoose={isLoose}
                        isFlat={isFlat}
                        articleMeta={!isLoose && !isFlat ? (articleMetaById.get(section.id) ?? null) : null}
                        isDesk={!isLoose && !isFlat && section.id === deskArticleId}
                        runningJobs={isLoose ? runningJobs : []}
                        collapsed={looseCollapsible && !freeOpen}
                        onToggleCollapsed={looseCollapsible ? () => setFreeOpen(open => !open) : null}
                        onOnlyAssets={isLoose && kind !== 'asset' ? () => { setKind('asset'); setOnlyBroken(false); setFreeOpen(true) } : null}
                        globalHistoryOpen={globalHistoryOpen}
                        historyOpen={historyOpen.has(section.id)}
                        onToggleHistory={() => toggleHistory(section.id)}
                        expanded={expandedArticles.has(section.id)}
                        onToggleExpanded={() => toggleArticleExpanded(section.id)}
                        forceExpand={forceExpand}
                        brokenKeys={brokenKeys}
                        onMarkBroken={markBroken}
                        onPreview={setLightbox}
                        onRefine={card => { setCanvasEdit(null); setCanvasCard(card) }}
                        onImg2Img={lead => setDrawer({ reference: lead })}
                        img2imgBlocked={img2imgBlocked}
                        onBind={setBindCard}
                        onDelete={handleDeleteAsset}
                      />
                    )
                  })}
                  {remainingArticles > 0 ? (
                    <button
                      type="button"
                      className="ws-lib-fold ws-lib-more"
                      onClick={() => setArticleLimit(n => n + ARTICLE_PAGE_SIZE)}
                    >
                      <span>更早的 {remainingArticles} 篇　按文章继续往下翻 ↓</span>
                    </button>
                  ) : null}
                  {remainingFlatCards > 0 ? (
                    <button
                      type="button"
                      className="ws-lib-fold ws-lib-more"
                      onClick={() => setFlatLimit(n => n + FLAT_PAGE_SIZE)}
                    >
                      <span>更早的 {remainingFlatCards} 张　继续往下翻 ↓</span>
                    </button>
                  ) : null}
                </div>
              )
            })()}
          </>
        )}

        {stats.totalCards > 0 ? (
          <footer className="ws-lib-colophon" aria-hidden="true">
            — 全库共 {stats.totalCards} 张印样 —
          </footer>
        ) : null}
      </div>

      {lightbox ? (
        <LibraryLightbox
          card={lightbox}
          catalogNo={stats.catalogNos.get(lightbox.chainKey)}
          onClose={() => setLightbox(null)}
          onRefine={card => { setLightbox(null); setCanvasEdit(null); setCanvasCard(card) }}
          onImg2Img={lead => { setLightbox(null); setDrawer({ reference: lead }) }}
          img2imgBlocked={img2imgBlocked}
          onBind={card => { setLightbox(null); setBindCard(card) }}
          onDelete={handleDeleteAsset}
        />
      ) : null}

      {drawer ? (
        <GenerateDrawer
          reference={drawer.reference ?? null}
          initialPrompt={drawer.initialPrompt ?? ''}
          initialAspect={drawer.initialAspect ?? null}
          initialCount={drawer.initialCount ?? 1}
          initialStyleId={drawer.initialStyleId ?? ''}
          initialBindTo={drawer.initialBindTo ?? null}
          retryJobId={drawer.retryJobId ?? null}
          styles={inlineStyles}
          img2imgBlocked={img2imgBlocked}
          onClose={() => setDrawer(null)}
        />
      ) : null}

      {bindCard ? (
        <BindDialog card={bindCard} onClose={() => setBindCard(null)} />
      ) : null}

      {canvasCard ? (
        <ImageCanvas card={canvasCard} initialEdit={canvasEdit} onClose={() => { setCanvasCard(null); setCanvasEdit(null) }} />
      ) : null}
    </section>
  )
}

function DevelopingCard({ job }) {
  const ar = JOB_ASPECT_AR[job.aspect] ?? 1.777
  const isEdit = job.kind === 'inpaint' || job.kind === 'rewrite'
  const kindLabel = job.kind === 'inpaint'
    ? '局部重绘'
    : job.kind === 'rewrite'
      ? '整图改写'
      : job.kind === 'img2img'
        ? '图生图'
        : '文生图'
  const destLabel = isEdit
    ? '生成后放进原版本链'
    : job.bindTo?.target === 'cover'
      ? '生成后加入封面候选'
      : job.bindTo?.target === 'inline'
        ? '生成后挂入正文插图'
        : job.bindTo?.target === 'bag'
          ? '生成后放入选题袋'
          : '生成后放进散页'
  return (
    <figure className="ws-lib-card is-dev is-v-loose" style={{ '--ar': ar }} aria-busy="true">
      <div className="ws-lib-mat">
        <div className="ws-lib-plate is-developing">
          <div className="ws-lib-dev-label">
            <b>显影中</b>
            <span>{isEdit ? `${kindLabel}中…` : `${job.done ?? 0} / ${job.count ?? 1} 张`}</span>
          </div>
          <div className="ws-lib-dev-bar" />
        </div>
      </div>
      <figcaption className="ws-lib-cap">
        <span className="ws-lib-cap-t">{job.prompt ? `“${job.prompt.slice(0, 22)}”` : (isEdit ? `${kindLabel}中` : '新图生成中')}</span>
        <span className="ws-lib-cap-d">{kindLabel} · {destLabel}</span>
      </figcaption>
    </figure>
  )
}

function tallyRows(cards) {
  const counts = { cover: 0, inline: 0, body: 0, asset: 0 }
  for (const card of cards) counts[cardKind(card)] += 1
  return ['cover', 'inline', 'body', 'asset']
    .filter(kind => counts[kind] > 0)
    .map(kind => [KIND_LABELS[kind], counts[kind]])
}

function LibrarySection({
  section, ordinal, isLoose, isFlat, articleMeta, isDesk, runningJobs = [],
  collapsed, onToggleCollapsed, onOnlyAssets,
  globalHistoryOpen, historyOpen, onToggleHistory,
  expanded, onToggleExpanded, forceExpand,
  brokenKeys, onMarkBroken, onPreview,
  onRefine, onImg2Img, img2imgBlocked, onBind, onDelete,
}) {
  const isArticle = !isLoose && !isFlat
  const parts = React.useMemo(
    () => (isArticle ? splitArticleCards(section) : { hero: [], strip: section.cards, history: [] }),
    [isArticle, section],
  )
  const isBroken = card => Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)
  const cardHandlers = { onMarkBroken, onPreview, onRefine, onImg2Img, img2imgBlocked, onBind, onDelete }

  if (isFlat) {
    return (
      <section className="ws-lib-flat" aria-label="全部印样">
        <div className="ws-lib-sheet is-flat">
          {section.cards.map(card => (
            <LibraryCard key={card.chainKey} card={card} broken={isBroken(card)} variant="flat" {...cardHandlers} />
          ))}
        </div>
      </section>
    )
  }

  const historyShown = isArticle && (globalHistoryOpen || historyOpen) && parts.history.length > 0
  const collapseThreshold = isLoose ? LOOSE_COLLAPSE_THRESHOLD : STRIP_COLLAPSE_THRESHOLD
  const previewCount = isLoose ? LOOSE_PREVIEW_COUNT : STRIP_PREVIEW_COUNT
  const canCollapse = (isArticle || isLoose) && !forceExpand && parts.strip.length > collapseThreshold
  const isExpanded = !canCollapse || expanded
  const visibleStrip = isExpanded ? parts.strip : parts.strip.slice(0, previewCount)
  const hiddenStrip = isExpanded ? [] : parts.strip.slice(previewCount)
  const fanThumbs = cards => cards.filter(card => card.lead?.url && !isBroken(card)).slice(0, 5)
  const onlyHistory = isArticle && !parts.hero.length && !parts.strip.length && !historyShown && parts.history.length > 0
  const title = isArticle ? plainTitle(section.title) : section.title
  const statusInfo = isArticle ? articleStatusInfo(articleMeta, section.updatedAt) : null
  const rows = tallyRows([...parts.hero, ...parts.strip])
  const stripVariant = isLoose ? 'loose' : 'strip'

  return (
    <section className={`ws-lib-spread${isLoose ? ' is-loose' : ''}`} aria-label={title}>
      <header className="ws-lib-label">
        <span className="ws-lib-ord" aria-hidden="true">{ordinal}</span>
        <h3>
          {isArticle ? (
            <button type="button" title="打开稿面" onClick={() => openArticleInPaper(section.id)}>{title}</button>
          ) : onToggleCollapsed ? (
            <button type="button" aria-expanded={!collapsed} onClick={onToggleCollapsed}>{title}</button>
          ) : (
            <span>{title}</span>
          )}
        </h3>
        <p className="ws-lib-status">
          {isArticle ? (
            <>
              <span className={`ws-lib-status-t is-${statusInfo.tone}`}>{statusInfo.text}</span>
              {isDesk ? <span className="ws-lib-seal">案头</span> : null}
            </>
          ) : (
            <span className="ws-lib-status-t">还没用到文章的素材</span>
          )}
        </p>
        <dl className="ws-lib-tally">
          {rows.map(([label, count]) => (
            <div key={label}><dt>{label}</dt><dd>{count}</dd></div>
          ))}
          {runningJobs.length ? <div><dt>显影中</dt><dd>{runningJobs.length}</dd></div> : null}
          {isArticle && parts.history.length ? (
            <div className="is-history">
              <dt>
                {globalHistoryOpen ? '历史候选' : (
                  <button type="button" aria-expanded={historyOpen} onClick={onToggleHistory}>
                    历史候选 {historyOpen ? '↑' : '↓'}
                  </button>
                )}
              </dt>
              <dd>{parts.history.length}</dd>
            </div>
          ) : null}
        </dl>
        {isArticle ? (
          <button type="button" className="ws-lib-ulink ws-lib-label-go" onClick={() => openArticleInPaper(section.id)}>去稿面</button>
        ) : onOnlyAssets ? (
          <button type="button" className="ws-lib-ulink ws-lib-label-go" onClick={onOnlyAssets}>只看素材</button>
        ) : null}
      </header>

      <div className="ws-lib-plates">
        {collapsed ? (
          <button type="button" className="ws-lib-fold" aria-expanded="false" onClick={onToggleCollapsed}>
            <span className="ws-lib-fold-strip is-fan" aria-hidden="true">
              {fanThumbs(section.cards).map(card => (
                <img key={card.chainKey} src={apiUrl(card.lead.url)} alt="" loading="lazy" decoding="async" />
              ))}
            </span>
            <span className="ws-lib-fold-text">散页已收起 · {section.cards.length} 张<em>展开 ↓</em></span>
          </button>
        ) : (
          <>
            {parts.hero.length ? (
              <div className="ws-lib-sheet is-hero">
                {parts.hero.map(card => (
                  <LibraryCard key={card.chainKey} card={card} broken={isBroken(card)} variant="hero" {...cardHandlers} />
                ))}
              </div>
            ) : null}

            {visibleStrip.length || runningJobs.length ? (
              <div className={`ws-lib-sheet is-${stripVariant}`}>
                {runningJobs.map(job => <DevelopingCard key={job.id} job={job} />)}
                {visibleStrip.map((card, idx) => (
                  <LibraryCard
                    key={card.chainKey}
                    card={card}
                    broken={isBroken(card)}
                    variant={stripVariant}
                    revealed={canCollapse && idx >= previewCount}
                    {...cardHandlers}
                  />
                ))}
              </div>
            ) : null}

            {canCollapse ? (
              <button
                type="button"
                className={`ws-lib-fold${isExpanded ? ' is-open' : ''}`}
                aria-expanded={isExpanded}
                onClick={onToggleExpanded}
              >
                {!isExpanded && fanThumbs(hiddenStrip).length ? (
                  <span className="ws-lib-fold-strip is-fan" aria-hidden="true">
                    {fanThumbs(hiddenStrip).map(card => (
                      <img key={card.chainKey} src={apiUrl(card.lead.url)} alt="" loading="lazy" decoding="async" />
                    ))}
                  </span>
                ) : null}
                <span className="ws-lib-fold-text">
                  {isExpanded
                    ? <>已展开全部 {parts.strip.length} 张<em>收起至 {previewCount} 张 ↑</em></>
                    : <>其余 {hiddenCardsLabel(hiddenStrip)}<em>展开全部 ↓</em></>}
                </span>
              </button>
            ) : null}

            {onlyHistory ? (
              <button type="button" className="ws-lib-fold" aria-expanded="false" onClick={onToggleHistory}>
                <span className="ws-lib-fold-strip is-fan" aria-hidden="true">
                  {fanThumbs(parts.history).map(card => (
                    <img key={card.chainKey} src={apiUrl(card.lead.url)} alt="" loading="lazy" decoding="async" />
                  ))}
                </span>
                <span className="ws-lib-fold-text">还没有在用封面，另有 {parts.history.length} 张历史候选<em>展开 ↓</em></span>
              </button>
            ) : null}

            {historyShown ? (
              <div className="ws-lib-history">
                <p className="ws-lib-history-k">历史封面候选 · {parts.history.length}</p>
                <div className="ws-lib-sheet is-strip is-history">
                  {parts.history.map(card => (
                    <LibraryCard key={card.chainKey} card={card} broken={isBroken(card)} variant="strip" hideState {...cardHandlers} />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}

const IMG2IMG_BLOCKED_TITLE = '当前自定义生图接口没开图生图，可以在设置里打开'

function LibraryCard({ card, broken, variant = 'strip', hideState = false, revealed = false, onMarkBroken, onPreview, onRefine, onImg2Img, img2imgBlocked, onBind, onDelete }) {
  const [ar, setAr] = React.useState(() => initialAspect(card))
  const kind = cardKind(card)
  const lead = card.lead
  const isAsset = lead.kind === 'asset'
  const isRemoteBody = kind === 'body' && /^https?:/.test(lead.url)
  const assets = card.versions.filter(item => item.kind === 'asset')
  const hasSnapshot = assets.some(item => item.origin === 'snapshot')
  const versionCount = hasSnapshot || String(card.chainKey).startsWith('asset:')
    ? Math.max(1, assets.length)
    : 1 + assets.length
  const stackClass = versionCount >= 3 ? ' is-stack is-deep' : versionCount >= 2 ? ' is-stack' : ''
  const showCaption = variant === 'loose' || variant === 'flat'
  const stateLabel = !hideState && !card.inUse ? EXCEPTION_LABELS[kind] ?? '' : ''

  const jump = async () => {
    if (!card.articleId) return
    const opened = await openArticleInPaper(card.articleId)
    if (opened && lead.anchorBlockId) setState({ paperJump: { articleId: card.articleId, blockId: lead.anchorBlockId } })
  }

  const handleLoad = event => {
    const img = event.currentTarget
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && kind !== 'cover') {
      const next = Math.min(2.45, Math.max(0.65, img.naturalWidth / img.naturalHeight))
      if (Math.abs(next - ar) > 0.08) setAr(next)
    }
  }

  const title = cardTitle(card)
  const descriptor = variant === 'flat'
    ? [KIND_LABELS[kind], plainTitle(card.articleTitle), cardDescriptor(card, broken)].filter(Boolean).join(' · ')
    : cardDescriptor(card, broken)

  return (
    <figure
      className={`ws-lib-card is-${kind} is-v-${variant}${stackClass}${broken ? ' is-broken' : ''}${revealed ? ' is-revealed' : ''}`}
      style={{ '--ar': ar }}
    >
      <div className="ws-lib-mat">
        {broken ? (
          <div className="ws-lib-plate is-broken" role="img" aria-label="图片链接失效" title={showCaption ? undefined : lead.url}>
            <div className="ws-lib-broken-in">
              <span className="ws-lib-broken-seal">链接失效</span>
              {lead.url ? <span className="ws-lib-broken-url">{lead.url}</span> : null}
              {card.articleId ? (
                <div className="ws-lib-broken-acts">
                  <button type="button" className="ws-lib-ulink" onClick={jump}>去稿面查看</button>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div
            className="ws-lib-plate"
            role="button"
            tabIndex={0}
            aria-label={`查看${KIND_LABELS[kind]}：${title}`}
            title={showCaption ? undefined : [title, descriptor].filter(Boolean).join('\n')}
            onClick={() => onPreview(card)}
            onKeyDown={event => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onPreview(card)
              }
            }}
          >
            <img
              src={apiUrl(lead.url)}
              alt={title}
              loading="lazy"
              decoding="async"
              onLoad={handleLoad}
              onError={() => onMarkBroken(lead.key)}
            />
            {stateLabel ? <span className="ws-lib-chip is-state">{stateLabel}</span> : null}
            {versionCount > 1 ? <span className="ws-lib-chip is-ver">v{versionCount}</span> : null}
            <div className="ws-lib-ops">
              {!showCaption ? <span className="ws-lib-ops-cap">{title}</span> : null}
              <button type="button" className="is-pri" onClick={event => { event.stopPropagation(); onRefine(card) }}>精修</button>
              {isAsset ? (
                <button type="button" onClick={event => { event.stopPropagation(); onBind(card) }}>绑定</button>
              ) : (
                <button type="button" disabled={img2imgBlocked} title={img2imgBlocked ? IMG2IMG_BLOCKED_TITLE : undefined} onClick={event => { event.stopPropagation(); onImg2Img(lead) }}>图生图</button>
              )}
            </div>
          </div>
        )}
        {!broken && (isAsset || !isRemoteBody) ? (
          <div className="ws-lib-quick" onClick={event => event.stopPropagation()}>
            {isAsset ? (
              <button type="button" className="ws-lib-qbtn" data-tip={img2imgBlocked ? '自定义接口没开图生图' : '以此图生图'} aria-label="以此图生图" disabled={img2imgBlocked} onClick={() => onImg2Img(lead)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /></svg>
              </button>
            ) : null}
            {!isRemoteBody ? (
              <a className="ws-lib-qbtn" data-tip="下载原图" aria-label="下载原图" href={apiUrl(`${lead.url}${lead.url.includes('?') ? '&' : '?'}download=1`)} download>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 11.5L12 16l4.5-4.5M5 19h14" /></svg>
              </a>
            ) : null}
            {isAsset ? (
              <button type="button" className="ws-lib-qbtn is-danger" data-tip="删除素材" aria-label="删除素材" onClick={() => onDelete(card)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9.5 7V5a1 1 0 011-1h3a1 1 0 011 1v2M7.5 7l.8 12a1 1 0 001 .9h5.4a1 1 0 001-.9l.8-12" /></svg>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {showCaption ? (
        <figcaption className="ws-lib-cap">
          {card.articleId ? (
            <button type="button" className="ws-lib-cap-t" onClick={jump} title={title}>{title}</button>
          ) : (
            <span className="ws-lib-cap-t" title={title}>{title}</span>
          )}
          {descriptor ? <span className="ws-lib-cap-d" title={descriptor}>{descriptor}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  )
}
function LibraryLightbox({ card, catalogNo, onClose, onRefine, onImg2Img, img2imgBlocked, onBind, onDelete }) {
  const kind = cardKind(card)
  const lead = card.lead
  const isAsset = lead.kind === 'asset'
  const isRemoteBody = kind === 'body' && /^https?:/.test(lead.url)
  const title = cardTitle(card)
  const confirmOpen = Boolean(useStudio(s => s.confirmDialog))
  const [promptOpen, setPromptOpen] = React.useState(false)
  const [copiedPrompt, setCopiedPrompt] = React.useState(false)
  const dialogRef = React.useRef(null)
  const promptText = String(lead.prompt ?? '').trim()
  const isLongPrompt = promptText.length > 110 || promptText.includes('\n')

  React.useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (confirmOpen || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key === 'Tab') {
        const box = dialogRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) {
          event.preventDefault()
          box.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement) || document.activeElement === box) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose, confirmOpen])

  const jump = async () => {
    if (!card.articleId) return
    onClose()
    const opened = await openArticleInPaper(card.articleId)
    if (opened && lead.anchorBlockId) setState({ paperJump: { articleId: card.articleId, blockId: lead.anchorBlockId } })
  }

  return (
    <div className="ws-lib-lightbox" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialogRef} tabIndex={-1} className="ws-lib-lb-inner" role="dialog" aria-modal="true" aria-label={title}>
        <header className="ws-lib-lb-head">
          <div className="ws-lib-lb-title">
            <span className="ws-lib-cap-k">{KIND_LABELS[kind]}</span>
            <b>{title}</b>
            {catalogNo ? <span className="ws-lib-cap-no">№ {catalogNo}</span> : null}
          </div>
          <div className="ws-lib-lb-actions">
            <button type="button" className="ws-lib-btn is-dark" onClick={() => onRefine(card)}>精修</button>
            {isAsset ? <button type="button" className="ws-lib-btn is-line" onClick={() => onBind(card)}>绑定</button> : null}
            <button type="button" className="ws-lib-btn is-line" disabled={img2imgBlocked} title={img2imgBlocked ? IMG2IMG_BLOCKED_TITLE : undefined} onClick={() => onImg2Img(lead)}>图生图</button>
            {card.articleId ? <button type="button" className="ws-lib-btn is-line" onClick={jump}>去稿面</button> : null}
            {!isRemoteBody ? (
              <a className="ws-lib-btn is-line" href={apiUrl(`${lead.url}${lead.url.includes('?') ? '&' : '?'}download=1`)} download>下载原图</a>
            ) : null}
            {isAsset ? <button type="button" className="ws-lib-btn is-line" onClick={() => onDelete(card)}>删除</button> : null}
            <button type="button" className="ws-lib-lb-close" aria-label="关闭预览" onClick={onClose}>×</button>
          </div>
        </header>
        <div className="ws-lib-lb-stage">
          <div className="ws-lib-lb-board">
            <img src={apiUrl(lead.url)} alt={title} />
          </div>
        </div>
        <footer className="ws-lib-lb-foot">
          <div className="ws-lib-lb-meta">
            <span className="ws-lib-lb-meta-main" title={plainTitle(card.articleTitle)}>
              {card.articleTitle ? `所属稿件：${plainTitle(card.articleTitle)}` : '未绑定到文章'}
              {lead.createdAt ? ` · ${shortDateTime(lead.createdAt)}` : ''}
              {lead.model ? ` · ${lead.model}` : ''}
            </span>
            {promptText ? (
              <div className="ws-lib-lb-meta-ops">
                <span className="ws-lib-lb-chars">{promptText.length.toLocaleString('en-US')} 字</span>
                {isLongPrompt ? (
                  <button
                    type="button"
                    className="ws-lib-ulink"
                    aria-expanded={promptOpen}
                    onClick={() => setPromptOpen(v => !v)}
                  >
                    {promptOpen ? '收起提示词 ↑' : '展开提示词 ↓'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`ws-lib-ulink${copiedPrompt ? ' is-copied' : ''}`}
                  onClick={() => {
                    copyText(promptText, '已复制提示词')
                    setCopiedPrompt(true)
                    setTimeout(() => setCopiedPrompt(false), 1600)
                  }}
                >
                  {copiedPrompt ? '已复制 ✓' : '复制提示词'}
                </button>
              </div>
            ) : null}
          </div>
          {promptText ? (
            isLongPrompt && !promptOpen ? (
              <button
                type="button"
                className="ws-lib-lb-prompt-box is-clamped"
                onClick={() => setPromptOpen(true)}
                title="点击展开完整提示词"
              >
                <span className="ws-lib-lb-prompt">{promptText}</span>
              </button>
            ) : (
              <div className={`ws-lib-lb-prompt-box${isLongPrompt ? ' is-open' : ''}`}>
                <p className="ws-lib-lb-prompt">{promptText}</p>
              </div>
            )
          ) : null}
        </footer>
      </div>
    </div>
  )
}

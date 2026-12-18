import React from 'react'
import { SlidingTabs, usePresence } from './motion.jsx'
import { PrepIcon, PromotionVisualOptions, promotionAutoPayload, submitPromotion } from './prep-shared.jsx'
import { loadHotCatalog, loadHotSource, loadTopicRadar, prepAct, setState, toast } from './state.js'

const HOT_HOME_FALLBACK = 'https://yiktt.github.io/hotboard/'

const entryKey = (sourceId, region) => `${sourceId}:${region || ''}`

function contrastText(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex || '')
  if (!match) return '#fff'
  const value = Number.parseInt(match[1], 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#111' : '#fff'
}

function badgeStyle(source) {
  const color = /^#[0-9a-f]{3,8}$/i.test(source?.color || '') ? source.color : '#3f3f46'
  return { background: color, color: contrastText(color) }
}

function itemNoteText(item) {
  return `${item.title}\n${item.url}`
}

function bagTitleFor(item) {
  const text = String(item?.title ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return '热点选题'
  const chars = Array.from(text)
  return chars.length > 60 ? `${chars.slice(0, 59).join('')}…` : text
}

function formatFetchedAt(iso) {
  const time = Date.parse(iso || '')
  if (!Number.isFinite(time)) return ''
  const diff = Math.max(0, Date.now() - time)
  if (diff < 60 * 1000) return '刚刚更新'
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前更新`
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')} 更新`
}

/**
 * 备稿 · 热点选题抽屉：按分类浏览各平台热榜，可把条目存为纸条或直接建选题袋。
 * 数据由本机服务端代理固定上游（今日热榜），不接收任意 URL。
 */
export function HotTopicsDrawer({ open, onClose }) {
  const { mounted, closing } = usePresence(Boolean(open))
  const [catalog, setCatalog] = React.useState(null)
  const [catalogState, setCatalogState] = React.useState('idle')
  const [catalogError, setCatalogError] = React.useState('')
  const [category, setCategory] = React.useState('hot')
  const [sourceId, setSourceId] = React.useState('')
  const [regionBySource, setRegionBySource] = React.useState({})
  const [entries, setEntries] = React.useState({})
  const [query, setQuery] = React.useState('')
  const [savingKey, setSavingKey] = React.useState('')
  const [radar, setRadar] = React.useState({})
  const radarRef = React.useRef('')
  const [writeTarget, setWriteTarget] = React.useState(null)
  const [visuals, setVisuals] = React.useState({ cover: false, coverStyle: 'classic', coverCount: 1, inline: false, inlineStyle: '', draftPlaceholders: false, screenshotPlaceholders: false })
  const aliveRef = React.useRef(true)
  const inflightRef = React.useRef(new Set())
  const catalogBusyRef = React.useRef(false)
  const savingRef = React.useRef('')
  savingRef.current = savingKey

  React.useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  const loadCatalog = React.useCallback(async () => {
    if (catalogBusyRef.current) return
    catalogBusyRef.current = true
    setCatalogState('loading')
    setCatalogError('')
    try {
      const data = await loadHotCatalog()
      if (!aliveRef.current) return
      const sources = Array.isArray(data?.sources) ? data.sources : []
      const categories = Array.isArray(data?.categories) ? data.categories : []
      setCatalog({ ...data, sources, categories })
      setCatalogState('ready')
      setCategory(prev => (categories.some(c => c.id === prev) ? prev : (categories[0]?.id ?? 'hot')))
    } catch (err) {
      if (!aliveRef.current) return
      setCatalogError(err?.message || '热点目录暂时读取失败，请稍后重试。')
      setCatalogState('error')
    } finally {
      catalogBusyRef.current = false
    }
  }, [])

  React.useEffect(() => {
    if (!open || catalog || catalogState === 'loading' || catalogState === 'error') return
    void loadCatalog()
  }, [open, catalog, catalogState, loadCatalog])

  const sources = catalog?.sources ?? []
  const categories = catalog?.categories ?? []
  const categorySources = React.useMemo(() => sources.filter(s => s.cat === category), [sources, category])
  const activeSource = React.useMemo(
    () => categorySources.find(s => s.id === sourceId) ?? categorySources[0] ?? null,
    [categorySources, sourceId],
  )
  const chosenRegion = activeSource ? (regionBySource[activeSource.id] ?? '') : ''
  const activeRegion = activeSource ? (chosenRegion || activeSource.region || activeSource.regions?.[0]?.id || '') : ''
  const requestRegion = activeSource && chosenRegion && chosenRegion !== activeSource.region ? chosenRegion : ''
  const activeKey = activeSource ? entryKey(activeSource.id, requestRegion) : ''
  const activeEntry = activeKey ? entries[activeKey] : undefined

  const fetchEntry = React.useCallback(async (source, region, { refresh = false } = {}) => {
    if (!source) return
    const key = entryKey(source.id, region)
    if (inflightRef.current.has(key)) return
    inflightRef.current.add(key)
    setEntries(prev => {
      const old = prev[key]
      return {
        ...prev,
        [key]: { status: 'loading', items: old?.items ?? [], fetchedAt: old?.fetchedAt ?? '', cached: false, error: '' },
      }
    })
    try {
      const data = await loadHotSource(source.id, { region: region || undefined, refresh })
      if (!aliveRef.current) return
      setEntries(prev => ({
        ...prev,
        [key]: {
          status: 'ready',
          items: Array.isArray(data?.items) ? data.items : [],
          fetchedAt: data?.fetchedAt || '',
          cached: Boolean(data?.cached),
          error: '',
        },
      }))
    } catch (err) {
      if (!aliveRef.current) return
      if (err?.name === 'AbortError') return
      setEntries(prev => ({
        ...prev,
        [key]: {
          status: 'error',
          items: prev[key]?.items ?? [],
          fetchedAt: prev[key]?.fetchedAt ?? '',
          cached: false,
          error: err?.message || '热点数据暂时读取失败，请稍后重试。',
        },
      }))
    } finally {
      inflightRef.current.delete(key)
    }
  }, [])

  React.useEffect(() => {
    if (!open || !activeSource) return
    const key = entryKey(activeSource.id, requestRegion)
    if (entries[key]) return
    void fetchEntry(activeSource, requestRegion)
  }, [open, activeSource, requestRegion, entries, fetchEntry])

  const items = activeEntry?.items ?? []

  // 选题雷达：榜单条目加载完成后批量匹配历史相似稿。必须放在任何提前 return 之前，保证 Hook 调用顺序稳定。
  React.useEffect(() => {
    if (!activeSource || !items.length) return
    const key = `${activeKey}:${items.length}:${items[0]?.url ?? ''}`
    if (radarRef.current === key) return
    radarRef.current = key
    let cancelled = false
    loadTopicRadar(items.map(item => ({ title: item.title, url: item.url })))
      .then(data => { if (!cancelled) setRadar(data?.radar ?? {}) })
      .catch(() => { if (!cancelled) setRadar({}) })
    return () => { cancelled = true }
  }, [activeKey, items, activeSource])

  React.useEffect(() => {
    if (!open) return undefined
    const onKey = event => {
      if (event.key !== 'Escape' || savingRef.current) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const refreshActive = () => {
    if (activeSource) void fetchEntry(activeSource, requestRegion, { refresh: true })
  }

  const selectCategory = id => {
    if (id === category) return
    setCategory(id)
    setQuery('')
  }

  const selectSource = id => {
    if (id === sourceId) return
    setSourceId(id)
    setQuery('')
  }

  const changeRegion = (source, value) => {
    if (!source) return
    setRegionBySource(prev => {
      const next = { ...prev }
      if (!value || value === source.region) delete next[source.id]
      else next[source.id] = value
      return next
    })
    setQuery('')
  }

  const rowTag = (kind, item, index) => `${kind}:${index}:${item.url}`

  const saveNote = async (item, index) => {
    if (savingRef.current) return
    setSavingKey(rowTag('note', item, index))
    try {
      const res = await prepAct('prep/notes', { text: itemNoteText(item), bagId: null })
      if (res) toast('已存为纸条')
    } finally {
      if (aliveRef.current) setSavingKey('')
    }
  }

  const writeFromItem = async () => {
    const item = writeTarget?.item
    const index = writeTarget?.index ?? 0
    if (!item || savingRef.current) return
    const tag = rowTag('write', item, index)
    setSavingKey(tag)
    try {
      const created = await prepAct('prep/bags', { title: bagTitleFor(item), type: 'topic' })
      const bag = created?.bag
      if (!bag?.id) return
      const noted = await prepAct('prep/notes', { text: itemNoteText(item), bagId: bag.id })
      if (!noted) return
      const auto = promotionAutoPayload(visuals)
      const promoted = await submitPromotion({
        bagId: bag.id,
        mode: 'ai',
        ...(visuals.draftPlaceholders ? { draftPlaceholders: true } : {}),
        ...(visuals.screenshotPlaceholders ? { screenshotPlaceholders: true } : {}),
        ...(auto ? { auto } : {}),
      })
      if (!promoted) return
      toast(`已开始写「${bag.title}」`)
      setWriteTarget(null)
      onClose()
    } finally {
      if (aliveRef.current) setSavingKey('')
    }
  }

  const saveBag = async (item, index) => {
    if (savingRef.current) return
    setSavingKey(rowTag('bag', item, index))
    try {
      const created = await prepAct('prep/bags', { title: bagTitleFor(item), type: 'topic' })
      const bag = created?.bag
      if (!bag?.id) return
      const noted = await prepAct('prep/notes', { text: itemNoteText(item), bagId: bag.id })
      if (!noted) return
      toast(`已新建选题袋「${bag.title}」`)
      onClose()
      setState({ activeBagId: bag.id })
    } finally {
      if (aliveRef.current) setSavingKey('')
    }
  }

  if (!mounted) return null

  const attribution = catalog?.attribution || { name: '今日热榜', url: HOT_HOME_FALLBACK }
  const attributionUrl = /^https?:\/\//i.test(attribution.url || '') ? attribution.url : HOT_HOME_FALLBACK
  const state = activeEntry?.status ?? ''
  const keyword = query.trim().toLowerCase()
  const visibleRows = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !keyword || item.title.toLowerCase().includes(keyword))

  let content
  if (catalogState === 'idle' || catalogState === 'loading') {
    content = <div className="ws-prep-hot-state"><p className="ws-shimmer">正在读取热榜目录…</p></div>
  } else if (catalogState === 'error') {
    content = (
      <div className="ws-prep-hot-state is-bad" role="alert">
        <p>{catalogError || '热点目录暂时读取失败，请稍后重试。'}</p>
        <button type="button" className="ws-prep-small-btn" onClick={() => void loadCatalog()}>重试</button>
      </div>
    )
  } else if (!activeSource) {
    content = <div className="ws-prep-hot-state"><p>这个分类暂时没有可用的热点来源。</p></div>
  } else if (!items.length && state === 'error') {
    content = (
      <div className="ws-prep-hot-state is-bad" role="alert">
        <p>{activeEntry?.error || '热点数据暂时读取失败，请稍后重试。'}</p>
        <button type="button" className="ws-prep-small-btn" onClick={refreshActive}>重试</button>
      </div>
    )
  } else if (!items.length) {
    content = <div className="ws-prep-hot-state"><p className="ws-shimmer">正在读取「{activeSource.name}」热榜…</p></div>
  } else if (!visibleRows.length) {
    content = (
      <div className="ws-prep-hot-state">
        <p>没有匹配「{query.trim()}」的热点条目。</p>
        <button type="button" className="ws-prep-small-btn" onClick={() => setQuery('')}>清空筛选</button>
      </div>
    )
  } else {
    content = (
      <ol className="ws-prep-hot-list">
        {visibleRows.map(({ item, index }) => {
          const noteTag = rowTag('note', item, index)
          const bagTag = rowTag('bag', item, index)
          const writeTag = rowTag('write', item, index)
          const hit = radar[item.url] ?? null
          return (
            <li key={`${index}\u0001${item.url}`} className="ws-prep-hot-item">
              <span className={`ws-prep-hot-rank${index < 3 ? ' is-top' : ''}`} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <div className="ws-prep-hot-main">
                <a className="ws-prep-hot-title" href={item.url} target="_blank" rel="noopener noreferrer" title={item.title}>{item.title}</a>
                {item.score || item.hot ? (
                  <span className="ws-prep-hot-heat">{item.score ? `${item.score} 分` : item.hot}</span>
                ) : null}
                {hit ? (
                  <span className="ws-prep-hot-radar" title={hit.matches.map(row => row.title).join('\n')}>
                    <b>你写过相近的</b>
                    {hit.verdict ? <span>{hit.verdict}</span> : <span>{`《${hit.matches[0].title}》· ${hit.matches[0].readsLabel}`}</span>}
                  </span>
                ) : null}
              </div>
              <div className="ws-prep-hot-acts">
                <button
                  type="button"
                  className="ws-prep-small-btn"
                  onClick={() => void saveNote(item, index)}
                  disabled={Boolean(savingKey)}
                  aria-label={`把「${item.title}」存为纸条`}
                >
                  {savingKey === noteTag ? '存入中…' : '存纸条'}
                </button>
                <button
                  type="button"
                  className="ws-prep-small-btn is-primary"
                  onClick={() => setWriteTarget({ item, index })}
                  disabled={Boolean(savingKey)}
                  aria-label={`用「${item.title}」开始写，并选择封面和配图`}
                >
                  {savingKey === writeTag ? '写稿中…' : '写这篇'}
                </button>
                <button
                  type="button"
                  className="ws-prep-small-btn"
                  onClick={() => void saveBag(item, index)}
                  disabled={Boolean(savingKey)}
                  aria-label={`用「${item.title}」新建选题袋`}
                >
                  {savingKey === bagTag ? '创建中…' : '存为选题袋'}
                </button>
              </div>
            </li>
          )
        })}
      </ol>
    )
  }

  return (
    <div
      className={`ws-prep-drawer-scrim ws-prep-hot-scrim${closing ? ' is-closing' : ''}`}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}
    >
      <aside
        className={`ws-prep-drawer ws-prep-hot${closing ? ' is-closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="热点选题"
      >
        <div className="ws-prep-drawer-inner ws-prep-hot-inner">
          <header className="ws-prep-hot-head">
            <div className="ws-prep-hot-head-top">
              <div className="ws-prep-hot-heading">
                <h2 className="ws-prep-hot-titlebar">
                  <PrepIcon name="flame" size={16} />
                  <span>热点选题</span>
                </h2>
                <p className="ws-prep-hot-subtitle">
                  热点数据来自{' '}
                  <a href={attributionUrl} target="_blank" rel="noopener noreferrer">{attribution.name || '今日热榜'}</a>
                  {' '}· 每 5 分钟自动更新
                </p>
              </div>
              <div className="ws-prep-hot-head-acts">
                <button
                  type="button"
                  className="ws-prep-icon-btn is-lg"
                  onClick={refreshActive}
                  disabled={!activeSource || state === 'loading'}
                  title="刷新当前热榜"
                  aria-label="刷新当前热榜"
                >
                  <PrepIcon name="refresh" size={16} />
                </button>
                <button
                  type="button"
                  className="ws-prep-icon-btn is-lg"
                  onClick={onClose}
                  title="关闭热点选题"
                  aria-label="关闭热点选题"
                >
                  <PrepIcon name="close" size={16} />
                </button>
              </div>
            </div>
            {categories.length ? (
              <SlidingTabs
                activeKey={category}
                className="ws-tabs ws-prep-seg ws-prep-hot-cats"
                role="tablist"
                aria-label="热点分类"
              >
                {categories.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={cat.id === category}
                    className={cat.id === category ? 'is-on' : ''}
                    onClick={() => selectCategory(cat.id)}
                  >
                    {cat.name}
                  </button>
                ))}
              </SlidingTabs>
            ) : null}
          </header>

          {catalogState === 'ready' && categorySources.length ? (
            <div className="ws-prep-hot-bar">
              <div className="ws-prep-hot-sources" role="tablist" aria-label="平台来源">
                {categorySources.map(source => (
                  <button
                    key={source.id}
                    type="button"
                    role="tab"
                    aria-selected={source.id === activeSource?.id}
                    className={`ws-prep-hot-src${source.id === activeSource?.id ? ' is-on' : ''}`}
                    title={source.sub || source.name}
                    onClick={() => selectSource(source.id)}
                  >
                    <span className="ws-prep-hot-badge" style={badgeStyle(source)} aria-hidden="true">{source.char || source.name.slice(0, 1)}</span>
                    <span className="ws-prep-hot-src-name">{source.name}</span>
                  </button>
                ))}
              </div>
              <div className="ws-prep-hot-tools">
                {activeSource?.regions?.length ? (
                  <label className="ws-prep-hot-region">
                    <span>地区</span>
                    <select
                      value={activeRegion}
                      aria-label="切换地区"
                      onChange={event => changeRegion(activeSource, event.target.value)}
                    >
                      {activeSource.regions.map(region => (
                        <option key={region.id} value={region.id}>{region.name}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="ws-prep-hot-filter">
                  <PrepIcon name="search" size={13} />
                  <input
                    type="search"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder="筛选当前榜单"
                    aria-label="筛选当前榜单"
                  />
                </label>
              </div>
            </div>
          ) : null}

          <div className="ws-prep-hot-scroll">
            {activeSource && catalogState === 'ready' ? (
              <p className="ws-prep-hot-sub">
                <b>{activeSource.name}</b>
                <span>{activeSource.sub}</span>
                {activeEntry?.fetchedAt ? (
                  <em>{formatFetchedAt(activeEntry.fetchedAt)}{activeEntry.cached ? ' · 缓存' : ''}</em>
                ) : null}
                {state === 'loading' && items.length ? <em>刷新中…</em> : null}
              </p>
            ) : null}
            {state === 'error' && items.length ? (
              <div className="ws-prep-hot-notice" role="alert">
                <span>{activeEntry?.error || '热点数据暂时读取失败，请稍后重试。'}</span>
                <button type="button" className="ws-prep-small-btn" onClick={refreshActive}>重试</button>
              </div>
            ) : null}
            {content}
          </div>

          <footer className="ws-prep-hot-foot">
            <span>存纸条：留作备稿素材</span>
            <span aria-hidden="true">·</span>
            <span>写这篇：先选封面和配图，再开始写</span>
          </footer>
          {writeTarget ? (
            <div className="ws-prep-hot-write" role="dialog" aria-modal="true" aria-label="选择封面和配图">
              <div className="ws-prep-hot-write-card">
                <h3>写「{writeTarget.item.title}」</h3>
                <PromotionVisualOptions disabled={Boolean(savingKey)} value={visuals} onChange={setVisuals} />
                <div className="ws-prep-hot-write-acts">
                  <button type="button" className="ws-prep-small-btn" onClick={() => setWriteTarget(null)} disabled={Boolean(savingKey)}>取消</button>
                  <button type="button" className="ws-prep-small-btn is-primary" onClick={() => void writeFromItem()} disabled={Boolean(savingKey)}>
                    {savingKey ? '写稿中…' : '开始写'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  )
}

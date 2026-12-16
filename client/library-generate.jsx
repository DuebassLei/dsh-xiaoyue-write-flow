// client/library-generate.jsx
// 图库生图抽屉：刊物级文生图 / 图生图表单，支持四档比例、画风胶囊、1-4 张与四种生成后去向（散页 / 封面 / 插图段落 / 选题袋）。
import React from 'react'
import { apiUrl } from './runtime.js'
import { libraryPost, requestLibraryBlocks, toast, uploadLibraryImage, useStudio } from './state.js'

export const ASPECTS = [
  { id: 'cover', label: '封面', hint: '47:20', desc: '头条封面会裁成 900 × 383' },
  { id: 'inline', label: '插图', hint: '16:9', desc: '正文插图，公众号里横向铺满' },
  { id: 'square', label: '方图', hint: '1:1', desc: '次条方图、头像、小红书都能用' },
  { id: 'portrait', label: '竖图', hint: '3:4', desc: '竖版海报，正文里占满一屏' },
]

const BAG_TYPE_LABELS = {
  idea: '选题',
  sponsor: '商单',
  series: '系列',
  note: '笔记',
}

function shortDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(5, 10).replace('-', '/')
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

export function GenerateDrawer({
  reference = null,
  initialPrompt = '',
  initialAspect = null,
  initialCount = 1,
  initialStyleId = '',
  initialBindTo = null,
  retryJobId = null,
  styles = [],
  img2imgBlocked = false,
  onClose,
}) {
  const library = useStudio(s => s.library)
  const pending = useStudio(s => s.libraryPending)
  const [mode, setMode] = React.useState(reference ? 'img2img' : 'txt2img')
  const [prompt, setPrompt] = React.useState(initialPrompt)
  const [aspect, setAspect] = React.useState(initialAspect || (reference?.kind === 'cover' ? 'cover' : 'inline'))
  const [styleId, setStyleId] = React.useState(initialStyleId || '')
  const [bind, setBind] = React.useState(() => (initialBindTo?.target ? initialBindTo : { target: 'none' }))
  const [count, setCount] = React.useState(initialBindTo?.target === 'inline' ? 1 : (initialCount || 1))
  const [ref, setRef] = React.useState(reference)
  const [uploadingRef, setUploadingRef] = React.useState(false)
  const [dropActive, setDropActive] = React.useState(false)
  const [showAllStyles, setShowAllStyles] = React.useState(false)
  const drawerRef = React.useRef(null)
  const promptRef = React.useRef(null)
  const fileInputRef = React.useRef(null)

  React.useEffect(() => {
    if (bind.target === 'inline' && count !== 1) setCount(1)
  }, [bind.target, count])

  React.useEffect(() => {
    const previous = document.activeElement
    promptRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        if (drawerRef.current?.querySelector('[data-picker-open="true"]')) return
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
        const box = drawerRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement)) {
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
  }, [onClose])

  const pickFile = async file => {
    if (!file || img2imgBlocked) return
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      toast('参考图只支持 PNG 或 JPEG 格式。', true)
      return
    }
    setMode('img2img')
    setUploadingRef(true)
    try {
      const next = await uploadLibraryImage(file, { origin: 'upload' })
      if (!next) return
      const uploaded = next.uploadedAssetId
        ? next.items.find(item => item.kind === 'asset' && item.ref?.assetId === next.uploadedAssetId)
        : next.items
          .filter(item => item.kind === 'asset')
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
      if (uploaded) setRef(uploaded)
    } finally {
      setUploadingRef(false)
    }
  }

  const handlePaste = event => {
    const file = [...(event.clipboardData?.files ?? [])].find(f => /^image\/(png|jpeg)$/.test(f.type))
    if (file) {
      event.preventDefault()
      event.stopPropagation()
      pickFile(file)
    }
  }

  const handleDragOver = event => {
    if (event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault()
      event.stopPropagation()
      if (!dropActive) setDropActive(true)
    }
  }

  const handleDragLeave = event => {
    event.stopPropagation()
    if (event.currentTarget === event.target) setDropActive(false)
  }

  const handleDrop = event => {
    event.preventDefault()
    event.stopPropagation()
    setDropActive(false)
    const file = [...(event.dataTransfer?.files ?? [])][0]
    if (file) pickFile(file)
  }

  const activeRef = mode === 'img2img' ? ref : null
  const activeAspect = ASPECTS.find(item => item.id === aspect) ?? ASPECTS[1]
  const effectiveCount = bind.target === 'inline' ? 1 : count
  const STYLE_FOLD_LIMIT = 5
  const hasMoreStyles = styles.length > STYLE_FOLD_LIMIT
  const visibleStyles = React.useMemo(() => {
    if (showAllStyles || !hasMoreStyles) return styles
    const head = styles.slice(0, STYLE_FOLD_LIMIT)
    if (styleId && !head.some(s => s.id === styleId)) {
      const picked = styles.find(s => s.id === styleId)
      if (picked) return [...head.slice(0, STYLE_FOLD_LIMIT - 1), picked]
    }
    return head
  }, [styles, showAllStyles, hasMoreStyles, styleId])
  const bindInvalid = (bind.target === 'cover' && !bind.articleId)
    || (bind.target === 'inline' && (!bind.articleId || !bind.blockId))
    || (bind.target === 'bag' && !bind.bagId)

  const submit = async event => {
    event.preventDefault()
    if (!prompt.trim() || bindInvalid || uploadingRef) return
    const done = await libraryPost('library/generate', {
      prompt,
      aspect,
      count: effectiveCount,
      styleId: styleId || null,
      referenceRef: activeRef?.ref ?? null,
      bindTo: bind.target === 'none' ? null : bind,
      ...(retryJobId ? { retryJobId } : {}),
    })
    if (done) onClose()
  }

  return (
    <div
      className="ws-lib-scrim"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}
      onDragOver={event => { event.preventDefault(); event.stopPropagation() }}
      onDrop={event => { event.preventDefault(); event.stopPropagation() }}
    >
      <aside
        ref={drawerRef}
        className="ws-lib-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-lib-drawer-title"
        onPaste={handlePaste}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <form onSubmit={submit} className="ws-lib-drawer-body">
          <header className="ws-lib-bhead">
            <div className="ws-lib-dhead-title">
              <h2 id="ws-lib-drawer-title">生图</h2>
              <span className="ws-lib-drawer-hint">生成的图先进散页，绑定了才会用到文章</span>
            </div>
            <button type="button" className="ws-lib-lb-close" aria-label="关闭" onClick={onClose}>×</button>
          </header>

          <div className="ws-lib-modes" role="tablist" aria-label="生图方式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'txt2img'}
              className={mode === 'txt2img' ? 'is-on' : ''}
              onClick={() => setMode('txt2img')}
            >
              文生图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'img2img'}
              className={mode === 'img2img' ? 'is-on' : ''}
              disabled={img2imgBlocked}
              title={img2imgBlocked ? '当前自定义生图接口没开图生图，可以在设置里打开' : undefined}
              onClick={() => setMode('img2img')}
            >
              图生图
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            disabled={uploadingRef}
            onChange={event => {
              pickFile(event.target.files?.[0])
              event.target.value = ''
            }}
          />

          <div className="ws-lib-drawer-scroll">
            {mode === 'img2img' ? (
              <div className="ws-lib-field">
                <div className="ws-lib-flabel">
                  <b>参考图</b>
                  <span>拖入或粘贴图片，只用于引导构图</span>
                </div>
                {ref ? (
                  <div className="ws-lib-ref">
                    <img src={apiUrl(ref.url)} alt="" />
                    <div className="ws-lib-ref-info">
                      <strong>{ref.title || ref.articleTitle || '已选参考图'}</strong>
                      <span>保留主体与光线，新图挂在它的版本链下，原图不受影响。</span>
                      <div className="ws-lib-ref-links">
                        <button type="button" className="ws-lib-ulink" disabled={uploadingRef} onClick={() => fileInputRef.current?.click()}>
                          {uploadingRef ? '上传中…' : '换一张'}
                        </button>
                        <button type="button" className="ws-lib-ulink" disabled={uploadingRef} onClick={() => { setRef(null); setMode('txt2img') }}>
                          移除
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`ws-lib-drop${dropActive ? ' is-active' : ''}${uploadingRef ? ' is-uploading' : ''}`}
                    disabled={uploadingRef}
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 16V5M7 10l5-5 5 5M5 19h14" />
                    </svg>
                    <span>{uploadingRef ? '正在上传参考图…' : '拖入、粘贴或点击选择一张 PNG / JPEG'}</span>
                  </button>
                )}
              </div>
            ) : null}

            <label className="ws-lib-field">
              <div className="ws-lib-flabel">
                <b>描述</b>
                <span>{mode === 'img2img' ? '写清要改的部分与画面氛围' : '写画面主体、光线与留白'}</span>
              </div>
              <div className="ws-lib-pwrap">
                <textarea
                  ref={promptRef}
                  rows={4}
                  value={prompt}
                  maxLength={2000}
                  placeholder={mode === 'img2img'
                    ? '比如：保留人物与构图，背景换成柔和暖光的咖啡馆窗边'
                    : '比如：宣纸质感的蓝鲸跃出水面，远山一线暖金光，留白多，适合做封面'}
                  onChange={event => setPrompt(event.target.value)}
                />
                <small className="ws-lib-count-hint">{prompt.length} / 2000</small>
              </div>
            </label>

            <fieldset className="ws-lib-field">
              <legend className="ws-lib-flabel">
                <b>比例</b>
                <span>{activeAspect.desc}</span>
              </legend>
              <div className="ws-lib-aspects">
                {ASPECTS.map(item => (
                  <label key={item.id} className={`ws-lib-aspect is-${item.id}${aspect === item.id ? ' is-on' : ''}`}>
                    <input type="radio" name="aspect" value={item.id} checked={aspect === item.id} onChange={() => setAspect(item.id)} />
                    <i aria-hidden="true" />
                    <span className="ws-lib-aspect-cap">{item.label}<em>{item.hint}</em></span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="ws-lib-field">
              <legend className="ws-lib-flabel">
                <b>画风</b>
                <span>可选 · 与正文插图共用一套</span>
                {hasMoreStyles ? (
                  <button
                    type="button"
                    className="ws-lib-style-more"
                    aria-expanded={showAllStyles}
                    onClick={() => setShowAllStyles(v => !v)}
                  >
                    {showAllStyles ? '收起' : `展开全部 ${styles.length} 种`}
                  </button>
                ) : null}
              </legend>
              <div className="ws-lib-styles" role="radiogroup" aria-label="画风">
                <button
                  type="button"
                  role="radio"
                  aria-checked={styleId === ''}
                  className={styleId === '' ? 'is-on' : ''}
                  onClick={() => setStyleId('')}
                >
                  不加风格
                </button>
                {visibleStyles.map(style => (
                  <button
                    key={style.id}
                    type="button"
                    role="radio"
                    aria-checked={styleId === style.id}
                    className={styleId === style.id ? 'is-on' : ''}
                    onClick={() => setStyleId(style.id)}
                  >
                    {style.name}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="ws-lib-field ws-lib-count-row">
              <div className="ws-lib-flabel">
                <b>张数</b>
                <span>{bind.target === 'inline' ? '预绑段落限 1 张' : '最多 4 张，各算一次调用'}</span>
              </div>
              <div className="ws-lib-counts" role="group" aria-label="生成张数">
                {[1, 2, 3, 4].map(n => (
                  <button
                    key={n}
                    type="button"
                    className={effectiveCount === n ? 'is-on' : ''}
                    aria-pressed={effectiveCount === n}
                    disabled={bind.target === 'inline' && n > 1}
                    onClick={() => setCount(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <BindTargetPicker value={bind} onChange={setBind} articles={library?.articles ?? []} bags={library?.bags ?? []} />
          </div>

          <footer className="ws-lib-bfoot">
            <span className="ws-lib-bfoot-note">可以关掉抽屉继续干活</span>
            <button type="button" className="ws-lib-bghost" onClick={onClose}>取消</button>
            <button type="submit" className="ws-lib-btn is-dark" disabled={!prompt.trim() || bindInvalid || uploadingRef || pending === 'library/generate'}>
              {uploadingRef ? '上传参考图中…' : pending === 'library/generate' ? '提交中…' : `开始显影 · ${effectiveCount} 张`}
            </button>
          </footer>
        </form>
      </aside>
    </div>
  )
}

function EditorialPicker({
  label,
  countText,
  placeholder,
  emptyText,
  items,
  selectedId,
  onSelect,
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [activeIndex, setActiveIndex] = React.useState(0)
  const wrapRef = React.useRef(null)
  const searchRef = React.useRef(null)
  const triggerRef = React.useRef(null)

  const selected = React.useMemo(
    () => items.find(item => item.id === selectedId) ?? null,
    [items, selectedId],
  )

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(item => String(item.title ?? '').toLowerCase().includes(q))
  }, [items, query])

  React.useEffect(() => {
    if (!open) return
    const idx = filtered.findIndex(item => item.id === selectedId)
    setActiveIndex(idx >= 0 ? idx : 0)
  }, [open, filtered, selectedId])

  React.useEffect(() => {
    if (!open) return
    searchRef.current?.focus({ preventScroll: true })
    wrapRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    const onOutside = event => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [open])

  const choose = id => {
    onSelect(id)
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus({ preventScroll: true })
  }

  const onSearchKeyDown = event => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setQuery('')
      triggerRef.current?.focus({ preventScroll: true })
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(i => (filtered.length ? (i + 1) % filtered.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
    } else if (event.key === 'Enter' && filtered[activeIndex]) {
      event.preventDefault()
      choose(filtered[activeIndex].id)
    }
  }

  return (
    <div ref={wrapRef} className={`ws-lib-pick${open ? ' is-open' : ''}`} data-picker-open={open ? 'true' : undefined}>
      <div className="ws-lib-pick-head">
        <span>{label}</span>
        {countText ? <em>{countText}</em> : null}
      </div>
      <button
        ref={triggerRef}
        type="button"
        className={`ws-lib-pick-trigger${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen(v => !v)}
      >
        <span className={`ws-lib-pick-val${selected ? '' : ' is-placeholder'}`} title={selected?.title || ''}>
          {selected ? selected.title : placeholder}
        </span>
        {selected?.meta ? <span className="ws-lib-pick-meta">{selected.meta}</span> : null}
        <svg className="ws-lib-pick-chev" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>

      {open ? (
        <div className="ws-lib-pick-box">
          <div className="ws-lib-pick-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="6" />
              <path d="M20 20l-4.5-4.5" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={placeholder}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={onSearchKeyDown}
            />
            {query ? (
              <button
                type="button"
                className="ws-lib-search-clear"
                aria-label="清空搜索"
                onClick={() => { setQuery(''); searchRef.current?.focus() }}
              >
                ×
              </button>
            ) : null}
          </div>

          {filtered.length ? (
            <div className="ws-lib-pick-list" role="listbox" aria-label={label}>
              {filtered.map((item, idx) => {
                const isSelected = item.id === selectedId
                const isActive = idx === activeIndex
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`ws-lib-pick-opt${isSelected ? ' is-on' : ''}${isActive ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => choose(item.id)}
                  >
                    <i className="ws-lib-pick-dot" aria-hidden="true" />
                    <span className="ws-lib-pick-title" title={item.title}>{item.title}</span>
                    {item.meta ? <span className="ws-lib-pick-meta">{item.meta}</span> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="ws-lib-pick-empty">{emptyText}</p>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function BindTargetPicker({ value, onChange, articles, bags }) {
  const [blocks, setBlocks] = React.useState([])
  const [loadingBlocks, setLoadingBlocks] = React.useState(false)
  const activePanelRef = React.useRef(null)

  React.useEffect(() => {
    if (value.target !== 'inline' || !value.articleId) {
      setBlocks([])
      return
    }
    let alive = true
    setLoadingBlocks(true)
    requestLibraryBlocks(value.articleId).then(list => {
      if (!alive) return
      setBlocks(list)
      setLoadingBlocks(false)
    })
    return () => { alive = false }
  }, [value.target, value.articleId])

  React.useEffect(() => {
    if (value.target !== 'none') {
      activePanelRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    }
  }, [value.target])

  const eligibleBlocks = blocks.filter(block => ['para', 'list', 'quote', 'heading'].includes(block.kind))
  const selectedBlockIndex = eligibleBlocks.findIndex(block => block.id === value.blockId)

  const articleItems = React.useMemo(
    () => articles.map(article => ({
      id: article.id,
      title: article.title,
      meta: shortDate(article.updatedAt),
    })),
    [articles],
  )

  const bagItems = React.useMemo(
    () => bags.map(bag => ({
      id: bag.id,
      title: bag.title,
      meta: bag.type ? (BAG_TYPE_LABELS[bag.type] || bag.type) : '',
    })),
    [bags],
  )

  const switchTarget = target => {
    if (target === 'cover') onChange({ target, articleId: articles[0]?.id ?? '' })
    else if (target === 'inline') onChange({ target, articleId: articles[0]?.id ?? '', blockId: '' })
    else if (target === 'bag') onChange({ target, bagId: bags[0]?.id ?? '' })
    else onChange({ target: 'none' })
  }

  const options = [
    { id: 'none', title: '散页', sub: '先收着，之后再决定用在哪', tag: '默认', disabled: false },
    { id: 'cover', title: '封面候选', sub: articles.length ? '生成后加入指定文章封面候选' : '暂无未归档文章', tag: '封面', disabled: !articles.length },
    { id: 'inline', title: '插图 · 指定段落', sub: articles.length ? '生成后挂到指定段落下方' : '暂无未归档文章', tag: '插图', disabled: !articles.length },
    { id: 'bag', title: '选题袋', sub: bags.length ? '生成后作为带图纸条放进备稿箱' : '暂无未归档选题袋', tag: '备稿', disabled: !bags.length },
  ]

  return (
    <fieldset className="ws-lib-field">
      <legend className="ws-lib-flabel">
        <b>生成后放到</b>
      </legend>
      <div className="ws-lib-dest" role="radiogroup" aria-label="生成后放到">
        {options.map(item => {
          const checked = value.target === item.id
          const showPanel = checked && item.id !== 'none'
          return (
            <div key={item.id} className={`ws-lib-dest-item${checked ? ' is-on' : ''}${item.disabled ? ' is-disabled' : ''}`}>
              <label className={`ws-lib-dest-row${checked ? ' is-on' : ''}${item.disabled ? ' is-disabled' : ''}`}>
                <input
                  type="radio"
                  name="gen-dest"
                  value={item.id}
                  checked={checked}
                  disabled={item.disabled}
                  onChange={() => switchTarget(item.id)}
                />
                <span className="ws-lib-dest-copy">
                  <b>{item.title}</b>
                  <small>{item.sub}</small>
                </span>
                <span className="ws-lib-dest-tag">{item.tag}</span>
              </label>

              {showPanel ? (
                <div ref={activePanelRef} className="ws-lib-dest-panel">
                  {item.id === 'cover' || item.id === 'inline' ? (
                    <EditorialPicker
                      label="目标文章"
                      countText={`共 ${articles.length} 篇`}
                      placeholder="搜文章标题…"
                      emptyText="没有匹配的文章"
                      items={articleItems}
                      selectedId={value.articleId ?? ''}
                      onSelect={articleId => onChange({ ...value, articleId, ...(item.id === 'inline' ? { blockId: '' } : {}) })}
                    />
                  ) : null}

                  {item.id === 'inline' && value.articleId ? (
                    <div className="ws-lib-dest-blocks">
                      <div className="ws-lib-pick-head">
                        <span>锚点段落</span>
                        <em>
                          {loadingBlocks
                            ? '读取中…'
                            : selectedBlockIndex >= 0
                              ? `已选第 ${String(selectedBlockIndex + 1).padStart(2, '0')} 段`
                              : '选一个挂图位置'}
                        </em>
                      </div>
                      {loadingBlocks ? (
                        <p className="ws-lib-dest-loading">正在读取文章段落…</p>
                      ) : eligibleBlocks.length ? (
                        <ol className="ws-lib-blocks ws-lib-dest-block-list" aria-label="选择锚点段落">
                          {eligibleBlocks.map((block, index) => (
                            <li key={block.id}>
                              <label className={`${block.taken ? 'is-taken' : ''}${value.blockId === block.id ? ' is-on' : ''}`}>
                                <input
                                  type="radio"
                                  name="gen-block"
                                  value={block.id}
                                  disabled={block.taken}
                                  checked={value.blockId === block.id}
                                  onChange={() => onChange({ ...value, blockId: block.id })}
                                />
                                <span className="ws-lib-block-num">{String(index + 1).padStart(2, '0')}</span>
                                <span className="ws-lib-block-text" title={block.excerpt || ''}>{block.excerpt || '（空段落）'}</span>
                                {block.taken ? <small>已有插图</small> : null}
                              </label>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="ws-lib-dest-loading">这篇文章还没有可挂插图的正文段落。</p>
                      )}
                    </div>
                  ) : null}

                  {item.id === 'bag' ? (
                    <EditorialPicker
                      label="目标选题袋"
                      countText={`共 ${bags.length} 个`}
                      placeholder="搜选题袋标题…"
                      emptyText="没有匹配的选题袋"
                      items={bagItems}
                      selectedId={value.bagId ?? ''}
                      onSelect={bagId => onChange({ ...value, bagId })}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}

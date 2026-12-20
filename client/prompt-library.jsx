import React from 'react'
import { confirmAction, copyText, toast } from './state.js'
import { promptApi, resolvePrompt, variableNames } from './prompt-api.js'
import { PromptEditor, exampleStale } from './prompt-editor.jsx'

const types = { full: '完整提示词', template: '风格模板', fragment: '补充片段' }
const btn = 'ws-prep-small-btn'

function Overlay({ title, onClose, children }) {
  const panel = React.useRef(null)
  React.useEffect(() => {
    const previous = document.activeElement
    panel.current.focus()
    return () => previous?.focus()
  }, [])
  function keyDown(e) {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    if (e.key !== 'Tab') return
    const controls = panel.current.querySelectorAll('input, select, textarea, button:not(:disabled)')
    const first = controls[0], last = controls[controls.length - 1]
    if (e.shiftKey && [first, panel.current].includes(e.target)) { e.preventDefault(); last?.focus() }
    else if (!e.shiftKey && e.target === last) { e.preventDefault(); first?.focus() }
  }
  return <div className="ws-studio-modal-mask ws-pl-mask">
    <section className="ws-studio-modal ws-pl" ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={keyDown}>
      <header><h3>{title}</h3><button className={btn} onClick={onClose}>关闭</button></header>
      {children}
    </section>
  </div>
}

function Categories({ categories, items, refresh }) {
  const [editing, setEditing] = React.useState('')
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  async function change(action, current) {
    if (action === 'delete' && !await confirmAction(`删除「${current}」？其中的提示词将移入未分类。`, { danger: true })) return
    setBusy(true); setError('')
    try {
      await promptApi('categories', { action, name: current, newName: name.trim() })
      setName(''); setEditing(''); await refresh()
    } catch { setError('分类更新失败，请检查名称是否重复或过长。') }
    finally { setBusy(false) }
  }
  return <div className="ws-pl-scroll">
    <form className="ws-pl-row" onSubmit={e => { e.preventDefault(); void change(editing ? 'rename' : 'add', editing || name.trim()) }}>
      <input aria-label="分类名称" placeholder="输入分类名称" value={name} onChange={e => setName(e.target.value)} />
      <button className={`${btn} is-primary`} disabled={busy || !name.trim()}>{editing ? '保存名称' : '新增分类'}</button>
      {editing && <button className={btn} type="button" onClick={() => { setEditing(''); setName('') }}>取消</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {categories.map((c, i) => <div key={c} className="ws-pl-row ws-pl-category">
      <span>{c} · {items.filter(p => p.category === c).length}</span>
      <button className={btn} disabled={busy || !i} onClick={() => change('up', c)}>上移</button>
      <button className={btn} disabled={busy || i === categories.length - 1} onClick={() => change('down', c)}>下移</button>
      {c !== '未分类' && <><button className={btn} disabled={busy} onClick={() => { setEditing(c); setName(c) }}>改名</button>
        <button className={btn} disabled={busy} onClick={() => change('delete', c)}>删除</button></>}
    </div>)}
  </div>
}

function Preview({ item, bindings, onPick, onEdit, onStudio, close }) {
  const vars = variableNames(item.content).map(name => item.variables.find(v => v.name === name) || { name })
  const [values, setValues] = React.useState(() => Object.fromEntries(vars.map(v => [v.name, (Object.hasOwn(bindings, v.name) && bindings[v.name]) || v.defaultValue || ''])))
  const [mode, setMode] = React.useState(item.type === 'full' ? 'raw' : 'merge')
  const [busy, setBusy] = React.useState(false)
  const text = resolvePrompt(item.content, values)
  const missing = vars.some(v => v.required && !values[v.name]?.trim())
  const tooLong = text.length > 16000
  async function apply() {
    setBusy(true)
    try {
      if (await onPick({ item, text, mode }) === false) return
      await promptApi('use', { id: item.id }).catch(() => toast('已应用，使用次数未更新'))
    } finally { setBusy(false) }
  }
  return <Overlay title={item.name} onClose={close}>
    <div className="ws-pl-scroll">
      <small>{[item.category, types[item.type], ...item.tags, `使用 ${item.usageCount} 次`].join(' · ')}</small>
      {item.exampleDataUrl && <img className="ws-pl-image" src={item.exampleDataUrl} alt={item.name} />}
      {exampleStale(item) && <p>示例图对应修改前的提示词。</p>}
      {item.notes && <p>{item.notes}</p>}
      {onPick && vars.map(v => <label key={v.name} className="ws-pl-row"><span>{v.name}{v.required && '（必填）'}</span>
        <input required={v.required} value={values[v.name]} onChange={e => setValues({ ...values, [v.name]: e.target.value })} />
      </label>)}
      {onPick && item.type !== 'fragment' && <label className="ws-pl-row">应用方式<select value={mode} onChange={e => setMode(e.target.value)}>
        <option value="merge">融合 · 沿用图室画风与配置</option><option value="raw">原始 · 仅使用提示词正文</option>
      </select></label>}
      {onPick && tooLong && <p role="alert">图室提示词不能超过 16000 字，请精简正文或变量。</p>}
      <pre>{onPick ? text : item.content}</pre>
    </div>
    <footer className="ws-pl-row"><button className={btn} onClick={() => copyText(onPick ? text : item.content, '提示词已复制')}>复制正文</button>
      <button className={btn} onClick={onEdit}>编辑</button>
      {onStudio && <button className={`${btn} is-primary`} onClick={() => onStudio(item)}>在图室使用</button>}
      {onPick && <button className={`${btn} is-primary`} disabled={busy || missing || tooLong || !text.trim()} onClick={apply}>应用到图室</button>}
    </footer>
  </Overlay>
}

export function PromptLibrary({ onClose, onPick, onStudio, initial, startItem, bindings = {} }) {
  const [library, setLibrary] = React.useState(null)
  const [error, setError] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [favorites, setFavorites] = React.useState(false)
  const [sort, setSort] = React.useState('new')
  const [editor, setEditor] = React.useState(initial?.historyJobId ? null : initial)
  const [preview, setPreview] = React.useState(startItem)
  const [manage, setManage] = React.useState(false)
  const { items = [], categories = [] } = library || {}
  const refresh = React.useCallback(async () => {
    try {
      const data = await promptApi()
      setLibrary(data); setError('')
      setCategory(c => data.categories.includes(c) ? c : '')
    } catch { setError('暂时无法读取提示词库。') }
  }, [])
  React.useEffect(() => {
    void refresh()
    if (!initial?.historyJobId) return
    const query = new URLSearchParams({ job: initial.historyJobId, item: initial.historyItemId })
    promptApi(`history?${query}`).then(data => setEditor({ name: initial.name, type: 'full', ...data, content: data.content || initial.content }))
      .catch(() => { setEditor({ name: initial.name, type: 'full', content: initial.content }); toast('图片未能读取，已保留提示词正文。') })
  }, [refresh, initial])
  async function open(item, action) {
    try {
      const { item: detail } = await promptApi('detail', { id: item.id })
      if (action === 'copy') setEditor({ ...detail, id: '', name: `${item.name} - 副本`, favorite: false, usageCount: 0 })
      else if (action === 'edit') setEditor(detail)
      else setPreview(detail)
    } catch { toast('读取详情失败，请刷新后重试', true) }
  }
  async function favorite(id) {
    try { await promptApi('favorite', { id }); await refresh() }
    catch { toast('未能更新收藏，请重试', true) }
  }
  function finish() {
    setEditor(null); setPreview(null)
    if (initial) onClose()
    else void refresh()
  }
  const query = search.trim().toLowerCase()
  const filtered = items.filter(p => (!category || p.category === category) && (!favorites || p.favorite) &&
    [p.name, p.content, p.category, ...p.tags].some(value => value.toLowerCase().includes(query)))
  filtered.sort((a,b) => sort === 'used' ? b.usageCount - a.usageCount : b.updatedAt.localeCompare(a.updatedAt))
  const list = <>
    {onStudio && <header><h2>提示词库</h2><small>共 {items.length} 条</small></header>}
    <div className="ws-pl-row">
      <input type="search" aria-label="搜索提示词" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索名称、正文或标签" />
      <select aria-label="筛选分类" value={category} onChange={e => setCategory(e.target.value)}><option value="">全部分类</option>{categories.map(c => <option key={c}>{c}</option>)}</select>
      <select aria-label="排序" value={sort} onChange={e => setSort(e.target.value)}><option value="new">最近更新</option><option value="used">最常使用</option></select>
      <button className={btn} aria-pressed={favorites} onClick={() => setFavorites(!favorites)}>{favorites ? '显示全部' : '仅看收藏'}</button>
      {!onPick && <button className={btn} onClick={() => setManage(true)}>管理分类</button>}
      <button className={`${btn} is-primary`} disabled={!library} onClick={() => setEditor({ category: category || '未分类', type: 'template' })}>新建提示词</button>
    </div>
    {error ? <p role="alert">{error}<button className={btn} onClick={refresh}>重试</button>{initial && <button className={btn} onClick={onClose}>关闭</button>}</p> : !library ? <p>正在读取提示词…</p> : !filtered.length ?
      <div className="ws-pl-empty"><strong>{items.length ? '没有符合条件的提示词' : '还没有提示词'}</strong>
        {items.length ? <button className={btn} onClick={() => { setFavorites(false); setCategory(''); setSearch('') }}>清除筛选</button> : <p>新建一条提示词，或在图室历史记录中将满意的图片和提示词一起存入。</p>}</div> :
      <div className="ws-pl-scroll ws-pl-grid">{filtered.map(p => <article key={p.id}>
        <button className="ws-pl-thumb" onClick={() => open(p)} aria-label={`预览 ${p.name}`}>{p.thumbDataUrl ? <img loading="lazy" src={p.thumbDataUrl} alt="" /> : <span>{p.content}</span>}</button>
        <div className="ws-pl-row"><strong title={p.name}>{p.name}</strong><button className={btn} aria-pressed={p.favorite} onClick={() => favorite(p.id)}>{p.favorite ? '已收藏' : '收藏'}</button></div>
        <small>{[p.category, types[p.type], ...p.tags].join(' · ')}</small>
        <div className="ws-pl-row"><button className={btn} onClick={() => open(p)}>{onPick ? '选择' : '预览'}</button>
          <button className={btn} onClick={() => open(p, 'edit')}>{!p.thumbDataUrl ? '编辑 / 生成示例图' : exampleStale(p) ? '编辑 · 图待更新' : '编辑'}</button>
          {!onPick && <button className={btn} onClick={() => open(p, 'copy')}>副本</button>}
        </div>
      </article>)}</div>}
  </>
  if (editor && library) return <PromptEditor initial={editor} categories={categories} onCategories={refresh} onClose={finish} onSaved={(_, close) => { if (close) finish(); else void refresh() }} />
  if (initial && !error) return <Overlay title="存入提示词库" onClose={onClose}><p>正在读取提示词与图片…</p></Overlay>
  if (preview) return <Preview item={preview} onEdit={() => setEditor(preview)} onStudio={onStudio} onPick={onPick} bindings={bindings} close={() => setPreview(null)} />
  if (onClose) return <Overlay title="提示词库" onClose={onClose}>{list}</Overlay>
  return <section className="ws-pl ws-pl-page">{list}{manage && <Overlay title="管理分类" onClose={() => setManage(false)}><Categories items={items} categories={categories} refresh={refresh} /></Overlay>}</section>
}

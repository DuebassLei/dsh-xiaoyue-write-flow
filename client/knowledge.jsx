import React from 'react'
import { apiUrl } from './runtime.js'
import { confirmAction, downloadBlob, postJson, request, toast } from './state.js'
import { Folder, FolderOpen, FolderPlus, FilePlus2, FileText, Download, ChevronDown, ChevronLeft, ChevronRight, Check, X, Trash2, Star, Pin, History, Command, Search, Tags } from 'lucide-react'
import { KnowledgeEditor } from './knowledge-editor.jsx'
import { sanitizeFileName } from './knowledge-markdown.js'
import { openPrintDocument } from './knowledge-export.js'

const MAX_IMPORT_BYTES = 100 * 1024 * 1024

let activeDirtyRef = null

export function confirmLeaveKnowledge() {
  if (!activeDirtyRef?.current) return Promise.resolve(true)
  return confirmAction('当前知识库文档有未保存的修改，确定离开？离开后这些修改会丢失。', {
    title: '离开知识库',
    confirmText: '离开',
    danger: true,
  })
}

function toDraft(source) {
  return {
    id: source.id,
    title: source.title ?? '',
    folder: source.folder ?? '',
    markdown: source.markdown ?? '',
    tags: Array.isArray(source.tags) ? source.tags : [],
    favorite: source.favorite === true,
    pinned: source.pinned === true,
    status: source.status ?? 'active',
    updatedAt: source.updatedAt ?? null,
    createdAt: source.createdAt ?? null,
  }
}

function buildTree(documents, folders) {
  const root = { path: '', folders: new Map(), docs: [] }
  function ensureFolder(path) {
    const parts = path.split('/').map(part => part.trim()).filter(Boolean)
    let node = root
    for (const part of parts) {
      if (!node.folders.has(part)) {
        node.folders.set(part, { path: node.path ? `${node.path}/${part}` : part, folders: new Map(), docs: [] })
      }
      node = node.folders.get(part)
    }
    return node
  }
  for (const path of folders) ensureFolder(path)
  for (const doc of documents) ensureFolder(doc.folder ?? '').docs.push(doc)
  return root
}

function Tree({ documents, folders, emptyText, query, selectedId, onSelect, onNew, onCreateFolder, disabled, collapsed: normal, setCollapsed: setNormal }) {
  const [filtered, setFiltered] = React.useState(new Set())
  React.useEffect(() => setFiltered(new Set()), [query])
  const [collapsed, setCollapsed] = query ? [filtered, setFiltered] : [normal, setNormal]
  const [path, setPath] = React.useState(null)
  const [pending, setPending] = React.useState(false)
  const input = React.useRef(null)
  const tree = React.useMemo(() => buildTree(documents, folders.filter(folder => folder.toLowerCase().includes(query))), [documents, folders, query])
  const startFolder = parent => {
    setPath(parent ? `${parent}/` : '')
    input.current?.focus()
  }
  const submit = async event => {
    event.preventDefault()
    if (pending || disabled || !path?.trim()) return
    setPending(true)
    try {
      await onCreateFolder(path.split('/').map(part => part.trim()).join('/'))
      setPath(null)
    } catch (error) {
      toast(error.message, true)
    } finally {
      setPending(false)
    }
  }

  const toggle = path => setCollapsed(prev => {
    const next = new Set(prev)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return next
  })

  const renderTree = (node, depth) => <>
    {[...node.folders.entries()].map(([name, folder]) => {
      const open = !collapsed.has(folder.path)
      const Icon = open ? FolderOpen : Folder
      return <div key={folder.path}>
        <div className="kb-branch">
        <button title={folder.path}
          type="button"
          className="ws-knowledge-folder-btn"
          style={{ paddingLeft: 10 + depth * 14 }}
          onClick={() => toggle(folder.path)}
          aria-expanded={open}
        >
          <span className="ws-knowledge-caret">{open ? '▾' : '▸'}</span>
          <Icon size={15} aria-hidden="true" />
          <span className="ws-knowledge-folder-name">{name}</span>
        </button>
        <button type="button" title="新建子目录" aria-label={`在${folder.path}下新建子目录`} disabled={disabled || pending} onClick={() => startFolder(folder.path)}><FolderPlus size={15} /></button>
        <button type="button" title="在此新建文档" aria-label={`在${folder.path}下新建文档`} disabled={disabled} onClick={() => onNew(folder.path)}><FilePlus2 size={15} /></button>
        </div>
        {open ? renderTree(folder, depth + 1) : null}
      </div>
    })}
    {node.docs.map(doc => <button
      type="button"
      key={doc.id}
      className={`ws-knowledge-doc-btn${doc.id === selectedId ? ' is-on' : ''}`}
      style={{ paddingLeft: 10 + depth * 14 }}
      title={doc.title}
      disabled={disabled}
      onClick={() => onSelect(doc.id)}
    >
      <FileText size={14} aria-hidden="true" />
      <span className="ws-knowledge-doc-name">{doc.title}</span>
    </button>)}
  </>

  return <aside className="ws-knowledge-tree">
    <div className="ws-knowledge-tree-head">
      <span>文档目录</span>
      <button type="button" className="kb-add-folder" title="新建目录" aria-label="新建目录" disabled={disabled || pending} onClick={() => startFolder('')}><FolderPlus size={17} /></button>
      <button type="button" className="ws-btn ws-knowledge-mini-btn" disabled={disabled} onClick={() => onNew()}>新建</button>
    </div>
    {path !== null && <form className="kb-folder-form" onSubmit={submit}>
      <input ref={input} autoFocus aria-label="新目录路径" placeholder="目录名或多级路径" value={path} disabled={disabled || pending} onChange={event => setPath(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setPath(null) }} />
      <button type="submit" aria-label="确认创建目录" disabled={disabled || pending || !path.trim()}><Check size={16} /></button>
      <button type="button" aria-label="取消创建目录" disabled={pending} onClick={() => setPath(null)}><X size={16} /></button>
    </form>}
    <div className="ws-knowledge-tree-list">
      {tree.folders.size || documents.length ? renderTree(tree, 0) : <p className="ws-muted ws-knowledge-tree-empty">{emptyText}</p>}
    </div>
  </aside>
}

export function KnowledgeView() {
  const [documents, setDocuments] = React.useState([])
  const [selectedId, setSelectedId] = React.useState(null)
  const [draft, setDraft] = React.useState(null)
  const [baseline, setBaseline] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [searchResults, setSearchResults] = React.useState(null)
  const [folders, setFolders] = React.useState([])
  const [treeOpen, setTreeOpen] = React.useState(true)
  const [commandOpen, setCommandOpen] = React.useState(false)
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [history, setHistory] = React.useState([])
  const [historyLoading, setHistoryLoading] = React.useState(false)
  const searchTimer = React.useRef(null)
  const saveTimer = React.useRef(null)
  const saveInFlight = React.useRef(false)
  const [collapsed, setCollapsed] = React.useState(new Set())
  const reveal = path => {
    setQuery('')
    setCollapsed(prev => new Set([...prev].filter(item => item !== path && !path.startsWith(`${item}/`))))
  }
  const listSeq = React.useRef(0)
  const folderRevision = React.useRef(0)
  const createFolder = async path => {
    const revision = folderRevision.current
    const result = await postJson('knowledge/folder', { path })
    if (revision !== folderRevision.current) return
    folderRevision.current += 1
    setFolders(result.folders)
    reveal(path)
    toast('目录已创建')
  }
  const [busy, setBusy] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [importing, setImporting] = React.useState(false)
  const [mode, setMode] = React.useState('edit')
  const seqRef = React.useRef(0)
  const fileRef = React.useRef(null)
  const [exportOpen, setExportOpen] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const exportRef = React.useRef(null)

  React.useEffect(() => {
    if (!exportOpen) return
    const onPointerDown = event => {
      if (exportRef.current?.contains(event.target)) return
      setExportOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape') setExportOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [exportOpen])

  const exportDocument = async format => {
    if (!draft || exporting) return
    setExportOpen(false)
    const title = draft.title.trim() || '未命名文档'
    const markdown = draft.markdown ?? ''
    if (format === 'pdf') {
      const opened = await openPrintDocument({ title, markdown })
      if (opened) toast('已打开打印窗口，选择“另存为 PDF”即可保存')
      else toast('当前环境不支持打印导出', true)
      return
    }
    setExporting(true)
    try {
      if (format === 'md') {
        await downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), sanitizeFileName(title, 'md'))
        toast('已导出 Markdown')
        return
      }
      const res = await fetch(apiUrl('knowledge/export-document'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, markdown, format }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error || `导出失败（${res.status}）`)
      }
      await downloadBlob(await res.blob(), sanitizeFileName(title, format))
      toast(format === 'docx' ? '已导出 Word 文档' : '已导出')
    } catch (error) {
      toast(error.message, true)
    } finally {
      setExporting(false)
    }
  }

  const dirty = Boolean(draft) && (
    !baseline
    || draft.title !== baseline.title
    || draft.folder !== baseline.folder
    || draft.markdown !== baseline.markdown
  )
  const dirtyRef = React.useRef(false)
  dirtyRef.current = dirty

  React.useEffect(() => {
    activeDirtyRef = dirtyRef
    const onBeforeUnload = event => {
      if (!dirtyRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      if (activeDirtyRef === dirtyRef) activeDirtyRef = null
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  const refreshDocuments = React.useCallback(async (search = '') => {
    const seq = ++listSeq.current
    const revision = folderRevision.current
    const result = await request(`knowledge${search ? `?${new URLSearchParams({ q: search })}` : ''}`)
    if (seq !== listSeq.current) return null
    const list = result.documents ?? []
    setDocuments(list)
    if (revision === folderRevision.current) setFolders(result.folders ?? [])
    if (search) setSearchResults(list)
    return list
  }, [])

  const confirmDiscard = React.useCallback(() => {
    if (!dirtyRef.current) return Promise.resolve(true)
    return confirmAction('当前文档有未保存的修改，继续操作将丢失这些修改。', {
      title: '放弃未保存修改',
      confirmText: '继续',
      danger: true,
    })
  }, [])

  const openDocument = React.useCallback(async (id, { skipDirtyCheck = false } = {}) => {
    if (!id) {
      seqRef.current += 1
      setSelectedId(null)
      setDraft(null)
      setBaseline(null)
      setBusy(false)
      return
    }
    if (!skipDirtyCheck && !(await confirmDiscard())) return
    const seq = ++seqRef.current
    setSelectedId(id)
    setDraft(null)
    setBaseline(null)
    setBusy(true)
    try {
      const result = await request(`knowledge/document?${new URLSearchParams({ id })}`)
      if (seq !== seqRef.current) return
      const doc = toDraft(result.document)
      setDraft(doc)
      setBaseline(doc)
    } catch (error) {
      if (seq === seqRef.current) {
        toast(error.message, true)
        setSelectedId(null)
        setDraft(null)
        setBaseline(null)
        setDocuments(list => list.filter(item => item.id !== id))
      }
    } finally {
      if (seq === seqRef.current) setBusy(false)
    }
  }, [confirmDiscard])

  React.useEffect(() => {
    let cancelled = false
    const seq = seqRef.current
    refreshDocuments()
      .then(list => {
        if (!cancelled && seqRef.current === seq && list?.[0]) {
          return openDocument(list[0].id, { skipDirtyCheck: true })
        }
      })
      .catch(error => { if (!cancelled) toast(error.message, true) })
      .finally(() => { if (!cancelled && seqRef.current === seq) setBusy(false) })
    return () => { cancelled = true }
  }, [refreshDocuments, openDocument])

  React.useEffect(() => {
    const keyword = query.trim()
    clearTimeout(searchTimer.current)
    if (!keyword) {
      setSearchResults(null)
      return undefined
    }
    searchTimer.current = setTimeout(() => {
      refreshDocuments(keyword).catch(error => toast(error.message, true))
    }, 260)
    return () => clearTimeout(searchTimer.current)
  }, [query, refreshDocuments])

  const visibleDocuments = React.useMemo(() => {
    if (searchResults) return searchResults
    const keyword = query.trim().toLowerCase()
    if (!keyword) return documents
    return documents.filter(item => item.title.toLowerCase().includes(keyword) || (item.folder ?? '').toLowerCase().includes(keyword))
  }, [documents, query, searchResults])

  const emptyText = documents.length || folders.length
    ? '没有匹配的文档'
    : (busy ? '正在读取…' : '还没有文档')

  const selectDocument = id => {
    if (id === selectedId) return
    void openDocument(id)
  }

  const create = async (folder = '') => {
    if (importing) return
    if (!(await confirmDiscard())) return
    seqRef.current += 1
    setSelectedId(null)
    reveal(folder)
    setDraft({ title: '未命名文档', folder, markdown: '# 未命名文档\n\n' })
    setBaseline(null)
    setBusy(false)
    setMode('edit')
  }

  const save = async () => {
    if (saving || importing || busy || !draft) return
    const title = draft.title.trim()
    if (!title) {
      toast('文档标题不能为空', true)
      return
    }
    if (draft.markdown.length > 2_000_000 || title.length > 200 || draft.folder.trim().length > 120) {
      toast('标题最多 200 字符，目录最多 120 字符，正文最多 200 万字符。请缩短后保存。', true)
      return
    }
    const seq = seqRef.current
    setSaving(true)
    try {
      const payload = { title, folder: (draft.folder ?? '').trim(), markdown: draft.markdown ?? '' }
      if (draft.id) payload.id = draft.id
      const result = await postJson('knowledge/save', payload)
      const doc = toDraft(result.document)
      if (seq === seqRef.current) {
        if (!draft.id || doc.folder !== baseline?.folder) reveal(doc.folder)
        setSelectedId(doc.id)
        setBaseline(doc)
        setDraft(prev => {
          if (!prev) return doc
          const unchanged = prev.title.trim() === doc.title
            && (prev.folder ?? '').trim() === doc.folder
            && (prev.markdown ?? '') === doc.markdown
          return unchanged ? doc : { ...prev, id: doc.id }
        })
      }
      try { await refreshDocuments() } catch {
        // 保存已成功，列表刷新失败不影响当前编辑区
      }
    } catch (error) {
      toast(error.message, true)
    } finally {
      setSaving(false)
    }
  }

  React.useEffect(() => {
    clearTimeout(saveTimer.current)
    if (!dirty || !draft?.id || importing || busy) return undefined
    saveTimer.current = setTimeout(() => { void save() }, 900)
    return () => clearTimeout(saveTimer.current)
  }, [draft, dirty, importing, busy])

  const runAiAction = React.useCallback(async (action, text) => {
    let instruction = ''
    if (action === 'edit') {
      const value = window.prompt('告诉 AI 你希望如何编辑这段文字（可留空）：', '')
      if (value === null) return ''
      instruction = value
    }
    const res = await fetch(apiUrl('knowledge/ai'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, text, instruction }),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new Error(body?.error || `AI 操作失败（${res.status}）`)
    return body.output
  }, [])

  const updateMetadata = async patch => {
    if (!draft?.id || saving || importing) return
    try {
      const result = await postJson('knowledge/metadata', { id: draft.id, ...patch })
      const metadata = { tags: result.document.tags ?? [], favorite: result.document.favorite === true, pinned: result.document.pinned === true, status: result.document.status ?? 'active', lastOpenedAt: result.document.lastOpenedAt ?? null }
      setDraft(current => current ? { ...current, ...metadata } : current)
      setDocuments(list => list.map(item => item.id === draft.id ? { ...item, ...result.document } : item))
    } catch (error) { toast(error.message, true) }
  }

  const restoreHistory = async item => {
    if (!draft?.id || saving || importing) return
    const accepted = await confirmAction('恢复后会覆盖当前正文，确认恢复这个版本？', { title: '恢复版本', confirmText: '恢复', danger: true })
    if (!accepted) return
    try {
      const result = await postJson('knowledge/version/restore', { id: draft.id, versionId: item.versionId })
      const restored = toDraft(result.document)
      setDraft(restored)
      setBaseline(restored)
      setHistoryOpen(false)
      await refreshDocuments()
      toast('版本已恢复')
    } catch (error) { toast(error.message, true) }
  }

  const loadHistory = async () => {
    if (!draft?.id) return
    setHistoryOpen(true)
    setHistoryLoading(true)
    try {
      const result = await request(`knowledge/versions?${new URLSearchParams({ id: draft.id })}`)
      setHistory(result.versions ?? [])
    } catch (error) {
      setHistory([])
      toast(`版本历史暂不可用：${error.message}`, true)
    } finally { setHistoryLoading(false) }
  }

  const remove = async () => {
    if (!draft?.id || saving || importing) return
    const targetId = draft.id
    const accepted = await confirmAction('删除后无法恢复，确认删除这篇文档？', {
      title: '删除文档',
      confirmText: '删除',
      danger: true,
    })
    if (!accepted) return
    const seq = seqRef.current
    try {
      await postJson('knowledge/delete', { id: targetId })
      const list = await refreshDocuments()
      if (list && seq === seqRef.current) {
        seqRef.current += 1
        setDraft(null)
        setBaseline(null)
        setSelectedId(null)
        if (list[0]) await openDocument(list[0].id, { skipDirtyCheck: true })
      }
      toast('文档已删除')
    } catch (error) {
      toast(error.message, true)
    }
  }

  const exportZip = async () => {
    if (importing || busy) return
    const accepted = await confirmAction('将把当前知识库的全部文档与图片打包下载，确认导出？', {
      title: '导出知识库',
      confirmText: '导出',
    })
    if (!accepted) return
    try {
      const res = await fetch(apiUrl('knowledge/export'))
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error || '知识库导出失败')
      }
      await downloadBlob(await res.blob(), 'knowledge-base.zip')
    } catch (error) {
      toast(error.message, true)
    }
  }

  const importText = async event => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length || importing) return
    const accepted = await confirmAction(`将导入 ${files.length} 个文本文件并新建文档，确认继续？`, { title: '导入文本', confirmText: '导入' })
    if (!accepted) return
    setImporting(true)
    try {
      for (const file of files) {
        if (file.size > 2_000_000) throw new Error(`${file.name} 超过 2MB，无法导入`)
        await postJson('knowledge/import-file', { filename: file.name, content: await file.text() })
      }
      const list = await refreshDocuments()
      if (list?.[0]) await openDocument(list[0].id, { skipDirtyCheck: true })
      toast(`已导入 ${files.length} 个文本文件`)
    } catch (error) { toast(error.message, true) }
    finally { setImporting(false) }
  }

  const importZip = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || importing) return
    if (file.size > MAX_IMPORT_BYTES) {
      toast('知识库备份不能超过 100MB', true)
      return
    }
    const accepted = await confirmAction('导入知识库备份会替换当前知识库的全部文档，确认继续？', {
      title: '导入知识库',
      confirmText: '导入',
      danger: true,
    })
    if (!accepted) return
    setImporting(true)
    setBusy(true)
    try {
      const res = await fetch(apiUrl('knowledge/import'), {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: file,
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error || `导入失败（${res.status}）`)
      folderRevision.current += 1
      listSeq.current += 1
      const list = body?.documents ?? []
      setDocuments(list)
      setFolders(body.folders ?? [])
      setCollapsed(new Set())
      setQuery('')
      if (list[0]) await openDocument(list[0].id, { skipDirtyCheck: true })
      else {
        seqRef.current += 1
        setSelectedId(null)
        setDraft(null)
        setBaseline(null)
      }
      toast('知识库已导入')
    } catch (error) {
      toast(error.message, true)
    } finally {
      setImporting(false)
      setBusy(false)
    }
  }

  return <div className="ws-page ws-knowledge-page">
    <header className="ws-knowledge-head">
      <div>
        <h1 className="ws-page-title">知识库</h1>
        <p className="ws-muted">本地独立存储 · 不关联稿件、排版与发布</p>
      </div>
      <div className="ws-knowledge-actions">
        <label className="kb-search"><Search size={15} aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题、正文、标签" aria-label="搜索知识库" disabled={importing} /></label>
        <button type="button" className="ws-btn" onClick={() => setCommandOpen(true)} title="命令面板"><Command size={15} />命令</button>
        <button type="button" className="ws-btn" disabled={importing || busy} onClick={exportZip}>导出知识库</button>
        <button type="button" className="ws-btn" disabled={importing} onClick={() => fileRef.current?.click()}>{importing ? '导入中…' : '导入知识库'}</button>
        <input ref={fileRef} hidden type="file" accept=".zip,application/zip,.md,.txt,text/markdown,text/plain" multiple disabled={importing} onChange={event => event.target.files?.[0]?.name?.match(/\.zip$/i) ? importZip(event) : importText(event)} />
      </div>
    </header>
    <div className={`ws-knowledge-layout${treeOpen ? '' : ' is-tree-collapsed'}`}>
      {treeOpen ? <Tree
        documents={visibleDocuments}
        emptyText={emptyText}
        query={query.trim().toLowerCase()}
        folders={folders}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        onCreateFolder={createFolder}
        selectedId={selectedId}
        onSelect={selectDocument}
        onNew={create}
        disabled={importing}
      /> : null}
      <button type="button" className="kb-tree-toggle" aria-expanded={treeOpen} aria-label={treeOpen ? '收起文档目录' : '展开文档目录'} title={treeOpen ? '收起文档目录' : '展开文档目录'} onClick={() => setTreeOpen(open => !open)}>
        {treeOpen ? <ChevronLeft size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
      </button>
      <main className="ws-knowledge-editor" onKeyDownCapture={event => {
        if (!draft || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
        const key = event.key.toLowerCase()
        if (key !== 's' && key !== 'enter') return
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat || importing) return
        if (key === 's') void save()
        else {
          event.currentTarget.querySelector('.ws-knowledge-mode-btn:not(.is-on)').focus()
          setMode(mode === 'edit' ? 'preview' : 'edit')
        }
      }}>
        {!draft ? <div className="ws-knowledge-empty">
          <span className="ws-knowledge-empty-icon" aria-hidden="true"><FileText size={30} strokeWidth={1.5} /></span>
          <p className="ws-muted">{busy ? (importing ? '正在导入知识库…' : '正在读取知识库…') : '从左侧选择文档，或新建一篇开始写作。'}</p>
          <button type="button" className="ws-btn is-primary" disabled={busy || importing} onClick={() => create()}>新建文档</button>
        </div> : <>
          <div className="ws-knowledge-editor-head">
            <label className="kb-folder"><Folder size={15} aria-hidden="true" />
              <input value={draft.folder ?? ''} maxLength={120} onChange={event => setDraft({ ...draft, folder: event.target.value })} placeholder="目录，如 素材/选题" aria-label="目录" disabled={importing} />
            </label>
            <span className={`ws-knowledge-dirty${saving ? ' is-saving' : dirty ? ' is-dirty' : ' is-saved'}`} role="status">{saving ? '保存中' : dirty ? '未保存' : '已保存'}</span>
            <div className="kb-meta-actions">
              <button type="button" className={`kb-icon-btn${draft.favorite ? ' is-on' : ''}`} title="收藏" onClick={() => void updateMetadata({ favorite: !draft.favorite })}><Star size={15} fill={draft.favorite ? 'currentColor' : 'none'} /></button>
              <button type="button" className={`kb-icon-btn${draft.pinned ? ' is-on' : ''}`} title="置顶" onClick={() => void updateMetadata({ pinned: !draft.pinned })}><Pin size={15} /></button>
              <select value={draft.status} onChange={event => void updateMetadata({ status: event.target.value })} aria-label="文档状态"><option value="active">进行中</option><option value="draft">草稿</option><option value="archived">已归档</option></select>
              <label className="kb-tags"><Tags size={14} /><input value={(draft.tags ?? []).join(', ')} placeholder="标签" onChange={event => setDraft({ ...draft, tags: event.target.value.split(',').map(tag => tag.trim()).filter(Boolean) })} onBlur={event => void updateMetadata({ tags: event.target.value.split(',').map(tag => tag.trim()).filter(Boolean) })} /></label>
            </div>
            <div className="ws-knowledge-mode" role="group" aria-label="编辑、预览或分栏">
              <button type="button" className={`ws-knowledge-mode-btn${mode === 'edit' ? ' is-on' : ''}`} aria-pressed={mode === 'edit'} disabled={importing} onClick={() => setMode('edit')}>编辑</button>
              <button type="button" className={`ws-knowledge-mode-btn${mode === 'split' ? ' is-on' : ''}`} aria-pressed={mode === 'split'} disabled={importing} onClick={() => setMode('split')}>分栏</button>
              <button type="button" className={`ws-knowledge-mode-btn${mode === 'preview' ? ' is-on' : ''}`} aria-pressed={mode === 'preview'} disabled={importing} onClick={() => setMode('preview')}>预览</button>
            </div>
            <button type="button" className="ws-btn" title="版本历史" onClick={() => void loadHistory()}><History size={15} /></button>
            <div className="kb-export" ref={exportRef}>
              <button type="button" className="ws-btn kb-export-btn" title="导出当前文档" aria-haspopup="menu" aria-expanded={exportOpen}
                disabled={exporting || importing} onClick={() => setExportOpen(open => !open)}>
                <Download size={15} aria-hidden="true" />
                <span>{exporting ? '导出中…' : '导出'}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {exportOpen && <div className="kb-export-menu" role="menu" aria-label="导出格式">
                <button type="button" role="menuitem" disabled={importing} onClick={() => void exportDocument('md')}>Markdown（.md）</button>
                <button type="button" role="menuitem" disabled={importing} onClick={() => void exportDocument('docx')}>Word（.docx）</button>
                <button type="button" role="menuitem" disabled={importing} onClick={() => void exportDocument('pdf')}>PDF（浏览器打印另存）</button>
              </div>}
            </div>
            <button type="button" className="ws-btn is-danger" title="删除文档" aria-label="删除" disabled={!draft.id || saving || busy || importing} onClick={remove}><Trash2 size={16} /></button>
            <button type="button" className="ws-btn is-primary" title="保存（Ctrl / ⌘ + S）" disabled={saving || busy || importing} onClick={save}>{saving ? '保存中…' : '保存'}</button>
          </div>
          <input className="kb-title" value={draft.title} maxLength={200} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="文档标题" aria-label="文档标题" disabled={importing} />
          <KnowledgeEditor key={seqRef.current} source={draft.markdown} preview={mode === 'preview'} split={mode === 'split'} disabled={importing}
            onChange={markdown => setDraft(current => ({ ...current, markdown }))} onAiAction={runAiAction} />
          {historyOpen && <div className="kb-history-panel"><div className="kb-history-head"><strong>版本历史</strong><button type="button" onClick={() => setHistoryOpen(false)}>关闭</button></div>{historyLoading ? <p>正在读取版本…</p> : history.length ? history.map(item => <div className="kb-history-row" key={item.versionId}><span>{new Date(item.savedAt).toLocaleString()}</span><span>{item.title}</span><button type="button" onClick={() => void restoreHistory(item)}>恢复</button></div>) : <p>暂无版本历史</p>}</div>}
          {commandOpen && <div className="kb-command-panel" role="dialog" aria-label="命令面板"><button type="button" onClick={() => { setCommandOpen(false); setMode('edit') }}>编辑模式</button><button type="button" onClick={() => { setCommandOpen(false); setMode('split') }}>分栏模式</button><button type="button" onClick={() => { setCommandOpen(false); setMode('preview') }}>预览模式</button><button type="button" onClick={() => setCommandOpen(false)}>关闭（Esc）</button></div>}
        </>}
      </main>
    </div>
  </div>
}

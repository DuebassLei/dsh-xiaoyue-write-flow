                                                                                                                                                                                                                                                          import React from 'react'
import { applyModelSelectionToList, buildModelCatalog, parseModelDisplay, stepActiveKey } from './model-dialog-model.js'
import { scrollBehavior, useDialogClose, useSlidingIndicator } from './motion.jsx'
import { listLlmCompatModels, loadModels, saveSettings, setState, useStudio } from './state.js'

export function DialogIcon({ name, size = 15 }) {
  const paths = {
    close: 'M4 4l8 8M12 4l-8 8',
    search: 'M7 2.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM10.4 10.4L13.5 13.5',
    check: 'M3.2 8.2l3 3.1L12.8 4.8',
    grid: 'M2.5 2.5h4.2v4.2H2.5zM9.3 2.5h4.2v4.2H9.3zM2.5 9.3h4.2v4.2H2.5zM9.3 9.3h4.2v4.2H9.3z',
    sync: 'M12.8 6.2A5.2 5.2 0 004 4.7M3.2 9.8A5.2 5.2 0 0012 11.3M11.6 3.2l1.4 3-3 .5M4.4 12.8l-1.4-3 3-.5',
    alert: 'M8 2.4l6 10.8H2L8 2.4zM8 6.5v3M8 11.3h.01',
    refresh: 'M13 8a5 5 0 11-1.3-3.4M13 2.8v2.7h-2.7',
    chat: 'M3 3.5h10v7H7.2L4.5 13v-2.5H3z',
    terminal: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5',
    copy: 'M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2',
    lock: 'M4.5 7.5h7v5.5h-7zM6 7.5V5.5a2 2 0 014 0v2',
    link: 'M6.8 9.2l2.4-2.4M7.6 4.6l1-1a2.6 2.6 0 013.7 3.7l-1 1M8.4 11.4l-1 1a2.6 2.6 0 01-3.7-3.7l1-1',
    doc: 'M4 2h5.5L12.5 5v9H4zM6.5 8h4M6.5 10.5h4',
    user: 'M8 8.2a2.8 2.8 0 100-5.6 2.8 2.8 0 000 5.6zM3.2 13.5a4.8 4.8 0 019.6 0',
    spark: 'M7 2l1.3 3.7L12 7l-3.7 1.3L7 12l-1.3-3.7L2 7l3.7-1.3zM12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z',
    upload: 'M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10',
    scan: 'M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M5 8h6',
    key: 'M5.5 5a3 3 0 100 6 3 3 0 000-6zM8.5 8h5.5M11.5 8v2.2M14 8v2.2',
    info: 'M8 14a6 6 0 100-12 6 6 0 000 12zM8 7.5v3.5M8 5.2h.01',
    globe: 'M8 14a6 6 0 100-12 6 6 0 000 12zM2.2 8h11.6M8 2a9 9 0 010 12M8 2a9 9 0 000 12',
    eye: 'M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4zM8 9.8a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z',
    eyeOff: 'M2.2 2.2l11.6 11.6M6.5 4.2A6.6 6.6 0 018 4c3.9 0 6.2 4 6.2 4a10.8 10.8 0 01-2.1 2.5M4.2 5.4A10.7 10.7 0 001.8 8s2.3 4 6.2 4c.9 0 1.7-.2 2.4-.5',
    arrowUpRight: 'M5 11L11 5M6 5h5v5',
    undo: 'M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8',
    shield: 'M8 2l5 2v4c0 3.2-2.2 5.3-5 6-2.8-.7-5-2.8-5-6V4l5-2zM5.8 8.2l1.6 1.6 3-3.2',
    plus: 'M8 3v10M3 8h10',
  }
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}

export function RadioMark({ selected, saving }) {
  return (
    <span className={`ws-md-radio${selected ? ' is-on' : ''}${saving ? ' is-saving' : ''}`} aria-hidden="true">
      {saving ? <span className="ws-md-spinner" /> : selected ? <DialogIcon name="check" size={10} /> : null}
    </span>
  )
}

// 自定义接入：桌面端/独立运行时的文本模型配置面板。地址 + API Key + 模型名存进设置，
// 保存后立即热生效并重新拉取模型列表；「获取模型」用 /models 协议探一次连通性。
function CustomLlmPanel({ settings, onRefresh }) {
  const publicProfiles = Array.isArray(settings?.llmProfiles) ? settings.llmProfiles : []
  const [profiles, setProfiles] = React.useState(publicProfiles)
  const [activeId, setActiveId] = React.useState(settings?.llmActiveId ?? '')
  const [editingId, setEditingId] = React.useState(publicProfiles[0]?.id ?? '')
  const [name, setName] = React.useState('')
  const [baseUrl, setBaseUrl] = React.useState('')
  const [apiKey, setApiKey] = React.useState('')
  const [model, setModel] = React.useState('')
  const [probing, setProbing] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [probeNote, setProbeNote] = React.useState(null)
  const [models, setModels] = React.useState([])
  const [showKey, setShowKey] = React.useState(false)
  const busy = probing || saving
  const current = profiles.find(item => item.id === editingId)

  const loadProfile = profile => {
    setEditingId(profile?.id ?? '')
    setName(profile?.name ?? '')
    setBaseUrl(profile?.baseUrl ?? '')
    setApiKey('')
    setModel(profile?.model ?? '')
    setProbeNote(null); setModels([]); setShowKey(false)
  }
  React.useEffect(() => {
    setProfiles(publicProfiles)
    setActiveId(settings?.llmActiveId ?? '')
    if (publicProfiles.length && !publicProfiles.some(item => item.id === editingId)) loadProfile(publicProfiles[0])
  }, [settings?.llmProfiles, settings?.llmActiveId])
  React.useEffect(() => {
    if (!current && profiles.length) loadProfile(profiles[0])
  }, [profiles])

  const makeProfile = () => ({
    id: editingId || `llm-${Date.now()}`,
    name: name.trim() || '模型配置',
    baseUrl: baseUrl.trim(),
    model: model.trim(),
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
  })
  const save = async ({ activate = false } = {}) => {
    if (busy) return
    const item = makeProfile()
    const next = profiles.some(profile => profile.id === item.id)
      ? profiles.map(profile => profile.id === item.id ? { ...profile, ...item } : profile)
      : [...profiles, item]
    setSaving(true)
    const ok = await saveSettings({ llmProfiles: next, llmActiveId: activate ? item.id : activeId })
    setSaving(false)
    if (ok) {
      setApiKey(''); setShowKey(false); setProbeNote(null)
      setProfiles(next); if (activate) setActiveId(item.id)
      if (onRefresh) onRefresh()
    }
  }
  const add = () => {
    const id = `llm-${Date.now()}`
    const item = { id, name: '新模型配置', baseUrl: '', model: '', keySet: false }
    setProfiles(prev => [...prev, item]); loadProfile(item)
  }
  const remove = async profile => {
    if (busy || !profile) return
    const next = profiles.filter(item => item.id !== profile.id)
    const nextActive = profile.id === activeId ? (next[0]?.id ?? '') : activeId
    setSaving(true)
    const ok = await saveSettings({ llmProfiles: next, llmActiveId: nextActive })
    setSaving(false)
    if (ok) { setProfiles(next); setActiveId(nextActive); loadProfile(next[0] ?? {}); if (onRefresh) onRefresh() }
  }
  const probe = async () => {
    if (busy) return
    setProbing(true); setProbeNote(null); setModels([])
    const patch = { profileId: editingId }
    if (baseUrl.trim()) patch.llmBaseUrl = baseUrl.trim()
    if (apiKey.trim()) patch.llmApiKey = apiKey.trim()
    const result = await listLlmCompatModels(patch)
    setProbing(false)
    if (result?.error) return setProbeNote({ kind: 'bad', text: result.error })
    if (result?.unsupported) return setProbeNote({ kind: 'ok', text: '接口连通，但不提供模型列表，请手动填写模型名。' })
    const found = Array.isArray(result?.models) ? result.models : []
    if (!found.length) return setProbeNote({ kind: 'bad', text: '接口连通，但没有返回任何模型。' })
    setModels(found); setProbeNote({ kind: 'ok', text: `接口连通，拉到 ${result.count ?? found.length} 个模型。` })
  }
  return <div className="ws-md-ledger">
    <section className="ws-md-sec" aria-label="自定义模型接入">
      <header className="ws-md-sec-head"><h3><span className="ws-md-sec-mark"><DialogIcon name="terminal" size={13} /></span><span>自定义接入</span></h3><span className="ws-md-sec-count">{profiles.length ? `${profiles.length} 套配置` : '未配置'}</span></header>
      <div className="ws-md-custom">
        <p className="ws-md-custom-note">每套配置绑定独立的接口地址、API Key 和模型名。保存配置不会自动切换，点击“设为默认”后立即生效。</p>
        <div className="ws-md-custom-profiles">
          <div className="ws-md-custom-profile-tabs" role="tablist" aria-label="模型配置">
            {profiles.map(profile => <button key={profile.id} type="button" role="tab" aria-selected={profile.id === editingId} className={`ws-md-custom-profile${profile.id === editingId ? ' is-on' : ''}`} disabled={busy} onClick={() => loadProfile(profile)}><span className="ws-md-custom-profile-name">{profile.name || '未命名配置'}</span>{profile.id === activeId ? <span className="ws-md-custom-profile-flag">当前生效</span> : null}</button>)}
          </div>
          <button type="button" className="ws-md-empty-btn" disabled={busy} onClick={add}><DialogIcon name="plus" size={13} /><span>新增配置</span></button>
        </div>
        <label className="ws-md-custom-field"><span>显示名称</span><input value={name} readOnly={busy} onChange={e => setName(e.target.value)} placeholder="例如：DeepSeek" /></label>
        <label className="ws-md-custom-field"><span>接口地址（Base URL）</span><input value={baseUrl} readOnly={busy} spellCheck={false} onChange={e => setBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" /></label>
        <label className="ws-md-custom-field"><span>API Key</span><span className="ws-md-custom-key"><input type={showKey ? 'text' : 'password'} value={apiKey} readOnly={busy} placeholder={current?.keySet ? '已设置（留空则保持不变）' : 'sk-…'} onChange={e => setApiKey(e.target.value)} /><button type="button" className="ws-md-custom-eye" onClick={() => setShowKey(v => !v)}><DialogIcon name={showKey ? 'eyeOff' : 'eye'} size={13} /></button></span></label>
        <label className="ws-md-custom-field"><span>模型名</span><input value={model} readOnly={busy} spellCheck={false} onChange={e => setModel(e.target.value)} placeholder="deepseek-chat" /></label>
        {probeNote ? <p className={`ws-md-custom-probe is-${probeNote.kind}`} role="status"><DialogIcon name={probeNote.kind === 'ok' ? 'check' : 'alert'} size={13} /><span>{probeNote.text}</span></p> : null}
        {models.length ? <div className="ws-md-custom-models">
          <div className="ws-md-custom-models-head"><span className="ws-md-custom-models-title"><DialogIcon name="grid" size={12} /><span>可选模型</span></span><span className="ws-md-custom-models-meta">{models.length} 款 · 点击选用</span></div>
          <div className="ws-md-custom-model-list" role="listbox" aria-label="可选模型">
            {models.map(id => {
              // 拆出名称末尾的 Preview / 128K / 日期等修饰，与官方清册的标签体系保持一致
              const parsed = parseModelDisplay({ id })
              const on = model === id
              return <button key={id} type="button" role="option" aria-selected={on} className={`ws-md-custom-model${on ? ' is-on' : ''}`} disabled={busy} onClick={() => setModel(id)}>
                <RadioMark selected={on} />
                <span className="ws-md-custom-model-main">
                  <span className="ws-md-custom-model-name">{parsed.title}</span>
                  {parsed.tags.map(tag => <span key={`${tag.kind}:${tag.text}`} className={`ws-md-tag is-${tag.kind}`}>{tag.text}</span>)}
                </span>
                <span className={`ws-md-state ${on ? 'is-on' : 'is-hover'}`}>{on ? '当前选用' : '选用'}</span>
              </button>
            })}
          </div>
          {/* 手动填写的模型名不在拉回的清单里时，在底部标注当前值，避免以为没生效 */}
          {model.trim() && !models.includes(model.trim()) ? <p className="ws-md-custom-models-note"><DialogIcon name="info" size={12} /><span>当前模型「{model.trim()}」不在该清单中，仍可保存使用</span></p> : null}
        </div> : null}
        <div className="ws-md-custom-acts"><button type="button" className="ws-md-empty-btn" disabled={busy || !editingId} onClick={() => void probe()}><DialogIcon name={probing ? 'sync' : 'scan'} size={13} /><span>{probing ? '正在探测…' : '获取模型'}</span></button><button type="button" className="ws-md-empty-btn" disabled={busy || !editingId} onClick={() => void remove(current)}><span>删除配置</span></button><button type="button" className="ws-md-custom-save" disabled={busy} onClick={() => void save()}><DialogIcon name="check" size={13} /><span>保存配置</span></button><button type="button" className="ws-md-custom-save" disabled={busy} onClick={() => void save({ activate: true })}><DialogIcon name="check" size={13} /><span>保存并设为默认</span></button></div>
      </div>
    </section>
  </div>
}

export function DshModelDialog({ initialSlot = 'default', headerExtra = null } = {}) {
  const studioData = useStudio(s => s.data)
  const appSettings = useStudio(s => s.settings)
  const [list, setList] = React.useState(null)
  const [slot, setSlot] = React.useState(initialSlot)
  const [scope, setScope] = React.useState('all')
  const [query, setQuery] = React.useState('')
  const [savingKey, setSavingKey] = React.useState(null)
  const [activeKey, setActiveKey] = React.useState(null)
  const [receipt, setReceipt] = React.useState(null)
  const [showCustom, setShowCustom] = React.useState(false)

  const dialogRef = React.useRef(null)
  const searchRef = React.useRef(null)
  const ledgerRef = React.useRef(null)
  const mountedRef = React.useRef(true)
  const reqIdRef = React.useRef(0)
  const receiptTimerRef = React.useRef(null)
  const busy = savingKey !== null

  const { closing, requestClose: close } = useDialogClose(() => setState({ dialog: null }))

  const customConfigured = Boolean(appSettings?.llmKeySet && appSettings?.llmBaseUrl)
  const openCustom = React.useCallback(() => {
    setShowCustom(true)
    setScope('all')
    setQuery('')
  }, [])

  const fetchList = React.useCallback(() => {
    const reqId = ++reqIdRef.current
    setList(null)
    loadModels()
      .then(data => {
        if (mountedRef.current && reqIdRef.current === reqId) setList(data)
      })
      .catch(err => {
        if (mountedRef.current && reqIdRef.current === reqId) {
          setList({ providers: [], default: null, current: null, slots: {}, error: err?.message || '读取模型列表失败' })
        }
      })
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    fetchList()
    return () => {
      mountedRef.current = false
      reqIdRef.current += 1
      clearTimeout(receiptTimerRef.current)
    }
  }, [fetchList])

  const catalog = React.useMemo(
    () => buildModelCatalog(list, {
      slot,
      scope,
      query,
      modelStatus: studioData ? { ok: studioData.modelOk, error: studioData.modelError } : null,
    }),
    [list, slot, scope, query, studioData?.modelOk, studioData?.modelError],
  )

  const showReceipt = React.useCallback(text => {
    clearTimeout(receiptTimerRef.current)
    setReceipt({ text, at: Date.now() })
    receiptTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setReceipt(null)
    }, 2800)
  }, [])

  // Keep activeKey synced to a valid visible selectable item
  React.useEffect(() => {
    const items = catalog.selectableItems
    if (!items.length) {
      setActiveKey(null)
      return
    }
    setActiveKey(prev => {
      if (prev && items.some(item => item.key === prev)) return prev
      const currentSelected = catalog.activeSummary?.key
      if (currentSelected && items.some(item => item.key === currentSelected)) return currentSelected
      return items[0].key
    })
  }, [catalog.selectableItems, catalog.activeSummary?.key])

  // Auto-focus search on desktop pointers and restore prior focus on unmount
  React.useEffect(() => {
    const previous = document.activeElement
    const isFinePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)')?.matches
    if (isFinePointer) {
      searchRef.current?.focus({ preventScroll: true })
    } else {
      dialogRef.current?.focus({ preventScroll: true })
    }
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  const pick = React.useCallback(async (provider, model, key, displayName = '') => {
    if (busy) return
    const targetSlot = catalog.activeSlot
    const slotLabel = catalog.activeSlotMeta.label
    setSavingKey(key)
    const patch = targetSlot === 'default'
      ? { model: { provider, model } }
      : { modelSlots: { [targetSlot]: { provider, model } } }
    const ok = await saveSettings(patch)
    if (!mountedRef.current) return
    setSavingKey(null)
    if (ok) {
      setList(prev => applyModelSelectionToList(prev, targetSlot, provider, model))
      if (!provider || !model) {
        showReceipt(
          targetSlot === 'default'
            ? '全局默认已恢复跟随 DeepSeek Harness'
            : `「${slotLabel}」已恢复继承全局默认`,
        )
      } else {
        showReceipt(
          targetSlot === 'default'
            ? `全局默认已切换为 ${displayName || model}`
            : `「${slotLabel}」已指定为 ${displayName || model}`,
        )
      }
    }
  }, [busy, catalog.activeSlot, catalog.activeSlotMeta.label, showReceipt])

  const scrollRowIntoView = React.useCallback((key, block = 'nearest') => {
    const root = ledgerRef.current
    if (!root || !key) return
    const target = [...root.querySelectorAll('[data-md-key]')].find(el => el.dataset.mdKey === key)
    target?.scrollIntoView({ block, behavior: scrollBehavior() })
  }, [])

  const handleQueryChange = event => {
    const next = event.target.value
    setQuery(next)
    if (next.trim() && scope !== 'all') {
      const preview = buildModelCatalog(list, { slot, scope, query: next })
      if (!preview.selectableItems.length && preview.globalMatchedModels > 0) {
        setScope('all')
      }
    }
  }

  const clearQuery = () => {
    setQuery('')
    searchRef.current?.focus({ preventScroll: true })
  }

  const selectScope = nextScope => {
    setScope(nextScope)
    if (nextScope !== 'all' && catalog.activeSummary?.provider === nextScope && catalog.activeSummary?.key) {
      requestAnimationFrame(() => scrollRowIntoView(catalog.activeSummary.key, 'nearest'))
    } else if (ledgerRef.current) {
      ledgerRef.current.scrollTo({ top: 0, behavior: 'auto' })
    }
  }

  const selectSlot = nextSlot => {
    setSlot(nextSlot)
    if (ledgerRef.current) {
      ledgerRef.current.scrollTo({ top: 0, behavior: 'auto' })
    }
  }

  const jumpToActive = () => {
    const key = catalog.activeSummary?.key
    if (!key) return
    if (query) setQuery('')
    // 默认卡片只在「全部模型」下渲染，筛选到同一提供方时也要切回全部
    const isDefaultCard = key === '__default__' || key === '__inherit__'
    if (scope !== 'all' && (isDefaultCard || scope !== catalog.activeSummary.provider)) {
      setScope('all')
    }
    setActiveKey(key)
    requestAnimationFrame(() => scrollRowIntoView(key, 'center'))
  }

  // Keyboard navigation, Escape handling, and focus trap
  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (query.trim()) {
          setQuery('')
          searchRef.current?.focus({ preventScroll: true })
        } else if (!busy) {
          close()
        }
        return
      }
      if (event.key === '/' && document.activeElement !== searchRef.current && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        searchRef.current?.focus({ preventScroll: true })
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (showCustom) return
        if (!catalog.selectableItems.length) return
        event.preventDefault()
        const delta = event.key === 'ArrowDown' ? 1 : -1
        const next = stepActiveKey(catalog.selectableItems, activeKey, delta)
        if (next) {
          setActiveKey(next)
          scrollRowIntoView(next, 'nearest')
        }
        return
      }
      if (event.key === 'Enter' && !busy) {
        const focused = document.activeElement
        const isSearchFocused = focused === searchRef.current
        const isContainerFocused = focused === dialogRef.current || focused === document.body
        if (!showCustom && (isSearchFocused || isContainerFocused) && activeKey) {
          const hit = catalog.selectableItems.find(item => item.key === activeKey)
          if (hit) {
            event.preventDefault()
            const matchedModel = catalog.sections.flatMap(s => s.models).find(m => m.key === hit.key)
            void pick(hit.provider, hit.model, hit.key, matchedModel?.title ?? hit.model)
          }
        }
        return
      }
      if (event.key === 'Tab') {
        const box = dialogRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('input:not(:disabled), button:not(:disabled)')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement)) {
          event.preventDefault()
          first.focus()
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
  }, [activeKey, busy, catalog.sections, catalog.selectableItems, close, pick, query, scrollRowIntoView, showCustom])

  const {
    containerRef: scenesRef,
    hasThumb: scenesHasThumb,
    thumbProps: scenesThumbProps,
  } = useSlidingIndicator(catalog.activeSlot, {
    selector: '[aria-selected="true"]',
  })

  const {
    containerRef: railRef,
    hasThumb: railHasThumb,
    thumbProps: railThumbProps,
  } = useSlidingIndicator(`${catalog.effectiveScope}:${catalog.railItems.length}`, {
    selector: '[aria-current="true"]',
  })

  const { activeSummary, activeSlot, activeSlotMeta, customSlotCount } = catalog
  const defaultOption = catalog.defaultOption
  const isRichLayout = !list || catalog.totalModels >= 8 || Boolean(list?.error)
  const hasProviders = Boolean(list && !list.error && catalog.totalProviders > 0)
  const isSlotOverridden = activeSummary.mode === 'pinned' || activeSummary.mode === 'missing'

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={event => { if (event.target === event.currentTarget && !busy) close() }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`ws-dialog ws-md-dialog${isRichLayout ? ' is-rich' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="AI 模型"
      >
        {/* 顶栏：衬线标题 + 实时路由状态 + 五槽位场景切换台 + 检索栏 */}
        <header className="ws-md-head">
          <div className="ws-md-head-row">
            <div className="ws-md-heading">
              <h2 className="ws-md-title">AI 模型</h2>
              {activeSummary.mode === 'loading' ? (
                <span className="ws-md-live is-muted">
                  <span className="ws-md-dot is-muted" aria-hidden="true" />
                  <span>正在读取…</span>
                </span>
              ) : activeSummary.mode === 'pinned' ? (
                <button
                  type="button"
                  className="ws-md-live is-clickable"
                  title="定位到当前选中的模型"
                  onClick={jumpToActive}
                >
                  <span className="ws-md-dot is-pinned" aria-hidden="true" />
                  <span className="ws-md-live-k">{activeSlot === 'default' ? '独立指定' : `${activeSlotMeta.shortLabel}已指定`}</span>
                  <b>{activeSummary.modelTitle}</b>
                  {activeSummary.providerLabel ? <em>{activeSummary.providerLabel}</em> : null}
                </button>
              ) : activeSummary.mode === 'missing' ? (
                <span className="ws-md-live is-warn">
                  <span className="ws-md-dot is-bad" aria-hidden="true" />
                  <span className="ws-md-live-k">模型已失效</span>
                  <b>{activeSummary.modelTitle}</b>
                </span>
              ) : activeSummary.mode === 'inherit' ? (
                <button
                  type="button"
                  className="ws-md-live is-clickable"
                  title="当前场景继承全局默认"
                  onClick={jumpToActive}
                >
                  <span className="ws-md-dot is-ok" aria-hidden="true" />
                  <span className="ws-md-live-k">继承全局</span>
                  {defaultOption.modelTitle ? <b>{defaultOption.modelTitle}</b> : null}
                </button>
              ) : (
                <button
                  type="button"
                  className="ws-md-live is-clickable"
                  title="定位到跟随默认设置"
                  onClick={jumpToActive}
                >
                  <span className={`ws-md-dot ${defaultOption.hasHostDefault ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
                  <span className="ws-md-live-k">跟随宿主默认</span>
                  {defaultOption.modelTitle ? <b>{defaultOption.modelTitle}</b> : null}
                </button>
              )}
              {activeSlot === 'default' && customSlotCount > 0 ? (
                <span className="ws-md-slot-tally">另定制 {customSlotCount} 个场景</span>
              ) : null}
            </div>

            <div className="ws-md-head-acts">
              {isSlotOverridden ? (
                <button
                  type="button"
                  className="ws-md-reset-btn"
                  disabled={busy}
                  onClick={() => void pick('', '', defaultOption.key)}
                >
                  <DialogIcon name="sync" size={13} />
                  <span>{activeSlot === 'default' ? '恢复跟随宿主' : '恢复继承全局'}</span>
                </button>
              ) : null}
              <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" disabled={busy} onClick={close}>
                <DialogIcon name="close" size={15} />
              </button>
            </div>
          </div>

          {headerExtra}

          {/* 5 槽位场景托盘：全局默认 + 写稿改稿 / 备稿轻任务 / 一稿多发 / 风格配图 */}
          <div
            ref={scenesRef}
            className={`ws-md-scenes ws-seg-host${scenesHasThumb ? ' has-thumb' : ''}`}
            role="tablist"
            aria-label="模型适用场景"
          >
            <span {...scenesThumbProps} className={`${scenesThumbProps.className} ws-md-scene-thumb`} />
            {catalog.slotTabs.map(tab => {
              const isActive = catalog.activeSlot === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={tab.summary}
                  className={`ws-md-scene${isActive ? ' is-on' : ''}${tab.id !== 'default' && tab.isOverridden ? ' is-custom' : ''}${tab.isMissing ? ' is-missing' : ''}`}
                  onClick={() => selectSlot(tab.id)}
                >
                  <span className="ws-md-scene-name">
                    <span>{tab.label}</span>
                    {tab.id !== 'default' && tab.isOverridden ? (
                      <i className={`ws-md-scene-dot${tab.isMissing ? ' is-bad' : ''}`} aria-label="已单独指定" />
                    ) : null}
                  </span>
                  <span className={`ws-md-scene-val is-${tab.statusTone}`}>{tab.statusText}</span>
                </button>
              )
            })}
          </div>

          {/* 检索栏：支持模型名、系列、渠道与「识图」多词过滤 */}
          {hasProviders ? (
            <div className="ws-md-search">
              <span className="ws-md-search-ico" aria-hidden="true"><DialogIcon name="search" size={14} /></span>
              <input
                ref={searchRef}
                type="text"
                value={query}
                readOnly={busy}
                spellCheck={false}
                autoComplete="off"
                placeholder={activeSlotMeta.recommendVision
                  ? '搜索模型、提供方，或输入「识图」筛选视觉模型…'
                  : '搜索模型、版本或提供方，如 deepseek、kimi、3.1 pro…'}
                aria-label="搜索模型或提供方"
                onChange={handleQueryChange}
              />
              {query ? (
                <div className="ws-md-search-meta">
                  <span className="ws-md-search-count">{catalog.matchedModels} 款</span>
                  <button type="button" className="ws-md-search-clear" aria-label="清空搜索" onClick={clearQuery}>
                    <DialogIcon name="close" size={12} />
                  </button>
                </div>
              ) : (
                <span className="ws-md-search-hint" aria-hidden="true">
                  <span>{catalog.totalModels} 款可用</span>
                </span>
              )}
            </div>
          ) : null}

          {/* 故障或失效诊断条 */}
          {catalog.callError ? (
            <div className="ws-md-alert" role="alert">
              <DialogIcon name="alert" size={14} />
              <span>上次调用失败：{catalog.callError}</span>
            </div>
          ) : null}
          {activeSummary.mode === 'missing' ? (
            <div className="ws-md-alert is-subtle" role="status">
              <DialogIcon name="alert" size={14} />
              <span>
                「{activeSlotMeta.label}」指定的「{activeSummary.modelTitle}」（{activeSummary.providerLabel}）已不在宿主可用列表中，建议恢复默认或改选下方模型。
              </span>
            </div>
          ) : null}
        </header>

        {/* 主体：左渠道索引栏 + 右模型清册；自定义接入面板优先于清单区 */}
        {!list ? (
          <div className="ws-md-body ws-md-skeleton" aria-busy="true" aria-label="正在读取可用模型">
            <div className="ws-md-rail">
              <span className="ws-md-skel-bar is-wide" />
              <span className="ws-md-skel-bar" />
              <span className="ws-md-skel-bar" />
              <span className="ws-md-skel-bar is-short" />
              <span className="ws-md-skel-bar" />
            </div>
            <div className="ws-md-ledger">
              <div className="ws-md-skel-card" />
              <span className="ws-md-skel-head" />
              <span className="ws-md-skel-row" />
              <span className="ws-md-skel-row" />
              <span className="ws-md-skel-row is-short" />
            </div>
          </div>
        ) : list.error ? (
          <div className="ws-md-empty">
            <span className="ws-md-empty-seal is-bad" aria-hidden="true"><DialogIcon name="alert" size={18} /></span>
            <h3>未能读取可用模型</h3>
            <p>{list.error}</p>
            <button type="button" className="ws-md-empty-btn" onClick={() => fetchList()}>
              <DialogIcon name="refresh" size={13} />
              <span>重新读取</span>
            </button>
          </div>
        ) : showCustom ? (
          <div className="ws-md-body">
            <nav
              ref={railRef}
              className={`ws-md-rail ws-seg-host${railHasThumb ? ' has-thumb' : ''}`}
              aria-label="模型提供方"
            >
              <span {...railThumbProps} className={`${railThumbProps.className} ws-md-rail-thumb`} />

              <button
                type="button"
                className="ws-md-rail-item is-all"
                aria-current={undefined}
                onClick={() => { setShowCustom(false); selectScope('all') }}
              >
                <span className="ws-md-seal is-grid" aria-hidden="true">
                  <DialogIcon name="grid" size={12} />
                </span>
                <span className="ws-md-rail-name">全部模型</span>
                <span className="ws-md-rail-count">{catalog.railItems[0]?.count ?? 0}</span>
              </button>

              <button
                type="button"
                className={`ws-md-rail-item is-custom-entry${customConfigured ? ' has-active' : ''}`}
                aria-current="true"
                title="接入 OpenAI 兼容协议的自定义模型服务"
                onClick={openCustom}
              >
                <span className="ws-md-seal is-active" aria-hidden="true">
                  <DialogIcon name="terminal" size={12} />
                </span>
                <span className="ws-md-rail-name">自定义接入</span>
                {customConfigured ? <span className="ws-md-rail-dot" aria-label="已配置" /> : null}
              </button>

              <div className="ws-md-rail-label">
                <span>接入提供方</span>
                <span>{catalog.totalProviders}</span>
              </div>

              {catalog.railItems.slice(1).map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`ws-md-rail-item${item.hasActive ? ' has-active' : ''}${catalog.hasQuery && item.count === 0 ? ' is-dim' : ''}`}
                  aria-current={undefined}
                  title={item.id !== item.label ? `${item.label} (${item.id})` : item.label}
                  onClick={() => { setShowCustom(false); selectScope(item.id) }}
                >
                  <span
                    className={`ws-md-seal${item.isSerifMonogram ? ' is-serif' : ''}${item.hasActive ? ' is-active' : ''}`}
                    aria-hidden="true"
                  >
                    {item.monogram}
                  </span>
                  <span className="ws-md-rail-name">{item.label}</span>
                  {item.hasActive ? <span className="ws-md-rail-dot" aria-label="包含当前模型" /> : null}
                  <span className="ws-md-rail-count">{item.count}</span>
                </button>
              ))}
            </nav>
            <CustomLlmPanel
              settings={appSettings}
              onRefresh={() => {
                setShowCustom(false)
                fetchList()
              }}
            />
          </div>
        ) : !catalog.totalProviders ? (
          <div className="ws-md-empty">
            <span className="ws-md-empty-seal" aria-hidden="true"><DialogIcon name="grid" size={17} /></span>
            <h3>尚未接入模型提供方</h3>
            <p>在 DeepSeek Harness 设置里配置模型提供方，或点左侧「自定义接入」填写 OpenAI 兼容接口。</p>
            <button type="button" className="ws-md-empty-btn" onClick={() => fetchList()}>
              <DialogIcon name="refresh" size={13} />
              <span>重新检测</span>
            </button>
          </div>
        ) : (
          <div className="ws-md-body">
            {/* 左侧提供方索引栏 */}
            <nav
              ref={railRef}
              className={`ws-md-rail ws-seg-host${railHasThumb ? ' has-thumb' : ''}`}
              aria-label="模型提供方"
            >
              <span {...railThumbProps} className={`${railThumbProps.className} ws-md-rail-thumb`} />

              <button
                type="button"
                className="ws-md-rail-item is-all"
                aria-current={catalog.effectiveScope === 'all' ? 'true' : undefined}
                onClick={() => selectScope('all')}
              >
                <span className="ws-md-seal is-grid" aria-hidden="true">
                  <DialogIcon name="grid" size={12} />
                </span>
                <span className="ws-md-rail-name">全部模型</span>
                <span className="ws-md-rail-count">{catalog.railItems[0]?.count ?? 0}</span>
              </button>

              <button
                type="button"
                className={`ws-md-rail-item is-custom-entry${customConfigured ? ' has-active' : ''}`}
                title="接入 OpenAI 兼容协议的自定义模型服务"
                onClick={openCustom}
              >
                <span className={`ws-md-seal${customConfigured ? ' is-active' : ''}`} aria-hidden="true">
                  <DialogIcon name="terminal" size={12} />
                </span>
                <span className="ws-md-rail-name">自定义接入</span>
                {customConfigured ? <span className="ws-md-rail-dot" aria-label="已配置" /> : null}
              </button>

              <div className="ws-md-rail-label">
                <span>接入提供方</span>
                <span>{catalog.totalProviders}</span>
              </div>

              {catalog.railItems.slice(1).map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`ws-md-rail-item${item.hasActive ? ' has-active' : ''}${catalog.hasQuery && item.count === 0 ? ' is-dim' : ''}`}
                  aria-current={catalog.effectiveScope === item.id ? 'true' : undefined}
                  title={item.id !== item.label ? `${item.label} (${item.id})` : item.label}
                  onClick={() => selectScope(item.id)}
                >
                  <span
                    className={`ws-md-seal${item.isSerifMonogram ? ' is-serif' : ''}${item.hasActive ? ' is-active' : ''}`}
                    aria-hidden="true"
                  >
                    {item.monogram}
                  </span>
                  <span className="ws-md-rail-name">{item.label}</span>
                  {item.hasActive ? <span className="ws-md-rail-dot" aria-label="包含当前模型" /> : null}
                  <span className="ws-md-rail-count">{item.count}</span>
                </button>
              ))}
            </nav>

            {/* 右侧模型清册 */}
            <div ref={ledgerRef} className="ws-md-ledger" role="listbox" aria-label={`${activeSlotMeta.label}可用模型列表`}>
              {catalog.showDefaultCard ? (
                <button
                  type="button"
                  role="option"
                  data-md-key={defaultOption.key}
                  disabled={busy}
                  aria-selected={defaultOption.isSelected}
                  className={`ws-md-default${defaultOption.isSelected ? ' is-on' : ''}${activeKey === defaultOption.key ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveKey(defaultOption.key)}
                  onClick={() => void pick('', '', defaultOption.key)}
                >
                  <RadioMark selected={defaultOption.isSelected} saving={savingKey === defaultOption.key} />
                  <span className="ws-md-default-body">
                    <span className="ws-md-default-head">
                      <strong>{defaultOption.title}</strong>
                      {defaultOption.hasHostDefault ? (
                        <span className="ws-md-default-pill">
                          {defaultOption.modelTitle}
                          {defaultOption.providerLabel ? <em>· {defaultOption.providerLabel}</em> : null}
                        </span>
                      ) : (
                        <span className="ws-md-default-pill is-empty">暂未指定</span>
                      )}
                    </span>
                    <small>{defaultOption.note}</small>
                  </span>
                  <span className={`ws-md-state ${defaultOption.isSelected ? 'is-on' : 'is-idle'}`}>
                    {defaultOption.isSelected ? '当前生效' : (defaultOption.isInherit ? '跟随全局' : '自动同步')}
                  </span>
                </button>
              ) : null}

              {catalog.sections.map(sec => (
                <section className="ws-md-sec" key={sec.provider} aria-label={sec.label}>
                  <header className="ws-md-sec-head">
                    <h3>
                      <span className={`ws-md-sec-mark${sec.isSerifMonogram ? ' is-serif' : ''}`} aria-hidden="true">
                        {sec.monogram}
                      </span>
                      <span>{sec.label}</span>
                    </h3>
                    <span className="ws-md-sec-count">{sec.models.length} 款</span>
                  </header>
                  <div className="ws-md-rows">
                    {sec.models.map(m => {
                      const isRowActive = activeKey === m.key
                      const isRowSaving = savingKey === m.key
                      return (
                        <button
                          type="button"
                          role="option"
                          key={m.key}
                          data-md-key={m.key}
                          disabled={busy}
                          aria-selected={m.isSelected}
                          title={m.rawId && m.rawId !== m.name ? `${m.name} (${m.rawId})` : m.name}
                          className={`ws-md-row${m.isSelected ? ' is-on' : ''}${isRowActive ? ' is-active' : ''}`}
                          onMouseEnter={() => setActiveKey(m.key)}
                          onClick={() => void pick(sec.provider, m.id, m.key, m.title)}
                        >
                          <RadioMark selected={m.isSelected} saving={isRowSaving} />
                          <span className="ws-md-row-main">
                            <span className="ws-md-row-title">{m.title}</span>
                            {m.tags.map(tag => (
                              <span key={`${tag.kind}:${tag.text}`} className={`ws-md-tag is-${tag.kind}`}>
                                {tag.text}
                              </span>
                            ))}
                            {m.idHint ? <code className="ws-md-row-id">{m.idHint}</code> : null}
                          </span>
                          <span className="ws-md-row-aside">
                            {m.supportsImages ? <span className="ws-md-badge is-cap">识图</span> : null}
                            {activeSlot === 'default' && m.isHostDefault ? (
                              <span className="ws-md-badge is-default">宿主默认</span>
                            ) : m.isGlobalDefault ? (
                              <span className="ws-md-badge is-default">全局默认</span>
                            ) : null}
                            {m.isSelected ? (
                              <span className="ws-md-state is-on">当前使用</span>
                            ) : (
                              <span className="ws-md-state is-hover" aria-hidden="true">选用</span>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}

              {!catalog.selectableItems.length ? (
                <div className="ws-md-empty is-inline">
                  <h3>没有找到匹配「{query.trim()}」的模型</h3>
                  <p>换个关键词试试，或切回「全部模型」浏览所有接入渠道。</p>
                  <div className="ws-md-empty-acts">
                    <button type="button" className="ws-md-empty-btn" onClick={clearQuery}>清空搜索</button>
                    {catalog.effectiveScope !== 'all' ? (
                      <button type="button" className="ws-md-empty-btn" onClick={() => selectScope('all')}>查看全部提供方</button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* 底部微注栏：当前场景范围说明 / 实时保存回执 + 键盘节奏 */}
        <footer className="ws-md-foot">
          {receipt ? (
            <span key={receipt.at} className="ws-md-foot-receipt" role="status">
              <i className="ws-md-dot is-ok" aria-hidden="true" />
              <span>{receipt.text}</span>
            </span>
          ) : (
            <span className="ws-md-foot-meta" title={activeSlotMeta.summary}>
              {activeSlot === 'default'
                ? activeSlotMeta.summary
                : `${activeSlotMeta.label}：${activeSlotMeta.summary}${activeSlotMeta.recommendVision ? '（推荐识图）' : ''}`}
            </span>
          )}
          <span className="ws-md-foot-keys" aria-hidden="true">
            <span><span className="ws-md-kbd-pair"><kbd>↑</kbd><kbd>↓</kbd></span> 移动</span>
            <span><kbd>↵</kbd> 选用</span>
            <span><kbd>Esc</kbd> 关闭</span>
          </span>
        </footer>
      </div>
    </div>
  )
}

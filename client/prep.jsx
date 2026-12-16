// 备稿模块（纸条 × 选题袋）：0.5 秒捕获、正在攒料剪报袋、自由纸条流、剪报袋抽屉与全站速记浮窗。
import React from 'react'
import { formatSellingPoints } from '../src/prep-brief-text.js'
import { usePresence } from './motion.jsx'
import { summarizePrep } from './prep-model.js'
import { copyText, openPrepBag, prepAct, setQuickCaptureOpen, toast, uploadPrepAsset, useStudio } from './state.js'
import { PrepIcon, quickShortcutLabel, prepAssetUrl, extractImageFromTransfer, validateImageFile, useFilePreview, ImageLightbox } from './prep-shared.jsx'
import { BagTargetPicker } from './prep-notes.jsx'

export { PrepView } from './prep-page.jsx'
export { BagDrawer } from './prep-drawer.jsx'

export function QuickCaptureModal() {
  const open = useStudio(s => s.quickCaptureOpen)
  const prep = useStudio(s => s.prep)
  const { mounted, closing } = usePresence(open)

  const [text, setText] = React.useState('')
  const [file, setFile] = React.useState(null)
  const [targetBagId, setTargetBagId] = React.useState(null)
  const [dragOver, setDragOver] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)

  const modalRef = React.useRef(null)
  const inputRef = React.useRef(null)
  const fileRef = React.useRef(null)
  const prevFocusRef = React.useRef(null)
  const previewUrl = useFilePreview(file)
  const headingId = React.useId()

  const capsules = React.useMemo(() => summarizePrep(prep).capsules, [prep])
  const targetBag = capsules.find(b => b.id === targetBagId) ?? null

  // Save prior focus & selection on open, restore on close
  React.useLayoutEffect(() => {
    if (open) {
      const active = document.activeElement
      if (active && active !== document.body && !modalRef.current?.contains(active)) {
        prevFocusRef.current = {
          element: active,
          start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
          end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
          direction: active.selectionDirection ?? undefined,
        }
      }
      return undefined
    }
    if (prevFocusRef.current) {
      const saved = prevFocusRef.current
      prevFocusRef.current = null
      requestAnimationFrame(() => {
        if (saved.element?.isConnected && typeof saved.element.focus === 'function') {
          saved.element.focus({ preventScroll: true })
          if (saved.start != null && saved.end != null && typeof saved.element.setSelectionRange === 'function') {
            try {
              saved.element.setSelectionRange(saved.start, saved.end, saved.direction)
            } catch {
              // Some input types (e.g. date/checkbox) disallow setSelectionRange
            }
          }
        }
      })
    }
    return undefined
  }, [open])

  React.useEffect(() => {
    if (!open || !mounted) return undefined
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open, mounted])

  // Keep targetBagId valid when capsules refresh asynchronously
  React.useEffect(() => {
    if (targetBagId && prep && !capsules.some(b => b.id === targetBagId)) {
      setTargetBagId(null)
    }
  }, [targetBagId, capsules, prep])

  const close = React.useCallback(() => {
    if (submitting) return
    setQuickCaptureOpen(false)
  }, [submitting])

  React.useEffect(() => {
    if (!open) return undefined
    const onKey = event => {
      // 投递单弹层开着时，Esc 只收起弹层（只认本弹窗内的，免得被页面其他弹层挡住）
      if (event.key === 'Escape' && modalRef.current?.querySelector('.ws-prep-target-pop:not(.is-closing)')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, close])

  const pickFile = next => {
    const err = validateImageFile(next)
    if (err) { toast(err, true); return }
    setFile(next)
  }

  const submit = async () => {
    if (submitting) return
    const trimmed = text.trim()
    if (!trimmed && !file) return
    setSubmitting(true)
    try {
      let image = null
      if (file) {
        try {
          const uploaded = await uploadPrepAsset(file)
          if (!uploaded) return
          image = {
            assetId: uploaded.assetId,
            ext: uploaded.ext,
            mimeType: uploaded.mimeType,
            bytes: uploaded.bytes,
            ...(uploaded.name ? { name: uploaded.name } : {}),
          }
        } catch (err) {
          toast(err?.message || '图片上传失败', true)
          return
        }
      }
      const res = await prepAct('prep/notes', {
        text: trimmed,
        bagId: targetBagId || null,
        ...(image ? { image } : {}),
      }, { refreshState: Boolean(targetBagId) })
      if (res?.note) {
        const bagTitle = targetBagId ? capsules.find(b => b.id === targetBagId)?.title : null
        toast(bagTitle ? `已记入「${bagTitle}」` : '已记入自由纸条')
        setText('')
        setFile(null)
        setTargetBagId(null)
        setQuickCaptureOpen(false)
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (!mounted) return null

  return (
    <div
      className={`ws-scrim ws-prep-qc-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        ref={modalRef}
        className={`ws-dialog ws-prep-qc-modal${dragOver ? ' is-drag-over' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onDragOver={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false)
        }}
        onDrop={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(false)
          const dropped = extractImageFromTransfer(e.dataTransfer)
          if (dropped) pickFile(dropped)
        }}
      >
        <div className="ws-dialog-head">
          <div className="ws-prep-qc-title">
            <h2 id={headingId} className="ws-dialog-title">随手记</h2>
            <kbd className="ws-prep-kbd">{quickShortcutLabel()}</kbd>
          </div>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭随手记" disabled={submitting} onClick={close}>
            <PrepIcon name="close" />
          </button>
        </div>

        <textarea
          ref={inputRef}
          className="ws-prep-qc-textarea"
          rows={3}
          value={text}
          maxLength={4000}
          disabled={submitting}
          aria-label="速记内容"
          placeholder="记一句灵感、贴个链接，或直接 ⌘V 粘贴截图…（Enter 记下，Shift+Enter 换行）"
          onChange={e => setText(e.target.value)}
          onPaste={e => {
            const pastedFile = extractImageFromTransfer(e.clipboardData)
            if (pastedFile) {
              e.preventDefault()
              pickFile(pastedFile)
            }
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit()
            }
          }}
        />

        {file && previewUrl ? (
          <div className="ws-prep-pending-img">
            <img src={previewUrl} alt="待上传截图" />
            <span>{file.name || '剪贴板截图'}</span>
            <button type="button" className="ws-prep-icon-btn" aria-label="移除截图" onClick={() => setFile(null)}>
              <PrepIcon name="close" size={13} />
            </button>
          </div>
        ) : null}

        <div className="ws-prep-qc-foot">
          <button type="button" className="ws-prep-small-btn" disabled={submitting} onClick={() => fileRef.current?.click()}>
            <PrepIcon name="image" size={13} />附截图
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
            hidden
            onChange={e => {
              const chosen = e.target.files?.[0]
              if (chosen) pickFile(chosen)
              e.target.value = ''
            }}
          />
          <BagTargetPicker
            bags={capsules}
            targetBag={targetBag}
            disabled={submitting}
            lead="投递至"
            onChange={setTargetBagId}
            onPicked={() => inputRef.current?.focus({ preventScroll: true })}
          />

          <span className="ws-muted ws-small ws-grow">Enter 记下 · Shift+Enter 换行 · Esc 关闭</span>
          <button type="button" className="ws-prep-btn is-ghost" disabled={submitting} onClick={close}>取消</button>
          <button
            type="button"
            className="ws-prep-btn is-primary"
            disabled={submitting || (!text.trim() && !file)}
            onClick={() => void submit()}
          >
            {submitting ? '正在记下…' : '记下'}
          </button>
        </div>
      </div>
    </div>
  )
}

function safeExternalHref(url) {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch {
    return ''
  }
}

function copyTextForSourceNote(note) {
  if (note.kind === 'image' && note.image) {
    const caption = (note.text || note.image.name || '截图').replace(/[\r\n]+/g, ' ').trim()
    if (note.image.cloudinaryUrl) return `![${caption}](${note.image.cloudinaryUrl})`
    return note.text?.trim() || `[截图：${caption}]`
  }
  return (note.text || note.link?.url || '').trim()
}

function padLedgerIndex(index) {
  return String(index + 1).padStart(2, '0')
}

function parseSellingPointClauses(rawText) {
  const formatted = formatSellingPoints(rawText || '').trim()
  if (!formatted) return []
  const parts = (/\n\s*\n/.test(formatted) ? formatted.split(/\n\s*\n+/) : formatted.split(/\n+/))
    .map(part => part.trim())
    .filter(Boolean)
  return parts.map(raw => {
    const match = /^([^：:\n]{2,44})[：:]\s*([\s\S]+)$/.exec(raw)
    if (match && !/^https?$/i.test(match[1].trim())) {
      return { lead: match[1].trim(), body: match[2].trim(), raw }
    }
    return { lead: '', body: raw, raw }
  })
}

function formatCompactUrl(href) {
  try {
    const parsed = new URL(href)
    const host = parsed.host.replace(/^www\./i, '')
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')
    return `${host}${path}${parsed.search}`
  } catch {
    return href
  }
}

function parseMustIncludeEntry(entry) {
  const text = String(entry ?? '').trim()
  const urlMatch = /(https?:\/\/[^\s)）\]】"'<>]+)/i.exec(text)
  if (urlMatch) {
    const rawUrl = urlMatch[1].replace(/[.,;!?，。；！？]+$/, '')
    const href = safeExternalHref(rawUrl)
    if (href) {
      const before = text.slice(0, urlMatch.index).replace(/[：:\-\s]+$/, '').trim()
      const after = text.slice(urlMatch.index + rawUrl.length).replace(/^[，,。；;\s]+/, '').trim()
      return {
        label: before,
        body: after,
        href,
        displayUrl: formatCompactUrl(href),
        copyValue: after ? text : href,
        isUrlOnly: !after,
      }
    }
  }
  const colonMatch = /^([^：:\n]{2,26})[：:]\s*([\s\S]+)$/.exec(text)
  if (colonMatch) {
    return {
      label: colonMatch[1].trim(),
      body: colonMatch[2].trim(),
      href: '',
      displayUrl: '',
      copyValue: text,
      isUrlOnly: false,
    }
  }
  return {
    label: '',
    body: text,
    href: '',
    displayUrl: '',
    copyValue: text,
    isUrlOnly: false,
  }
}

const TABOO_LEAD_RE = /^(不可宣称|不可将|不可称|不可使用|不可出现|不可提及|不可写|不可|不得宣称|不得将|不得称|不得|禁止使用|禁止出现|禁止|严禁|切勿|避免将|避免混淆|避免脱离|避免使用|避免提及|避免|不要|请勿|慎用|忌)/

function splitTabooLead(entry) {
  const text = String(entry ?? '').trim()
  const match = TABOO_LEAD_RE.exec(text)
  if (!match || match[0].length >= text.length) return { verb: '', rest: text }
  return { verb: match[0], rest: text.slice(match[0].length) }
}

function extractSponsoredPreflight(article) {
  const hasTabooCheck = Boolean(article?.preflight)
  const hasLiveCheck = Boolean(article?.preflight && (article?.blocks?.length ?? 0) > 0)
  const missingMust = new Set()
  const hitTaboo = new Map()
  if (!hasTabooCheck) return { hasLiveCheck, hasTabooCheck, missingMust, hitTaboo }

  for (const item of article.preflight.items ?? []) {
    if (item.id === 'sponsored-must-include' && hasLiveCheck) {
      for (const m of item.matches ?? []) {
        const key = String(m ?? '').trim().toLowerCase()
        if (key) missingMust.add(key)
      }
    } else if (item.id === 'sponsored-taboo') {
      for (const m of item.matches ?? []) {
        const key = String(m ?? '').trim().toLowerCase()
        if (!key) continue
        const entry = hitTaboo.get(key) ?? { titleHit: false, blocks: new Set() }
        if (item.blockNumber != null) entry.blocks.add(item.blockNumber)
        else entry.titleHit = true
        hitTaboo.set(key, entry)
      }
    }
  }
  return { hasLiveCheck, hasTabooCheck, missingMust, hitTaboo }
}

function formatTabooHitLabel(hitInfo) {
  if (!hitInfo) return ''
  const blockNums = [...hitInfo.blocks].sort((a, b) => a - b)
  const shown = blockNums.slice(0, 3).join('、')
  const blockPart = blockNums.length
    ? (blockNums.length > 3 ? `第 ${shown} 等 ${blockNums.length} 段` : `第 ${shown} 段`)
    : ''
  if (hitInfo.titleHit && blockPart) return `标题与${blockPart}命中`
  if (hitInfo.titleHit) return '标题命中'
  if (blockPart) return `${blockPart}命中`
  return ''
}

export function SourceBagCard({ article, cloudinaryReady, unsavedCount = 0 }) {
  const sourceBag = article?.sourceBag
  const pending = useStudio(s => s.pending)
  const [expanded, setExpanded] = React.useState(() => (article?.blocks?.length ?? 0) === 0)
  const [activeTab, setActiveTab] = React.useState(null)
  const [copiedKey, setCopiedKey] = React.useState(null)
  const [insertingId, setInsertingId] = React.useState(null)
  const [lightbox, setLightbox] = React.useState(null)
  const copyTimerRef = React.useRef(null)

  React.useEffect(() => {
    setExpanded((article?.blocks?.length ?? 0) === 0)
    setActiveTab(null)
  }, [article?.id])

  React.useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
  }, [])

  if (!sourceBag) return null

  const isSponsored = sourceBag.type === 'sponsored'
  const brief = isSponsored ? (sourceBag.brief ?? null) : null
  const notes = Array.isArray(sourceBag.notes) ? sourceBag.notes : []
  const mustInclude = Array.isArray(brief?.mustInclude) ? brief.mustInclude.filter(Boolean) : []
  const taboo = Array.isArray(brief?.taboo) ? brief.taboo.filter(Boolean) : []
  const sellingClauses = brief?.sellingPoints ? parseSellingPointClauses(brief.sellingPoints) : []
  const hasBriefDetails = Boolean(brief?.partner || sellingClauses.length || mustInclude.length || taboo.length)
  const busy = Boolean(article.job || pending || insertingId)
  const { hasLiveCheck, hasTabooCheck, missingMust, hitTaboo } = extractSponsoredPreflight(article)
  const stalePreflight = (hasLiveCheck || hasTabooCheck) && unsavedCount > 0

  const matchedMustCount = hasLiveCheck
    ? mustInclude.filter(item => !missingMust.has(String(item).trim().toLowerCase())).length
    : 0
  const hitTabooCount = hasTabooCheck
    ? taboo.filter(item => {
      const hit = hitTaboo.get(String(item).trim().toLowerCase())
      return Boolean(hit && (hit.titleHit || hit.blocks.size > 0))
    }).length
    : 0

  const tabs = []
  if (isSponsored) {
    if (sellingClauses.length) {
      tabs.push({ id: 'selling', label: '卖点', count: sellingClauses.length > 1 ? String(sellingClauses.length) : '' })
    }
    if (mustInclude.length) {
      tabs.push({
        id: 'must',
        label: '必带',
        count: hasLiveCheck ? `${matchedMustCount}/${mustInclude.length}` : String(mustInclude.length),
        complete: hasLiveCheck && !stalePreflight && matchedMustCount === mustInclude.length,
      })
    }
    if (taboo.length) {
      tabs.push({
        id: 'taboo',
        label: '红线',
        count: String(taboo.length),
        alert: hitTabooCount > 0,
      })
    }
    if (sourceBag.exists || notes.length > 0) {
      tabs.push({ id: 'notes', label: '想法', count: String(notes.length) })
    }
  }

  const resolvedTab = tabs.some(t => t.id === activeTab) ? activeTab : (tabs[0]?.id ?? 'notes')

  const flashCopy = async (key, text, message) => {
    if (!text) return
    const ok = await copyText(text, message)
    if (!ok) return
    setCopiedKey(key)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500)
  }

  const handleInsertNote = async note => {
    if (busy) return
    setInsertingId(note.id)
    try {
      const res = await prepAct('prep/notes/insert-to-article', {
        articleId: article.id,
        noteId: note.id,
      })
      if (res && !res.fallback) {
        toast('已插入到正文末尾')
      }
    } finally {
      setInsertingId(null)
    }
  }

  const renderNotesPanel = () => {
    if (!sourceBag.exists && notes.length === 0) {
      return <p className="ws-sb-empty">原选题袋记录已不在备稿中。</p>
    }
    if (notes.length === 0) {
      return <p className="ws-sb-empty">这个选题袋还没有保存备料想法。</p>
    }
    return (
      <div className="ws-sb-note-list">
        {notes.map(note => {
          const isImage = note.kind === 'image' && Boolean(note.image)
          const imgSrc = isImage ? prepAssetUrl(note.image) : ''
          const linkHref = note.kind === 'link' ? safeExternalHref(note.link?.url) : ''
          const copyPayload = copyTextForSourceNote(note)
          const insertingThis = insertingId === note.id
          const needsFallbackHint = isImage && !cloudinaryReady && !note.image?.cloudinaryUrl
          return (
            <article key={note.id} className={`ws-sb-note${note.included === false ? ' is-excluded' : ''}`}>
              {(note.pinned || note.included === false) ? (
                <div className="ws-sb-note-badges">
                  {note.pinned ? <span className="ws-sb-pin">★ 核心</span> : null}
                  {note.included === false ? <span className="ws-sb-excluded">未纳入初稿</span> : null}
                </div>
              ) : null}
              {isImage && imgSrc ? (
                <button
                  type="button"
                  className="ws-sb-thumb"
                  title="点击放大查看截图"
                  onClick={() => setLightbox({ src: imgSrc, alt: note.text || note.image?.name || '截图' })}
                >
                  <img src={imgSrc} alt={note.text || note.image?.name || '备稿截图'} loading="lazy" />
                </button>
              ) : null}
              {note.text ? (
                <p className="ws-sb-note-text">{note.text}</p>
              ) : isImage ? (
                <p className="ws-sb-note-text ws-muted">{note.image?.name || '截图素材'}</p>
              ) : null}
              {linkHref ? (
                <a
                  className="ws-sb-link"
                  href={linkHref}
                  target="_blank"
                  rel="noreferrer"
                  title={linkHref}
                >
                  <PrepIcon name="link" size={12} />
                  <span>{note.link?.host || formatCompactUrl(linkHref)}</span>
                </a>
              ) : null}
              <div className="ws-sb-note-actions">
                <button
                  type="button"
                  className="ws-sb-action"
                  disabled={!copyPayload}
                  onClick={() => void flashCopy(`note-${note.id}`, copyPayload, '已复制想法')}
                >
                  {copiedKey === `note-${note.id}` ? '已复制 ✓' : '复制'}
                </button>
                <button
                  type="button"
                  className="ws-sb-action is-accent"
                  disabled={busy}
                  title={needsFallbackHint ? '未配置图床，将插入 [截图：...] 占位' : '追加到当前文章正文末尾'}
                  onClick={() => void handleInsertNote(note)}
                >
                  {insertingThis ? '正在插入…' : '插入文末'}
                </button>
              </div>
            </article>
          )
        })}
      </div>
    )
  }

  return (
    <section
      className={`ws-source-bag-card ws-sb${isSponsored ? ' is-sponsored' : ''}${expanded ? ' is-open' : ''}${stalePreflight ? ' is-stale' : ''}`}
      aria-label="原备料袋参照"
    >
      <div className="ws-sb-eyebrow">
        <div className="ws-sb-eyebrow-left">
          {isSponsored ? (
            <>
              <span className="ws-sb-seal">商单</span>
              <span className="ws-sb-kicker">{sourceBag.exists ? '甲方要点笺' : '副本快照'}</span>
            </>
          ) : (
            <span className="ws-sb-kicker">备稿选题</span>
          )}
        </div>
        {sourceBag.exists && sourceBag.id ? (
          <button
            type="button"
            className="ws-sb-jump"
            onClick={() => openPrepBag(sourceBag.id)}
          >
            <span>{isSponsored ? '改要点' : '去备稿'}</span>
            <PrepIcon name="out" size={11} />
          </button>
        ) : null}
      </div>

      <button
        type="button"
        className="ws-sb-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <div className="ws-sb-heading">
          <strong className="ws-sb-title">{sourceBag.title || '原备料袋'}</strong>
          {isSponsored && brief?.partner ? (
            <span className="ws-sb-partner">{brief.partner}</span>
          ) : null}
          {!expanded ? (
            <div className="ws-sb-telemetry">
              {isSponsored && mustInclude.length ? (
                <span className={hasLiveCheck && !stalePreflight && matchedMustCount === mustInclude.length ? 'is-ok' : undefined}>
                  必带 {hasLiveCheck ? `${matchedMustCount}/${mustInclude.length}` : mustInclude.length}
                </span>
              ) : null}
              {isSponsored && taboo.length ? (
                <span className={hitTabooCount > 0 ? 'is-alert' : undefined}>
                  红线 {taboo.length}{hitTabooCount > 0 ? ` · 命中 ${hitTabooCount}` : ''}
                </span>
              ) : null}
              {isSponsored && stalePreflight && (mustInclude.length > 0 || taboo.length > 0) ? (
                <span className="is-stale">有未保存 · 待更新</span>
              ) : null}
              {(sourceBag.exists || notes.length > 0) ? (
                <span>{notes.length} 条想法</span>
              ) : null}
            </div>
          ) : null}
        </div>
        <span className="ws-sb-chev" aria-hidden="true">
          <PrepIcon name="down" size={14} />
        </span>
      </button>

      {expanded ? (
        <div className="ws-sb-body">
          {isSponsored && !hasBriefDetails ? (
            <p className="ws-sb-empty">
              {sourceBag.exists ? '尚未填写甲方要点，可点右上角前往备稿补充。' : '暂无商单要点记录。'}
            </p>
          ) : null}

          {isSponsored && tabs.length > 1 ? (
            <div className="ws-sb-tabs" role="tablist" aria-label="甲方要点分类">
              {tabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={resolvedTab === tab.id}
                  className={`ws-sb-tab${resolvedTab === tab.id ? ' is-on' : ''}${tab.alert ? ' is-alert' : ''}${tab.complete ? ' is-complete' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tab.count ? <em className="ws-sb-tab-num">{tab.count}</em> : null}
                  {tab.alert ? <i className="ws-sb-tab-dot" aria-label="正文命中禁忌红线" /> : null}
                </button>
              ))}
            </div>
          ) : null}

          <div className="ws-sb-panel ws-view-enter" key={isSponsored ? resolvedTab : 'topic-notes'}>
            {isSponsored && resolvedTab === 'selling' ? (
              <ol className="ws-sb-clauses">
                {sellingClauses.map((clause, idx) => {
                  const key = `sell-${idx}`
                  const isCopied = copiedKey === key
                  return (
                    <li key={key} className="ws-sb-clause">
                      <span className="ws-sb-idx" aria-hidden="true">{padLedgerIndex(idx)}</span>
                      <div className="ws-sb-clause-body">
                        {clause.lead ? <strong className="ws-sb-clause-lead">{clause.lead}</strong> : null}
                        <p className="ws-sb-clause-text">{clause.body}</p>
                      </div>
                      <button
                        type="button"
                        className={`ws-sb-copy-btn${isCopied ? ' is-copied' : ''}`}
                        aria-label="复制这条卖点"
                        title="复制这条卖点"
                        onClick={() => void flashCopy(key, clause.raw, '已复制卖点')}
                      >
                        <PrepIcon name={isCopied ? 'check' : 'copy'} size={12} />
                      </button>
                    </li>
                  )
                })}
              </ol>
            ) : null}

            {isSponsored && resolvedTab === 'must' ? (
              <>
                {stalePreflight ? (
                  <p className="ws-sb-stale" role="status">
                    有 {unsavedCount} 段未保存，当前为上次保存时的核对结果，保存后更新。
                  </p>
                ) : null}
                <ol className="ws-sb-must-list">
                  {mustInclude.map((item, idx) => {
                    const parsed = parseMustIncludeEntry(item)
                    const key = `must-${idx}`
                    const isCopied = copiedKey === key
                    const matched = hasLiveCheck && !missingMust.has(String(item).trim().toLowerCase())
                    const checkTitle = hasLiveCheck
                      ? (stalePreflight
                        ? (matched ? '上次保存时已出现（保存后更新）' : '上次保存时尚未提及（保存后更新）')
                        : (matched ? '正文中已出现' : '正文尚未提及'))
                      : undefined
                    return (
                      <li key={`${item}-${idx}`} className={`ws-sb-must-row${matched ? ' is-matched' : ''}`}>
                        <span
                          className={`ws-sb-check${hasLiveCheck ? (matched ? ' is-done' : ' is-todo') : ' is-num'}`}
                          title={checkTitle}
                          aria-hidden="true"
                        >
                          {hasLiveCheck ? (matched ? <PrepIcon name="check" size={11} /> : null) : padLedgerIndex(idx)}
                        </span>
                        <div className="ws-sb-must-main">
                          {parsed.label ? <span className="ws-sb-must-label">{parsed.label}</span> : null}
                          {parsed.href ? (
                            <a
                              className="ws-sb-url"
                              href={parsed.href}
                              target="_blank"
                              rel="noreferrer"
                              title={parsed.href}
                            >
                              <PrepIcon name="link" size={11} />
                              <span>{parsed.displayUrl}</span>
                            </a>
                          ) : null}
                          {parsed.body ? <p className="ws-sb-must-text">{parsed.body}</p> : null}
                        </div>
                        <button
                          type="button"
                          className={`ws-sb-copy-btn${isCopied ? ' is-copied' : ''}`}
                          aria-label={parsed.isUrlOnly ? '复制链接' : '复制必带信息'}
                          title={parsed.isUrlOnly ? '复制链接' : '复制必带信息'}
                          onClick={() => void flashCopy(key, parsed.copyValue, parsed.isUrlOnly ? '已复制链接' : '已复制必带信息')}
                        >
                          <PrepIcon name={isCopied ? 'check' : 'copy'} size={12} />
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </>
            ) : null}

            {isSponsored && resolvedTab === 'taboo' ? (
              <>
                {stalePreflight ? (
                  <p className="ws-sb-stale" role="status">
                    有 {unsavedCount} 段未保存，当前为上次保存时的核对结果，保存后更新。
                  </p>
                ) : null}
                <ol className="ws-sb-redline">
                  {taboo.map((item, idx) => {
                    const { verb, rest } = splitTabooLead(item)
                    const hitLabel = hasTabooCheck
                      ? formatTabooHitLabel(hitTaboo.get(String(item).trim().toLowerCase()))
                      : ''
                    const isHit = Boolean(hitLabel)
                    return (
                      <li key={`${item}-${idx}`} className={`ws-sb-redline-row${isHit ? ' is-hit' : ''}`}>
                        <span className="ws-sb-redline-idx" aria-hidden="true">
                          {isHit ? '!' : padLedgerIndex(idx)}
                        </span>
                        <div className="ws-sb-redline-body">
                          <p className="ws-sb-redline-text">
                            {verb ? <em className="ws-sb-redline-verb">{verb}</em> : null}
                            {rest}
                          </p>
                          {isHit ? (
                            <span className="ws-sb-redline-hit">{hitLabel}</span>
                          ) : null}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </>
            ) : null}

            {(!isSponsored || resolvedTab === 'notes') ? renderNotesPanel() : null}
          </div>
        </div>
      ) : null}

      {lightbox ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </section>
  )
}

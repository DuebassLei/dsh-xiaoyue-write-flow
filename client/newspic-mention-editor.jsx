// 贴图创作台行内 @ 胶囊编辑器：手写 contenteditable，纯文本 value 为唯一真相源。
// React 只渲染空壳 div，子节点全部命令式构建；输入法组合期间绝不碰 DOM。
import React from 'react'
import { parsePromptSegments, refMentionLabels } from './newspic-materials.js'

const ICON_PATHS = {
  article: 'M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h4',
  prep: 'M3.5 3.5h9v6l-3 3h-6zM12.5 9.5h-3v3',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6.2a.7.7 0 1 0 0 .1',
  template: 'M2.5 3h11v10h-11zM2.5 6.5h11M7 6.5V13',
  file: 'M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12',
}

function chipIcon(ref) {
  const kind = ref?.kind
  if (kind === 'article' || kind === 'prep' || kind === 'template') return kind
  if (kind === 'library' || /^image\//i.test(String(ref?.mimeType || ''))) return 'image'
  return 'file'
}

export function chipView(ref, segment) {
  const label = String(segment?.label ?? '')
  const kind = ref?.kind || segment?.kind || 'file'
  const clickable = kind === 'article' && Boolean(ref?.id)
  return {
    className: `ws-newspic-chip is-${kind}${clickable ? ' is-clickable' : ''}`,
    label,
    title: clickable ? `点击查看文章：${label}` : label,
    removeLabel: `移除 ${label}`,
    clickable,
    icon: chipIcon(ref),
  }
}

const isChip = n => n?.nodeType === 1 && n.hasAttribute('data-raw')
const isSentinel = n => n?.nodeName === 'BR' && n.hasAttribute('data-sentinel')
const chipIdsOf = root => [...root.querySelectorAll('[data-raw]')].map(n => n.getAttribute('data-ref-id'))
const closestChip = n => (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.('[data-raw]') ?? null

// DOM -> 纯文本：文本取原文、胶囊取 data-raw、哨兵 br 忽略、浏览器插的 br / div 计换行
function serializeNode(root) {
  let out = ''
  const visit = parent => {
    const kids = parent.childNodes
    for (let i = 0; i < kids.length; i++) {
      const n = kids[i]
      if (n.nodeType === 3) out += n.nodeValue
      else if (n.nodeType !== 1) continue
      else if (isChip(n)) out += n.getAttribute('data-raw')
      // 换行一律是文本里的 \n（Enter/粘贴都被接管）；br 只会是哨兵或浏览器自己塞的占位，都不计
      else if (n.nodeName === 'BR') continue
      else {
        if (/^(DIV|P|LI)$/.test(n.nodeName) && out && !out.endsWith('\n')) out += '\n'
        visit(n)
      }
    }
  }
  visit(root)
  return out
}

function buildChip(doc, ref, seg) {
  const v = chipView(ref, seg)
  const chip = doc.createElement('span')
  chip.className = v.className
  chip.setAttribute('contenteditable', 'false')
  chip.setAttribute('data-ref-id', seg.refId)
  chip.setAttribute('data-raw', seg.raw)
  if (v.clickable) chip.setAttribute('data-clickable', '')
  chip.title = v.title
  const icon = doc.createElement('span')
  icon.className = 'ws-newspic-chip-icon'
  icon.setAttribute('aria-hidden', 'true')
  icon.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON_PATHS[v.icon]}"/></svg>`
  const label = doc.createElement('span')
  label.className = 'ws-newspic-chip-label'
  label.textContent = v.label
  const x = doc.createElement('button')
  x.type = 'button'
  x.className = 'ws-newspic-chip-x'
  x.setAttribute('aria-label', v.removeLabel)
  x.title = v.removeLabel
  x.textContent = '×'
  chip.append(icon, label, x)
  return chip
}

function rebuild(root, text, refs) {
  const doc = root.ownerDocument
  const byId = new Map((refs || []).map(r => [r.id, r]))
  const frag = doc.createDocumentFragment()
  for (const seg of parsePromptSegments(text, refs)) {
    frag.appendChild(seg.type === 'text' ? doc.createTextNode(seg.text) : buildChip(doc, byId.get(seg.refId), seg))
  }
  if (text.endsWith('\n')) {
    const br = doc.createElement('br')
    br.setAttribute('data-sentinel', '')
    frag.appendChild(br)
  }
  root.replaceChildren(frag)
}

// DOM 里每个胶囊都要按顺序对得上纯文本解析出的某个 mention（子序列，纯函数）。
// 反向不要求：手打出的已引用 @标签没有胶囊不算脏，序列化结果相同，下次外部重建时自然变胶囊
export function mentionsMatch(text, refs, chips) {
  const ms = parsePromptSegments(text, refs).filter(s => s.type === 'mention')
  let j = 0
  for (const c of chips) {
    while (j < ms.length && !(ms[j].refId === c.refId && ms[j].raw === c.raw)) j++
    if (j++ >= ms.length) return false
  }
  return true
}

// 胶囊后紧跟非空白（文本、另一胶囊或别的元素）就原地补一个空格，否则 @label 不再成立、胶囊会被化掉。
// insertData(0) 让落在该文本节点内的光标自动后移
function padChips(root) {
  for (const chip of root.querySelectorAll('[data-raw]')) {
    let n = chip.nextSibling
    // br 不计入纯文本（哨兵或浏览器删字后自己塞的占位），跳过它看真正跟在后面的内容
    while (n && ((n.nodeType === 3 && !n.nodeValue) || n.nodeName === 'BR')) n = n.nextSibling
    if (!n) continue
    if (n.nodeType === 3) { if (!/^\s/.test(n.nodeValue)) n.insertData(0, ' ') } else chip.after(root.ownerDocument.createTextNode(' '))
  }
}

// 末尾哨兵原地增删，不整块重建（输入法 compositionend 里也安全）
function fixSentinel(root, text) {
  const sentinels = [...root.childNodes].filter(isSentinel)
  const keep = text.endsWith('\n') && sentinels.length && root.lastChild === sentinels[sentinels.length - 1] ? sentinels.pop() : null
  sentinels.forEach(n => n.remove())
  if (text.endsWith('\n') && !keep) {
    const br = root.ownerDocument.createElement('br')
    br.setAttribute('data-sentinel', '')
    root.appendChild(br)
  }
}

// 结构真的偏了才整块重建：浏览器塞的 div / br / 包裹元素、空文本仍有子节点、胶囊与文本解析不一致（如撤销复活的胶囊）
function isDirty(root, text, refs) {
  if (!text) return root.childNodes.length > 0
  const kids = [...root.childNodes]
  if (kids.some(n => n.nodeType === 1 && !isChip(n) && !isSentinel(n))) return true
  const chips = kids.filter(isChip).map(n => ({ refId: n.getAttribute('data-ref-id'), raw: n.getAttribute('data-raw') }))
  return !mentionsMatch(text, refs, chips)
}

// 选区端点落在胶囊里时扩到整个胶囊（折叠时放到胶囊后），免得只删 / 只复制半个胶囊
function chipSafeRange(root, range) {
  const sc = closestChip(range.startContainer)
  const ec = closestChip(range.endContainer)
  if (sc && root.contains(sc)) range.collapsed ? range.setStartAfter(sc) : range.setStartBefore(sc)
  if (ec && root.contains(ec) && !range.collapsed) range.setEndAfter(ec)
  return range
}

function offsetAt(root, container, offset) {
  const range = root.ownerDocument.createRange()
  range.selectNodeContents(root)
  try { range.setEnd(container, offset) } catch { return 0 }
  return serializeNode(range.cloneContents()).length
}

function readCaret(root) {
  const sel = root.ownerDocument.getSelection?.()
  if (!sel?.rangeCount || !root.contains(sel.anchorNode)) return null
  const r = sel.getRangeAt(0)
  const start = offsetAt(root, r.startContainer, r.startOffset)
  return { start, end: r.collapsed ? start : offsetAt(root, r.endContainer, r.endOffset) }
}

// 纯文本偏移 -> DOM 位置；落在胶囊内部时放到胶囊之后
function placeCaret(root, offset) {
  const doc = root.ownerDocument
  const range = doc.createRange()
  let acc = 0
  let placed = false
  for (const n of root.childNodes) {
    const len = n.nodeType === 3 ? n.nodeValue.length : isChip(n) ? n.getAttribute('data-raw').length : isSentinel(n) ? 0 : serializeNode(n).length
    if (n.nodeType === 3 && offset <= acc + len) { range.setStart(n, Math.max(0, offset - acc)); placed = true; break }
    if (offset <= acc && !isSentinel(n)) { range.setStartBefore(n); placed = true; break }
    if (offset <= acc + len && !isSentinel(n)) { range.setStartAfter(n); placed = true; break }
    acc += len
  }
  if (!placed) {
    const last = root.lastChild
    if (isSentinel(last)) range.setStartBefore(last)
    else { range.selectNodeContents(root); range.collapse(false) }
  }
  range.collapse(true)
  const sel = doc.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
}

// SSR（静态渲染测试）下没有 layout effect，退回 useEffect 免告警
const useIsoLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect

function refsKey(refs) {
  return (refs || []).map(r => `${r.id}\u0001${r.kind}\u0001${refMentionLabels(r).join('\u0002')}`).join('\u0003')
}

// 光标紧邻（跳过空文本节点）的胶囊；dir = -1 往前找，1 往后找
function adjacentChip(root, dir) {
  const sel = root.ownerDocument.getSelection()
  if (!sel?.rangeCount || !sel.isCollapsed) return null
  const inside = closestChip(sel.anchorNode)
  if (inside && root.contains(inside)) return inside
  let { anchorNode: node, anchorOffset: off } = sel
  let n
  if (node.nodeType === 3) {
    if (dir < 0 ? off > 0 : off < node.nodeValue.length) return null
    n = dir < 0 ? node.previousSibling : node.nextSibling
  } else {
    n = node.childNodes[dir < 0 ? off - 1 : off]
  }
  while (n && n.nodeType === 3 && !n.nodeValue) n = dir < 0 ? n.previousSibling : n.nextSibling
  return isChip(n) ? n : null
}

export const NewspicMentionEditor = React.forwardRef(function NewspicMentionEditor({
  value = '', refs = [], placeholder = '', composing = false,
  onChange, onSelectionChange, onKeyDown, onPaste, onFocusChange, onComposingChange, onChipOpen, onUndo, onRedo,
}, ref) {
  const rootRef = React.useRef(null)
  const lastTextRef = React.useRef(null)
  const lastKeyRef = React.useRef(null)
  // 上一次提交 / 外部重建后 DOM 里的胶囊 refId，随 onChange 一起交出，供上层算出哪些引用的胶囊被删光
  const chipIdsRef = React.useRef([])
  const composingRef = React.useRef(false)
  const pendingRef = React.useRef(false)
  const caretRef = React.useRef({ start: 0, end: 0 })
  const propsRef = React.useRef(null)
  propsRef.current = { value: String(value ?? ''), refs, onChange, onSelectionChange, onUndo, onRedo }

  const reportCaret = React.useCallback(() => {
    const caret = rootRef.current && readCaret(rootRef.current)
    if (!caret) return
    caretRef.current = caret
    propsRef.current.onSelectionChange?.(caret)
  }, [])

  // 外部值 -> DOM（保留光标）
  const sync = React.useCallback(() => {
    const root = rootRef.current
    const { value: text, refs: rs } = propsRef.current
    const caret = root.ownerDocument.activeElement === root ? readCaret(root) : null
    rebuild(root, text, rs)
    lastTextRef.current = text
    lastKeyRef.current = refsKey(rs)
    chipIdsRef.current = chipIdsOf(root)
    if (caret) placeCaret(root, Math.min(caret.start, text.length))
  }, [])

  // DOM -> 纯文本，必要时规整 DOM，再上报。
  // kind：'typing' 可被上层并进同一步撤销；force：粘贴后整块重建，让文本里已引用的 @标题 变回胶囊；
  // keepRefs：剪切掉的胶囊不算删光（贴回来还要用这条引用）
  const commit = React.useCallback(({ kind = 'typing', force = false, keepRefs = false } = {}) => {
    const root = rootRef.current
    const { refs: rs } = propsRef.current
    padChips(root)
    const text = serializeNode(root)
    fixSentinel(root, text)
    const key = refsKey(rs)
    if (force || isDirty(root, text, rs) || key !== lastKeyRef.current) {
      const caret = readCaret(root)
      rebuild(root, text, rs)
      lastKeyRef.current = key
      if (caret) placeCaret(root, Math.min(caret.start, text.length))
    }
    const changed = text !== lastTextRef.current
    lastTextRef.current = text
    const chipIds = chipIdsOf(root)
    const prevChipIds = keepRefs ? chipIds : chipIdsRef.current
    chipIdsRef.current = chipIds
    reportCaret()
    const sameChips = prevChipIds.join('\u0001') === chipIds.join('\u0001')
    if (changed) propsRef.current.onChange?.(text, chipIds, prevChipIds, kind === 'typing' && sameChips ? 'typing' : 'edit')
  }, [reportCaret])

  // 换行、粘贴：在选区原地插入纯文本节点，再交给 commit 规整（补空格、哨兵）
  const replaceSelection = React.useCallback((str, opts) => {
    const root = rootRef.current
    const sel = root.ownerDocument.getSelection()
    if (!sel.rangeCount || !root.contains(sel.anchorNode)) placeCaret(root, serializeNode(root).length)
    const range = chipSafeRange(root, sel.getRangeAt(0))
    range.deleteContents()
    const node = root.ownerDocument.createTextNode(str)
    range.insertNode(node)
    range.setStartAfter(node)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
    commit(opts)
  }, [commit])

  useIsoLayoutEffect(() => {
    if (!rootRef.current) return
    if (String(value ?? '') === lastTextRef.current && refsKey(refs) === lastKeyRef.current) return
    if (composingRef.current || composing) { pendingRef.current = true; return }
    pendingRef.current = false
    sync()
  })

  React.useEffect(() => {
    const doc = rootRef.current?.ownerDocument
    if (!doc) return undefined
    const root = rootRef.current
    const onBeforeInput = e => {
      const t = e.inputType
      // 程序化改 DOM 会搅乱原生撤销栈（可能复活已移除的胶囊）：原生撤销一律拦下，改走上层的快照历史（菜单 / 宿主触发的撤销也到这里）
      if (t === 'historyUndo' || t === 'historyRedo') {
        e.preventDefault()
        if (!composingRef.current) (t === 'historyUndo' ? propsRef.current.onUndo : propsRef.current.onRedo)?.()
      } else if ((t === 'insertParagraph' || t === 'insertLineBreak') && !composingRef.current && !e.isComposing) {
        // keydown 没接住的换行（安卓 keyCode 229 的 Enter、macOS Ctrl+O）：与 Enter 同路插 \n
        e.preventDefault()
        replaceSelection('\n')
      }
    }
    doc.addEventListener('selectionchange', reportCaret)
    root.addEventListener('beforeinput', onBeforeInput)
    return () => {
      doc.removeEventListener('selectionchange', reportCaret)
      root.removeEventListener('beforeinput', onBeforeInput)
    }
  }, [reportCaret, replaceSelection])

  React.useImperativeHandle(ref, () => ({
    focus() {
      const root = rootRef.current
      root?.focus({ preventScroll: true })
      if (root && !readCaret(root)) placeCaret(root, caretRef.current.start)
    },
    setCaret(offset) {
      const root = rootRef.current
      if (!root) return
      root.focus({ preventScroll: true })
      placeCaret(root, Math.max(0, Number(offset) || 0))
      reportCaret()
    },
    getCaret() {
      return (rootRef.current && readCaret(rootRef.current)) || caretRef.current
    },
  }), [reportCaret])

  const removeChip = chip => {
    const root = rootRef.current
    const range = root.ownerDocument.createRange()
    range.setStartBefore(chip)
    range.collapse(true)
    const sel = root.ownerDocument.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    chip.remove()
    commit({ kind: 'edit' })
  }

  const handleKeyDown = event => {
    // 焦点在胶囊 × 按钮上：交给按钮原生激活（Enter / 空格 -> click -> 移除）
    if (event.target !== rootRef.current) return
    if (composingRef.current || event.nativeEvent?.isComposing || event.keyCode === 229) return
    if ((event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key)) {
      event.preventDefault()
      const redo = event.shiftKey || event.key.toLowerCase() === 'y'
      ;(redo ? onRedo : onUndo)?.()
      return
    }
    if (onKeyDown?.(event) === true) return
    if (event.key === 'Enter') {
      event.preventDefault()
      replaceSelection('\n')
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      const chip = adjacentChip(rootRef.current, event.key === 'Backspace' ? -1 : 1)
      if (!chip) return
      event.preventDefault()
      removeChip(chip)
    }
  }

  const handlePaste = event => {
    const files = [...(event.clipboardData?.files ?? [])]
    event.preventDefault()
    if (files.length) { onPaste?.(files); return }
    const text = String(event.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
    if (text) replaceSelection(text, { kind: 'edit', force: true })
  }

  // 复制 / 剪切：剪贴板写纯文本原形（胶囊 -> @标题），不让浏览器把胶囊拆成「标题」+ 换行；剪切保留引用，贴回来仍是胶囊
  const handleCopy = (event, cut) => {
    const root = rootRef.current
    const sel = root.ownerDocument.getSelection()
    if (!sel?.rangeCount || sel.isCollapsed || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return
    const range = chipSafeRange(root, sel.getRangeAt(0))
    event.preventDefault()
    event.clipboardData?.setData('text/plain', serializeNode(range.cloneContents()))
    if (!cut) return
    range.deleteContents()
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
    commit({ kind: 'edit', keepRefs: true })
  }

  // 编辑区内不发起拖拽（浏览器会把胶囊序列化成丢 @、多换行的文本）。拖入文本只取纯文本；文件交给外层 drop 处理（不在这里重复上传）
  const handleDrop = event => {
    if (event.dataTransfer?.files?.length) return
    event.preventDefault()
    const text = String(event.dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
    const doc = rootRef.current.ownerDocument
    let pos = doc.caretRangeFromPoint?.(event.clientX, event.clientY) ?? null
    const p = pos ? null : doc.caretPositionFromPoint?.(event.clientX, event.clientY)
    if (p) { pos = doc.createRange(); pos.setStart(p.offsetNode, p.offset) }
    rootRef.current.focus({ preventScroll: true })
    if (pos && rootRef.current.contains(pos.startContainer)) {
      const sel = doc.getSelection()
      sel.removeAllRanges()
      sel.addRange(pos)
    }
    if (text) replaceSelection(text, { kind: 'edit', force: true })
  }

  const handleMouseDown = event => {
    if (closestChip(event.target)) event.preventDefault()
  }

  const handleClick = event => {
    const chip = closestChip(event.target)
    if (!chip || !rootRef.current.contains(chip)) return
    const root = rootRef.current
    // × 只删这一个胶囊（同 Backspace）；该引用最后一个胶囊没了，上层才移除引用。键盘 Enter / 空格在 × 上也走这里
    if (event.target.closest('.ws-newspic-chip-x')) {
      event.preventDefault()
      event.stopPropagation()
      root.focus({ preventScroll: true })
      removeChip(chip)
      return
    }
    if (chip.hasAttribute('data-clickable')) { onChipOpen?.(chip.getAttribute('data-ref-id')); return }
    root.focus({ preventScroll: true })
    const range = root.ownerDocument.createRange()
    const next = chip.nextSibling
    // 放到胶囊后那个空格之后，接着打字不会贴住胶囊
    if (next?.nodeType === 3 && next.nodeValue[0] === ' ') range.setStart(next, 1)
    else range.setStartAfter(chip)
    range.collapse(true)
    const sel = root.ownerDocument.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    reportCaret()
  }

  return (
    <div
      ref={rootRef}
      className="ws-newspic-editor"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={placeholder || undefined}
      data-placeholder={placeholder}
      onInput={event => {
        if (composingRef.current || event.nativeEvent?.isComposing) return
        commit()
      }}
      onCompositionStart={() => {
        composingRef.current = true
        onComposingChange?.(true)
      }}
      onCompositionEnd={() => {
        composingRef.current = false
        // 组合期间外部改过 value：以外部为准重建；否则把输入法结果序列化一次
        if (pendingRef.current && propsRef.current.value !== lastTextRef.current) {
          pendingRef.current = false
          sync()
        } else {
          pendingRef.current = false
          commit()
        }
        onComposingChange?.(false)
      }}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onCopy={event => handleCopy(event, false)}
      onCut={event => handleCopy(event, true)}
      onDragStart={event => event.preventDefault()}
      onDrop={handleDrop}
      onMouseDown={handleMouseDown}
      onClick={handleClick}
      onFocus={() => onFocusChange?.(true)}
      onBlur={() => onFocusChange?.(false)}
    />
  )
})

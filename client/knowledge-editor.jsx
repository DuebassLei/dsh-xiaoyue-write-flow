import React from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, undo, redo, undoDepth, redoDepth } from '@codemirror/commands'
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { GFM } from '@lezer/markdown'
import { tags } from '@lezer/highlight'
import { Heading1, Heading2, Heading3, Bold, Italic, Strikethrough, Quote, List, ListOrdered, ListChecks, Code, SquareCode, Link2, Image, Table2, Minus, Undo2, Redo2, Search, Smile } from 'lucide-react'
import { formatMarkdown, continueBlock, indentLines } from './knowledge-format.js'
import { KnowledgeMarkdown } from './knowledge-markdown.jsx'
import { knowledgeOutline } from './knowledge-markdown.js'
import { clipboardImageFiles, imageMarkdown, isSupportedImage, uploadKnowledgeImage } from './knowledge-asset.js'
import { buildOutlineTree, visibleOutlineRows } from './knowledge-outline.js'
import { toast } from './state.js'

const EMOJIS = [
  '😀', '😄', '😁', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😋', '😜', '🤗', '🤔',
  '😐', '😴', '😢', '😭', '😤', '😡', '🥳', '😎', '🤓', '🤩', '🙃', '😬', '😳', '🥺', '😱', '🤯',
  '👍', '👎', '👌', '✌️', '🤝', '👏', '🙏', '💪', '👀', '🧠', '❤️', '💔', '💯', '✅', '❌', '⚠️',
  '⭐', '✨', '🔥', '💡', '🎯', '🚀', '🎉', '🎊', '🏆', '📌', '📎', '📝', '📖', '📚', '📊', '📈',
  '📅', '⏰', '⌛', '🔍', '🔗', '💻', '🖥️', '📱', '⌨️', '🖱️', '🗂️', '📁', '📂', '🗑️', '🔒', '🔑',
  '🛠️', '⚙️', '🧪', '🧩', '🌱', '🌿', '🍀', '☀️', '🌙', '🌈', '☁️', '🌊', '🍎', '☕', '🍵', '🎁',
]

const groups = [
  [['undo', '撤销', Undo2, 'z'], ['redo', '重做', Redo2, 'Shift-z']],
  [['h1', '一级标题', Heading1, '1'], ['h2', '二级标题', Heading2, '2'], ['h3', '三级标题', Heading3, '3']],
  [['bold', '加粗', Bold, 'b'], ['italic', '斜体', Italic, 'i'], ['strike', '删除线', Strikethrough]],
  [['bullet', '无序列表', List], ['ordered', '有序列表', ListOrdered], ['task', '任务列表', ListChecks], ['quote', '引用', Quote]],
  [['code', '行内代码', Code], ['fence', '代码块', SquareCode], ['link', '链接', Link2, 'k'], ['image', '插入图片（支持粘贴）', Image], ['table', '表格', Table2], ['rule', '分隔线', Minus]],
  [['find', '查找和替换', Search, 'f'], ['emoji', '插入表情', Smile]],
]
const commands = { undo, redo, find: openSearchPanel }
const shortcuts = groups.flat().filter(([action,,, key]) => key && !commands[action]).map(([action,,, key]) => ({
  key: `Mod-${key}`, run: view => formatMarkdown(view, action),
}))
const highlights = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700', color: 'var(--ink)' },
  { tag: tags.heading1, fontSize: '1.45em' },
  { tag: tags.heading2, fontSize: '1.24em' },
  { tag: tags.heading3, fontSize: '1.1em' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.quote, color: 'var(--ink2)' },
  { tag: [tags.processingInstruction, tags.url, tags.link, tags.monospace], color: 'var(--accent)' },
])
const phrases = EditorState.phrases.of({
  Find: '查找', Replace: '替换', next: '下一个', previous: '上一个', all: '全选',
  'match case': '区分大小写', regexp: '正则', 'by word': '全词', replace: '替换', 'replace all': '全部替换', close: '关闭',
})

function status(state) {
  const { head, from, to } = state.selection.main
  const line = state.doc.lineAt(head)
  return { row: line.number, column: head - line.from + 1, selected: to - from, length: state.doc.length, undo: undoDepth(state), redo: redoDepth(state) }
}

// 字数统计：中日韩字符按字计数，其余按英文单词计数。
function wordCount(text) {
  const cjk = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0
  const words = text.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[A-Za-z0-9'’_-]+/g)?.length ?? 0
  return cjk + words
}

// 光标所在标题：大纲栏用它高亮当前小节。取光标之前最后一个不超过三级的标题。
function activeHeading(doc, head, outline) {
  if (!outline.length) return -1
  let current = -1
  for (const entry of outline) {
    const from = doc.lineAt(entry.lineOffset).from
    if (from > head) break
    current = entry.index
  }
  return current
}

export function KnowledgeEditor({ source, preview, split = false, disabled, onChange, onAiAction }) {
  const host = React.useRef(null)
  const editor = React.useRef(null)
  const imageInput = React.useRef(null)
  const emojiPanel = React.useRef(null)
  const pasteRef = React.useRef(null)
  const [info, setInfo] = React.useState(null)
  const [emojiOpen, setEmojiOpen] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [aiPreview, setAiPreview] = React.useState(null)
  const [selection, setSelection] = React.useState(null)
  const uploadingRef = React.useRef(false)
  const [collapsedOutline, setCollapsedOutline] = React.useState(() => new Set())

  const outline = React.useMemo(() => {
    const entries = knowledgeOutline(source)
    const lines = source.replace(/\r\n?/g, '\n').split('\n')
    // 解析器给的是行下标，转成文档偏移，供光标定位和高亮。
    const offsets = []
    let offset = 0
    for (const text of lines) {
      offsets.push(offset)
      offset += text.length + 1
    }
    return entries.map((entry, index) => ({ ...entry, index, lineOffset: offsets[entry.line] ?? 0 }))
  }, [source])
  const words = React.useMemo(() => wordCount(source), [source])

  // updateListener 在 useLayoutEffect 里创建且只建一次，大纲通过 ref 透给它，避免重建编辑器。
  const outlineRef = React.useRef(outline)
  outlineRef.current = outline
  // 初始光标在文首，还没有标题被越过，不高亮。
  const [active, setActive] = React.useState(-1)
  // source 整体变化（切换文档、保存回填）后大纲重建，用当前光标重新定位高亮。
  React.useEffect(() => {
    if (!editor.current) return
    setActive(activeHeading(editor.current.state.doc, editor.current.state.selection.main.head, outline))
  }, [outline])

  // 同一篇文档的正文由编辑器管理，首次保存分配 ID 时不重建撤销栈。
  React.useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current, doc: source,
      extensions: [
        phrases, history(), markdown({ extensions: GFM }), syntaxHighlighting(highlights),
        search({ top: true }),
        keymap.of([
          { key: 'Enter', run: continueBlock },
          { key: 'Tab', run: view => indentLines(view) },
          { key: 'Shift-Tab', run: view => indentLines(view, true) },
          ...shortcuts, ...searchKeymap, ...historyKeymap, ...defaultKeymap,
        ]),
        EditorView.lineWrapping, placeholder('开始写 Markdown…'),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false' }),
        // 粘贴图片走上传接口，普通文本粘贴保持默认行为。
        EditorView.domEventHandlers({ paste: (event, view) => pasteRef.current?.(event, view) ?? false }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            setInfo(status(update.state))
            const range = update.state.selection.main
            setSelection(range.to > range.from ? { from: range.from, to: range.to } : null)
            setActive(activeHeading(update.state.doc, update.state.selection.main.head, outlineRef.current))
          }
        }),
      ],
    })
    editor.current = view
    setInfo(status(view.state))
    return () => view.destroy()
  }, [])

  function jumpTo(entry) {
    const view = editor.current
    if (!view) return
    const line = view.state.doc.lineAt(entry.lineOffset)
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true })
    view.focus()
    setActive(entry.index)
  }

  // 大纲按标题层级组树，可逐级折叠展开；折叠只影响侧栏显示，不影响正文。
  const outlineTree = React.useMemo(() => buildOutlineTree(outline, entry => entry.index), [outline])
  const outlineRows = React.useMemo(() => visibleOutlineRows(outlineTree, collapsedOutline), [outlineTree, collapsedOutline])
  const toggleOutline = key => setCollapsedOutline(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  // 编辑态大纲栏：点击把光标跳到对应标题，并高亮当前光标所在小节。
  function renderOutline() {
    if (!outline.length) return null
    return <nav className="kb-outline" aria-label="文档目录">
      <h3>目录</h3>
      <ul>
        {outlineRows.map(({ node: entry, depth, hasChildren, open }) => <li key={entry.index} className="kb-outline-row" style={{ paddingLeft: depth * 14 }}>
          {hasChildren
            ? <button type="button" className="kb-outline-toggle" aria-expanded={open}
              aria-label={open ? '折叠子标题' : '展开子标题'} title={open ? '折叠' : '展开'}
              disabled={disabled} onMouseDown={event => event.preventDefault()}
              onClick={() => toggleOutline(entry.index)}>{open ? '▾' : '▸'}</button>
            : <span className="kb-outline-spacer" aria-hidden="true" />}
          <button type="button" disabled={disabled}
            className={`kb-outline-link${entry.index === active ? ' is-on' : ''}`}
            title={entry.text || '（空标题）'}
            onClick={() => jumpTo(entry)}>
            {entry.text || `（第 ${entry.line + 1} 行）`}
          </button>
        </li>)}
      </ul>
    </nav>
  }

  const wasPreview = React.useRef(preview)
  React.useLayoutEffect(() => {
    host.current.inert = disabled
    if (!preview) {
      editor.current.requestMeasure()
      if (wasPreview.current && !disabled) editor.current.focus()
    }
    wasPreview.current = preview
  }, [disabled, preview])

  function insertText(text) {
    const view = editor.current
    if (!view) return
    const { from, to } = view.state.selection.main
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
    })
    view.focus()
  }

  // 上传选中的图片（粘贴或本地文件），成功后在光标处插入 Markdown 图片引用。
  async function uploadAndInsert(files) {
    const list = Array.from(files ?? []).filter(isSupportedImage)
    if (!list.length) {
      toast('仅支持 PNG、JPG、GIF、WebP 图片', true)
      return
    }
    if (disabled) return
    if (uploadingRef.current) {
      toast('图片正在上传，请稍候')
      return
    }
    uploadingRef.current = true
    setUploading(true)
    try {
      const parts = []
      for (const file of list) {
        const asset = await uploadKnowledgeImage(file)
        const name = String(file.name ?? '').replace(/\.[^.]+$/, '').trim()
        parts.push(imageMarkdown(asset, name || '图片'))
      }
      insertText(parts.join('\n'))
      toast(list.length > 1 ? `已插入 ${list.length} 张图片` : '图片已插入')
    } catch (error) {
      toast(error.message, true)
    } finally {
      uploadingRef.current = false
      setUploading(false)
    }
  }

  async function runAi(action) {
    const view = editor.current
    if (!view || !selection || disabled) return
    const text = view.state.doc.sliceString(selection.from, selection.to)
    try {
      const output = await onAiAction?.(action, text)
      if (typeof output === 'string' && output.trim()) setAiPreview({ from: selection.from, to: selection.to, action, original: text, output })
    } catch (error) {
      toast(error.message, true)
    }
  }

  function applyAi() {
    const view = editor.current
    if (!view || !aiPreview) return
    view.dispatch({ changes: { from: aiPreview.from, to: aiPreview.to, insert: aiPreview.output }, selection: { anchor: aiPreview.from + aiPreview.output.length } })
    setAiPreview(null)
    view.focus()
  }

  pasteRef.current = (event, view) => {
    const files = clipboardImageFiles(event)
    if (!files.length) return false
    event.preventDefault()
    if (!disabled) void uploadAndInsert(files)
    return true
  }

  // 表情面板：点外部或按 Escape 关闭；切换预览时也收起。
  React.useEffect(() => {
    if (!emojiOpen) return
    const onPointerDown = event => {
      if (emojiPanel.current?.contains(event.target)) return
      if (event.target?.closest?.('[data-emoji-toggle]')) return
      setEmojiOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape') setEmojiOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [emojiOpen])
  React.useEffect(() => {
    if (preview) setEmojiOpen(false)
  }, [preview])

  function run(action) {
    if (action === 'image') {
      if (!disabled && !uploading) imageInput.current?.click()
      return
    }
    if (action === 'emoji') {
      setEmojiOpen(open => !open)
      return
    }
    const view = editor.current
    if (!view) return
    view.focus()
    if (commands[action]) commands[action](view)
    else formatMarkdown(view, action)
  }

  return <>
    {!preview && <div role="group" aria-label="Markdown 工具栏" className="kb-tools">
      {groups.map(group => <div key={group[0][0]}>
        {group.map(([action, label, Icon, key]) => <button key={action} type="button" aria-label={label}
          title={key ? `${label} · Ctrl / ⌘ + ${key.replace('-', ' + ').toUpperCase()}` : label}
          data-emoji-toggle={action === 'emoji' ? '' : undefined}
          aria-haspopup={action === 'emoji' ? 'dialog' : undefined}
          aria-expanded={action === 'emoji' ? emojiOpen : undefined}
          disabled={disabled || ((action === 'undo' || action === 'redo') && !info?.[action])}
          onMouseDown={event => event.preventDefault()} onClick={() => run(action)}>
          <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
        </button>)}
      </div>)}
      {emojiOpen && <div className="kb-emoji-pop" ref={emojiPanel} role="dialog" aria-label="插入表情">
        {EMOJIS.map(emoji => <button key={emoji} type="button" title={emoji} aria-label={`插入表情 ${emoji}`}
          disabled={disabled} onMouseDown={event => event.preventDefault()}
          onClick={() => { insertText(emoji); setEmojiOpen(false) }}>{emoji}</button>)}
      </div>}
      <input ref={imageInput} hidden type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple
        onChange={event => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) void uploadAndInsert(files)
        }} />
    </div>}
    <div className={`kb-body${split ? ' is-split' : ''}`}>
      {!preview && selection && !aiPreview && <div className="kb-selection-tools"><button type="button" disabled={disabled} onClick={() => void runAi('edit')}>AI 编辑</button><button type="button" disabled={disabled} onClick={() => void runAi('polish')}>润色</button><button type="button" disabled={disabled} onClick={() => void runAi('summarize')}>总结</button></div>}
      {aiPreview && <div className="kb-ai-preview" role="dialog" aria-label="AI 结果预览"><strong>{aiPreview.action === 'edit' ? 'AI 编辑' : aiPreview.action === 'polish' ? '润色结果' : '总结结果'}</strong><div>{aiPreview.output}</div><button type="button" onClick={applyAi}>应用替换</button><button type="button" onClick={() => setAiPreview(null)}>取消</button></div>}
      <div className="kb-source" hidden={preview} ref={host} />
      {(preview || split) && <KnowledgeMarkdown source={source} showToc={preview || split} />}
      {!preview && !split && renderOutline()}
    </div>
    {info && <footer className="kb-status">
      <span>Markdown</span><span>约 {words.toLocaleString()} 字</span><span>{info.length.toLocaleString()} 字符</span>
      {uploading && <span>图片上传中…</span>}
      {!preview && <><span className="ws-grow" />{info.selected > 0 && <span>已选 {info.selected}</span>}<span>行 {info.row}，列 {info.column}</span></>}
    </footer>}
  </>
}

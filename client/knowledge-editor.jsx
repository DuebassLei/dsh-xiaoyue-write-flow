import React from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, undo, redo, undoDepth, redoDepth } from '@codemirror/commands'
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { GFM } from '@lezer/markdown'
import { tags } from '@lezer/highlight'
import { Heading1, Heading2, Heading3, Bold, Italic, Strikethrough, Quote, List, ListOrdered, ListChecks, Code, SquareCode, Link2, Image, Table2, Minus, Undo2, Redo2, Search } from 'lucide-react'
import { formatMarkdown } from './knowledge-format.js'
import { KnowledgeMarkdown } from './knowledge-markdown.jsx'

const groups = [
  [['undo', '撤销', Undo2, 'z'], ['redo', '重做', Redo2, 'Shift-z']],
  [['h1', '一级标题', Heading1], ['h2', '二级标题', Heading2], ['h3', '三级标题', Heading3]],
  [['bold', '加粗', Bold, 'b'], ['italic', '斜体', Italic, 'i'], ['strike', '删除线', Strikethrough]],
  [['bullet', '无序列表', List], ['ordered', '有序列表', ListOrdered], ['task', '任务列表', ListChecks], ['quote', '引用', Quote]],
  [['code', '行内代码', Code], ['fence', '代码块', SquareCode], ['link', '链接', Link2, 'k'], ['image', '图片链接', Image], ['table', '表格', Table2], ['rule', '分隔线', Minus]],
  [['find', '查找和替换', Search, 'f']],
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

export function KnowledgeEditor({ source, preview, disabled, onChange }) {
  const host = React.useRef(null)
  const editor = React.useRef(null)
  const [info, setInfo] = React.useState(null)
  // 同一篇文档的正文由编辑器管理，首次保存分配 ID 时不重建撤销栈。
  React.useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current, doc: source,
      extensions: [
        phrases, history(), markdown({ extensions: GFM }), syntaxHighlighting(highlights),
        search({ top: true }), keymap.of([...shortcuts, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
        EditorView.lineWrapping, placeholder('开始写 Markdown…'),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) setInfo(status(update.state))
        }),
      ],
    })
    editor.current = view
    setInfo(status(view.state))
    return () => view.destroy()
  }, [])

  const wasPreview = React.useRef(preview)
  React.useLayoutEffect(() => {
    host.current.inert = disabled
    if (!preview) {
      editor.current.requestMeasure()
      if (wasPreview.current && !disabled) editor.current.focus()
    }
    wasPreview.current = preview
  }, [disabled, preview])

  function run(action) {
    const view = editor.current
    view.focus()
    if (commands[action]) commands[action](view)
    else formatMarkdown(view, action)
  }

  return <>
    {!preview && <div role="group" aria-label="Markdown 工具栏" className="kb-tools">
      {groups.map(group => <div key={group[0][0]}>
        {group.map(([action, label, Icon, key]) => <button key={action} type="button" aria-label={label}
          title={key ? `${label} · Ctrl / ⌘ + ${key.replace('-', ' + ').toUpperCase()}` : label}
          disabled={disabled || ((action === 'undo' || action === 'redo') && !info?.[action])}
          onMouseDown={event => event.preventDefault()} onClick={() => run(action)}>
          <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
        </button>)}
      </div>)}
    </div>}
    <div className="kb-source" hidden={preview} ref={host} />
    {preview && <KnowledgeMarkdown source={source} />}
    {info && <footer className="kb-status">
      <span>Markdown</span><span>{info.length.toLocaleString()} 字符</span>
      {!preview && <><span className="ws-grow" />{info.selected > 0 && <span>已选 {info.selected}</span>}<span>行 {info.row}，列 {info.column}</span></>}
    </footer>}
  </>
}

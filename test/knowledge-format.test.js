import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { formatMarkdown, continueBlock, indentLines } from '../client/knowledge-format.js'

function run(text, from, to = from, action) {
  const state = EditorState.create({ doc: text, selection: { anchor: from, head: to } })
  const view = { state, dispatch(spec) { this.state = this.state.update(spec).state } }
  assert.equal(formatMarkdown(view, action), true)
  return { text: view.state.doc.toString(), selection: view.state.selection.main }
}

test('行内格式可包裹、连续执行可取消，空选区占位选中', () => {
  assert.equal(run('hello', 0, 5, 'bold').text, '**hello**')
  assert.equal(run('**hello**', 0, 9, 'bold').text, 'hello')
  const result = run('', 0, 0, 'italic')
  assert.equal(result.text, '*斜体*')
  assert.equal(result.selection.from, 1)
  assert.equal(result.selection.to, 3)
})

test('粗斜体可双向叠加和独立取消，选区保留正文', () => {
  for (const [initial, action, other] of [['**文字**', 'italic', '*文字*'], ['*文字*', 'bold', '**文字**']]) {
    const start = initial.indexOf('文')
    for (const [from, to] of [[start, start + 2], [0, initial.length]]) {
      const { text, selection } = run(initial, from, to, action)
      assert.equal(text, '***文字***')
      assert.equal(text.slice(selection.from, selection.to), '文字')
      assert.equal(run(text, selection.from, selection.to, action).text, initial)
      assert.equal(run(text, 0, text.length, action === 'bold' ? 'italic' : 'bold').text, other)
    }
  }
  assert.equal(run('2 * 3 * 4', 3, 6, 'italic').text, '2 ** 3 ** 4')
  assert.equal(run('***', 0, 3, 'italic').text, '*****')
})

test('块级命令处理多行、标题换级、序号递增', () => {
  assert.equal(run('a\nb', 0, 3, 'quote').text, '> a\n> b')
  assert.equal(run('# title', 0, 7, 'h1').text, 'title')
  assert.equal(run('# title', 0, 7, 'h2').text, '## title')
  assert.equal(run('a\nb', 0, 2, 'bullet').text, '- a\nb')
  assert.equal(run('**hello**', 2, 7, 'bold').text, 'hello')
  assert.equal(run('a\nb', 0, 3, 'ordered').text, '1. a\n2. b')
})

test('链接图片选中 URL，围栏、表格和分隔线', () => {
  const link = run('官网', 0, 2, 'link')
  assert.equal(link.text, '[官网](https://)')
  assert.equal(link.selection.from, 5)
  assert.equal(link.selection.to, 13)
  assert.equal(run('code', 0, 4, 'fence').text, '```\ncode\n```')
  const table = run('内容', 1, 1, 'table')
  assert.ok(table.text.startsWith('内容\n\n| 表头 | 内容 |\n| --- | --- |'))
  assert.equal(table.text.slice(table.selection.from, table.selection.to), '表头')
  assert.equal(run('x', 0, 1, 'rule').text, 'x\n\n---\n\n')
  assert.equal(run('', 0, 0, 'rule').text, '---\n\n')
})

function runCommand(text, from, to, command, ...args) {
  const state = EditorState.create({ doc: text, selection: { anchor: from, head: to } })
  const view = { state, dispatch(spec) { this.state = this.state.update(spec).state } }
  assert.equal(command(view, ...args), true)
  return { text: view.state.doc.toString(), selection: view.state.selection.main }
}

test('回车续写列表、任务列表、有序列表和引用', () => {
  assert.equal(runCommand('- 项目', 4, 4, continueBlock).text, '- 项目\n- ')
  assert.equal(runCommand('* 项目', 4, 4, continueBlock).text, '* 项目\n* ')
  assert.equal(runCommand('- [ ] 待办', 8, 8, continueBlock).text, '- [ ] 待办\n- [ ] ')
  assert.equal(runCommand('1. 第一', 5, 5, continueBlock).text, '1. 第一\n2. ')
  assert.equal(runCommand('3. 第三', 5, 5, continueBlock).text, '3. 第三\n4. ')
  assert.equal(runCommand('> 引用', 4, 4, continueBlock).text, '> 引用\n> ')
  const nested = runCommand('  - 缩进项', 7, 7, continueBlock)
  assert.equal(nested.text, '  - 缩进项\n  - ')
})

test('空列表项上回车退出列表，普通段落不拦截回车，选区不拦截', () => {
  const exit = runCommand('- ', 2, 2, continueBlock)
  assert.equal(exit.text, '')
  assert.equal(exit.selection.from, 0)
  assert.equal(runCommand('- [ ] ', 6, 6, continueBlock).text, '')
  assert.equal(continueBlock({ state: EditorState.create({ doc: '普通段落', selection: { anchor: 4 } }) }), false)
  assert.equal(continueBlock({ state: EditorState.create({ doc: '- 项目', selection: { anchor: 2, head: 4 } }) }), false)
})

test('Tab 整体缩进选区行，Shift-Tab 反向缩进', () => {
  const indent = runCommand('a\nb\nc', 0, 5, indentLines)
  assert.equal(indent.text, '  a\n  b\n  c')
  assert.deepEqual([indent.selection.from, indent.selection.to], [2, 11])
  const outdent = runCommand('  a\n  b', 0, 6, indentLines, true)
  assert.equal(outdent.text, 'a\nb')
  assert.deepEqual([outdent.selection.from, outdent.selection.to], [0, 2])
  assert.equal(indentLines({ state: EditorState.create({ doc: 'a\nb', selection: { anchor: 0, head: 3 } }) }, true), false)
})

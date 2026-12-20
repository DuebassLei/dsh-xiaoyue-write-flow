import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { formatMarkdown } from '../client/knowledge-format.js'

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

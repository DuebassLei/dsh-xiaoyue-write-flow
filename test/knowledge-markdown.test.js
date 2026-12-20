import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseInline, parseKnowledgeMarkdown, safeUrl } from '../client/knowledge-markdown.js'

test('知识库 Markdown：空内容与标题、段落、分隔线', () => {
  assert.deepEqual(parseKnowledgeMarkdown(''), [])
  const blocks = parseKnowledgeMarkdown('# 标题\n\n第一行\n第二行\n\n---\n\n副标题\n===')
  assert.deepEqual(blocks[0], { type: 'heading', level: 1, text: '标题' })
  assert.deepEqual(blocks[1], { type: 'paragraph', text: '第一行\n第二行' })
  assert.deepEqual(blocks[2], { type: 'hr' })
  assert.deepEqual(blocks[3], { type: 'heading', level: 1, text: '副标题' })
})

test('知识库 Markdown：围栏代码块保留原文并按语言标记', () => {
  const blocks = parseKnowledgeMarkdown('```js\nconst a = "<div>"\n```\n\n```\n纯文本\n```')
  assert.deepEqual(blocks[0], { type: 'code', lang: 'js', text: 'const a = "<div>"' })
  assert.deepEqual(blocks[1], { type: 'code', lang: '', text: '纯文本' })
})

test('知识库 Markdown：列表、嵌套、任务与有序起始序号', () => {
  const blocks = parseKnowledgeMarkdown('- [x] 完成\n  - 子项\n- [ ] 待办\n\n3. 第三\n4. 第四')
  assert.equal(blocks.length, 1)
  const [list] = blocks
  assert.equal(list.type, 'list')
  assert.equal(list.items.length, 4)
  assert.equal(list.items[0].checked, true)
  assert.equal(list.items[0].children[0].text, '子项')
  assert.equal(list.items[1].checked, false)
  assert.equal(list.items[2].ordered, true)
  assert.equal(list.items[2].number, 3)
})

test('知识库 Markdown：引用与表格', () => {
  const blocks = parseKnowledgeMarkdown('> 引用 **粗体**\n> 第二行\n\n| 名称 | 对齐 |\n| :--- | ---: |\n| a \\| b | 12 |')
  assert.equal(blocks[0].type, 'quote')
  assert.deepEqual(blocks[0].blocks[0], { type: 'paragraph', text: '引用 **粗体**\n第二行' })
  assert.equal(blocks[1].type, 'table')
  assert.deepEqual(blocks[1].header, ['名称', '对齐'])
  assert.deepEqual(blocks[1].align, ['left', 'right'])
  assert.deepEqual(blocks[1].rows, [['a | b', '12']])
})

test('知识库 Markdown：行内语法与链接图片', () => {
  const tokens = parseInline('**粗体** 和 __粗体__ 以及 *斜体* 还有 ~~删除~~ 和 `code`')
  const types = tokens.map(token => token.type)
  assert.ok(types.includes('strong'))
  assert.ok(types.includes('em'))
  assert.ok(types.includes('strike'))
  assert.ok(types.includes('code'))
  assert.deepEqual(parseInline('[官网](https://example.com)'), [{ type: 'link', url: 'https://example.com', title: '', children: [{ type: 'text', value: '官网' }] }])
  assert.deepEqual(parseInline('![图](https://example.com/a.png)'), [{ type: 'image', alt: '图', url: 'https://example.com/a.png' }])
  assert.deepEqual(parseInline('[x](javascript:evil)'), [{ type: 'text', value: 'x' }])
  assert.deepEqual(parseInline('![图](data:text/html,<svg>)'), [{ type: 'text', value: '图' }])
  assert.equal(safeUrl('mailto:a@b.com'), 'mailto:a@b.com')
  assert.equal(safeUrl('java\tscript:alert(1)'), null)
})

test('知识库 Markdown：三颗星嵌套粗斜体，不吞掉普通星号', () => {
  assert.deepEqual(parseInline('前***文字***后'), [
    { type: 'text', value: '前' },
    { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', value: '文字' }] }] },
    { type: 'text', value: '后' },
  ])
  for (const value of ['2 * 3 * 4', '***', '*** 普通 ***']) {
    assert.deepEqual(parseInline(value), [{ type: 'text', value }])
  }
  assert.deepEqual(parseInline('`***文字***`'), [{ type: 'code', value: '***文字***' }])
})

test('知识库 Markdown：原始 HTML 只作为文本，不做强调误判', () => {
  const blocks = parseKnowledgeMarkdown('<script>alert(1)</script>')
  assert.deepEqual(blocks, [{ type: 'paragraph', text: '<script>alert(1)</script>' }])
  assert.deepEqual(parseInline('a_b_c'), [{ type: 'text', value: 'a_b_c' }])
  assert.deepEqual(parseInline('\\*不是斜体\\*'), [{ type: 'text', value: '*不是斜体*' }])
})

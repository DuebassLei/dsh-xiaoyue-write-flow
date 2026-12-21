import test from 'node:test'
import assert from 'node:assert/strict'
import { renderFragment, plainMd } from '../vendor/layout/layout.js'
import { parseTableDirective, tableDirectiveAbove, renderTableSkin, TABLE_SKIN_IDS } from '../src/table-skin.js'
import { clipboardToMarkdownTable, htmlTableToMarkdown } from '../client/clipboard-table.js'

test('table-skin 解析 <!-- table --> 指令：皮肤白名单、caption/note/em/total', () => {
  const dir = parseTableDirective('<!-- table style=noir caption=测试 note=数据来源 em=2 total -->')
  assert.equal(dir.style, 'noir')
  assert.equal(dir.caption, '测试')
  assert.equal(dir.note, '数据来源')
  assert.equal(dir.em, 1)
  assert.equal(dir.total, true)
  assert.equal(parseTableDirective('<!-- table style=unknown -->').style, 'warm')
  assert.equal(parseTableDirective('普通段落'), null)
  assert.equal(parseTableDirective('<!-- table -->').style, 'warm')
})

test('table-skin 六套皮肤全部产出内联样式表格，em 列与汇总行生效', () => {
  for (const style of TABLE_SKIN_IDS) {
    const html = renderTableSkin(
      [['项目', 'A', 'B'], ['转化率', '12%', '18%'], ['合计', '30%', '40%']],
      { style, caption: '标题', note: '脚注', em: 1, total: true },
    )
    assert.match(html, /<table style="width:100%;border-collapse:collapse;/)
    assert.ok(html.includes('标题') && html.includes('脚注'), `${style} 应渲染 caption 与 note`)
    assert.ok(html.includes('border-top:2px solid'), `${style} 汇总行应有上边框`)
    assert.ok(html.includes('12%'), `${style} 应保留单元格内容`)
    assert.doesNotMatch(html, /class=/, `${style} 不应依赖 class`)
  }
})

test('排版引擎：指令行不进正文，紧邻表格按皮肤渲染，无指令时维持原表格', () => {
  const md = [
    '## 一张表看懂',
    '',
    '<!-- table style=ledger caption=账本 -->',
    '',
    '| 月份 | 订单 |',
    '| --- | --- |',
    '| 1月 | 120 |',
    '',
    '后续正文。',
  ].join('\n')
  const html = renderFragment(md, { style: 'std' })
  const body = typeof html === 'string' ? html : html.html ?? ''
  assert.ok(body.includes('#14231C'), 'ledger 皮肤应生效')
  assert.ok(body.includes('账本'), 'caption 应渲染')
  assert.doesNotMatch(body, /<!-- table/, '指令行不应出现在正文')
  assert.ok(body.includes('后续正文'), '后续正文不受影响')

  const plain = renderFragment('| 项目 | A |\n| --- | --- |\n| x | 1 |', { style: 'std' })
  const plainBody = typeof plain === 'string' ? plain : plain.html ?? ''
  assert.match(plainBody, /<table/)
})

test('tableDirectiveAbove：最多隔 2 个空行，隔段落则不生效', () => {
  const lines = ['<!-- table style=noir -->', '', '', '| a | b |', '| --- | --- |']
  assert.equal(tableDirectiveAbove(lines, 3)?.style, 'noir')
  const far = ['<!-- table style=noir -->', '', '', '', '| a | b |', '| --- | --- |']
  assert.equal(tableDirectiveAbove(far, 4), null)
  const blocked = ['<!-- table style=noir -->', '正文段落', '| a | b |', '| --- | --- |']
  assert.equal(tableDirectiveAbove(blocked, 2), null)
})

test('智能粘贴：HTML 表格 / TSV / CSV 转 Markdown，正文与单列不误转', () => {
  const html = '<table><tr><th>项目</th><th>数量</th></tr><tr><td>苹果</td><td>12</td></tr></table>'
  assert.equal(htmlTableToMarkdown(html), '| 项目 | 数量 |\n| --- | ---: |\n| 苹果 | 12 |')
  assert.match(clipboardToMarkdownTable({ text: '月份\t订单\n1月\t120' }), /^\| 月份 \| 订单 \|/)
  assert.match(clipboardToMarkdownTable({ text: '名称,价格\n杯子,29.9' }), /^\| 名称 \| 价格 \|/)
  assert.equal(clipboardToMarkdownTable({ text: '| a | b |\n| --- | --- |\n| 1 | 2 |' }), null)
  assert.equal(clipboardToMarkdownTable({ text: '普通段落\n第二行' }), null)
  assert.equal(clipboardToMarkdownTable({ html: '<p>没有表格</p>', text: '普通文本' }), null)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { svgCardScope, sameSvgSources } from '../src/svg-card-scope.js'
import { svgCardFit } from '../src/svg-card-fit.js'
import { resolveSvgSource } from '../src/svg-cards.js'

const blocks = (...texts) => texts.map((text, i) => ({ id: 'b' + i, text }))

test('智能取前后各三段，跳过媒体和已有动画，保留原文顺序及实际段号', () => {
  const rows = blocks('更早', '甲', '乙', '![图](https://example.com/img)', '丙', '当前', '丁', '```svg-steps 卡\n内容\n```', '戊', '己', '更晚')
  const source = svgCardScope(rows, 'b5')
  assert.deepEqual(source.scope.ids, ['b1', 'b2', 'b4', 'b5', 'b6', 'b8', 'b9'])
  assert.equal(source.label, '已选 7 段')
  assert.equal(source.count, 8)
  assert.equal(source.text, '甲\n\n乙\n\n丙\n\n当前\n\n丁\n\n戊\n\n己')
})
test('小节标题和分隔线阻断扩展，目标为标题时只读本节', () => {
  const rows = blocks('上一节', '## 本节', '甲', '乙', '---', '不相关')
  assert.deepEqual(svgCardScope(rows, 'b2').scope.ids, ['b2', 'b3'])
  assert.equal(svgCardScope(rows, 'b1').label, '第 2–4 段')
  assert.equal(svgCardScope(rows, 'b2', { mode: 'manual', ids: ['b0', 'b2'] }), null)
})
test('长段落和已有结构独立，只有短段落按需补足', () => {
  for (const text of ['文'.repeat(120), '> 原话', '- A\n- B', '| 字段 | 值 |\n| --- | --- |\n| A | B |']) {
    assert.deepEqual(svgCardScope(blocks('前', text, '后'), 'b1').scope.ids, ['b1'])
  }
  assert.deepEqual(svgCardScope(blocks('远', '甲'.repeat(125), '选中', '乙'.repeat(125), '远'), 'b2').scope.ids, ['b1', 'b2', 'b3'])
})
test('手动允许跳选，拒绝漏选锚点、重复、伪造和换序；单段不会附加相邻内容', () => {
  const rows = blocks('以前花了 40 分钟。', '无关', '现在只要 10 分钟。')
  const source = svgCardScope(rows, 'b2', { mode: 'manual', ids: ['b2','b0'] })
  assert.deepEqual(source.scope.ids, ['b0', 'b2'])
  assert.equal(svgCardFit(source.text).choices[0].kind, 'svg-bars')
  const single = svgCardScope(rows, 'b2', { mode: 'single' })
  assert.equal(single.text, rows[2].text)
  assert.ok(!sameSvgSources(source.scope, single.scope))
  for (const ids of [['b0'], ['b2','b2'], ['missing','b2'], ['b2','b0']]) {
    assert.throws(() => resolveSvgSource({ blocks: rows }, 'b2', { mode: 'manual', ids }), /范围发生变化/)
  }
})
test('过长的手选素材明确报错，智能扩展不会挤掉插入段落', () => {
  const rows = blocks('长'.repeat(5001), '当前')
  assert.equal(svgCardScope(rows, 'b1').text, '当前')
  assert.equal(svgCardScope(rows, 'b0').truncated, true)
  assert.throws(() => resolveSvgSource({ blocks: rows }, 'b1', { mode: 'manual', ids: ['b0','b1'] }), /5000/)
})

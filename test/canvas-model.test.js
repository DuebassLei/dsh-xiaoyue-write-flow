// test/canvas-model.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ANNOTATION_COLORS, canvasReducer, createCanvasState, defaultsFor, hitTest, nextLabelNumber } from '../client/canvas-model.js'

const base = () => createCanvasState({ width: 1200, height: 720 })

test('defaultsFor 按短边自适应尺寸', () => {
  assert.deepEqual(defaultsFor(1200, 720), { stroke: 3, r: 20, size: 33 })
  assert.equal(ANNOTATION_COLORS[0], '#C9643E')
})

test('添加、更新、删除图层并选中', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 10, y: 10, w: 100, h: 50 } })
  const id = state.layers[0].id
  assert.equal(state.selectedId, id)
  assert.equal(state.layers[0].color, '#C9643E')
  state = canvasReducer(state, { type: 'update', id, patch: { w: 200 } })
  assert.equal(state.layers[0].w, 200)
  state = canvasReducer(state, { type: 'remove', id })
  assert.equal(state.layers.length, 0)
  assert.equal(state.selectedId, null)
})

test('编号标签自动递增，删除中间编号后取最大值 + 1', () => {
  let state = base()
  for (let i = 0; i < 3; i++) state = canvasReducer(state, { type: 'add', layer: { type: 'label', x: i * 50, y: 0 } })
  assert.deepEqual(state.layers.map(layer => layer.n), [1, 2, 3])
  state = canvasReducer(state, { type: 'remove', id: state.layers[1].id })
  assert.equal(nextLabelNumber(state.layers), 4)
})

test('撤销 / 重做；新操作清空重做栈；拖动合并为一步', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 0, y: 0, w: 10, h: 10 } })
  const id = state.layers[0].id
  state = canvasReducer(state, { type: 'update', id, patch: { x: 5 }, transient: true })
  state = canvasReducer(state, { type: 'update', id, patch: { x: 9 }, transient: true })
  state = canvasReducer(state, { type: 'commit' })
  assert.equal(state.past.length, 2)
  state = canvasReducer(state, { type: 'undo' })
  assert.equal(state.layers[0].x, 0)
  state = canvasReducer(state, { type: 'redo' })
  assert.equal(state.layers[0].x, 9)
  state = canvasReducer(state, { type: 'undo' })
  state = canvasReducer(state, { type: 'add', layer: { type: 'text', x: 1, y: 1, text: '看这里' } })
  assert.equal(state.future.length, 0)
})

test('hitTest 优先命中最上层', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 0, y: 0, w: 100, h: 100 } })
  state = canvasReducer(state, { type: 'add', layer: { type: 'label', x: 50, y: 50 } })
  assert.equal(hitTest(state.layers, 50, 50).type, 'label')
  assert.equal(hitTest(state.layers, 2, 50).type, 'rect')
  assert.equal(hitTest(state.layers, 600, 600), null)
})

test('空文字图层提交时被移除', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'text', x: 1, y: 1, text: '' } })
  state = canvasReducer(state, { type: 'commit-text', id: state.layers[0].id })
  assert.equal(state.layers.length, 0)
})

test('编号画框与打码图层：自动顺延编号、可命中内部、隐藏图层跳过命中', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 100, y: 100, w: 120, h: 80, numbered: true } })
  assert.equal(state.layers[0].n, 1)
  state = canvasReducer(state, { type: 'add', layer: { type: 'label', x: 300, y: 100 } })
  assert.equal(state.layers[1].n, 2)
  assert.equal(hitTest(state.layers, 100, 100).id, state.layers[0].id)
  state = canvasReducer(state, { type: 'add', layer: { type: 'mosaic', x: 400, y: 200, w: 80, h: 40 } })
  assert.equal(hitTest(state.layers, 440, 220).type, 'mosaic')
  state = canvasReducer(state, { type: 'update', id: state.layers[2].id, patch: { hidden: true } })
  assert.equal(hitTest(state.layers, 440, 220), null)
})

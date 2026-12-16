// test/canvas-mask.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brushRadius, maskBounds, paintStrokes, strokesToRects } from '../client/canvas-mask.js'

test('brushRadius 跟随短边并可调', () => {
  assert.equal(brushRadius(2400, 1200), 50)
  assert.equal(brushRadius(2400, 1200, 2), 100)
  assert.equal(brushRadius(100, 100, 0.1), 4)
})

test('maskBounds 计算涂抹范围，空涂抹与纯橡皮返回 null', () => {
  assert.equal(maskBounds([]), null)
  assert.equal(maskBounds([{ points: [[10, 10]], r: 8, erase: true }]), null)
  assert.deepEqual(maskBounds([{ points: [[10, 10], [20, 30]], r: 5 }]), { x: 5, y: 5, w: 20, h: 30 })
})

test('矩形涂抹转成统一的笔画结构并忽略橡皮笔画', () => {
  assert.deepEqual(
    strokesToRects([{ rect: { x: 1, y: 2, w: 3, h: 4 } }, { rect: { x: 5, y: 6, w: 7, h: 8 }, erase: true }]),
    [{ x: 1, y: 2, w: 3, h: 4 }],
  )
})

test('paintStrokes 对橡皮笔画使用 destination-out 并在后续画笔切回 source-over', () => {
  const ops = []
  const ctx = {
    globalCompositeOperation: 'source-over',
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() { ops.push(this.globalCompositeOperation) },
    fillRect() { ops.push(this.globalCompositeOperation) },
  }
  paintStrokes(ctx, [
    { points: [[10, 10], [20, 20]], r: 5 },
    { points: [[15, 15]], r: 6, erase: true },
    { rect: { x: 0, y: 0, w: 10, h: 10 } },
  ], '#000')
  assert.deepEqual(ops, ['source-over', 'destination-out', 'source-over'])
})

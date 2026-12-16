// test/image-meta.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { detectImageFormat, imageDimensions } from '../src/image-meta.js'

const png = (width, height) => PNG.sync.write({ width, height, data: Buffer.alloc(width * height * 4, 255) })
const jpg = (width, height) => jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 128) }, 80).data

test('识别 PNG / JPEG 格式与尺寸', () => {
  assert.equal(detectImageFormat(png(3, 2)), 'png')
  assert.equal(detectImageFormat(jpg(4, 5)), 'jpeg')
  assert.deepEqual(imageDimensions(png(3, 2)), { format: 'png', width: 3, height: 2 })
  assert.deepEqual(imageDimensions(jpg(4, 5)), { format: 'jpeg', width: 4, height: 5 })
})

test('其他格式返回 null', () => {
  assert.equal(detectImageFormat(Buffer.from('GIF89a......')), null)
  assert.equal(imageDimensions(Buffer.from('nope')), null)
})

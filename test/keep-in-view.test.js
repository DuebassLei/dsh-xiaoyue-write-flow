import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitPopover } from '../client/keep-in-view.js'

const bounds = { left: 80, right: 380 }

test('fitPopover leaves a popover that fits alone', () => {
  assert.deepEqual(fitPopover({ left: 100, right: 136 }, 200, bounds, 'left'), {})
  assert.deepEqual(fitPopover({ left: 300, right: 336 }, 200, bounds, 'right'), {})
})

test('fitPopover flips to the other side when that fits', () => {
  assert.deepEqual(fitPopover({ left: 300, right: 336 }, 200, bounds, 'left'), { left: 'auto', right: '0px' })
  assert.deepEqual(fitPopover({ left: 90, right: 126 }, 200, bounds, 'right'), { left: '0px', right: 'auto' })
})

test('fitPopover shifts with a left offset when neither side fits', () => {
  assert.deepEqual(fitPopover({ left: 180, right: 216 }, 280, bounds, 'left'), { left: '-80px', right: 'auto' })
})

test('fitPopover caps width to the bounds', () => {
  assert.deepEqual(fitPopover({ left: 200, right: 236 }, 400, bounds, 'left'), { left: '-120px', right: 'auto', maxWidth: '300px' })
})

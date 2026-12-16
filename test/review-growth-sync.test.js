import { test } from 'node:test'
import assert from 'node:assert/strict'

test('G2 把新增集合纳入三方合并', async () => {
  const { growthKeys } = await import('../src/review-growth/sync.js')
  assert.ok(growthKeys.includes('draftReferences'))
  assert.equal(new Set(growthKeys).size, growthKeys.length)
})

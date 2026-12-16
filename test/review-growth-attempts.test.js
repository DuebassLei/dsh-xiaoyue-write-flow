import { test } from 'node:test'
import assert from 'node:assert/strict'

test('G4 创建主尝试，保留其他计划', async () => {
  const { newAttemptFields } = await import('../src/review-growth/attempts.js')
  assert.equal(newAttemptFields('w', 'reads7').adoption, 'pending')
  assert.throws(() => newAttemptFields('w', 'totalLikes'))
})

test('G6 实际采用、撤销与未试', async () => {
  const { recordUse } = await import('../src/review-growth/attempts.js')
  const row = { draftId: 'd', revision: 1 }
  assert.equal(recordUse(row, 'used', ' 先写实测 ').actual, '先写实测')
  assert.equal(recordUse(row, 'skipped', '').adoption, 'skipped')
  assert.equal(recordUse({ ...row, adoption: 'used', actual: '改法' }, 'pending', '').adoption, 'pending')
  assert.throws(() => recordUse({}, 'used', ''))
})

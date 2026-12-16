import { test } from 'node:test'
import assert from 'node:assert/strict'

test('G9 让今日台和复盘使用同一状态', async () => {
  const { progressCode, PROGRESS_LABELS } = await import('../src/review-growth/progress.js')
  const x = { draftId: 'd', adoption: 'used' }
  assert.equal(progressCode(x, true, false), 'missing')
  assert.equal(progressCode({ ...x, adoption: 'skipped' }, true, true), 'skipped')
  assert.equal(progressCode({ ...x, result: 'observe' }, true, true), 'judged')
  assert.equal(progressCode({ draftId: null }, false, false), 'unlinked')
  assert.equal(progressCode({ draftId: 'd' }, true, true), 'confirm')
  assert.equal(progressCode(x, false, false), 'waiting')
  assert.equal(progressCode(x, true, true), 'ready')
  assert.equal(progressCode(x, false, false, { draftMissing: true }), 'missing-draft')
  assert.equal(PROGRESS_LABELS.ready, '可以对照')
  assert.equal(PROGRESS_LABELS.confirm, '待确认')
})

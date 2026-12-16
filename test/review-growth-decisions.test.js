import { test } from 'node:test'
import assert from 'node:assert/strict'

test('G10 保存判断与不可变快照', async () => {
  const { decisionSnapshot, isDecisionStale, evidenceSignature } = await import('../src/review-growth/decisions.js')
  const x = { id: 'e', adoption: 'used', actual: '首段放结果', primaryMetric: 'reads7', action: '原计划' }
  const pair = { before: 3, after: 7, delta: 4 }
  const record = decisionSnapshot(x, pair, 'repeat', '再试一次')
  pair.after = 99
  assert.equal(record.pair.after, 7)
  assert.equal(record.basis, 'data')
  assert.equal(decisionSnapshot(x, null, 'observe', '等明细').basis, 'self')
  assert.throws(() => decisionSnapshot({ ...x, adoption: 'pending' }, pair, 'repeat', 'ok'))
  assert.throws(() => decisionSnapshot(x, pair, 'bad', 'ok'))
  assert.throws(() => decisionSnapshot(x, pair, 'repeat', 'a'.repeat(501)))

  // 单纯导入时间不同但窗口与数值相同：不标过时；数值变化才标过时
  const frozen = decisionSnapshot(x, { before: 700, after: 900, delta: 200 }, 'repeat', '有帮助', {
    sourceWindow: { reads: 700, shares: 7, shareRate: 0.01, dates: ['2026-11-01'] },
    targetWindow: { reads: 900, shares: 9, shareRate: 0.01, dates: ['2026-11-10'] },
  })
  assert.equal(isDecisionStale(frozen, {
    currentPair: { before: 700, after: 900, delta: 200 },
    sourceWindow: { reads: 700, shares: 7, shareRate: 0.01, dates: ['2026-11-01'] },
    targetWindow: { reads: 900, shares: 9, shareRate: 0.01, dates: ['2026-11-10'] },
  }), false)
  assert.equal(isDecisionStale(frozen, {
    currentPair: { before: 700, after: 950, delta: 250 },
    sourceWindow: { reads: 700, shares: 7, shareRate: 0.01, dates: ['2026-11-01'] },
    targetWindow: { reads: 950, shares: 9, shareRate: 9 / 950, dates: ['2026-11-10'] },
  }), true)
  assert.equal(
    evidenceSignature({ primaryMetric: 'reads7', pair: { before: 700, after: 900, delta: 200 } }),
    evidenceSignature({ primaryMetric: 'reads7', pair: { before: 700, after: 900, delta: 200 } }),
  )
})

test('G11 展开对照、继续观察与再试', async () => {
  const { retryPlan } = await import('../src/review-growth/decisions.js')
  const { formatMetricDelta } = await import('../src/review-growth/comparison.js')
  const old = { id: 'e', methodId: 'm', action: '短开头', result: 'repeat', draftId: 'old', primaryMetric: 'reads7', part: '开头' }
  const next = retryPlan(old)
  assert.equal(next.methodId, 'm')
  assert.equal(next.previousExperimentId, 'e')
  assert.equal(next.draftId, null)
  assert.equal(next.result, null)
  assert.equal(next.adoption, 'pending')
  assert.equal(next.actual, '')
  // 历史记录无 methodId 时，首次再试固定原 id 作为 methodId
  const legacy = retryPlan({ id: 'legacy_1', action: '先放截图' })
  assert.equal(legacy.methodId, 'legacy_1')
  // 走查原稿分享比例 5.92%、新稿 5.40% -> 显示 −0.52 个百分点
  assert.equal(formatMetricDelta('shareRate', 0.0540 - 0.0592), '−0.52 个百分点')
})

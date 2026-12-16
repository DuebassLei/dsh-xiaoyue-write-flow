import { test } from 'node:test'
import assert from 'node:assert/strict'

function makeDaily(publishedAt, days = 7, { reads = 10, shares = 1, channel = '全部' } = {}) {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(`${publishedAt}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + i)
    return { date: d.toISOString().slice(0, 10), channel, reads, shares }
  })
}

test('G8 统一首七天对照与缺失原因', async () => {
  const { compareWeek } = await import('../src/review-growth/comparison.js')
  const d = {
    publishedAt: '2026-12-29',
    daily: makeDaily('2026-12-29', 7, { reads: 10, shares: 1 }),
  }
  assert.equal(compareWeek(d, d, 'shareRate').delta, 0)
  assert.equal(compareWeek(d, { ...d, daily: d.daily.slice(1) }, 'reads7').reason, '新稿缺首周数据')
  assert.equal(compareWeek(d, d, 'completion').delta, null)
})

test('G8 扩展：跨月跨年、零阅读、缺分享、缺具体日期、重复冲突日、其他渠道混入、同稿排除与多候选歧义', async () => {
  const { compareWeek, missingWeekDates, resolveExperimentPair, formatMetricDelta } = await import('../src/review-growth/comparison.js')

  // 跨年（2026-12-29 至 2027-01-04）+ 混入其他渠道
  const crossYearA = {
    key: 'detA', articleKey: 'artA', draftId: 'dA', publishedAt: '2026-12-29', importedAt: '2027-01-10T00:00:00Z',
    daily: [
      ...makeDaily('2026-12-29', 7, { reads: 100, shares: 6 }),
      { date: '2026-12-29', channel: '朋友圈', reads: 999, shares: 99 },
    ],
  }
  const crossYearB = {
    key: 'detB', articleKey: 'artB', draftId: 'dB', publishedAt: '2027-01-28', importedAt: '2027-02-10T00:00:00Z',
    daily: makeDaily('2027-01-28', 7, { reads: 200, shares: 10 }),
  }
  const readsCmp = compareWeek(crossYearA, crossYearB, 'reads7')
  assert.equal(readsCmp.before, 700)
  assert.equal(readsCmp.after, 1400)
  assert.equal(readsCmp.delta, 700)
  assert.equal(formatMetricDelta('reads7', readsCmp.delta), '+700')

  const shareCmp = compareWeek(crossYearA, crossYearB, 'shareRate')
  assert.equal(Number((shareCmp.delta * 100).toFixed(2)), -1)
  assert.equal(formatMetricDelta('shareRate', shareCmp.delta), '−1.00 个百分点')

  // 正常零阅读：reads7 正常算 0，shareRate 因分母为零不算差值
  const zeroReads = { publishedAt: '2026-12-01', daily: makeDaily('2026-12-01', 7, { reads: 0, shares: 0 }) }
  assert.equal(compareWeek(crossYearA, zeroReads, 'reads7').delta, -700)
  assert.equal(compareWeek(crossYearA, zeroReads, 'shareRate').delta, null)
  assert.equal(compareWeek(crossYearA, zeroReads, 'shareRate').reason, '分享数据缺失或阅读为零')

  // 缺分享字段
  const noShares = { publishedAt: '2026-12-01', daily: makeDaily('2026-12-01', 7, { reads: 10, shares: null }) }
  assert.equal(compareWeek(crossYearA, noShares, 'shareRate').reason, '分享数据缺失或阅读为零')

  // 缺第 7 天：列出具体缺日
  const missingDay7 = { publishedAt: '2026-12-29', daily: makeDaily('2026-12-29', 6, { reads: 10, shares: 1 }) }
  const miss = missingWeekDates(crossYearA, missingDay7)
  assert.deepEqual(miss.targetMissing, ['2027-01-04'])
  assert.match(miss.reason, /2027-01-04/)

  // 同一天多个「全部」渠道行值冲突：不算差值
  const conflict = {
    publishedAt: '2026-12-29',
    daily: [
      ...makeDaily('2026-12-29', 7, { reads: 10, shares: 1 }),
      { date: '2026-12-30', channel: '全部', reads: 99, shares: 1 },
    ],
  }
  const conflictCmp = compareWeek(crossYearA, conflict, 'reads7')
  assert.equal(conflictCmp.delta, null)
  assert.deepEqual(conflictCmp.targetConflicts, ['2026-12-30'])

  // 同稿排除
  const sameDraftPair = resolveExperimentPair({
    experiment: { id: 'e1', sourceKey: 'detA', draftId: 'dA' },
    source: crossYearA,
    details: [crossYearA],
    drafts: [{ id: 'dA', title: '原稿' }],
  })
  assert.equal(sameDraftPair.next, null)

  // 多篇不同发表记录绑定同一草稿：判歧义，不擅自猜测
  const dupTarget = { ...crossYearB, key: 'detB2', articleKey: 'artB2', importedAt: '2027-02-11T00:00:00Z' }
  const ambiguous = resolveExperimentPair({
    experiment: { id: 'e2', sourceKey: 'detA', draftId: 'dB' },
    source: crossYearA,
    details: [crossYearA, crossYearB, dupTarget],
    drafts: [{ id: 'dA', title: '原稿' }, { id: 'dB', title: '新稿' }],
  })
  assert.equal(ambiguous.next, null)
  assert.equal(ambiguous.ambiguousTargets.length, 2)
})

test('G12 单篇明细快照口径对照（导出日龄核验、边界 3 天 vs 4 天、零值与停留秒数）', async () => {
  const { snapshotDifference, compareSnapshot, formatMetricDelta } = await import('../src/review-growth/comparison.js')
  const a = { value: 0.1134, definition: 'completion', ageDays: 9 }
  assert.equal(snapshotDifference(a, { ...a, ageDays: 5 }).delta, null)
  assert.equal(snapshotDifference(a, { ...a, ageDays: 15 }).delta, null)
  // 边界：相差 3 天允许算差，相差 4 天拒绝算差
  assert.notEqual(snapshotDifference(a, { ...a, value: 0.1402, ageDays: 12 }).delta, null)
  assert.equal(snapshotDifference(a, { ...a, value: 0.1402, ageDays: 13 }).delta, null)
  assert.equal(snapshotDifference(a, { ...a, definition: 'openRate', ageDays: 10 }).reason, '指标口径不一致')
  assert.equal(snapshotDifference({ ...a, ageDays: null }, { ...a, ageDays: 10 }).reason, '缺少发表日或导出日龄')
  const ok = snapshotDifference(a, { ...a, value: 0.1402, ageDays: 10 })
  assert.equal((ok.delta * 100).toFixed(2), '2.68')
  assert.equal(ok.basis, 'snapshot')

  // 零值与停留秒数通过 compareSnapshot + detailExportAgeDays 核验
  const srcDet = {
    publishedAt: '2026-10-01',
    window: { from: '2026-10-01', to: '2026-10-10' }, // ageDays = 9
    metrics: [{ label: '完读率', value: 0.1134 }, { label: '平均停留时长', value: 120 }],
    conversion: [{ label: '送达人数', value: 1000 }, { label: '公众号消息阅读人数', value: 0 }],
    daily: [],
  }
  const nxtDet = {
    publishedAt: '2026-10-10',
    window: { from: '2026-10-10', to: '2026-10-20' }, // ageDays = 10
    metrics: [{ label: '完读率', value: 0.1402 }, { label: '平均停留时长', value: 155 }],
    conversion: [{ label: '送达人数', value: 1000 }, { label: '公众号消息阅读人数', value: 50 }],
    daily: [],
  }
  const compCmp = compareSnapshot(srcDet, nxtDet, 'completion')
  assert.equal(compCmp.sourceAgeDays, 9)
  assert.equal(compCmp.targetAgeDays, 10)
  assert.equal(formatMetricDelta('completion', compCmp.delta), '+2.68 个百分点')
  const durCmp = compareSnapshot(srcDet, nxtDet, 'duration')
  assert.equal(formatMetricDelta('duration', durCmp.delta), '+35 秒')
  const openCmp = compareSnapshot(srcDet, nxtDet, 'openRate')
  assert.equal(openCmp.before, 0)
  assert.equal(formatMetricDelta('openRate', openCmp.delta), '+5.00 个百分点')
})

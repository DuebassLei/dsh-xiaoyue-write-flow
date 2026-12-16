import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasCelebrated, initialPhase, markCelebrated, qualityMilestone, qualityProgress, qualityVerdict, shouldCount } from '../client/quality-progress-model.js'

const prev = { round: 1, overall: { human: 52, suspect: 40, ai: 8 }, source: 'pdf', flagged: 6 }
const z = extra => ({ round: 2, source: 'pdf', overall: { human: 68, suspect: 30, ai: 2 }, previous: prev, recovered: 4, flagged: 2, unmatched: 0, ...extra })

test('第一轮、没有 previous 的旧稿，不显示', () => {
  assert.equal(qualityProgress({ round: 1, previous: null, recovered: 0 }), null)
  assert.equal(qualityProgress({ round: 3, overall: { human: 70 } }), null)
  assert.equal(qualityProgress(undefined), null)
})

test('人工占比上升：给数字和那句话', () => {
  const p = qualityProgress(z())
  assert.deepEqual(p, { fromRound: 1, toRound: 2, human: { from: 52, to: 68 }, rising: true, recovered: 4, remaining: 2, unmatched: 0, line: '这一轮，读起来更像你了。' })
})

test('全部通过：换成通过那句', () => {
  assert.equal(qualityProgress(z({ flagged: 0 })).line, '这一篇，读起来是你自己了。')
})

test('持平或下降：只给数字，不说话', () => {
  const flat = qualityProgress(z({ overall: { human: 52.5 } }))
  assert.equal(flat.rising, false)
  assert.equal(flat.line, '')
  assert.equal(qualityProgress(z({ overall: { human: 40 } })).line, '')
})

test('口径不同或缺占比：不比占比，只报修好几段', () => {
  const p = qualityProgress(z({ source: 'api' }))
  assert.equal(p.human, null)
  assert.equal(p.recovered, 4)
  assert.equal(p.line, '')
  assert.equal(qualityProgress(z({ overall: null })).human, null)
  assert.equal(qualityProgress(z({ source: 'api', recovered: 0 })), null)
})

test('还剩几段按检测那一刻算，事后点保留或一键处理不会变成全部通过', () => {
  const p = qualityProgress(z({ flagged: 2 }))
  assert.equal(p.remaining, 2)
  assert.equal(p.line, '这一轮，读起来更像你了。')
  assert.equal(qualityProgress(z({ flagged: 0 })).line, '这一篇，读起来是你自己了。')
})

test('第一轮就 0 标红：一稿过', () => {
  assert.deepEqual(qualityMilestone({ round: 1, flagged: 0, unmatched: 0, previous: null }),
    { tier: 'full', seal: '一稿过', celebrate: true, line: '这一篇，读起来是你自己了。' })
})

test('改到 0 标红：全文人工', () => {
  assert.equal(qualityMilestone(z({ flagged: 0 })).seal, '全文人工')
})

test('上一轮已经全过，再测还全过：印章在，不再庆祝', () => {
  const m = qualityMilestone(z({ flagged: 0, previous: { ...prev, flagged: 0, unmatched: 0 } }))
  assert.deepEqual([m.tier, m.celebrate], ['full', false])
})

test('有对不上的段，或旧稿没记 unmatched：不给大档', () => {
  assert.equal(qualityMilestone(z({ flagged: 0, unmatched: 2 }))?.tier, 'rise')
  assert.equal(qualityMilestone({ round: 1, flagged: 0, previous: null }), null)
})

test('口径换成 API 也照给大档', () => {
  assert.equal(qualityMilestone(z({ flagged: 0, source: 'api' })).tier, 'full')
})

test('进步了：小档，没印章', () => {
  assert.deepEqual(qualityMilestone(z()), { tier: 'rise', seal: null, celebrate: true, line: '这一轮，读起来更像你了。' })
})

test('没进步：null', () => {
  assert.equal(qualityMilestone(z({ overall: prev.overall, recovered: 0 })), null)
})

test('结论：有对不上的段时提示复测', () => {
  assert.equal(qualityVerdict({ flagCount: 0, retestCount: 0, zhuque: { round: 2, unmatched: 3 } }), '还有 3 段没对上，复测一次')
  assert.equal(qualityVerdict({ flagCount: 2, retestCount: 0, zhuque: { round: 2, unmatched: 3 } }), '2 段待处理')
  assert.equal(qualityVerdict({ flagCount: 0, retestCount: 1, zhuque: { round: 2 } }), '1 段待复测')
  assert.equal(qualityVerdict({ flagCount: 0, retestCount: 0, zhuque: { round: 0 } }), '还没检测')
  assert.equal(qualityVerdict({ flagCount: 0, retestCount: 0, zhuque: { round: 2, unmatched: 0 } }), '这一轮都通过了')
})

test('庆祝记忆：同一次不重播，新一轮重播；存储坏了不抛错', () => {
  const store = new Map()
  const s = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  assert.equal(hasCelebrated('a', 't1', s), false)
  markCelebrated('a', 't1', s)
  assert.equal(hasCelebrated('a', 't1', s), true)
  assert.equal(hasCelebrated('a', 't2', s), false)
  const broken = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
  assert.equal(hasCelebrated('a', 't1', broken), false)
  assert.doesNotThrow(() => markCelebrated('a', 't1', broken))
})

test('0 标红但有对不上的段：不说全部通过，只说更像你了', () => {
  const p = qualityProgress(z({ flagged: 0, unmatched: 1 }))
  assert.deepEqual([p.remaining, p.unmatched, p.line], [0, 1, '这一轮，读起来更像你了。'])
  assert.equal(qualityMilestone(z({ flagged: 0, unmatched: 1 })).line, '这一轮，读起来更像你了。')
})

test('上一轮 0 标红但有对不上的段，这一轮第一次真全过：要庆祝', () => {
  const m = qualityMilestone(z({ flagged: 0, previous: { ...prev, flagged: 0, unmatched: 3 } }))
  assert.deepEqual([m.tier, m.celebrate], ['full', true])
})

test('开播前的初始阶段：看不见就等，不提前记成已庆祝；没有 IO 或减少动态直接终态', () => {
  const store = new Map()
  const s = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  const base = { articleId: 'a', lastAt: 't1', milestone: { celebrate: true }, reducedMotion: false, canObserve: true, storage: s }
  assert.equal(initialPhase(base), 'pending')
  assert.equal(hasCelebrated('a', 't1', s), false, '还没看见，不能记成庆祝过')
  assert.equal(initialPhase({ ...base, canObserve: false }), 'done')
  assert.equal(initialPhase({ ...base, reducedMotion: true }), 'done')
  assert.equal(initialPhase({ ...base, milestone: { celebrate: false } }), 'done')
  markCelebrated('a', 't1', s)
  assert.equal(initialPhase(base), 'done')
})

test('只在人工占比上升时滚数字，下降不滚', () => {
  assert.equal(shouldCount(qualityProgress(z())), true)
  assert.equal(shouldCount(qualityProgress(z({ overall: { human: 40, suspect: 50, ai: 10 } }))), false)
  assert.equal(shouldCount(null), false)
})

test('有对不上的段：小档文案照给，但不庆祝', () => {
  const m = qualityMilestone(z({ flagged: 0, unmatched: 2 }))
  assert.deepEqual([m.tier, m.celebrate, m.line], ['rise', false, '这一轮，读起来更像你了。'])
})

test('只修好段、人工特征没涨：没有可播的东西，不庆祝（不白白消耗这次）', () => {
  const m = qualityMilestone(z({ overall: { human: 50, suspect: 42, ai: 8 }, recovered: 2, flagged: 1 }))
  assert.deepEqual([m.tier, m.celebrate, m.line], ['rise', false, ''])
})

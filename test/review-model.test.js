import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  STAGE_ACTIONS, STAGE_LABELS, articleVerdicts, buildGaps, dayNote, experimentProgress, latestDetails, overviewLine, patternProgress, safeWindow, scoreFeedback, trendSeries, verdictLabel,
} from '../client/review-model.js'

const row = (key, reads, extra = {}) => ({ key, title: key, reads, publishedAt: '2026-11-03', hook: null, ...extra })
const detail = (articleKey, reads7, extra = {}) => {
  const publishedAt = extra.publishedAt ?? '2026-11-03'
  const daily = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(publishedAt) ? publishedAt + 'T00:00:00Z' : '2026-11-03T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + i)
    return { date: d.toISOString().slice(0, 10), channel: '全部', reads: Math.floor(reads7 / 7) + (i === 0 ? reads7 % 7 : 0), shares: 1 }
  })
  return {
    key: 'd-' + articleKey + '-' + reads7, title: articleKey, articleKey, topic: null, publishedAt, importedAt: '2026-11-20T00:00:00Z', daily,
    metrics: [{ label: '完读率', value: 0.5 }, { label: '阅读', value: 100 }, { label: '分享', value: 5 }],
    conversion: [{ label: '送达人数', value: 1000 }, { label: '公众号消息阅读人数', value: 60 }],
    ...extra,
  }
}
const pool = (n, reads, extra = {}) => Array.from({ length: n }, (_, i) => detail('p' + reads + '-' + i, reads, extra))
const verdict = (rows, details, key) => articleVerdicts(rows, details).get(key)

test('没有明细的文章是 none，不进任何中位数', () => {
  const rows = ['a', 'b', 'c', 'd'].map(k => row(k, 100))
  const v = articleVerdicts(rows, [detail('b', 1000), detail('c', 1000), detail('d', 1000)])
  assert.equal(v.get('a').kind, 'none')
  assert.equal(v.get('a').detail, null)
  assert.equal(v.get('b').kind, 'unjudged')
})

test('7 天数据不完整是 partial', () => {
  const d = detail('a', 700)
  d.daily = d.daily.slice(0, 5)
  assert.equal(verdict([row('a', 1)], [d, ...pool(3, 1000)], 'a').kind, 'partial')
})

test('publishedAt 无效或 daily 不是数组：partial，不抛错，也不进池', () => {
  assert.doesNotThrow(() => {
    for (const extra of [{ publishedAt: '2026-13-45' }, { publishedAt: 'bad' }, { daily: undefined }]) {
      const bad = detail('a', 700, extra)
      assert.equal(verdict([row('a', 1)], [bad, ...pool(3, 1000)], 'a').kind, 'partial')
      assert.equal(safeWindow(bad), null)
    }
  })
  const polluted = [detail('a', 700), ...pool(2, 1000), detail('x', 1, { daily: undefined })]
  assert.equal(verdict([row('a', 1)], polluted, 'a').kind, 'unjudged')
})

test('对照池不足 3 篇是 unjudged', () => {
  assert.equal(verdict([row('a', 1)], [detail('a', 700), ...pool(2, 1000)], 'a').kind, 'unjudged')
})

test('比池中位低 30% 及以上是 low，高 10% 以上是 high，其余 near', () => {
  const run = reads7 => verdict([row('a', 1)], [detail('a', reads7), detail('b', 1000), detail('c', 1000), detail('d', 1000)], 'a')
  assert.equal(run(700).kind, 'low')
  assert.equal(run(700).delta, -0.3)
  assert.equal(run(1101).kind, 'high')
  assert.equal(run(1050).kind, 'near')
  assert.equal(run(700).reads7, 700)
  assert.equal(run(700).median, 1000)
})

test('同题材够 3 篇时用同题材中位数，sameTopic 为 true', () => {
  const details = [detail('a', 1300, { topic: 'AI' }), ...pool(3, 2000, { topic: 'AI' }), ...pool(3, 500, { topic: '生活' })]
  const v = verdict([row('a', 1)], details, 'a')
  assert.equal(v.kind, 'low')
  assert.equal(v.median, 2000)
  assert.equal(v.sameTopic, true)
})

test('同一篇两份明细只取最新导入的一份', () => {
  const old = detail('b', 9000, { importedAt: '2026-11-01T00:00:00Z' })
  const fresh = detail('b', 1000, { importedAt: '2026-11-10T00:00:00Z' })
  assert.equal(latestDetails([old, fresh]).get('b'), fresh)
  const v = articleVerdicts([row('b', 1), row('a', 1)], [old, fresh, detail('a', 1000), detail('c', 1000), detail('d', 1000)])
  assert.equal(v.get('b').reads7, 1000)
  assert.equal(v.get('a').median, 1000)
})

test('articleKey 为空的明细不进对照池', () => {
  const blanks = [1, 2, 3].map(i => detail('', 1000, { key: 'blank' + i }))
  assert.equal(verdict([row('a', 1)], [detail('a', 700), ...blanks, detail('b', 1000)], 'a').kind, 'unjudged')
})

test('卡点：比中位低 20% 及以上且最低的一环', () => {
  const low = detail('a', 700, { conversion: [{ label: '送达人数', value: 1000 }, { label: '公众号消息阅读人数', value: 24 }] })
  const v = verdict([row('a', 1)], [low, ...pool(3, 1000)], 'a')
  assert.equal(v.kind, 'low')
  assert.equal(v.stuck, 'open')
  assert.equal(v.stuckState, 'stuck')
  assert.deepEqual(v.stages.map(s => s.id), ['open', 'read', 'share'])
  assert.equal(v.stages[0].median, 0.06)
})

test('三环都没低到 20%：stuckState even', () => {
  const v = verdict([row('a', 1)], [detail('a', 700), ...pool(3, 1000)], 'a')
  assert.equal(v.stuck, null)
  assert.equal(v.stuckState, 'even')
})

test('三环都不足 3 份可比：stuckState thin', () => {
  const sparse = { metrics: [], conversion: [] }
  const v = verdict([row('a', 1)], [detail('a', 700, sparse), ...pool(3, 1000, sparse)], 'a')
  assert.equal(v.kind, 'low')
  assert.equal(v.stuckState, 'thin')
  assert.ok(v.stages.every(s => s.median === null))
})

test('非 low 的 stuck 为 null，stages 照算', () => {
  const v = verdict([row('a', 1)], [detail('a', 1000), ...pool(3, 1000)], 'a')
  assert.equal(v.kind, 'near')
  assert.equal(v.stuck, null)
  assert.equal(v.stuckState, null)
  assert.equal(v.stages.length, 3)
  assert.equal(v.stages[2].value, 0.05)
})

test('verdictLabel 文案', () => {
  assert.deepEqual(verdictLabel({ kind: 'none' }), { text: '缺明细', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'partial' }), { text: '明细不满 7 天', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'unjudged' }), { text: '', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'high', delta: 0.894, sameTopic: false }), { text: '高于中位 +89%', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'high', delta: 0.2, sameTopic: true }), { text: '高于同题材中位 +20%', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'near', sameTopic: false }), { text: '接近中位', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: 'open', stuckState: 'stuck' }), { text: '卡在打开', bad: true })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: null, stuckState: 'even' }), { text: '偏低 · 各环节接近平时', bad: true })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: null, stuckState: 'thin' }), { text: '偏低 · 明细不够比较', bad: true })
  assert.equal(STAGE_LABELS.share, '分享')
})

test('overviewLine 第一行跟范围', () => {
  const base = { count: 6, avgReads: 2170, verdicts: [], hasTendency: true }
  assert.equal(overviewLine({ ...base, range: '30' }).first, '这期发了 6 篇，平均阅读 2,170。')
  assert.equal(overviewLine({ ...base, range: 'all' }).first, '一共发了 6 篇，平均阅读 2,170。')
  assert.deepEqual(overviewLine({ ...base, range: '30', count: 0 }), { first: '这个范围里没有发文。', second: '' })
})

test('overviewLine 第二行按顺序取第一个成立的', () => {
  const base = { count: 6, avgReads: 2170, range: '30', hasTendency: true }
  const low = stuck => ({ kind: 'low', stuck })
  const second = verdicts => overviewLine({ ...base, verdicts }).second
  assert.equal(second([low('open'), low('open')]), '有 2 篇明显偏低，都卡在打开。')
  assert.equal(second([low('open')]), '有 1 篇明显偏低，卡在打开。')
  assert.equal(second([low('open'), low('read')]), '有 2 篇明显偏低。')
  assert.equal(second([{ kind: 'none' }, { kind: 'partial' }, { kind: 'unjudged' }]), '导入更多单篇明细后，才能看出哪篇偏低。')
  assert.equal(second([{ kind: 'near' }, { kind: 'high' }, { kind: 'near' }]), '判断过的 3 篇里，没有明显掉队的。')
  assert.deepEqual(overviewLine({ ...base, verdicts: [], hasTendency: false }), { first: '', second: '导入账号统计后，可以看到这期整体和每篇对比。' })
})

test('buildGaps 类型顺序和排序', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' }
  const rows = [row('a', 100), row('b', 900), row('c', 500, { hook: 'H1' }), row('d', 50, { hook: 'H1' })]
  const details = [
    detail('c', 1000, { topic: 'AI' }), detail('d', 1000),
    detail('', 1000, { key: 'loose' }),
    detail('z', 1000, { publishedAt: '2026-10-01' }),
  ]
  const unmatched = [row('u', 5)]
  const gaps = buildGaps({ rows, details, unmatched, range })
  assert.deepEqual(gaps.map(g => g.type), ['detail-missing', 'detail-missing', 'detail-unlinked', 'unmatched', 'topic', 'hook'])
  assert.deepEqual(gaps.filter(g => g.type === 'detail-missing').map(g => g.row.key), ['b', 'a'])
  assert.equal(gaps.find(g => g.type === 'detail-unlinked').detail.key, 'loose')
  assert.deepEqual(gaps.find(g => g.type === 'topic').items.map(d => d.articleKey), ['d'])
  assert.deepEqual(gaps.find(g => g.type === 'hook').items.map(r => r.key), ['a', 'b'])
  assert.equal(buildGaps({ rows: [], details: [detail('', 1000, { key: 'solo', manual: true })], unmatched: [], range: null }).length, 0)
  assert.equal(buildGaps({ rows, details, unmatched, range: null }).find(g => g.type === 'topic').items.length, 2)
  assert.deepEqual(buildGaps({ rows: [row('c', 1, { hook: 'H' })], details: [detail('c', 1000, { topic: 'AI' })], unmatched: [], range: null }), [])
})

test('scoreFeedback 四种符号组合和默认', () => {
  assert.equal(scoreFeedback(1, 1), '阅读和分享比例均高于同类中位数。可以从这篇的读者需求出发，试写一篇续篇。')
  assert.equal(scoreFeedback(-1, 1), '阅读低于同类中位数，分享比例高于中位数。下一篇可保留核心内容，试一个更具体的标题切口。')
  assert.equal(scoreFeedback(1, -1), '阅读高于同类中位数，分享比例偏低。对照开头兑现标题承诺的速度，以及正文有没有读者愿意转给别人的结果。')
  assert.equal(scoreFeedback(-1, -1), '阅读和分享比例都低于同类中位数。先和一篇表现较好的同类稿比选题切口，再决定是否继续写这个题。')
  assert.equal(scoreFeedback(0, 1), '对照同类稿的标题和开头，挑一个差异留到下一篇验证。')
  assert.equal(STAGE_ACTIONS.open, '下一篇同题材稿可以只改标题的具体承诺，再观察公众号消息打开比例。')
})

test('trendSeries 跳过 reads 为空的日子并按日期排序', () => {
  const daily = [
    { date: '2026-11-03', reads: 300, shares: 5 },
    { date: '2026-11-01', reads: 100, shares: null },
    { date: '2026-11-02', reads: null, shares: 4 },
    { date: '2026-11-04', reads: 'x', shares: 1 },
    { date: '2026-11-05', reads: 0, shares: 0 },
  ]
  const s = trendSeries(daily, [])
  assert.deepEqual(s.points.map(p => p.date), ['2026-11-01', '2026-11-03', '2026-11-05'])
  assert.deepEqual(s.points[1], { date: '2026-11-03', reads: 300, shares: 5 })
  assert.equal(s.max, 300)
  assert.deepEqual(trendSeries([], []), { points: [], max: 0, markers: [] })
  assert.deepEqual(trendSeries(undefined, undefined), { points: [], max: 0, markers: [] })
})

test('trendSeries 只标出图内日期范围里的发文日，同日合并', () => {
  const daily = ['2026-11-01', '2026-11-02', '2026-11-03'].map((date, i) => ({ date, reads: i * 10, shares: 0 }))
  const articles = [
    { title: '早于范围', publishedAt: '2026-10-31' },
    { title: 'B', publishedAt: '2026-11-02' },
    { title: 'A', publishedAt: '2026-11-01' },
    { title: 'C', publishedAt: '2026-11-02' },
    { title: 'C', publishedAt: '2026-11-02' },
    { title: '晚于范围', publishedAt: '2026-11-04' },
    { title: '坏日期', publishedAt: null },
  ]
  assert.deepEqual(trendSeries(daily, articles).markers, [
    { date: '2026-11-01', titles: ['A'] },
    { date: '2026-11-02', titles: ['B', 'C'] },
  ])
})

test('dayNote 当天优先，其次前一天，都没有返回空串', () => {
  const markers = [{ date: '2026-11-24', titles: ['一个人做公众号的发布流程'] }]
  assert.equal(dayNote('2026-11-24', markers), '发了《一个人做公众号的发布流程》')
  assert.equal(dayNote('2026-11-25', markers), '前一天发了《一个人做公众号的发布流程》')
  assert.equal(dayNote('2026-11-27', markers), '')
  assert.equal(dayNote('2026-12-01', [{ date: '2026-11-30', titles: ['A', 'B'] }]), '前一天发了《A》、《B》')
  assert.equal(dayNote('bad', markers), '')
})

test('patternProgress 计数和顺序', () => {
  const rows = Array.from({ length: 6 }, (_, i) => row('r' + i, 100, {
    hook: i < 2 ? 'H1' : null, banner: i === 3 ? '' : null, skin: i === 5 ? { style: 's', theme: 't' } : null,
  }))
  assert.deepEqual(patternProgress(rows), [
    { id: 'hook', label: '标题套路', unit: '已标', done: 2, total: 6 },
    { id: 'banner', label: '开头横幅', unit: '有记录', done: 0, total: 6 },
    { id: 'skin', label: '正文皮肤', unit: '有记录', done: 1, total: 6 },
  ])
  assert.deepEqual(patternProgress([]).map(p => [p.done, p.total]), [[0, 0], [0, 0], [0, 0]])
})

test('experimentProgress 七种统一状态：已判断 / 本次没试 / 待关联 / 稿件已删 / 待确认 / 待发表 / 待补数据 / 可以对照', () => {
  const source = detail('a', 700, { key: 'src', draftId: 'd0' })
  const next = detail('b', 900, { key: 'nxt', draftId: 'd1', publishedAt: '2026-11-10', importedAt: '2026-11-25T00:00:00Z' })
  const drafts = [
    { id: 'd0', title: '原稿', publishedAt: '2026-11-03' },
    { id: 'd1', title: '已发新稿', publishedAt: '2026-11-10' },
    { id: 'd2', title: '未发新稿', publishedAt: null },
  ]
  const state = experiment => experimentProgress({ experiment, source, details: [source, next], drafts })
  assert.equal(state({ id: 'e', draftId: null }).status, '待关联')
  assert.equal(state({ id: 'e', draftId: 'd1', adoption: 'skipped' }).status, '本次没试')
  assert.equal(state({ id: 'e', draftId: 'd1', result: 'repeat' }).status, '值得再试')
  assert.equal(state({ id: 'e', draftId: 'd_gone', adoption: 'used' }).code, 'missing-draft')
  assert.equal(state({ id: 'e', draftId: 'd1' }).status, '待确认')
  assert.equal(state({ id: 'e', draftId: 'd2', adoption: 'used' }).status, '待发表')
  const ready = state({ id: 'e', draftId: 'd1', adoption: 'used' })
  assert.equal(ready.code, 'ready')
  assert.equal(ready.status, '可以对照')
  assert.equal(ready.savedDraft.title, '已发新稿')
  assert.equal(ready.next.detail.key, 'nxt')
  assert.equal(ready.sourceWindow.reads, 700)
  assert.equal(experimentProgress({ experiment: { id: 'e', draftId: 'd1', adoption: 'used' }, source, details: [source], drafts }).status, '待补数据')
  assert.equal(experimentProgress({ experiment: { id: 'e', draftId: 'd1', adoption: 'used' }, source: undefined, details: [next], drafts }).status, '待补数据')
  assert.equal(experimentProgress({ experiment: null, draftId: 'd1', source, details: [source, next], drafts }).next.detail.key, 'nxt')

  // Task 8：同一天多个全部渠道行冲突不算差值，多个不同发表明细对应同稿标歧义
  const conflicted = detail('b', 900, { key: 'nxt-bad', draftId: 'd1', publishedAt: '2026-11-10' })
  conflicted.daily.push({ date: '2026-11-10', channel: '全部', reads: 9999, shares: 1 })
  assert.equal(experimentProgress({ experiment: { id: 'e', draftId: 'd1', adoption: 'used' }, source, details: [source, conflicted], drafts }).next, null)
  const next2 = detail('c', 1200, { key: 'nxt2', draftId: 'd1', publishedAt: '2026-11-12', importedAt: '2026-11-26T00:00:00Z' })
  const ambig = experimentProgress({ experiment: { id: 'e', draftId: 'd1', adoption: 'used' }, source, details: [source, next, next2], drafts })
  assert.equal(ambig.next, null)
  assert.equal(ambig.ambiguousTargets.length, 2)
  assert.equal(ambig.status, '多篇候选待手选')
})

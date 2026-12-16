import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atOn } from '../src/schedule-time.js'
import { buildWeek, countdown, firstOpenDay, overdueElsewhere, safeDayKey, sortDock } from '../client/schedule-week-model.js'

const now = new Date(atOn('2026-12-02', 21, 20)).getTime()
const WEEK = '2026-11-30'
const rd = (done = 5, total = 5) => ({ done, total, items: [] })
const sched = (id, day, h = 20, extra = {}) => ({ id, title: id, readiness: rd(), scheduledFor: atOn(day, h, 0), ...extra })
const pub = (id, day, h = 9, extra = {}) => ({ id, title: id, readiness: rd(), publishedAt: atOn(day, h, 0), ...extra })
const build = (articles, placeholders = [], weekKey = WEEK) => buildWeek({ articles, placeholders, weekKey, now })

test('safeDayKey 对无效日期返回 null', () => {
  assert.equal(safeDayKey('not-a-date'), null)
  assert.equal(safeDayKey(undefined), null)
  assert.equal(safeDayKey(null), null)
  assert.equal(safeDayKey(atOn('2026-12-02', 20, 0)), '2026-12-02')
})

test('buildWeek 跳过发表时间无效的稿件而不抛错', () => {
  const week = build([{ id: 'bad', title: 'bad', readiness: rd(), publishedAt: 'not-a-date' }, sched('ok', '2026-12-03')])
  assert.equal(week.days.length, 7)
  assert.ok(week.days.every(d => d.entries.every(e => e.draft.id !== 'bad')))
  assert.equal(week.counts.scheduled, 1)
})

test('buildWeek 同一天里稿件按时间排在前，占位在后', () => {
  const placeholder = { id: 'p1', title: 'p', targetDate: '2026-12-03' }
  const week = build([sched('b', '2026-12-03', 20), pub('a', '2026-12-03', 9)], [placeholder])
  const day = week.days.find(d => d.key === '2026-12-03')
  assert.deepEqual(day.entries.map(e => e.kind), ['published', 'scheduled'])
  assert.equal(day.placeholders.length, 1)
  assert.equal(day.empty, false)
})

test('buildWeek 本周空着只算今天起', () => {
  const week = build([sched('x', '2026-12-03')])
  assert.equal(week.counts.emptyAhead, 4)
  assert.equal(week.days[0].countsAhead, false)
  assert.equal(week.days[2].isToday, true)
  assert.equal(week.isCurrent, true)
  assert.equal(week.isPast, false)
})

test('buildWeek 过去的周 emptyAhead 为 0，未来周七天都算', () => {
  const past = build([], [], '2026-11-23')
  assert.equal(past.isPast, true)
  assert.equal(past.counts.emptyAhead, 0)
  const future = build([], [], '2026-12-07')
  assert.equal(future.isPast, false)
  assert.equal(future.isCurrent, false)
  assert.equal(future.counts.emptyAhead, 7)
})

test('buildWeek 过点与计数', () => {
  const week = build([sched('late', '2026-12-01', 20), sched('arch', '2026-12-01', 21, { archivedAt: atOn('2026-12-01', 22, 0) }), pub('done', '2026-12-02', 9)])
  const tue = week.days[1]
  assert.equal(tue.entries.length, 1)
  assert.equal(tue.entries[0].overdue, true)
  assert.equal(week.counts.overdue, 1)
  assert.equal(week.counts.scheduled, 1)
  assert.equal(week.counts.published, 1)
  assert.equal(week.days[2].entries[0].overdue, false)
})

test('overdueElsewhere 只算其他周并跳到最近的一周', () => {
  const articles = [sched('w17', '2026-11-17'), sched('w24', '2026-11-24', 18), sched('w24b', '2026-11-26', 18), sched('here', '2026-12-01')]
  const r = overdueElsewhere({ articles: articles.filter(a => a.id !== 'w24b'), placeholders: [], weekKey: WEEK, now })
  assert.deepEqual(r, { count: 2, targetWeekKey: '2026-11-23', firstId: 'w24' })
  const r2 = overdueElsewhere({ articles, placeholders: [], weekKey: WEEK, now })
  assert.equal(r2.firstId, 'w24')
  assert.equal(overdueElsewhere({ articles: [sched('here', '2026-12-01'), sched('later', '2026-12-05')], placeholders: [], weekKey: WEEK, now }), null)
})

test('overdueElsewhere 计入过期占位', () => {
  const r = overdueElsewhere({ articles: [], placeholders: [{ id: 'p', targetDate: '2026-11-20' }, { id: 'q', targetDate: '2026-12-05' }], weekKey: WEEK, now })
  assert.equal(r.count, 1)
  assert.equal(r.targetWeekKey, '2026-11-16')
  assert.equal(r.firstId, 'p')
})

test('firstOpenDay 取今天起第一个空日，没有就今天', () => {
  const week = build([sched('x', '2026-12-02')])
  assert.equal(firstOpenDay(week, '2026-12-02'), '2026-12-03')
  const full = build(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map(d => sched(d, d)).concat(pub('m', '2026-11-30')))
  assert.equal(firstOpenDay(full, '2026-12-02'), '2026-12-02')
  assert.equal(firstOpenDay(build([sched('s', '2026-12-02')], [{ id: 'p', targetDate: '2026-12-03' }]), '2026-12-02'), '2026-12-04')
})

test('sortDock 就绪在前且稳定', () => {
  const a = { id: 'a', readiness: rd(2) }, b = { id: 'b', readiness: rd() }, c = { id: 'c', readiness: rd(1) }, d = { id: 'd', readiness: rd() }
  assert.deepEqual(sortDock([a, b, c, d]).map(x => x.id), ['b', 'd', 'a', 'c'])
})

test('countdown 文案', () => {
  assert.equal(countdown(new Date(now + 30 * 60000).toISOString(), now), '还有 30 分钟')
  assert.equal(countdown(new Date(now + 130 * 60000).toISOString(), now), '还有 2 小时 10 分')
  assert.equal(countdown(new Date(now - 1000).toISOString(), now), '现在')
})

test('buildWeek 排期时间无效但发表时间有效的稿件落在发表那天', () => {
  const week = build([pub('p', '2026-12-03', 9, { scheduledFor: 'not-a-date' })])
  const day = week.days.find(d => d.key === '2026-12-03')
  assert.deepEqual(day.entries.map(e => e.draft.id), ['p'])
  assert.equal(week.counts.published, 1)
})

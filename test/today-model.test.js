import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildArchiveSlips, buildToday, buildTodayDeskVoice, formatDeskDateline, pickDailySlipIndex, proofMetric, summarizeTodayProof, todayHeadline, todayJump, todayTone, TODAY_LIMIT } from '../client/today-model.js'

const now = new Date(2026, 11, 2, 10, 0).getTime() // 本地 2026-12-02 10:00
const at = (d, h = 20) => new Date(2026, 11, d, h, 0).toISOString()
const ready = { done: 5, total: 5 }
const half = { done: 2, total: 5 }
const draft = (id, extra = {}) => ({ id, title: `稿 ${id}`, readiness: half, review: 0, archivedAt: null, scheduledFor: null, publishedAt: null, ...extra })

test('过点与今日排期按时间升序排在最前', () => {
  const { items } = buildToday({ now, articles: [
    draft('t', { scheduledFor: at(2, 20) }),
    draft('o2', { scheduledFor: at(1, 20) }),
    draft('o1', { scheduledFor: at(1, 8) }),
    draft('later', { scheduledFor: at(3, 20) }),
  ] })
  assert.deepEqual(items.map(i => i.id), ['overdue:o1', 'overdue:o2', 'today:t'])
  assert.deepEqual(items.map(i => i.label), ['过点待确认', '过点待确认', '今日要发'])
  assert.equal(items[0].note, '已过点，等你确认是否发出')
  assert.equal(items[2].note, '今天 20:00 发')
  assert.deepEqual(items[0].action, { type: 'schedule', draftId: 'o1' })
})

test('标红按段数降序，就绪未排期合并成一条', () => {
  const { items } = buildToday({ now, articles: [
    draft('r1', { review: 2 }), draft('r2', { review: 5 }),
    draft('g1', { readiness: ready }), draft('g2', { readiness: ready }),
    draft('g3', { readiness: ready, scheduledFor: at(9) }),
  ] })
  assert.deepEqual(items.map(i => i.id), ['review:r2', 'review:r1', 'ready'])
  assert.deepEqual(items.map(i => i.label), ['标红待处理', '标红待处理', '就绪未排期'])
  assert.equal(items[0].note, '5 段标红待处理')
  assert.deepEqual(items[0].action, { type: 'quality', draftId: 'r2' })
  assert.equal(items[2].title, '2 篇已就绪')
  assert.equal(items[2].note, '还没排期')
  assert.deepEqual(items[2].action, { type: 'schedule' })
})

test('只有一篇就绪时标题用稿件标题', () => {
  const { items } = buildToday({ now, articles: [draft('g1', { readiness: ready })] })
  assert.equal(items[0].title, '稿 g1')
})

test('备稿占位：三天内与已过期才提醒，商单带前缀', () => {
  const bag = (id, targetDate, type = 'topic') => ({ id, title: `袋 ${id}`, type, targetDate })
  const { items } = buildToday({ now, articles: [], placeholders: [
    bag('far', '2026-12-06'), bag('soon', '2026-12-05', 'sponsored'), bag('today', '2026-12-02'), bag('late', '2026-11-30'),
  ] })
  assert.deepEqual(items.map(i => i.id), ['bag-due:late', 'bag-due:today', 'bag-due:soon'])
  assert.equal(items[0].label, '备稿临期')
  assert.equal(items[0].note, '目标日已过 2 天')
  assert.equal(items[1].note, '目标日就是今天')
  assert.equal(items[2].note, '商单 · 还有 3 天到目标日')
  assert.deepEqual(items[2].action, { type: 'bag', bagId: 'soon' })
})

test('归档、已发布、坏日期都不产生条目，也不抛错', () => {
  const { items, total } = buildToday({ now, insights: null, articles: [
    draft('a', { archivedAt: at(1), scheduledFor: at(1), review: 3 }),
    draft('p', { publishedAt: at(1), scheduledFor: at(1), review: 3 }),
    draft('bad', { scheduledFor: 'not-a-date' }),
  ], placeholders: [{ id: 'x', title: 'x', type: 'topic', targetDate: 'oops' }] })
  assert.deepEqual(items, [])
  assert.equal(total, 0)
})

test('超过上限时截断并保留总数', () => {
  const articles = Array.from({ length: 9 }, (_, i) => draft(`o${i}`, { scheduledFor: at(1, i + 1) }))
  const { items, total } = buildToday({ now, articles })
  assert.equal(TODAY_LIMIT, 6)
  assert.equal(items.length, 6)
  assert.equal(total, 9)
})

test('缺省参数可用', () => {
  assert.deepEqual(buildToday({}), { items: [], total: 0 })
})

const days = (from, n) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i)
  return { date: d.toISOString().slice(0, 10), channel: '全部', reads: 100, shares: 5 }
})
const detail = (key, draftId, publishedAt, n = 7) => ({ key, draftId, publishedAt, daily: days(publishedAt, n) })

test('发布满 7 天且趋势表认得、又没有明细的稿件提醒导数据', () => {
  const articles = [
    draft('old', { publishedAt: at(-8) }),               // 11-22，满 7 天
    draft('fresh', { publishedAt: at(1) }),              // 12-01，不满 7 天
    draft('has', { publishedAt: at(-8) }),               // 已有明细
    draft('unknown', { publishedAt: at(-8) }),           // 趋势表没对上
    draft('ancient', { publishedAt: new Date(2026, 9, 1).toISOString() }), // 超过 30 天
  ]
  const insights = {
    articles: [{ key: 'k-old', articleId: 'old' }, { key: 'k-fresh', articleId: 'fresh' }, { key: 'k-has', articleId: 'has' }, { key: 'k-anc', articleId: 'ancient' }],
    details: [detail('d-has', 'has', '2026-11-22')],
    experiments: [],
  }
  const { items } = buildToday({ now, articles, insights })
  assert.deepEqual(items.map(i => i.id), ['needs-data:old'])
  assert.equal(items[0].label, '待导数据')
  assert.equal(items[0].note, '发布满 7 天，还没导入单篇明细')
  assert.deepEqual(items[0].action, { type: 'insights' })
})

test('写作尝试：已采用且两边 7 天数据都齐且未下结论才提醒', () => {
  const insights = {
    articles: [],
    details: [detail('src', 'a1', '2026-11-01'), detail('next', 'a2', '2026-11-10'), detail('short', 'a3', '2026-11-20', 3)],
    experiments: [
      { id: 'e1', sourceKey: 'src', action: '首屏先放结果截图', draftId: 'a2', adoption: 'used', result: null },
      { id: 'e_unconfirmed', sourceKey: 'src', action: '未确认采用', draftId: 'a2', result: null },
      { id: 'e2', sourceKey: 'src', action: '已下结论', draftId: 'a2', adoption: 'used', result: 'repeat' },
      { id: 'e_obs', sourceKey: 'src', action: '继续观察', draftId: 'a2', adoption: 'used', result: 'observe' },
      { id: 'e3', sourceKey: 'src', action: '新稿数据不齐', draftId: 'a3', adoption: 'used', result: null },
      { id: 'e4', sourceKey: 'src', action: '还没关联新稿', draftId: null, result: null },
      { id: 'e5', sourceKey: 'gone', action: '来源明细已删', draftId: 'a2', adoption: 'used', result: null },
    ],
  }
  const { items } = buildToday({ now, articles: [], insights })
  assert.deepEqual(items.map(i => i.id), ['experiment:e1'])
  assert.equal(items[0].label, '尝试待结论')
  assert.equal(items[0].title, '首屏先放结果截图')
  assert.equal(items[0].note, '新稿数据齐了，可以下结论')
  assert.deepEqual(items[0].action, { type: 'insights-detail', key: 'src', experimentId: 'e1' })
})

test('复盘视图缺字段时不抛错', () => {
  assert.deepEqual(buildToday({ now, articles: [], insights: { hasData: false } }).items, [])
  const broken = { details: [{ key: 'src', draftId: 'a1' }, null], experiments: [{ id: 'e', sourceKey: 'src', action: 'x', draftId: 'a2', result: null }, null], articles: [null] }
  assert.deepEqual(buildToday({ now, articles: [], insights: broken }).items, [])
})

test('todayJump 把动作转成界面状态补丁', () => {
  assert.deepEqual(todayJump({ type: 'schedule', draftId: 'a1' }), { module: 'schedule', scheduleLocateId: 'a1' })
  assert.deepEqual(todayJump({ type: 'schedule' }), { module: 'schedule', scheduleLocateId: null })
  assert.deepEqual(todayJump({ type: 'prep-note', noteId: 'n42' }), { module: 'prep', activeBagId: null, prepLocateNoteId: 'n42' })
  assert.deepEqual(todayJump({ type: 'prep-note' }), { module: 'prep', activeBagId: null, prepLocateNoteId: null })
  assert.deepEqual(todayJump({ type: 'insights' }), { module: 'insights', insightsOpen: null })
  assert.deepEqual(todayJump({ type: 'insights-detail', key: 'src', experimentId: 'e1' }),
    { module: 'insights', insightsOpen: { key: 'src', section: 'score', experiment: 'e1' } })
  assert.equal(todayJump({ type: 'bag', bagId: 'b1' }), null)
  assert.equal(todayJump({ type: 'quality', draftId: 'a1' }), null)
  assert.equal(todayJump(null), null)
})

test('今日条目带发出时间，大字那句话按第一条生成', () => {
  const now = new Date(2026, 11, 2, 18, 0).getTime()
  const sched = (id, h, min) => ({ id, title: id, scheduledFor: new Date(2026, 11, 2, h, min).toISOString(), review: 0 })
  const today = buildToday({ articles: [sched('a', 23, 5)], now })
  assert.equal(today.items[0].time, '23:05')
  assert.deepEqual(todayHeadline(today), { lead: '今天 23:05 有一篇要发，', rest: '其余都已就绪。' })
  const two = buildToday({ articles: [sched('a', 23, 5), { id: 'r', title: 'r', review: 2 }], now })
  assert.deepEqual(todayHeadline(two), { lead: '今天 23:05 有一篇要发，', rest: '还有 1 件事等你处理。' })
  const overdue = buildToday({ articles: [sched('late', 8, 0), sched('a', 23, 5), { id: 'r', title: 'r', review: 2 }], now })
  assert.deepEqual(todayHeadline(overdue), { lead: '有一篇已经过了发出时间，', rest: '还有 2 件事等你处理。' })
  assert.deepEqual(todayHeadline(buildToday({ articles: [{ id: 'r', title: 'r', review: 2 }], now })), { lead: '有 1 件事等你处理。', rest: '' })
  assert.deepEqual(todayHeadline(buildToday({ now })), { lead: '今天没有要赶的事。', rest: '' })
  assert.deepEqual(todayHeadline(), { lead: '今天没有要赶的事。', rest: '' })
  // 总数用未截断的 total，不是最多 6 条的 items。
  assert.deepEqual(todayHeadline({ items: [{ kind: 'review' }], total: 9 }), { lead: '有 9 件事等你处理。', rest: '' })
})

test('今日条目的圆点样式', () => {
  assert.deepEqual(['overdue', 'today', 'review', 'bag-due', 'ready', 'needs-data', 'experiment', '别的'].map(todayTone),
    ['ink', 'ink', 'bad', 'bad', 'hollow', 'hollow', 'hollow', 'hollow'])
})

test('校样保留真实篇数和每份副本的定位入口，同时按标题归拢过点副本', () => {
  const articles = [
    draft('main', { title: '同题', scheduledFor: at(1, 7) }),
    draft('copy1', { title: '同题（副本）', scheduledFor: at(1, 8) }),
    draft('copy2', { title: '同题（副本 2）', scheduledFor: at(1, 9) }),
    draft('today', { scheduledFor: at(2, 20) }),
    draft('review', { review: 2 }),
    ...Array.from({ length: 6 }, (_, i) => draft(`g${i}`, { readiness: ready })),
  ]
  const proof = summarizeTodayProof({ articles, now, placeholders: [{ id: 'bag', title: '备稿', targetDate: '2026-12-02' }] })
  assert.equal(proof.total, 12)
  assert.deepEqual(proof.buckets.map(({ id, count }) => [id, count]), [['overdue', 3], ['today', 1], ['review', 1]])
  assert.deepEqual(proof.groups.map(group => group.id), ['overdue', 'today', 'review', 'bag-due', 'ready'])
  const [family] = proof.groups[0].items
  assert.equal(proof.groups[0].items.length, 1)
  assert.equal(family.copyCount, 2)
  assert.deepEqual(family.copies.map(copy => copy.action.draftId), ['copy1', 'copy2'])
  assert.equal(proof.groups.at(-1).items.length, 6)
  assert.deepEqual(summarizeTodayProof({}), { total: 0, buckets: [], groups: [] })
})

test('buildTodayDeskVoice 根据时段与刚发稿状态生成克制文案', () => {
  const dawn = new Date(2026, 11, 9, 8, 15).getTime()
  assert.equal(formatDeskDateline(dawn), '12 月 9 日 · 星期三 · 清晨 08:15')
  const voiceDawnBusy = buildTodayDeskVoice({ articles: [], total: 2, now: dawn })
  assert.match(voiceDawnBusy.line, /^早安/)

  const late = new Date(2026, 11, 2, 23, 15).getTime()
  const voiceLateEmpty = buildTodayDeskVoice({ articles: [], total: 0, now: late })
  assert.equal(voiceLateEmpty.periodLabel, '夜灯案头')
  assert.equal(voiceLateEmpty.headlineLead, '夜深了，')
  assert.match(voiceLateEmpty.line, /夜深了/)

  const voiceLateBusy = buildTodayDeskVoice({ articles: [], total: 2, now: late })
  assert.match(voiceLateBusy.line, /本机暂存/)

  const afterPub = new Date(2026, 11, 3, 10, 0).getTime()
  const voiceBreather = buildTodayDeskVoice({
    articles: [draft('p1', { title: '把复杂工具做回一张纸', publishedAt: new Date(2026, 11, 2, 18, 0).toISOString() })],
    prep: { notes: [{ id: 'n1', text: '一条自由纸条记录', bagId: null }] },
    total: 0,
    now: afterPub,
  })
  assert.match(voiceBreather.line, /把复杂工具做回一张纸/)
  assert.match(voiceBreather.line, /歇两天/)
  assert.match(voiceBreather.whisper, /今年已落印 1 篇/)
  assert.match(voiceBreather.whisper, /1 张纸条/)

  // 周三有一篇周五待发稿件：total === 0 时不得误报「本周排期已清空」
  const wed = new Date(2026, 11, 2, 10, 0).getTime()
  const fri = new Date(2026, 11, 4, 20, 0).toISOString()
  const voiceUpcoming = buildTodayDeskVoice({
    articles: [draft('f1', { scheduledFor: fri })],
    total: 0,
    now: wed,
  })
  assert.equal(voiceUpcoming.whisper, '今天没有待办 · 本周还有 1 篇排期')

  const voiceClean = buildTodayDeskVoice({ articles: [], total: 0, now: wed })
  assert.equal(voiceClean.whisper, '今天没有待办')

  // 周六有周日排期：主标题不得说「周末没有排期。」与副文案矛盾
  const sat = new Date(2026, 11, 5, 10, 0).getTime() // 2026-12-05 周六
  const sun = new Date(2026, 11, 6, 20, 0).toISOString() // 2026-12-06 周日
  const voiceSatWithSun = buildTodayDeskVoice({
    articles: [draft('s1', { scheduledFor: sun })],
    total: 0,
    now: sat,
  })
  assert.equal(voiceSatWithSun.headlineLead, '今天没有要赶的事。')
  assert.equal(voiceSatWithSun.whisper, '今天没有待办 · 本周还有 1 篇排期')

  const voiceSatFree = buildTodayDeskVoice({ articles: [], total: 0, now: sat })
  assert.equal(voiceSatFree.headlineLead, '周末没有排期。')
})

test('buildArchiveSlips 交错提取旧纸条与往期已发文章摘句', () => {
  const ref = new Date(2026, 11, 9, 10, 0).getTime()
  const prep = {
    bags: [{ id: 'b1', title: '工具设计' }],
    notes: [
      { id: 'n-short', text: '太短', bagId: null, updatedAt: new Date(2026, 11, 1).toISOString() },
      { id: 'n-old', text: '好的工具应该像一张宣纸，用完不留机器味。', bagId: null, updatedAt: new Date(2026, 11, 1).toISOString() },
      { id: 'n-bag', text: '在备稿袋里记下的第二条灵感素材片段。', bagId: 'b1', updatedAt: new Date(2026, 11, 8).toISOString() },
    ],
  }
  const articles = [
    draft('p1', {
      title: '把复杂工具做回一张纸',
      publishedAt: new Date(2026, 11, 5, 20, 0).toISOString(),
      excerpt: '独立创作者最需要的不是更多按钮，而是一张能让思绪落下来的桌面。',
    }),
  ]
  const slips = buildArchiveSlips({ prep, articles, now: ref })
  assert.equal(slips.length, 3)
  assert.equal(slips[0].kind, 'note')
  assert.equal(slips[0].id, 'note:n-old')
  assert.equal(slips[0].actionLabel, '打开备稿 →')
  assert.equal(slips[0].text.endsWith('。'), false)
  assert.equal(slips[1].kind, 'article')
  assert.equal(slips[1].badge, '往期一句')
  assert.equal(slips[1].actionLabel, '重读这篇 →')
  assert.equal(slips[1].text.endsWith('。'), false)
  assert.equal(slips[2].action.type, 'bag')
  assert.ok(pickDailySlipIndex(slips.length, ref) >= 0 && pickDailySlipIndex(slips.length, ref) < slips.length)
})

test('今日台标题与清单同源，过点同名稿和多篇就绪稿按篇计数', () => {
  const overdue = Array.from({ length: 9 }, (_, i) => draft(String(i), { title: '同名稿', scheduledFor: at(1) }))
  const proof = summarizeTodayProof({ now, articles: [...overdue, draft('a', { readiness: ready }), draft('b', { readiness: ready })] })
  assert.equal(proof.total, 11)
  assert.deepEqual(todayHeadline({ ...proof, items: proof.groups[0].items }), { lead: '有 9 篇已过发出时间，', rest: '另有 2 件事待处理。' })
  assert.equal(todayHeadline(summarizeTodayProof({ now, articles: overdue })).rest, '请确认是否已发出。')
})

test('展开清单保留同名稿件的独立排期与质检定位', () => {
  const articles = [8, 9].map(hour => draft(String(hour), { title: '同名', scheduledFor: at(1, hour), review: 57 }))
  const { groups } = summarizeTodayProof({ now, articles: [...articles, draft('single', { review: 1 })] })
  const [first] = groups[0].items
  assert.equal(proofMetric(first, now), '12/01 08:00')
  assert.equal(proofMetric(first.copies[0], now), '12/01 09:00')
  assert.deepEqual(groups[1].items.map(item => item.variant), ['排期 12/01 08:00', '排期 12/01 09:00', undefined])
  assert.deepEqual(groups[1].items.map(item => item.action.draftId), ['8', '9', 'single'])
  assert.equal(proofMetric(groups[1].items[0], now), '57 段标红')
})

test('临期备稿区分已过期、当天和未来，跨年排期显示年份', () => {
  const placeholders = [1, 2, 5].map(day => ({ id: String(day), targetDate: `2026-12-0${day}` }))
  const { groups } = summarizeTodayProof({ now, placeholders })
  assert.deepEqual(groups[0].items.map(item => proofMetric(item, now)), ['已过 1 天', '今天到期', '还剩 3 天'])
  assert.equal(proofMetric({ kind: 'overdue', scheduledFor: at(1, 8) }, new Date(2027, 0, 1)), '2026/12/01 08:00')
})

test('Task 9 今日台与复盘共用进度：仅已采用且数据可比才提醒，排除 skipped、observe 与未确认旧记录', () => {
  const week = start => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${start}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + i)
    return { channel: '全部', date: d.toISOString().slice(0, 10), reads: 100, shares: 5 }
  })
  const details = [
    { key: 'src', title: '原稿', publishedAt: '2026-11-01', draftId: 'a0', daily: week('2026-11-01') },
    { key: 'nxt', title: '新稿', publishedAt: '2026-11-10', draftId: 'a1', daily: week('2026-11-10') },
  ]
  const { items } = buildToday({
    now,
    articles: [],
    insights: {
      articles: [],
      details,
      experiments: [
        { id: 'e_skip', sourceKey: 'src', draftId: 'a1', action: '跳过项', result: null, adoption: 'skipped' },
        { id: 'e_obs', sourceKey: 'src', draftId: 'a1', action: '继续观察', result: 'observe', adoption: 'used' },
        { id: 'e_legacy', sourceKey: 'src', draftId: 'a1', action: '未确认旧尝试', result: null },
        { id: 'e_ready', sourceKey: 'src', draftId: 'a1', action: '已采用待结论', result: null, adoption: 'used' },
      ],
    },
  })
  assert.deepEqual(items.map(x => x.id), ['experiment:e_ready'])
})

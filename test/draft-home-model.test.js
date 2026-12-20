import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDraftHome, canDeleteDraft, canRedraftDraft, draftDotStates, draftFamilyKey, draftStatus, HOME_TABS, homeInsightsSource, isDraftReady, readinessHint, readMinutes, readsByDraft, resolveHeroPlan, scheduledLabel, shelfSections, shelfStep } from '../client/draft-home-model.js'
import { articleExcerpt, cleanDisplayTitle, createArticle, listMeta } from '../src/article.js'

const makeReadiness = doneCount => ({
  done: doneCount,
  total: 4,
  items: ['正文', '标题', '封面', '排版'].map((label, i) => ({ id: String(i), label, done: i < doneCount })),
})

test('readMinutes 与 isDraftReady 计算边界', () => {
  assert.equal(readMinutes(0), 1)
  assert.equal(readMinutes(420), 1)
  assert.equal(readMinutes(2158), 5)
  assert.equal(isDraftReady({ readiness: makeReadiness(4) }), true)
  assert.equal(isDraftReady({ readiness: makeReadiness(2) }), false)
  assert.equal(isDraftReady({}), false)
})

test('canDeleteDraft 仅允许已归档稿件删除', () => {
  assert.equal(canDeleteDraft(null), false)
  assert.equal(canDeleteDraft({ id: 'a1', archivedAt: null }), false)
  assert.equal(canDeleteDraft({ id: 'a2', publishedAt: '2026-11-20T12:00:00Z' }), false)
  assert.equal(canDeleteDraft({ id: 'a3', scheduledFor: '2026-11-23T12:00:00Z' }), false)
  assert.equal(canDeleteDraft({ id: 'a4', archivedAt: '2026-11-19T08:00:00Z' }), true)
})

test('canRedraftDraft 仅允许未归档、未发布、还没正文且不在写作中的稿件重新开写', () => {
  assert.equal(canRedraftDraft(null), false)
  assert.equal(canRedraftDraft({ id: 'd1', chars: 0 }), true)
  assert.equal(canRedraftDraft({ id: 'd2', chars: 500 }), false)
  assert.equal(canRedraftDraft({ id: 'd3', chars: 0, archivedAt: '2026-12-18T08:00:00Z' }), false)
  assert.equal(canRedraftDraft({ id: 'd4', chars: 0, publishedAt: '2026-12-18T08:00:00Z' }), false)
  assert.equal(canRedraftDraft({ id: 'd5', chars: 0, writing: true }), false)
})


const NOW = new Date(2026, 11, 2, 18, 0).getTime()
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString()
const STEPS = ['正文', '标题', '封面', '排版']
const ready = done => ({ done, total: 4, items: STEPS.map((label, i) => ({ id: ['body', 'title', 'cover', 'layout'][i], label, done: i < done })) })
const draft = (id, extra = {}) => ({ id, title: `稿 ${id}`, updatedAt: at(2026, 12, 1), chars: 1000, review: 0, archivedAt: null, publishedAt: null, scheduledFor: null, readiness: ready(2), ...extra })

test('页签：三个阶段互斥，数量不受搜索影响', () => {
  assert.deepEqual(HOME_TABS, [['active', '进行中'], ['published', '已发布'], ['archived', '已归档']])
  const articles = [
    draft('w1'), draft('s1', { scheduledFor: at(2026, 12, 5, 20) }),
    draft('p1', { publishedAt: at(2026, 11, 22) }),
    draft('x1', { archivedAt: at(2026, 11, 1) }), draft('x2', { archivedAt: at(2026, 11, 3), publishedAt: at(2026, 10, 1) }),
  ]
  const home = buildDraftHome(articles, { query: '不存在', now: NOW })
  assert.deepEqual(home.counts, { active: 2, published: 1, archived: 2 })
  assert.equal(home.hasQuery, true)
  assert.equal(home.empty, true)
  assert.deepEqual(buildDraftHome(undefined).counts, { active: 0, published: 0, archived: 0 })
  assert.deepEqual(buildDraftHome(articles, { tab: 'archived', now: NOW }).archived.map(d => d.id), ['x2', 'x1'])
})

test('继续写：只在未归档未发布的稿件里选，优先当前稿件', () => {
  const articles = [draft('p1', { publishedAt: at(2026, 11, 22) }), draft('w1'), draft('w2'), draft('x1', { archivedAt: at(2026, 11, 1) })]
  assert.equal(buildDraftHome(articles, { currentId: 'w2', now: NOW }).featured.id, 'w2')
  assert.equal(buildDraftHome(articles, { currentId: 'p1', now: NOW }).featured.id, 'w1')
  assert.equal(buildDraftHome(articles, { currentId: 'x1', now: NOW }).featured.id, 'w1')
  assert.equal(buildDraftHome([articles[0], articles[3]], { now: NOW }).featured, null)
})

test('进行中：待发按时间升序，过点随后倒序，在写保持原顺序，空组不出现', () => {
  const articles = [
    draft('w1'), draft('s-late', { scheduledFor: at(2026, 12, 5, 20) }), draft('w2'),
    draft('s-soon', { scheduledFor: at(2026, 12, 2, 23, 30) }), draft('s-past', { scheduledFor: at(2026, 12, 1, 8) }),
    draft('s-older', { scheduledFor: at(2026, 11, 30, 8) }),
  ]
  const { groups } = buildDraftHome(articles, { now: NOW })
  assert.deepEqual(groups.map(g => [g.id, g.label, g.rows.map(r => r.draft.id)]), [
    ['scheduled', '已排期', ['s-soon', 's-late', 's-past', 's-older']],
    ['writing', '在写', ['w1', 'w2']],
  ])
  assert.equal(groups[0].overdueCount, 2)
  assert.equal(groups[0].upcomingCount, 2)
  assert.equal(scheduledLabel(groups[0].rows[0].draft.scheduledFor, NOW), '23:30')
  assert.equal(scheduledLabel(groups[0].rows[1].draft.scheduledFor, NOW), '12/05 20:00')
  assert.deepEqual(buildDraftHome([draft('w1')], { now: NOW }).groups.map(g => g.id), ['writing'])
})

test('行状态：过点、就绪和在写依次优先', () => {
  assert.deepEqual(draftStatus(draft('a', { review: 3, scheduledFor: at(2026, 12, 5, 20) }), NOW), { tone: 'none', text: '1,000 字' })
  assert.deepEqual(draftStatus(draft('b', { review: 3, scheduledFor: at(2026, 12, 1, 8) }), NOW), { tone: 'bad', text: '过点，待确认' })
  assert.deepEqual(draftStatus(draft('e', { readiness: ready(4) }), NOW), { tone: 'ready', text: '已就绪' })
  assert.deepEqual(draftStatus(draft('f'), NOW), { tone: 'none', text: '1,000 字' })
  assert.deepEqual(draftStatus(draft('g', { chars: 0, readiness: undefined, scheduledFor: '不是日期' }), NOW), { tone: 'none', text: '在写' })
})

test('就绪提示：列出还差的项，全过时提示可以排期，缺数据时为空', () => {
  assert.equal(readinessHint(draft('a')), '还差封面、排版')
  assert.equal(readinessHint(draft('b', { readiness: ready(4) })), '可以排期了')
  assert.equal(readinessHint(draft('c', { readiness: undefined })), '')
  assert.equal(readinessHint(draft('d', { readiness: { done: 0, total: 0, items: [] } })), '')
})

test('阅读数匹配：同一篇取最大值，忽略残缺行', () => {
  const reads = readsByDraft({ articles: [{ articleId: 'p1', reads: 800 }, { articleId: 'p1', reads: 2100 }, { articleId: null, reads: 5 }, null, { articleId: 'p2' }] })
  assert.deepEqual([...reads], [['p1', 2100]])
  assert.equal(readsByDraft(null).size, 0)
  assert.equal(readsByDraft({ articles: 'x' }).size, 0)
})

test('已发布按月归拢：新月份在前，月内新稿在前，日期不明的排最后', () => {
  const articles = [
    draft('n1', { publishedAt: at(2026, 11, 2) }), draft('n2', { publishedAt: at(2026, 11, 22) }), draft('n3', { publishedAt: at(2026, 11, 14) }),
    draft('o1', { publishedAt: at(2026, 10, 8) }), draft('old', { publishedAt: at(2025, 11, 30) }), draft('bad', { publishedAt: '不是日期' }),
    draft('arch', { publishedAt: at(2026, 11, 5), archivedAt: at(2026, 11, 6) }),
  ]
  const reads = new Map([['n1', 980], ['n2', 2100], ['o1', 4200], ['arch', 9999]])
  const { months } = buildDraftHome(articles, { tab: 'published', reads, now: NOW })
  assert.deepEqual(months.map(m => [m.id, m.label, m.count, m.readsText]), [
    ['2026-11', '十一月', 3, '3,080 阅读（2 篇有数据）'],
    ['2026-10', '十月', 1, '4,200 阅读'],
    ['2025-11', '2025 年 十一月', 1, ''],
    ['unknown', '日期不明', 1, ''],
  ])
  assert.deepEqual(months[0].rows.map(r => [r.draft.id, r.date, r.reads, r.ratio, r.top]), [
    ['n2', '11/22', 2100, 0.5, true], ['n3', '11/14', null, null, false], ['n1', '11/02', 980, 980 / 4200, false],
  ])
  assert.equal(months[1].rows[0].top, true)
  assert.equal(months[3].rows[0].date, '')
})

test('搜索：只筛当前页签，NFKC 归一，空的分组和月份不出现', () => {
  const articles = [
    draft('w1', { title: 'Ｃursor 实测' }), draft('s1', { title: '周报', scheduledFor: at(2026, 12, 5, 20) }),
    draft('p1', { title: 'cursor 复盘', publishedAt: at(2026, 11, 22) }), draft('p2', { title: '别的', publishedAt: at(2026, 10, 8) }),
  ]
  const active = buildDraftHome(articles, { query: ' CURSOR ', now: NOW })
  assert.deepEqual(active.groups.map(g => [g.id, g.rows.map(r => r.draft.id)]), [['writing', ['w1']]])
  assert.equal(active.empty, false)
  const published = buildDraftHome(articles, { tab: 'published', query: 'cursor', reads: new Map([['p1', 100], ['p2', 400]]), now: NOW })
  assert.deepEqual(published.months.map(m => m.id), ['2026-11'])
  assert.equal(published.months[0].rows[0].ratio, 0.25)
})

test('首页阅读数来源：仓库里正好是全时段数据才直接用，否则自己另取一份全时段', () => {
  const data = { range: 'all', articles: [] }
  assert.equal(homeInsightsSource(data, 'all'), 'store')
  assert.equal(homeInsightsSource({ ...data, range: '7' }, '7'), 'fetch')
  assert.equal(homeInsightsSource({ ...data, range: '30' }, '30'), 'fetch')
  assert.equal(homeInsightsSource(null, 'all'), 'fetch')
  assert.equal(homeInsightsSource(undefined, '7'), 'fetch')
})

test('行状态跟着时间走：同一篇排期稿过了发出时间就变成已过点', () => {
  const articles = [draft('s1', { scheduledFor: at(2026, 12, 2, 20) })]
  const status = now => buildDraftHome(articles, { now }).groups[0].rows[0].status
  assert.deepEqual(status(new Date(2026, 11, 2, 19, 59).getTime()), { tone: 'none', text: '1,000 字' })
  assert.deepEqual(status(new Date(2026, 11, 2, 20, 1).getTime()), { tone: 'bad', text: '过点，待确认' })
  assert.deepEqual(status(new Date(2026, 11, 1, 23, 59).getTime()), { tone: 'none', text: '1,000 字' })
})

test('同名归拢的 key：剥掉全/半角副本标记、折叠空白，未起名的稿件不参与', () => {
  assert.equal(draftFamilyKey('原稿（副本）'), '原稿')
  assert.equal(draftFamilyKey(' 原稿  (副本 2)（副本） '), '原稿')
  assert.equal(draftFamilyKey('Prompt   Tips（副本 12）'), 'prompt tips')
  assert.equal(draftFamilyKey('ＡＢＣ'), 'abc')
  for (const title of ['', '  ', '（副本）', '未命名', '未命名文章', '未命名稿件', '无标题（副本）', null]) assert.equal(draftFamilyKey(title), '')
})

test('在写：同名和副本收拢到最新一篇下面，已排期的不参与', () => {
  const articles = [
    draft('a', { title: '原稿', updatedAt: at(2026, 11, 30) }),
    draft('s', { title: '原稿（副本 3）', scheduledFor: at(2026, 12, 5) }),
    draft('b', { title: '另一篇' }),
    draft('c', { title: '原稿（副本）', updatedAt: at(2026, 12, 2, 9) }),
    draft('d', { title: '原稿 (副本 2)', updatedAt: at(2026, 12, 1) }),
    draft('u1', { title: '' }),
    draft('u2', { title: '' }),
  ]
  const { groups, counts } = buildDraftHome(articles, { now: NOW })
  assert.equal(counts.active, 7)
  assert.deepEqual(groups.map(g => [g.id, g.draftCount, g.rows.map(r => [r.draft.id, r.copies.map(c => c.draft.id)])]), [
    ['scheduled', 1, [['s', []]]],
    ['writing', 6, [['c', ['d', 'a']], ['b', []], ['u1', []], ['u2', []]]],
  ])
  assert.deepEqual(groups[1].rows[0].copies[0].status, { tone: 'none', text: '1,000 字' })
})

test('在写按最近 7 天分层：更早的收进折叠组，质检不改变排序', () => {
  const articles = [
    draft('new', { updatedAt: at(2026, 11, 25, 18) }),
    draft('old', { updatedAt: at(2026, 11, 20) }),
    draft('flag', { updatedAt: at(2026, 10, 1), review: 2 }),
    draft('bad-date', { updatedAt: 'not-a-date' }),
    draft('fam', { title: '系列', updatedAt: at(2026, 12, 1) }),
    draft('fam-old', { title: '系列（副本）', updatedAt: at(2026, 9, 1) }),
    draft('s', { scheduledFor: at(2026, 12, 5) }),
  ]
  const { groups } = buildDraftHome(articles, { now: NOW })
  assert.deepEqual(groups.map(g => [g.id, g.label, g.defaultOpen, g.rows.map(r => r.draft.id)]), [
    ['scheduled', '已排期', undefined, ['s']],
    ['writing', '在写', undefined, ['new', 'fam']],
    ['older', '更早的草稿', false, ['old', 'flag', 'bad-date']],
  ])
  assert.equal(groups[1].draftCount, 3)
  assert.equal(groups[2].collapsible, true)
})

test('只剩更早的草稿时默认展开；搜索先筛再归拢，能直接搜到副本', () => {
  const old = [draft('o1', { title: '旧稿', updatedAt: at(2026, 9, 1) }), draft('o2', { title: '旧稿（副本）', updatedAt: at(2026, 9, 2) }), draft('o3', { title: '别的', updatedAt: at(2026, 9, 3) })]
  const only = buildDraftHome(old, { now: NOW }).groups
  assert.deepEqual(only.map(g => [g.id, g.defaultOpen]), [['older', true]])
  const found = buildDraftHome(old, { now: NOW, query: '副本' })
  assert.equal(found.counts.active, 3)
  assert.deepEqual(found.groups.map(g => [g.id, g.rows.map(r => [r.draft.id, r.copies.length])]), [['older', [['o2', 0]]]])
})

test('导语优先摘要，跳过标题、代码和图片，标题转义只在展示和搜索中清理', () => {
  const article = createArticle({ markdown: '# CLAUDE\\.md 与 A\\_B\n\n## 小标题\n\n~~~js\ncode\n~~~\n\n![图](test.png)\n\n[图：占位]\n\n**可读正文**和 [链接](https://example.com)。' })
  const meta = listMeta(article)
  assert.equal(meta.title, 'CLAUDE\\.md 与 A\\_B')
  assert.equal(cleanDisplayTitle(meta.title), 'CLAUDE.md 与 A_B')
  assert.equal(meta.excerpt, '可读正文和 链接。')
  assert.equal(buildDraftHome([meta], { query: 'CLAUDE.md A_B' }).empty, false)
  assert.equal(articleExcerpt({ ...article, summary: '  自定义摘要  ' }), '自定义摘要')
  assert.equal(articleExcerpt({ summary: '😀甲乙' }, 2), '😀甲…')
  assert.equal(articleExcerpt({ blocks: [{ text: '## 目录' }] }), '')
})

test('案头主操作和四点刻度走同一套工序，已排期直接预览', () => {
  const incomplete = draft('featured')
  const plan = resolveHeroPlan(incomplete)
  assert.deepEqual(draftDotStates(incomplete), ['done', 'done', 'next', 'pending'])
  assert.equal(plan.steps[2].glyph, '封')
  assert.equal(plan.steps[2].target.sideTab, 'images')
  assert.equal(plan.primary.label, '去生成封面 →')
  assert.equal(plan.primary.target.sideTab, 'images')
  assert.equal(plan.note, '还差 2 道工序就能排期')
  const preview = shelfStep(draft('preview', { readiness: ready(3) }))
  assert.equal(preview.label, '待确认排版')
  assert.equal(preview.target.view, 'layout')
  assert.equal(preview.primary.label, '去预览排版 →')
  const complete = draft('ready', { readiness: ready(4) })
  assert.deepEqual(resolveHeroPlan(complete).primary.target, { type: 'schedule', draftId: 'ready' })
  const scheduled = resolveHeroPlan({ ...complete, scheduledFor: at(2026, 12, 5) })
  assert.equal(scheduled.primary.label, '预览成稿 →')
  assert.equal(scheduled.primary.target.view, 'layout')
})

test('稿件目录按排期状态分区，保留时间顺序与搜索结果', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const articles = [-2, 1, -1, 2].map(n => ({ id: String(n), title: n < 0 ? '过点' : '待发', scheduledFor: new Date(now + n * 60000).toISOString() }))
  const list = query => shelfSections(buildDraftHome(articles, { now, query }).groups)
  assert.deepEqual(list('').map(g => [g.id, g.draftCount, g.rows.map(r => r.draft.id)]), [
    ['scheduled', 2, ['1', '2']], ['overdue', 2, ['-1', '-2']],
  ])
  assert.deepEqual(list('过点').map(g => g.id), ['overdue'])
  assert.deepEqual(list('无匹配'), [])
})

test('稿件目录工序跳转与案头一致，质检独立跳转', () => {
  assert.equal(shelfStep({ readiness: { done: 2 } }).target.sideTab, 'images')
  const flagged = shelfStep({ readiness: ready(4), review: 2 })
  assert.equal(flagged.label, '已就绪')
  assert.equal(flagged.quality.target.sideTab, 'quality')
  assert.equal(flagged.quality.state, 'review')
  assert.match(flagged.quality.hint, /质检提醒 · 2 段待复核/)
  assert.match(shelfStep(draft('unchecked')).quality.hint, /尚未质检/)
  assert.match(shelfStep(draft('checked', { checked: true })).quality.hint, /暂无待复核段落/)
  assert.equal(flagged.target.type, 'schedule')
  assert.match(flagged.banner.hint, /选填/)
  assert.equal(shelfStep({ readiness: ready(2), review: 2 }).label, '待配封面')
  assert.equal(shelfStep({ readiness: { done: 4 } }).target.type, 'schedule')
  assert.equal(shelfStep({ readiness: { done: 4 }, scheduledFor: '2026-12-10' }).target.view, 'layout')
})

test('辅助印章独立显示质检和横幅状态，不改变成稿进度', () => {
  for (const [bannerStatus, expected] of [['ready', 'ready'], ['off', 'off'], ['empty', 'optional'], [undefined, 'optional']]) {
    const plan = shelfStep(draft('a', { bannerStatus, checked: true }))
    assert.equal(plan.banner.state, expected)
    assert.equal(plan.quality.state, 'checked')
    assert.equal(plan.doneCount, 2)
    assert.equal(plan.totalCount, 4)
    if (bannerStatus === 'ready') assert.equal(plan.banner.hint, '横幅已生成')
  }
})

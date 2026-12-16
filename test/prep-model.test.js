import { formatSellingPoints } from '../src/prep-brief-text.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bagDue,
  bagSnippet,
  bagTimetable,
  briefEmpty,
  formatDueCountdown,
  isEditableTarget,
  isQuickCaptureShortcut,
  noteDisplayText,
  parseSellingPointBlocks,
  prepDateline,
  prepOverview,
  prepShortDate,
  summarizeExtractedBrief,
  summarizePrep,
} from '../client/prep-model.js'

const DAY_MS = 24 * 60 * 60 * 1000

test('summarizePrep 按交稿日排序活跃袋子（无日期置后，同日商单在前，再按 updatedAt 降序）且 capsules 上限为 4', () => {
  const now = Date.parse('2026-11-25T12:00:00.000Z')
  const prep = {
    v: 1,
    bags: [
      { id: 'topic_old', title: '旧选题', type: 'topic', targetDate: null, updatedAt: '2026-11-20T10:00:00.000Z' },
      { id: 'sp_undated_old', title: '无日期旧商单', type: 'sponsored', targetDate: null, brief: { partner: 'Alpha' }, updatedAt: '2026-11-21T10:00:00.000Z' },
      { id: 'sp_later', title: '较晚商单', type: 'sponsored', targetDate: '2026-11-30', brief: { partner: 'Beta' }, updatedAt: '2026-11-25T09:00:00.000Z' },
      { id: 'sp_soon', title: '近期商单', type: 'sponsored', targetDate: '2026-11-26', brief: { partner: 'Cursor' }, updatedAt: '2026-11-22T09:00:00.000Z' },
      { id: 'sp_undated_new', title: '无日期新商单', type: 'sponsored', targetDate: null, brief: { partner: 'Gamma' }, updatedAt: '2026-11-24T10:00:00.000Z' },
      { id: 'topic_new', title: '新选题', type: 'topic', targetDate: '2026-11-26', updatedAt: '2026-11-25T11:00:00.000Z' },
      { id: 'promoted_1', title: '已成稿袋', type: 'sponsored', targetDate: '2026-11-24', articleId: 'a_1', promotedAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-11-24T12:00:00.000Z' },
      { id: 'archived_1', title: '已归档袋', type: 'topic', targetDate: null, archivedAt: '2026-11-23T12:00:00.000Z', updatedAt: '2026-11-23T12:00:00.000Z' },
    ],
    notes: [
      { id: 'n_bag_1', text: '普通想法', kind: 'text', bagId: 'sp_soon', pinned: false, included: true, createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z' },
      { id: 'n_bag_2', text: '核心切入点', kind: 'text', bagId: 'sp_soon', pinned: true, included: true, createdAt: '2026-11-24T10:00:00.000Z', updatedAt: '2026-11-24T10:00:00.000Z' },
      { id: 'n_free_1', text: '自由纸条一', kind: 'text', bagId: null, createdAt: '2026-11-25T08:00:00.000Z', updatedAt: '2026-11-25T08:00:00.000Z' },
    ],
  }

  const res = summarizePrep(prep, { now })

  assert.deepEqual(
    res.activeBags.map(b => b.id),
    ['sp_soon', 'topic_new', 'sp_later', 'sp_undated_new', 'sp_undated_old', 'topic_old'],
  )
  assert.deepEqual(
    res.capsules.map(b => b.id),
    ['sp_soon', 'topic_new', 'sp_later', 'sp_undated_new'],
  )
  assert.equal(res.capsules.length, 4)
  assert.deepEqual(res.promotedBags.map(b => b.id), ['promoted_1'])
  assert.deepEqual(res.archivedBags.map(b => b.id), ['archived_1'])
  assert.equal(res.counts.sponsored, 4)
  assert.equal(res.counts.topics, 2)
  assert.equal(res.counts.freeNotes, 1)

  // 袋内纸条置顶优先
  const spSoon = res.activeBags[0]
  assert.deepEqual(spSoon.notes.map(n => n.id), ['n_bag_2', 'n_bag_1'])
  assert.equal(spSoon.noteCount, 2)
})

test('summarizePrep 分离超过 30 天未动的自由纸条并在超过 12 条时折叠', () => {
  const now = Date.parse('2026-11-25T12:00:00.000Z')
  const makeNote = (id, daysAgo, extra = {}) => {
    const iso = new Date(now - daysAgo * DAY_MS).toISOString()
    return { id, text: `纸条 ${id}`, kind: 'text', bagId: null, createdAt: iso, updatedAt: iso, ...extra }
  }

  // 12 条沉淀纸条：不折叠
  const twelveOld = Array.from({ length: 12 }, (_, i) => makeNote(`old_${i}`, 31 + i))
  const fresh = [makeNote('fresh_1', 2), makeNote('fresh_edge', 30)]
  const res12 = summarizePrep({ bags: [], notes: [...fresh, ...twelveOld] }, { now })
  assert.equal(res12.freshFreeNotes.length, 2)
  assert.equal(res12.settledFreeNotes.length, 12)
  assert.equal(res12.collapseSettled, false)

  // 13 条沉淀纸条：触发折叠
  const thirteenOld = [...twelveOld, makeNote('old_12', 45)]
  const res13 = summarizePrep({ bags: [], notes: [...fresh, ...thirteenOld] }, { now })
  assert.equal(res13.settledFreeNotes.length, 13)
  assert.equal(res13.collapseSettled, true)
})

test('summarizePrep 支持 noteFilter 与 NFKC 搜索（袋标题、甲方名、纸条正文）', () => {
  const now = Date.parse('2026-11-25T12:00:00.000Z')
  const iso = '2026-11-25T08:00:00.000Z'
  const prep = {
    bags: [
      { id: 'b1', title: 'Ｃｕｒｓｏｒ 实战', type: 'sponsored', brief: { partner: 'CursorLabs' }, updatedAt: iso },
      { id: 'b2', title: '独立开发复盘', type: 'topic', updatedAt: iso },
    ],
    notes: [
      { id: 'n1', text: '看看这个链接 https://example.com/a', kind: 'link', link: { url: 'https://example.com/a', host: 'example.com' }, bagId: null, createdAt: iso, updatedAt: iso },
      { id: 'n2', text: '架构图', kind: 'image', image: { assetId: 'u1', ext: 'png', name: 'arch.png' }, bagId: null, createdAt: iso, updatedAt: iso },
      { id: 'n3', text: '纯文字随想', kind: 'text', bagId: null, createdAt: iso, updatedAt: iso },
    ],
  }

  const onlyLinks = summarizePrep(prep, { noteFilter: 'link', now })
  assert.deepEqual(onlyLinks.freshFreeNotes.map(n => n.id), ['n1'])

  const onlyImages = summarizePrep(prep, { noteFilter: 'image', now })
  assert.deepEqual(onlyImages.freshFreeNotes.map(n => n.id), ['n2'])

  const byPartner = summarizePrep(prep, { query: 'cursorlabs', now })
  assert.deepEqual(byPartner.activeBags.map(b => b.id), ['b1'])
  // capsules 仍保留全部活跃袋子供顶部速记投递
  assert.equal(byPartner.capsules.length, 2)

  const byTitleNfkc = summarizePrep(prep, { query: 'cursor 实战', now })
  assert.deepEqual(byTitleNfkc.activeBags.map(b => b.id), ['b1'])

  const byNoteText = summarizePrep(prep, { query: '架构图', now })
  assert.deepEqual(byNoteText.freshFreeNotes.map(n => n.id), ['n2'])
  assert.equal(byNoteText.activeBags.length, 0)
})

test('summarizePrep 兼容 null 或空输入', () => {
  const res = summarizePrep(null)
  assert.deepEqual(res.activeBags, [])
  assert.deepEqual(res.promotedBags, [])
  assert.deepEqual(res.archivedBags, [])
  assert.deepEqual(res.capsules, [])
  assert.deepEqual(res.freshFreeNotes, [])
  assert.deepEqual(res.settledFreeNotes, [])
  assert.equal(res.counts.freeNotes, 0)
})

test('formatDueCountdown 处理今天、+3 天、远期、已过期与 null', () => {
  const now = new Date(2026, 10, 25, 14, 30, 0) // 2026-11-25 本地时间

  assert.deepEqual(formatDueCountdown('2026-11-25', now), {
    label: '今天到期',
    urgent: true,
    overdue: false,
  })
  assert.deepEqual(formatDueCountdown('2026-11-28', now), {
    label: '剩 3 天',
    urgent: true,
    overdue: false,
  })
  assert.deepEqual(formatDueCountdown('2026-12-05', now), {
    label: '剩 10 天',
    urgent: false,
    overdue: false,
  })
  assert.deepEqual(formatDueCountdown('2026-11-24', now), {
    label: '已过目标日',
    urgent: true,
    overdue: true,
  })
  assert.deepEqual(formatDueCountdown(null, now), {
    label: '',
    urgent: false,
    overdue: false,
  })
  assert.deepEqual(formatDueCountdown('invalid-date', now), {
    label: '',
    urgent: false,
    overdue: false,
  })
})

test('isQuickCaptureShortcut 匹配 macOS ⌘J 与全平台 Alt+Shift+J，拒绝 Ctrl+J', () => {
  // macOS
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'j' }, 'MacIntel'), true)
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'J' }, 'MacIntel'), true)
  assert.equal(isQuickCaptureShortcut({ altKey: true, shiftKey: true, key: 'J' }, 'MacIntel'), true)
  assert.equal(isQuickCaptureShortcut({ altKey: true, shiftKey: true, key: 'Ô', code: 'KeyJ' }, 'MacIntel'), true)
  assert.equal(isQuickCaptureShortcut({ ctrlKey: true, key: 'j' }, 'MacIntel'), false)
  assert.equal(isQuickCaptureShortcut({ metaKey: true, shiftKey: true, key: 'j' }, 'MacIntel'), false)

  // Windows
  assert.equal(isQuickCaptureShortcut({ altKey: true, shiftKey: true, key: 'J' }, 'Win32'), true)
  assert.equal(isQuickCaptureShortcut({ altKey: true, shiftKey: true, key: 'j' }, 'Win32'), true)
  assert.equal(isQuickCaptureShortcut({ ctrlKey: true, key: 'j' }, 'Win32'), false)
  assert.equal(isQuickCaptureShortcut({ ctrlKey: true, shiftKey: true, key: 'j' }, 'Win32'), false)
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'j' }, 'Win32'), false)

  // Linux
  assert.equal(isQuickCaptureShortcut({ altKey: true, shiftKey: true, key: 'J' }, 'Linux x86_64'), true)
  assert.equal(isQuickCaptureShortcut({ ctrlKey: true, key: 'j' }, 'Linux x86_64'), false)
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'j' }, 'Linux x86_64'), false)

  // Composing / unrelated
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'j', isComposing: true }, 'MacIntel'), false)
  assert.equal(isQuickCaptureShortcut({ metaKey: true, key: 'k' }, 'MacIntel'), false)
})

test('isEditableTarget 正确识别输入框与 contenteditable 元素', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableTarget({ tagName: 'textarea' }), true)
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', getAttribute: attr => (attr === 'contenteditable' ? 'true' : null) }), true)
  assert.equal(isEditableTarget({ tagName: 'SPAN', closest: () => ({ tagName: 'DIV' }) }), true)
  assert.equal(isEditableTarget({ nodeType: 3, parentElement: { tagName: 'DIV', isContentEditable: true } }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false }), false)
  assert.equal(isEditableTarget({ tagName: 'BUTTON' }), false)
  assert.equal(isEditableTarget(null), false)
})

test('纸条写入刷新稿面和排期，旧的读取响应不会覆盖新快照', async t => {
  const { getState, loadPrep, prepAct, refresh } = await import('../client/state.js')
  const pending = []
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise(resolve => {
    pending.push({ url, method: options?.method, respond: body => resolve(Response.json(body)) })
  }))
  const oldState = refresh()
  const oldPrep = loadPrep()
  const write = prepAct('prep/notes/update', { id: 'note-1', text: '新内容' })
  assert.deepEqual(pending.map(({ url, method }) => [url, method]), [
    ['dsh-xiaoyue-write-flow/state', undefined],
    ['dsh-xiaoyue-write-flow/prep', undefined],
    ['dsh-xiaoyue-write-flow/prep/notes/update', 'PATCH'],
  ])

  const note = { id: 'note-1', text: '新内容' }
  pending[2].respond({ bags: [], notes: [note] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pending[3].url, 'dsh-xiaoyue-write-flow/state')
  const placeholder = { id: 'bag-1', noteCount: 1 }
  pending[3].respond({
    articles: [],
    current: null,
    currentSourceBag: { notes: [note] },
    prepPlaceholders: [placeholder],
  })
  await write

  pending[0].respond({ articles: [], current: null, prepPlaceholders: [] })
  pending[1].respond({ bags: [], notes: [] })
  await Promise.all([oldState, oldPrep])
  assert.deepEqual(getState().prep.notes, [note])
  assert.deepEqual(getState().data.currentSourceBag.notes, [note])
  assert.deepEqual(getState().data.prepPlaceholders, [placeholder])

  const remove = prepAct('prep/notes/delete', { id: note.id })
  const focus = loadPrep()
  pending[4].respond({ bags: [], notes: [] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pending[6].url, 'dsh-xiaoyue-write-flow/prep')
  pending[5].respond({ bags: [], notes: [note] })
  pending[6].respond({ bags: [], notes: [] })
  await focus
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pending[7].url, 'dsh-xiaoyue-write-flow/state')
  pending[7].respond({ articles: [], current: null, prepPlaceholders: [{ ...placeholder, noteCount: 0 }] })
  await remove
  assert.deepEqual(getState().prep.notes, [])
  assert.equal(getState().data.prepPlaceholders[0].noteCount, 0)
})

test('核心卖点在句末分段，保留文字、手工分段和存储上限', () => {
  const point = '围绕生产力展开，重点评估复杂任务的交付质量与可用性。'.repeat(3)
  const original = point.repeat(3)
  const formatted = formatSellingPoints(original)
  assert.ok(formatted.split('\n\n').length >= 2)
  assert.equal(formatted.replaceAll('\n', ''), original)
  assert.equal(formatSellingPoints(formatted), formatted)
  assert.equal(formatSellingPoints('短卖点。'), '短卖点。')
  const atLimit = original.padEnd(500, '字')
  assert.equal(formatSellingPoints(atLimit), atLimit)
})

test('prepAct 失败时向 onError 透传带状态码的错误对象', async t => {
  const { prepAct } = await import('../client/state.js')
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => new Response(JSON.stringify({ error: '袋子已成稿' }), {
    status: 409,
    headers: { 'content-type': 'application/json' },
  })
  let captured = null
  const res = await prepAct('prep/bags/promote', { bagId: 'bag_1', mode: 'blank' }, {
    quiet: true,
    onError: err => { captured = err },
  })
  assert.equal(res, null)
  assert.equal(captured?.status, 409)
  assert.equal(captured?.message, '袋子已成稿')
})

test('prepDateline 输出月日和星期', () => {
  assert.equal(prepDateline(new Date(2026, 11, 3, 9)), '12 月 3 日 · 星期四')
  assert.equal(prepDateline(new Date(2026, 11, 6, 9)), '12 月 6 日 · 星期日')
})

test('bagDue 覆盖过期、今天、3 天内、远期、无日期和坏日期', () => {
  const now = new Date(2026, 11, 3, 9)
  assert.deepEqual(bagDue('2026-12-01', now), { primary: '已过期', date: '12/01 周二', tone: 'bad' })
  assert.deepEqual(bagDue('2026-12-03', now), { primary: '今天交', date: '12/03 周四', tone: 'bad' })
  assert.deepEqual(bagDue('2026-12-06', now), { primary: '剩 3 天', date: '12/06 周日', tone: 'strong' })
  assert.deepEqual(bagDue('2026-12-09', now), { primary: '剩 6 天', date: '12/09 周三', tone: 'normal' })
  for (const bad of [null, undefined, '', '2026-13-45', 'garbage']) {
    assert.deepEqual(bagDue(bad, now), { primary: '没定日子', date: '', tone: 'muted' })
  }
})

test('bagTimetable 同日只写一次日期、换月才写月份、逾期后插今天线', () => {
  const now = new Date(2026, 11, 7, 9)
  const bag = (id, targetDate) => ({ id, targetDate })
  const { rows, todayIndex } = bagTimetable([
    bag('a', '2026-11-30'),
    bag('b', '2026-12-03'),
    bag('c', '2026-12-07'),
    bag('d', '2026-12-08'),
    bag('e', '2026-12-08'),
    bag('f', '2027-01-02'),
    bag('g', null),
    bag('h', ''),
  ], now)
  assert.deepEqual(rows.map(r => [r.bag.id, r.label, r.tone, r.showDate, r.showMonth]), [
    ['a', '逾期 7 天', 'bad', true, true],
    ['b', '逾期 4 天', 'bad', true, true],
    ['c', '今天交', 'bad', true, false],
    ['d', '剩 1 天', 'strong', true, false],
    ['e', '剩 1 天', 'strong', false, false],
    ['f', '剩 26 天', 'normal', true, true],
    ['g', '', 'muted', true, false],
    ['h', '', 'muted', false, false],
  ])
  assert.deepEqual(rows[1].clock, { key: '2026-12-03', day: '03', month: '12月', weekday: '周四', diff: -4 })
  assert.equal(todayIndex, 2)
})

test('bagTimetable 没有逾期或全部逾期时不插今天线', () => {
  const now = new Date(2026, 11, 7, 9)
  assert.equal(bagTimetable([{ targetDate: '2026-12-09' }, { targetDate: null }], now).todayIndex, -1)
  assert.equal(bagTimetable([{ targetDate: '2026-12-01' }, { targetDate: '2026-12-02' }], now).todayIndex, -1)
  assert.deepEqual(bagTimetable(null, now), { rows: [], todayIndex: -1 })
})

test('prepShortDate 输出月/日，坏值为空', () => {
  assert.equal(prepShortDate(new Date(2026, 11, 6, 15).toISOString()), '12/06')
  assert.equal(prepShortDate('garbage'), '')
  assert.equal(prepShortDate(null), '')
})

test('briefEmpty 只有四项都空才算空', () => {
  assert.equal(briefEmpty(null), true)
  assert.equal(briefEmpty({ partner: ' ', sellingPoints: '', mustInclude: [], taboo: [] }), true)
  assert.equal(briefEmpty({ partner: '飞书' }), false)
  assert.equal(briefEmpty({ taboo: ['不提竞品'] }), false)
})

test('bagSnippet 商单取卖点、选题取第一条料、截图料、空状态', () => {
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: {}, notes: [] }),
    { text: '要点卡还空着：合作方、卖点、必带信息都没填', bad: true })
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: { partner: '飞书' }, notes: [] }),
    { text: '还没写卖点', bad: false })
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: { sellingPoints: '30 秒出纪要' }, notes: [] }),
    { text: '30 秒出纪要', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'text', text: '置顶那条', pinned: true }] }),
    { text: '置顶那条', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'image', text: '', image: { name: '选题草图.png' } }] }),
    { text: '截图 · 选题草图', bad: false })
  for (const name of ['library-0de5339e', 'Screenshot 2026-12-01 at 10.00.png', 'image.png', '', undefined]) {
    assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'image', text: '', image: { name } }] }),
      { text: '一张截图', bad: false })
  }
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'image', text: '8种卡片类型', image: { name: 'library-0de5339e' } }] }),
    { text: '8种卡片类型', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [] }),
    { text: '还没有料，点开加一条，或把右边的纸条拖进来。', bad: false })
})

test('prepOverview 按紧急程度写两行概况', () => {
  const now = new Date(2026, 11, 3, 9)
  const bag = (id, title, type, targetDate, brief, updatedAt = '2026-12-01T00:00:00.000Z') =>
    ({ id, title, type, targetDate, brief, updatedAt })
  const free = n => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: 'text', text: 'x', bagId: null }))
  const run = (bags, n = 0) => prepOverview(summarizePrep({ bags, notes: free(n) }, { now }), now)

  assert.deepEqual(run([
    bag('a', 'Notion AI 合作稿', 'sponsored', '2026-12-03', {}),
    bag('b', 'b', 'topic', '2026-12-09'), bag('c', 'c', 'topic', '2026-12-12'), bag('d', 'd', 'topic', null),
  ], 6), { first: 'Notion AI 合作稿今天交，要点卡还空着。', second: '另有 3 袋在攒料，6 张纸条还没归袋。' })

  assert.deepEqual(run([
    bag('a', '旧稿', 'topic', '2026-12-01'),
    bag('b', '新单', 'sponsored', '2026-12-03', {}),
    bag('c', '其他', 'topic', null),
  ]), { first: '旧稿已经过了交稿日。', second: '新单今天交，要点卡还空着。另有 1 袋在攒料。' })

  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-11-30'), bag('b', '乙', 'topic', '2026-12-01')]),
    { first: '甲等 2 袋已经过了交稿日。', second: '' })

  assert.deepEqual(run([
    bag('a', '甲', 'topic', '2026-12-03', null, '2026-12-02T00:00:00.000Z'),
    bag('b', '乙', 'topic', '2026-12-03'),
  ], 2), { first: '甲等 2 袋今天交。', second: '2 张纸条还没归袋。' })

  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-12-05'), bag('b', '乙', 'topic', '2026-12-20')]),
    { first: '甲还剩 2 天交。', second: '另有 1 袋在攒料。' })

  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-12-20'), bag('b', '乙', 'topic', null)], 3),
    { first: '有 2 袋在攒料。', second: '3 张纸条还没归袋。' })

  assert.deepEqual(run([], 3), { first: '3 张纸条还没归袋。', second: '' })
  assert.deepEqual(run([]), { first: '备稿桌还是空的。', second: '记一句灵感，或新建一个选题。' })

  assert.deepEqual(run([bag('a', '一二三四五六七八九十一二三四五六七八', 'topic', '2026-12-03')]),
    { first: '一二三四五六七八九十一二三四五六…今天交。', second: '' })

  // 今天交在前，3 天内的袋子不单独点名，计入"另有"
  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-12-03'), bag('b', '乙', 'topic', '2026-12-05')]),
    { first: '甲今天交。', second: '另有 1 袋在攒料。' })
  // 过期在前、无今天交：第二行不点名 3 天内的袋子
  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-12-01'), bag('b', '乙', 'topic', '2026-12-05')]),
    { first: '甲已经过了交稿日。', second: '另有 1 袋在攒料。' })
  // 多个 3 天内：只点名最近的一袋
  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-12-05'), bag('b', '乙', 'topic', '2026-12-04')]),
    { first: '乙还剩 1 天交。', second: '另有 1 袋在攒料。' })

  assert.deepEqual(run([bag('a', '甲', 'topic', '2026-13-45')]), { first: '有 1 袋在攒料。', second: '' })
})

test('noteDisplayText 去掉链接纸条正文里的原链接，只剩链接时回退为链接，文字纸条不变', () => {
  const url = 'https://www.notion.so/blog/ai-meeting-notes'
  const link = text => ({ kind: 'link', text, link: { url, host: 'notion.so' } })
  assert.equal(noteDisplayText(link(`${url} 官方博客的发布说明`)), '官方博客的发布说明')
  assert.equal(noteDisplayText(link(`卖点可以对照着拆 ${url}`)), '卖点可以对照着拆')
  assert.equal(noteDisplayText(link(`  ${url}\n`)), url)
  assert.equal(noteDisplayText({ kind: 'text', text: `看看 ${url} 再说` }), `看看 ${url} 再说`)
})

test('parseSellingPointBlocks 按段落拆分并识别小标题，忽略 URL 协议冒号与长句', () => {
  const sample = [
    '产品定位：安全可靠的AI办公平台，访问地址 work.n.cn。',
    'AI剪辑（需求即成片）：上传素材后用一句话描述需求。',
    '1. 低成本高效率：制作成本约10-50元。',
    'https://work.n.cn 是官方入口，支持全端登录。',
    '适合职场人、自媒体和产品经理：直接拖入文档即可生成。',
  ].join('\n\n')

  assert.deepEqual(parseSellingPointBlocks(sample), [
    { heading: '产品定位', body: '安全可靠的AI办公平台，访问地址 work.n.cn。' },
    { heading: 'AI剪辑（需求即成片）', body: '上传素材后用一句话描述需求。' },
    { heading: '低成本高效率', body: '制作成本约10-50元。' },
    { heading: '', body: 'https://work.n.cn 是官方入口，支持全端登录。' },
    { heading: '适合职场人、自媒体和产品经理', body: '直接拖入文档即可生成。' },
  ])

  assert.deepEqual(parseSellingPointBlocks('- 亮点一：速度快\n- 亮点二：成本低'), [
    { heading: '亮点一', body: '速度快' },
    { heading: '亮点二', body: '成本低' },
  ])

  assert.deepEqual(parseSellingPointBlocks('  \n\n '), [])
})

test('summarizeExtractedBrief 汇总提炼结果计数并过滤空项', () => {
  const summary = summarizeExtractedBrief({
    sellingPoints: '卖点A：内容A\n\n卖点B：内容B',
    mustInclude: ['必带话题 #AI', '', '评论区置顶'],
    taboo: ['不要太硬广'],
  })
  assert.equal(summary.points.length, 2)
  assert.deepEqual(summary.mustInclude, ['必带话题 #AI', '评论区置顶'])
  assert.deepEqual(summary.taboo, ['不要太硬广'])
  assert.deepEqual(summary.parts, ['2 条卖点', '2 项必带', '1 条红线'])

  assert.deepEqual(summarizeExtractedBrief(null).parts, [])
})

// test/library-model.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildLibrarySections, cardKind, groupByChain, matchesQuery, plainTitle, splitArticleCards } from '../client/library-model.js'

const cover = (id, inUse, createdAt, articleId = 'a1') => ({
  key: `cover:${articleId}:${id}`, chainKey: `cover:${articleId}:${id}`, kind: 'cover', inUse, createdAt,
  articleId, articleTitle: '剪辑提示词', articleUpdatedAt: '2026-12-05', prompt: 'dark poster', title: '', anchorText: '',
})
const items = [
  cover('c1', false, '2026-11-01'),
  cover('c2', true, '2026-11-02'),
  cover('c3', false, '2026-11-03'),
  { key: 'inline:a1:d1', chainKey: 'inline:a1:d1', kind: 'inline', inUse: true, createdAt: '2026-11-04', articleId: 'a1', articleTitle: '剪辑提示词', articleUpdatedAt: '2026-12-05', prompt: '', title: '我只给三样', anchorText: '第一段' },
  { key: 'asset:v2', chainKey: 'cover:a1:c2', kind: 'asset', origin: 'refine', inUse: false, createdAt: '2026-12-01', articleId: 'a1', articleTitle: '剪辑提示词', articleUpdatedAt: '', prompt: '', title: '', anchorText: '' },
  { key: 'asset:free', chainKey: 'asset:free', kind: 'asset', origin: 'generate', inUse: false, createdAt: '2026-12-03', articleId: null, articleTitle: '', articleUpdatedAt: '', prompt: '一只鲸鱼在宣纸上', title: '', anchorText: '' },
  { key: 'body:a2:b1:0', chainKey: 'body:a2:b1:0', kind: 'body', inUse: true, createdAt: '', articleId: 'a2', articleTitle: 'Agent 翻邮箱', articleUpdatedAt: '2026-12-06', prompt: '', title: '截图', anchorText: '截图' },
]

test('groupByChain 折叠版本链，代表图优先取在用；snapshot 排链首且不抢代表图', () => {
  const cards = groupByChain(items)
  const c2 = cards.find(card => card.chainKey === 'cover:a1:c2')
  assert.equal(c2.versions.length, 2)
  assert.equal(c2.lead.key, 'cover:a1:c2')
  assert.equal(c2.versionLabel, 'v2')

  const withSnap = [
    { key: 'body:a2:b1:0', chainKey: 'body:a2:b1:0', kind: 'body', inUse: false, createdAt: '', articleId: 'a2', articleTitle: 'T', articleUpdatedAt: '', prompt: '', title: '', anchorText: '' },
    { key: 'asset:snap', chainKey: 'body:a2:b1:0', kind: 'asset', origin: 'snapshot', inUse: false, createdAt: '2026-12-06', articleId: 'a2', articleTitle: 'T', articleUpdatedAt: '', prompt: '', title: '', anchorText: '' },
  ]
  const [snapCard] = groupByChain(withSnap)
  assert.equal(snapCard.versions[0].origin, 'snapshot')
  assert.equal(snapCard.lead.key, 'body:a2:b1:0')
})

test('cardKind 让精修版跟随链根类型，散页素材绑定成封面后归类为封面', () => {
  const cards = groupByChain(items)
  assert.equal(cardKind(cards.find(card => card.chainKey === 'cover:a1:c2')), 'cover')
  assert.equal(cardKind(cards.find(card => card.chainKey === 'asset:free')), 'asset')
  const boundItems = [
    { key: 'asset:u1', chainKey: 'asset:u1', kind: 'asset', origin: 'upload', inUse: false, createdAt: '2026-12-01', articleId: null, articleTitle: '', articleUpdatedAt: '', prompt: '', title: '', anchorText: '' },
    { key: 'cover:a1:img1', chainKey: 'asset:u1', kind: 'cover', inUse: true, createdAt: '2026-12-02', articleId: 'a1', articleTitle: '剪辑提示词', articleUpdatedAt: '2026-12-05', prompt: '', title: '', anchorText: '' },
  ]
  const [boundCard] = groupByChain(boundItems)
  assert.equal(cardKind(boundCard), 'cover')
  const coverOnly = buildLibrarySections(boundItems, { kind: 'cover', query: '', layout: 'article' })
  assert.equal(coverOnly.length, 1)
  assert.equal(coverOnly[0].cards[0].chainKey, 'asset:u1')
})

test('matchesQuery 搜标题、提示词、锚点', () => {
  const [free] = groupByChain(items).filter(card => card.chainKey === 'asset:free')
  assert.equal(matchesQuery(free, '鲸鱼'), true)
  assert.equal(matchesQuery(free, 'DARK'), false)
})

test('按文章分组：素材区最前，封面历史默认收起', () => {
  const sections = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set() })
  assert.equal(sections[0].id, 'assets')
  assert.deepEqual(sections.map(section => section.id), ['assets', 'a2', 'a1'])
  const a1 = sections.find(section => section.id === 'a1')
  assert.deepEqual(a1.cards.map(card => card.chainKey), ['cover:a1:c2', 'inline:a1:d1'])
  assert.equal(a1.hiddenCovers, 2)
})

test('展开历史后显示全部封面（支持单篇与全局开关）', () => {
  const single = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set(['a1']) })
  assert.equal(single.find(section => section.id === 'a1').cards.length, 4)
  assert.equal(single.find(section => section.id === 'a1').hiddenCards.length, 0)

  const global = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', showAllHistory: true })
  assert.equal(global.find(section => section.id === 'a1').cards.length, 4)
  assert.equal(global.find(section => section.id === 'a1').hiddenCovers, 0)
})

test('类型筛选与平铺', () => {
  const covers = buildLibrarySections(items, { kind: 'cover', query: '', layout: 'flat', historyOpen: new Set() })
  assert.equal(covers.length, 1)
  assert.deepEqual(covers[0].cards.map(card => card.chainKey), ['cover:a1:c3', 'cover:a1:c2', 'cover:a1:c1'])
})

test('plainTitle 去掉 Markdown 转义，保留普通反斜杠', () => {
  assert.equal(plainTitle('写了一堆 AGENTS\\.md，Agent 照样出 Bug'), '写了一堆 AGENTS.md，Agent 照样出 Bug')
  assert.equal(plainTitle('\\*重点\\* \\[链接\\]'), '*重点* [链接]')
  assert.equal(plainTitle('C:\\Users'), 'C:\\Users')
  assert.equal(plainTitle(null), '')
})

test('splitArticleCards：在用封面做主图，历史候选单列（收起或展开都能拿到）', () => {
  const closed = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set() })
  const a1 = splitArticleCards(closed.find(section => section.id === 'a1'))
  assert.deepEqual(a1.hero.map(card => card.chainKey), ['cover:a1:c2'])
  assert.deepEqual(a1.strip.map(card => card.chainKey), ['inline:a1:d1'])
  assert.deepEqual(a1.history.map(card => card.chainKey).sort(), ['cover:a1:c1', 'cover:a1:c3'])

  const open = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set(['a1']) })
  const a1Open = splitArticleCards(open.find(section => section.id === 'a1'))
  assert.equal(a1Open.hero.length, 1)
  assert.equal(a1Open.history.length, 2)
})

test('没有结果时返回空数组', () => {
  assert.deepEqual(buildLibrarySections(items, { kind: 'all', query: '不存在', layout: 'article', historyOpen: new Set() }), [])
})

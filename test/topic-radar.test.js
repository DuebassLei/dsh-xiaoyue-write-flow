import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { matchTopic, tokenize, buildRadar } from '../src/topic-radar.js'

const articles = [
  { id: 'a1', title: '我用三个月做了个微信小程序，踩了这些坑', summary: '从零开始写小程序的经历' },
  { id: 'a2', title: '公众号涨粉 1000 人我做对了什么', summary: '涨粉复盘' },
  { id: 'a3', title: 'AI 写作工具横评：五个工具都用了一遍', summary: '工具对比' },
  { id: 'a4', title: '为什么我劝你别急着辞职', summary: '职业思考' },
  { id: 'a5', title: '独立开发者的定价策略', summary: '定价经验' },
]

const reportArticles = [
  { title: '我用三个月做了个微信小程序，踩了这些坑', publishedAt: '2026-11-02', reads: 3200 },
  { title: '公众号涨粉 1000 人我做对了什么', publishedAt: '2026-10-15', reads: 180 },
]

test('topic-radar.js 不含任何 node:* 导入以保持浏览器安全', async () => {
  const src = await readFile(new URL('../src/topic-radar.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
})

test('tokenize 抽取中文二字组和英文单词，剔除停用词', () => {
  const tokens = tokenize('微信小程序 miniprogram 开发')
  assert.ok(tokens.has('微信'))
  assert.ok(tokens.has('程序'))
  assert.ok(tokens.has('miniprogram'))
  assert.ok(!tokens.has('为什么'))
})

test('matchTopic 命中相似稿并带阅读数据给结论', () => {
  const result = matchTopic({ title: '微信小程序开发的坑与经验', articles, reportArticles })
  assert.ok(result.matches.length >= 1)
  assert.equal(result.matches[0].articleId, 'a1')
  assert.equal(result.matches[0].reads, 3200)
  assert.match(result.verdict, /3200|3,200|3 阅读|万阅读/)
  assert.ok(result.hasEnoughHistory)
})

test('matchTopic 相似稿阅读表现差时提示换角度', () => {
  const result = matchTopic({ title: '公众号涨粉的方法', articles, reportArticles })
  assert.equal(result.matches[0].articleId, 'a2')
  assert.match(result.verdict, /换个切入角度/)
})

test('matchTopic 未导入阅读数据时不给表现结论', () => {
  const result = matchTopic({ title: '微信小程序开发的坑', articles })
  assert.equal(result.matches[0].reads, null)
  assert.match(result.verdict, /导入公众号数据报告/)
})

test('matchTopic 历史稿太少时只列参考不给结论', () => {
  const few = articles.slice(0, 2)
  const result = matchTopic({ title: '微信小程序开发的坑', articles: few, reportArticles })
  assert.ok(result.matches.length >= 1)
  assert.equal(result.verdict, '')
  assert.equal(result.hasEnoughHistory, false)
})

test('buildRadar 只保留有命中的条目，键取 url', () => {
  const radar = buildRadar({
    items: [
      { title: '微信小程序开发的坑', url: 'https://example.com/1' },
      { title: 'NBA 总决赛比分', url: 'https://example.com/2' },
    ],
    articles,
    reportArticles,
  })
  assert.ok(radar['https://example.com/1'])
  assert.equal(radar['https://example.com/2'], undefined)
})
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArticle, discardSnapshot, listMeta, snapshot } from '../src/article.js'
import { drawSlip } from '../client/colophon-canvas.js'
import {
  fitSlipTitle,
  PAPER_STOCKS,
  SLIP_LAYOUTS,
  buildColophonSlipData,
  computeYearlySequence,
  formatColophonPlainText,
  formatWritingSpan,
  hasEverPushedDraft,
  markDraftPushed,
  wrapEditorialLines,
} from '../client/colophon-model.js'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: key => map.delete(key),
  }
}

test('formatWritingSpan 按分钟、小时、天给出克制表达', () => {
  const start = '2026-12-01T10:00:00.000Z'
  assert.deepEqual(formatWritingSpan(start, '2026-12-01T10:02:00.000Z'), { value: '当日', unit: '成稿' })
  assert.deepEqual(formatWritingSpan(start, '2026-12-01T10:35:00.000Z'), { value: '35', unit: '分钟' })
  assert.deepEqual(formatWritingSpan(start, '2026-12-01T15:00:00.000Z'), { value: '5', unit: '小时' })
  assert.deepEqual(formatWritingSpan(start, '2026-12-04T10:00:00.000Z'), { value: '3', unit: '天' })
  assert.deepEqual(formatWritingSpan(null, Date.now()), { value: '当日', unit: '成稿' })
})

test('computeYearlySequence 统计当年全部已发布稿件（含已归档），归档不改写后续稿件序次', () => {
  const articles = [
    { id: 'old', publishedAt: '2025-12-30T10:00:00.000Z', archivedAt: null },
    { id: 'p2', publishedAt: '2026-06-10T10:00:00.000Z', archivedAt: null },
    { id: 'p1', publishedAt: '2026-02-01T10:00:00.000Z', archivedAt: null },
    { id: 'arch', publishedAt: '2026-03-01T10:00:00.000Z', archivedAt: '2026-04-01T00:00:00.000Z' },
    { id: 'draft', publishedAt: null, archivedAt: null },
  ]
  const ref = Date.parse('2026-12-09T12:00:00.000Z')
  assert.equal(computeYearlySequence(articles, { id: 'p1', publishedAt: '2026-02-01T10:00:00.000Z' }, ref), 1)
  assert.equal(computeYearlySequence(articles, { id: 'arch', publishedAt: '2026-03-01T10:00:00.000Z' }, ref), 2)
  assert.equal(computeYearlySequence(articles, { id: 'p2', publishedAt: '2026-06-10T10:00:00.000Z' }, ref), 3)
  assert.equal(computeYearlySequence(articles, { id: 'draft', publishedAt: null }, ref), 4)
})

test('snapshot 持久化累计修改次数，超过 HISTORY_MAX(20) 后仍准确反映真实打磨稿次', () => {
  const article = createArticle({ topic: '长文打磨', markdown: '# 标题\n\n第一段正文。' })
  for (let i = 0; i < 25; i += 1) {
    snapshot(article, `第 ${i + 1} 次修改`)
  }
  assert.equal(article.history.length, 20)
  assert.equal(listMeta(article).revisionCount, 25)
  const slip = buildColophonSlipData({ meta: listMeta(article), articles: [listMeta(article)] })
  assert.equal(slip.draftRounds, 26)

  // 历史满 20 条时，无改动回退快照应同步回拨累计次数并恢复被挤掉的最旧历史
  const oldestBefore = article.history[0].label
  const token = snapshot(article, '无改动操作')
  assert.equal(listMeta(article).revisionCount, 26)
  assert.equal(article.history.length, 20)
  assert.notEqual(article.history[0].label, oldestBefore)
  discardSnapshot(article, token)
  assert.equal(listMeta(article).revisionCount, 25)
  assert.equal(article.history.length, 20)
  assert.equal(article.history[0].label, oldestBefore)
})

test('markDraftPushed 只在首次推送返回 true，后续重复推送静默记录', () => {
  const storage = memoryStorage()
  assert.equal(hasEverPushedDraft('a1', storage), false)
  assert.equal(markDraftPushed('a1', { now: 1000, storage }), true)
  assert.equal(hasEverPushedDraft('a1', storage), true)
  assert.equal(markDraftPushed('a1', { now: 2000, storage }), false)
  assert.equal(markDraftPushed('a2', { now: 3000, storage }), true)
})

test('buildColophonSlipData 组装付梓与已刊两套印记数据与纯文本摘要', () => {
  const now = new Date(2026, 11, 9, 22, 18).getTime()
  const meta = {
    id: 'a1',
    title: '把复杂工具做回一张纸',
    createdAt: new Date(2026, 11, 6, 22, 18).toISOString(),
    chars: 4280,
    revisionCount: 13,
    coverId: 'cov1',
    publishedAt: null,
  }
  const slip = buildColophonSlipData({
    meta,
    articles: [meta],
    colophonName: '小钥',
    mode: 'draft',
    styleName: '编辑部',
    paletteName: '松柏金',
    now,
  })
  assert.equal(slip.seal.top, '付')
  assert.equal(slip.seal.bottom, '梓')
  assert.equal(slip.kindLabel, '付梓校样单')
  assert.equal(slip.draftRounds, 14)
  assert.equal(slip.span.value, '3')
  assert.equal(slip.span.unit, '天')
  assert.equal(slip.sequence, 1)
  assert.equal(slip.issueNo, 'NO. 001')
  assert.equal(slip.colophon, '小钥 · 编辑部')
  assert.match(slip.subline, /编辑部 · 松柏金/)

  const plain = formatColophonPlainText(slip)
  assert.match(plain, /付梓校样单/)
  assert.match(plain, /4,280 字/)
  assert.match(plain, /打磨 14 稿/)

  const pubSlip = buildColophonSlipData({
    meta: { ...meta, excerpt: '把工作流收回到一张纸的克制里，写完就能直接发。', publishedAt: new Date(now).toISOString() },
    articles: [meta],
    mode: 'published',
    now,
  })
  assert.equal(pubSlip.subline, '把工作流收回到一张纸的克制里，写完就能直接发。')
})

test('wrapEditorialLines 遵守中文避头尾、英文整词换行并清理省略号前弱标点', () => {
  const measure = str => Array.from(str).reduce((w, ch) => w + (/[\u0020-\u007e]/.test(ch) ? 0.55 : 1), 0)

  // 恰好在逗号处折行：次行首不得出现逗号
  const title = '解放双手！纳米Work自动剪视频实测，这几个玩法值得试'
  const lines = wrapEditorialLines(title, measure, 15.3, 2)
  assert.equal(lines.length, 2)
  assert.equal(/^[，。！？；：、]/.test(lines[1]), false)

  // 英文词 Work 不被拆断
  const engLines = wrapEditorialLines('自动测试纳米Work工具链', measure, 7.2, 2)
  assert.equal(engLines.some(l => l.endsWith('Wo') || l.startsWith('rk')), false)

  // 末行截断时清掉逗号，不出现「实测，…」
  const truncated = wrapEditorialLines('解放双手！纳米Work自动剪视频实测，这几个玩法值得试', measure, 15.8, 1)
  assert.equal(truncated.length, 1)
  assert.equal(truncated[0].endsWith('，…'), false)
  assert.equal(truncated[0].endsWith('…'), true)

  // 超长英文/数字串折到末行且后面无其他 token 时必须重新测量并截断，不得溢出 maxWidth
  const charLen = s => Array.from(s).length
  const overlong2 = wrapEditorialLines('中文 abcdefghijklmnopqrstuvwxyz', charLen, 8, 2)
  assert.equal(overlong2.length, 2)
  assert.ok(overlong2.every(line => charLen(line) <= 8), `expected all lines <= 8, got ${JSON.stringify(overlong2)}`)
  assert.equal(overlong2[1], 'abcdefg…')

  const overlong3 = wrapEditorialLines('中文 abcdefghijklmnopqrstuvwxyz 结尾', charLen, 8, 3)
  assert.equal(overlong3.length, 3)
  assert.ok(overlong3.every(line => charLen(line) <= 8), `expected all lines <= 8, got ${JSON.stringify(overlong3)}`)
  assert.equal(overlong3[1], 'abcdefgh')
  assert.equal(overlong3[2], 'ijklmno…')
})

test('长票与横笺按标题宽度均衡断行，型号和版本号保持同行', () => {
  const measure = (str, size) => Array.from(str).reduce((w, ch) =>
    w + size * (ch === ' ' ? 0.25 : ch.charCodeAt(0) > 127 ? 1 : 0.55), 0)
  const title = '本以为国产模型接不住，Step 5 半小时改十几个文件一次走通'
  for (const wide of [false, true]) {
    const width = wide ? 408 : 528
    const { lines, size } = fitSlipTitle(title, measure, width, wide)
    assert.equal(lines.length, 2)
    assert.ok(lines.some(line => line.includes('Step 5')))
    assert.equal(lines.join('').replaceAll(' ', ''), title.replaceAll(' ', ''))
    assert.ok(lines.every(line => measure(line, size) <= width))
    const long = fitSlipTitle('中文长标题'.repeat(30), measure, width, wide)
    assert.equal(long.lines.length, wide ? 3 : 4)
    assert.ok(long.lines.at(-1).endsWith('…'))
  }
})

test('三种纸色的长票与横笺使用同一套绘制坐标，替代封面左对齐，印章留在纸内', () => {
  const createLayer = () => {
    const labels = []
    const ctx = new Proxy({
      measureText: text => ({ width: text.length * 14 }),
      fillText(text, x, y) { labels.push({ text, x, y, align: this.textAlign }) },
      createLinearGradient: () => ({ addColorStop() {} }),
    }, { get: (target, key) => target[key] ?? (() => {}) })
    return { style: {}, labels, getContext: () => ctx }
  }
  for (const { id: stock } of PAPER_STOCKS) {
    for (const { id: layout } of SLIP_LAYOUTS) {
      for (const mode of ['draft', 'published']) {
        const paper = createLayer()
        const stamp = createLayer()
        const slip = buildColophonSlipData({ mode, meta: { title: '一张校样' } })
        const pos = drawSlip(paper, stamp, slip, stock, layout, null)
        assert.equal(paper.width, layout === 'slip' ? 1240 : 1920)
        if (layout === 'exlibris') assert.equal(paper.height, 1080)
        assert.equal(paper.labels.find(item => /EDITION|SPECIMEN/.test(item.text)).align, 'left')
        assert.ok(pos.x > 0 && pos.x + stamp.width < paper.width)
        assert.ok(pos.y > 0 && pos.y + stamp.height < paper.height)
        assert.deepEqual(stamp.labels.map(item => item.text), [slip.seal.top, slip.seal.bottom])
      }
    }
  }
})

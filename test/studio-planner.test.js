import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildSeriesOutline, compressSeriesOutline, parseStudioCsv, planComic, planSeries, resolveLayoutMode,
} from '../src/studio-planner.js'
import { STUDIO_SERIES_OUTLINE_MAX } from '../src/studio-prompt.js'

const CATALOG = {
  ready: true,
  styles: [{ id: 'FA-001', name: '极简手绘' }, { id: 'FB-002', name: '厚涂写实' }],
  layouts: [
    { id: 'SC-001', name: '摄影图' },
    { id: 'SC-021', name: '纯画面' },
    { id: 'EC-001', name: '电商主图' },
    { id: 'SB-001', name: '四格漫画' },
  ],
  colors: [{ id: 'C-01', name: '赤红' }],
  tones: [{ id: 'T-01', name: '清透' }],
}

const reply = (obj) => async () => (typeof obj === 'string' ? obj : JSON.stringify(obj))

test('CSV：表头识别 / 无表头列序 / 引号与换行 / CRLF 与 BOM / Tab 分隔', () => {
  const withHeader = parseStudioCsv('主题,标题,文案,图型\n雨夜便利店,深夜营业,新品咖啡上市,sc-001\n清晨公园,晨跑,一起出发,', { catalog: CATALOG })
  assert.equal(withHeader.cards.length, 2)
  assert.deepEqual(withHeader.cards[0], { title: '深夜营业', theme: '雨夜便利店', text: '新品咖啡上市', layout: 'SC-001' })
  assert.equal(withHeader.cards[1].layout, '')
  assert.equal(withHeader.cards[1].title, '晨跑')

  const noHeader = parseStudioCsv('雨夜的霓虹街道,Welcome,SC-001\n海边的日出,,none', { catalog: CATALOG })
  assert.equal(noHeader.cards.length, 2)
  assert.deepEqual(noHeader.cards[0], { title: '雨夜的霓虹街道', theme: '雨夜的霓虹街道', text: 'Welcome', layout: 'SC-001' })
  assert.equal(noHeader.cards[1].layout, 'none')
  assert.equal(noHeader.cards[1].text, '')

  const quoted = parseStudioCsv('\uFEFF主题,文案,图型\r\n"雨夜, 街角","他说 ""快跑""\n然后转身",SC-001\r\n\r\n,,,\r\n清晨,早安,\r\n', { catalog: CATALOG })
  assert.equal(quoted.cards.length, 2)
  assert.equal(quoted.cards[0].theme, '雨夜, 街角')
  assert.equal(quoted.cards[0].text, '他说 "快跑"\n然后转身')
  assert.equal(quoted.cards[1].theme, '清晨')

  const tsv = parseStudioCsv('母题\t文案\t版式\n山间咖啡馆\t窗边热气\tSC-021', { catalog: CATALOG })
  assert.equal(tsv.cards.length, 1)
  assert.deepEqual(tsv.cards[0], { title: '山间咖啡馆', theme: '山间咖啡馆', text: '窗边热气', layout: 'SC-021' })
})

test('CSV：0 行 / 13 行整组拒绝 / 缺主题 / 非法图型 / 空内容与非字符串', () => {
  assert.throws(() => parseStudioCsv('', {}), /CSV 内容不能为空/)
  assert.throws(() => parseStudioCsv(null, {}), /CSV 内容不能为空/)
  assert.throws(() => parseStudioCsv('   \n  \n', {}), /CSV 内容不能为空/)
  assert.throws(() => parseStudioCsv('主题,文案\n', {}), /CSV 中没有可用的行/)
  assert.throws(() => parseStudioCsv('文案,图型\n只有文案,SC-001', { catalog: CATALOG }), /CSV 表头需包含「主题」列/)

  const thirteen = ['主题,文案'].concat(Array.from({ length: 13 }, (_, i) => `画面${i + 1},文案${i + 1}`)).join('\n')
  assert.throws(() => parseStudioCsv(thirteen, {}), (err) => {
    assert.equal(err.status, 400)
    assert.match(err.message, /系列图最多 12 张/)
    assert.match(err.message, /13 行/)
    return true
  })
  const twelve = ['主题,文案'].concat(Array.from({ length: 12 }, (_, i) => `画面${i + 1},文案${i + 1}`)).join('\n')
  assert.equal(parseStudioCsv(twelve, { catalog: CATALOG }).cards.length, 12)

  assert.throws(() => parseStudioCsv('主题,文案\n,缺主题', {}), /CSV 第 2 行缺少主题/)
  assert.throws(() => parseStudioCsv('主题,图型\n画面,ZZ-999', { catalog: CATALOG }), /CSV 第 2 行图型编号不正确：ZZ-999/)
  assert.throws(() => parseStudioCsv('主题,图型\n画面,SC-999', { catalog: CATALOG }), /CSV 第 2 行图型编号不存在：SC-999/)
  const offline = parseStudioCsv('主题,图型\n画面,SC-999', {})
  assert.equal(offline.cards[0].layout, 'SC-999')

  const huge = '主题\n' + 'a'.repeat(300 * 1024)
  assert.throws(() => parseStudioCsv(huge, {}), /CSV 内容过大/)
})

test('CSV 不调用模型：纯函数、结果可 JSON 往返', () => {
  const result = parseStudioCsv('主题,文案,图型\n晨雾中的桥,早安,SC-001', { catalog: CATALOG })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('resolveLayoutMode 与系列张数校验', async () => {
  assert.equal(resolveLayoutMode(''), 'ai')
  assert.equal(resolveLayoutMode('FIXED'), 'fixed')
  assert.equal(resolveLayoutMode('none'), 'none')
  assert.throws(() => resolveLayoutMode('auto'), /图型策略只能是 ai、fixed 或 none/)

  for (const bad of [0, 13, 1.5, 'abc', null, undefined]) {
    await assert.rejects(() => planSeries({ topic: '早餐', count: bad, layoutMode: 'none' }), /系列图张数需为 1–12 之间的整数/)
  }
  await assert.rejects(() => planSeries({ topic: '   ', count: 2 }, {}), /请填写整套系列图的母题/)
  await assert.rejects(() => planSeries({ topic: '早餐', count: 2, layoutMode: 'fixed', fixedLayout: '' }, {}), /请指定固定图型编号/)
  await assert.rejects(() => planSeries({ topic: '早餐', count: 2, layoutMode: 'fixed', fixedLayout: 'ZZ-001' }, {}), /未知的固定图型编号/)
  await assert.rejects(() => planSeries({ topic: '早餐', count: 2, layoutMode: 'fixed', fixedLayout: 'SC-999', catalog: CATALOG }), /未知的固定图型编号/)
})

test('planSeries：无模型时占位回退（含 none / fixed / 配方默认图型）', async () => {
  const fb = await planSeries({ topic: '山间咖啡馆的四季', count: 3, layoutMode: 'ai', recipe: { layout: 'SC-001' }, catalog: CATALOG }, {})
  assert.equal(fb.mode, 'series')
  assert.equal(fb.source, 'fallback')
  assert.equal(fb.count, 3)
  assert.equal(fb.cards.length, 3)
  assert.deepEqual(fb.cards.map(c => c.title), ['第 1 张', '第 2 张', '第 3 张'])
  assert.ok(fb.cards.every(c => c.layout === 'SC-001'))
  assert.ok(fb.cards[0].theme.includes('山间咖啡馆的四季'))
  assert.ok(Array.from(fb.seriesOutline).length <= STUDIO_SERIES_OUTLINE_MAX)
  assert.equal(fb.recommended, undefined)

  const none = await planSeries({ topic: '早餐', count: 1, layoutMode: 'none' }, {})
  assert.equal(none.cards[0].layout, 'none')
  const fixed = await planSeries({ topic: '早餐', count: 2, layoutMode: 'fixed', fixedLayout: 'SC-021', catalog: CATALOG }, {})
  assert.ok(fixed.cards.every(c => c.layout === 'SC-021'))
  const noRecipe = await planSeries({ topic: '早餐', count: 2 }, {})
  assert.ok(noRecipe.cards.every(c => c.layout === 'none'))

  const threw = await planSeries({ topic: '早餐', count: 2, layoutMode: 'none' }, { callModelFn: async () => { throw new Error('boom') } })
  assert.equal(threw.source, 'fallback')
  assert.equal(threw.cards.length, 2)
})

test('planSeries：模型 JSON 校验、裁剪、补齐、非法图型回退与推荐白名单', async () => {
  let seen = null
  const cards = [
    { title: 'A'.repeat(80), theme: '雨夜霓虹下的小店，' + '长'.repeat(400), text: 'T'.repeat(800), layout: 'sb-001' },
    '清晨公园的慢跑者',
    { theme: '第三人称无效图型回退', layout: 'SC-999' },
  ]
  const out = await planSeries({
    topic: '城市一天',
    count: 4,
    layoutMode: 'ai',
    layoutRequirement: '前两张留白',
    recipe: { ratio: '3:4', mode: 'pure-image', layout: 'SC-021' },
    catalog: CATALOG,
  }, {
    callModelFn: async (request) => {
      seen = request
      return JSON.stringify({
        cards,
        recommended: { style: 'FA-001', style2: 'FA-001', layout: 'SC-001', color: 'C-99', tone: 'T-01', extra: '不应采纳' },
      })
    },
  })
  assert.equal(out.source, 'ai')
  assert.equal(out.cards.length, 4)
  assert.equal(seen.task, 'studio-plan')
  assert.ok(seen.system.includes('只输出 JSON'))
  assert.ok(seen.user.includes('城市一天'))
  assert.ok(seen.user.includes('前两张留白'))
  assert.ok(seen.user.includes('整套比例：3:4'))
  assert.ok(seen.user.includes('SC-001=摄影图'))
  assert.equal(seen.maxTokens, 600 + 4 * 320)

  assert.equal(out.cards[0].title.length, 60)
  assert.equal(out.cards[0].theme.length, 300)
  assert.equal(out.cards[0].text.length, 600)
  assert.equal(out.cards[0].layout, 'SB-001')
  assert.equal(out.cards[1].theme, '清晨公园的慢跑者')
  assert.equal(out.cards[1].layout, 'SC-021')
  assert.equal(out.cards[2].layout, 'SC-021')
  assert.equal(out.cards[3].title, '第 4 张')
  assert.equal(out.cards[3].layout, 'SC-021')
  assert.deepEqual(out.recommended, { style: 'FA-001', layout: 'SC-001', tone: 'T-01' })
  assert.ok(Array.from(out.seriesOutline).length <= STUDIO_SERIES_OUTLINE_MAX)

  const fixed = await planSeries({ topic: '城市一天', count: 2, layoutMode: 'fixed', fixedLayout: 'SC-001', catalog: CATALOG }, {
    callModelFn: reply([{ title: 'a', theme: 'b', text: 'c', layout: 'SB-001' }, { theme: 'd', layout: 'none' }]),
  })
  assert.ok(fixed.cards.every(c => c.layout === 'SC-001'))
  const noneMode = await planSeries({ topic: '城市一天', count: 1, layoutMode: 'none' }, {
    callModelFn: reply({ items: [{ title: 'a', theme: 'b', layout: 'SC-001' }] }),
  })
  assert.equal(noneMode.cards[0].layout, 'none')
  assert.equal(noneMode.cards[0].title, 'a')
})

test('seriesOutline：压缩与 420 字上限（按码点截断）', () => {
  const long = '画'.repeat(1000)
  const compressed = compressSeriesOutline(long)
  assert.equal(Array.from(compressed).length, STUDIO_SERIES_OUTLINE_MAX)
  assert.ok(compressed.endsWith('…'))
  assert.equal(compressSeriesOutline('  短文本  ', 420), '短文本')

  const outline = buildSeriesOutline({
    topic: '城市一天',
    cards: [
      { title: '早安', theme: '清晨的街道' },
      { title: '第 2 张', theme: '午后的公园' },
      { title: '第三张', theme: '' },
      { title: '', theme: '' },
    ],
  })
  assert.ok(outline.includes('本套共 3 张系列图'))
  assert.ok(outline.includes('不要把其他张的主题、标题或画面画进当前图'))
  // 总纲会注入每一张的提示词，不能携带母题列举或任何一张的内容。
  assert.ok(!outline.includes('城市一天'))
  assert.ok(!outline.includes('清晨的街道'))
  assert.ok(!outline.includes('午后的公园'))
  assert.ok(!outline.includes('第三张'))
  assert.ok(Array.from(outline).length <= STUDIO_SERIES_OUTLINE_MAX)
  const empty = buildSeriesOutline({ topic: 'x'.repeat(1000), cards: [] })
  assert.ok(empty.includes('本套系列图'))
  assert.ok(!empty.includes('xxxxxxxx'))
  assert.ok(Array.from(empty).length <= STUDIO_SERIES_OUTLINE_MAX)
})

test('planComic：页数 2–12 校验、缺源报错、占位回退与 SB 默认图型', async () => {
  await assert.rejects(() => planComic({ source: '', count: 2 }, {}), /请提供故事梗概或原文/)
  for (const bad of [1, 13, 2.5, 'x']) {
    await assert.rejects(() => planComic({ source: '一只猫', count: bad }, {}), /漫图页数需为 2–12 之间的整数/)
  }
  const fb = await planComic({ source: '一只猫的冒险', count: 3, recipe: { layout: 'none' } }, {})
  assert.equal(fb.mode, 'comic')
  assert.equal(fb.source, 'fallback')
  assert.equal(fb.pages.length, 3)
  assert.deepEqual(fb.pages.map(p => p.title), ['第 1 页', '第 2 页', '第 3 页'])
  assert.ok(fb.pages.every(p => p.layout === 'SB-002'))
  assert.ok(Array.from(fb.outline).length <= STUDIO_SERIES_OUTLINE_MAX)

  const fixed = await planComic({ source: '一只猫的冒险', count: 2, layoutMode: 'fixed', fixedLayout: 'SB-001', catalog: CATALOG }, {})
  assert.ok(fixed.pages.every(p => p.layout === 'SB-001'))
  const recipeSb = await planComic({ source: '一只猫的冒险', count: 2, recipe: { layout: 'SB-001' } }, {})
  assert.ok(recipeSb.pages.every(p => p.layout === 'SB-001'))
  const aiFallback = await planComic({ source: '一只猫的冒险', count: 2, recipe: { layout: 'SC-001' } }, {})
  assert.ok(aiFallback.pages.every(p => p.layout === 'SB-002'))
})

test('planComic：模型输出 outline/pages 校验、补齐、非法图型回退与角色设定注入', async () => {
  let seen = null
  const out = await planComic({
    source: '小狐狸找月亮',
    count: 4,
    layoutMode: 'ai',
    catalog: CATALOG,
    characterNotes: ['小狐狸：红色围巾', '月亮：会眨眼'],
  }, {
    callModelFn: async (request) => {
      seen = request
      return JSON.stringify({
        outline: '小狐狸在夜里出发寻找月亮，最后发现月亮一直在天上。',
        pages: [
          { title: '出发', theme: '小狐狸背包出门', text: '今晚一定要找到月亮', layout: 'SB-001', narration: '夜晚的森林', dialogue: '小狐狸：出发！' },
          { title: '迷路', theme: '小狐狸在岔路口', layout: 'SC-999' },
          '第三页是一段字符串',
        ],
      })
    },
  })
  assert.equal(seen.task, 'studio-comic-plan')
  assert.ok(seen.user.includes('角色设定：小狐狸：红色围巾；月亮：会眨眼'))
  assert.equal(seen.maxTokens, 800 + 4 * 360)
  assert.equal(out.source, 'ai')
  assert.equal(out.pages.length, 4)
  assert.equal(out.outline, '小狐狸在夜里出发寻找月亮，最后发现月亮一直在天上。')
  assert.equal(out.pages[0].title, '出发')
  assert.equal(out.pages[0].layout, 'SB-001')
  assert.equal(out.pages[0].narration, '夜晚的森林')
  assert.equal(out.pages[0].dialogue, '小狐狸：出发！')
  assert.equal(out.pages[1].layout, 'SB-002')
  assert.equal(out.pages[2].theme, '第三页是一段字符串')
  assert.equal(out.pages[2].layout, 'SB-002')
  assert.equal(out.pages[3].title, '第 4 页')
  assert.equal(out.pages[3].layout, 'SB-002')

  const capped = await planComic({ source: 'x'.repeat(12000), count: 2 }, {})
  assert.equal(capped.pages.length, 2)
  const longOutline = await planComic({ source: '故事', count: 2 }, {
    callModelFn: reply({ outline: '长'.repeat(2000), pages: [{ theme: 'a' }, { theme: 'b' }] }),
  })
  assert.ok(Array.from(longOutline.outline).length <= STUDIO_SERIES_OUTLINE_MAX)
})

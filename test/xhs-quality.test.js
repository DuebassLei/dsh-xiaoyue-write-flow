import test from 'node:test'
import assert from 'node:assert/strict'
import { BALANCE_SCRIPT_SRC as source } from '../src/xhs-balance-script.js'
import { auditXhsDeck, classifyTemplateDeckPages, groupXhsWarnings, qualityPrompt, readXhsPage } from '../client/xhs-quality.js'
import { resolveArtboardClassName } from '../client/xhs-card-html.js'

const card = { kind:'list', heading:'如何把图片做得更好', lines:['共12次尝试'], html:'<main><p>共12次尝试</p></main>' }
const page = (extra = {}) => ({
  text: [{ copy:card.heading, size:56, font:'Song', color:'black' }, { copy:'共12次尝试', size:32 }],
  gap:120, end:1200, artwork:true, ...extra,
})
const labels = (p, c = card) => auditXhsDeck([c], [p]).pages.flatMap(x => x.issues.map(i => i.label))

test('只在自由模式启用文字层保护，不改固定模板或没有蓝图的纯插画', () => {
  assert.match(resolveArtboardClassName(card, { designPrompt:'海上日落' }), /is-free/)
  assert.doesNotMatch(resolveArtboardClassName(card, { designPrompt:'瑞士山岳海报' }), /is-free/)
  assert.doesNotMatch(resolveArtboardClassName({ html:'<svg></svg>' }), /is-free/)
})

test('缺字、改写、关键数字和备用排版可区分，生成要求不会覆盖原始卡片', () => {
  assert.deepEqual(labels(page()), [])
  assert.deepEqual(labels(page({ text:[] })), ['未检测到可见文字'])
  assert.deepEqual(labels(page({ text:[{ copy:'08 / 08', size:20 }] })), ['未检测到可见文字'])
  assert.deepEqual(labels(page(), { ...card, imageUrl:'https://example.org/image.jpg' }), ['未看到配图'])
  assert.deepEqual(labels(page({ fallback:true })), ['已使用备用排版'])
  const report = auditXhsDeck([card], [page({ text:[{ copy:'完全不同的标题112次', size:36 }] })])
  const prompt = qualityPrompt(report.pages[0].issues)
  assert.match(prompt, /标题可能有改动/)
  assert.match(prompt, /核对数字 12次/)
  assert.equal(card.lines[0], '共12次尝试')
  assert.equal(auditXhsDeck([card], [null]).pending, true)
  assert.ok(qualityPrompt(Array(50).fill({ label:'小字', advice:'放大正文' })).length <= 400)
})

test('有意留白不触发正文页规则，图片和裁切独立提示', () => {
  for (const kind of ['quote','cover']) assert.deepEqual(labels(page({ gap:500, end:600 }), { ...card, kind }), [])
  assert.deepEqual(labels(page({ gap:320 })), ['留白偏多'])
  assert.deepEqual(labels(page({ end:760 })), ['留白偏多'])
  assert.deepEqual(labels(page({ clipped:true, broken:true, distorted:true })), ['可能有裁切','图片加载失败','图片可能拉伸'])
  assert.deepEqual(labels(page({ text:[{ copy:card.heading + '12次', size:18 }] })), ['正文偏小'])
})

test('仅在内页有稳定多数时提醒风格漂移，封面尾页不参与', () => {
  const outlier = page({ artwork:false, text:[{ copy:card.heading+'12次', size:44, font:'Hei', color:'red' }] })
  const cards = [card, card, card, card, { ...card, kind:'end' }]
  const report = auditXhsDeck(cards, [page(), page(), page(), outlier, outlier])
  assert.deepEqual(report.pages.map(p => p.index), [0,3])
  assert.deepEqual(report.pages[1].issues.map(i => i.label), ['字体与配色有变化','插画较少'])
  assert.deepEqual(auditXhsDeck(cards.slice(0,3), [page(), page(), outlier]).pages, [])
})

test('实际字框按缩放还原，双栏不误报，隐藏文字和完全裁切不算有效内容', t => {
  const scale = .2
  function rect(x,y,w,h) {
    return { left:x*scale, top:y*scale, right:(x+w)*scale, bottom:(y+h)*scale, width:w*scale, height:h*scale }
  }
  const root = { dataset:{}, getBoundingClientRect:() => rect(0,0,1080,1440), querySelectorAll:() => [] }
  const el = { closest:() => null, parentElement:root, getBoundingClientRect:() => rect(0,0,1080,500),
    style:{ visibility:'visible', opacity:'1', color:'rgb(20,20,20)', overflowX:'visible', overflowY:'visible', fontSize:'30px' } }
  const nodes = [0,1].map(i => ({ textContent:'这是一组双栏示例内容', parentElement:el, rect:rect(i*500,600,460,40) }))
  const doc = {
    createTreeWalker:() => { let index = 0; return { nextNode() { this.currentNode = nodes[index++]; return this.currentNode } } },
    createRange:() => ({ selectNodeContents(n) { this.node = n }, getClientRects() { return [this.node.rect] } }),
  }
  const visible = new Function('document','NodeFilter','getComputedStyle',source+'\nreturn hasPaintedCopy')(doc, { SHOW_TEXT:4 }, n => n.style)
  for (const [name,value] of Object.entries({ document:doc, NodeFilter:{ SHOW_TEXT:4 }, getComputedStyle:n => n.style })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable:true, value })
    t.after(() => old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name])
  }
  assert.equal(readXhsPage(root).overlap, false)
  assert.equal(readXhsPage(root).end, 640)
  assert.equal(visible(root,root.getBoundingClientRect()), true)
  nodes[1].rect = rect(200,600,460,40)
  assert.equal(readXhsPage(root).overlap, true)
  el.style.overflowY = 'hidden'
  assert.equal(readXhsPage(root).clipped,true)
  assert.equal(visible(root,root.getBoundingClientRect()), false)
  el.style.overflowY = 'visible'
  el.style.opacity = '0'
  assert.equal(readXhsPage(root).text.length,0)
  assert.equal(visible(root,root.getBoundingClientRect()), false)
})

test('历史建议合并同类配色，排除页码而不丢失正文里的同值数字', () => {
  const cards = Array.from({ length:8 }, (_, i) => ({ html:'<span>长卷 · 0' + (i+1) + ' / 08</span>' }))
  cards[1].lines = ['本期编号 02']
  const warnings = [
    '第 1 页包含硬编码主色（#C84B36），切换配色主题时可能不联动',
    '第 1 页卡片出现原文没有的数字：01、08',
    '第 2 页卡片出现原文没有的数字：02、08、59',
    '第 3 页包含硬编码主色（#527F70、#B7CFC5），切换配色主题时可能不联动',
    '第 3 页金句偏离原文较多',
    '正文偏长',
  ]
  const groups = groupXhsWarnings(warnings, cards)
  assert.equal(groups.length, 4)
  assert.deepEqual(groups[0].links, [{ index:0, colors:['#C84B36'] }, { index:2, colors:['#527F70','#B7CFC5'] }])
  assert.equal(groups[1].advice, '原文中未找到 02、59')
  assert.equal(groups[2].links[0].index, 2)
  assert.equal(groups[3].advice, '正文偏长')
})

test('模板合格页筛选：排除白页、未精绘、pending、裁切、重叠、破图与备用排版，按角色统计并在无合格内页时阻止收藏', () => {
  const visual = { titleFont: 'Songti SC', titleSize: 60, bodyFont: 'PingFang SC', bodySize: 28, paper: '#FAF7F2', titleColor: '#111111' }
  const okPage = () => page({ visual })
  const eightCards = [
    { ...card, kind: 'cover' },
    { ...card, kind: 'steps' },
    { ...card, kind: 'list', html: '' }, // 未精绘
    { ...card, kind: 'compare' }, // 白页
    { ...card, kind: 'metrics' }, // 备用排版
    { ...card, kind: 'grid' }, // 破图 + 裁切
    { ...card, kind: 'quote' }, // 文字重叠
    { ...card, kind: 'end' },
  ]
  const eightPages = [
    okPage(),
    okPage(),
    okPage(),
    page({ visual, text: [] }),
    page({ visual, fallback: true }),
    page({ visual, broken: true, clipped: true }),
    page({ visual, overlap: true }),
    okPage(),
  ]

  const summary = classifyTemplateDeckPages(eightCards, eightPages)
  assert.equal(summary.canCollect, true)
  assert.equal(summary.totalPages, 8)
  assert.equal(summary.eligiblePages, 3) // cover(1), steps(2), end(8)
  assert.equal(summary.byRole.cover.eligible, 1)
  assert.equal(summary.byRole.interior.total, 5)
  assert.equal(summary.byRole.interior.eligible, 1)
  assert.equal(summary.byRole.quote.eligible, 0)
  assert.equal(summary.byRole.end.eligible, 1)
  assert.equal(summary.excludedPages.length, 5)
  assert.ok(summary.excludedPages.find(p => p.page === 3)?.reasons.includes('精绘未完成'))
  assert.ok(summary.excludedPages.find(p => p.page === 4)?.reasons.includes('未检测到可见文字'))
  assert.ok(summary.excludedPages.find(p => p.page === 5)?.reasons.includes('已使用备用排版'))
  assert.ok(summary.excludedPages.find(p => p.page === 6)?.reasons.includes('图片加载失败'))
  assert.ok(summary.excludedPages.find(p => p.page === 6)?.reasons.includes('可能有裁切'))
  assert.ok(summary.excludedPages.find(p => p.page === 7)?.reasons.includes('文字可能重叠'))

  // 仅封面、金句、尾页合格而普通内页全部异常时，阻止提交并提示先完成一张可用内页
  const noInterior = classifyTemplateDeckPages(
    [
      { ...card, kind: 'cover' },
      { ...card, kind: 'steps' },
      { ...card, kind: 'quote' },
      { ...card, kind: 'list' },
      { ...card, kind: 'end' },
    ],
    [
      okPage(),
      page({ visual, pending: true }),
      okPage(),
      page({ visual, fallback: true }),
      okPage(),
    ],
  )
  assert.equal(noInterior.canCollect, false)
  assert.equal(noInterior.byRole.interior.eligible, 0)
  assert.match(noInterior.blockingReason, /请先完成一张可用内页/)
})

test('Task 16: auditXhsDeck 对个人模板有意复用豁免“多页结构相似”，但保留裁切/空白/破图告警且自由稿仍告警', () => {
  const tplHtml = '<header><span>栏目</span></header><main><h1>如何把图片做得更好</h1><p>共12次尝试</p></main>'
  const snapshot = {
    id: 'xpt_8f43ab12',
    name: '青绿山水',
    revision: 2,
    spec: {
      deckStyle: 'editorial',
      palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
      type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
      layouts: [{ role: 'interior', pattern: 'steps-river', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] }],
      exemplars: [{ role: 'interior', pattern: 'steps-river', skeletonHtml: '<header><span>{{badge}}</span></header><main><h1>{{heading}}</h1><p>{{item}}</p></main>' }],
    },
  }
  const tplCard = { ...card, layoutArchetype: 'steps-river', html: tplHtml }
  const cards = [tplCard, tplCard, tplCard, tplCard]
  const pages = [page(), page(), page(), page()]

  // 1. 自由稿：仍报“多页结构相似”
  const freeReport = auditXhsDeck(cards, pages, null, null)
  assert.ok(freeReport.pages.some(p => p.issues.some(i => i.label === '多页结构相似')))

  // 2. 个人模板命中样板拓扑：豁免“多页结构相似”
  const personalReport = auditXhsDeck(cards, pages, null, snapshot)
  assert.equal(personalReport.pages.some(p => p.issues.some(i => i.label === '多页结构相似')), false)

  // 3. 个人模板下裁切、空白、破图告警始终保留
  const defectivePages = [page({ clipped: true }), page({ text: [] }), page({ broken: true }), page()]
  const defectReport = auditXhsDeck(cards, defectivePages, null, snapshot)
  const defectLabels = defectReport.pages.flatMap(p => p.issues.map(i => i.label))
  assert.ok(defectLabels.includes('可能有裁切'))
  assert.ok(defectLabels.includes('未检测到可见文字'))
  assert.ok(defectLabels.includes('图片加载失败'))

  // 4. 个人模板下未命中模板拓扑与构图的重复：仍报“多页结构相似”
  const strayHtml = '<section><div><article><p>共12次尝试</p></article></div></section>'
  const strayCard = { ...card, layoutArchetype: 'unregistered-grid', html: strayHtml }
  const strayReport = auditXhsDeck([strayCard, strayCard, strayCard, strayCard], pages, null, snapshot)
  assert.ok(strayReport.pages.some(p => p.issues.some(i => i.label === '多页结构相似')))
})

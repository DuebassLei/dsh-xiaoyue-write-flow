import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDeckStyles, applyDeckMatches, applicableValues, templateValue, deriveTemplateDeckStyle } from '../client/xhs-deck-style.js'
import { normalizeVisualMatch } from '../src/xhs-visual-match.js'
import { normalizeXhs, cardContentVersion } from '../src/derive-shared.js'
import { auditXhsDeck, qualityPrompt } from '../client/xhs-quality.js'
import { buildXhsDeckPreviewHtml } from '../src/xhs-cli-export.js'

const base = { titleFont:'Songti SC, serif', titleSize:60, titleWeight:700, bodyFont:'PingFang SC', bodySize:26,
  paper:'#F7F8F9', titleColor:'#123422', left:68, foot:62 }
const odd = { ...base, titleFont:'Arial', titleSize:82, bodySize:32, titleColor:'#DD2200', left:125 }
const rows = (...styles) => styles.map((visual,index) => ({visual,index}))
const card = { kind:'list', heading:'这一页的主标题', lines:['第一条建议','第二条建议','第三条建议'], html:'<main><h1>这一页的主标题</h1><p>正文内容示例文字</p></main>' }

test('整套对比以稳定多数为准，保留小幅变化，色彩、页边距与手动属性只提示', () => {
  const { pages, standard } = compareDeckStyles(rows(base, base, { ...base, bodySize:27, left:70, paper:'#FFFFFF' }, { ...odd, locked:['bodySize'] }))
  assert.equal(standard.titleSize,60)
  assert.equal(pages[2].changes.length,0)
  assert.deepEqual(pages[3].match,{titleSize:60,titleFont:base.titleFont})
  assert.deepEqual(pages[3].changes.map(c=>c.key),['titleFont','titleSize','bodySize','titleColor','left'])
  assert.equal(pages[3].changes[2].locked,true)
})

test('两套不同排版对半时不强行合并，指定参考页后可跨页对齐和撤销', () => {
  const mixed = rows(odd,base,odd,base)
  assert.ok(compareDeckStyles(mixed).pages.every(page=>!page.match))
  const { pages } = compareDeckStyles(mixed,1)
  const cards = Array(4).fill(card)
  const next = applyDeckMatches(cards,pages)
  assert.equal(next[1],card)
  assert.equal(next[0].visualMatch.bodySize,26)
  assert.equal(next[0].html,card.html)
  assert.notEqual(cardContentVersion(next[0]),cardContentVersion(card))
  assert.deepEqual(applyDeckMatches(next,pages,true),cards)
  assert.equal(compareDeckStyles(rows(base,odd)).pages[0].match,null)
})

test('封面、尾页、引言、未完成和有裁切的内页不提供风格基准，提示词含可核对的差值', () => {
  const cards = ['cover','quote','end','list','list','list','list','list','list'].map(kind=>({...card,kind}))
  const samples = cards.map((_,i)=>({visual:i < 3 || i >= 6 ? odd : base, text:[{copy:card.heading,size:60}], end:1200, gap:0,
    clipped:i===7, fallback:i===8}))
  const report = auditXhsDeck(cards,samples)
  assert.deepEqual(report.deck.pages.map(p=>p.index),[3,4,5,6])
  assert.match(qualityPrompt(report.pages.find(p=>p.index===6).issues), /82px → 60px/)
  assert.equal(auditXhsDeck(cards,[null,...samples.slice(1)]).deck.pages.length,0)
})

test('对齐数据经过存档白名单并接入离线预览，忽略 CSS 注入和异常字号', () => {
  const visualMatch = { titleFont:'"Songti SC", serif', bodyWeight:500, bodySize:8,
    titleSize:1200, bodyFont:'red;}body{display:none}</script>', color:'red' }
  const safe = { titleFont:visualMatch.titleFont, bodyWeight:500 }
  assert.deepEqual(normalizeVisualMatch(visualMatch),safe)
  const deck = normalizeXhs({
    title:'五页视觉测试', body:'这是一段足够长的小红书文章，测试跨页面字体和配色一致性。'.repeat(5),
    tags:['排版','测试','整套视觉'], artDirection:{continuity:'内页使用宋体标题和统一的页码位置'},
    cards:['cover','list','steps','grid','end'].map(kind=>({...card,kind,visualMatch})),
  },{strictCardLength:false})
  assert.deepEqual(deck.cards[1].visualMatch,safe)
  assert.ok(!deck.cards[0].visualMatch && !deck.cards[4].visualMatch)
  assert.match(deck.artDirection.continuity,/内页使用宋体/)
  const preview = buildXhsDeckPreviewHtml(deck)
  assert.match(preview,/fallbackUsed \? null : \{&quot;titleFont/)
  assert.ok(!preview.includes('red;}body'))
})

test('插画笔触变化只提示，不把有实拍图的页面当作缺图', () => {
  const ink = { ...base, illustration:'线描' }
  const {pages} = compareDeckStyles(rows(ink,ink,ink,{ ...base, illustration:'色块' },base))
  assert.equal(pages[3].changes[0].label,'插画形式')
  assert.equal(pages[3].match,null)
  assert.equal(pages[4].changes.length,0)
})

test('整套比较使用自适应之前的字号，页眉页脚和页码缺失分别提醒', () => {
  const normal = {...base,header:true,footer:true,folio:true,width:944,accent:'#136D59'}
  const changed = {...normal,header:false,footer:false,folio:false,width:750,accent:'#C43A21',bodySize:33,bodyBase:26,titleWeight:NaN}
  const last = compareDeckStyles(rows(normal,normal,normal,changed)).pages[3]
  assert.deepEqual(last.changes.map(c=>c.key),['header','footer','folio','width','accent'])
  assert.equal(last.match,null)
  assert.doesNotMatch(JSON.stringify(last.changes),/NaN/)
})

test('手选参考页会改变右侧重绘建议，即使两种风格各占一半', () => {
  const cards = Array(4).fill(card)
  const pages = [base,base,odd,odd].map(visual=>({visual,text:[{copy:card.heading,size:60}],end:1200,gap:0}))
  assert.equal(auditXhsDeck(cards,pages).deck.pages[3].match,null)
  const report = auditXhsDeck(cards,pages,1)
  const prompt = qualityPrompt(report.pages.find(p=>p.index===3).issues)
  assert.match(prompt,/与第 2 页有差异/)
  assert.match(prompt,/标题颜色 #DD2200 → #123422/)
  assert.match(prompt,/标题左距 125px → 68px/)
})

test('个人模板提取共识：支持两页一致内页、按适用页计算 70% 门槛、手选合格页优先、对半回退与手调尾页隔离', () => {
  assert.equal(templateValue([28, 30], 'bodySize'), 28)
  assert.equal(templateValue([28, 36], 'bodySize'), undefined)
  assert.equal(templateValue([28, 30, null], 'bodySize'), undefined)
  assert.equal(templateValue([30, 30, 30, null, null], 'bodySize'), undefined)
  assert.equal(templateValue([30, 30, 30, 38, null], 'bodySize'), undefined)
  assert.equal(templateValue([...Array(7).fill(30), null, null, null], 'bodySize'), 30)
  assert.deepEqual(applicableValues([{ visual: { bodyBase: 26, bodySize: 33 } }], 'bodySize'), [26])
  assert.equal(
    templateValue(
      applicableValues(
        [
          { hasImage: true, visual: {} },
          { hasImage: false, visual: { illustration: '色块' } },
          { hasImage: false, visual: { illustration: '色块' } },
        ],
        'illustration',
      ),
      'illustration',
    ),
    '色块',
  )

  // 1. 常规 5 页作品（封面 + 2 张普通内页 + 金句 + 手调大字尾页）：2 张内页达成共识，尾页 88px 大标题不污染全套
  const fiveCards = ['cover', 'steps', 'list', 'quote', 'end'].map((kind, i) => ({
    ...card,
    kind,
    heading: `第${i + 1}页标题`,
  }))
  const fivePages = [
    { visual: { ...base, titleSize: 84 }, text: [{ copy: '第1页标题', size: 84 }], end: 1220, gap: 60 },
    { visual: { ...base, titleSize: 62, bodyBase: 28, bodySize: 31, illustration: '色块' }, text: [{ copy: '第2页标题正文内容示例文字', size: 31 }], end: 1200, gap: 80, artwork: true },
    { visual: { ...base, titleSize: 64, bodyBase: 30, bodySize: 34, illustration: '色块' }, text: [{ copy: '第3页标题正文内容示例文字', size: 34 }], end: 1210, gap: 80, artwork: true },
    { visual: { ...base, titleSize: 72, paper: '#10231F', titleColor: '#FFFFFF' }, text: [{ copy: '第4页标题', size: 72 }], end: 900, gap: 120 },
    { visual: { ...base, titleSize: 88, bodySize: 36 }, text: [{ copy: '第5页标题', size: 88 }], end: 1180, gap: 90 },
  ]
  const fiveRes = deriveTemplateDeckStyle(fiveCards, fivePages)
  assert.equal(fiveRes.canCollect, true)
  assert.equal(fiveRes.referencePage, null)
  assert.equal(fiveRes.type.title.size, 62)
  assert.equal(fiveRes.type.body.size, 28)
  assert.deepEqual(fiveRes.type.body.range, [31, 34])
  assert.equal(fiveRes.standard.illustration, '色块')
  assert.equal(fiveRes.roleStyles.end.titleSize, 88)
  assert.equal(fiveRes.darkVariantPages.includes(4), true)

  // 2. 6 页含 1 张截图页 + 2 张插画页 + 渐变近似纸色（paperApproximate: true）：插画达成 2/2 共识，渐变近似纸色不锁成全套硬约束
  const sixCards = ['cover', 'steps', 'list', 'compare', 'quote', 'end'].map(kind => ({ ...card, kind }))
  const gradPaperBase = { ...base, paper: '#838E8B', illustration: '线描', bodyBase: 29, bodySize: 30 }
  const sixPages = [
    { visual: { ...gradPaperBase, titleSize: 80 }, paperApproximate: true, text: [{ copy: card.heading, size: 80 }], end: 1200, gap: 40 },
    { visual: { ...gradPaperBase, illustration: undefined }, paperApproximate: true, hasImage: true, text: [{ copy: card.heading + '正文内容示例文字', size: 30 }], end: 1220, gap: 60 },
    { visual: gradPaperBase, paperApproximate: true, hasImage: false, text: [{ copy: card.heading + '正文内容示例文字', size: 30 }], end: 1210, gap: 60, artwork: true },
    { visual: gradPaperBase, paperApproximate: true, hasImage: false, text: [{ copy: card.heading + '正文内容示例文字', size: 30 }], end: 1210, gap: 60, artwork: true },
    { visual: gradPaperBase, paperApproximate: true, text: [{ copy: card.heading, size: 48 }], end: 1000, gap: 100 },
    { visual: gradPaperBase, paperApproximate: true, text: [{ copy: card.heading, size: 54 }], end: 1150, gap: 90 },
  ]
  const sixRes = deriveTemplateDeckStyle(sixCards, sixPages)
  assert.equal(sixRes.standard.illustration, '线描')
  assert.equal(sixRes.paperApproximate, true)
  assert.equal(sixRes.approximatePaper, '#838E8B')
  assert.equal(sixRes.palette.paper, undefined)

  // 3. 两种风格对半（2 vs 2）：无手选参考页时回退到完整度最高的内页并标注 referencePage；手选合格页优先且缺项由共识补齐
  const splitCards = ['cover', 'list', 'steps', 'compare', 'grid', 'end'].map(kind => ({ ...card, kind }))
  const styleA = { ...base, titleFont: 'Songti SC, serif', titleSize: 64, bodyBase: 30, bodySize: 30, accent: '#127C64' }
  const styleB = { ...odd, titleFont: 'PingFang SC, sans-serif', titleSize: 52, bodyBase: 24, bodySize: 24, accent: '#127C64', header: true, footer: true, folio: true, width: 944 }
  const splitPages = [
    { visual: styleA, text: [{ copy: card.heading, size: 72 }], end: 1200, gap: 60 },
    { visual: styleA, text: [{ copy: card.heading + '正文内容示例文字', size: 30 }], end: 1200, gap: 60 },
    { visual: styleA, text: [{ copy: card.heading + '正文内容示例文字', size: 30 }], end: 1200, gap: 60 },
    { visual: styleB, text: [{ copy: card.heading + '正文内容示例文字', size: 24 }], end: 1200, gap: 60, artwork: true },
    { visual: styleB, text: [{ copy: card.heading + '正文内容示例文字', size: 24 }], end: 1200, gap: 60 },
    { visual: styleA, text: [{ copy: card.heading, size: 58 }], end: 1180, gap: 80 },
  ]
  const splitAuto = deriveTemplateDeckStyle(splitCards, splitPages)
  assert.equal(splitAuto.referencePage, 4) // index 3 (第4页) 字段更完整且带 artwork
  assert.equal(splitAuto.type.title.size, 52)
  assert.equal(splitAuto.standard.accent, '#127C64')

  // 手选第 2 页（index 1，缺 width）优先采用第 2 页 titleSize=64，缺项先补共识 accent，仍缺再取完整度最高页 width=944
  const splitSelected = deriveTemplateDeckStyle(splitCards, splitPages, 1)
  assert.equal(splitSelected.referencePage, 2)
  assert.equal(splitSelected.type.title.size, 64)
  assert.equal(splitSelected.standard.accent, '#127C64')
  assert.equal(splitSelected.grid.width, 944)
})

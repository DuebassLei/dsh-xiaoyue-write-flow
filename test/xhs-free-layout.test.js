import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyElementMutation } from '../client/xhs-dom-inspector.js'
import { XHS_DESIGN_STYLE_OPTIONS, resolveXhsLayoutStyle } from '../src/xhs-style-kits.js'
import { layoutProfile, trialFreeLayout, readXhsPage } from '../client/xhs-free-layout.js'
import { normalizeXhsTweaks } from '../src/derive-shared.js'
import { BALANCE_SCRIPT_SRC } from '../src/xhs-balance-script.js'
import { buildXhsDeckPreviewHtml } from '../src/xhs-cli-export.js'
import { resolveArtboardClassName } from '../client/xhs-card-html.js'
import { auditXhsDeck } from '../client/xhs-quality.js'

const card = { kind:'list', heading:'这一页有点空', html:'<main><p>试排正文</p></main>' }

test('智能排版开关通过存档和离线预览，固定模板保持隔离', () => {
  const tweaks = normalizeXhsTweaks({ smartLayout:false })
  assert.equal(tweaks.smartLayout, false)
  assert.equal(normalizeXhsTweaks({ smartLayout:true }), null)
  assert.equal(resolveArtboardClassName(card, { tweaks }), 'xhs-artboard is-free is-free-original')
  assert.equal(resolveArtboardClassName(card, { tweaks, designPrompt:'瑞士山岳海报' }), 'xhs-artboard')
  assert.match(resolveArtboardClassName({ ...card, kind:'quote' }), /is-free-art/)
  const preview = buildXhsDeckPreviewHtml({ cards:[card], tweaks })
  assert.ok(preview.includes('xhs-artboard is-free is-free-original'))
  assert.ok(!/^(?:export|import) /m.test(BALANCE_SCRIPT_SRC))
  assert.equal(typeof new Function(BALANCE_SCRIPT_SRC + '\nreturn trialFreeLayout')(), 'function')
})

test('视觉重心偏上或偏向一侧会降低普通内页的优先级，封面保留留白', () => {
  const score = (x, y, art = false) => layoutProfile({
    ink:[{ left:x, right:x+280, top:y, bottom:y+120, node:{} }],
    text:[], gap:150, end:1260, media:[],
  }, null, art).score
  assert.ok(score(400,610) < score(400,80))
  assert.ok(score(400,610) < score(0,610))
  assert.equal(score(400,610,true), score(0,80,true))
})

// Changing the trial sheet recomputes the fixture's measured glyphs. Both the
// bundled browser module and standalone CLI script use these same DOM methods.
function scene(t, { scale = 1, art = false, title = false, manual = false, bad = false, dense = false, image = false, base = dense ? 32 : 22, max = dense ? 30 : 100 } = {}) {
  const sheet = { textContent:'' }
  const rect = (x,y,w,h) => ({ left:x*scale, top:y*scale, right:(x+w)*scale, bottom:(y+h)*scale, width:w*scale, height:h*scale })
  const size = () => Number([...sheet.textContent.matchAll(/\.copy\{[^}]*?font-size:(\d+)/g)].at(-1)?.[1] || base)
  const root = {
    classList:{ contains:key => art && key === 'is-free-art' }, dataset:{}, style:{}, scrollWidth:1080,
    matches:() => false, closest:() => null, clientHeight:1440, clientWidth:1080, getBoundingClientRect:() => rect(0,0,1080,1440),
    querySelector:q => title && q.startsWith('h1') ? head : null,
    querySelectorAll:() => image ? [img] : [],
  }
  const body = {
    style:{}, parentElement:root, closest:q => manual && q === '[data-xhs-manual-type]' ? body : null,
    querySelector:() => null, childElementCount:0,
  }
  const head = { ...body, childNodes:[], contains:n => n.parentElement === head }
  const img = {
    ...body, localName:'img', clientWidth:400, clientHeight:160, complete:true,
    naturalWidth:1200, naturalHeight:600, hasAttribute:() => manual,
    getBoundingClientRect:() => sheet.textContent.includes('object-fit') ? rect(68,510,944,472) : rect(68,510,400,160),
  }
  const nodes = [
    { parentElement:head, textContent:'如何让工具更懂审美' },
    { parentElement:body, textContent:'这一段文字应该在合适的空间里自由地呼吸。' },
  ]
  const doc = {
    createTreeWalker:() => { let i = 0; return { nextNode() { this.currentNode = nodes[i++]; return this.currentNode } } },
    createRange:() => ({
      selectNodeContents(n) { this.n = n },
      getClientRects() {
        if (this.n === nodes[0]) return !title ? [rect(80,90,540,74)] :
          sheet.textContent.includes('text-wrap') ? [rect(80,90,420,74),rect(80,180,380,74)] :
            [rect(80,90,730,74),rect(80,180,70,74)]
        if (this.n === nodes[2]) return [rect(600,320,4*size(),size())]
        if (bad && size() > 22) return [rect(80,100,500,30)]
        return [rect(80,320,size()*19,size())]
      },
    }),
  }
  const style = el => ({
    fontSize:(el === head ? 70 : size()) + 'px', visibility:'visible', opacity:'1', color:'rgb(20,20,20)',
    display:'block', overflowX:'visible', overflowY:'visible', writingMode:'horizontal-tb',
    position:'static', transform:'none', objectFit:el === img && !sheet.textContent.includes('object-fit') ? 'fill' : 'contain',
  })
  for (const [name,value] of Object.entries({ document:doc, NodeFilter:{ SHOW_TEXT:4 }, getComputedStyle:style })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable:true, writable:true, value })
    t.after(() => old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name])
  }
  const paths = new Map([[root,'.root'],[body,'.copy'],[head,'h1'],[img,'img']])
  const overflow = () => size() > max ? 28 : 0
  const run = (fn = trialFreeLayout) => {
    sheet.textContent = ''
    return fn(root, sheet, null, paths, overflow, '')?.css || ''
  }
  return { run, sheet, head, body, root, img, nodes, paths, rect, style }
}

for (const scale of [1, .18]) {
  test('疏页放大与 CLI 结果一致，缩放 ' + scale, t => {
    const { run, sheet } = scene(t, { scale })
    const result = run()
    assert.match(result, /font-size:28px/)
    assert.equal(sheet.textContent, result)
    assert.equal(run(new Function(BALANCE_SCRIPT_SRC + '\nreturn trialFreeLayout')()), result)
  })
}
test('密页先小幅收紧字号再考虑缩放', t => {
  assert.match(scene(t, { dense:true }).run(), /font-size:29px/)
})
test('不覆盖手动调字', t => assert.equal(scene(t, { manual:true }).run(), ''))
test('放大与标题相撞时撤销试排', t => {
  const { run, sheet } = scene(t, { bad:true })
  assert.equal(run(), '')
  assert.equal(sheet.textContent, '')
})
test('封面孤字允许均衡断行，显式换行保持原样', t => {
  const { run, head } = scene(t, { art:true, title:true })
  assert.match(run(), /text-wrap:balance/)
  assert.doesNotMatch(run(), /font-size/)
  head.querySelector = () => ({})
  assert.equal(run(), '')
})
test('拉伸截图恢复等比显示', t => assert.match(scene(t, { image:true }).run(), /object-fit:contain/))
test('手动裁切的配图不自动重设', t => assert.doesNotMatch(scene(t, { manual:true, image:true }).run(), /object-fit/))
test('已调整页与待核对页分别统计', () => {
  const report = auditXhsDeck([card], [{ changes:'段落间距', text:[{ copy:card.heading, size:32 }], end:1200, gap:120 }])
  assert.equal(report.pages.length, 0)
  assert.deepEqual(report.improved, [{ index:0, changes:'段落间距' }])
})

test('自由设计不受 AI 风格词影响，十套模板可追加说明，导出采用同一判定', () => {
  for (const genre of ['手账','暖纸留白','工程实测报告','拼贴','大字报']) {
    const opts = { designPrompt:'', artDirection:{ genre } }
    assert.match(resolveArtboardClassName(card, opts), /is-free/)
    assert.match(buildXhsDeckPreviewHtml({ cards:[card], ...opts }), /xhs-artboard is-free/)
  }
  assert.equal(resolveXhsLayoutStyle('不要手账，做一幅插画'), null)
  for (const preset of XHS_DESIGN_STYLE_OPTIONS.filter(p => p.id !== 'auto')) {
    const designPrompt = preset.designPrompt + '\n增加插画'
    assert.equal(resolveXhsLayoutStyle(designPrompt).id, preset.id)
    assert.doesNotMatch(resolveArtboardClassName(card, { designPrompt }), /is-free/)
  }
})

test('标题优先于标签，边框计入断句宽度，实际标点断行优于均分', t => {
  const { head } = scene(t)
  const { primaryTitle, phraseWidth, headingPenalty } = new Function(BALANCE_SCRIPT_SRC +
    '\nreturn {primaryTitle, phraseWidth, headingPenalty}')()
  const node = { nodeType:3, parentElement:head }
  Object.assign(head, { textContent:'这是一句长标题，后面五个字', firstChild:node, childNodes:[node],
    offsetWidth:610, getBoundingClientRect:() => ({width:305}) })
  assert.equal(primaryTitle({ querySelector:q => q === 'h2' ? head : q.includes('-title') ? {} : null }), head)
  globalThis.getComputedStyle = () => ({ textAlign:'left', display:'block', writingMode:'horizontal-tb',
    boxSizing:'border-box', paddingLeft:'8px', paddingRight:'4px', borderLeftWidth:'10px', borderRightWidth:'2px' })
  let wrapped = true
  globalThis.document.createRange = () => ({ setStart(){}, setEnd(n,i){ this.end=i },
    getClientRects(){ return wrapped && this.end > 8 ? [{},{}] : [{width:200}] } })
  assert.equal(phraseWidth(head),426)
  const rows = [{node,top:0,bottom:50,left:0,right:400},{node,top:60,bottom:110,left:0,right:250}]
  assert.equal(headingPenalty(rows,head),0)
  wrapped = false
  assert.ok(headingPenalty(rows,head)>0)
  head.closest = q => q.includes('manual-width') ? head : null
  assert.equal(phraseWidth(head),0)
})

test('激进组合溢出时仍试标题与温和字号的组合', t => {
  const css = scene(t,{ title:true, max:26 }).run()
  assert.match(css,/text-wrap:balance/)
  assert.match(css,/font-size:25px/)
})

test('分散在内联标签中的短句按整段收紧至 22px', t => {
  const { run, body, nodes, style } = scene(t,{ dense:true, base:24, max:22 })
  const span = { ...body, parentElement:body }
  nodes[1].textContent = '两字'
  nodes.push({ parentElement:span, textContent:'内容展开' })
  globalThis.getComputedStyle = el => ({ ...style(el), display:el === span ? 'inline' : 'block' })
  assert.match(run(),/font-size:22px/)
})

test('标准截图框为工具栏预留空间，默认缩放可调，手动高度保持', t => {
  const { run, img, paths, body } = scene(t,{ image:true })
  const frame = { ...body, matches:() => false }
  const viewport = { ...body, parentElement:frame, closest:() => frame, matches:q => q === '.cd-shot-frame' }
  Object.assign(img,{ parentElement:viewport, hasAttribute:q => q === 'data-img-zoom', getAttribute:() => '100' })
  paths.set(frame,'.window')
  paths.set(viewport,'.frame')
  const css = run()
  assert.match(css,/\.window\{.*height:auto!important;max-height:none/)
  assert.match(css,/\.frame\{.*height:472px/)
  frame.matches = q => q.includes('manual-height')
  assert.doesNotMatch(run(),/object-fit/)
})

test('高幅 SVG 拦截新增碰撞，装饰边框在质检与试排中均忽略', t => {
  const { run, root, body, rect, style } = scene(t)
  const svg = { ...body, localName:'svg', matches:() => false, getBoundingClientRect:() => rect(60,342,900,880) }
  globalThis.getComputedStyle = el => ({ ...style(el), position:el === svg ? 'absolute' : 'static' })
  root.querySelectorAll = () => [svg]
  assert.equal(run(),'')
  svg.getBoundingClientRect = () => rect(0,0,1080,1440)
  assert.equal(readXhsPage(root).end,342)
  assert.equal(readXhsPage(root,true).end,342)
  assert.match(run(),/font-size/)
})

test('书信尾页须有落款或视觉支撑，空白页仍可预警', t => {
  const { root, nodes, body } = scene(t)
  assert.match(resolveArtboardClassName({ ...card, kind:'end' },{artDirection:{endMood:'light'}}),/is-free-letter/)
  root.classList.contains = k => k === 'is-free-letter'
  assert.equal(readXhsPage(root).intentionalSpace,false)
  nodes.push({ parentElement:{ ...body, closest:q => q.startsWith('footer') ? body : null }, textContent:'署名' })
  const page = readXhsPage(root)
  assert.equal(page.intentionalSpace,true)
  assert.ok(!auditXhsDeck([{ ...card,kind:'end' }],[page]).pages.flatMap(p=>p.issues).some(i=>i.label==='留白偏多'))
})

test('手动属性分别标记和解除，保留其他手动设置', () => {
  const attrs = new Map()
  const el = { style:{removeProperty(){}}, setAttribute:(k,v)=>attrs.set(k,v), removeAttribute:k=>attrs.delete(k),
    cloneNode:()=>({innerHTML:'<p>段落</p>'}) }
  const edit = m => applyElementMutation(el,'root',m)
  edit({type:'size-mode',axis:'height',mode:'fixed',value:'312px'})
  edit({type:'style',styles:{gap:'26px',fontSize:'24px',lineHeight:'1.6'}})
  edit({type:'style',styles:{fontSize:''}})
  assert.deepEqual([...attrs.keys()].filter(k => k.startsWith('data-xhs-manual-')),['data-xhs-manual-height','data-xhs-manual-gap','data-xhs-manual-line-height'])
  edit({type:'size-mode',axis:'height',mode:'auto'})
  assert.ok(!attrs.has('data-xhs-manual-height'))
})

test('导语和列表或引用共用容器时，只调整独立正文块', t => {
  const { body, style } = scene(t)
  const bodyBlocks = new Function(BALANCE_SCRIPT_SRC + '\nreturn bodyBlocks')()
  const span = { ...body, parentElement:body }
  const item = { ...body, parentElement:body }
  globalThis.getComputedStyle = el => ({ ...style(el), display:el === span ? 'inline' : el === item ? 'list-item' : 'block' })
  for (const tag of ['ul','ol','li','blockquote']) {
    body.querySelector = selector => selector.split(',').includes(tag) ? item : null
    const blocks = bodyBlocks([{ el:span, copy:'这一段是导语文字' }, { el:item, copy:'独立的正文内容' }])
    assert.deepEqual(blocks.map(block => block.el), [item], tag)
  }
})

test('整套字号对齐先试排，新增重叠时恢复原有智能排版样式', t => {
  const match = new Function(BALANCE_SCRIPT_SRC + '\nreturn tryVisualMatch')()
  const { root, sheet, paths, style, head } = scene(t,{bad:true})
  head.contains = n => n===head || n.parentElement === head
  globalThis.getComputedStyle = el => ({ ...style(el), fontFamily:'Songti SC',fontWeight:'400' })
  sheet.textContent = '.prior{color:red}'
  assert.equal(match(root,sheet,paths,()=>0,{bodySize:32}),'blocked')
  assert.equal(sheet.textContent,'.prior{color:red}')
  assert.equal(match(root,sheet,paths,()=>0,{bodyWeight:500}),'applied')
  assert.match(sheet.textContent,/font-weight:500!important/)
})

test('实际画布取样还原缩放后的标题左距，手调属性避免覆盖', t => {
  const { root, sheet, paths, style, head, body } = scene(t,{scale:.18})
  root.children=[]
  head.contains = n => n===head || n.parentElement === head
  body.closest = q => q.includes('manual-font-size') ? body : null
  globalThis.getComputedStyle = el => ({...style(el),fontFamily:'Songti SC',fontWeight:'400',textAlign:'left'})
  const {readXhsProofPage,tryVisualMatch} = new Function(BALANCE_SCRIPT_SRC + '\nreturn {readXhsProofPage,tryVisualMatch}')()
  const page = readXhsProofPage(root)
  assert.equal(page.visual.left,80)
  assert.equal(page.visual.titleSize,70)
  assert.equal(page.visual.bodySize,22)
  assert.deepEqual(page.visual.locked,['bodySize'])
  assert.equal(tryVisualMatch(root,sheet,paths,()=>0,{bodySize:30}),'protected')
  assert.ok(!page.ink && !page.text[0].el)
})

test('字样先注入，正文按对齐后的字号试排，记录基础字号', t => {
  const { root, sheet, paths, head, style } = scene(t)
  head.contains = n => n===head || n.parentElement===head
  globalThis.getComputedStyle = el => ({...style(el),fontWeight:'400',fontFamily:'Songti'})
  const { tryVisualMatch } = new Function(BALANCE_SCRIPT_SRC+'\nreturn {tryVisualMatch}')()
  let trial
  const status = tryVisualMatch(root,sheet,paths,()=>0,{bodySize:26}, title => {
    assert.match(sheet.textContent,/font-size:26px!important;line-height:1.48/)
    trial = trialFreeLayout(root,sheet,null,paths,()=>0,'',title)
  })
  assert.equal(status,'applied')
  assert.match(sheet.textContent,/font-size:26px[\s\S]*font-size:33px/)
  assert.equal(trial.bodyBase,26)
})

test('同节点多行过密会被拦截，正常行距不误判', () => {
  const collision = new Function(BALANCE_SCRIPT_SRC+'\nreturn hasCollision')()
  const line = {node:{},left:0,right:400,top:0,bottom:64}
  assert.equal(collision([line,{...line,top:48,bottom:112}]),true)
  assert.equal(collision([line,{...line,top:78,bottom:142}]),false)
})

test('祖先缩放、透明正文、渐变底色和非数字字重按实际画布取样', t => {
  const {root,body,head,style} = scene(t)
  root.children=[]
  const main = {...body}
  head.parentElement = body.parentElement = main
  head.contains = n => n===head || n.parentElement===head
  globalThis.getComputedStyle = el => ({...style(el),fontWeight:el===head?'bold':'normal',
    fontFamily:'Songti',zoom:el===main?'.75':'1',fontSize:el===head?'60px':'26px',
    color:'rgba(255, 255, 255, 0.5)',backgroundColor:'transparent',
    backgroundImage:el===root?'linear-gradient(rgb(0, 0, 0), rgb(20, 20, 20))':'none'})
  const read = new Function(BALANCE_SCRIPT_SRC+'\nreturn readXhsProofPage')()
  const {visual} = read(root)
  assert.equal(visual.titleSize,45)
  assert.equal(visual.bodySize,19.5)
  assert.equal(visual.titleWeight,700)
  assert.equal(visual.bodyWeight,400)
  assert.equal(visual.paper,'#0A0A0A')
  assert.equal(visual.bodyColor,'#858585')
})

test('无语义标题时将短行内片段合并为完整标题并同步字号', t => {
  const { root, body, head, style, nodes, paths, sheet } = scene(t)
  const hero = { ...body, childNodes:[], contains:n => [head,strong].includes(n) ||
    [head,strong].includes(n.parentElement), querySelectorAll:() => [head,strong] }
  const strong = { ...body, parentElement:hero }
  head.parentElement = hero
  nodes[0].textContent = '标题'
  nodes.push({ parentElement:strong, textContent:'重点' })
  paths.set(hero,'.hero')
  paths.set(strong,'.mark')
  globalThis.getComputedStyle = el => ({ ...style(el), display:[head,strong].includes(el) ? 'inline' : 'block',
    fontSize:el === strong ? '70px' : style(el).fontSize })
  const match = new Function(BALANCE_SCRIPT_SRC+'\nreturn tryVisualMatch')()
  assert.equal(match(root,sheet,paths,() => 0,{titleSize:64}),'applied')
  assert.match(sheet.textContent,/\.hero\{font-size:64px!important;line-height:1.2!important/)
  assert.match(sheet.textContent,/\.mark\{font-size:inherit/)
})

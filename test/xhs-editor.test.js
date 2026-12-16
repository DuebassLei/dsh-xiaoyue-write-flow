import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildLayerTree, readElementInspectorState } from '../client/xhs-dom-inspector.js'
import { fitGrid, fitPreview, hasSameAccountNewspic, newspicActionLabel, newspicGuide, planNewspicIncrementalPush } from '../client/xhs-editor-model.js'
import { XHS_STYLE_PRESETS as CLIENT } from '../client/xhs-card-html.js'
import { XHS_STYLE_PRESETS as SERVER } from '../src/derive-shared.js'

const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')

const IDS = ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme']

function lum(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

test('配色共 10 套，客户端与服务端同序', () => {
  assert.deepEqual(CLIENT.map(p => p.id), IDS)
  assert.deepEqual(SERVER, IDS)
})

test('配色显示名为白话', () => {
  const names = Object.fromEntries(CLIENT.map(p => [p.id, p.label]))
  assert.deepEqual(names, {
    claude: '紫调', editorial: '暖砂', tech: '冷白蓝', emerald: '青绿', bold: '洋红',
    ink: '墨白', cream: '奶油黄', rose: '雾粉', matcha: '抹茶', theme: '跟排版一致',
  })
})

test('新配色对比度达标', () => {
  for (const id of ['ink', 'cream', 'rose', 'matcha']) {
    const p = CLIENT.find(x => x.id === id)
    assert.ok(ratio(p.accent, p.accentSoft) >= 4.5, `${id} accent/accentSoft`)
    assert.ok(ratio(p.accent, p.bg) >= 4.5, `${id} accent/bg`)
    assert.ok(ratio(p.ink2, p.bg) >= 7, `${id} ink2/bg`)
    assert.equal(Object.keys(p).length, 14, `${id} keys`)
  }
})

test('fitGrid 按宽度铺满，最多 3 列', () => {
  assert.deepEqual(fitGrid({ width: 1000, count: 8 }), { cols: 3, zoom: 0.29, totalWidth: 995 })
  assert.equal(fitGrid({ width: 1000, count: 1 }).cols, 1)
  assert.equal(fitGrid({ width: 1000, count: 2 }).cols, 2)
  assert.equal(fitGrid({ width: 1000, count: 0 }).cols, 1)
  assert.equal(fitGrid({ width: 200, count: 3 }).zoom, 0.14)
  assert.equal(fitGrid({ width: 5000, count: 1 }).zoom, 0.5)
})

test('默认网格，单页视图已删除', async () => {
  const s = await jsx()
  assert.ok(s.includes("const [stageMode, setStageMode] = React.useState('grid')"))
  assert.ok(!s.includes("'focus'"))
  assert.ok(!s.includes("setStageMode('row')"))
  assert.ok(!s.includes('编辑此页属性'))
  assert.ok(s.includes("from './xhs-editor-model.js'"))
})

test('卡片悬停操作为白话加线条图标', async () => {
  const s = await jsx()
  // 对比视图里也有一组同名容器，网格卡片的是最后一处
  const i = s.lastIndexOf('className="ws-cd-card-actions"')
  const actions = s.slice(i, i + 2500)
  assert.ok(actions.includes('重做这页'))
  assert.ok(actions.includes('放大第'))
  assert.ok(actions.includes('下载第'))
  assert.match(actions, /<svg/)

  // 「精绘未完成」放在卡片底缘的 ws-cd-card-foot，不挤占顶部标题栏
  const headStart = s.lastIndexOf('className="ws-cd-card-head"')
  const headSlice = s.slice(headStart, i)
  assert.ok(!headSlice.includes('ws-xe-missing'), '顶部标题栏不应塞入「精绘未完成」以免单行重叠')
  assert.ok(s.includes('className="ws-cd-card-foot"'))
  assert.ok(s.includes('ws-xe-missing-dot'))
  const cssText = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  assert.match(cssText, /\.ws-cd-card-actions\s*\{[^}]*position:\s*absolute/)
  assert.match(cssText, /\.ws-cd-card-unit\.is-missing\s+\.ws-cd-viewport\s*\{[^}]*dashed/)
})

async function topbar() {
  const s = await jsx()
  const i = s.indexOf('className="ws-cd-topbar')
  return s.slice(i, s.indexOf('ws-cd-canvas', i))
}

test('工具栏一行：版本、配色、换个风格、建议、笔记文案、导出', async () => {
  const bar = await topbar()
  for (const t of ['第 {activeRunOrder} 套', '换个风格', '组建议', '笔记文案', '导出', '有未保存的修改', '保存修改', '下载全部图片（.zip）', '复制笔记文案', '正在设计…']) {
    assert.ok(bar.includes(t), t)
  }
  for (const t of ['单行 (', '单页 (', '对比 (', '+ 再生成一套', '展开属性面板', '复制文案', '⚠']) {
    assert.ok(!bar.includes(t), t)
  }
  assert.ok(bar.includes('ref={promptTriggerRef}'))
})

test('版本菜单收纳对比、重排、再做一套、删除', async () => {
  const s = await jsx()
  const i = s.indexOf('className={`ws-cd-history-popover')
  const menu = s.slice(i, i + 9000)
  for (const t of ['上下并排对比', '按默认模板重排这一套', '再做一套', '删除这一套', '加入对比', '改过', '原文已改', 'rebuildAllCardsHtml', "onDelete('xhs', { dirty, record })", 'disabled={busy || archived}']) {
    assert.ok(menu.includes(t), t)
  }
  assert.ok(!menu.includes('🗑') && !menu.includes('✨') && !menu.includes('母稿已改') && !menu.includes('已手改'))
  assert.ok(!s.includes('按兜底模板重排'))
})

test('对比视图可退出', async () => {
  const s = await jsx()
  assert.ok(s.includes('退出对比'))
})

test('配色弹层：10 个色块加整套细调', async () => {
  const s = await jsx()
  assert.ok(!s.includes('aria-label="全局配色主题"'))
  const i = s.indexOf('ws-xe-palette')
  const pop = s.slice(i, i + 12000)
  for (const t of ['role="radiogroup"', 'XHS_STYLE_PRESETS.map', 'switchStylePreset', '整套细调', '强调色', '底色', '文字大小', '疏密', '圆角', '字体', '背景装饰', '装饰范围']) {
    assert.ok(pop.includes(t), t)
  }
  assert.ok(!s.includes("inspectorTab === 'tweaks'"))
  assert.ok(!s.includes('Live Knobs'))
})

test('右下角缩放条：网格/单行、缩放、适配、抓手状态；工具坞已删除', async () => {
  const s = await jsx()
  assert.ok(!s.includes('ws-cd-dock'))
  const i = s.indexOf('className="ws-cd-zoom-pill')
  const pill = s.slice(i, i + 4000)
  for (const t of ["switchStageMode('grid')", "switchStageMode('row')", '网格', '单行', '适配', '抓手', "setCanvasTool('select')", '按住空格拖动画布']) {
    assert.ok(pill.includes(t), t)
  }
})

async function panel() {
  const s = await jsx()
  const i = s.indexOf('className={`ws-cd-inspector-shell')
  return s.slice(i, s.indexOf('{redesignConfirmMounted', i))
}

test('面板默认关闭、无标签页', async () => {
  const s = await jsx()
  assert.ok(s.includes('const [inspectorOpen, setInspectorOpen] = React.useState(false)'))
  assert.ok(!s.includes('inspectorTab'))
  assert.ok(!s.includes('ws-cd-tabs'))
})

test('面板按选中类型分支，先文字和字号', async () => {
  const p = await panel()
  for (const t of ['选中的是一段文字', '选中的是截图位', '选中的是整页', '选中的文字', '字号', '粗细', '大标题', '标题', '小标题', '正文', '注释', '更多样式：字体、颜色、对齐、间距、背景', '删除这个元素']) {
    assert.ok(p.includes(t), t)
  }
  for (const t of ['放一张图进去', '上传图片', '剪裁', '移除图片', '怎么放', '填满', '完整显示', '拉伸', '缩放', '左右', '上下', '微调位置', '也可以直接在卡片上按住图片拖动']) {
    assert.ok(p.includes(t), t)
  }
  assert.ok(p.indexOf('选中的文字') < p.indexOf('重做这页'))
})

test('重做这页与折叠行齐全', async () => {
  const p = await panel()
  for (const t of ['只改这一页，其他页不动', '添加参考图', '图层和添加元素（文本、胶囊、截图位、结论框）', '+ 文本', '+ 胶囊', '+ 截图位', '+ 结论框', '换一种页面版式', '按这个版式重排这一页', '这一页的文案', '按默认模板重排这一页', '这一页的配图', '这一页的代码', 'customCss', 'disabled={busy || archived']) {
    assert.ok(p.includes(t), t)
  }
})

test('笔记模式：标题、正文、标签、复制', async () => {
  const p = await panel()
  for (const t of ['笔记文案', '笔记标题', '标签（3–10 个）', '复制笔记文案']) assert.ok(p.includes(t), t)
})

test('面板没有英文属性名和 emoji', async () => {
  const p = await panel()
  assert.doesNotMatch(p, /Text style|>Font<|>Weight<|Size \(px\)|>Spacing<|>Fill<|Radius \(px\)|>Opacity<|>Padding<|>Gap<|>Layout<|>Appearance<|\(Layers\)|✂️|✨|⚠|✓|🗑/)
})

test('截图位无图时剪裁和移除不可点', async () => {
  const p = await panel()
  const i = p.indexOf('放一张图进去')
  assert.match(p.slice(i, i + 6000), /disabled=\{[^}]*!selectedCard\??\.imageUrl/)
})

test('Esc 先关浮层再关面板，对话框和剪裁时不动，输入法期间不触发', async () => {
  const s = await jsx()
  const i = s.indexOf('const panelEscBlocked =')
  assert.ok(i > 0)
  const eff = s.slice(i, s.indexOf('}, [inspectorOpen, panelEscBlocked])', i))
  for (const t of ['cropImageSrc', 'redesignConfirmMounted', 'runDeleteMounted', 'promptPopoverOpen', 'historyPopoverOpen', 'paletteOpen', 'exportMenuOpen', 'warningsOpen', 'if (!inspectorOpen || panelEscBlocked) return', 'setInspectorOpen(false)']) {
    assert.ok(eff.includes(t), t)
  }
  assert.match(eff, /isComposing[\s\S]{0,200}keyCode !== 229/)
})

test('整页模式可改整页样式', async () => {
  const p = await panel()
  assert.ok(p.includes('整页样式'))
  assert.ok(p.includes('文章封面和文内配图都在这里，也可以上传截图'))
  assert.ok(!p.includes('也可以上传或粘贴截图'))
})

test('生成后编辑器整体无 emoji 和英文标签', async () => {
  const s = await jsx()
  const start = s.indexOf('<section className="ws-xhs-studio"')
  const end = s.indexOf('export function DeriveView')
  assert.ok(start > 0 && end > start)
  const body = s.slice(start, end)
  assert.doesNotMatch(body, /✨|⚠|✓ |✂️|🗑|↖|✋|⊡|🖼|⤢|\bProperties\b|\bTweaks\b|Live Knobs|\(Layers\)|Text style/)
  assert.ok(body.includes('<XhsProofPanel'))
  const proof = await readFile(new URL('../client/xhs-proof-panel.jsx', import.meta.url), 'utf8')
  for (const label of ['版面质检', '当前排版', '生成建议', '不影响导出', '看大图', '调整']) assert.ok(proof.includes(label), label)
  // 对比视图卡片头不再用文字符号当图标
  const cmp = body.slice(body.indexOf('ws-cd-compare-stack'), body.indexOf('ws-cd-compare-row-head'))
  assert.ok(body.includes('ws-cd-compare-row'))
  assert.doesNotMatch(cmp, /[↓⤢✨]/)
})

test('图层树标签是白话中文', async () => {
  const s = await readFile(new URL('../client/xhs-dom-inspector.js', import.meta.url), 'utf8')
  const a = s.indexOf('export function friendlyElementLabel')
  const fn = s.slice(a, s.indexOf('export function buildLayerTree'))
  assert.doesNotMatch(fn, /['`][^'`\n]*\b(Text|Image|Artboard|Table|Row|Column|Grid|Box|Element)\b/)
  for (const t of ['整页', '截图位', '图片', '表格', '文字', '横排', '竖排']) assert.ok(fn.includes(t), t)
})

test('顶栏窄时版本灰字省略号、未保存提示让位，导出不被挤出', async () => {
  const c = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  assert.match(c, /\.ws-xe-ver\s*\{[^}]*min-width:\s*0/)
  assert.match(c, /\.ws-xe-ver-sub\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis/)
  assert.match(c, /\.ws-cd-topbar\s*\{[^}]*container-type:\s*inline-size/)
  assert.match(c, /\.ws-cd-topbar\.ws-derive-bar\s*\{\s*flex-wrap:\s*nowrap/)
  assert.match(c, /@container xe-topbar \([^)]*\)\s*\{\s*\.ws-xe-status\s*\{\s*display:\s*none/)
  const s = await jsx()
  assert.ok(s.includes('ws-xe-muted ws-xe-ver-sub'))
})

test('规划阶段不按网格重铺，面板开合只在宽度稳定后重铺一次', async () => {
  const s = await jsx()
  const i = s.indexOf('new ResizeObserver(')
  assert.ok(i > 0)
  const eff = s.slice(s.lastIndexOf('React.useEffect(', i), s.indexOf('ro.disconnect()', i))
  assert.match(eff, /isPlanningStage[\s\S]{0,80}return/)
  assert.match(eff, /clearTimeout[\s\S]*setTimeout/)
})

test('建议浮层可按 Esc 和点外面关闭', async () => {
  const s = await jsx()
  const i = s.indexOf('if (!warningsOpen) return undefined')
  assert.ok(i > 0)
  const eff = s.slice(i, s.indexOf('}, [warningsOpen])', i))
  for (const t of ['pointerdown', 'setWarningsOpen(false)', 'warningsTriggerRef.current?.focus()', 'warningsPopoverRef.current?.contains']) {
    assert.ok(eff.includes(t), t)
  }
  assert.match(eff, /isComposing[\s\S]{0,200}keyCode !== 229/)
  assert.ok(s.includes('ref={warningsTriggerRef}') && s.includes('ref={warningsPopoverRef}'))
})

test('截图位的更多样式也能改文字', async () => {
  const p = await panel()
  const i = p.indexOf('aria-label="截图位样式"')
  const sec = p.slice(i, p.indexOf('</section>', i))
  for (const t of ['textStyle', 'font', 'weight', 'size', 'spacing', 'color', 'align']) {
    assert.ok(sec.includes(`'${t}'`), t)
  }
})

test('导出按钮只在打包当前这套时显示打包中', async () => {
  const bar = await topbar()
  assert.ok(bar.includes("packing && exportingRunId === (activeRun?.id ?? 'active') ? '打包中…' : '导出'"))
})

test('网格定位不再算已删的套标题高度', async () => {
  const s = await jsx()
  assert.ok(!s.includes('rel = 34 +'))
  assert.ok(!s.includes('totalH = 34 + 26'))
})

test('对比视图只用描边按钮，标签与版本菜单一致', async () => {
  const s = await jsx()
  const i = s.indexOf('className="ws-cd-compare-row-head"')
  const head = s.slice(i, s.indexOf('</div>', s.indexOf('ws-cd-compare-row-actions', i) + 2000))
  assert.ok(!head.includes('is-primary'))
  assert.ok(head.includes('>改过<') && head.includes('>原文已改<'))
  assert.ok(!s.includes('已手改') && !s.includes('母稿已改'))
})

test('切换稿件时面板收起并回到卡片模式', async () => {
  const s = await jsx()
  const end = s.indexOf('}, [article.id])')
  const eff = s.slice(s.lastIndexOf('React.useEffect(', end), end)
  assert.ok(eff.includes('setSelectedIndex(0)'))
  assert.ok(eff.includes('setInspectorOpen(false)'))
  assert.ok(eff.includes("setPanelMode('card')"))
})

test('改版后遗留的样式已删除', async () => {
  const c = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  const left = c.match(/\.ws-cd-(preset-(grid|card|top|sub)|redesign-(box|row|tools)|sec|sec-head|tree-section|tree-head|artboard-grid)\b(?!-)/g) || []
  assert.deepEqual(left, [])
  assert.ok(!c.includes('.ws-cd-zoom-pill button[data-tip'))
})

test('大图预览按可用宽高等比完整显示，横竖窗口均不裁切', () => {
  for (const [w, h] of [[551, 548], [366, 760], [642.5, 856.75], [950, 370], [1080, 1440], [0, 0]]) {
    const { width, height, zoom } = fitPreview(w, h)
    assert.ok(width <= w && height <= h)
    assert.equal(width * 4, height * 3)
    assert.ok(Math.abs(1080 * zoom - width) < 1e-6)
    assert.ok(Math.abs(1440 * zoom - height) < 1e-6)
    assert.ok(w - width < 3 || h - height < 4)
  }
})

test('小红书入口初始化整页属性时，宽高模式独立读取，未设置尺寸默认为自动', () => {
  const attrs = new Map()
  const root = {
    tagName:'DIV', children:[], style:{},
    getAttribute:key => attrs.get(key),
    setAttribute:(key,value) => attrs.set(key,value),
    querySelector:() => null,
  }
  const tree = buildLayerTree(root)
  assert.equal(tree.id, 'root')
  for (const [width,height,w,h] of [
    [undefined,undefined,'auto','auto'],
    ['100%','320px','fill','fixed'],
    ['fit-content','100%','hug','fill'],
    ['400px','fit-content','fixed','hug'],
    ['auto','auto','auto','auto'],
  ]) {
    root.style = { width, height }
    const { styles } = readElementInspectorState(root,tree.id)
    assert.deepEqual([styles.widthMode, styles.heightMode], [w,h])
  }
})

test('小红书画布直推公众号小绿书：按同账号识别首推与更新标签、挂载独立推送按钮与悬浮送印单', async () => {
  assert.equal(hasSameAccountNewspic(null, 'wx1'), false)
  assert.equal(hasSameAccountNewspic({ wechatNewspic: { mediaId: 'M1', appId: 'wx1' } }, 'wx1'), true)
  assert.equal(hasSameAccountNewspic({ wechatNewspic: { mediaId: 'M1', appId: 'wx1' } }, 'wx2'), false)
  assert.equal(newspicActionLabel(null, 'wx1'), '推送贴图')
  assert.equal(newspicActionLabel({ wechatNewspic: { mediaId: 'M1', appId: 'wx1' } }, 'wx1'), '更新贴图')

  const s = await jsx()
  const bar = await topbar()
  assert.ok(bar.includes('newspicActionLabel(activeRun, mpAppId)'))
  assert.ok(bar.includes('pushRunToNewspic(activeRun, draft)'))
  assert.ok(s.includes('<DraftPushLedger'))
  assert.ok(s.includes('pushRunToNewspic(run, runPayload)'))

  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.ws-dp-ledger\.is-newspic\s+\.ws-dp-tile\s*\{[^}]*aspect-ratio:\s*3\s*\/\s*4/)
  assert.match(css, /\.ws-cd-canvas-notices\s*>\s*\.ws-dp-ledger\b/)
})

test('贴图引导按当前版本、账号、未保存图卡与母稿更新状态显示', () => {
  const run = { id: 'r1', platform: 'xhs', cardCount: 5, wechatNewspic: { appId: 'wx1', mediaId: 'M1' } }
  const article = { id: 'a', derivatives: [run], xhsRuns: [{ id: 'r2' }, run] }
  assert.equal(newspicGuide({})[0], '把这篇文章做成贴图')
  assert.equal(newspicGuide(article, 'wx1')[0], '查看贴图')
  assert.deepEqual(newspicGuide(article, 'wx2'), ['继续编辑贴图', '5 张图卡 · 2 套版本'])
  const local = { payload: { cards: [{}, {}] } }
  assert.equal(newspicGuide(article, 'wx1', { 'a:xhs:r2': local })[0], '查看贴图')
  assert.deepEqual(newspicGuide(article, 'wx1', { 'a:xhs:r1': local }), ['继续编辑贴图', '2 张图卡 · 有未保存修改'])
  run.stale = true
  assert.equal(newspicGuide(article, 'wx1')[0], '母稿已更新')
  assert.equal(newspicGuide({ ...article, xhsJob: {} })[0], '正在制作贴图')
  assert.equal(newspicGuide({ ...article, newspicJob: { status: 'running' } })[0], '正在推送贴图')
})

test('planNewspicIncrementalPush 精准区分首推全量、纯文案 0 重绘、单卡改动与跨账号隔离', () => {
  const cards = [
    { kind: 'cover', heading: '封面', lines: ['副标'] },
    { kind: 'list', heading: '清单', lines: ['一', '二'] },
    { kind: 'end', heading: '尾页', lines: ['总结'] },
  ]
  const common = {
    mpAppId: 'wx1',
    palette: { bg: '#fff', accent: '#000' },
    author: '作者',
    deckStyle: 'editorial',
    tweaks: { theme: 'ink' },
  }

  // 1) 首推：无历史回执 -> 全量渲染
  const firstPlan = planNewspicIncrementalPush({ ...common, cards, run: null })
  assert.equal(firstPlan.textOnly, false)
  assert.deepEqual(firstPlan.dirtyIndices, [0, 1, 2])
  assert.deepEqual(firstPlan.reusedIndices, [])

  const savedRun = {
    id: 'r1',
    wechatNewspic: {
      mediaId: 'DRAFT_1',
      appId: 'wx1',
      cards: firstPlan.items.map((item, idx) => ({ cardKey: item.cardKey, mediaId: `MAT_${idx + 1}` })),
    },
  }

  // 2) 只改文案（cards 不变）：textOnly = true，0 张需要渲染
  const textOnlyPlan = planNewspicIncrementalPush({ ...common, cards, run: savedRun })
  assert.equal(textOnlyPlan.textOnly, true)
  assert.deepEqual(textOnlyPlan.dirtyIndices, [])
  assert.deepEqual(textOnlyPlan.reusedIndices, [0, 1, 2])

  // 3) 只改第 2 张卡：仅第 2 张（index 1）进入 dirtyIndices
  const editedCards = [cards[0], { ...cards[1], heading: '清单改了' }, cards[2]]
  const partialPlan = planNewspicIncrementalPush({ ...common, cards: editedCards, run: savedRun })
  assert.equal(partialPlan.textOnly, false)
  assert.deepEqual(partialPlan.dirtyIndices, [1])
  assert.deepEqual(partialPlan.reusedIndices, [0, 2])

  // 4) 切换账号或强制全量：不复用旧素材
  const otherAccountPlan = planNewspicIncrementalPush({ ...common, mpAppId: 'wx2', cards, run: savedRun })
  assert.deepEqual(otherAccountPlan.dirtyIndices, [0, 1, 2])
  const forcedPlan = planNewspicIncrementalPush({ ...common, cards, run: savedRun, forceFullRender: true })
  assert.deepEqual(forcedPlan.dirtyIndices, [0, 1, 2])
})

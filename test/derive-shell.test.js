import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')
const css = () => readFile(new URL('../client/styles.css', import.meta.url), 'utf8')

function rule(cssText, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`)
  const m = cssText.match(re)
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

test('一稿多发子页名为 Markdown / 串推 / 小红书', async () => {
  const s = await jsx()
  assert.ok(s.includes("{ id: 'markdown', label: 'Markdown' }"))
  assert.ok(s.includes("{ id: 'thread', label: '串推' }"))
  assert.ok(s.includes("{ id: 'xhs', label: '小红书' }"))
  assert.ok(!s.includes('串推（即刻 / X）'))
  assert.ok(!s.includes("通用 Markdown'"))
})

test('头部右侧小字为白话', async () => {
  const s = await jsx()
  assert.ok(s.includes('复制或下载后直接发，不进排期'))
  assert.ok(!s.includes('母稿 → 派生单向导出'))
})

test('头部与内容列为 880 栏宽、无底色无分隔线', async () => {
  const c = await css()
  const head = rule(c, '.ws-derive-head')
  assert.match(head, /width:\s*min\(calc\(100% - 64px\),\s*880px\)/)
  assert.match(head, /margin:\s*0 auto/)
  assert.doesNotMatch(head, /border-bottom|background:\s*var\(--panel\)/)
  const sec = rule(c, '.ws-derive-section')
  assert.match(sec, /max-width:\s*880px/)
  assert.match(sec, /gap:\s*16px/)
})

test('小红书画布顶部 1px 分隔线', async () => {
  const c = await css()
  assert.doesNotMatch(rule(c, '.ws-derive-body.is-xhs-studio'), /border-top/)
  assert.match(rule(c, '.ws-derive-head + .ws-derive-body.is-xhs-studio'), /border-top:\s*1px solid var\(--line\)/)
})

const mdSlice = s => s.slice(s.indexOf('function MarkdownPanel'), s.indexOf('function ThreadPanel'))

test('平台选择为浅色单选样式，不用 ws-chips', async () => {
  const m = mdSlice(await jsx())
  assert.ok(m.includes('className="ws-derive-choice"'))
  assert.ok(m.includes('role="radiogroup"'))
  assert.ok(m.includes('role="radio"'))
  assert.ok(m.includes('aria-checked={target === item.id}'))
  assert.ok(!m.includes('ws-chips'))
})

test('选项样式与排版预览一致且只用变量', async () => {
  const c = await css()
  const on = rule(c, ".ws-derive-choice button[aria-checked='true']")
  assert.match(on, /border-color:\s*var\(--ink\)/)
  assert.match(on, /background:\s*var\(--hover\)/)
  assert.match(on, /font-weight:\s*600/)
  const base = rule(c, '.ws-derive-choice button')
  assert.match(base, /height:\s*32px/)
  assert.doesNotMatch(on, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(base, /#[0-9a-fA-F]{3,8}\b/)
  assert.match(rule(c, '.ws-derive-choice button:focus-visible'), /outline:\s*2px solid var\(--ink\)/)
})

test('Markdown 主按钮为复制，下载为次要', async () => {
  const s = await jsx()
  const m = mdSlice(s)
  assert.match(m, /className="ws-btn is-primary"[^\n]*\n\s*复制 Markdown/)
  assert.match(m, /className="ws-btn"[^\n]*\n\s*下载 \.md/)
  assert.ok(s.includes("label: '博客 / Obsidian'"))
})

test('Markdown 预览为高度随内容的卡片', async () => {
  const m = mdSlice(await jsx())
  for (const t of ['<pre', '实时转换，不调用模型', '正在转换…', '正文是空的，没有可以导出的内容。',
    '已去掉固定引导语和公众号的高亮、下划线；动画卡转成了清单或表格。',
    '知乎正文不重复一级标题，标题请贴到知乎的标题栏。',
    'safeFileBase(result?.title || article.title)']) assert.ok(m.includes(t), t)
  assert.ok(!m.includes('<textarea'))
  assert.ok(!m.includes('确定性实时转换'))
  assert.ok(!(await css()).includes('.ws-derive-md-preview'))
})

async function threadSlice() {
  const s = await jsx()
  const start = s.indexOf('function ThreadPanel')
  const next = s.indexOf('\nfunction ', start + 10)
  return s.slice(start, next === -1 ? undefined : next)
}

test('串推平台为即刻 / X，使用浅色单选', async () => {
  const s = await jsx()
  const t = await threadSlice()
  assert.ok(s.includes("{ id: 'x', label: 'X' }"))
  assert.ok(!s.includes('X (Twitter)'))
  assert.ok(t.includes('className="ws-derive-choice"'))
  assert.ok(t.includes('aria-checked={targetVariant === item.id}'))
  assert.ok(!t.includes('ws-chips'))
})

test('串推长度说明取自 DERIVE_LIMITS', async () => {
  const t = await threadSlice()
  const i = t.indexOf('每条不超过 ${')
  assert.ok(i >= 0)
  const expr = t.slice(i, i + 250)
  assert.ok(expr.includes('DERIVE_LIMITS.thread.x.maxWeighted'))
  assert.ok(expr.includes('DERIVE_LIMITS.thread.jike.maxChars'))
  assert.ok(t.includes('加权字'))
})

test('串推空状态为白话卡片', async () => {
  const t = await threadSlice()
  for (const x of [
    '把这篇拆成一串即刻短动态',
    '把这篇拆成一串 X 推文',
    '挑出文章的核心观点，拆成 ${DERIVE_LIMITS.thread.minPosts} 到 ${DERIVE_LIMITS.thread.maxPosts} 条，每条都能单独读懂。生成后可以逐条改。',
    '正在生成…',
    '大约 30 到 90 秒',
  ]) assert.ok(t.includes(x), x)
  assert.ok(!t.includes('从已打磨好的母稿中挑选核心观点'))
})

test('生成后按钮整组保留', async () => {
  const t = await threadSlice()
  const a = t.indexOf('className="ws-derive-actions"')
  assert.ok(a >= 0)
  const end = t.indexOf('archived ? <div', a)
  const inside = t.slice(a, end)
  for (const x of ['复制全部（带 1/n）', '放弃修改', '保存修改', '重新生成', '删除']) {
    assert.ok(inside.includes(x), x)
  }
})

test('空状态卡为实线白卡', async () => {
  const c = await css()
  const r = rule(c, '.ws-derive-empty')
  assert.match(r, /border:\s*1px solid var\(--line\)/)
  assert.match(r, /border-radius:\s*16px/)
  assert.doesNotMatch(r, /dashed/)
  assert.match(rule(c, '.ws-derive-empty p'), /text-wrap:\s*balance/)
})

async function xhsSlices() {
  const s = await jsx()
  const pStart = s.indexOf('const renderPromptBar')
  const bar = s.slice(pStart, s.indexOf('\n  return (', pStart))
  const cStart = s.indexOf('className="ws-cd-empty-card"')
  const card = s.slice(cStart, cStart + 1500)
  return { bar, card }
}

test('小红书生成前卡片没有开发者用语和符号', async () => {
  const { bar, card } = await xhsSlices()
  for (const t of ['做一套小红书图文', '按文章内容排成 1080 × 1440 的竖版卡片，先选一种版式。', '生成后可以逐页调整，也能换风格再出一套', '生成小红书图文', '正在启动…']) {
    assert.ok(card.includes(t), t)
  }
  assert.doesNotMatch(card, /Claude Design|HTML\/CSS|Properties|Tweaks|✨|🖼|⚠|✓/)
  assert.doesNotMatch(bar, /Claude Design|HTML\/CSS|Properties|Tweaks|✨|🖼|⚠|✓/)
})

test('版式在前、设计想法在后，且为多行输入并带实时字数与超长粘贴提醒', async () => {
  const { bar } = await xhsSlices()
  const g = bar.indexOf('ws-style-gallery')
  const ta = bar.indexOf('<textarea')
  assert.ok(g > -1 && ta > -1 && g < ta)
  for (const t of [
    '>版式<',
    '设计想法（可选）',
    'rows={3}',
    '{designPromptCount} / {DERIVE_LIMITS.xhs.designPrompt} 字',
    'measureXhsPromptPaste',
    'ws-cd-prompt-alert',
    '比如：深色底，大号数字，少用图标。不写就按文章内容自己定。',
  ]) {
    assert.ok(bar.includes(t), t)
  }
  assert.ok(!bar.includes('maxLength='), '整套设计提示词不应使用 maxLength 静默截断')
  const paste = bar.indexOf('onPaste')
  assert.ok(ta < paste && paste < bar.indexOf('type="file"'))
  assert.ok(bar.indexOf('extractClipboardImageFiles') > ta)
  assert.ok(!bar.includes('ws-style-card-sub'))
  assert.doesNotMatch(bar, /<input\s+type="text"\s+className="ws-cd-prompt-input"/)

  const full = await jsx()
  const rStart = full.indexOf('const redesignBody = (')
  const rEnd = full.indexOf('const layersBody = (', rStart)
  const redesign = full.slice(rStart, rEnd)
  assert.ok(redesign.includes('{cardPromptCount} / {DERIVE_LIMITS.xhs.cardPrompt} 字'))
  assert.ok(redesign.includes('measureXhsPromptPaste'))
  assert.ok(redesign.includes('ws-cd-prompt-alert'))
  assert.ok(!redesign.includes('maxLength='), '单页重绘提示词不应使用 maxLength 静默截断')
})

test('版式与设计想法的联动保留', async () => {
  const { bar } = await xhsSlices()
  assert.ok(bar.includes('selectedStyle === chip.id'))
  assert.ok(bar.includes('setDesignPrompt(chip.value)'))
})

test('参考图按钮带图标与白话说明', async () => {
  const { bar } = await xhsSlices()
  for (const t of ['添加参考图', '<svg', 'aria-hidden="true"', '最多 ${DERIVE_LIMITS.xhs.referenceImages} 张，也可以直接粘贴截图', '当前模型看不了图，生成时会忽略参考图。想用参考图请换一个能识图的模型。', '当前模型能看图，会参考这些图的版式和气质，文字仍按原文。', '能识图的模型会参考这些图；不能识图的只按文字生成。']) {
    assert.ok(bar.includes(t), t)
  }
  assert.ok(!bar.includes('模型会自动识别封面与内容版式'))
})

test('版式卡片选中用墨色、名字两行、只用变量', async () => {
  const c = await css()
  const on = rule(c, '.ws-style-gallery .ws-style-card.is-on')
  assert.match(on, /var\(--ink\)/)
  assert.doesNotMatch(on, /--accent/)
  const title = rule(c, '.ws-style-card-title')
  assert.match(title, /-webkit-line-clamp:\s*2/)
  assert.match(title, /font-size:\s*12px/)
  assert.doesNotMatch(title, /white-space:\s*nowrap/)
  const card = rule(c, '.ws-cd-empty-card')
  assert.match(card, /min\(880px,\s*100%\)/)
  assert.match(card, /border-radius:\s*16px/)
  assert.ok(!c.includes('.ws-style-card-sub'))
})

test('设计想法浮层外框不变', async () => {
  const [c, s] = await Promise.all([css(), jsx()])
  assert.doesNotMatch(c, /\.ws-cd-floating-popover\s*\{[^}]*420px/)
  assert.match(c, /\.ws-cd-floating-popover-body\s*\{[^}]*overflow-y:\s*auto/)
  assert.match(c, /\.ws-cd-floating-popover\s+\.ws-cd-prompt-bar\s*\{[^}]*border:\s*none/)
  assert.ok(s.includes('ws-cd-floating-popover-body'))
})

test('final polish: 串推按钮换行、hover 不盖选中态', async () => {
  const c = await css()
  const act = rule(c, '.ws-derive-actions')
  assert.match(act, /flex-wrap:\s*wrap/)
  assert.match(act, /justify-content:\s*flex-end/)
  assert.match(rule(c, '.ws-derive-body'), /scrollbar-gutter:\s*stable both-edges/)
  assert.match(rule(c, '.ws-derive-body.is-xhs-studio'), /scrollbar-gutter:\s*auto/)
  assert.ok(c.includes(".ws-derive-choice button:hover:not(:disabled):not([aria-checked='true'])"))
  assert.ok(c.includes('.ws-style-gallery .ws-style-card:hover:not(:disabled):not(.is-on)'))
  assert.match(rule(c, '.ws-cd-prompt-label'), /font-weight:\s*600/)
})

test('final polish: 文案与无障碍', async () => {
  const s = await jsx()
  assert.match(s, /result\?\.markdown && !error \? \(\s*<p className="ws-derive-foot"/)
  assert.match(s, /aria-label=(?:"设计想法（可选）"|\{[^}]*'设计想法（可选）'\})/)
  assert.ok(!s.includes('正在派生…（约 30–90 秒）'))
  assert.ok(s.includes("'正在生成…'"))
  assert.ok(!s.includes('通用 Markdown'))
  assert.ok(!s.includes("{' '}添加参考图"))
})

test('贴图固定打开图卡，独立于一稿多发的默认页和用户选择', async () => {
  const s = await jsx()
  assert.ok(s.includes("const [selectedTab, setTab] = React.useState('markdown')"))
  assert.ok(s.includes("const tab = newspic ? 'xhs' : selectedTab"))
  assert.ok(s.includes("newspic ? '贴图标题' : '笔记标题'"))
  assert.ok(s.includes('推送至公众号贴图（小绿书）草稿箱'))
  const app = await readFile(new URL('../client/app.jsx', import.meta.url), 'utf8')
  assert.ok(app.includes("view === 'newspic' ? '贴图' : '派生内容'"))
})

test('导出菜单按触发按钮右缘定位，并限制在画布内', async () => {
  const s = await jsx()
  assert.ok(s.includes('host.getBoundingClientRect().right - trigger.getBoundingClientRect().right'))
  assert.ok(s.includes("menu.style.setProperty('--xe-export-right'"))
  assert.match(rule(await css(), '.ws-xe-export-menu'), /right: clamp\(20px, var\(--xe-export-right/)
})

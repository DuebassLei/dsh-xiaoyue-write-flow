import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { renderFragment, renderPage, STYLES } from '../vendor/layout/layout.js'
import { build, checkSpec } from '../vendor/layout/banner.js'

// 期望值由原 Python 版 layout.py / banner.py 生成，JS 引擎必须逐字节一致
const dir = new URL('./fixtures/layout-golden/', import.meta.url)
const expected = JSON.parse(await readFile(new URL('expected.json', dir), 'utf8'))
const sha256 = s => createHash('sha256').update(s).digest('hex')

test('排版引擎输出与原 Python 版逐字节一致', async () => {
  const md = await readFile(new URL('article.md', dir), 'utf8')
  const banner = JSON.parse(await readFile(new URL('banner.json', dir), 'utf8'))
  const page = renderPage(md, { banner, outro: 'true', name: 'article.md' })
  assert.equal(page.filename, expected.page.filename)
  assert.equal(Buffer.byteLength(page.html), expected.page.bytes)
  assert.equal(sha256(page.html), expected.page.sha256)
  assert.match(page.report, /统计：图片 2，图注 3，视频占位 1，动画卡 4，滑动卡 1/)
})

test('开头横幅各版式与原 Python 版逐字节一致', () => {
  for (const { spec, sha256: want, issues } of expected.banners) {
    const svg = build(structuredClone(spec))
    const name = spec.style || spec.scene.layout
    assert.equal(sha256(svg), want, `${name} 横幅输出变了`)
    assert.deepEqual(checkSpec(structuredClone(spec), [svg]), issues, `${name} 横幅自查结果变了`)
  }
})

test('排版不再依赖 Python', async () => {
  const files = await readdir(new URL('../vendor/layout/', import.meta.url))
  assert.deepEqual(files.filter(f => f.endsWith('.py')), [])
  const src = await readFile(new URL('../src/layout.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /child_process|python/)
})

test('头像留空自动注入作者首字徽章兜底逻辑与获取指引', async () => {
  const banner = JSON.parse(await readFile(new URL('banner.json', dir), 'utf8'))
  const page = renderPage('# 标题\n\n一段正文。', { banner, outro: 'true', brandAuthor: 'alex的笔记', name: 'demo.md' })
  assert.match(page.html, /<meta name="referrer" content="no-referrer">/)
  assert.match(page.html, /"avatar_initial":\s*"A"/)
  assert.match(page.html, /function avatarBadgeHtml\(\)/)
  assert.match(page.html, /function avatarBadgeSvg\(/)
  assert.match(page.html, /改用默认徽章直接复制/)
  assert.match(page.html, /内容管理 → 素材库/)
  assert.doesNotMatch(page.html, /本地图片预览/)
  assert.doesNotMatch(page.html, /请填写头像的公众号图片地址/)
})

test('所有风格的正文图片均使用 inline-block 以便在公众号缩小后居中及自由对齐', () => {
  const md = '# 标题\n\n![设置页截图](https://mmbiz.qpic.cn/demo.png)\n'
  for (const style of Object.keys(STYLES)) {
    const { html } = renderFragment(md, { style, theme: 'orange', outro: 'false' })
    const match = html.match(/<section style="margin:2[46]px 0;text-align:center;"><img src="https:\/\/mmbiz\.qpic\.cn\/demo\.png" style="([^"]+)"\/>/)
    assert.ok(match, `${style} 风格未按预期输出图片容器`)
    assert.match(match[1], /display:inline-block;/, `${style} 风格图片应使用 display:inline-block`)
    assert.match(match[1], /vertical-align:top;/, `${style} 风格图片应使用 vertical-align:top`)
    assert.doesNotMatch(match[1], /display:block/, `${style} 风格图片不应使用 display:block`)
  }
})

test('已带图注的图片后隔空行的短段落保持正文排版，不被误判为居中图注', () => {
  const md = '# 标题\n\n![test](https://mmbiz.qpic.cn/demo.png)\n\n我是谁\n\n特色\n'
  const { html } = renderFragment(md, { style: 'std', theme: 'blue', outro: 'false' })
  assert.match(html, /text-align:center;[^>]*>test<\/p>/)
  assert.doesNotMatch(html, /text-align:center;[^>]*>我是谁<\/p>/)
  assert.match(html, /<p style="[^"]*">我是谁<\/p>/)
})

test('极简二级标题不渲染自动序号，保留左对齐标题、可选副标题和贴文字宽度的紧凑底线', () => {
  const { html } = renderFragment('## 阅读秩序 | Reading Order\n\n## 内容本身', { style: 'min', theme: 'ink', outro: 'false' })
  assert.match(html, /<p style="margin:0;font-size:20px;font-weight:800;color:#111827;line-height:1\.25;"><span style="display:inline-block;padding-bottom:2px;border-bottom:2px solid #111827;">阅读秩序<\/span><\/p>/)
  assert.match(html, />READING ORDER<\/p>/)
  assert.match(html, />内容本身<\/span><\/p>/)
  assert.doesNotMatch(html, /padding-bottom:10px;border-bottom:2px solid/)
  assert.doesNotMatch(html, />0[12]</)
})

test('极简风格的行内加粗、色块、横线跟随配色，采用荧光笔/主色块/主色底线样式', () => {
  const { html } = renderFragment('**每次想到要打开剪辑软件** ==对口播== ++脑子里就犯怵。++\n\n![演示截图](https://mmbiz.qpic.cn/demo.png)', { style: 'min', theme: 'orange', outro: 'false' })
  assert.match(html, /<strong style="font-weight:700;color:#111827;background:linear-gradient\(transparent 58%,#FCE7A6 58%\);padding:0 2px;">每次想到要打开剪辑软件<\/strong>/)
  assert.match(html, /<span style="background:#C9643E;color:#FFFFFF;font-weight:700;padding:2px 6px;border-radius:3px;">对口播<\/span>/)
  assert.match(html, /<span style="border-bottom:2px solid #C9643E;padding-bottom:1px;">脑子里就犯怵。<\/span>/)
  assert.match(html, /border-radius:14px;box-shadow:0 12px 32px rgba\(17,24,39,0\.10\);/)
})

test('所有风格的提示词卡片均使用简洁的「↑↓ 上下滚动」提示', () => {
  const md = '```prompt 提示词.txt\n【角色】测试\n```'
  for (const style of Object.keys(STYLES)) {
    const { html } = renderFragment(md, { style, theme: 'orange', outro: 'false' })
    assert.match(html, /提示词\.txt · ↑↓ 上下滚动/, `${style} 风格提示词滚动提示应为「↑↓ 上下滚动」`)
    assert.doesNotMatch(html, /上下滑动查看/, `${style} 风格不应再出现旧文案「上下滑动查看」`)
  }
})

test('极简虚线提示词卡片（promptmin）外置标题与滚动提示，虚线边框跟随配色变化', () => {
  const md = '```promptmin 提示词\n第一段说明。\n\n第二段说明。\n```'
  const orange = renderFragment(md, { style: 'min', theme: 'orange', outro: 'false' })
  assert.match(orange.html, />提示词<\/span><span style="font-size:12px;color:#94A3B8;">↑↓ 上下滚动<\/span>/)
  assert.match(orange.html, /border:1\.5px dashed #DAB196;border-radius:10px;/)
  assert.match(orange.html, /scrollbar-width:thin;scrollbar-color:#DAB196 transparent;/)

  const blue = renderFragment(md, { style: 'min', theme: 'blue', outro: 'false' })
  assert.match(blue.html, /border:1\.5px dashed #A6BBE2;border-radius:10px;/)
  assert.match(blue.html, /scrollbar-width:thin;scrollbar-color:#A6BBE2 transparent;/)

  const noir = renderFragment(md, { style: 'noir', theme: 'navy', outro: 'false' })
  assert.match(noir.html, /border:1\.5px dashed #8F7D60;border-radius:10px;/)
  assert.match(noir.html, /scrollbar-width:thin;scrollbar-color:#8F7D60 transparent;/)
})

test('新增 5 套艺术典藏正文风格（画廊/瑞士/报刊/宋韵/黑金）全元素渲染合规且与 src/layout.js 同步', async () => {
  const { STYLES: SRC_STYLES, STYLE_NAMES } = await import('../src/layout.js')
  const artIds = ['muse', 'swiss', 'press', 'song', 'noir']
  assert.deepEqual(Object.keys(STYLES), SRC_STYLES)
  for (const id of artIds) {
    assert.ok(STYLES[id], `引擎缺少风格 ${id}`)
    assert.equal(STYLE_NAMES[id], STYLES[id].name, `src/layout.js 中 ${id} 名称不一致`)
  }
  const md = [
    '# 艺术排版测试',
    '',
    '一段正文含 **加粗**、==高亮==、++下划线++、*斜体* 与 `code()`。',
    '',
    '## 一、空间与比例 | PROPORTION',
    '',
    '### 第一步：建立网格',
    '',
    '### 材质与留白',
    '',
    '#### 细部说明',
    '',
    '> 普通引用段落。',
    '',
    '> [!QUOTE] 拿掉一切多余装饰后，结构本身就是艺术品。',
    '',
    '> [!TIP] 提示卡片正文。',
    '',
    '- 无序一条',
    '  - 嵌套一条',
    '',
    '1. 有序一条',
    '2. 有序二条',
    '',
    '| 列一 | 列二 |',
    '| --- | --- |',
    '| 值一 | 值二 |',
    '',
    '---',
    '',
    '![画作说明](https://mmbiz.qpic.cn/demo.png)',
    '',
    '```prompt 风格提示词',
    '【角色】设计总监',
    '```',
  ].join('\n')

  for (const id of artIds) {
    const res = renderFragment(md, { style: id, theme: 'navy', outro: 'true', endMark: 'colophon' })
    assert.equal(res.style, id)
    assert.equal(res.issues.length, 0, `${id} 风格不应有自查告警：${res.issues.join('；')}`)
    assert.doesNotMatch(res.html, /#0A0B0[1-5]/, `${id} 风格不应残留占位色`)
    const svgs = res.html.match(/<svg[\s\S]*?<\/svg>/g) ?? []
    for (const svg of svgs) {
      assert.doesNotMatch(svg, /\s(id|class)="|<style|<script|Gradient/, `${id} 风格的 SVG 含公众号禁用属性`)
    }
  }

  // 专项回归：宋韵去泛国风（卷一 + 收紧字距 + 高对比图注）、画廊高对比度、黑金固定香槟金 + 4px 圆角 + 偏轴构图
  const songRes = renderFragment(md, { style: 'song', theme: 'forest', outro: 'true' })
  assert.match(songRes.html, />卷一</)
  assert.doesNotMatch(songRes.html, />卷 壹</)
  assert.match(songRes.html, /letter-spacing:0\.45px;color:#26221E;/)
  assert.match(songRes.html, /color:#5C5449;[^>]*>· 画作说明 ·</)

  const museRes = renderFragment(md, { style: 'muse', theme: 'ink', outro: 'true' })
  assert.match(museRes.html, /color:#1F1E1C;/)
  assert.match(museRes.html, /color:#5E5B55;[^>]*><span[^>]*>PLATE · <\/span>画作说明</)

  const noirBlue = renderFragment(md, { style: 'noir', theme: 'blue', outro: 'true', endMark: 'colophon' })
  assert.match(noirBlue.html, /#C8B08A/)
  assert.doesNotMatch(noirBlue.html, /#A6BBE2/, '黑金切到科技蓝时不应变成蓝灰线色')
  assert.match(noirBlue.html, /border-radius:4px;/)
  assert.doesNotMatch(noirBlue.html, /border-radius:14px;/)
  assert.match(noirBlue.html, /text-align:left;/)

  assert.deepEqual(STYLES.muse.themes, ['ink', 'morandi'])
  assert.deepEqual(STYLES.song.themes, ['forest', 'cocoa'])
  assert.deepEqual(STYLES.noir.themes, ['navy'])
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  XHS_CARD_KINDS,
  computeDomTopologySignature,
  normalizeCardImageFraming,
  sanitizeXhsCardHtml,
  normalizeXhs,
} from '../src/derive-shared.js'
import {
  XHS_STYLE_KITS,
  isStandardShanshui,
  resolveMode,
  resolveStyleDefaultTweaks,
  resolveXhsRunStyleMeta,
  resolveXhsStyleKit,
  validateXhsModeSelection,
} from '../src/xhs-style-kits.js'
import {
  DEFAULT_XHS_TWEAKS,
  XHS_ARTBOARD_CSS,
  XHS_STYLE_PRESETS,
  applyXhsPresetSwitch,
  buildCardStyleText,
  buildImageFramingStyle,
  ensureCardHtml,
  resolveArtboardClassName,
  resolveXhsThemeVars,
  synthesizeCardHtml,
} from '../client/xhs-card-html.js'

test('数据卡按实际指标数撑满每行，四项排成 2×2', () => {
  for (const [count, expectedSpans] of [
    [1, [6]], [2, [3, 3]], [3, [2, 2, 2]], [4, [3, 3, 3, 3]], [5, [2, 2, 2, 3, 3]],
  ]) {
    const html = ensureCardHtml({
      kind: 'metrics',
      lines: Array.from({ length: count }, (_, index) => `${index + 1} 秒 | 响应时间`),
    })
    assert.match(html, /class="cd-col-grid cd-metrics-grid"/)
    assert.deepEqual(
      Array.from(html.matchAll(/grid-column:span (\d+)/g), match => Number(match[1])),
      expectedSpans,
    )
  }
})

test('xhs-card-html.js 纯函数且不依赖 node:* 或 DOM 全局对象', async () => {
  const src = await readFile(new URL('../client/xhs-card-html.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /\b(?:document|window)\./)
  assert.ok(XHS_STYLE_PRESETS.some(p => p.id === 'claude'))
  assert.ok(XHS_ARTBOARD_CSS.includes('.xhs-artboard'))
  assert.ok(XHS_ARTBOARD_CSS.includes('.cd-table-card'))
})

test('resolveXhsThemeVars 支持预设切换与自定义 tweaks 覆盖', () => {
  const claudeVars = resolveXhsThemeVars({ tweaks: { preset: 'claude', scale: 1.1, density: 0.95, radius: 24 } })
  assert.equal(claudeVars['--xhs-accent'], '#6D3BF2')
  assert.equal(claudeVars['--xhs-scale'], '1.1')
  assert.equal(claudeVars['--xhs-density'], '0.95')
  assert.equal(claudeVars['--xhs-radius'], '24px')

  const customVars = resolveXhsThemeVars({
    tweaks: { ...DEFAULT_XHS_TWEAKS, accent: '#123456', surface: '#FAFAFA' },
  })
  assert.equal(customVars['--xhs-accent'], '#123456')
  assert.equal(customVars['--xhs-bg'], '#FAFAFA')
})

test('synthesizeCardHtml 为全部 8 种版式生成纵向自适应、高密度的 Claude Design HTML', () => {
  const samples = {
    cover: {
      kind: 'cover',
      badge: '实测复盘',
      heading: '中国版 OpenRouter 火了',
      accent: '1个入口，统一调度',
      lines: ['我拿它管了 N 个 AI 项目 | 零复制粘贴'],
      tags: ['自定义路由', '自带 Key', '按项目预算'],
    },
    compare: {
      kind: 'compare',
      badge: '痛点对比',
      heading: '你是在写代码还是当翻译',
      lines: [
        '以前 | 复制对话摘要，手动整理文件，再用人话解释一遍',
        '以前 | review 完再切回来，把意见复制过去再解释',
        '现在 | 在对话框输入 @，直接引用对方的历史对话',
        '现在 | 换个 Agent，前面的上下文一点没丢',
      ],
      callout: '中间真的没有一次复制粘贴',
    },
    steps: {
      kind: 'steps',
      badge: '原始记录',
      heading: '每一条请求，都有记录',
      lines: [
        '一个入口，调好几家模型 | DeepSeek、MiniMax、Kimi 共用一个 Key',
        '同一个模型，路由到不同服务商 | 自动分配高可用节点',
        '结果、花费、速度逐条可查 | 后台日志一目了然',
      ],
    },
    metrics: {
      kind: 'metrics',
      badge: '先看稳不稳',
      heading: '首字快不快，吐字快不快',
      lines: [
        '1.1 s | 首 Token 延迟 | 约 1 秒出第一个字',
        '141.6 tok/s | 生成速度 | 每秒吐的 Token 数',
        '0 次 | 重试次数 | 一次就成功',
      ],
    },
    grid: {
      kind: 'grid',
      badge: '按项目管钱',
      heading: '一个项目，一份预算',
      lines: [
        '配图工具 | 独立限额与密钥隔离',
        '写作插件 | 自动统计本周消耗',
        '客服项目 | 达到上限自动预警',
        '默认项目 | 兜底路由不中断',
      ],
    },
    list: {
      kind: 'list',
      badge: '钱花在哪',
      heading: '按项目、按 Key，一眼看清',
      lines: [
        '价格公开 | 路由策略可以自己选',
        '明细可查 | 每个项目的花费拆得明明白白',
      ],
    },
    quote: {
      kind: 'quote',
      badge: '真实痛点',
      heading: '说到心坎里的一句',
      lines: ['你写代码的时间，可能还没给 Agent 当翻译的时间多。'],
    },
    end: {
      kind: 'end',
      badge: '抄作业清单',
      heading: '四句话直接拿走用',
      lines: ['先收藏 | 用得上再回来翻这套流程'],
    },
  }

  for (const kind of XHS_CARD_KINDS) {
    const html = synthesizeCardHtml(samples[kind], { index: 0, total: 8, author: '懒人笔记' })
    assert.ok(html.includes('cd-header'), `${kind} 应包含 cd-header`)
    assert.ok(html.includes('cd-main'), `${kind} 应包含 cd-main 纵向自适应主区`)
    assert.doesNotMatch(html, /<script/i)
  }

  // 10 套纯配色主题（与版式正交：切换配色仅改 CSS 变量，不改变卡片 DOM 结构）
  assert.deepEqual(
    XHS_STYLE_PRESETS.map(p => p.id),
    ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme'],
  )
  const coverClaude = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'claude' } })
  const coverEditorial = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'editorial' } })
  const coverBold = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'bold' } })
  assert.equal(coverClaude, coverEditorial)
  assert.equal(coverClaude, coverBold)

  // 8 种卡型的兜底合成具备互不相同的 DOM 拓扑结构
  const innerKinds = ['compare', 'steps', 'metrics', 'grid', 'list', 'quote']
  const innerSigs = new Set(innerKinds.map((kind, i) => computeDomTopologySignature(
    synthesizeCardHtml(samples[kind], { index: i + 1, total: 8, author: '懒人笔记' }),
  )))
  assert.ok(innerSigs.size >= 5, `不同卡型应产出多样化拓扑结构，实际仅 ${innerSigs.size} 种`)

  // buildCardStyleText 合并基础样式 + 经过作用域隔离的 customCss 与 pageCss
  const mergedCss = buildCardStyleText({
    customCss: 'body { display: none !important; } .hero-card { border: 2px solid var(--xhs-accent); } @import url("https://evil.test/x.css");',
    pageCss: '.page-badge { background: var(--xhs-tint); }',
  })
  assert.ok(mergedCss.includes('.xhs-artboard .hero-card'))
  assert.ok(mergedCss.includes('.xhs-artboard .page-badge'))
  assert.doesNotMatch(mergedCss, /(?:^|[}\n;]\s*)body\s*\{|@import|evil\.test/i)

  // compare 应包含「以前」对比表与「现在」深色横幅 + Bento 网格
  const compareHtml = synthesizeCardHtml(samples.compare, { index: 1, total: 7 })
  assert.ok(compareHtml.includes('cd-table'))
  assert.ok(compareHtml.includes('cd-dark-panel'))
  assert.ok(compareHtml.includes('cd-bento'))

  // ensureCardHtml 优先保留合法的自定义 html，并过滤危险脚本
  const custom = ensureCardHtml({
    ...samples.cover,
    html: '<div class="cd-header"><h1 onclick="alert(1)">自定义画布</h1><script>evil()</script></div>',
  })
  assert.ok(custom.includes('自定义画布'))
  assert.doesNotMatch(custom, /onclick|<script/i)

  // 插图构图与位置微调（往左拉露右侧人物 posX=85、缩放、平移、完整不裁切 contain）
  const framing = normalizeCardImageFraming({ fit: 'cover', posX: 85, posY: 40, zoom: 115, panX: -36, panY: 12 })
  assert.deepEqual(framing, { fit: 'cover', posX: 85, posY: 40, zoom: 115, panX: -36, panY: 12 })
  const styleStr = buildImageFramingStyle(framing)
  assert.ok(styleStr.includes('object-fit:cover'))
  assert.ok(styleStr.includes('object-position:85% 40%'))
  assert.ok(styleStr.includes('translate(-36px, 12px) scale(1.15)'))

  const coverWithFramedImg = synthesizeCardHtml({
    ...samples.cover,
    imageUrl: 'https://cdn.example.com/hero.png',
    imageFraming: framing,
  }, { index: 0, total: 6 })
  assert.ok(coverWithFramedImg.includes('data-img-pos-x="85"'))
  assert.ok(coverWithFramedImg.includes('object-position:85% 40%'))

  // normalizeXhs 保留卡片的 imageFraming、html 与 artDirection
  const normalized = normalizeXhs({
    title: '插图位置微调测试',
    body: '这是一段满一百字的小红书正文测试内容，用于验证卡片插图的左右构图焦点偏移、缩放与平移参数在保存时能够完整保留。'.repeat(2),
    tags: ['插图微调', '构图控制', '小红书'],
    artDirection: {
      genre: '编辑部杂志深度复盘',
      visualLanguage: '大衬线标题 + 开放式细线分割，拒绝方框套方框',
      rhythm: '封面 → 开放式步骤 → 金句 → 浅色尾页',
      endMood: 'light',
    },
    cards: [
      { ...samples.cover, imageUrl: 'https://cdn.example.com/hero.png', imageFraming: framing },
      samples.compare,
      samples.steps,
      samples.metrics,
      samples.end,
    ],
  }, { strictCardLength: false })
  assert.deepEqual(normalized.cards[0].imageFraming, framing)
  assert.deepEqual(normalized.artDirection, {
    genre: '编辑部杂志深度复盘',
    visualLanguage: '大衬线标题 + 开放式细线分割，拒绝方框套方框',
    rhythm: '封面 → 开放式步骤 → 金句 → 浅色尾页',
    endMood: 'light',
  })

  // 尾页画布不再强制套用暗黑 .is-dark-artboard，且兜底模板不含假仪表盘水词
  assert.equal(resolveArtboardClassName({ kind: 'end' }), 'xhs-artboard')
  const gridHtml = synthesizeCardHtml(samples.grid, { index: 2, total: 7 })
  assert.doesNotMatch(gridHtml, /高内聚模块设计|100% 就绪|ACTIVE/)

  // 内置视觉 Design Kit 原语全部就绪且可准确匹配
  assert.equal(XHS_STYLE_KITS.length, 14)
  assert.equal(resolveXhsStyleKit('像《纽约客》特稿混搭早期苹果印刷广告')?.id, 'newyorker')
  assert.equal(resolveXhsStyleKit('瑞士海报网格 × 编辑部荧光笔批注')?.id, 'swiss')
  assert.equal(resolveXhsStyleKit('像《Monocle》或《知日》编辑部专题')?.id, 'monocle')
  assert.equal(resolveXhsStyleKit('工业工具说明书风')?.id, 'manual')
  assert.equal(resolveXhsStyleKit('手账备课本风')?.id, 'notebook')
  assert.equal(resolveXhsStyleKit('独立黑胶唱片封套 × 东京潮流 Zine 拼贴风格')?.id, 'vinyl')
  assert.equal(resolveXhsStyleKit('瑞士山岳海报')?.id, 'alpine')
  assert.equal(resolveXhsStyleKit('午夜档案风')?.id, 'archive')
  assert.equal(resolveXhsStyleKit('米白杂志风')?.id, 'soft-editorial')
  assert.equal(resolveXhsStyleKit('城市画报风')?.id, 'urban-poster')
  assert.equal(resolveXhsStyleKit('自然博物志风')?.id, 'field-journal')
  for (const cls of ['.alpine-landscape', '.ny-masthead', '.ny-dropcap', '.hl-mark', '.sw-anchor', '.mo-giant-num', '.ind-io-bar', '.nb-paper', '.vn-wm', '.vn-sticker', '.vn-ribbon', '.vn-polaroid', '.ma-layout', '.ma-evidence', '.ma-timeline', '.se-layout', '.se-pullquote', '.up-layout', '.up-grid', '.fj-layout', '.fj-specimen']) {
    assert.ok(XHS_ARTBOARD_CSS.includes(cls), `XHS_ARTBOARD_CSS 应内置原语类 ${cls}`)
  }
})

test('alpine 专用兜底合成器保留全部 8 种卡型（p1-* 至 p8-*）且完全随主题变量联动', () => {
  const expectedPrefix = {
    cover: 'p1-scene',
    list: 'p2-head',
    steps: 'p3-head',
    metrics: 'p4-wrap',
    quote: 'p5-wrap',
    grid: 'p6-wrap',
    end: 'p7-wrap',
    compare: 'p8-cmp',
  }
  const designPrompt = '瑞士山岳海报，复古山岳铁路风格'
  for (const [kind, cls] of Object.entries(expectedPrefix)) {
    const html = synthesizeCardHtml({
      kind,
      badge: `第 1 站`,
      heading: `${kind} 标题`,
      accent: '20 → 14 秒',
      lines: ['第一项：说明内容一', '第二项：说明内容二', '第三项：说明内容三'],
      callout: '结论收束',
      tags: ['实测', '复盘'],
    }, { index: 0, total: 8, designPrompt })
    assert.ok(html.includes('ap-layout'), `${kind} 兜底应保留 ap-layout`)
    assert.ok(html.includes(cls), `${kind} 兜底应保留专属类名 ${cls}`)
    assert.doesNotMatch(html, /rgba\(13,\s*38,\s*80|rgba\(244,\s*238,\s*223/, `${kind} 兜底不应残留硬编码色值`)
  }

  // compare 页头应横向左右排布，alpine 变量应绑定 --xhs-* 且不同主题计算色不同
  assert.match(XHS_ARTBOARD_CSS, /\.p8-head\s*\{[^}]*flex-direction:\s*row/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-sky:\s*var\(--xhs-bg\)/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-blue:\s*var\(--xhs-dark\)/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-rail:\s*var\(--xhs-accent\)/)

  const techVars = resolveXhsThemeVars({ deckStyle: 'tech', tweaks: { preset: 'tech' } })
  const editorialVars = resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: { preset: 'editorial' } })
  const boldVars = resolveXhsThemeVars({ deckStyle: 'bold', tweaks: { preset: 'bold' } })
  assert.notEqual(techVars['--xhs-accent'], boldVars['--xhs-accent'])
  assert.notEqual(editorialVars['--xhs-bg'], techVars['--xhs-bg'])
})

test('全部内置风格兜底合成均保留对应风格原语、区分不同卡型并支持 artDirection 与图片裁切保留', () => {
  const cases = [
    { prompt: '手账备课本风：笔记线条质感、圈画重点批注', marker: 'nb-paper' },
    { prompt: '独立黑胶唱片封套 × 东京潮流 Zine 拼贴风格', marker: 'vn-sticker' },
    { prompt: '像《纽约客》特稿混搭早期苹果印刷广告', marker: 'ny-masthead' },
    { prompt: '像《Monocle》或《知日》编辑部专题', marker: 'mo-issue-bar' },
    { prompt: '瑞士海报网格 × 编辑部荧光笔批注', marker: 'sw-heavy-rule' },
    { prompt: '工业工具说明书风：巨型步骤编号', marker: 'ind-tag' },
  ]
  const kinds = ['cover', 'steps', 'list', 'grid', 'compare', 'metrics', 'quote', 'end']
  for (const { prompt, marker } of cases) {
    const byKind = {}
    for (const kind of kinds) {
      const html = synthesizeCardHtml({
        kind,
        badge: '实测 01',
        heading: '测试标题',
        accent: '20 → 14 秒',
        lines: ['第一项：说明一', '第二项：说明二', '第三项：说明三'],
        callout: '底部结语',
        tags: ['实测'],
      }, { index: 1, total: 8, designPrompt: prompt })
      assert.ok(html.includes(marker), `${prompt} (${kind}) 兜底应包含 ${marker}`)
      assert.doesNotMatch(html, /CORE WORKFLOW/, `${prompt} (${kind}) 不应退回通用打底模板`)
      byKind[kind] = html
    }
    // 确保不同卡型在重排时保留独立版式结构，不会全部压成同一种列表
    assert.notEqual(byKind.compare, byKind.list, `${prompt} compare 与 list 应有独立版式`)
    assert.notEqual(byKind.metrics, byKind.list, `${prompt} metrics 与 list 应有独立版式`)
    assert.notEqual(byKind.quote, byKind.list, `${prompt} quote 与 list 应有独立版式`)
    assert.notEqual(byKind.grid, byKind.list, `${prompt} grid 与 list 应有独立版式`)
  }

  // 自由发挥（designPrompt 为空）但 artDirection 命中内置风格时，同样走风格化兜底并保留图片裁切参数
  const fromArtDir = synthesizeCardHtml({
    kind: 'list',
    heading: '自由发挥手账',
    lines: ['要点一：内容'],
    imageUrl: 'https://example.com/shot.png',
    imageFraming: { fit: 'cover', posX: 30, posY: 70, zoom: 135, panX: 12, panY: -8 },
  }, {
    index: 1,
    total: 6,
    designPrompt: '',
    artDirection: { genre: '红笔手账备课本', visualLanguage: '横线笔记线条与微倾便签' },
  })
  assert.ok(fromArtDir.includes('nb-paper'))
  assert.ok(fromArtDir.includes('data-img-zoom="135"'))
})

test('工程报告与编辑部画报在全部卡型保留独立版式、配图和原文', () => {
  for (const [designPrompt, marker] of [['工程实测报告风', 'tc-report'], ['杂志画报风', 'ed-feature']]) {
    for (const kind of XHS_CARD_KINDS) {
      const html = synthesizeCardHtml({
        kind, heading: '长标题测试：我们如何从零开始自动整理一整年的读者来信',
        lines: ['输入 | A & B', '输出 | <原文>'], imageUrl: 'https://example.com/photo.jpg',
      }, { designPrompt, index: 1, total: 8, author: '作者', artDirection: { genre: '纽约客专栏' } })
      assert.ok(html.includes(marker))
      assert.match(html, /02 \/ 08/)
      assert.match(html, /is-dense/)
      assert.match(html, /data-xhs-slot="image"/)
      assert.match(html, /A &amp; B/)
      assert.match(html, /&lt;原文&gt;/)
      assert.match(html, /作者/)
      assert.equal(html.includes('spread-pairs'), ['compare', 'metrics', 'grid'].includes(kind))
      assert.equal(html.includes('tc-term-bar'), marker === 'tc-report' && !html.includes('spread-pairs'))
    }
  }
})

test('备用数据页不使用与原文无关的固定百分比', () => {
  for (const designPrompt of ['瑞士大字报', '工业工具说明书', 'Monocle', '纽约客']) {
    const html = synthesizeCardHtml({ kind: 'metrics', lines: ['延迟 | 15ms'] }, { designPrompt })
    assert.match(html, /15ms/)
    assert.doesNotMatch(html, /width:88%/)
  }
})

test('大字报、日系杂志与工业手册的 24 种组合保留原文、图像裁切与各自的版面结构', () => {
  const layouts = { swiss: 'sw-poster', monocle: 'mo-journal', manual: 'ind-manual' }
  for (const [id, marker] of Object.entries(layouts)) {
    const kit = XHS_STYLE_KITS.find(item => item.id === id)
    assert.ok(kit.guidance.includes(marker))
    for (const kind of XHS_CARD_KINDS) {
      const html = synthesizeCardHtml({
        kind, heading: '如何把一整年的创作手记整理成一本可以翻阅的小册子',
        badge: '编辑 & 观察', accent: '24 篇', callout: '<保存原稿>',
        lines: ['耗时 | 13ms', '开始：10:30', '来源 | https://example.com', '记录 | 第四项', '补充 | 第五项'],
        imageUrl: 'https://example.com/figure.jpg', imageFraming: { zoom: 135, posX: 30 },
      }, { designPrompt: kit.name, artDirection: { genre: '纽约客专栏' }, author: '小钥', index: 2, total: 8 })
      for (const token of [marker, 'is-dense', '编辑 &amp; 观察', '24 篇', '&lt;保存原稿&gt;', '10:30', '第五项', '小钥', 'data-img-zoom="135"', 'data-img-pos-x="30"']) {
        assert.ok(html.includes(token), `${id} ${kind}: ${token}`)
      }
      assert.equal(html.includes('spread-value'), kind === 'metrics')
      assert.equal(html.includes('mo-letter-end'), id === 'monocle' && kind === 'end')
      assert.equal(html.includes('sw-anchor'), id === 'swiss' && kind !== 'quote')
      assert.equal(html.includes('ind-frame'), id === 'manual')
      assert.equal(html.match(/data-xhs-slot="image"/g)?.length, 1)
    }
  }
})

test('第二批无图引语不重复标题、不补假指标或空图框', () => {
  for (const designPrompt of ['瑞士大字报', '工业工具说明书', 'Monocle']) {
    const html = synthesizeCardHtml({ kind: 'quote', heading: '留白', accent: '留白', callout: '留白' }, { designPrompt })
    assert.equal(html.match(/留白/g)?.length, 1)
    assert.doesNotMatch(html, /spread-image|spread-rows|实测表现稳定|SPEC 01/)
  }
})

test('Monocle 长对比改用上下排，短对比保留双栏，长题和正文不再嵌套分栏', () => {
  const render = lines => synthesizeCardHtml({ kind: 'compare', heading: '对比', lines }, { designPrompt: 'Monocle' })
  const short = render(['之前 | 手动提交', '之后 | 自动处理'])
  assert.match(short, /spread-pairs/)
  assert.doesNotMatch(short, /mo-split/)
  const long = render(['一段超过八个字的参数名称 | 这是比较长的解释文字，需要保留足够的阅读宽度，避免每行只能放几个汉字。', '之后 | 自动处理'])
  assert.match(long, /mo-stacked/)
  assert.doesNotMatch(long, /spread-pairs|mo-split/)
})

test('第三批封面保留配图、裁切与栏目，黑胶实测保留原值，长报稿不强制分栏', () => {
  const card = { kind: 'cover', heading: '我实测了 3 个工作流', lines: ['耗时 | 12 秒', '成功率 | 81%'], badge: '现场记录',
    imageUrl: 'https://example.com/photo.jpg', imageFraming: { zoom: 130 } }
  for (const [designPrompt, marker] of [['黑胶唱片', 'vn-record'], ['红笔手账备课本', 'nb-highlight'], ['纽约客', 'ny-cols']]) {
    const html = synthesizeCardHtml(card, { designPrompt, total: 8 })
    assert.ok(html.includes(marker))
    assert.equal(html.match(/现场记录/g)?.length, 1)
    assert.equal(html.match(/01 \/ 08/g)?.length, 1)
    assert.match(html, /data-img-zoom="130"/)
  }
  const metrics = synthesizeCardHtml({ ...card, kind: 'metrics' }, { designPrompt: '黑胶唱片' })
  assert.match(metrics, /81%/)
  assert.match(metrics, /12 秒/)
  assert.doesNotMatch(metrics, /vn-bar-fill|width:92%/)
  const long = synthesizeCardHtml({ ...card, lines: ['长文'.repeat(30), '短句'] }, { designPrompt: '纽约客' })
  assert.match(long, /ny-stories/)
  assert.doesNotMatch(long, /ny-cols/)
})

test('第三批对比按内容宽度换栏，保留六条内容、时间、链接和原图', () => {
  for (const designPrompt of ['纽约客', '红笔手账备课本', '黑胶唱片']) {
    const render = lines => synthesizeCardHtml({
      kind: 'compare', heading: '实测', lines, imageUrl: 'https://example.com/shot.jpg',
    }, { designPrompt })
    const lines = ['开始：10:30', '来源 | https://example.com', '三', '四', '五', '第六项']
    const short = render(lines)
    assert.match(short, /duo-pairs|ny-cols/)
    for (const html of [short, render([...lines.slice(0, 5), '第六项' + '长正文'.repeat(9)])]) {
      for (const token of ['10:30', 'https://example.com', '第六项', 'data-xhs-slot="image"']) assert.ok(html.includes(token))
    }
    assert.doesNotMatch(render(['短句', '长正文'.repeat(10)]), /duo-pairs|ny-cols/)
  }
})

test('第三批八种卡型均保留配图一次，清单和尾页保留第五条', () => {
  for (const designPrompt of ['纽约客', '红笔手账备课本', '黑胶唱片']) {
    for (const kind of XHS_CARD_KINDS) {
      const html = synthesizeCardHtml({ kind, heading: '样张', imageUrl: 'https://example.com/a.jpg',
        lines: ['一', '二', '三', '四', '第五条'] }, { designPrompt })
      assert.equal(html.match(/data-xhs-slot="image"/g)?.length, 1, designPrompt + kind)
      if (['list', 'end'].includes(kind)) assert.match(html, /第五条/)
    }
  }
})

test('山岳封面参考与兜底共用山景，短标题放大，混排标题不拆产品名', async () => {
  const { alpineLayouts } = await import('../src/xhs-alpine-layouts.js')
  const render = heading => synthesizeCardHtml({ kind: 'cover', heading, accent: '开始实测', lines: ['开始实测'] }, { designPrompt: '瑞士山岳海报' })
  const short = render('雪山随笔')
  assert.match(short, /class="t1" style="font-size:108px"/)
  assert.equal(short.match(/开始实测/g)?.length, 1)
  assert.ok(short.includes(alpineLayouts.cover.html.match(/<svg[\s\S]*?<\/svg>/)[0]))
  const long = render('我把 ChatGPT 交给了编辑部')
  assert.match(long, /ChatGPT/)
  assert.match(long, /class="t2"/)
  assert.match(render('实测 Claude-4.5 的能力'), /Claude-4\.5/)
})

test('山岳尾页保留第五条清单，无清单时不虚构内容', () => {
  const end = lines => synthesizeCardHtml({ kind: 'end', heading: '写在最后', lines }, { designPrompt: '瑞士山岳海报' })
  assert.match(end(['甲', '乙', '丙', '丁', '最后一个要点']), /05<\/div><div class="p7-txt">最后一个要点/)
  assert.doesNotMatch(end([]), /p7-list|把经验沉淀下来/)
})

test('旧版整页 SVG 丢失文字标签时，保留山水并从可编辑字段恢复尾页', () => {
  const card = {
    kind: 'end', heading: '旧页面，翻新', lines: ['试一次', 'a-b', '<script>'],
    callout: '你会选哪页？', tags: ['分享'],
    html: '<div><svg viewBox="0 0 1080 1440"><path d="M0 0"/><g>失去坐标的文字</g></svg></div>',
  }
  const html = ensureCardHtml(card, { index: 7, total: 8 })
  assert.match(html, /<path d="M0 0"/)
  assert.match(html, /旧页面，<br>翻新/)
  assert.match(html, /08 \/ 08/)
  assert.match(html, /<strong>a-b<\/strong>/)
  assert.match(html, /你会选哪页？/)
  assert.doesNotMatch(html, /失去坐标|<script>/)
  assert.match(html, /&lt;script&gt;/)
  const valid = '<svg><text x="12" y="22">完整画面</text></svg>'
  assert.equal(ensureCardHtml({ ...card, html: valid }), valid)
})

test('数字长卷八种页型保留原文与截图，标题正文独立于山水图层', () => {
  const designPrompt = '青绿山水 · 数字长卷'
  assert.equal(resolveXhsStyleKit(designPrompt).id, 'shanshui')
  assert.equal(resolveXhsStyleKit('以现代东方视觉设计大师的标准，绘制数字山水长卷'), null)
  const scenes = new Set()
  for (const [index, kind] of XHS_CARD_KINDS.entries()) {
    const card = { kind, heading: '一江春水', lines: ['不丢这句', '提升12倍', '末行<图>'], callout: '你呢？' }
    const html = synthesizeCardHtml(card, { designPrompt, index, total: 8 })
    const art = html.match(/<svg[\s\S]*?<\/svg>/)[0]
    scenes.add(art.match(/<path d="M0 [^"]+V297H0Z/)[0])
    assert.doesNotMatch(art, /<text|春水|末行/)
    assert.match(html, /一江春水/)
    assert.match(html, /不丢这句/)
    assert.match(html, /末行&lt;图&gt;/)
    assert.match(html, /你呢？/)
    assert.ok(html.includes('ss-' + kind))
    assert.ok(html.includes('0' + (index + 1) + ' / 08'))
    if (kind === 'metrics') assert.match(html, /<b>12倍<\/b>/)
    const photo = synthesizeCardHtml({ ...card, imageUrl: 'https://example.org/p.png' }, { designPrompt })
    assert.match(photo, /data-xhs-slot="image"/)
    assert.match(photo, /data-img-fit="contain"/)
  }
  assert.equal(scenes.size, 8)
})

test('归舟尾页把提问升为标题，以山水分开观点和安装附注，尊重旧稿编辑', async () => {
  const { shanshuiHtml } = await import('../src/xhs-shanshui.js')
  const opts = { designPrompt:'青绿山水 · 数字长卷', index:7, total:8, author:'' }
  const card = {
    kind:'end', heading:'归舟，留一问', badge:'归舟 · 留一问', accent:'把老页面，慢慢磨成顺手的产品',
    lines:['把凑合用的小工具，一点点磨成真正顺手的产品', '如果你正好在用 DeepSeek Harness',
      '添加插件填 dsh-xiaoyue-write-flow 就能装', '你最想先翻新哪个老页面？'],
    callout:'折腾愉快～',
  }
  const html = synthesizeCardHtml(card, opts)
  assert.match(html, /<h1>你最想先翻新哪个老页面<span>？<\/span><\/h1>/)
  assert.doesNotMatch(html, /慢慢磨成/)
  assert.match(html, /真正顺手的产品[\s\S]*<svg[\s\S]*<\/svg>[\s\S]*DeepSeek Harness[\s\S]*<b>dsh-xiaoyue-write-flow<\/b>/)
  const old = sanitizeXhsCardHtml(shanshuiHtml(card, { ...opts, legacyEnd:true }, String, ''))
  assert.equal(ensureCardHtml({ ...card, html:old }, opts), html)
  const edited = old.replace('折腾愉快', '手改落款')
  assert.equal(ensureCardHtml({ ...card, html:edited }, opts), edited)
  assert.equal(ensureCardHtml({ ...card, pageCss:'p{color:red}', html:old }, opts), old)
  assert.match(synthesizeCardHtml({ ...card, accent:'把 3 个页面磨成顺手的产品' }, opts), /3 个页面/)
  assert.match(synthesizeCardHtml({ ...card, lines:['首段', '附注<图>'] }, opts), /<h1>归舟，留一问<\/h1>[\s\S]*附注&lt;图&gt;/)
})

test('显式模式优先于提示词关键词，个人模板绝不误入内置山水/手账分支，且双强调色与墨色变量完整映射', () => {
  assert.equal(resolveMode({ mode: 'personal', designPrompt: '青绿山水' }), 'personal')
  assert.equal(resolveMode({ mode: 'auto', designPrompt: '手账' }), 'auto')
  assert.equal(resolveMode({ designPrompt: '青绿山水' }), 'kit')
  assert.equal(resolveMode({ templateSnapshot: { id: 'xpt_8f43ab12', name: '青绿山水 · 横卷', revision: 2, spec: {} }, designPrompt: '瑞士山岳海报' }), 'personal')

  assert.throws(() => validateXhsModeSelection({ mode: 'personal', templateId: 'shanshui' }), /ID|个人模板/)
  assert.throws(() => validateXhsModeSelection({ mode: 'kit', styleId: 'xpt_8f43ab12' }), /内置|风格/)
  assert.equal(validateXhsModeSelection({ mode: 'personal', templateId: 'xpt_8f43ab12' }).mode, 'personal')

  const shanshuiPrompt = XHS_STYLE_KITS.find(k => k.id === 'shanshui')
    ? '青绿山水 · 数字长卷。以现代东方山水串联全篇，温白纸面、松烟宋体标题、层叠青山、一轮朱日、一叶小舟。封面开卷，内页沿江行进，末页归舟。标题凝练，正文简洁，重点突出真实数据与行动建议。截图放在内页，尾页留一句自然的提问。'
    : '青绿山水 · 数字长卷'
  assert.equal(resolveXhsStyleKit('青绿山水 · 数字长卷', { genre: '红笔手账备课本' }, { mode: 'personal' }), null)
  assert.equal(isStandardShanshui(shanshuiPrompt, 0, { mode: 'personal' }), false)

  const personalSpec = {
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
    tweaks: {
      preset: 'emerald',
      cardBg: '#FFFDF9',
      radius: 4,
      font: 'serif',
      decor: 'none',
      decorScope: 'cover',
      endMood: 'light',
    },
  }
  const projected = resolveStyleDefaultTweaks('青绿山水', null, {
    mode: 'personal',
    templateSnapshot: { id: 'xpt_8f43ab12', name: '青绿山水 · 横卷', revision: 2, spec: personalSpec },
  })
  assert.equal(projected.surface, '#F6FAF8')
  assert.equal(projected.ink, '#10231F')
  assert.equal(projected.accent, '#127C64')
  assert.equal(projected.accent2, '#C84B36')
  assert.equal(projected.cardBg, '#FFFDF9')
  assert.equal(projected.preset, 'emerald')
  assert.equal(projected.radius, 4)
  assert.equal(projected.font, 'serif')
  assert.equal(projected.decor, 'none')
  assert.equal(projected.decorScope, 'cover')
  assert.equal(projected.endMood, 'light')

  const themeVars = resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: projected })
  assert.equal(themeVars['--xhs-bg'], '#F6FAF8')
  assert.equal(themeVars['--xhs-ink'], '#10231F')
  assert.equal(themeVars['--xhs-accent'], '#127C64')
  assert.equal(themeVars['--xhs-accent-2'], '#C84B36')
  assert.equal(themeVars['--xhs-card'], '#FFFDF9')

  const switched = applyXhsPresetSwitch({ ...projected, scale: 1.08, density: 0.92 }, 'editorial')
  assert.equal(switched.preset, 'editorial')
  assert.equal(switched.accent, '')
  assert.equal(switched.accent2, '')
  assert.equal(switched.surface, '')
  assert.equal(switched.cardBg, '')
  assert.equal(switched.ink, '')
  assert.equal(switched.radius, 4)
  assert.equal(switched.font, 'serif')
  assert.equal(switched.decor, 'none')
  assert.equal(switched.decorScope, 'cover')
  assert.equal(switched.scale, 1.08)
  assert.equal(switched.density, 0.92)
  assert.equal(switched.endMood, 'light')

  const endCard = { kind: 'end', heading: '留一问', lines: ['哪条笔记值得再读？'], html: '<main class="cd-main"><h1>留一问</h1><p>哪条笔记值得再读？</p></main>' }
  const cls = resolveArtboardClassName(endCard, {
    mode: 'personal',
    designPrompt: '青绿山水 · 数字长卷',
    tweaks: projected,
  })
  assert.equal(cls, 'xhs-artboard is-free is-free-letter')

  const fallbackHtml = synthesizeCardHtml(
    { kind: 'steps', heading: '三步复读', lines: ['摘录：记原话', '归类：按问题', '复读：挑一条'] },
    { mode: 'personal', designPrompt: '青绿山水 · 数字长卷', artDirection: { genre: '红笔手账备课本' } },
  )
  assert.doesNotMatch(fallbackHtml, /\bss-page\b|\bnb-paper\b|\bap-layout\b/)

  const meta = resolveXhsRunStyleMeta({
    mode: 'personal',
    designPrompt: '青绿山水',
    templateSnapshot: { id: 'xpt_8f43ab12', name: '青绿山水 · 横卷', revision: 2, spec: personalSpec },
  })
  assert.equal(meta.styleId, 'xpt_8f43ab12')
  assert.match(meta.styleLabel, /青绿山水 · 横卷/)

  // 显式 auto 即使 designPrompt 为空且 artDirection 命中内置手账词，也必须跳过全部内置 Kit 匹配与专用合成
  const autoNotebookArtDir = { genre: '红笔手账备课本', visualLanguage: '横线笔记线条与微倾便签' }
  assert.equal(resolveXhsStyleKit('', autoNotebookArtDir, { mode: 'auto' }), null)
  assert.equal(resolveStyleDefaultTweaks('', autoNotebookArtDir, { mode: 'auto' }), null)
  const explicitAutoHtml = synthesizeCardHtml(
    { kind: 'list', heading: '自由发挥空提示词', lines: ['第一项：说明', '第二项：说明'] },
    { mode: 'auto', designPrompt: '', artDirection: autoNotebookArtDir, index: 1, total: 5 },
  )
  assert.doesNotMatch(explicitAutoHtml, /\bnb-paper\b|\bss-page\b|\bap-layout\b|\bvn-sleeve\b|\bny-masthead\b/)
})

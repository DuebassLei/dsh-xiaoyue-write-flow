import { BALANCE_SCRIPT_SRC as BALANCE_SRC } from '../src/xhs-balance-script.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  XHS_ARTBOARD_CSS,
  resolveXhsThemeVars,
  themeVarsToCssText,
} from '../client/xhs-card-html.js'
import { createArticle } from '../src/article.js'
import { generateDerivative } from '../src/derive.js'
import { Store } from '../src/store.js'
import { buildXhsDeckPreviewHtml } from '../src/xhs-cli-export.js'
import * as styleKits from '../src/xhs-style-kits.js'

const {
  XHS_DESIGN_STYLE_OPTIONS,
  XHS_STYLE_KITS,
  resolveXhsStyleKit,
} = styleKits

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

test('Part 1 隔离：对比度守卫不涂黑大号水印与深色渐变白字，且不给纵向主区强加水平居中', { skip: !CHROME_BIN }, () => {
  const vars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: { preset: 'editorial' } }))
  const monocleHtml = `
    <div class="cd-header"><div class="mo-issue-bar"><span>MONOCLE ISSUE</span><span>02 / 08</span></div></div>
    <div class="cd-main">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;position:relative">
        <h1 class="cd-title">这次我跑了什么</h1>
        <span id="wm-mo" class="mo-giant-num">02</span>
        <span id="wm-custom" style="font-size:120px;font-weight:900;color:#EAE4DC;line-height:1">2.0</span>
      </div>
      <div class="mo-hairline-item"><p>第一项开放式留白内容</p></div>
      <div style="background:linear-gradient(135deg,#141210,#2B2520);padding:22px;border-radius:12px">
        <p id="grad-white" style="color:#FFFFFF;font-size:24px">深色渐变横幅上的白色结论文字</p>
      </div>
    </div>
    <div class="cd-footer"><span>FIELD NOTES</span><span>02 / 08</span></div>
  `
  const vinylHtml = `
    <div class="vn-wm">01</div>
    <div class="cd-main">
      <span class="vn-sticker">SIDE A · TRACK 01</span>
      <h1 class="cd-title-xl">黑胶封面自绘版式</h1>
      <p style="font-size:13px;color:var(--xhs-ink3)">33 RPM STEREO · MICRO LABEL ARCHIVE EDITION</p>
    </div>
  `
  const nestedNotebookHtml = `
    <div class="nb-paper" style="display:flex;flex-direction:column;flex:1;min-height:0;padding-top:32px;padding-bottom:24px">
      <div class="cd-header"><span class="nb-stamp">实测手账</span><h2 class="cd-title">嵌套容器溢出自动缩放</h2></div>
      <div class="cd-main" style="gap:28px">
        ${Array.from({ length: 8 }, (_, i) => `<div class="nb-tape-note" style="padding:26px 24px"><strong style="font-size:30px">第 ${i + 1} 条手账批注</strong><p style="font-size:24px">在包裹了 .nb-paper 外层容器时，内部 .cd-main 依然应自动微缩防溢出，而不是跳过缩放触发回退。</p></div>`).join('')}
      </div>
      <div class="cd-footer"><span>手账页脚</span><span>03 / 07</span></div>
    </div>
  `
  const brokenAlpineEnd = `
    <div class="ap-layout p7-wrap" style="padding-bottom:0">
      <div class="p7-mountain" style="height:480px"><svg viewBox="0 0 1080 480"><rect width="1080" height="480" fill="var(--alpine-blue)"/></svg></div>
      <div class="cd-main p7-main" style="min-height:1100px"><h1 class="p7-title">压山越界尾页</h1></div>
      <div class="cd-footer p7-foot" style="position:absolute;bottom:20px;left:64px;right:64px"><b>压进山里的 CTA</b></div>
    </div>
  `

  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box} body{margin:0} .sec{width:1080px;height:1440px;position:relative}
    ${XHS_ARTBOARD_CSS}
  </style></head><body>
    <section class="sec" id="s-mo"><style class="bal"></style><div class="xhs-artboard" style="${vars}">${monocleHtml}</div></section>
    <section class="sec" id="s-vn"><style class="bal"></style><div class="xhs-artboard" style="${vars}">${vinylHtml}</div></section>
    <section class="sec" id="s-nb"><style class="bal"></style><div class="xhs-artboard" style="${vars}">${nestedNotebookHtml}</div></section>
    <section class="sec" id="s-ap"><style class="bal"></style><div class="xhs-artboard" style="${vars}">${brokenAlpineEnd}</div></section>
    <pre id="out"></pre>
    <script>
      ${BALANCE_SRC}
      window.addEventListener('load', () => {
        const run = id => {
          const sec = document.getElementById(id)
          const ab = sec.querySelector('.xhs-artboard')
          const bal = sec.querySelector('.bal')
          const report = balanceXhsArtboard(ab, bal)
          return { sec, ab, bal, report }
        }
        const mo = run('s-mo')
        const vn = run('s-vn')
        const nb = run('s-nb')
        const ap = run('s-ap')
        const moMain = mo.ab.querySelector('.cd-main')
        document.getElementById('out').textContent = JSON.stringify({
          wmMoColor: getComputedStyle(document.getElementById('wm-mo')).color,
          wmCustomColor: getComputedStyle(document.getElementById('wm-custom')).color,
          gradWhiteColor: getComputedStyle(document.getElementById('grad-white')).color,
          moMainAlignItems: getComputedStyle(moMain).alignItems,
          vnReport: vn.report,
          nbReport: nb.report,
          nbMainZoom: getComputedStyle(nb.ab.querySelector('.cd-main')).zoom,
          apReport: ap.report,
        })
      })
    </script>
  </body></html>`

  const tmpFile = path.join(os.tmpdir(), `xhs-style-isolation-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, doc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=1500', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)
    assert.ok(match, 'Headless Chrome 应输出诊断 JSON')
    const res = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

    // 1. 浅色大号水印严禁被刷成 #141824 (rgb(20, 24, 36))
    assert.notEqual(res.wmMoColor, 'rgb(20, 24, 36)', '.mo-giant-num 大页码水印不应被对比度守卫刷成深黑')
    assert.notEqual(res.wmCustomColor, 'rgb(20, 24, 36)', '自定义大字号水印不应被对比度守卫刷成深黑')
    // 2. 深色渐变背景上的白字必须保持纯白，不能因 backgroundColor 透明被误刷成深黑
    assert.equal(res.gradWhiteColor, 'rgb(255, 255, 255)', '深色渐变块内的白字不应被刷成深黑')
    // 3. 纵向主区不应被强塞 align-items: center 破坏左对齐阅读流
    assert.notEqual(res.moMainAlignItems, 'center', '.cd-main 不应被强加 align-items: center')
    // 4. 非山岳风格（如含出血水印/13px 微标的黑胶页、手账页）绝不触发 shouldFallback 静默抹除
    assert.equal(res.vnReport.shouldFallback, false, '非山岳风格出现出血水印或微字号时不应触发整卡兜底替换')
    assert.equal(res.nbReport.shouldFallback, false, '手账风格不应触发整卡兜底替换')
    assert.ok( parseFloat(res.nbMainZoom) < 1, `包裹在 .nb-paper 内的嵌套 .cd-main 溢出时应自动缩放，实际 zoom=${res.nbMainZoom}`)
    // 5. 山岳风格坏尾页仍保持 shouldFallback === true 以回退受控山岳模板
    assert.equal(res.apReport.ok, false)
    assert.equal(res.apReport.shouldFallback, true, '山岳风格越界尾页仍应触发受控模板回退')
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('Part 1 预览与导出：非山岳风格自定义 HTML 不会被 preview/export 脚本静默替换成通用兜底模板', { skip: !CHROME_BIN }, () => {
  const previewHtml = buildXhsDeckPreviewHtml({
    title: '非山岳防误伤测试',
    deckStyle: 'editorial',
    designPrompt: '像《Monocle》或《知日》编辑部专题：大面积暖纸留白',
    cards: [
      {
        kind: 'cover',
        heading: '写不好提示词也能剪视频',
        lines: ['跑通三个 Skill'],
        html: '<div class="vn-wm">01</div><div class="cd-main"><h1 class="cd-title">Monocle 专属自绘封面</h1><p style="font-size:13px">ISSUE 01 · ARCHIVE EDITION</p></div>',
      },
    ],
  })
  const srcdocMatch = previewHtml.match(/srcdoc="([^"]+)"/)
  assert.ok(srcdocMatch, 'preview.html 应包含单卡 srcdoc')
  const cardDoc = srcdocMatch[1]
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

  const tmpFile = path.join(os.tmpdir(), `xhs-preview-keep-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, cardDoc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=1000', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    const renderedArtboard = dom.split('<script>')[0]
    assert.match(renderedArtboard, /Monocle 专属自绘封面/, '真实浏览器运行后应保留 AI 精绘封面，不被替换为兜底模板')
    assert.doesNotMatch(renderedArtboard, /左滑看实测/, '非山岳风格不应回退到 synthesizeCoverHtml 兜底文案')
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('Part 2 风格辨识度：10 套预设风格全部具备独立 Style Kit、不串味匹配，且拥有差异化默认纸张与主色', () => {
  const nonAutoStyles = XHS_DESIGN_STYLE_OPTIONS.filter(item => item.id !== 'auto')
  assert.equal(nonAutoStyles.length, 10)
  assert.equal(XHS_STYLE_KITS.length, 10)

  // 1. 每套预设风格精准命中自己的 Style Kit，即使 artDirection 出现“专栏/特稿”也绝不串味到 newyorker
  for (const style of nonAutoStyles) {
    const kit = resolveXhsStyleKit(style.designPrompt, {
      genre: '编辑部深度特稿专栏',
      visualLanguage: '专栏特稿叙事排版',
    })
    assert.equal(kit?.id, style.id, `风格 ${style.id} 不应被 artDirection 串味匹配为 ${kit?.id}`)
  }

  // auto 模式下普通“编辑部专栏特稿”也不应误触发纽约客报纸刊头
  assert.equal(resolveXhsStyleKit('', { genre: '编辑部深度特稿专栏' }), null)

  // 2. 10 套风格的默认配色（纸张底色 --xhs-bg + 强调色 --xhs-accent）不再挤在同一个 #2563EB 科技蓝
  const colorPairs = new Set()
  for (const style of nonAutoStyles) {
    const tweaks = styleKits.resolveStyleDefaultTweaks?.(style.designPrompt)
    assert.ok(tweaks, `风格 ${style.id} 应提供专属默认 tweaks`)
    const vars = resolveXhsThemeVars({ deckStyle: 'tech', tweaks })
    colorPairs.add(`${vars['--xhs-bg']}|${vars['--xhs-accent']}`)
  }
  assert.ok(colorPairs.size >= 8, `10 套风格默认应具备至少 8 组互不相同的纸面+主色组合，实际仅 ${colorPairs.size} 组`)

  // 3. 新增工程实测 (.tc-*) 与编辑部画报 (.ed-*) 原语就绪，手账 (.nb-paper) 保留暖纸底色，截图默认不强制 cover 裁边
  for (const cls of ['.tc-term', '.tc-kpi-grid', '.tc-meter', '.ed-serif-hero', '.ed-asym', '.ed-dropquote', '.ind-frame']) {
    assert.ok(XHS_ARTBOARD_CSS.includes(cls), `XHS_ARTBOARD_CSS 应内置 ${cls}`)
  }
  const nbPaperMatches = XHS_ARTBOARD_CSS.match(/\.nb-paper\s*\{/g) || []
  assert.equal(nbPaperMatches.length, 1, '.nb-paper 不应存在后段同名覆盖定义')
  assert.match(XHS_ARTBOARD_CSS, /\.cd-shot-img\s*\{[^}]*object-fit:\s*contain/s, '.cd-shot-img 默认应使用 contain 防止横版封面左右截断文字')
})

test('Part 2 提示词与生成落盘：Stage 2 按风格定制排版纪律，不再向手账/工业/工程报告强塞杂志细线与竖排侧栏', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-xhs-style-diff-'))
  try {
    const store = new Store(tmpDir)
    const article = createArticle({
      markdown: [
        '# 剪辑提示词写不好，我把活交给了视频 Agent',
        '第一段实测复盘正文，记录了用 AI 广告、口播剪辑、复刻爆款三个 Skill 完成视频剪辑的真实耗时与积分。',
        '第二段补充说明：不会写提示词也能把八成体力活交给工具，自己保留最后两成审美拍板。',
      ].join('\n\n'),
    })
    await store.update(s => {
      s.articles.push(article)
      s.currentId = article.id
    })
    const blockId = article.blocks[0].id

    const capturedSystems = new Map()
    for (const styleId of ['notebook', 'manual', 'tech', 'newyorker', 'shanshui']) {
      const option = XHS_DESIGN_STYLE_OPTIONS.find(item => item.id === styleId)
      const stage1 = `<xhs-meta>${JSON.stringify({
        deckStyle: 'tech',
        tweaks: { preset: 'tech' },
        artDirection: { genre: '工具实测专栏特稿', visualLanguage: '清晰层级', rhythm: '起承转合', endMood: 'light' },
        title: '剪辑提示词交给视频Agent',
        body: '这是一段符合字数要求的小红书笔记正文，详细拆解三个视频剪辑工作流的使用体验与真实实测结果，方便不会写提示词的朋友直接参考复用。'.repeat(2),
        tags: ['AI剪辑', '视频Agent', '实测'],
        cards: [
          { kind: 'cover', layoutArchetype: 'hero', heading: '剪辑交给Agent', lines: ['三个Skill实测'], source: [blockId] },
          { kind: 'steps', layoutArchetype: 'flow', heading: '三步出片', lines: ['上传素材', '自动成片', '微调字幕'], source: [blockId] },
          { kind: 'metrics', layoutArchetype: 'kpi', heading: '耗时对比', lines: ['5分钟出片', '零重写提示词'], source: [blockId] },
          { kind: 'list', layoutArchetype: 'points', heading: '新能力盘点', lines: ['记住资产', '导出剪映'], source: [blockId] },
          { kind: 'end', layoutArchetype: 'end', heading: '今晚试试', lines: ['收藏备用'], source: [] },
        ],
      })}</xhs-meta>`

      const llm = {
        prepareCall() {
          return {
            config: {},
            async *stream({ system, messages }) {
              const task = messages[0].source?.task
              if (task === 'derive-xhs') {
                yield { type: 'text-delta', text: stage1 }
              } else {
                capturedSystems.set(styleId, system)
                const user = JSON.parse(messages[0].content[0].text)
                const page = user.targetCards?.[0]?.page || user.page || 1
                yield { type: 'text-delta', text: `<xhs-card page="${page}"><div class="p-${styleId}-${page}"><h2>第${page}页</h2></div></xhs-card>` }
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      }
      const services = {
        llm,
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      }
      const ctx = { get: name => services[name] ?? null }
      const rec = await generateDerivative(ctx, store, {
        id: article.id,
        platform: 'xhs',
        designPrompt: option.designPrompt,
        confirmOverwrite: true,
      })

      // 即使 Stage 1 惯性输出了 tweaks.preset = "tech"，生成结果仍应带上该风格的标志性默认纸面与主色
      if (styleId === 'shanshui') {
        assert.equal(capturedSystems.has(styleId), false)
        assert.equal(rec.payload.tweaks.preset, 'emerald')
        for (const card of rec.payload.cards) assert.ok(card.html.includes('ss-' + card.kind))
        assert.match(buildXhsDeckPreviewHtml(rec.payload), /ss-art/)
      }
      if (styleId === 'newyorker') {
        assert.notEqual(rec.payload.tweaks?.accent, '#2563EB')
        assert.ok(rec.payload.tweaks?.surface, '纽约客风格应带上暖报刊纸底色')
      }
      if (styleId === 'notebook') {
        assert.equal(rec.payload.tweaks?.accent, '#C83E31', '红笔手账风格默认主色应为红笔色')
      }
    }

    // 手账、工业说明书、工程实测报告的 Stage 2 提示词不应再被强塞“开放式杂志排版”与“writing-mode: vertical-rl”
    for (const styleId of ['notebook', 'manual', 'tech']) {
      const sys = capturedSystems.get(styleId) || ''
      assert.doesNotMatch(sys, /优先采用开放式杂志排版/, `${styleId} 不应被强制要求采用开放式杂志排版`)
      assert.doesNotMatch(sys, /writing-mode:\s*vertical-rl/, `${styleId} 不应被诱导添加杂志竖排侧栏`)
    }
    assert.match(capturedSystems.get('tech') || '', /\.tc-term/, '工程实测报告应注入 .tc-term 终端原语指导')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('手账风专项定制：整页活页纸撑满画布消灭底部留白、配套康奈尔/胶带相框原语齐全，且对其他风格零影响', { skip: !CHROME_BIN }, () => {
  // 1. 新手账原语与提示词约束检查
  for (const cls of ['.nb-head-row', '.nb-washi', '.nb-photo', '.nb-cornell', '.nb-summary-box', '.nb-index-grid', '.nb-tear-cta']) {
    assert.ok(XHS_ARTBOARD_CSS.includes(cls), `XHS_ARTBOARD_CSS 应提供协调手账原语 ${cls}`)
  }
  const nbKit = resolveXhsStyleKit('手账备课本风：笔记线条质感、圈画重点批注、微倾提醒便签与步骤清单')
  assert.equal(nbKit?.id, 'notebook')
  assert.match(nbKit?.guidance || '', /nb-cornell/, '手账指导应包含康奈尔分栏结构以充实金句/痛点页')
  assert.match(nbKit?.guidance || '', /nb-summary-box/, '手账指导应包含底部方格总结框消灭下半页空洞')
  assert.match(nbKit?.guidance || '', /nb-photo/, '手账指导应包含胶带相片框原语')

  // 2. 真实浏览器几何校验：.nb-paper 撑满整张卡片且短内容金句页不再堆积在上半截，同时普通非手账卡片内边距丝毫不变
  const nbTweaks = styleKits.resolveStyleDefaultTweaks(nbKit.name + ' 手账备课本风')
  const nbVars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: nbTweaks }))
  const otherVars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: { preset: 'editorial' } }))

  const sparseNotebookQuoteHtml = `
    <div class="nb-paper">
      <div class="cd-header">
        <div class="nb-head-row"><span>LESSON NOTE · 痛点复盘</span><span>NO. 02 / 07</span></div>
        <span class="nb-washi">先说老毛病</span>
      </div>
      <div class="cd-main">
        <blockquote style="font-size:38px;font-weight:900;line-height:1.45">
          镜头怎么切、字幕什么风格，提示词一写一大段，写得不够细就总差一截。
        </blockquote>
        <div class="nb-cornell">
          <div><strong>痛点根源</strong><p>剪辑师的隐性经验很难用一句话描述出来。</p></div>
          <div><strong>破局思路</strong><p>把经验预填成现成 Skill 表单，只管丢素材。</p></div>
        </div>
        <div class="nb-summary-box">
          <strong>📌 课后批注</strong>
          <p>写代码出身，剪辑一直是短板——直到把提示词这一步交给现成 Skill。</p>
        </div>
      </div>
      <div class="cd-footer"><span>实测备课本</span><span>02 / 07</span></div>
    </div>
  `
  const nonNotebookHtml = `
    <div class="cd-header"><span class="ed-kicker">EDITORIAL</span><h1 class="ed-serif-hero">非手账画报标题</h1></div>
    <div class="cd-main"><p>确认其他风格画布的默认内边距与背景丝毫不受 :has(.nb-paper) 影响。</p></div>
    <div class="cd-footer"><span>PAGE 01</span></div>
  `

  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box} body{margin:0} .sec{width:1080px;height:1440px;position:relative}
    ${XHS_ARTBOARD_CSS}
  </style></head><body>
    <section class="sec" id="s-nb-quote"><style class="bal"></style><div class="xhs-artboard" style="${nbVars}">${sparseNotebookQuoteHtml}</div></section>
    <section class="sec" id="s-other"><style class="bal"></style><div class="xhs-artboard" style="${otherVars}">${nonNotebookHtml}</div></section>
    <pre id="out"></pre>
    <script>
      ${BALANCE_SRC}
      window.addEventListener('load', () => {
        const nbAb = document.querySelector('#s-nb-quote .xhs-artboard')
        const nbBal = document.querySelector('#s-nb-quote .bal')
        balanceXhsArtboard(nbAb, nbBal)
        const otherAb = document.querySelector('#s-other .xhs-artboard')
        const otherBal = document.querySelector('#s-other .bal')
        balanceXhsArtboard(otherAb, otherBal)

        const boardRect = nbAb.getBoundingClientRect()
        const paperRect = nbAb.querySelector('.nb-paper').getBoundingClientRect()
        const footRect = nbAb.querySelector('.cd-footer').getBoundingClientRect()
        const summaryRect = nbAb.querySelector('.nb-summary-box').getBoundingClientRect()
        const otherCs = getComputedStyle(otherAb)
        document.getElementById('out').textContent = JSON.stringify({
          paperWidth: Math.round(paperRect.width),
          paperHeight: Math.round(paperRect.height),
          summaryBottom: Math.round(summaryRect.bottom - boardRect.top),
          footerBottom: Math.round(footRect.bottom - boardRect.top),
          otherPaddingLeft: parseFloat(otherCs.paddingLeft),
          otherPaddingTop: parseFloat(otherCs.paddingTop),
        })
      })
    </script>
  </body></html>`

  const tmpFile = path.join(os.tmpdir(), `xhs-nb-custom-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, doc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=1200', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)
    assert.ok(match)
    const res = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

    // 手账纸面应撑满整张画布（宽 ≥ 1000px，高 ≥ 1360px），不再缩成画框内的小盒子
    assert.ok(res.paperWidth >= 1000, `.nb-paper 宽度应舒展占满画布，实际 ${res.paperWidth}px`)
    assert.ok(res.paperHeight >= 1360, `.nb-paper 高度应纵向撑满整页，实际 ${res.paperHeight}px`)
    // 底部总结框与页脚应自然落到下半幅安全区，消灭下半截大片空横线
    assert.ok(res.summaryBottom >= 1020, `手账总结栏应舒展至下半页（≥1020px），实际 ${res.summaryBottom}px`)
    assert.ok(res.footerBottom >= 1330, `手账页脚应贴合纸面底边（≥1330px），实际 ${res.footerBottom}px`)
    // 非手账风格的默认画布内边距（62px / 68px）保持 100% 不变
    assert.equal(res.otherPaddingTop, 62)
    assert.equal(res.otherPaddingLeft, 68)
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('黑胶风专项约束：宽幅唱片内页图框消灭邮票小图、防页码串号与页脚撞车，且不影响其他风格', { skip: !CHROME_BIN }, () => {
  // 1. 原语与提示词约束校验
  for (const cls of ['.vn-sleeve', '.vn-finale', '.vn-finale-light', '.vn-sleeve-shot']) {
    assert.ok(XHS_ARTBOARD_CSS.includes(cls), `XHS_ARTBOARD_CSS 应提供黑胶原语 ${cls}`)
  }
  assert.match(XHS_ARTBOARD_CSS, /\.vn-sleeve-shot\s+img\s*\{[^}]*object-fit:\s*contain/s, '.vn-sleeve-shot img 应默认 contain 完整展示截图文字')
  const vinylOption = XHS_DESIGN_STYLE_OPTIONS.find(item => item.id === 'vinyl')
  const vinylKit = resolveXhsStyleKit(vinylOption?.designPrompt || '')
  assert.equal(vinylKit?.id, 'vinyl')
  assert.equal(vinylKit?.defaultTweaks?.decor, 'none', '黑胶风默认应关闭通用外框装饰细线避免串味')
  assert.match(vinylKit?.guidance || '', /vn-sleeve/, '黑胶指导应要求内页使用全出血 .vn-sleeve 根容器消灭外圈白边')
  assert.match(vinylKit?.guidance || '', /vn-finale/, '黑胶指导应要求尾页使用全出血 .vn-finale 上下黑白拼接根容器')
  assert.match(vinylKit?.guidance || '', /vn-sleeve-shot/, '黑胶指导应引导使用宽幅 .vn-sleeve-shot 承载母稿配图')
  assert.match(vinylKit?.guidance || '', /上下堆叠/, '黑胶指导应要求有图内页采用上下堆叠宽幅构图而非窄侧栏邮票图')
  assert.match(vinylKit?.guidance || '', /pageNumber|真实页码/, '黑胶指导应约束右上角大水印数字严格对应真实页码防串号')
  assert.match(vinylKit?.guidance || '', /独占一行|页脚上方/, '黑胶指导应约束底部斜切色带位于页脚上方不撞页码')

  // 2. 真实浏览器几何校验：.vn-sleeve 与 .vn-finale 100% 撑满 1080×1440 不露浅色外框，.vn-sleeve-shot 横向撑满内容区，水印保持低透明度
  const vinylTweaks = styleKits.resolveStyleDefaultTweaks(vinylOption.designPrompt)
  const vinylVars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'bold', tweaks: vinylTweaks }))
  const sampleSvgDataUri = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><rect width="960" height="540" fill="#f8fafc"/><text x="480" y="280" font-size="44" text-anchor="middle" fill="#0f172a">我只给三样，其余它自己定</text></svg>'
  )

  const vinylCardHtml = `
    <div class="vn-sleeve">
      <div class="vn-num vn-num-light" style="position:absolute;top:16px;right:20px;font-size:200px;color:#fff">02</div>
      <div class="cd-header" style="z-index:2">
        <span class="vn-sticker">TRACK LIST · 实测总览</span>
        <h2 style="font-size:54px;font-weight:900;line-height:1.18;color:#fff;margin-top:12px">三个 Skill，各跑了几轮</h2>
      </div>
      <div class="cd-main" style="z-index:2;gap:22px">
        <figure class="vn-sleeve-shot">
          <img src="${sampleSvgDataUri}" alt="实测流程图" />
          <figcaption><span>FIG.01 · 我只给三样，其余它自己定</span><span>33 RPM</span></figcaption>
        </figure>
        <div style="display:flex;flex-direction:column">
          <div class="vn-track" style="border-color:rgba(255,255,255,0.2);color:#fff"><span><b>T01</b> · AI 广告：照片 + 商品图</span><span>15s</span></div>
          <div class="vn-track" style="border-color:rgba(255,255,255,0.2);color:#fff"><span><b>T02</b> · 口播剪辑：20 秒剪到 14 秒</span><span>14s</span></div>
          <div class="vn-track" style="border-color:rgba(255,255,255,0.2);color:#fff"><span><b>T03</b> · 复刻爆款：一句话启动</span><span>29s</span></div>
        </div>
        <div class="vn-ribbon" style="margin-top:auto;margin-bottom:4px">桌面端跑前两个 · 复刻从 WorkBuddy 启动</div>
      </div>
      <div class="cd-footer" style="z-index:2;border-top:1px solid rgba(255,255,255,0.2);padding-top:16px;color:rgba(255,255,255,0.72)">
        <span>CHATCUT 2.0 · VINYL ZINE</span>
        <span>SIDE A / 02</span>
      </div>
    </div>
  `
  const vinylFinaleHtml = `
    <div class="vn-finale">
      <div class="vn-dark-top">
        <div class="vn-wm">08</div>
        <span class="vn-sticker">SIDE B · 尾轨</span>
        <h2 style="font-size:64px;font-weight:900;margin-top:18px">那句话不用你写了</h2>
      </div>
      <div class="vn-finale-light">
        <div class="vn-track"><span><b>TRACK 01</b> · 丢素材，提示词它来填</span><span>15s</span></div>
        <div style="font-size:20px;color:#52525B">08 / 08</div>
      </div>
    </div>
  `

  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box} body{margin:0} .sec{width:1080px;height:1440px;position:relative}
    ${XHS_ARTBOARD_CSS}
  </style></head><body>
    <section class="sec" id="s-vn"><style class="bal"></style><div class="xhs-artboard" style="${vinylVars}">${vinylCardHtml}</div></section>
    <section class="sec" id="s-vn-end"><style class="bal"></style><div class="xhs-artboard" style="${vinylVars}">${vinylFinaleHtml}</div></section>
    <pre id="out"></pre>
    <script>
      ${BALANCE_SRC}
      window.addEventListener('load', () => {
        const ab = document.querySelector('#s-vn .xhs-artboard')
        const bal = document.querySelector('#s-vn .bal')
        balanceXhsArtboard(ab, bal)
        const endAb = document.querySelector('#s-vn-end .xhs-artboard')
        const endBal = document.querySelector('#s-vn-end .bal')
        balanceXhsArtboard(endAb, endBal)

        const sleeveRect = ab.querySelector('.vn-sleeve').getBoundingClientRect()
        const shotRect = ab.querySelector('.vn-sleeve-shot').getBoundingClientRect()
        const capEl = ab.querySelector('.vn-sleeve-shot figcaption')
        const numEl = ab.querySelector('.vn-num-light')
        const ribbonRect = ab.querySelector('.vn-ribbon').getBoundingClientRect()
        const footRect = ab.querySelector('.cd-footer').getBoundingClientRect()
        const darkTopRect = endAb.querySelector('.vn-dark-top').getBoundingClientRect()
        const lightBottomRect = endAb.querySelector('.vn-finale-light').getBoundingClientRect()
        document.getElementById('out').textContent = JSON.stringify({
          abPaddingLeft: parseFloat(getComputedStyle(ab).paddingLeft),
          sleeveWidth: Math.round(sleeveRect.width),
          sleeveHeight: Math.round(sleeveRect.height),
          shotWidth: Math.round(shotRect.width),
          shotHeight: Math.round(shotRect.height),
          capColor: getComputedStyle(capEl).color,
          numOpacity: parseFloat(getComputedStyle(numEl).opacity),
          ribbonBottom: Math.round(ribbonRect.bottom),
          footerTop: Math.round(footRect.top),
          darkTopWidth: Math.round(darkTopRect.width),
          lightBottomWidth: Math.round(lightBottomRect.width),
        })
      })
    </script>
  </body></html>`

  const tmpFile = path.join(os.tmpdir(), `xhs-vn-custom-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, doc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=1200', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)
    assert.ok(match)
    const res = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

    assert.equal(res.abPaddingLeft, 0, '黑胶卡片外层 .xhs-artboard 应清零内边距消灭浅色外框')
    assert.equal(res.sleeveWidth, 1080, '.vn-sleeve 应 100% 横向撑满 1080px 画布')
    assert.equal(res.sleeveHeight, 1440, '.vn-sleeve 应 100% 纵向撑满 1440px 画布')
    assert.equal(res.darkTopWidth, 1080, '尾页上半深黑区应全出血撑满 1080px')
    assert.equal(res.lightBottomWidth, 1080, '尾页下半浅白区应全出血撑满 1080px')
    assert.ok(res.numOpacity <= 0.15, `黑胶背景页码水印应保持低透明度，实际 ${res.numOpacity}`)
    assert.ok(res.shotWidth >= 880, `.vn-sleeve-shot 全出血后宽度应 ≥880px，实际 ${res.shotWidth}px`)
    assert.ok(res.shotHeight >= 260, `.vn-sleeve-shot 高度应充分展示截图（≥260px），实际 ${res.shotHeight}px`)
    assert.notEqual(res.capColor, 'rgb(255, 255, 255)', '白底图框上的图注在深色画布下不能被染成纯白隐形字')
    assert.ok(res.ribbonBottom <= res.footerTop + 2, `斜切色带底部（${res.ribbonBottom}）不应侵入页脚顶部（${res.footerTop}）`)
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('黑胶风纵向沉底与防裁边：单层 *-wrap 包裹自动沉底消灭底部黑边，超长封面缩放内容不缩背景框', { skip: !CHROME_BIN }, () => {
  const vinylOption = XHS_DESIGN_STYLE_OPTIONS.find(item => item.id === 'vinyl')
  const vinylTweaks = styleKits.resolveStyleDefaultTweaks(vinylOption.designPrompt)
  const vinylVars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'bold', tweaks: vinylTweaks }))

  // 复刻实测第 4/5/6 页结构：.vn-sleeve 内套单层 .p4-wrap（flex:1 但未写 space-between，且 .p4-foot 未写 margin-top:auto）
  const shortWrapHtml = `
    <div class="vn-sleeve">
      <div class="vn-wm">04</div>
      <div class="p4-wrap" style="display:flex;flex-direction:column;flex:1;position:relative">
        <div class="p4-head" style="margin-bottom:32px">
          <span class="vn-sticker">TRACK 02 · 它不装</span>
          <h2 style="font-size:64px;font-weight:900;line-height:1.15;margin-top:22px;color:#fff">会自查，<br/>也会顶嘴</h2>
        </div>
        <div class="p4-list" style="display:flex;flex-direction:column;gap:22px">
          <div style="padding:24px;background:#161618;border:1px solid rgba(255,255,255,0.14)">A1 · 干完截 7 个时间点的画面，自查字幕没错字</div>
          <div style="padding:24px;background:#161618;border:1px solid rgba(255,255,255,0.14)">A2 · 音乐好不好听，让我自己播一遍确认</div>
          <div style="padding:24px;background:#161618;border:1px solid rgba(255,255,255,0.14)">B1 · 写错运镜方向，它核对原片后纠正了我</div>
        </div>
        <div style="margin-top:28px"><span class="vn-ribbon">最后拍板的，还是你。</span></div>
        <div class="p4-foot" style="display:flex;justify-content:space-between;margin-top:28px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.2)">
          <span>SIDE A · TRACK 02</span><span>04 / 07</span>
        </div>
      </div>
    </div>
  `

  // 复刻实测第 1 页超长结构：.vn-sleeve 内含绝对定位黑胶 SVG + height:100% 的 .p1-inner，内容总高约 1490px
  const tallCoverHtml = `
    <div class="vn-sleeve p1-cover">
      <svg class="p1-vinyl" style="position:absolute;top:-160px;right:-200px;width:600px;height:600px" viewBox="0 0 600 600"><circle cx="300" cy="300" r="290" fill="#09090b"/></svg>
      <div class="p1-inner" style="position:relative;z-index:2;height:100%;display:flex;flex-direction:column;justify-content:space-between">
        <div>
          <span class="vn-sticker">SIDE A · 视频 Agent 实测</span>
          <h1 style="margin:36px 0 24px;font-size:112px;line-height:1.02;font-weight:900;color:#fff">一句话<br/>剪视频，<br/>不用我写<br/>提示词了</h1>
          <div style="font-size:24px;margin-bottom:36px">三个 Skill 连跑几轮 | 我只写了几句大白话</div>
          <div style="border-top:2px solid rgba(255,255,255,0.25)">
            <div style="padding:18px 0;border-bottom:1px solid rgba(255,255,255,0.16)">TRACK 01 · AI 广告</div>
            <div style="padding:18px 0;border-bottom:1px solid rgba(255,255,255,0.16)">TRACK 02 · 口播剪辑</div>
            <div style="padding:18px 0;border-bottom:1px solid rgba(255,255,255,0.16)">TRACK 03 · 复刻爆款</div>
          </div>
        </div>
        <div>
          <div style="height:96px;margin:28px 0 20px;border-bottom:2px solid var(--xhs-accent)"></div>
          <div class="vn-ribbon" style="display:inline-block;margin-bottom:24px">右滑看这张「唱片」怎么转起来</div>
          <div class="p1-foot" style="display:flex;justify-content:space-between;padding-top:18px;border-top:1px solid rgba(255,255,255,0.2)">
            <span>ChatCut · AI剪辑 · 视频Agent</span><span>PAGE 01 / 07</span>
          </div>
        </div>
      </div>
    </div>
  `

  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box} body{margin:0} .sec{width:1080px;height:1440px;position:relative}
    ${XHS_ARTBOARD_CSS}
  </style></head><body>
    <section class="sec" id="s-short"><style class="bal"></style><div class="xhs-artboard" style="${vinylVars}">${shortWrapHtml}</div></section>
    <section class="sec" id="s-tall"><style class="bal"></style><div class="xhs-artboard" style="${vinylVars}">${tallCoverHtml}</div></section>
    <pre id="out"></pre>
    <script>
      ${BALANCE_SRC}
      window.addEventListener('load', () => {
        const shortAb = document.querySelector('#s-short .xhs-artboard')
        balanceXhsArtboard(shortAb, document.querySelector('#s-short .bal'))
        const tallAb = document.querySelector('#s-tall .xhs-artboard')
        balanceXhsArtboard(tallAb, document.querySelector('#s-tall .bal'))

        const shortBoard = shortAb.getBoundingClientRect()
        const shortFoot = shortAb.querySelector('.p4-foot').getBoundingClientRect()
        const tallBoard = tallAb.getBoundingClientRect()
        const tallSleeve = tallAb.querySelector('.vn-sleeve').getBoundingClientRect()
        const tallFoot = tallAb.querySelector('.p1-foot').getBoundingClientRect()
        document.getElementById('out').textContent = JSON.stringify({
          shortFootBottom: Math.round(shortFoot.bottom - shortBoard.top),
          tallSleeveWidth: Math.round(tallSleeve.width),
          tallSleeveHeight: Math.round(tallSleeve.height),
          tallFootBottom: Math.round(tallFoot.bottom - tallBoard.top),
          tallFootRight: Math.round(tallFoot.right - tallBoard.left),
        })
      })
    </script>
  </body></html>`

  const tmpFile = path.join(os.tmpdir(), `xhs-vn-wrap-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, doc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=1200', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)
    assert.ok(match)
    const res = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

    // 1. 单层 .p4-wrap 底栏应沉到画布底部安全线（1365–1405px），消灭页脚下方百像素黑边
    assert.ok(res.shortFootBottom >= 1365 && res.shortFootBottom <= 1405, `单层包裹页脚应沉底（1365–1405px），实际 ${res.shortFootBottom}px`)
    // 2. 超长封面经自动缩放后，.vn-sleeve 黑底仍 1080×1440 满幅，且底栏完整落在画布内不被底边裁切
    assert.equal(res.tallSleeveWidth, 1080)
    assert.equal(res.tallSleeveHeight, 1440)
    assert.ok(res.tallFootBottom <= 1412, `超长封面底栏不应贴边被裁（≤1412px），实际 ${res.tallFootBottom}px`)
    assert.ok(res.tallFootRight >= 980, `超长封面缩放不应把内层宽度缩窄到偏左，实际右边界 ${res.tallFootRight}px`)
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('Monocle 旧稿修复只处理撑开的条目与过窄正文，保留正常双栏和竖排眉批', () => {
  // Exercise the same standalone script embedded in CLI exports with measured boxes.
  const flow = new Function('getComputedStyle', BALANCE_SRC + '\nreturn journalFlowRules')(el => el.style)
  function measure({ widths, direction = 'row', spacing = 'normal', rail = false, grow = '0' }) {
    const children = widths.map((width, i) => ({
      clientWidth: width, clientHeight: 160, offsetHeight: 160, offsetTop: i * 170,
      textContent: '这是一段需要完整显示、不能排成逐字折行的中文说明。',
      children: [], matches: sel => rail && !i && sel.includes('.mo-rail'),
      style: { writingMode: rail && !i ? 'vertical-rl' : 'horizontal-tb', flexGrow: grow },
    }))
    const main = {
      children, clientHeight: 960, clientWidth: 840, closest: () => null, querySelectorAll: () => [],
      style: { display: 'flex', flexDirection: direction, justifyContent: spacing, writingMode: 'horizontal-tb' },
    }
    return flow(main, new Map([main, ...children].map((el, i) => [el, '.box' + i])))
  }
  assert.match(measure({ widths: [820, 820, 820], direction: 'column', spacing: 'space-between' }), /row-gap:32px/)
  assert.match(measure({ widths: [820, 820, 820], direction: 'column', grow: '1' }), /flex:0 0 auto/)
  assert.match(measure({ widths: [140, 160] }), /flex-direction:column/)
  assert.equal(measure({ widths: [390, 390] }), '')
  assert.equal(measure({ widths: [44, 760], rail: true }), '')
  const preview = designPrompt => buildXhsDeckPreviewHtml({ designPrompt, cards: [{ kind: 'list', html: '<div class="cd-main">保留原文</div>' }] })
  assert.match(preview('Monocle 日系杂志'), /xhs-artboard is-monocle/)
  assert.doesNotMatch(preview('编辑部杂志画报'), /xhs-artboard is-monocle/)
})

test('自由排版仅在全幅出现大块内容间隙时提示，单栏空白不误报', () => {
  const measure = new Function('document', BALANCE_SRC + '\nreturn measure')({ createRange: () => ({}) })
  const box = (top, bottom, left = 0, right = 1080) => ({
    getBoundingClientRect: () => ({ top, bottom, left, right, height: bottom - top, width: right - left }),
  })
  const root = box(0, 1440)
  const nodes = [box(70, 830), box(1210, 1310)]
  assert.equal(measure(root, nodes, true).wideGap, true)
  assert.equal(measure(root, [...nodes, box(900, 1140, 560)], true).wideGap, false)
})

test('自由排版插画页按实际空档放大正文，保护正常间距和带字图表', () => {
  const flow = new Function('getComputedStyle', BALANCE_SRC + '\nreturn illustratedFlowRules')(el => el.style)
  function sample(figure, gap, chart = false) {
    const copy = { textContent: '文字和山水之间留出呼吸', style: { fontSize: '24px' },
      getBoundingClientRect: () => ({ bottom: 100 }) }
    const main = { querySelector: () => null, querySelectorAll: () => [copy], style: { flexDirection: 'column' } }
    const rect = () => ({ top: 100 + gap / 4 })
    const box = { matches: () => figure, closest: () => main, querySelector: () => copy,
      lastElementChild: { previousElementSibling: copy, getBoundingClientRect: rect } }
    const svg = { style: { position: 'absolute' }, clientWidth: 920, parentElement: box,
      querySelector: () => chart, getBoundingClientRect: rect }
    const root = { getBoundingClientRect: () => ({ height: 360 }), querySelectorAll: () => [svg] }
    return flow(root, new Map([[copy, '.copy'], [svg, '.art']]))
  }
  assert.match(sample(false, 380), /height:65%/)
  assert.match(sample(true, 280), /padding-top:84px/)
  assert.match(sample(true, 280), /font-size:31/)
  assert.equal(sample(true, 100), '')
  assert.equal(sample(false, 380, true), '')
})

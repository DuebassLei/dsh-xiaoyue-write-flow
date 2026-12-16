import { BALANCE_SCRIPT_SRC as BALANCE_SRC } from '../src/xhs-balance-script.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  XHS_ARTBOARD_CSS,
  synthesizeCardHtml,
  resolveXhsThemeVars,
  themeVarsToCssText,
  resolveArtboardClassName,
} from '../client/xhs-card-html.js'
import { renderCardAmbientDecor } from '../client/xhs-card-decor.js'
import { exportXhsDeckToDir } from '../src/xhs-cli-export.js'

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

test('alpine 受控模板与渲染器几何校验（8 种卡型 × 3 套主题 × 长短内容 + 真实回退恢复）', { skip: !CHROME_BIN }, () => {
  const kinds = ['cover', 'list', 'steps', 'metrics', 'quote', 'grid', 'end', 'compare']
  const themes = ['editorial', 'tech', 'bold']
  const sampleImg = 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="720"><rect width="1200" height="720" fill="#e8eef6"/><rect x="30" y="30" width="1140" height="660" rx="14" fill="#ffffff" stroke="#94a3b8" stroke-width="4"/></svg>',
  ).toString('base64')

  const cardsHtml = []
  for (const themeId of themes) {
    const vars = resolveXhsThemeVars({ deckStyle: themeId, tweaks: { preset: themeId } })
    const styleText = themeVarsToCssText(vars)
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i]
      const html = synthesizeCardHtml({
        kind,
        badge: `第 ${i + 1} 站`,
        heading: kind === 'cover' && themeId === 'bold'
          ? '我把六十八万字西游记丢进知识库跑完实测'
          : '瑞士山岳实测复盘',
        accent: '20 → 14 秒',
        lines: kind === 'end' && themeId === 'tech' ? [
          '不是一句满分，方向得人盯', '音视频理解没实测，不瞎夸',
          '老工具趁这几天翻新一把', '插件填 dsh-xiaoyue-write-flow 即装',
        ] : [
          '第一站：深度预编译整本百回原著，抽出 3,442 个实体节点',
          '第二站：还没提问先自动抓出四处跨章节吃书冲突并挂证据链',
          '第三站：挂上 MCP 外脑，任何 Agent 都能直接对账复用',
        ],
        callout: '觉得有收获，欢迎点赞收藏转发下篇见',
        tags: ['实测', '复盘'],
        imageUrl: ['list', 'steps', 'compare'].includes(kind) ? sampleImg : '',
      }, { index: i, total: 8, designPrompt: '瑞士山岳海报，复古山岳铁路风格' })
      const cls = resolveArtboardClassName({ kind, html }, { style: themeId, styleKit: 'alpine' })
      cardsHtml.push(`<section class="audit-card" data-id="${themeId}:${kind}"><div class="${cls}" style="${styleText}">${html}</div></section>`)
    }
  }

  // Deliberately broken end card whose CTA collides with the bottom mountain,
  // paired with controlled fallback HTML + ambient decor to verify end-to-end fallback recovery.
  const brokenCard = {
    kind: 'end',
    badge: '回到山顶',
    heading: '值不值，划条线',
    accent: '把判断收口在天空安全区',
    lines: ['适合多版本复杂资料', '不适合三五页短文档', '新用户注册送积分'],
    callout: '觉得有收获，欢迎点赞收藏',
  }
  const brokenDecor = renderCardAmbientDecor({
    preset: 'silk-dots',
    scope: 'all',
    cardKind: 'end',
    deckStyle: 'tech',
    designPrompt: '瑞士山岳海报',
  })
  const brokenFallback = synthesizeCardHtml(brokenCard, {
    index: 7,
    total: 8,
    designPrompt: '瑞士山岳海报，复古山岳铁路风格',
  })
  const brokenVars = themeVarsToCssText(resolveXhsThemeVars({ deckStyle: 'tech', tweaks: { preset: 'tech' } }))
  const brokenEndHtml = `<div class="ap-layout p7-wrap" style="padding-bottom:0">
    <div class="p7-mountain" style="height:480px"><svg viewBox="0 0 1080 480"><rect width="1080" height="480" fill="var(--alpine-blue)"/></svg></div>
    <div class="cd-main p7-main" style="min-height:1100px"><h1 class="p7-title">超长越界尾页</h1></div>
    <div class="cd-footer p7-foot" style="position:absolute;bottom:20px;left:64px;right:64px"><b>压进山里的 CTA 文案</b></div>
  </div>`
  cardsHtml.push(`<section class="audit-card" data-id="broken:end"><div class="xhs-artboard" style="${brokenVars}">${brokenDecor}${brokenEndHtml}</div></section>`)

  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box;} body{margin:0;} .audit-card{width:1080px;height:1440px;position:relative;} ${XHS_ARTBOARD_CSS}</style></head><body>${cardsHtml.join('\n')}<pre id="out"></pre><script>
${BALANCE_SRC}
const BROKEN_FALLBACK = ${JSON.stringify(`${brokenDecor}${brokenFallback}`)};
window.addEventListener('load', () => {
  const res = [];
  for (const sec of document.querySelectorAll('.audit-card')) {
    const ab = sec.querySelector('.xhs-artboard');
    const bal = document.createElement('style');
    sec.appendChild(bal);
    const report = balanceXhsArtboard(ab, bal);
    let fallbackReport = null;
    let decorPreserved = null;
    if (sec.dataset.id === 'broken:end' && !report.ok) {
      ab.innerHTML = BROKEN_FALLBACK;
      fallbackReport = balanceXhsArtboard(ab, bal);
      decorPreserved = Boolean(ab.querySelector('.xhs-ambient-decor'));
    }
    const cs = getComputedStyle(ab);
    const t2 = ab.querySelector('.p1-title .t2');
    const last = ab.querySelector('.p7-item:last-child .p7-txt')
    const foot = ab.querySelector('.p7-foot')
    const landscape = ab.querySelector('.p7-mountain svg')
    res.push({
      endTextSize: last && parseFloat(getComputedStyle(last).fontSize),
      endListGap: last && foot && foot.getBoundingClientRect().top - last.getBoundingClientRect().bottom,
      landscapeHeight: landscape && landscape.getBoundingClientRect().height,
      id: sec.dataset.id,
      report,
      fallbackReport,
      decorPreserved,
      sky: cs.getPropertyValue('--alpine-sky').trim(),
      blue: cs.getPropertyValue('--alpine-blue').trim(),
      rail: cs.getPropertyValue('--alpine-rail').trim(),
      t2Size: t2 ? parseFloat(getComputedStyle(t2).fontSize) : null,
    });
  }
  document.getElementById('out').textContent = JSON.stringify(res);
});
</script></body></html>`

  const tmpFile = path.join(os.tmpdir(), `xhs-alpine-geometry-${Date.now()}.html`)
  try {
    fs.writeFileSync(tmpFile, doc)
    const dom = execFileSync(CHROME_BIN, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1080,1440',
      '--virtual-time-budget=2000', '--dump-dom', `file://${tmpFile}`,
    ], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)
    assert.ok(match, 'Headless Chrome 应返回几何巡检结果')
    const results = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

    // 1. All 24 controlled-template cards (8 kinds x 3 themes) must pass geometry validation
    const controlled = results.filter(r => !r.id.startsWith('broken:'))
    assert.equal(controlled.length, 24)
    for (const row of controlled) {
      assert.equal(row.report.ok, true, `${row.id} 几何校验失败: ${JSON.stringify(row.report)}`)
      if (row.id.endsWith(':end')) {
        assert.ok(row.report.metrics.endMountainGap >= 0, `${row.id} 尾页 CTA 应严格位于山体上方，实际 gap=${row.report.metrics.endMountainGap}`)
      }
    }

    const four = controlled.find(r => r.id === 'tech:end')
    assert.ok(four.endTextSize >= 36)
    assert.ok(four.endListGap >= 0 && four.endListGap <= 100, '清单与页脚间距应在 100px 以内')
    assert.ok(four.landscapeHeight >= 469, '山景应按整页宽度等比渲染')

    // 2. Adaptive cover title: long heading uses smaller font than short heading
    const shortCover = controlled.find(r => r.id === 'tech:cover')
    const longCover = controlled.find(r => r.id === 'bold:cover')
    assert.ok(shortCover.t2Size > longCover.t2Size, `长标题封面字号(${longCover.t2Size})应小于短标题(${shortCover.t2Size})`)

    // 3. Theme switching changes actual computed alpine variables
    const editorialEnd = controlled.find(r => r.id === 'editorial:end')
    const techEnd = controlled.find(r => r.id === 'tech:end')
    const boldEnd = controlled.find(r => r.id === 'bold:end')
    assert.notEqual(editorialEnd.sky, techEnd.sky)
    assert.notEqual(techEnd.rail, boldEnd.rail)

    // 4. Broken end card is caught AND recovers cleanly via controlled fallback while preserving ambient decor
    const broken = results.find(r => r.id === 'broken:end')
    assert.equal(broken.report.ok, false, '压进山体的尾页应被判为校验不通过')
    assert.ok(broken.report.violations.includes('end_mountain_overlap'), `应检出 end_mountain_overlap，实际: ${broken.report.violations}`)
    assert.equal(broken.fallbackReport?.ok, true, `回退到受控模板后应通过校验: ${JSON.stringify(broken.fallbackReport)}`)
    assert.ok(broken.fallbackReport.metrics.endMountainGap >= 0, '回退后尾页 CTA 应位于山体上方')
    assert.equal(broken.decorPreserved, true, '回退后应保留环境装饰层')
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
})

test('CLI 导出端到端：坏尾页自动回退至受控模板并正常产出 2x PNG', { skip: !CHROME_BIN }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-alpine-fallback-export-'))
  try {
    const payload = {
      title: '山岳回退导出测试',
      deckStyle: 'tech',
      designPrompt: '瑞士山岳海报，复古山岳铁路风格',
      tweaks: { preset: 'tech', decor: 'auto', decorScope: 'all' },
      cards: [
        {
          kind: 'end',
          badge: '回到山顶',
          heading: '值不值，划条线',
          accent: '端到端回退验证',
          lines: ['第一条结论', '第二条结论', '第三条结论'],
          callout: '觉得有收获，欢迎点赞收藏',
          html: `<div class="ap-layout p7-wrap" style="padding-bottom:0">
            <div class="p7-mountain" style="height:480px"><svg viewBox="0 0 1080 480"><rect width="1080" height="480" fill="var(--alpine-blue)"/></svg></div>
            <div class="cd-main p7-main" style="min-height:1100px"><h1 class="p7-title">越界尾页</h1></div>
            <div class="cd-footer p7-foot" style="position:absolute;bottom:20px;left:64px;right:64px"><b>压进山里的 CTA</b></div>
          </div>`,
        },
      ],
    }
    const result = await exportXhsDeckToDir({ payload, outDir, author: '测试作者', tweaks: payload.tweaks })
    assert.equal(result.pngFiles.length, 1)
    const pngPath = result.pngFiles[0]
    assert.ok(fs.existsSync(pngPath), '应成功导出回退后的 PNG 文件')
    assert.ok(fs.statSync(pngPath).size > 20000, '导出的 2x PNG 不应为空白图')
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true })
  }
})

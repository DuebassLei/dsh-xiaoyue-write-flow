import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { extractDomNodeTable, extractExemplarFromDom } from '../client/xhs-template-exemplars.js'
import { sanitizeInlineStyle, sanitizeXhsCss } from '../src/derive-shared.js'
import { normalizePersonalTemplateSpec } from '../src/xhs-template-shared.js'
import {
  placeholder,
  rebuildSafeExemplar,
  sanitizeTemplateCss,
} from '../src/xhs-template-safe.js'
import {
  renderSafeSvg,
  renderTemplatePreviews,
  validateSafePreviewSvg,
} from '../src/xhs-template-preview.js'

test('src/xhs-template-safe.js 遵守零 node:*、零 devDependencies 与零 client/ 反向引用约束', async () => {
  const src = await readFile(new URL('../src/xhs-template-safe.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /from\s+['"](?:saxes|pngjs|jpeg-js|yauzl|fflate)/)
  assert.doesNotMatch(src, /from\s+['"]\.\.\/client\//)
  assert.equal(placeholder('heading'), '{{heading}}')
  assert.equal(placeholder('unknown-slot'), '{{item}}')
})

test('双端白名单脱敏：阻断属性/CSS 转义/类名/渐变 ID/外链/截图中的哨兵泄漏，同时完整保留山水路径与重编号样式引用', () => {
  const dirtyHtml = `
    <!-- ONLY_719 comment -->
    <header class="cd-header ONLY_719-head" id="ONLY_719-dom-id" data-secret="ONLY_719" onclick="alert('ONLY_719')">
      <span class="ONLY_719-badge">ONLY_719 栏目名</span>
      <span class="folio">ONLY_719 02 / 08</span>
    </header>
    <main class="cd-main">
      <h1 title="ONLY_719" aria-label="ONLY_719">ONLY_719 主标题文案</h1>
      <p style="content:'ONLY_719'; --secret:'ONLY_719'; background:\\75\\72\\6c(https://private.invalid/ONLY_719.png); border-left:2px solid var(--xhs-accent)">
        ONLY_719 正文第一段内容，包含 <a href="https://private.invalid/ONLY_719">ONLY_719 链接</a>
      </p>
      <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" alt="ONLY_719 截图" data-img-id="ONLY_719" />
      <svg viewBox="0 0 944 240" aria-hidden="true">
        <title>ONLY_719 svg title</title>
        <desc>ONLY_719 svg desc</desc>
        <metadata>ONLY_719 meta</metadata>
        <defs>
          <linearGradient id="ONLY_719-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--xhs-accent)" stop-opacity="0.32" />
            <stop offset="100%" stop-color="#127C64" stop-opacity="0.05" />
          </linearGradient>
        </defs>
        <text x="20" y="40">ONLY_719 SVG 文字</text>
        <foreignObject width="100" height="40"><div>ONLY_719 foreign</div></foreignObject>
        <image href="https://private.invalid/ONLY_719.jpg" width="100" height="100" />
        <use href="#ONLY_719-grad" />
        <path d="M0 190 Q240 110 480 164 T944 132 L944 240 L0 240 Z" fill="url(#ONLY_719-grad)" />
        <path d="M0 212 Q320 154 640 192 T944 176 L944 240 L0 240 Z" fill="var(--xhs-accent)" fill-opacity="0.22" />
        <circle cx="812" cy="54" r="20" fill="var(--xhs-accent-2)" />
      </svg>
    </main>
    <footer class="cd-footer"><span>@ONLY_719</span></footer>
    <script>window.ONLY_719 = 1</script>
  `
  const dirtyCss = `
    @\\69mport "https://private.invalid/ONLY_719.css";
    .ONLY_719-head {
      border-bottom: 1px solid var(--xhs-accent-line);
      padding-bottom: 12px;
      content: "ONLY_719";
      --note: "ONLY_719";
      background-image: \\75\\72\\6c(https://private.invalid/ONLY_719.png);
    }
    .ONLY_719-head::after {
      content: "ONLY_719";
    }
    [data-secret="ONLY_719"] { color: red; }
  `

  const pack = rebuildSafeExemplar({
    role: 'interior',
    kind: 'steps',
    pattern: 'steps-river',
    topology: 'header+main+svg+footer',
    rawHtml: dirtyHtml,
    pageCss: dirtyCss,
  })

  assert.doesNotMatch(JSON.stringify(pack), /ONLY_719|private\.invalid|data:image|https?:|foreignObject|<text\b|<image\b|<use\b|<script\b/i)
  assert.match(pack.skeletonHtml, /\{\{heading\}\}/)
  assert.match(pack.skeletonHtml, /\{\{badge\}\}/)
  assert.match(pack.skeletonHtml, /\{\{item\}\}/)
  assert.match(pack.skeletonHtml, /data-xhs-slot="image"/)
  assert.doesNotMatch(pack.skeletonHtml, /<img\b/i)
  assert.match(pack.skeletonHtml, /<path\b/)
  // 类名与局部渐变 ID 稳定重编号且引用保持一致
  assert.match(pack.skeletonHtml, /id="xt-d1"/)
  assert.match(pack.skeletonHtml, /fill="url\(#xt-d1\)"/)
  assert.match(pack.skeletonHtml, /class="cd-header xt-c1"/)
  assert.match(pack.pageCss, /\.xhs-artboard \.xt-c1\b/)
  assert.match(pack.pageCss, /border-bottom:\s*1px solid var\(--xhs-accent-line\)/)

  // derive-shared.js 的 sanitizeXhsCss 同样拦截十六进制转义 url()
  assert.doesNotMatch(
    sanitizeXhsCss('.box { background: \\75\\72\\6c(https://private.invalid/a.png); border: 1px solid #000; }'),
    /private\.invalid|\\75/i,
  )
  assert.doesNotMatch(
    sanitizeTemplateCss('.box { font-family: "ONLY_719", serif; content: "ONLY_719"; border-top: 2px solid var(--xhs-accent); }'),
    /ONLY_719|content/i,
  )
})

test('矢量图形鉴别与回退：整组舍弃密集方块、单条正交折线二维码、变换矩阵与文字轮廓，保留山水层峦与黑胶同心圆，坏输入退回区域框', () => {
  // 1. 密集方块二维码（5×5 = 25 个小 rect）
  const qrRects = Array.from({ length: 25 }, (_, i) => {
    const x = (i % 5) * 12
    const y = Math.floor(i / 5) * 12
    return `<rect x="${x}" y="${y}" width="8" height="8" fill="#000" />`
  }).join('')
  const packQrRects = rebuildSafeExemplar({
    role: 'end',
    rawHtml: `<main class="cd-main"><h1>扫码</h1><svg viewBox="0 0 120 120">${qrRects}</svg></main>`,
  })
  assert.doesNotMatch(packQrRects.skeletonHtml, /<svg\b/i)

  // 2. 单条正交折线二维码路径（无曲线，大量 M / h / v 正交步进）
  const qrOrthoD = Array.from({ length: 18 }, (_, i) => `M${i * 6} ${(i % 6) * 6}h4v4h-4z`).join(' ')
  const packQrPath = rebuildSafeExemplar({
    role: 'end',
    rawHtml: `<main class="cd-main"><h1>正交路径码</h1><svg viewBox="0 0 160 160"><path d="${qrOrthoD}" fill="#111" /></svg></main>`,
  })
  assert.doesNotMatch(packQrPath.skeletonHtml, /<svg\b|<path\b/i)

  // 3. 分组变换后的点阵/方块矩阵（<g transform="..."> 嵌套 16 个位移子组）
  const qrTransformed = Array.from({ length: 16 }, (_, i) => (
    `<g transform="translate(${(i % 4) * 14} ${Math.floor(i / 4) * 14})"><circle cx="4" cy="4" r="3" fill="#000"/></g>`
  )).join('')
  const packMatrix = rebuildSafeExemplar({
    role: 'interior',
    rawHtml: `<main class="cd-main"><h1>矩阵变换</h1><svg viewBox="0 0 120 120"><g transform="scale(1.5)">${qrTransformed}</g></svg></main>`,
  })
  assert.doesNotMatch(packMatrix.skeletonHtml, /<svg\b/i)

  // 3b. 缩放到 0..1 极小 viewBox 的点阵二维码与 HTML 实体转义旁路同样被拦截
  const tinyVbDots = Array.from({ length: 16 }, (_, i) => (
    `<circle cx="${((i % 4) * 0.25 + 0.1).toFixed(2)}" cy="${(Math.floor(i / 4) * 0.25 + 0.1).toFixed(2)}" r="0.04" fill="#000" />`
  )).join('')
  const packTinyVb = rebuildSafeExemplar({
    role: 'interior',
    rawHtml: `<main class="cd-main"><h1 style="background:&#x75;&#x72;&#x6c;(https://private.invalid/ONLY_719.png)">标题</h1><svg viewBox="0 0 1 1">${tinyVbDots}</svg><script>if (1 < 2) window.ONLY_719 = 1</script></main>`,
  })
  assert.doesNotMatch(JSON.stringify(packTinyVb), /<svg\b|ONLY_719|private\.invalid/i)
  assert.match(packTinyVb.skeletonHtml, /\{\{heading\}\}/)

  // 4. 文字轮廓（转曲后的多子路径/紧凑字形轮廓路径）
  const outlinedGlyphs = Array.from({ length: 6 }, (_, i) => (
    `<path d="M${20 + i * 36} 20 C${28 + i * 36} 18 ${38 + i * 36} 26 ${36 + i * 36} 44 C${34 + i * 36} 58 ${22 + i * 36} 58 ${20 + i * 36} 44 Z M${25 + i * 36} 30 L${31 + i * 36} 30 L${31 + i * 36} 42 L${25 + i * 36} 42 Z" fill="#111" />`
  )).join('')
  const packOutlinedText = rebuildSafeExemplar({
    role: 'cover',
    rawHtml: `<main class="cd-main"><h1>封面</h1><svg viewBox="0 0 400 80">${outlinedGlyphs}</svg></main>`,
  })
  assert.doesNotMatch(packOutlinedText.skeletonHtml, /<svg\b|<path\b/i)

  // 5. 正常山体 + 朱日 + 小舟：完整保留
  const mountainHtml = `
    <main class="cd-main">
      <h1>青绿长卷</h1>
      <svg viewBox="0 0 944 280">
        <path d="M0 210 Q220 95 470 175 T944 130 L944 280 L0 280 Z" fill="var(--xhs-accent)" fill-opacity="0.18" />
        <path d="M0 238 Q310 155 620 210 T944 188 L944 280 L0 280 Z" fill="var(--xhs-accent)" fill-opacity="0.34" />
        <circle cx="780" cy="64" r="24" fill="var(--xhs-accent-2)" />
        <path d="M380 232 Q412 246 446 232 L434 242 L392 242 Z" fill="var(--xhs-ink)" />
      </svg>
    </main>
  `
  const packMountain = rebuildSafeExemplar({ role: 'cover', rawHtml: mountainHtml })
  assert.match(packMountain.skeletonHtml, /<svg\b/)
  assert.equal((packMountain.skeletonHtml.match(/<path\b/g) || []).length, 3)
  assert.match(packMountain.skeletonHtml, /<circle\b/)

  // 6. 黑胶唱片同心圆（12 圈共享圆心的沟槽 + 圆标）：完整保留
  const vinylGrooves = Array.from({ length: 12 }, (_, i) => (
    `<circle cx="240" cy="240" r="${40 + i * 16}" fill="none" stroke="var(--xhs-line)" stroke-width="1.5" />`
  )).join('')
  const packVinyl = rebuildSafeExemplar({
    role: 'cover',
    rawHtml: `<main class="cd-main"><h1>黑胶</h1><svg viewBox="0 0 480 480">${vinylGrooves}<circle cx="240" cy="240" r="28" fill="var(--xhs-accent)" /></svg></main>`,
  })
  assert.match(packVinyl.skeletonHtml, /<svg\b/)
  assert.equal((packVinyl.skeletonHtml.match(/<circle\b/g) || []).length, 13)

  // 7. DOM 节点表提取：跳过隐藏元素（display:none / opacity:0），且坏输入安全回退到区域框
  const mockDom = {
    nodeType: 1,
    tagName: 'DIV',
    className: 'xhs-artboard',
    attributes: [],
    style: { display: 'flex', visibility: 'visible', opacity: '1' },
    childNodes: [
      {
        nodeType: 1,
        tagName: 'H1',
        className: 'ONLY_719-title',
        attributes: [{ name: 'class', value: 'ONLY_719-title' }],
        style: { display: 'block', visibility: 'visible', opacity: '1' },
        childNodes: [{ nodeType: 3, textContent: 'ONLY_719 DOM 标题' }],
      },
      {
        nodeType: 1,
        tagName: 'DIV',
        className: 'hidden-secret',
        attributes: [],
        style: { display: 'none', visibility: 'visible', opacity: '1' },
        childNodes: [{ nodeType: 3, textContent: 'ONLY_719 隐藏私密备注' }],
      },
      {
        nodeType: 1,
        tagName: 'IMG',
        className: '',
        attributes: [{ name: 'src', value: 'https://private.invalid/ONLY_719.png' }],
        style: { display: 'block', visibility: 'visible', opacity: '1' },
        childNodes: [],
      },
    ],
  }
  const fromDom = extractExemplarFromDom(mockDom, {
    role: 'interior',
    kind: 'steps',
    getStyle: el => el.style,
  })
  assert.doesNotMatch(JSON.stringify(fromDom), /ONLY_719|private\.invalid/)
  assert.match(fromDom.skeletonHtml, /\{\{heading\}\}/)
  assert.match(fromDom.skeletonHtml, /data-xhs-slot="image"/)

  const fallbackFromCorrupt = rebuildSafeExemplar({
    role: 'interior',
    kind: 'list',
    rawHtml: '<<<unclosed ONLY_719 corrupt',
    regions: [
      { slot: 'title', box: [0.06, 0.1, 0.88, 0.18] },
      { slot: 'image', box: [0.06, 0.32, 0.88, 0.3] },
      { slot: 'body', box: [0.06, 0.66, 0.88, 0.22] },
    ],
  })
  assert.doesNotMatch(JSON.stringify(fallbackFromCorrupt), /ONLY_719/)
  assert.match(fallbackFromCorrupt.skeletonHtml, /\{\{heading\}\}/)
  assert.match(fallbackFromCorrupt.skeletonHtml, /data-xhs-slot="image"/)
  assert.match(fallbackFromCorrupt.skeletonHtml, /\{\{item\}\}/)

  // 8. 服务端对浏览器直接提交的受限 nodeTable 同样执行二次白名单校验（拦截未知槽位、hidden 节点和矩阵变换）
  const poisonedTable = {
    kind: 'root',
    children: [
      {
        kind: 'element',
        tag: 'main',
        attrs: { class: 'cd-main ONLY_719-main' },
        children: [
          { kind: 'slot', slot: 'ONLY_719_SLOT' },
          {
            kind: 'element',
            tag: 'div',
            attrs: { style: 'display:none' },
            children: [{ kind: 'slot', slot: 'heading' }],
          },
        ],
      },
    ],
  }
  const fromPoisonedTable = rebuildSafeExemplar({ role: 'interior', nodeTable: poisonedTable })
  assert.doesNotMatch(JSON.stringify(fromPoisonedTable), /ONLY_719|display:none/)
  assert.match(fromPoisonedTable.skeletonHtml, /\{\{item\}\}/)
  assert.doesNotMatch(fromPoisonedTable.skeletonHtml, /\{\{heading\}\}/)

  // 脱敏产物可直接通过 Task 1 模板规范校验
  const validSpec = normalizePersonalTemplateSpec({
    deckStyle: 'editorial',
    layouts: [{
      role: 'interior',
      pattern: 'steps-river',
      regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }],
    }],
    exemplars: [packMountain, packVinyl, fromDom],
  })
  assert.equal(validSpec.exemplars.length, 3)
})

test('高危脱敏回归：SVG 逐属性语法、CSS 值语法与转义分号拦截、:not/:where 选择器校验、defs 内二维码拦截及 DOM 节点表前置属性净化', () => {
  // 1. SVG 属性值严格按数值/坐标/枚举/函数语法校验，绝不放行任意标识符
  const svgAttrLeak = rebuildSafeExemplar({
    role: 'cover',
    rawHtml: `
      <main class="cd-main">
        <h1>标题</h1>
        <svg viewBox="0 0 944 240" width="ONLY_719_SVG_ATTR" height="240" preserveAspectRatio="ONLY_719_PAR">
          <g transform="translate(10, 20) ONLY_719_FN(1, 2)">
            <path d="M0 190 Q240 110 480 164 T944 132 L944 240 L0 240 Z"
              fill="var(--xhs-accent)"
              stroke-width="ONLY_719_STROKE"
              stroke-linecap="ONLY_719_CAP"
              stroke-dasharray="ONLY_719_DASH"
              fill-opacity="0.25" />
          </g>
        </svg>
      </main>
    `,
  })
  assert.doesNotMatch(JSON.stringify(svgAttrLeak), /ONLY_719/i)
  assert.match(svgAttrLeak.skeletonHtml, /viewBox="0 0 944 240"/)
  assert.match(svgAttrLeak.skeletonHtml, /height="240"/)
  assert.match(svgAttrLeak.skeletonHtml, /fill-opacity="0\.25"/)
  const revalidatedSpec = normalizePersonalTemplateSpec({
    deckStyle: 'editorial',
    layouts: [{ role: 'cover', pattern: 'hero', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] }],
    exemplars: [{
      role: 'cover',
      skeletonHtml: '<main class="cd-main"><h1>{{heading}}</h1><svg viewBox="0 0 100 100" width="ONLY_719_DIRECT"><path d="M0 50 L100 50 L100 100 L0 100 Z" stroke-width="ONLY_719_DIRECT_STROKE" /></svg></main>',
    }],
  })
  assert.doesNotMatch(JSON.stringify(revalidatedSpec), /ONLY_719/i)

  // 2. CSS 属性值白名单、\3b 转义分号注入拦截与 :not/:where 内部选择器白名单
  const cssBypass = rebuildSafeExemplar({
    role: 'interior',
    rawHtml: `
      <main class="cd-main ONLY_719-box">
        <h1 style="width:ONLY_719_VALUE; color:red\\3b --xhs-accent:ONLY_719_CSS; padding:16px">标题</h1>
      </main>
    `,
    pageCss: `
      .ONLY_719-box:not(ONLY_719_SELECTOR) { border: 1px solid #111111; }
      .ONLY_719-box:where(ONLY_719_TAG) { margin: 8px; }
      .ONLY_719-box:not(.cd-footer) {
        width: ONLY_719_WIDTH;
        color: #111111\\3b --xhs-ink: ONLY_719_INJECT;
        border-top: 2px solid var(--xhs-accent);
      }
    `,
  })
  assert.doesNotMatch(JSON.stringify(cssBypass), /ONLY_719/i)
  assert.match(cssBypass.skeletonHtml, /style="padding:16px"/)
  assert.match(cssBypass.pageCss, /border-top:\s*2px solid var\(--xhs-accent\)/)
  assert.doesNotMatch(sanitizeInlineStyle('color:red\\3b --xhs-private:ONLY_719_CSS; padding:8px'), /ONLY_719_CSS/)

  // 3. <defs> (<pattern> / <mask> / <clipPath>) 内的密集方块或正交二维码路径同样整组舍弃，而合法单圆点网点 pattern 保留
  const defsQrRects = Array.from({ length: 25 }, (_, i) => (
    `<rect x="${(i % 5) * 10}" y="${Math.floor(i / 5) * 10}" width="6" height="6" fill="#000" />`
  )).join('')
  const defsQrPack = rebuildSafeExemplar({
    role: 'end',
    rawHtml: `
      <main class="cd-main">
        <h1>扫码</h1>
        <svg viewBox="0 0 200 200">
          <defs><pattern id="qr-pat" width="50" height="50" patternUnits="userSpaceOnUse">${defsQrRects}</pattern></defs>
          <rect x="0" y="0" width="200" height="200" fill="url(#qr-pat)" />
        </svg>
      </main>
    `,
  })
  assert.doesNotMatch(defsQrPack.skeletonHtml, /<svg\b|<rect\b|<pattern\b/i)

  const safeDotPatternPack = rebuildSafeExemplar({
    role: 'cover',
    rawHtml: `
      <main class="cd-main">
        <h1>网点</h1>
        <svg viewBox="0 0 400 240">
          <defs>
            <pattern id="riso-dot" width="12" height="12" patternUnits="userSpaceOnUse">
              <circle cx="6" cy="6" r="2.5" fill="var(--xhs-accent)" fill-opacity="0.3" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="400" height="240" fill="url(#riso-dot)" />
        </svg>
      </main>
    `,
  })
  assert.match(safeDotPatternPack.skeletonHtml, /<pattern id="xt-d1"/)
  assert.match(safeDotPatternPack.skeletonHtml, /fill="url\(#xt-d1\)"/)

  // 4. extractDomNodeTable 在浏览器提取阶段即生成受限属性表，绝不携带 data-secret / onclick / 原始类名或非法样式值
  const dirtyDom = {
    nodeType: 1,
    tagName: 'DIV',
    className: 'xhs-artboard',
    attributes: [],
    style: { display: 'flex', visibility: 'visible', opacity: '1' },
    childNodes: [
      {
        nodeType: 1,
        tagName: 'MAIN',
        className: 'cd-main ONLY_719-secret-class',
        attributes: [
          { name: 'class', value: 'cd-main ONLY_719-secret-class' },
          { name: 'data-secret', value: 'ONLY_719_ATTR' },
          { name: 'onclick', value: 'ONLY_719_CLICK()' },
          { name: 'id', value: 'ONLY_719_ID' },
          { name: 'style', value: 'width:ONLY_719_STYLE; padding:20px' },
        ],
        style: { display: 'flex', visibility: 'visible', opacity: '1' },
        childNodes: [
          {
            nodeType: 1,
            tagName: 'H1',
            className: '',
            attributes: [{ name: 'title', value: 'ONLY_719_TITLE' }],
            style: { display: 'block', visibility: 'visible', opacity: '1' },
            childNodes: [{ nodeType: 3, textContent: 'ONLY_719 正文' }],
          },
        ],
      },
    ],
  }
  const nodeTable = extractDomNodeTable(dirtyDom, { getStyle: el => el.style })
  assert.doesNotMatch(JSON.stringify(nodeTable), /ONLY_719|data-secret|onclick/i)
  assert.equal(nodeTable.children[0].attrs.class, 'cd-main xt-c1')
  assert.equal(nodeTable.children[0].attrs.style, 'padding:20px')

  // 关键字拼接数字（如 auto719 / red719）同样必须被 CSS 值语法拒绝，且受限 nodeTable 跨端 JSON 往返可无损二次重建
  const keywordNumBypass = rebuildSafeExemplar({
    role: 'interior',
    rawHtml: '<main class="cd-main"><p style="width:auto719; color:red719; margin:12px">正文</p></main>',
  })
  assert.doesNotMatch(keywordNumBypass.skeletonHtml, /719/)
  assert.match(keywordNumBypass.skeletonHtml, /style="margin:12px"/)

  const roundTripped = rebuildSafeExemplar({
    role: 'interior',
    nodeTable: JSON.parse(JSON.stringify(nodeTable)),
    pageCss: '.xhs-artboard .xt-c1 { gap: 16px; }',
  })
  assert.match(roundTripped.skeletonHtml, /class="cd-main xt-c1"/)
  assert.match(roundTripped.pageCss, /\.xhs-artboard \.xt-c1 \{ gap:\s*16px; \}/)

  // 5. SVG paint 中的 var(--*) 必须严格限制在 ALLOWED_CSS_CUSTOM_VARS 白名单内，阻断 var(--xhs-only-719-secret) 泄漏
  const paintVarLeak = rebuildSafeExemplar({
    role: 'cover',
    rawHtml: '<main class="cd-main"><h1>标题</h1><svg viewBox="0 0 100 100"><path d="M0 50 L100 50 L100 100 L0 100 Z" fill="var(--xhs-only-719-secret)" stroke="var(--xhs-accent, #127C64)" /></svg></main>',
  })
  assert.doesNotMatch(JSON.stringify(paintVarLeak), /only-719|ONLY_719/i)
  assert.match(paintVarLeak.skeletonHtml, /stroke="var\(--xhs-accent, #127C64\)"/)

  const directSpecPaintLeak = normalizePersonalTemplateSpec({
    deckStyle: 'editorial',
    layouts: [{ role: 'cover', pattern: 'hero', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] }],
    exemplars: [{
      role: 'cover',
      skeletonHtml: '<main class="cd-main"><h1>{{heading}}</h1><svg viewBox="0 0 100 100"><path d="M0 50 L100 50 L100 100 L0 100 Z" fill="var(--xhs-only-719-secret)" stroke="var(--xhs-accent)" /></svg></main>',
    }],
  })
  assert.doesNotMatch(JSON.stringify(directSpecPaintLeak), /only-719|ONLY_719/i)
  assert.match(directSpecPaintLeak.exemplars[0].skeletonHtml, /stroke="var\(--xhs-accent\)"/)

  // 6. 子选择器（>）、相邻/通用兄弟选择器（+ / ~）与多分支 :where(.bar, .baz) / :not(.bar, .baz) 完整保留，非法分支仍拒绝
  assert.match(sanitizeTemplateCss('.foo>p { margin:8px }'), /\.xhs-artboard \.xt-c1 > p \{ margin:\s*8px; \}/)
  assert.match(sanitizeTemplateCss('.foo > p { margin:8px }'), /\.xhs-artboard \.xt-c1 > p \{ margin:\s*8px; \}/)
  assert.match(sanitizeTemplateCss('.foo + p { margin:8px }'), /\.xhs-artboard \.xt-c1 \+ p \{ margin:\s*8px; \}/)
  assert.match(sanitizeTemplateCss('.foo ~ p { margin:8px }'), /\.xhs-artboard \.xt-c1 ~ p \{ margin:\s*8px; \}/)
  assert.equal(sanitizeTemplateCss('.foo > + p { margin:8px }'), '')
  assert.equal(sanitizeTemplateCss('.foo > { margin:8px }'), '')
  assert.match(
    sanitizeTemplateCss('.foo:where(.bar,.baz) { margin:8px }'),
    /\.xhs-artboard \.xt-c1:where\(\.xt-c2, \.xt-c3\) \{ margin:\s*8px; \}/,
  )
  assert.equal(sanitizeTemplateCss('.foo:where(.bar, ONLY_719_BAD) { margin:8px }'), '')
})

test('Task 8: 零依赖 SVG 样张严格使用受控原语、显式展开主题色、缺角色不伪造、支持空白退色板与宿主二级校验', async () => {
  const previewSrc = await readFile(new URL('../src/xhs-template-preview.js', import.meta.url), 'utf8')
  assert.doesNotMatch(previewSrc, /from\s+['"]node:/)
  assert.doesNotMatch(previewSrc, /from\s+['"]\.\.\/client\//)

  const exemplarPack = rebuildSafeExemplar({
    role: 'interior',
    kind: 'steps',
    pattern: 'steps-river',
    topology: 'header+main+svg+footer',
    rawHtml: `
      <header class="cd-header"><span>ONLY_719 栏目</span><span>02 / 08</span></header>
      <main class="cd-main">
        <h1>ONLY_719 标题</h1>
        <p>ONLY_719 正文</p>
        <img src="https://private.invalid/ONLY_719.png" alt="ONLY_719" />
        <svg viewBox="0 0 944 240">
          <defs>
            <linearGradient id="ONLY_719-g" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--xhs-accent)" stop-opacity="0.35" />
              <stop offset="100%" stop-color="var(--xhs-bg)" stop-opacity="0.05" />
            </linearGradient>
          </defs>
          <path d="M0 190 Q240 100 480 160 T944 130 L944 240 L0 240 Z" fill="url(#ONLY_719-g)" />
          <circle cx="810" cy="54" r="22" fill="var(--xhs-accent-2)" />
        </svg>
      </main>
    `,
  })

  const spec = normalizePersonalTemplateSpec({
    deckStyle: 'editorial',
    tweaks: {
      preset: 'emerald',
      surface: '#F6FAF8',
      cardBg: '#FFFFFF',
      ink: '#10231F',
      accent: '#127C64',
      accent2: '#C84B36',
      radius: 6,
      font: 'serif',
    },
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
    type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
    grid: { left: 68, width: 944, header: true, folio: 'top-right' },
    layouts: [
      {
        role: 'interior',
        pattern: 'steps-river',
        topology: 'header+main+svg+footer',
        regions: [
          { slot: 'header', box: [0.06, 0.04, 0.88, 0.05] },
          { slot: 'title', box: [0.06, 0.12, 0.88, 0.14] },
          { slot: 'body', box: [0.06, 0.29, 0.88, 0.24] },
          { slot: 'image', box: [0.06, 0.55, 0.88, 0.18] },
          { slot: 'art', box: [0.06, 0.75, 0.88, 0.18] },
        ],
      },
      {
        role: 'end',
        pattern: 'question-landscape-note',
        regions: [
          { slot: 'title', box: [0.06, 0.12, 0.88, 0.22] },
          { slot: 'art', box: [0.06, 0.41, 0.88, 0.29] },
          { slot: 'action', optional: true, box: [0.06, 0.75, 0.88, 0.13] },
        ],
      },
    ],
    exemplars: [exemplarPack],
  })

  // 缺 cover 角色时不伪造 cover 样张
  const previews = renderTemplatePreviews(spec)
  assert.deepEqual(Object.keys(previews), ['interior', 'end'])

  const svg = previews.interior
  assert.match(svg, /viewBox="0 0 1080 1440"/)
  assert.doesNotMatch(svg, /ONLY_719|private\.invalid|<image|<foreignObject|<text\b|<tspan\b|<script\b|<style\b|<a\b|href=|var\(--/i)
  // 主题色与双强调色已显式展开，且主插画路径保留
  assert.match(svg, /#F6FAF8/i)
  assert.match(svg, /#127C64/i)
  assert.match(svg, /#C84B36/i)
  assert.match(svg, /<path\b/)
  assert.match(svg, /<circle\b/)

  // 相同 spec 重建字节级一致，且通过宿主二级校验
  assert.equal(renderSafeSvg(spec.layouts[0], spec), svg)
  const verified = validateSafePreviewSvg(svg)
  assert.equal(verified.ok, true)
  assert.match(verified.svg, /viewBox="0 0 1080 1440"/)

  // 空白/无区域退化为安全色板样张
  const blankFallback = renderSafeSvg({ role: 'cover', regions: [] }, spec)
  assert.match(blankFallback, /viewBox="0 0 1080 1440"/)
  assert.match(blankFallback, /#F6FAF8/i)
  assert.match(blankFallback, /#127C64/i)
  assert.equal(validateSafePreviewSvg(blankFallback).ok, true)

  // 宿主二级校验拒绝脚本、外链、跳转、text、未知属性与密集二维码方块
  const badSvgs = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><script>alert(1)</script><rect width="1080" height="1440" fill="#fff"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><a href="https://evil.invalid"><rect width="100" height="100" fill="#000"/></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><image href="https://evil.invalid/a.png" width="100" height="100"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><text x="10" y="20">ONLY_719</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><rect width="100" height="100" fill="#000" onclick="alert(1)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><rect width="100" height="100" fill="#000" data-leak="ONLY_719"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500"><rect width="500" height="500" fill="#fff"/></svg>',
  ]
  for (const bad of badSvgs) {
    assert.equal(validateSafePreviewSvg(bad).ok, false, `should reject: ${bad}`)
  }

  // 缺失 defs 引用或被剥离 style 填充的矢量图形回退到主题强调色半透明填充，不退化为 SVG 默认纯黑实心圆
  const unreferencedSpec = {
    deckStyle: 'editorial',
    palette: { paper: '#FBF8EF', ink: '#1A160D', primary: '#96590A' },
    layouts: [{
      role: 'interior',
      pattern: 'art-dot',
      regions: [{ slot: 'art', box: [0.3, 0.55, 0.4, 0.3] }],
    }],
    exemplars: [{
      role: 'interior',
      pattern: 'art-dot',
      skeletonHtml: '<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="80" fill="url(#missing-pattern)" /><circle cx="50" cy="50" r="20" stroke="#96590A" /></svg>',
    }],
  }
  const safeArtSvg = renderSafeSvg(unreferencedSpec.layouts[0], unreferencedSpec)
  assert.doesNotMatch(safeArtSvg, /url\(#missing-pattern\)/)
  assert.match(safeArtSvg, /<circle[^>]*cx="100"[^>]*fill="#96590A"[^>]*fill-opacity="0\.22"/i)
  assert.match(safeArtSvg, /<circle[^>]*cx="50"[^>]*fill="none"/i)
})

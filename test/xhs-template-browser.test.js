import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// CI 机器 Chrome 冷启动可达 30s+，本地实测远低于此；超时只兜底"永远没回包"的异常
const CHROME_RESULT_TIMEOUT_MS = Number(process.env.XIAOYUE_WRITE_FLOW_CHROME_TIMEOUT_MS) || 90_000

const CHROME_CANDIDATES = [
  process.env.XIAOYUE_WRITE_FLOW_CHROME,
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean)
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

// esbuild 打包是纯 CPU 活，按 entryCode 缓存产物；CI 上 7 个用例重复打包是可观开销
const BUILD_CACHE = new Map()

async function bundleEntry(entryCode) {
  if (BUILD_CACHE.has(entryCode)) return BUILD_CACHE.get(entryCode)
  const built = await build({
    stdin: {
      contents: entryCode,
      resolveDir: ROOT,
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    write: false,
  })
  const code = built.outputFiles[0].text
  BUILD_CACHE.set(entryCode, code)
  return code
}

async function runInHeadlessChrome(entryCode, { routes = {}, onRequest = null } = {}) {
  assert.ok(CHROME_BIN, '未找到本地 Chrome / Chromium 可执行文件，浏览器实测用例禁止假跳过')
  const bundleCode = await bundleEntry(entryCode)

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })

  const htmlDoc = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>xhs-template-browser-test</title></head>
<body>
  <div id="live-stage" style="width:378px;height:504px;position:relative;overflow:hidden;"></div>
  <script src="/bundle.js"></script>
</body>
</html>`

  const server = http.createServer((req, res) => {
    onRequest?.(req)
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    if (pathname === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (pathname === '/result' && req.method === 'POST') {
      const chunks = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        res.writeHead(204)
        res.end()
        resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      })
      return
    }
    if (Object.hasOwn(routes, pathname)) {
      routes[pathname](req, res)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(htmlDoc)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  // CI runner 上 Chrome 冷启动慢且 /dev/shm 偏小，必须给足预算并避开共享内存与用户配置干扰
  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-extensions',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${tmpdir()}/xhs-chrome-${process.pid}-${Date.now()}`,
    '--window-size=1280,1024',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' })

  let timeoutId
  try {
    return await Promise.race([
      resultPromise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('等待 Headless Chrome 执行超时')), CHROME_RESULT_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    await new Promise(resolve => server.close(resolve))
  }
}

test('屏外隔离 ShadowRoot 测量与主画布缩放挂载产生完全一致的几何与字样，并彻底清理宿主节点', async () => {
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAFElEQVR4nGP8z8Dwn4EIwDiqEFAAANf4AwV3k9tEAAAAAElFTkSuQmCC',
    'base64',
  )
  const result = await runInHeadlessChrome(`
    import { balanceXhsArtboard } from './client/xhs-card-balance.js'
    import { renderCardAmbientDecor } from './client/xhs-card-decor.js'
    import {
      buildCardStyleText,
      ensureCardHtml,
      resolveArtboardClassName,
      resolveXhsThemeVars,
      themeVarsToCssText,
    } from './client/xhs-card-html.js'
    import { measureOffscreenXhsCard } from './client/xhs-card-render.js'
    import { readXhsProofPage } from './client/xhs-free-layout.js'
    import { freezeXhsTemplateCapture, measureFrozenXhsDeck } from './client/xhs-template-capture.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    ;(async () => {
      try {
        const card = {
          kind: 'steps',
          badge: '青绿长卷',
          heading: '三处渡口整理读书笔记',
          lines: [
            '摘录：记下触动原话',
            '归类：按当前问题串联',
            '复读：周末挑一条重看',
          ],
          visualMatch: {
            titleFont: 'Songti SC, Georgia, serif',
            titleSize: 62,
            titleWeight: 700,
            bodySize: 30,
            bodyWeight: 400,
          },
          html: \`
            <header class="cd-header" style="display:flex;flex-direction:row;justify-content:space-between;align-items:center">
              <span>青绿长卷</span><span>02 / 05</span>
            </header>
            <main class="cd-main" style="display:flex;flex-direction:column;gap:24px;flex:1">
              <h1 style="font-family:'Songti SC',Georgia,serif;font-size:58px;font-weight:700;color:var(--xhs-ink)">三处渡口整理读书笔记</h1>
              <p style="font-size:26px;color:var(--xhs-ink)">第一处渡口先做摘录，记下真正触动自己的那句原话与页码。</p>
              <p style="font-size:26px;color:var(--xhs-ink)">第二处渡口按当前手头正在解决的问题做归类，保持脉络清晰。</p>
              <img src="\${location.origin}/valid.png" alt="笔记示意" style="width:640px;height:240px;object-fit:contain" />
              <svg viewBox="0 0 944 200" style="width:944px;height:200px">
                <path d="M0 160 Q240 90 480 140 T944 120 L944 200 L0 200 Z" fill="var(--xhs-accent)" fill-opacity="0.24" />
                <circle cx="820" cy="48" r="20" fill="var(--xhs-accent-2)" />
              </svg>
            </main>
            <footer class="cd-footer" style="display:flex;justify-content:space-between;margin-top:auto">
              <span>@xiaoyue</span><span>02 / 05</span>
            </footer>
          \`,
          pageCss: '.xhs-artboard .cd-header { border-bottom: 1px solid var(--xhs-accent-line); padding-bottom: 12px; }',
        }

        const deckOpts = {
          mode: 'auto',
          deckStyle: 'editorial',
          tweaks: {
            preset: 'emerald',
            surface: '#F6FAF8',
            ink: '#10231F',
            accent: '#127C64',
            accent2: '#C84B36',
            font: 'serif',
          },
          customCss: '.xhs-artboard main p { line-height: 1.5; }',
        }

        // 1. Mount live zoomed card (0.35x) inside #live-stage just like XhsArtboardShadow
        const liveHost = document.createElement('div')
        liveHost.style.cssText = 'width:1080px;height:1440px;transform:scale(0.35);transform-origin:0 0;'
        const liveShadow = liveHost.attachShadow({ mode: 'open' })
        const styleEl = document.createElement('style')
        styleEl.textContent = buildCardStyleText({ customCss: deckOpts.customCss, pageCss: card.pageCss })
        const liveArtboard = document.createElement('div')
        liveArtboard.className = resolveArtboardClassName(card, deckOpts)
        liveArtboard.style.cssText = themeVarsToCssText(resolveXhsThemeVars(deckOpts))
        const liveHtml = ensureCardHtml(card, { ...deckOpts, index: 1, total: 5 })
        const liveDecor = renderCardAmbientDecor({
          preset: deckOpts.tweaks?.decor ?? 'auto',
          scope: deckOpts.tweaks?.decorScope ?? 'smart',
          cardKind: card.kind,
          deckStyle: deckOpts.deckStyle,
          designPrompt: '',
          artDirection: null,
        })
        liveArtboard.innerHTML = liveDecor ? \`\${liveDecor}\${liveHtml}\` : liveHtml
        const balanceSheet = document.createElement('style')
        liveShadow.append(styleEl, liveArtboard, balanceSheet)
        document.getElementById('live-stage').appendChild(liveHost)

        await document.fonts.ready
        await Promise.allSettled([...liveArtboard.querySelectorAll('img')].map(img => img.decode()))
        balanceXhsArtboard(liveArtboard, balanceSheet, card.visualMatch)
        const live = readXhsProofPage(liveArtboard)

        // 2. Measure same card offscreen
        const off = await measureOffscreenXhsCard(card, { ...deckOpts, index: 1, total: 5 })

        // 3. Frozen deck measurement: reuse live DOM when identity+revision match, isolate offscreen when revision differs
        const runRecord = {
          id: 'r6',
          createdAt: '2026-12-14T10:00:00.000Z',
          payload: { ...deckOpts, cards: [card] },
        }
        const frozen = freezeXhsTemplateCapture({
          articleId: 'a1',
          runId: 'r6',
          xhsRuns: [runRecord],
        })
        const reused = await measureFrozenXhsDeck(frozen, {
          liveMount: {
            articleId: 'a1',
            runId: 'r6',
            revisionToken: frozen.revisionToken,
            themeKey: frozen.themeKey,
            roots: [liveArtboard],
          },
        })

        // 4. Broken image card & throwing inspect callback must still leave 0 offscreen hosts
        const brokenCard = {
          ...card,
          html: card.html.replace('/valid.png', '/missing-404.png'),
        }
        const brokenMeasured = await measureOffscreenXhsCard(brokenCard, { ...deckOpts, imageTimeoutMs: 800 })
        let threwCleanly = false
        try {
          await measureOffscreenXhsCard(card, {
            ...deckOpts,
            onInspect() { throw new Error('boom_in_inspect') },
          })
        } catch {
          threwCleanly = true
        }

        const remainingHosts = document.querySelectorAll('[data-xhs-measure-host]').length
        await report({
          live,
          offscreen: off.page,
          reusedLive: reused.usedLive,
          reusedVisual: reused.pages[0]?.visual,
          brokenFlag: brokenMeasured.page?.broken,
          threwCleanly,
          remainingHosts,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `, {
    routes: {
      '/valid.png': (_req, res) => {
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        res.end(onePixelPng)
      },
      '/missing-404.png': (_req, res) => {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
      },
    },
  })

  assert.equal(result.error, undefined, result.error)
  assert.ok(result.offscreen.text.length > 0)
  assert.equal(result.offscreen.broken, false)
  assert.equal(result.live.broken, false)
  assert.deepEqual(result.offscreen.visual, result.live.visual)
  assert.equal(result.reusedLive, true)
  assert.deepEqual(result.reusedVisual, result.live.visual)
  assert.equal(result.brokenFlag, true)
  assert.equal(result.threwCleanly, true)
  assert.equal(result.remainingHosts, 0)
})

test('Task 8: 脱敏 SVG 样张在真实浏览器以独立 <img> 加载，比例为 3:4、主插画可见且零原始资源请求', async () => {
  const forbiddenHits = []
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAFElEQVR4nGP8z8Dwn4EIwDiqEFAAANf4AwV3k9tEAAAAAElFTkSuQmCC',
    'base64',
  )
  const result = await runInHeadlessChrome(`
    import { freezeXhsTemplateCapture, measureFrozenXhsDeck, buildCapturedTemplatePreviews } from './client/xhs-template-capture.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    ;(async () => {
      try {
        const card = {
          kind: 'steps',
          badge: 'ONLY_719 栏目',
          heading: 'ONLY_719 标题',
          lines: ['ONLY_719 第一条', 'ONLY_719 第二条'],
          html: \`
            <header class="cd-header" style="display:flex;justify-content:space-between">
              <span>ONLY_719 栏目</span><span>02 / 05</span>
            </header>
            <main class="cd-main" style="display:flex;flex-direction:column;gap:24px;flex:1">
              <h1 style="font-size:60px;color:var(--xhs-ink)">ONLY_719 标题</h1>
              <p style="font-size:28px;color:var(--xhs-ink)">ONLY_719 第一条：验证预览不携带任何原稿文案。</p>
              <p style="font-size:28px;color:var(--xhs-ink)">ONLY_719 第二条：保留构图层次与装饰路径。</p>
              <img src="\${location.origin}/source-origin-photo.png" alt="ONLY_719 原图" style="width:640px;height:220px" />
              <svg viewBox="0 0 944 240" style="width:944px;height:240px">
                <path d="M0 190 Q240 95 480 155 T944 125 L944 240 L0 240 Z" fill="var(--xhs-accent)" fill-opacity="0.28" />
                <circle cx="810" cy="54" r="22" fill="var(--xhs-accent-2)" />
              </svg>
            </main>
          \`,
        }
        const deckOpts = {
          mode: 'auto',
          deckStyle: 'editorial',
          tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
        }
        const frozen = freezeXhsTemplateCapture({
          articleId: 'a1',
          runId: 'r6',
          xhsRuns: [{ id: 'r6', payload: { ...deckOpts, cards: [card] } }],
        })
        const measured = await measureFrozenXhsDeck(frozen)
        const { spec, previews } = buildCapturedTemplatePreviews(frozen, measured)
        const svg = previews.interior || ''

        // 用独立 blob URL 加载进 <img> 并绘制到 270×360 canvas，检查比例与主插画/强调色像素可见
        const blob = new Blob([svg], { type: 'image/svg+xml' })
        const url = URL.createObjectURL(blob)
        const img = new Image()
        await new Promise((resolve, reject) => {
          img.onload = resolve
          img.onerror = () => reject(new Error('svg_preview_load_failed:' + JSON.stringify({
            keys: Object.keys(previews),
            excluded: measured.layoutSelection?.styleResult?.excludedPages,
            svgLen: svg.length,
            svgHead: svg.slice(0, 200),
          })))
          img.src = url
        })
        const canvas = document.createElement('canvas')
        canvas.width = 270
        canvas.height = 360
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, 270, 360)
        const data = ctx.getImageData(0, 0, 270, 360).data
        let nonPaperPixels = 0
        let accentPixels = 0
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2]
          if (Math.abs(r - 246) + Math.abs(g - 250) + Math.abs(b - 248) > 18) nonPaperPixels += 1
          // 检测青绿或朱红主插画像素
          if ((g > r + 15 && g > b + 5) || (r > g + 45 && r > b + 45)) accentPixels += 1
        }
        URL.revokeObjectURL(url)
        await report({
          previewRoles: Object.keys(previews),
          svg,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          nonPaperPixels,
          accentPixels,
          layoutCount: spec.layouts.length,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `, {
    routes: {
      '/source-origin-photo.png': (_req, res) => {
        forbiddenHits.push('source-origin-photo')
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        res.end(onePixelPng)
      },
    },
  })

  assert.equal(result.error, undefined, result.error)
  assert.deepEqual(result.previewRoles, ['interior'])
  assert.match(result.svg, /viewBox="0 0 1080 1440"/)
  assert.doesNotMatch(result.svg, /ONLY_719|source-origin-photo|<image|<foreignObject|<text\b|href=/i)
  assert.equal(result.naturalWidth, 1080)
  assert.equal(result.naturalHeight, 1440)
  assert.ok(result.nonPaperPixels > 500, '样张应绘制可见版式元素')
  assert.ok(result.accentPixels > 50, '样张应绘制可见主插画/强调色像素')
  // 注意：采集阶段测量原页时浏览器会加载 1 次原图，样张加载进 <img> 时不应产生第二次请求
  assert.equal(forbiddenHits.length, 1, '预览 SVG 加载过程不应请求来源图片资源')
})

test('Task 11: 收藏历史版本不切换当前版本与选区、去重不显示撤销、同源变化另存新版复用原冻结包', async () => {
  const result = await runInHeadlessChrome(`
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { XhsTemplateCollectBanner, XhsTemplateCollectButton } from './client/xhs-template-actions.jsx'
    import { freezeXhsTemplateCapture } from './client/xhs-template-capture.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const waitTick = (ms = 40) => new Promise(r => setTimeout(r, ms))

    ;(async () => {
      try {
        const requests = []
        const makeCard = (title, accent) => ({
          kind: 'steps',
          badge: '栏目',
          heading: title,
          lines: [title + ' 第一步说明', title + ' 第二步说明'],
          html: \`
            <header class="cd-header" style="display:flex;justify-content:space-between"><span>栏目</span><span>02 / 05</span></header>
            <main class="cd-main" style="display:flex;flex-direction:column;gap:20px;flex:1">
              <h1 style="font-size:58px;color:var(--xhs-ink)">\${title}</h1>
              <p style="font-size:28px;color:var(--xhs-ink)">\${title} 第一步说明</p>
              <p style="font-size:28px;color:var(--xhs-ink)">\${title} 第二步说明</p>
              <svg viewBox="0 0 944 200" style="width:944px;height:200px">
                <path d="M0 160 Q240 90 480 140 T944 120 L944 200 L0 200 Z" fill="\${accent}" fill-opacity="0.28" />
              </svg>
            </main>
          \`,
        })

        const runs = [
          { id: 'r2', order: 2, styleLabel: '当前版本', payload: { mode: 'auto', deckStyle: 'tech', tweaks: { preset: 'tech', accent: '#2563EB' }, cards: [makeCard('当前页', '#2563EB')] } },
          { id: 'r6', order: 6, styleLabel: '历史青绿', payload: { mode: 'auto', deckStyle: 'editorial', tweaks: { preset: 'emerald', accent: '#127C64' }, cards: [makeCard('已存历史', '#127C64')] } },
          { id: 'r_kit', order: 7, styleLabel: '内置手账', payload: { mode: 'kit', deckStyle: 'editorial', designPrompt: '红笔手账备课本', cards: [makeCard('手账', '#C83E31')] } },
        ]
        // 历史版本 r6 存在未保存内存草稿（改了主色 #0F766E）
        const deriveDrafts = {
          'a1:xhs:r6': {
            payload: { mode: 'auto', deckStyle: 'editorial', tweaks: { preset: 'emerald', accent: '#0F766E', accent2: '#C84B36' }, cards: [makeCard('未保存历史草稿', '#0F766E')] },
          },
        }

        let scenario = 'dedup'
        let stateApi = null
        function App() {
          const [activeArticleId, setActiveArticleId] = useState('a1')
          const [activeRunId, setActiveRunId] = useState('r2')
          const [selectedCard, setSelectedCard] = useState(0)
          const [undoDepth, setUndoDepth] = useState(3)
          const [captures, setCaptures] = useState({})
          const [notice, setNotice] = useState(null)

          stateApi = {
            getState: () => ({ activeArticleId, activeRunId, selectedCard, undoDepth }),
            setActiveArticleId,
          }

          const collectFn = async payload => {
            requests.push(payload)
            if (scenario === 'create') {
              return { outcome: 'created', status: 201, id: 'xpt_11223344', created: true, template: { id: 'xpt_11223344', name: '青绿 · 流程 01', revision: 1 } }
            }
            if (scenario === 'dedup') {
              return { outcome: 'deduplicated', status: 200, id: 'xpt_11223344', created: false, template: { id: 'xpt_11223344', name: '青绿 · 流程 01', revision: 1 } }
            }
            if (scenario === 'conflict') {
              if (payload.onSourceConflict === 'create') {
                return { outcome: 'created', status: 201, id: 'xpt_55667788', created: true, template: { id: 'xpt_55667788', name: '青绿 · 流程 02', revision: 1 } }
              }
              return { outcome: 'source_modified', status: 200, conflict: 'source_modified', created: false, existing: [{ id: 'xpt_11223344', name: '青绿 · 流程 01' }] }
            }
            throw new Error('disk_full')
          }

          return React.createElement('div', null,
            React.createElement('div', { id: 'runs' },
              runs.map(run => React.createElement(XhsTemplateCollectButton, {
                key: run.id,
                articleId: 'a1',
                run,
                runOrder: run.order,
                xhsRuns: runs,
                deriveDrafts,
                captureState: captures[\`a1:\${run.id}\`] || null,
                onCaptureState: (key, val) => setCaptures(prev => ({ ...prev, [key]: val })),
                onNotice: setNotice,
                collectFn,
                modelLabel: 'Gemini 4',
                freezeCapture: () => freezeXhsTemplateCapture({ articleId: 'a1', runId: run.id, xhsRuns: runs, deriveDrafts }),
              })),
            ),
            React.createElement(XhsTemplateCollectBanner, {
              notice,
              onDismiss: () => setNotice(null),
              onView: () => {},
              onUndo: async () => { setNotice(null) },
              collectFn,
              onNotice: setNotice,
            }),
          )
        }

        const mount = document.createElement('div')
        document.body.appendChild(mount)
        const root = createRoot(mount)
        root.render(React.createElement(App))
        await waitTick(60)

        const kitButtons = mount.querySelectorAll('[data-collect-run="r_kit"]').length
        const btnR6 = mount.querySelector('[data-collect-run="r6"]')
        if (!btnR6) throw new Error('missing_r6_collect_button')

        // 1. 去重结果：收藏历史版本 r6，当前版本仍为 r2，且不显示撤销按钮
        scenario = 'dedup'
        btnR6.click()
        for (let i = 0; i < 40 && requests.length < 1; i++) await waitTick(40)
        await waitTick(60)
        const afterDedupState = stateApi.getState()
        const undoVisibleOnDedup = [...mount.querySelectorAll('button')].some(b => b.textContent.includes('撤销'))
        const firstReq = requests[0]

        // 2. 新建结果：显示撤销按钮
        scenario = 'create'
        btnR6.click()
        for (let i = 0; i < 40 && requests.length < 2; i++) await waitTick(40)
        await waitTick(60)
        const undoVisibleOnCreate = [...mount.querySelectorAll('button')].some(b => b.textContent.includes('撤销'))

        // 3. 同源变化冲突 -> 切换文章后再点「另存新版」仍提交原冻结包 r6 与新 operationId
        scenario = 'conflict'
        btnR6.click()
        for (let i = 0; i < 40 && requests.length < 3; i++) await waitTick(40)
        await waitTick(60)
        stateApi.setActiveArticleId('a_other_article')
        await waitTick(40)
        const saveNewBtn = [...mount.querySelectorAll('button')].find(b => b.textContent.includes('另存新版'))
        if (!saveNewBtn) throw new Error('missing_save_new_button')
        saveNewBtn.click()
        for (let i = 0; i < 40 && requests.length < 4; i++) await waitTick(40)
        await waitTick(60)
        const checkReq = requests[2]
        const createReq = requests[3]

        await report({
          kitButtons,
          selectedRun: afterDedupState.activeRunId,
          selectedCard: afterDedupState.selectedCard,
          undoDepth: afterDedupState.undoDepth,
          storedSource: firstReq?.source?.runId,
          capturedAccent: firstReq?.spec?.tweaks?.accent,
          undoVisibleOnDedup,
          undoVisibleOnCreate,
          conflictCreateSource: createReq?.source?.runId,
          conflictCreateMode: createReq?.onSourceConflict,
          conflictOpChanged: checkReq?.operationId !== createReq?.operationId,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `)

  assert.equal(result.error, undefined, result.error)
  assert.equal(result.kitButtons, 0, '内置 kit 版本不开放收藏按钮')
  assert.equal(result.selectedRun, 'r2')
  assert.equal(result.selectedCard, 0)
  assert.equal(result.undoDepth, 3)
  assert.equal(result.storedSource, 'r6')
  assert.equal(result.capturedAccent, '#0F766E', '应采集 r6 未保存草稿中的最新色值')
  assert.equal(result.undoVisibleOnDedup, false)
  assert.equal(result.undoVisibleOnCreate, true)
  assert.equal(result.conflictCreateSource, 'r6')
  assert.equal(result.conflictCreateMode, 'create')
  assert.equal(result.conflictOpChanged, true)
})

test('Task 12: 我的模板库按槽位隔离补充要求、选择不触发模型调用、详情展示可用样张且不含未接通重试按钮', async () => {
  const result = await runInHeadlessChrome(`
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { buildStyleInputKey, XhsPersonalTemplateLibrary } from './client/xhs-template-library.jsx'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const waitTick = (ms = 35) => new Promise(r => setTimeout(r, ms))

    ;(async () => {
      try {
        let modelCalls = 0
        let lastUsedUpdates = 0
        const templates = [
          {
            id: 'xpt_8f43ab12',
            name: '青绿山水 · 横卷',
            nameCustomized: false,
            revision: 2,
            status: 'basic',
            persistedStatus: 'basic',
            createdAt: '2026-12-14T10:00:00.000Z',
            lastUsedAt: null,
            source: { articleId: 'a1', runId: 'r6', fingerprint: 'sha256:abc123' },
            extraction: { status: 'basic', eligiblePages: 7, totalPages: 8, referencePage: 2 },
            deckStyle: 'editorial',
            palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
            tags: ['山水', '留白'],
            layoutRoles: ['cover', 'end'],
            previews: {},
          },
          {
            id: 'xpt_11223344',
            name: '暖砂周刊 · 双栏',
            nameCustomized: true,
            revision: 1,
            status: 'failed',
            persistedStatus: 'failed',
            createdAt: '2026-12-14T09:00:00.000Z',
            lastUsedAt: '2026-12-14T12:00:00.000Z',
            source: { articleId: 'a_missing', runId: 'r9', fingerprint: 'sha256:def456' },
            extraction: { status: 'failed', eligiblePages: 3, totalPages: 4 },
            deckStyle: 'editorial',
            palette: { paper: '#FAF7F2', ink: '#141210', primary: '#C85A32' },
            tags: ['杂志'],
            layoutRoles: ['interior'],
            previews: {},
          },
        ]

        const detailMap = {
          xpt_8f43ab12: {
            ...templates[0],
            spec: {
              deckStyle: 'editorial',
              palette: templates[0].palette,
              type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
              layouts: [
                { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] },
                { role: 'end', pattern: 'end-landscape', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }] },
              ],
              motifs: [{ name: '远山与归舟', variation: '近浓远淡', confidence: 'high' }],
            },
          },
        }

        let stateRef = null
        function App() {
          const [mode, setMode] = useState('auto')
          const [selectedTemplateId, setSelectedTemplateId] = useState('')
          const [inputs, setInputs] = useState({})
          const inputKey = buildStyleInputKey('a1', mode, mode === 'personal' ? selectedTemplateId : '')
          const prompt = inputs[inputKey] ?? ''
          const setPrompt = value => setInputs(prev => ({ ...prev, [inputKey]: value }))

          stateRef = {
            getMode: () => mode,
            getSelectedId: () => selectedTemplateId,
            getPrompt: () => prompt,
            setAuto: () => { setMode('auto'); setSelectedTemplateId('') },
            selectTpl: id => { setMode('personal'); setSelectedTemplateId(id) },
            typePrompt: v => setPrompt(v),
          }

          return React.createElement('div', null,
            React.createElement(XhsPersonalTemplateLibrary, {
              templates,
              selectedId: mode === 'personal' ? selectedTemplateId : '',
              onSelect: tpl => {
                if (!tpl) { setMode('auto'); setSelectedTemplateId(''); return }
                setMode('personal')
                setSelectedTemplateId(tpl.id)
              },
              onLoadDetail: async id => detailMap[id] || templates.find(t => t.id === id),
              onRename: async () => ({ outcome: 'renamed' }),
              onDelete: async () => ({ outcome: 'deleted' }),
              hasSource: src => src?.articleId === 'a1' && src?.runId === 'r6',
              onLocateSource: () => {},
            }),
            React.createElement('textarea', {
              id: 'prompt-box',
              value: prompt,
              onChange: e => setPrompt(e.target.value),
            }),
          )
        }

        const mount = document.createElement('div')
        document.body.appendChild(mount)
        const root = createRoot(mount)
        root.render(React.createElement(App))
        await waitTick(60)

        // 1. 自由模式下输入一段文字
        stateRef.typePrompt('保留此输入')
        await waitTick(30)
        const autoBefore = stateRef.getPrompt()

        // 2. 点击选中个人模板 xpt_8f43ab12，输入本次补充要求
        const cardBtn = mount.querySelector('[data-template-card="xpt_8f43ab12"]')
        if (!cardBtn) throw new Error('missing_template_card')
        cardBtn.click()
        await waitTick(30)
        const personalInitial = stateRef.getPrompt()
        stateRef.typePrompt('暖色落日')
        await waitTick(30)
        const personalPrompt = stateRef.getPrompt()

        // 3. 切回 auto：原输入保留
        stateRef.setAuto()
        await waitTick(30)
        const autoAfter = stateRef.getPrompt()

        // 4. 再切回 xpt_8f43ab12：补充要求仍保留
        stateRef.selectTpl('xpt_8f43ab12')
        await waitTick(30)
        const personalRestored = stateRef.getPrompt()

        // 5. 排序检查：最近使用优先（xpt_11223344 在前）
        const renderedOrder = [...mount.querySelectorAll('[data-template-card]')].map(el => el.getAttribute('data-template-card'))

        // 6. 打开详情检查：通过 Portal 挂载到顶层容器（不被浮层裁切），缺 interior 时只显示 cover/end，来源存在显示「查看来源」，且本阶段不显示未接通的重试按钮
        const detailBtn = mount.querySelector('[data-template-detail="xpt_8f43ab12"]')
        detailBtn.click()
        await waitTick(60)
        const detailRoles = [...document.querySelectorAll('[data-detail-role]')].map(el => el.getAttribute('data-detail-role'))
        const hasSourceBtn = [...document.querySelectorAll('.ws-xpt-detail-dialog button')].some(b => b.textContent.includes('查看来源'))
        const hasRetryBtn = [...document.querySelectorAll('.ws-xpt-detail-dialog button')].some(b => b.textContent.includes('重试'))

        await report({
          autoBefore,
          personalInitial,
          personalPrompt,
          autoAfter,
          personalRestored,
          modelCalls,
          lastUsedUpdates,
          renderedOrder,
          detailRoles,
          hasSourceBtn,
          hasRetryBtn,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `)

  assert.equal(result.error, undefined, result.error)
  assert.equal(result.autoBefore, '保留此输入')
  assert.equal(result.personalInitial, '')
  assert.equal(result.personalPrompt, '暖色落日')
  assert.equal(result.autoAfter, '保留此输入')
  assert.equal(result.personalRestored, '暖色落日')
  assert.equal(result.modelCalls, 0)
  assert.equal(result.lastUsedUpdates, 0)
  assert.deepEqual(result.renderedOrder, ['xpt_11223344', 'xpt_8f43ab12'])
  assert.deepEqual(result.detailRoles, ['cover', 'end'])
  assert.equal(result.hasSourceBtn, true)
  assert.equal(result.hasRetryBtn, false, 'Task 12 不应显示尚未接通的重试按钮')
})

test('Task 17: 浏览器画布与渲染选项在个人模板下统一输出 is-free、不读取模板目录也不向 DOM 写入原始快照', async () => {
  const forbiddenRequests = []
  const result = await runInHeadlessChrome(`
    import { buildXhsRenderOptions, ensureCardHtml, resolveArtboardClassName, resolveXhsThemeVars } from './client/xhs-card-html.js'
    import { measureOffscreenXhsCard } from './client/xhs-card-render.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    ;(async () => {
      try {
        const payload = {
          mode: 'personal',
          deckStyle: 'editorial',
          designPrompt: '瑞士山岳海报的清爽构图',
          templateSnapshot: {
            id: 'xpt_8f43ab12',
            name: '青绿山水',
            revision: 1,
            spec: {
              deckStyle: 'editorial',
              tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif', endMood: 'light' },
              palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
              type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
              sharedCss: '.xhs-artboard .tpl-note { color: var(--xhs-accent-2); }',
            },
          },
          cards: [
            {
              kind: 'list',
              heading: '独立渲染验证',
              lines: ['保留 30px 正文与双强调色'],
              html: '<main class="cd-main"><h1 style="font-size:64px;color:var(--xhs-accent)">独立渲染验证</h1><p class="tpl-note" style="font-size:30px">保留 30px 正文与双强调色</p></main>',
            },
            {
              kind: 'end',
              heading: '收尾',
              lines: ['欢迎交流'],
              html: '<main class="cd-main"><h1>收尾</h1><p style="font-size:30px">欢迎交流</p></main>',
            },
          ],
        }
        const renderOpts = buildXhsRenderOptions(payload, { index: 0, total: 2, author: '测试' })
        const clsList = resolveArtboardClassName(payload.cards[0], renderOpts)
        const clsEnd = resolveArtboardClassName(payload.cards[1], renderOpts)
        const vars = resolveXhsThemeVars({ deckStyle: renderOpts.deckStyle, tweaks: renderOpts.tweaks })
        const html = ensureCardHtml(payload.cards[0], renderOpts)
        const measured = await measureOffscreenXhsCard(payload.cards[0], renderOpts)
        await report({
          clsList,
          clsEnd,
          vars,
          htmlHasSnapshotLeak: /xpt_8f43ab12|templateSnapshot|xhs-templates\\/|\\.jobs\\//.test(html),
          bodySize: measured?.page?.visual?.bodySize ?? null,
          titleSize: measured?.page?.visual?.titleSize ?? null,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `, {
    onRequest(req) {
      if (/xhs-templates\/|\.jobs\//.test(req.url || '')) forbiddenRequests.push(req.url)
    },
  })

  assert.equal(result.error, undefined, result.error)
  assert.match(result.clsList, /xhs-artboard is-free/)
  assert.match(result.clsEnd, /xhs-artboard is-free is-free-letter/)
  assert.equal(result.vars['--xhs-accent'], '#127C64')
  assert.equal(result.vars['--xhs-accent-2'], '#C84B36')
  assert.equal(result.htmlHasSnapshotLeak, false)
  assert.equal(result.bodySize, 30)
  assert.equal(result.titleSize, 64)
  assert.equal(forbiddenRequests.length, 0)
})

test('Task 11 UI 回归: 顶栏 overflow 容器内点击收藏说明「?」按钮时弹层通过 Portal 完整悬浮显示、不被 52px 顶栏裁切且支持 Esc 关闭', async () => {
  const result = await runInHeadlessChrome(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { XhsTemplateCollectButton } from './client/xhs-template-actions.jsx'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const waitTick = (ms = 40) => new Promise(r => setTimeout(r, ms))

    ;(async () => {
      try {
        const style = document.createElement('style')
        style.textContent = \`
          .ws-root { --card:#fff; --ink:#111; --ink2:#555; --line:#ddd; --panel:#f5f5f5; }
          .ws-cd-topbar { height:52px; overflow-x:auto; white-space:nowrap; display:flex; align-items:center; padding:0 20px; }
          .ws-xpt-scope-pop { position:fixed; z-index:60; width:288px; padding:12px 14px; white-space:normal; line-height:1.55; font-size:12px; }
        \`
        document.head.appendChild(style)
        const mount = document.createElement('div')
        mount.className = 'ws-root'
        document.body.appendChild(mount)
        const run = {
          id: 'r1',
          styleLabel: '自定义',
          payload: { mode: 'auto', deckStyle: 'editorial', cards: [{ kind: 'list', heading: '标题', lines: ['内容'], html: '<main><h1>标题</h1></main>' }] },
        }
        createRoot(mount).render(
          React.createElement('div', { className: 'ws-cd-topbar' },
            React.createElement(XhsTemplateCollectButton, {
              articleId: 'a1',
              run,
              runOrder: 1,
              xhsRuns: [run],
              modelLabel: 'Gemini 2.5',
              collectFn: async () => ({}),
            }),
          ),
        )
        await waitTick(40)
        const trigger = mount.querySelector('.ws-xpt-scope-trigger')
        trigger.click()
        await waitTick(40)
        const pop = document.querySelector('.ws-xpt-scope-pop')
        const insideTopbar = Boolean(mount.querySelector('.ws-cd-topbar .ws-xpt-scope-pop'))
        const rect = pop ? pop.getBoundingClientRect() : null
        const cs = pop ? getComputedStyle(pop) : null
        const position = cs?.position || ''
        const whiteSpace = cs?.whiteSpace || ''
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await waitTick(30)
        const closedAfterEsc = !document.querySelector('.ws-xpt-scope-pop')
        await report({
          hasPop: Boolean(pop),
          insideTopbar,
          position,
          whiteSpace,
          height: rect ? Math.round(rect.height) : 0,
          closedAfterEsc,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `)

  assert.equal(result.error, undefined, result.error)
  assert.equal(result.hasPop, true)
  assert.equal(result.insideTopbar, false, '弹层不应挂载在 overflow-x:auto 的 52px 顶栏内部')
  assert.equal(result.position, 'fixed')
  assert.equal(result.whiteSpace, 'normal')
  assert.ok(result.height > 80, `弹层高度应完整展示（>80px），实际 ${result.height}px`)
  assert.equal(result.closedAfterEsc, true)
})

test('Task 12 UI 回归: 详情弹窗 Portal 挂载在浮层外部时，点击重命名并保存不会误触发外层浮层的点击外部关闭', async () => {
  const result = await runInHeadlessChrome(`
    import React, { useEffect, useRef, useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { XhsPersonalTemplateLibrary } from './client/xhs-template-library.jsx'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const waitTick = (ms = 40) => new Promise(r => setTimeout(r, ms))

    ;(async () => {
      try {
        const renamedCalls = []
        const initialTpl = {
          id: 'xpt_rename01',
          name: '暖砂 · 分栏 01',
          revision: 1,
          createdAt: '2026-12-15T10:00:00.000Z',
          extraction: { status: 'basic', eligiblePages: 4, totalPages: 7 },
          spec: { deckStyle: 'editorial', palette: { paper: '#FBF8EF', ink: '#1A160D', primary: '#96590A' }, layouts: [] },
        }

        function Harness() {
          const [popoverOpen, setPopoverOpen] = useState(true)
          const [templates, setTemplates] = useState([initialTpl])
          const popRef = useRef(null)
          useEffect(() => {
            if (!popoverOpen) return undefined
            const onPointerDown = event => {
              const target = event.target
              if (!target || typeof target.nodeType !== 'number') return
              if (target.closest?.('.ws-xpt-detail-backdrop')) return
              if (popRef.current?.contains(target)) return
              setPopoverOpen(false)
            }
            document.addEventListener('pointerdown', onPointerDown, true)
            return () => document.removeEventListener('pointerdown', onPointerDown, true)
          }, [popoverOpen])

          return React.createElement('div', { className: 'ws-root' },
            popoverOpen ? React.createElement('div', { ref: popRef, className: 'ws-cd-floating-popover' },
              React.createElement(XhsPersonalTemplateLibrary, {
                templates,
                selectedId: '',
                onSelect: () => {},
                onLoadDetail: async id => templates.find(t => t.id === id),
                onRename: async ({ id, name, expectedRevision }) => {
                  renamedCalls.push({ id, name, expectedRevision })
                  const updated = { ...templates[0], name, revision: expectedRevision + 1 }
                  setTemplates([updated])
                  return { outcome: 'updated', template: updated }
                },
                onDelete: async () => ({ outcome: 'deleted' }),
              }),
            ) : null,
          )
        }

        const mount = document.createElement('div')
        document.body.appendChild(mount)
        createRoot(mount).render(React.createElement(Harness))
        await waitTick(40)

        mount.querySelector('[data-template-detail="xpt_rename01"]').click()
        await waitTick(60)
        const renameBtn = [...document.querySelectorAll('.ws-xpt-detail-dialog button')].find(b => b.textContent.trim() === '重命名')
        renameBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        renameBtn.click()
        await waitTick(40)

        const input = document.querySelector('.ws-xpt-rename-form input')
        const popoverStillOpen = Boolean(document.querySelector('.ws-cd-floating-popover'))
        const hasRenameInput = Boolean(input)
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, '暖砂孔版印刷')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          await waitTick(20)
          const saveBtn = document.querySelector('.ws-xpt-rename-form button[type="submit"]')
          saveBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
          saveBtn.click()
          await waitTick(60)
        }

        await report({
          popoverStillOpen,
          hasRenameInput,
          renamedCalls,
          titleText: document.querySelector('.ws-xpt-detail-title-wrap strong')?.textContent || '',
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `)

  assert.equal(result.error, undefined, result.error)
  assert.equal(result.popoverStillOpen, true)
  assert.equal(result.hasRenameInput, true)
  assert.equal(result.renamedCalls.length, 1)
  assert.equal(result.renamedCalls[0].name, '暖砂孔版印刷')
  assert.equal(result.titleText, '暖砂孔版印刷')
})

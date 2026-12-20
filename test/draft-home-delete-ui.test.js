import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { test } from 'node:test'
import { build } from 'esbuild'

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

test('DraftHome 归档稿件删除交互：仅归档页显示删除，点击弹出确认框、支持关闭与确认提交，并区分附件清理失败提醒', async t => {
  if (!CHROME_BIN) {
    t.skip('未检测到 Chrome/Chromium，跳过浏览器交互测试')
    return
  }

  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { Studio } from './client/app.jsx'
        import { setState } from './client/state.js'
        window.__TEST_APP__ = { React, createRoot, Studio, setState }
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    loader: { '.css': 'text', '.webp': 'dataurl' },
  })
  const bundleCode = built.outputFiles[0].text

  let articles = [
    {
      id: 'a_active',
      title: '在写中的活跃稿件',
      updatedAt: '2026-11-30T10:00:00Z',
      archivedAt: null,
      chars: 1200,
      review: 0,
      readiness: { done: 3, total: 5, items: [] },
    },
    {
      id: 'a_arch_1',
      title: '可完整删除的归档稿件',
      updatedAt: '2026-11-28T10:00:00Z',
      archivedAt: '2026-11-29T10:00:00Z',
      chars: 900,
      review: 0,
      readiness: { done: 5, total: 5, items: [] },
    },
    {
      id: 'a_arch_2',
      title: '附件清理失败的归档稿件',
      updatedAt: '2026-11-27T10:00:00Z',
      archivedAt: '2026-11-28T10:00:00Z',
      chars: 800,
      review: 0,
      readiness: { done: 5, total: 5, items: [] },
    },
  ]
  let pendingAssetCleanupCount = 0
  const calls = []

  const snapshot = () => ({
    brand: { author: '测试作者', slogan: '' },
    mp: { name: '', headImg: '' },
    fixedLines: [],
    zhuqueReady: false,
    cloudinaryReady: false,
    hasPersonalStyle: false,
    personalStyleScopes: [],
    articles,
    current: null,
    prepPlaceholders: [],
    model: null,
    modelPinned: false,
    modelOk: false,
    modelError: null,
    modelSupportsImages: false,
    storageProblems: [],
    pendingAssetCleanupCount,
  })

  const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="root"></div>
<script src="/bundle.js"></script>
<script>
(async () => {
  const uncaught = [];
  window.addEventListener('error', e => uncaught.push(String(e.error?.stack || e.message || e)));
  window.addEventListener('unhandledrejection', e => uncaught.push(String(e.reason?.stack || e.reason || e)));

  const report = payload => fetch('/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const waitFor = async (predicate, label, timeout = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = predicate();
      if (value) return value;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('等待超时：' + label);
  };

  try {
    const { React, createRoot, Studio, setState } = window.__TEST_APP__;
    const initial = await (await fetch('/dsh-xiaoyue-write-flow/state')).json();
    setState({ data: initial, module: 'paper', paperHome: true });
    createRoot(document.getElementById('root')).render(React.createElement(Studio, {}));

    // 1. 全部稿件视图不应出现任何删除按钮
    await waitFor(() => document.querySelector('.ws-home-row'), '活跃稿件卡片');
    const activeDeleteButtons = document.querySelectorAll('button[aria-label^="删除："]').length;

    // 2. 切到已归档标签页
    const archivedTab = await waitFor(
      () => [...document.querySelectorAll('[role="tab"]')].find(el => el.textContent.includes('已归档')),
      '已归档标签页',
    );
    archivedTab.click();

    const firstDeleteBtn = await waitFor(
      () => document.querySelector('button[aria-label="删除：可完整删除的归档稿件"]'),
      '第一篇归档稿删除按钮',
    );

    // 3. 点击「删除」应弹出确认框（含关闭按钮且无异常）
    firstDeleteBtn.click();
    const dialog1 = await waitFor(
      () => document.querySelector('[role="dialog"][aria-label="永久删除归档稿件"]'),
      '首次打开删除确认框',
    );
    const dialog1Text = dialog1.textContent;
    const closeBtn = dialog1.querySelector('button[aria-label="关闭"]');
    if (!closeBtn) throw new Error('确认框缺少关闭按钮');
    closeBtn.click();
    await waitFor(
      () => !document.querySelector('[role="dialog"][aria-label="永久删除归档稿件"]'),
      '关闭确认框',
    );

    // 4. 再次点击「删除」并点击「永久删除」
    const deleteBtnAgain = await waitFor(
      () => document.querySelector('button[aria-label="删除：可完整删除的归档稿件"]'),
      '再次查找第一篇删除按钮',
    );
    deleteBtnAgain.click();
    const confirmBtn1 = await waitFor(
      () => [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === '永久删除'),
      '永久删除按钮',
    );
    confirmBtn1.click();

    const toast1 = await waitFor(
      () => document.querySelector('.ws-toast'),
      '删除成功 toast',
    );
    const toast1Text = toast1.textContent.trim();
    const toast1IsError = toast1.classList.contains('is-error');
    await waitFor(
      () => !document.querySelector('button[aria-label="删除：可完整删除的归档稿件"]'),
      '第一篇归档稿从列表消失',
    );

    // 5. 删除第二篇（服务端模拟附件清理失败）
    const secondDeleteBtn = await waitFor(
      () => document.querySelector('button[aria-label="删除：附件清理失败的归档稿件"]'),
      '第二篇归档稿删除按钮',
    );
    secondDeleteBtn.click();
    const confirmBtn2 = await waitFor(
      () => [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === '永久删除'),
      '第二篇永久删除按钮',
    );
    confirmBtn2.click();

    const retryBtn = await waitFor(
      () => [...document.querySelectorAll('.ws-dh-cleanup-banner button')].find(b => b.textContent.includes('重试清理')),
      '附件重试清理按钮',
    );
    const toast2 = document.querySelector('.ws-toast');
    const toast2Text = toast2?.textContent?.trim() || '';
    const toast2IsError = Boolean(toast2?.classList.contains('is-error'));

    // 6. 点击「重试清理」
    retryBtn.click();
    await waitFor(
      () => !document.querySelector('.ws-dh-cleanup-banner'),
      '清理横幅消失',
    );
    const toast3Text = document.querySelector('.ws-toast')?.textContent?.trim() || '';

    await report({
      uncaught,
      activeDeleteButtons,
      dialog1Text,
      toast1Text,
      toast1IsError,
      toast2Text,
      toast2IsError,
      toast3Text,
    });
  } catch (err) {
    await report({ error: String(err?.stack || err), uncaught });
  }
})();
</script></body></html>`

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (req.url === '/dsh-xiaoyue-write-flow/version') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ current: '0.3.2', latest: null }))
      return
    }
    if (req.url === '/dsh-xiaoyue-write-flow/state') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(snapshot()))
      return
    }
    if (req.url === '/dsh-xiaoyue-write-flow/articles/delete' && req.method === 'POST') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        calls.push({ path: 'articles/delete', body })
        articles = articles.filter(a => a.id !== body.id)
        if (body.id === 'a_arch_2') {
          pendingAssetCleanupCount = 1
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ...snapshot(),
            assetCleanup: { ok: false, failedCount: 1, pendingCount: 1 },
            warnings: ['稿件已删除，但有 1 个附件文件未能清理，已记录以便稍后重试。'],
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          ...snapshot(),
          assetCleanup: { ok: true, failedCount: 0, pendingCount: pendingAssetCleanupCount },
        }))
      })
      return
    }
    if (req.url === '/dsh-xiaoyue-write-flow/assets/cleanup' && req.method === 'POST') {
      calls.push({ path: 'assets/cleanup' })
      pendingAssetCleanupCount = 0
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        ...snapshot(),
        assetCleanup: { ok: true, remainingCount: 0, pendingCount: 0 },
      }))
      return
    }
    if (req.url === '/result' && req.method === 'POST') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        res.writeHead(204)
        res.end()
        resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      })
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(htmlDoc)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const chrome = spawn(CHROME_BIN, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--window-size=1280,900',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' })

  let timeoutId
  try {
    const result = await Promise.race([
      resultPromise,
      new Promise((_, reject) => {
        // CI runner 上 Chrome 冷启动实测可达 30s+（见 xhs-template-browser.test.js），放宽到 60s，本地仍 20s 快速失败
        timeoutId = setTimeout(() => reject(new Error('等待 Chrome 交互测试超时')), process.env.CI ? 60_000 : 20_000)
      }),
    ])
    assert.equal(result.error, undefined, `交互异常: ${result.error}`)
    assert.deepEqual(result.uncaught, [], `页面存在未捕获异常: ${result.uncaught?.join('\n')}`)
    assert.equal(result.activeDeleteButtons, 0)
    assert.match(result.dialog1Text, /可完整删除的归档稿件/)
    assert.equal(result.toast1Text, '已永久删除归档稿件')
    assert.equal(result.toast1IsError, false)
    assert.match(result.toast2Text, /稿件已删除.*未能清理/)
    assert.equal(result.toast2IsError, true)
    assert.equal(result.toast3Text, '残留附件已全部清理完成')
    assert.deepEqual(calls, [
      { path: 'articles/delete', body: { id: 'a_arch_1' } },
      { path: 'articles/delete', body: { id: 'a_arch_2' } },
      { path: 'assets/cleanup' },
    ])
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    server.closeAllConnections?.()
    server.close()
  }
})

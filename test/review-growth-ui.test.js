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

test('ReviewMethods UI：Task 17 分组预览/未归组/命名保存 + Task 18 技能差异预览/409冲突/仅撤回单段', async t => {
  if (!CHROME_BIN) {
    t.skip('未检测到 Chrome/Chromium，跳过浏览器交互测试')
    return
  }

  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { ReviewMethods } from './client/review-methods.jsx'
        import { setState, useStudio } from './client/state.js'
        function Harness() {
          const insights = useStudio(s => s.insights)
          const pending = useStudio(s => s.pending)
          return React.createElement(ReviewMethods, { insights, pending })
        }
        window.__TEST_APP__ = { React, createRoot, Harness, setState }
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

  let appliedWriter = ['pri_orphan_99']
  let skillApplyAttempts = 0
  const calls = []

  const makeInsights = () => ({
    hasData: true,
    articles: [],
    details: [],
    drafts: [],
    experiments: [],
    reviewDecisions: {},
    reviewEvidence: {},
    writingPrinciples: {
      pri_ui_1: {
        id: 'pri_ui_1',
        name: '成果前置',
        scope: '工具实测',
        action: '前两段先展示最终成果',
        exception: '涉及账号安全先讲风险',
        origin: 'manual',
        enabled: true,
        needsReview: false,
        revision: 1,
        evidenceIds: [],
      },
    },
    principleDismissals: {},
    topicOptions: ['工具实测'],
    appliedPrincipleSkills: { writer: [...appliedWriter], headline: [] },
    supportsManagedSkills: true,
  })

  const candItems = [
    { articleKey: 'k1', title: '实测一', publishedAt: '2026-12-01', topic: '工具实测', sourceType: '粘贴正文摘录', reportVersion: 'v1', noteIndex: 0, part: '开头', decision: '优化', summary: '背景偏长', quote: '铺垫了三段背景' },
    { articleKey: 'k1', title: '实测一', publishedAt: '2026-12-01', topic: '工具实测', sourceType: '粘贴正文摘录', reportVersion: 'v1', noteIndex: 1, part: '正文', decision: '保留', summary: '实测数字清晰', quote: '216 条消息' },
    { articleKey: 'k2', title: '实测二', publishedAt: '2026-12-03', topic: '工具实测', sourceType: '粘贴正文摘录', reportVersion: 'v2', noteIndex: 0, part: '开头', decision: '重写', summary: '成果出现晚', quote: '第四段才给结果' },
  ]

  const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="root"></div>
<script src="/bundle.js"></script>
<script>
(async () => {
  const uncaught = [];
  window.addEventListener('error', e => uncaught.push(String(e.error?.stack || e.message || e)));
  window.addEventListener('unhandledrejection', e => uncaught.push(String(e.reason?.stack || e.reason || e)));
  const report = payload => fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const waitFor = async (predicate, label, timeout = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = predicate();
      if (value) return value;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('等待超时：' + label);
  };
  const setNativeValue = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  try {
    const { React, createRoot, Harness, setState } = window.__TEST_APP__;
    const initial = await (await fetch('/dsh-xiaoyue-write-flow/insights/data')).json();
    setState({ insights: initial, pending: null });
    createRoot(document.getElementById('root')).render(React.createElement(Harness, {}));

    // Task 17: 打开回看多篇 -> 选 2 篇文 -> 勾 3 条批注 -> 先看预览 -> 确认提议 -> 命名并保存
    const openWb = await waitFor(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('回看多篇')), '回看多篇按钮');
    openWb.click();
    await waitFor(() => document.querySelectorAll('.ws-methods-pick-articles input[type="checkbox"]').length === 2, '两篇候选文章');
    document.querySelectorAll('.ws-methods-pick-articles input[type="checkbox"]').forEach(cb => cb.click());

    await waitFor(() => document.querySelectorAll('input[aria-label^="勾选参与分组提议"]').length === 3, '三条批注复选框');
    document.querySelectorAll('input[aria-label^="勾选参与分组提议"]').forEach(cb => cb.click());

    const previewBtn = await waitFor(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('AI 辅助提议分组')), '分组预览按钮');
    previewBtn.click();
    const previewBox = await waitFor(() => document.querySelector('[aria-label="分组发送预览"]'), '分组发送预览区');
    const previewText = previewBox.textContent;

    const confirmGroupBtn = [...previewBox.querySelectorAll('button')].find(b => b.textContent.includes('确认发送并提议分组'));
    confirmGroupBtn.click();
    const proposalBox = await waitFor(() => document.querySelector('[aria-label="分组提议确认"]'), '分组提议确认区');
    const hasUngrouped = Boolean(proposalBox.querySelector('[aria-label="未归组条目"]'));

    const nameInput = proposalBox.querySelector('input[aria-label="第 1 组名称"]');
    setNativeValue(nameInput, '开头铺垫偏长');
    const saveGroupBtn = [...proposalBox.querySelectorAll('button')].find(b => b.textContent.includes('确认保存这组'));
    saveGroupBtn.click();
    await waitFor(() => !proposalBox.querySelector('input[aria-label="第 1 组名称"]'), '保存后该提议组移除');

    // Task 18: 点击写进技能（先看预览） -> 确认触发 409 刷新哈希 -> 再次确认成功 -> 从 writer.md 撤回
    const skillPreviewBtn = await waitFor(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('写进技能（先看预览）')), '写进技能按钮');
    skillPreviewBtn.click();
    const skillBox = await waitFor(() => document.querySelector('[aria-label="长期技能写入预览"]'), '长期技能写入预览');
    const firstHashShown = skillBox.textContent.includes('hash_v1');

    const applyBtn1 = [...skillBox.querySelectorAll('button')].find(b => b.textContent.includes('确认写入技能'));
    applyBtn1.click();
    await waitFor(() => skillBox.textContent.includes('hash_v2') && skillBox.textContent.includes('外部修改'), '409 冲突刷新为新哈希与提示');

    const applyBtn2 = [...skillBox.querySelectorAll('button')].find(b => b.textContent.includes('确认写入技能'));
    applyBtn2.click();
    await waitFor(() => !document.querySelector('[aria-label="长期技能写入预览"]'), '二次确认写入成功并关闭预览');

    const withdrawBtn = await waitFor(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '从 writer.md 撤回'), '从 writer.md 撤回按钮');
    withdrawBtn.click();
    const wdBox = await waitFor(() => document.querySelector('[aria-label="长期技能写入预览"]'), '撤回预览');
    const confirmWd = [...wdBox.querySelectorAll('button')].find(b => b.textContent.includes('确认仅撤回这一段'));
    confirmWd.click();
    await waitFor(() => !document.querySelector('[aria-label="长期技能写入预览"]'), '撤回成功关闭预览');
    const stillHasWithdrawBtn = [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '从 writer.md 撤回');
    const hasOrphanSection = Boolean(document.querySelector('[aria-label="孤立技能托管段"]'));

    await report({ uncaught, previewText, hasUngrouped, firstHashShown, stillHasWithdrawBtn, hasOrphanSection });
  } catch (err) {
    await report({ error: String(err?.stack || err), uncaught });
  }
})();
</script></body></html>`

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })
  const readJson = req => new Promise(resolve => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')))
  })

  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(obj))
    }
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/data') return send(200, makeInsights())
    if (req.url === '/dsh-xiaoyue-write-flow/insights/growth-candidates') {
      return send(200, { candidates: candItems, syncedEvidence: [], missingReviewArticles: [], counts: { dataOnly: 0, textStale: 0, checkOnly: 0, missingId: 0, evicted: 0 } })
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/group-propose' && req.method === 'POST') {
      const body = await readJson(req)
      calls.push({ path: 'insights/group-propose', preview: body.preview === true, confirm: body.confirm === true })
      const previewItems = [
        { id: 'c_1', part: '开头', quote: '铺垫了三段背景', summary: '背景偏长', sourceKind: 'candidate', articleKey: 'k1', version: 'v1', noteIndex: 0 },
        { id: 'c_2', part: '正文', quote: '216 条消息', summary: '实测数字清晰', sourceKind: 'candidate', articleKey: 'k1', version: 'v1', noteIndex: 1 },
        { id: 'c_3', part: '开头', quote: '第四段才给结果', summary: '成果出现晚', sourceKind: 'candidate', articleKey: 'k2', version: 'v2', noteIndex: 0 },
      ]
      if (body.preview) return send(200, { preview: true, count: 3, maxItems: 20, sentFields: ['id', 'part', 'quote', 'summary'], items: previewItems })
      return send(200, { groups: [['c_1', 'c_3']], ungrouped: ['c_2'], items: previewItems })
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/growth' && req.method === 'POST') {
      const body = await readJson(req)
      calls.push({ path: 'insights/growth', op: body.op, label: body.payload?.label })
      return send(200, makeInsights())
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/principle-skill-preview' && req.method === 'POST') {
      const body = await readJson(req)
      calls.push({ path: 'insights/principle-skill-preview', mode: body.mode, target: body.target })
      return send(200, {
        managedSupported: true,
        mode: body.mode,
        principleId: body.principleId,
        principleName: '成果前置',
        principleVersion: 1,
        target: body.target,
        skill: body.target,
        path: '/tmp/skills/writer.md',
        baseHash: body.mode === 'withdraw' ? 'hash_v3_after_apply' : 'hash_v1_initial',
        alreadyApplied: body.mode === 'withdraw',
        replaces: false,
        addition: '<!-- ws-principle:start:pri_ui_1 -->\n### 成果前置（适用：工具实测）\n<!-- ws-principle:end:pri_ui_1 -->',
        removal: '<!-- ws-principle:start:pri_ui_1 -->\n### 成果前置（适用：工具实测）\n<!-- ws-principle:end:pri_ui_1 -->',
        scope: '工具实测',
        exception: '涉及账号安全先讲风险',
        summary: { source: '用户覆盖目录', lines: 20, hasInsightsRule: true, hasPersonalStyle: false },
      })
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/principle-skill-apply' && req.method === 'POST') {
      const body = await readJson(req)
      skillApplyAttempts += 1
      calls.push({ path: 'insights/principle-skill-apply', expectedHash: body.expectedHash, expectedRevision: body.expectedRevision })
      if (skillApplyAttempts === 1) {
        return send(409, {
          error: '目标技能文件已被外部修改，已中止写入，请核对最新差异后再确认。',
          code: 'SKILL_HASH_CONFLICT',
          preview: {
            mode: 'apply',
            principleId: body.principleId,
            principleName: '成果前置',
            principleVersion: 1,
            target: body.target,
            skill: body.target,
            path: '/tmp/skills/writer.md',
            baseHash: 'hash_v2_refreshed',
            alreadyApplied: false,
            replaces: false,
            addition: '<!-- ws-principle:start:pri_ui_1 -->\n### 成果前置（适用：工具实测）\n<!-- ws-principle:end:pri_ui_1 -->',
            removal: '',
            scope: '工具实测',
            exception: '涉及账号安全先讲风险',
            summary: { source: '用户覆盖目录', lines: 22, hasInsightsRule: true, hasPersonalStyle: false },
          },
        })
      }
      appliedWriter = ['pri_orphan_99', 'pri_ui_1']
      return send(200, { skill: 'writer', path: '/tmp/skills/writer.md', hash: 'hash_v3_after_apply', appliedPrincipleSkills: { writer: [...appliedWriter], headline: [] } })
    }
    if (req.url === '/dsh-xiaoyue-write-flow/insights/principle-skill-withdraw' && req.method === 'POST') {
      const body = await readJson(req)
      calls.push({ path: 'insights/principle-skill-withdraw', expectedHash: body.expectedHash })
      appliedWriter = appliedWriter.filter(id => id !== body.principleId)
      return send(200, { skill: 'writer', path: '/tmp/skills/writer.md', hash: 'hash_v4_after_wd', appliedPrincipleSkills: { writer: [...appliedWriter], headline: [] } })
    }
    if (req.url === '/result' && req.method === 'POST') {
      const payload = await readJson(req)
      res.writeHead(204)
      res.end()
      resolveResult(payload)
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
    assert.match(result.previewText, /仅发送以下 3 条/)
    assert.equal(result.hasUngrouped, true)
    assert.equal(result.firstHashShown, true)
    assert.equal(result.stillHasWithdrawBtn, false)
    assert.equal(result.hasOrphanSection, true)
    assert.deepEqual(calls, [
      { path: 'insights/group-propose', preview: true, confirm: false },
      { path: 'insights/group-propose', preview: false, confirm: true },
      { path: 'insights/growth', op: 'evidence.keep', label: '开头铺垫偏长' },
      { path: 'insights/growth', op: 'evidence.keep', label: '开头铺垫偏长' },
      { path: 'insights/principle-skill-preview', mode: 'apply', target: 'writer' },
      { path: 'insights/principle-skill-apply', expectedHash: 'hash_v1_initial', expectedRevision: 1 },
      { path: 'insights/principle-skill-apply', expectedHash: 'hash_v2_refreshed', expectedRevision: 1 },
      { path: 'insights/principle-skill-preview', mode: 'withdraw', target: 'writer' },
      { path: 'insights/principle-skill-withdraw', expectedHash: 'hash_v3_after_apply' },
    ])
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    server.closeAllConnections?.()
    server.close()
  }
})

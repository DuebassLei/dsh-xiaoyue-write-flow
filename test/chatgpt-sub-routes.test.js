import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { PNG } from 'pngjs'
import { createArticle } from '../src/article.js'
import { CODEX_IMAGE_MODEL, CODEX_IMAGE_URL, disposeChatGPTSubLogin, saveChatGPTSubBlob } from '../src/chatgpt-sub.js'
import { runCli } from '../src/cli.js'
import { buildCoverPromptRequest } from '../src/cover-prompt.js'
import { createHandler } from '../src/host.js'
import { sourceHash } from '../src/inline-diagrams.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'

function makePng(width, height) {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 100
    png.data[i + 1] = 140
    png.data[i + 2] = 200
    png.data[i + 3] = 255
  }
  return PNG.sync.write(png)
}

async function makeClassicCoverLlm() {
  const req = await buildCoverPromptRequest('订阅测试标题', '# 订阅测试标题\n\n第一段测试正文。', 'classic', {}, { hasReference: false })
  const values = req.slots.map(slot => (slot.startsWith('人物段') ? '无人物' : '封面示例'))
  return {
    prepareCall: async () => ({
      config: {},
      async *stream() {
        yield { type: 'text-delta', text: JSON.stringify({ values }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  }
}

async function setupHost({ fetchImpl, llm = null } = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-routes-')))
  const article = createArticle({ markdown: '# 订阅测试标题\n\n第一段测试正文，讲清楚订阅授权生图。' })
  article.inlineDiagrams = [{
    id: 'diag-1',
    anchorId: article.blocks[0].id,
    sourceHash: sourceHash(article.blocks[0].text),
    kind: 'concept',
    title: '概念图',
    reason: '解释流程',
    brief: '中心节点与两个子节点',
    status: 'suggested',
  }]
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })
  await updateSettings(store.root, { coverProvider: 'chatgpt-sub', arkKey: 'keep-ark-key' })
  const services = {
    llm,
    connection: { requestRejection: () => null },
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  }
  const handler = createHandler({ get: name => services[name] ?? null }, { store, fetchImpl })

  const request = async (path, payload, methodOverride = null) => {
    const method = methodOverride ?? (payload !== undefined ? 'POST' : 'GET')
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method,
      headers: payload !== undefined ? { 'content-type': 'application/json' } : {},
      async *[Symbol.asyncIterator]() {
        if (payload !== undefined) yield Buffer.from(JSON.stringify(payload))
      },
    }
    let body
    const res = {
      statusCode: 200,
      headersSent: false,
      headers: {},
      setHeader(name, value) { this.headers[name] = value },
      end(value) {
        this.headersSent = true
        body = this.headers['content-type']?.startsWith('application/json') ? JSON.parse(value) : value
      },
    }
    await handler(req, res)
    return { status: res.statusCode, body }
  }
  return { store, article, request, dispose: () => handler.dispose() }
}

afterEach(async () => {
  await disposeChatGPTSubLogin()
})

test('ChatGPT 订阅路由：status/test/logout 与 settings 脱敏联动，退出不改写 settings.json', async () => {
  const { store, request, dispose } = await setupHost()
  try {

  const initStatus = await request('chatgpt-sub/status')
  assert.equal(initStatus.status, 200)
  assert.deepEqual(initStatus.body, { loggedIn: false, email: '' })

  const initSettings = await request('settings')
  assert.equal(initSettings.body.coverProvider, 'chatgpt-sub')
  assert.equal(initSettings.body.chatgptSubLoggedIn, false)
  assert.equal(initSettings.body.chatgptSubEmail, '')
  assert.equal(initSettings.body.chatgptSubModel, CODEX_IMAGE_MODEL)

  const unauthTest = await request('chatgpt-sub/test', {})
  assert.equal(unauthTest.status, 400)
  assert.match(unauthTest.body.error, /登录 ChatGPT 订阅账号/)

  await saveChatGPTSubBlob(store.root, {
    accessToken: 'tok-hidden-1',
    refreshToken: 'ref-hidden-2',
    expiresAt: Date.now() + 3600_000,
    email: 'sub@example.com',
    label: 'sub@example.com',
    accountId: 'acct-hidden-3',
  })

  const statusAfter = await request('chatgpt-sub/status')
  assert.deepEqual(statusAfter.body, { loggedIn: true, email: 'sub@example.com' })

  const settingsAfter = await request('settings')
  assert.equal(settingsAfter.body.chatgptSubLoggedIn, true)
  assert.equal(settingsAfter.body.chatgptSubEmail, 'sub@example.com')
  const rawPub = JSON.stringify(settingsAfter.body)
  assert.ok(!rawPub.includes('tok-hidden-1'))
  assert.ok(!rawPub.includes('ref-hidden-2'))
  assert.ok(!rawPub.includes('acct-hidden-3'))

  const testOk = await request('chatgpt-sub/test', {})
  assert.equal(testOk.status, 200)
  assert.deepEqual(testOk.body, { ok: true, email: 'sub@example.com' })

  const logoutRes = await request('chatgpt-sub/logout', {})
  assert.equal(logoutRes.status, 200)
  assert.deepEqual(logoutRes.body, { ok: true, loggedIn: false, email: '' })

  const rawSettings = JSON.parse(await readFile(join(store.root, 'settings.json'), 'utf8'))
  assert.equal(rawSettings.image.provider, 'chatgpt-sub')
  assert.equal(rawSettings.image.ark.key, 'keep-ark-key')
  } finally {
    dispose()
  }
})

test('ChatGPT 订阅全链路：未登录拦截 400，已登录完成封面生成', async () => {
  const png = makePng(94, 40)
  const calls = []
  const llm = await makeClassicCoverLlm()
  const { store, article, request, dispose } = await setupHost({
    llm,
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return Response.json({ data: [{ b64_json: png.toString('base64') }] })
    },
  })
  try {

  // 未登录时，四条生图入口全部返回 400 提示登录
  const coverFail = await request('cover/generate', { id: article.id, style: 'classic', format: 'png' })
  assert.equal(coverFail.status, 400)
  assert.match(coverFail.body.error, /登录 ChatGPT 订阅账号/)

  const inlineFail = await request('inline-diagrams/generate', { id: article.id, diagramId: 'diag-1', style: 'notebook' })
  assert.equal(inlineFail.status, 400)
  assert.match(inlineFail.body.error, /登录 ChatGPT 订阅账号/)

  const coverStyleFail = await request('cover-styles/test-generate', {
    draft: { name: '测试风', template: '标题 {{title}} 副标 {{subtitle}}', guidance: '' },
    resolution: '1K',
  })
  assert.equal(coverStyleFail.status, 400)
  assert.match(coverStyleFail.body.error, /登录 ChatGPT 订阅账号/)

  const inlineStyleFail = await request('inline-styles/test-generate', {
    draft: { name: '插图风', template: '扁平插图风格说明', guidance: '' },
    testMarkdown: '测试正文内容',
  })
  assert.equal(inlineStyleFail.status, 400)
  assert.match(inlineStyleFail.body.error, /登录 ChatGPT 订阅账号/)

  // 登录后封面生成端到端落盘
  await saveChatGPTSubBlob(store.root, {
    accessToken: 'tok-live-cover',
    refreshToken: 'ref-live-cover',
    expiresAt: Date.now() + 3600_000,
    email: 'cover@example.com',
    label: 'cover@example.com',
    accountId: 'acct-live-cover',
  })

  const genRes = await request('cover/generate', { id: article.id, style: 'classic', resolution: '2K', count: 1, format: 'png' })
  assert.equal(genRes.status, 200)
  let current
  for (let i = 0; i < 200; i++) {
    current = (await request('state')).body.current
    if (!current.coverJob) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, CODEX_IMAGE_URL)
  assert.equal(current.cover.provider, 'chatgpt-sub')
  assert.equal(current.cover.model, CODEX_IMAGE_MODEL)
  assert.equal(current.cover.resolution, null)
  assert.equal(current.coverRuns[0].resolution, null)
  assert.ok(current.cover.id)
  } finally {
    dispose()
  }
})

test('CLI settings get 展示 ChatGPT 订阅登录状态（不新增登录子命令）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-cli-'))
  await updateSettings(root, { coverProvider: 'chatgpt-sub' })
  await saveChatGPTSubBlob(root, {
    accessToken: 'cli-tok',
    refreshToken: 'cli-ref',
    expiresAt: Date.now() + 3600_000,
    email: 'cli@example.com',
    label: 'cli@example.com',
    accountId: 'acct-cli',
  })

  let stdout = ''
  let stderr = ''
  const exitCode = await runCli(['settings', 'get', '--data-dir', root], {
    env: {},
    stdout: { write: chunk => { stdout += chunk } },
    stderr: { write: chunk => { stderr += chunk } },
  })
  assert.equal(exitCode, 0, stderr)
  assert.match(stdout, /chatgpt-sub=gpt-image-2\.6-flare/)
  assert.match(stdout, /ChatGPT 订阅 已登录（cli@example\.com）/)
  assert.ok(!stdout.includes('cli-tok'))
})

test('KIMI 回归 3 路由端到端：批量生成 4 张封面遇到 429 限流立刻中止剩余批次', async () => {
  let imageCalls = 0
  const llm = await makeClassicCoverLlm()
  const { store, article, request, dispose } = await setupHost({
    llm,
    fetchImpl: async () => {
      imageCalls++
      return Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 })
    },
  })
  try {
    await saveChatGPTSubBlob(store.root, {
      accessToken: 'tok-batch',
      refreshToken: 'ref-batch',
      expiresAt: Date.now() + 3600_000,
      email: 'batch@example.com',
      label: 'batch@example.com',
      accountId: 'acct-batch',
    })

    const res = await request('cover/generate', { id: article.id, style: 'classic', resolution: '2K', count: 4, format: 'png' })
    assert.equal(res.status, 200)
    let current
    for (let i = 0; i < 200; i++) {
      current = (await request('state')).body.current
      if (!current.coverJob) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(imageCalls, 1, '遇到 429 限流应立刻中止，不应继续发完 4 次请求')
    assert.equal(current.coverRuns[0].status, 'failed')
    assert.equal(current.coverRuns[0].errors.length, 1)
    assert.match(current.coverRuns[0].errors[0], /频率|限流|额度/)
  } finally {
    dispose()
  }
})

test('KIMI 回归 4：CLI cover 使用 chatgpt-sub 时 resolution 返回 null，不误报 1K/2K', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-cli-res-'))
  await updateSettings(root, { coverProvider: 'chatgpt-sub' })
  await saveChatGPTSubBlob(root, {
    accessToken: 'cli-res-tok',
    refreshToken: 'cli-res-ref',
    expiresAt: Date.now() + 3600_000,
    email: 'res@example.com',
    label: 'res@example.com',
    accountId: 'acct-res',
  })
  const promptPath = join(root, 'prompt.txt')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(promptPath, '一张简洁的暖纸风公众号封面', 'utf8')
  const png = makePng(94, 40)

  let stdout = ''
  let stderr = ''
  const exitCode = await runCli(
    ['cover', '--prompt-file', promptPath, '--resolution', '1K', '--data-dir', root, '--json'],
    {
      env: {},
      fetchImpl: async () => Response.json({ data: [{ b64_json: png.toString('base64') }] }),
      stdout: { write: chunk => { stdout += chunk } },
      stderr: { write: chunk => { stderr += chunk } },
    },
  )
  assert.equal(exitCode, 0, stderr)
  const payload = JSON.parse(stdout)
  assert.equal(payload.provider, 'chatgpt-sub')
  assert.equal(payload.resolution, null)
})

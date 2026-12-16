import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
import { readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import {
  beginChatGPTSubLogin,
  buildCodexAuthorizeUrl,
  CHATGPT_SUB_AUTH_FILE,
  CODEX_CLIENT_ID,
  CODEX_IMAGE_EDIT_URL,
  CODEX_IMAGE_MODEL,
  CODEX_IMAGE_URL,
  CODEX_REDIRECT_URI,
  CODEX_TOKEN,
  codexIdentityHeaders,
  createPkce,
  decodeJwtPayload,
  disposeChatGPTSubLogin,
  ensureFreshChatGPTSubAuth,
  extractChatGPTAccountId,
  extractEmailFromToken,
  logoutChatGPTSub,
  readChatGPTSubBlob,
  readChatGPTSubStatus,
  redactChatGPTSubSecrets,
  saveChatGPTSubBlob,
  testChatGPTSubConnection,
} from '../src/chatgpt-sub.js'
import { generateChatGPTSubCover, generateCoverImage } from '../src/cover.js'
import { hasImageProviderAuth, readPublicSettings, updateSettings } from '../src/settings.js'
import { withFileLock } from '../src/store.js'
import { PNG } from 'pngjs'

function fakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.sig`
}

afterEach(async () => {
  await disposeChatGPTSubLogin()
})

test('createPkce & buildCodexAuthorizeUrl 生成符合 Codex OAuth 规范的授权链接', () => {
  const pkce = createPkce()
  assert.ok(pkce.verifier.length >= 40)
  assert.ok(pkce.challenge.length >= 40)
  assert.ok(pkce.state.length >= 20)
  assert.notEqual(pkce.verifier, pkce.challenge)

  const url = new URL(buildCodexAuthorizeUrl(pkce))
  assert.equal(url.origin + url.pathname, 'https://auth.openai.com/oauth/authorize')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('client_id'), CODEX_CLIENT_ID)
  assert.equal(url.searchParams.get('redirect_uri'), CODEX_REDIRECT_URI)
  assert.equal(url.searchParams.get('code_challenge'), pkce.challenge)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('state'), pkce.state)
  assert.equal(url.searchParams.get('id_token_add_organizations'), 'true')
  assert.equal(url.searchParams.get('codex_cli_simplified_flow'), 'true')
  assert.equal(url.searchParams.get('originator'), 'codex_cli_rs')
  assert.match(url.searchParams.get('scope') ?? '', /offline_access/)
})

test('JWT 解析：支持顶层、嵌套 auth claim 与 organizations[0].id 提取 accountId 与 email', () => {
  assert.equal(decodeJwtPayload('not-a-jwt'), null)
  const topToken = fakeJwt({ chatgpt_account_id: 'acct-top', email: 'top@example.com' })
  assert.equal(extractChatGPTAccountId(topToken), 'acct-top')
  assert.equal(extractEmailFromToken(topToken), 'top@example.com')

  const nestedToken = fakeJwt({
    'https://api.openai.com/auth': { chatgpt_account_id: 'acct-nested' },
    preferred_username: 'pref@example.com',
  })
  assert.equal(extractChatGPTAccountId(nestedToken), 'acct-nested')
  assert.equal(extractEmailFromToken(nestedToken), 'pref@example.com')

  const orgToken = fakeJwt({ organizations: [{ id: 'org-123' }] })
  assert.equal(extractChatGPTAccountId(orgToken), 'org-123')
})

test('OAuth 回环登录：换码保存 0600 独立凭证、拒绝错误 state 且不改写 settings.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-login-'))
  await updateSettings(root, { coverProvider: 'ark', arkKey: 'ark-secret-keep' })

  const idToken = fakeJwt({
    email: 'writer@example.com',
    'https://api.openai.com/auth': { chatgpt_account_id: 'acct-xyz' },
  })
  const tokenCalls = []
  const fetchImpl = async (url, init) => {
    tokenCalls.push({ url, init })
    const params = new URLSearchParams(init.body)
    assert.equal(url, CODEX_TOKEN)
    assert.equal(params.get('grant_type'), 'authorization_code')
    assert.equal(params.get('client_id'), CODEX_CLIENT_ID)
    assert.equal(params.get('code'), 'auth-code-123')
    assert.ok((params.get('code_verifier') ?? '').length >= 40)
    return Response.json({
      access_token: 'access-tok-abc',
      refresh_token: 'refresh-tok-def',
      id_token: idToken,
      expires_in: 3600,
    })
  }

  const started = await beginChatGPTSubLogin(root, {
    redirectUri: 'http://127.0.0.1:0/auth/callback',
    fetchImpl,
  })
  assert.ok(started.port > 0)
  const authUrl = new URL(started.url)
  const state = authUrl.searchParams.get('state')
  assert.equal(authUrl.searchParams.get('redirect_uri'), `http://127.0.0.1:${started.port}/auth/callback`)

  // 错误 state 被拒绝，但回环完成后需要重新发起或返回失败页
  const badRes = await fetch(`http://127.0.0.1:${started.port}/auth/callback?code=bad&state=wrong-state`)
  assert.equal(badRes.status, 200)
  const badHtml = await badRes.text()
  assert.match(badHtml, /登录失败/)
  assert.equal(await readChatGPTSubBlob(root), null)

  // 重新发起并正常回调
  const second = await beginChatGPTSubLogin(root, {
    redirectUri: 'http://127.0.0.1:0/auth/callback',
    fetchImpl,
  })
  const secondState = new URL(second.url).searchParams.get('state')
  const okRes = await fetch(`http://127.0.0.1:${second.port}/auth/callback?code=auth-code-123&state=${encodeURIComponent(secondState)}`)
  assert.equal(okRes.status, 200)
  const okHtml = await okRes.text()
  assert.match(okHtml, /登录成功/)
  assert.match(okHtml, /writer@example\.com/)
  await second.done

  assert.equal(tokenCalls.length, 1)
  const status = await readChatGPTSubStatus(root)
  assert.deepEqual(status, { loggedIn: true, email: 'writer@example.com' })

  const blob = await readChatGPTSubBlob(root)
  assert.equal(blob.accessToken, 'access-tok-abc')
  assert.equal(blob.refreshToken, 'refresh-tok-def')
  assert.equal(blob.accountId, 'acct-xyz')
  assert.equal(blob.email, 'writer@example.com')

  if (process.platform !== 'win32') {
    const fileMode = (await stat(join(root, CHATGPT_SUB_AUTH_FILE))).mode & 0o777
    assert.equal(fileMode, 0o600)
  }

  const rawSettings = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
  assert.equal(rawSettings.image.provider, 'ark')
  assert.equal(rawSettings.image.ark.key, 'ark-secret-keep')

  const headers = codexIdentityHeaders(blob)
  assert.equal(headers.authorization, 'Bearer access-tok-abc')
  assert.equal(headers['chatgpt-account-id'], 'acct-xyz')
  assert.equal(headers.originator, 'codex_cli_rs')
})

test('回环端口冲突处理：同进程重复点击登录自动替换旧监听，外部进程占用时返回清晰中文报错', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-port-'))
  const first = await beginChatGPTSubLogin(root, { redirectUri: 'http://127.0.0.1:0/auth/callback' })
  const port = first.port

  // 同进程重复点击同一端口：自动关闭旧监听后重新绑定成功
  const second = await beginChatGPTSubLogin(root, { redirectUri: `http://127.0.0.1:${port}/auth/callback` })
  assert.equal(second.port, port)
  await disposeChatGPTSubLogin()

  // 外部服务器占用端口：清晰中文报错，不挂起
  const blocker = http.createServer((_req, res) => { res.end('busy') })
  await new Promise(resolve => blocker.listen(0, resolve))
  const busyPort = blocker.address().port
  try {
    await assert.rejects(
      beginChatGPTSubLogin(root, { redirectUri: `http://127.0.0.1:${busyPort}/auth/callback` }),
      err => err.status === 409 && new RegExp(`端口 ${busyPort}`).test(err.message),
    )
  } finally {
    await new Promise(resolve => blocker.close(resolve))
  }
})

test('并发刷新单飞：多个请求同时发现令牌过期时仅刷新一次并保留轮换后的 refreshToken', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-refresh-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    expiresAt: Date.now() - 5000,
    email: 'keep@example.com',
    label: 'keep@example.com',
    accountId: 'acct-keep',
  })

  let refreshCount = 0
  const fetchImpl = async (url, init) => {
    refreshCount++
    assert.equal(url, CODEX_TOKEN)
    const params = new URLSearchParams(init.body)
    assert.equal(params.get('grant_type'), 'refresh_token')
    assert.equal(params.get('refresh_token'), 'old-refresh')
    await new Promise(resolve => setTimeout(resolve, 30))
    return Response.json({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      expires_in: 7200,
    })
  }

  const results = await Promise.all([
    ensureFreshChatGPTSubAuth(root, { fetchImpl }),
    ensureFreshChatGPTSubAuth(root, { fetchImpl }),
    ensureFreshChatGPTSubAuth(root, { fetchImpl }),
  ])
  assert.equal(refreshCount, 1)
  for (const r of results) {
    assert.equal(r.accessToken, 'new-access')
    assert.equal(r.refreshToken, 'new-refresh')
    assert.equal(r.accountId, 'acct-keep')
    assert.equal(r.email, 'keep@example.com')
  }

  // 再次刷新且服务端省略 refresh_token 时，保留原有 refreshToken
  await saveChatGPTSubBlob(root, {
    accessToken: 'expiring-access',
    refreshToken: 'stay-refresh',
    expiresAt: Date.now() + 10_000, // 在 60s skew 内
    email: 'keep@example.com',
    label: 'keep@example.com',
    accountId: 'acct-keep',
  })
  const kept = await ensureFreshChatGPTSubAuth(root, {
    fetchImpl: async () => Response.json({ access_token: 'newer-access', expires_in: 3600 }),
  })
  assert.equal(kept.accessToken, 'newer-access')
  assert.equal(kept.refreshToken, 'stay-refresh')
})

test('损坏凭证安全降级、纯本地测试连接、退出登录与 hasImageProviderAuth', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-corrupt-'))
  await writeFile(join(root, CHATGPT_SUB_AUTH_FILE), '{broken-json', 'utf8')
  assert.equal(await readChatGPTSubBlob(root), null)
  assert.deepEqual(await readChatGPTSubStatus(root), { loggedIn: false, email: '' })
  assert.equal(await hasImageProviderAuth(root, { coverProvider: 'chatgpt-sub' }), false)
  await assert.rejects(testChatGPTSubConnection(root), err => err.status === 400 && /登录 ChatGPT 订阅账号/.test(err.message))

  const pubBefore = await readPublicSettings(root)
  assert.equal(pubBefore.chatgptSubLoggedIn, false)
  assert.equal(pubBefore.chatgptSubEmail, '')

  await saveChatGPTSubBlob(root, {
    accessToken: 'tok-live',
    refreshToken: 'ref-live',
    expiresAt: Date.now() + 3600_000,
    email: 'ok@example.com',
    label: 'ok@example.com',
    accountId: 'acct-1',
  })
  assert.equal(await hasImageProviderAuth(root, { coverProvider: 'chatgpt-sub' }), true)
  const testRes = await testChatGPTSubConnection(root)
  assert.deepEqual(testRes, { ok: true, email: 'ok@example.com' })

  const pubAfter = await readPublicSettings(root)
  assert.equal(pubAfter.chatgptSubLoggedIn, true)
  assert.equal(pubAfter.chatgptSubEmail, 'ok@example.com')
  assert.ok(!JSON.stringify(pubAfter).includes('tok-live'))
  assert.ok(!JSON.stringify(pubAfter).includes('ref-live'))

  const redacted = redactChatGPTSubSecrets('err tok-live ref-live acct-1 ok@example.com', {
    accessToken: 'tok-live',
    refreshToken: 'ref-live',
    accountId: 'acct-1',
    email: 'ok@example.com',
  })
  assert.ok(!redacted.includes('tok-live'))
  assert.ok(!redacted.includes('ref-live'))
  assert.ok(!redacted.includes('acct-1'))
  assert.ok(!redacted.includes('ok@example.com'))

  await logoutChatGPTSub(root)
  assert.deepEqual(await readChatGPTSubStatus(root), { loggedIn: false, email: '' })
  assert.equal(await hasImageProviderAuth(root, { coverProvider: 'chatgpt-sub' }), false)
})

function makePng(width, height) {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 240
    png.data[i + 1] = 180
    png.data[i + 2] = 120
    png.data[i + 3] = 255
  }
  return PNG.sync.write(png)
}

test('ChatGPT 订阅生图：文生图、16:9 插图、参考图 edits（data URL 与 HTTPS）、格式转换及错误脱敏', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-gen-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'tok-secret-111',
    refreshToken: 'ref-secret-222',
    expiresAt: Date.now() + 3600_000,
    email: 'creator@example.com',
    label: 'creator@example.com',
    accountId: 'acct-secret-333',
  })

  const png = makePng(94, 40)
  const calls = []
  const okFetch = async (url, init) => {
    calls.push({ url, init })
    if (url === 'https://example.com/ref.png') {
      return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  }

  // 1. 封面文生图 + JPEG 转码
  const outJpeg = await generateCoverImage('chatgpt-sub', '画一张公众号封面', {
    storeRoot: root,
    format: 'jpeg',
    resolution: '2K',
    subject: '封面',
  }, okFetch)
  assert.equal(outJpeg.toString('hex', 0, 3), 'ffd8ff')
  assert.equal(calls[0].url, CODEX_IMAGE_URL)
  assert.equal(calls[0].init.headers.authorization, 'Bearer tok-secret-111')
  assert.equal(calls[0].init.headers['chatgpt-account-id'], 'acct-secret-333')
  assert.equal(calls[0].init.headers.originator, 'codex_cli_rs')
  const coverBody = JSON.parse(calls[0].init.body)
  assert.equal(coverBody.model, CODEX_IMAGE_MODEL)
  assert.equal(coverBody.size, '1536x1024')
  assert.match(coverBody.prompt, /47:20/)
  assert.equal(coverBody.images, undefined)

  // 2. 正文插图（2048x1152 -> 16:9 提示词比例，size 仍传 1536x1024）
  const outInline = await generateChatGPTSubCover('架构示意图', {
    storeRoot: root,
    format: 'png',
    size: '2048x1152',
    subject: '插图',
  }, okFetch)
  assert.equal(outInline.toString('hex', 0, 8), '89504e470d0a1a0a')
  const inlineBody = JSON.parse(calls[1].init.body)
  assert.equal(inlineBody.size, '1536x1024')
  assert.match(inlineBody.prompt, /16:9/)

  // 3. 带 data URL 参考图走 CODEX_IMAGE_EDIT_URL
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`
  await generateChatGPTSubCover('按风格出图', {
    storeRoot: root,
    format: 'png',
    referenceImage: dataUrl,
  }, okFetch)
  assert.equal(calls[2].url, CODEX_IMAGE_EDIT_URL)
  const editBody = JSON.parse(calls[2].init.body)
  assert.deepEqual(editBody.images, [{ image_url: dataUrl }])

  // 4. 带 HTTPS 参考图自动下载并转为 data URL 传给 CODEX_IMAGE_EDIT_URL
  await generateChatGPTSubCover('按人物出图', {
    storeRoot: root,
    format: 'png',
    referenceImage: 'https://example.com/ref.png',
  }, okFetch)
  assert.equal(calls[3].url, 'https://example.com/ref.png')
  assert.equal(calls[4].url, CODEX_IMAGE_EDIT_URL)
  assert.deepEqual(JSON.parse(calls[4].init.body).images, [{ image_url: dataUrl }])

  // 5. 错误映射与敏感信息脱敏（Review Focus #4）
  const errReply = (status, body) => async () => Response.json(body, { status })
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, errReply(401, { error: { message: 'token expired' } })),
    /ChatGPT 订阅授权已失效.*重新登录/,
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, errReply(429, { error: { code: 'rate_limit_exceeded' } })),
    /频率|限流|额度/,
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, errReply(400, { error: { code: 'content_policy_violation' } })),
    /内容安全审核/,
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, errReply(500, {
      error: { message: 'boom tok-secret-111 ref-secret-222 acct-secret-333 creator@example.com' },
    })),
    err => /HTTP 500/.test(err.message)
      && !err.message.includes('tok-secret-111')
      && !err.message.includes('ref-secret-222')
      && !err.message.includes('acct-secret-333')
      && !err.message.includes('creator@example.com'),
  )
})

test('审查回归 1：refresh 失效（400/401）返回中文重新登录且脱敏，200 缺 access_token 拒绝沿用过期令牌，空 accessToken 强制刷新', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-fix1-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'expired-tok-999',
    refreshToken: 'revoked-ref-888',
    expiresAt: Date.now() - 5000,
    email: 'leak@example.com',
    label: 'leak@example.com',
    accountId: 'acct-leak-777',
  })

  // 400 invalid_grant 映射到中文重新登录且标记 nonRetryable
  await assert.rejects(
    ensureFreshChatGPTSubAuth(root, {
      fetchImpl: async () => new Response('{"error":"invalid_grant","detail":"expired-tok-999 acct-leak-777 leak@example.com"}', { status: 400 }),
    }),
    err => err.status === 401
      && err.nonRetryable === true
      && /ChatGPT 订阅授权已失效.*重新登录/.test(err.message)
      && !err.message.includes('expired-tok-999')
      && !err.message.includes('acct-leak-777')
      && !err.message.includes('leak@example.com'),
  )

  // 502 时也脱敏旧 blob 中的 accessToken/accountId/email
  await assert.rejects(
    ensureFreshChatGPTSubAuth(root, {
      fetchImpl: async () => new Response('proxy boom expired-tok-999 acct-leak-777 leak@example.com', { status: 502 }),
    }),
    err => /HTTP 502/.test(err.message)
      && !err.message.includes('expired-tok-999')
      && !err.message.includes('acct-leak-777')
      && !err.message.includes('leak@example.com'),
  )

  // HTTP 200 但缺 access_token：绝不把旧 expired accessToken 续命成未来 expiresAt
  await assert.rejects(
    ensureFreshChatGPTSubAuth(root, {
      fetchImpl: async () => Response.json({ expires_in: 7200 }),
    }),
    err => err.status === 401 && /重新登录/.test(err.message),
  )

  // accessToken 为空但 expiresAt 在未来时仍必须触发刷新
  await saveChatGPTSubBlob(root, {
    accessToken: '',
    refreshToken: 'valid-ref-111',
    expiresAt: Date.now() + 3600_000,
    email: 'empty@example.com',
    label: 'empty@example.com',
    accountId: 'acct-empty',
  })
  const refreshed = await ensureFreshChatGPTSubAuth(root, {
    fetchImpl: async () => Response.json({ access_token: 'fresh-access-111', expires_in: 3600 }),
  })
  assert.equal(refreshed.accessToken, 'fresh-access-111')
})

test('审查回归 2：withFileLock 支持自定义超时/过期阈值，供长耗时刷新安全持锁', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-fix2-'))
  const lockFile = join(root, 'custom.lock')
  // 自定义较短 timeoutMs 应按调用方参数生效，而非硬编码 10s
  await withFileLock(lockFile, async () => {
    const start = Date.now()
    await assert.rejects(
      withFileLock(lockFile, async () => {}, { timeoutMs: 80, staleMs: 5_000 }),
      err => err.status === 409,
    )
    assert.ok(Date.now() - start < 2000, '自定义 timeoutMs 应在 80ms 左右触发超时')
  }, { timeoutMs: 5_000, staleMs: 5_000 })
})

test('审查回归 3：并发 beginChatGPTSubLogin 串行不竞态，畸形回环请求返回 400 不崩溃进程', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-fix3-'))
  const first = await beginChatGPTSubLogin(root, { redirectUri: 'http://127.0.0.1:0/auth/callback' })
  const port = first.port

  // 并发两次发起同一端口登录：串行化后均不抛出 EADDRINUSE，最终只有一个有效监听
  const [a, b] = await Promise.all([
    beginChatGPTSubLogin(root, { redirectUri: `http://127.0.0.1:${port}/auth/callback` }),
    beginChatGPTSubLogin(root, { redirectUri: `http://127.0.0.1:${port}/auth/callback` }),
  ])
  assert.equal(a.port, port)
  assert.equal(b.port, port)

  // 发送畸形路径（含无效主机形式 //）应返回 400 而非未捕获异常崩溃进程
  const malformedStatus = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '//[bad', method: 'GET' }, res => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(malformedStatus, 400)
})

test('KIMI 回归 2：未过期令牌遭遇生图 401 时强制刷新并重试一次，重试仍 401 则停止并提示重新登录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-401-retry-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'revoked-early-tok',
    refreshToken: 'valid-refresh-tok',
    expiresAt: Date.now() + 3600_000,
    email: 'retry@example.com',
    label: 'retry@example.com',
    accountId: 'acct-retry',
  })

  const png = makePng(94, 40)
  const calls = []
  const retryFetch = async (url, init) => {
    calls.push({ url, auth: init.headers?.authorization })
    if (url === CODEX_IMAGE_URL && calls.length === 1) {
      return Response.json({ error: { message: 'token invalidated early' } }, { status: 401 })
    }
    if (url === CODEX_TOKEN) {
      return Response.json({
        access_token: 'reissued-access-tok',
        refresh_token: 'rotated-refresh-tok',
        expires_in: 3600,
      })
    }
    if (url === CODEX_IMAGE_URL) {
      return Response.json({ data: [{ b64_json: png.toString('base64') }] })
    }
    throw new Error(`unexpected url ${url}`)
  }

  const out = await generateChatGPTSubCover('刷新重试测试', { storeRoot: root, format: 'png' }, retryFetch)
  assert.equal(out.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(calls.length, 3)
  assert.equal(calls[0].auth, 'Bearer revoked-early-tok')
  assert.equal(calls[1].url, CODEX_TOKEN)
  assert.equal(calls[2].auth, 'Bearer reissued-access-tok')
  const saved = await readChatGPTSubBlob(root)
  assert.equal(saved.accessToken, 'reissued-access-tok')
  assert.equal(saved.refreshToken, 'rotated-refresh-tok')

  // 刷新后重试依然返回 401：不再循环，直接抛 nonRetryable 重新登录错误
  let secondCalls = 0
  await assert.rejects(
    generateChatGPTSubCover('持续 401', { storeRoot: root, format: 'png' }, async url => {
      secondCalls++
      if (url === CODEX_TOKEN) {
        return Response.json({ access_token: 'still-bad-tok', refresh_token: 'still-ref', expires_in: 3600 })
      }
      return Response.json({ error: { message: 'unauthorized' } }, { status: 401 })
    }),
    err => err.nonRetryable === true && /ChatGPT 订阅授权已失效.*重新登录/.test(err.message),
  )
  assert.equal(secondCalls, 3)
})

test('KIMI 回归 3：429 限流、审核拒绝、地区受限与超时均标记 nonRetryable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-nonretry-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'tok-nr',
    refreshToken: 'ref-nr',
    expiresAt: Date.now() + 3600_000,
    email: 'nr@example.com',
    label: 'nr@example.com',
    accountId: 'acct-nr',
  })

  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, async () => Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 })),
    err => err.nonRetryable === true && /频率|限流|额度/.test(err.message),
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, async () => Response.json({ error: { code: 'content_policy_violation' } }, { status: 400 })),
    err => err.nonRetryable === true && /内容安全审核/.test(err.message),
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, async () => Response.json({ error: { message: 'unsupported_country' } }, { status: 400 })),
    err => err.nonRetryable === true && /地区/.test(err.message),
  )
  await assert.rejects(
    generateChatGPTSubCover('p', { storeRoot: root }, async () => {
      const e = new Error('The operation was aborted due to timeout')
      e.name = 'TimeoutError'
      throw e
    }),
    err => err.nonRetryable === true && /超时/.test(err.message),
  )
})

test('Claude 回归：锁过期时间统一、401 跨进程刷新去重、封面安全区提示与超限文案', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-chatgpt-sub-claude-'))
  await saveChatGPTSubBlob(root, {
    accessToken: 'already-rotated-tok',
    refreshToken: 'ref-rotated',
    expiresAt: Date.now() + 3600_000,
    email: 'claude@example.com',
    label: 'claude@example.com',
    accountId: 'acct-claude',
  })

  // 1. Point 6: 401 强制刷新传入 failedAccessToken 时，若磁盘已是新令牌，直接复用不发多余 refresh 请求
  let refreshCalls = 0
  const reused = await ensureFreshChatGPTSubAuth(root, {
    forceRefresh: true,
    failedAccessToken: 'old-failed-tok',
    fetchImpl: async () => {
      refreshCalls++
      throw new Error('should not refresh when disk already has newer token')
    },
  })
  assert.equal(refreshCalls, 0)
  assert.equal(reused.accessToken, 'already-rotated-tok')

  // 2. Point 2: 锁文件 mtime 为 20 秒前（> 默认 15s，但 < 刷新锁 35s），logoutChatGPTSub 不应抢删正在持有的刷新锁
  const lockPath = join(root, `${CHATGPT_SUB_AUTH_FILE}.lock`)
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, at: Date.now() - 20_000 }))
  const twentySecondsAgo = new Date(Date.now() - 20_000)
  await utimes(lockPath, twentySecondsAgo, twentySecondsAgo)
  let logoutDone = false
  const logoutPromise = logoutChatGPTSub(root).then(() => { logoutDone = true })
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(logoutDone, false, '20 秒的活跃刷新锁不应被 logout 当成 15s 过期锁强行删除')
  const { rm } = await import('node:fs/promises')
  await rm(lockPath, { force: true })
  await logoutPromise
  assert.equal(await readChatGPTSubBlob(root), null)

  // 3. Point 1 & 5: 封面提示词包含中部安全区引导，且超 24 MB 报错不再提示「降低分辨率」
  await saveChatGPTSubBlob(root, {
    accessToken: 'tok-prompt',
    refreshToken: 'ref-prompt',
    expiresAt: Date.now() + 3600_000,
    email: 'p@example.com',
    label: 'p@example.com',
    accountId: 'acct-p',
  })
  let capturedPrompt = ''
  const png = makePng(94, 40)
  await generateChatGPTSubCover('测试封面', { storeRoot: root, format: 'png', subject: '封面' }, async (_url, init) => {
    capturedPrompt = JSON.parse(init.body).prompt
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  })
  assert.match(capturedPrompt, /47:20/)
  assert.match(capturedPrompt, /中部安全区/)

  const hugeB64 = 'A'.repeat(33 * 1024 * 1024)
  await assert.rejects(
    generateChatGPTSubCover('过大图', { storeRoot: root, format: 'png', subject: '封面' }, async () =>
      Response.json({ data: [{ b64_json: hugeB64 }] })),
    err => /超过 24 MB/.test(err.message) && !/降低分辨率/.test(err.message),
  )
})

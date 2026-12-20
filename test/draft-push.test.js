import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { applyXhsDerivative } from '../src/derive.js'
import { createHandler } from '../src/host.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'
import { createZip } from '../src/zip.js'
import { contentImageUrls, describeNetworkError, isWechatImageUrl, placeholderPng, pushWechatDraft, rewriteContentImages } from '../src/wechat.js'
import { deriveDigest, deriveDraftTitle } from '../src/wechat-meta.js'
import { buildFeedCardModel } from '../client/feed-preview-model.js'
import {
  computeDraftProgressPercent,
  extractWhitelistIp,
  formatBytes,
  formatDurationCompact,
  normalizeDraftJob,
  resolveDraftElapsedOrigin,
  resolveDraftPushView,
} from '../client/draft-push-model.js'

const ALLOW_CTX = {
  get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
}

function mockReq(method, url, body) {
  const isBinary = body instanceof Uint8Array || Buffer.isBuffer(body)
  const payload = body === undefined ? '' : (isBinary ? Buffer.from(body) : JSON.stringify(body))
  const req = Readable.from(payload && payload.length ? [Buffer.isBuffer(payload) ? payload : Buffer.from(payload)] : [])
  req.method = method
  req.url = url
  req.headers = {
    host: '127.0.0.1:3000',
    ...(payload && payload.length
      ? {
        'content-type': isBinary ? 'application/zip' : 'application/json',
        'content-length': String(Buffer.isBuffer(payload) ? payload.length : Buffer.byteLength(payload)),
      }
      : {}),
  }
  req.socket = { remoteAddress: '127.0.0.1' }
  return req
}

function mockRes() {
  let resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(name, value) { res.headers[name.toLowerCase()] = value },
    getHeader(name) { return res.headers[name.toLowerCase()] },
    writeHead(status, headers = {}) {
      res.statusCode = status
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
      return res
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) res.body += String(chunk)
      res.writableEnded = true
      resolveDone()
      return res
    },
    on() { return res },
    off() { return res },
    async json() {
      await done
      return res.body ? JSON.parse(res.body) : null
    },
  }
  return res
}

test('rewriteContentImages 按并发上限并行转存正文图片，且保持警告按原图序输出', async () => {
  let inFlight = 0
  let peak = 0
  const events = []
  const png = placeholderPng(4, 4)

  const fetchImpl = async url => {
    const target = String(url)
    if (target.startsWith('https://cdn.example.com/')) {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise(resolve => setTimeout(resolve, target.includes('img-1') ? 12 : 5))
      inFlight -= 1
      if (target.includes('img-2') || target.includes('img-5')) {
        return new Response('missing', { status: 404 })
      }
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    }
    if (target.includes('uploadimg')) {
      return Response.json({ url: 'https://mmbiz.qpic.cn/synced.png' })
    }
    throw new Error(`unexpected ${target}`)
  }

  const html = [1, 2, 3, 4, 5].map(i => `<img src="https://cdn.example.com/img-${i}.png">`).join('')
  const { content, warnings } = await rewriteContentImages(html, {
    token: 'tok',
    fetchImpl,
    concurrency: 3,
    retryDelayMs: 5,
    onProgress: ev => events.push(ev),
  })

  assert.ok(peak >= 2 && peak <= 3, `期望并发峰值在 2..3，实际为 ${peak}`)
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /^第 2 张图没能转存/)
  assert.match(warnings[1], /^第 5 张图没能转存/)
  assert.equal((content.match(/mmbiz\.qpic\.cn\/synced\.png/g) ?? []).length, 3)
  assert.ok(events.some(ev => ev.type === 'images:init' && ev.total === 5))
  assert.ok(events.some(ev => ev.type === 'stage' && ev.stage === 'images'))
  assert.equal(events.filter(ev => ev.type === 'image' && ev.status === 'done').length, 3)
  assert.equal(events.filter(ev => ev.type === 'image' && ev.status === 'failed').length, 2)
})

test('pushWechatDraft 按四道工序发出进度事件，且 onProgress 异常不中断推送', async () => {
  const seen = []
  const png = placeholderPng(4, 4)
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('uploadimg')) return Response.json({ url: 'https://mmbiz.qpic.cn/ok.png' })
    if (target.includes('draft/add')) return Response.json({ media_id: 'DRAFT-1' })
    if (target.startsWith('https://img.example.com/')) return new Response(png)
    throw new Error(`unexpected ${target}`)
  }

  const result = await pushWechatDraft({
    article: { title: '测试推送' },
    html: '<p><img src="https://img.example.com/demo.png"></p>',
    settings: { mp: { appId: 'wx1', appSecret: 'sec1' } },
    cover: { buffer: png, format: 'png' },
    fetchImpl,
    onProgress: ev => {
      seen.push(ev.type === 'stage' ? `stage:${ev.stage}` : `${ev.type}:${ev.status ?? ''}`)
      if (ev.type === 'cover') throw new Error('observer crash')
    },
  })

  assert.equal(result.mediaId, 'DRAFT-1')
  assert.deepEqual(result.warnings, [])
  assert.ok(seen.includes('stage:auth'))
  assert.ok(seen.includes('stage:cover'))
  assert.ok(seen.includes('stage:images'))
  assert.ok(seen.includes('stage:draft'))
  assert.ok(seen.includes('done:'))
})

test('draft-push-model 正确归一化任务、计算单调进度、提炼压图文案与白名单 IP', () => {
  assert.equal(normalizeDraftJob(null, null), null)
  const optimistic = resolveDraftPushView(null, { pending: 'wechat/draft/start' })
  assert.ok(optimistic.isRunning)
  assert.equal(optimistic.steps.length, 3)
  assert.deepEqual(optimistic.steps.map(s => s.shortLabel), ['验印', '封样', '入匣'])

  const withImages = resolveDraftPushView({
    id: 'job-1',
    status: 'running',
    stage: 'images',
    startedAt: 1000,
    cover: { status: 'done', usingPlaceholder: false, bytes: 120000 },
    totalImages: 4,
    images: [
      { index: 0, url: 'https://a.com/1.png', label: '1.png', status: 'done', originalBytes: 400_000, finalBytes: 400_000, compressed: false },
      { index: 1, url: 'https://a.com/2.png', label: '2.png', status: 'compressing', originalBytes: 2_400_000 },
      { index: 2, url: 'https://a.com/3.png', label: '3.png', status: 'fetching' },
      { index: 3, url: 'https://a.com/4.png', label: '4.png', status: 'pending' },
    ],
  })

  assert.equal(withImages.steps.length, 4)
  assert.deepEqual(withImages.steps.map(s => [s.shortLabel, s.state]), [
    ['验印', 'done'],
    ['封样', 'done'],
    ['传图', 'active'],
    ['入匣', 'pending'],
  ])
  assert.equal(withImages.buttonLabel, '同步素材 1/4')
  assert.match(withImages.detail, /第 02 张超过 1 MB.*压缩为 JPEG.*2 张并行/)
  const pMid = withImages.percent
  assert.ok(pMid > computeDraftProgressPercent(normalizeDraftJob({ status: 'running', stage: 'cover', totalImages: 4, images: [] })))
  assert.ok(pMid < computeDraftProgressPercent(normalizeDraftJob({ status: 'running', stage: 'draft', totalImages: 4, images: [] })))

  const succeeded = resolveDraftPushView({
    id: 'job-1',
    status: 'succeeded',
    stage: 'done',
    startedAt: 1000,
    finishedAt: 9400,
    cover: { status: 'done', usingPlaceholder: false, bytes: 120000 },
    totalImages: 2,
    images: [
      { index: 0, url: 'https://a.com/1.png', label: '1.png', status: 'done', compressed: true, originalBytes: 2_000_000, finalBytes: 600_000 },
      { index: 1, url: 'https://a.com/2.png', label: '2.png', status: 'done', compressed: false, originalBytes: 300_000, finalBytes: 300_000 },
    ],
    warnings: [],
  })
  assert.equal(succeeded.percent, 100)
  assert.equal(succeeded.durationText, '8.4s')
  assert.deepEqual(succeeded.receiptTags, ['头条封面', '素材 2 张', '压图 1 张'])

  const failed = resolveDraftPushView({
    id: 'job-2',
    status: 'failed',
    stage: 'auth',
    failedStage: 'auth',
    error: '接口拒绝了请求：本机出口 IP 不在公众号的 IP 白名单里。请加上这个 IP：203.0.113.7',
    errcode: 40164,
    totalImages: 2,
    images: [],
  })
  assert.equal(failed.isFailed, true)
  assert.equal(failed.headline, '验印受阻')
  assert.equal(failed.whitelistIp, '203.0.113.7')
  assert.equal(failed.steps[0].state, 'failed')
  assert.equal(extractWhitelistIp('IP 白名单：2001:db8::42'), '2001:db8::42')
  assert.equal(extractWhitelistIp('AppID 不对'), null)
  assert.equal(formatBytes(1_572_864), '1.50 MB')
  assert.equal(formatDurationCompact(8400), '8.4s')

  const seen = new Map()
  assert.equal(resolveDraftElapsedOrigin(null, true, 10_000, seen), 10_000)
  assert.equal(resolveDraftElapsedOrigin('job-9', true, 11_200, seen), 10_000)
  assert.equal(resolveDraftElapsedOrigin(null, false, 12_000, seen), null)
})

test('host 接口 wechat/draft/start 异步追踪进度并支持 dismiss 清除回执', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-draft-job-'))
  try {
    const store = new Store(root)
    const article = createArticle({ markdown: '# 送印测试\n\n正文段落' })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    await updateSettings(root, { mp: { appId: 'wx123', appSecret: 'a'.repeat(32) } })

    let releaseImage
    const imageGate = new Promise(resolve => { releaseImage = resolve })
    const png = placeholderPng(4, 4)

    const fetchImpl = async url => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
      if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
      if (target.startsWith('https://cdn.example.com/')) {
        await imageGate
        return new Response(png, { headers: { 'content-type': 'image/png' } })
      }
      if (target.includes('uploadimg')) return Response.json({ url: 'https://mmbiz.qpic.cn/ok.png' })
      if (target.includes('draft/add')) return Response.json({ media_id: 'DRAFT-99' })
      throw new Error(`unexpected ${target}`)
    }

    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })

    const startRes = mockRes()
    await handler(
      mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', {
        id: article.id,
        html: '<p><img src="https://cdn.example.com/hero.png"></p>',
      }),
      startRes,
    )
    const started = await startRes.json()
    assert.equal(startRes.statusCode, 200)
    assert.equal(started.ok, true)
    assert.ok(started.jobId)
    assert.equal(started.current.draftJob.status, 'running')
    assert.equal(started.current.draftJob.totalImages, 1)
    assert.equal(started.current.draftJob.images[0].label, 'hero.png')

    releaseImage()

    let finalSnap = null
    for (let i = 0; i < 600; i++) {
      const stateRes = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), stateRes)
      finalSnap = await stateRes.json()
      if (finalSnap.current.draftJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(finalSnap.current.draftJob.status, 'succeeded')
    assert.equal(finalSnap.current.draftJob.mediaId, 'DRAFT-99')
    assert.equal(finalSnap.current.draftJob.images[0].status, 'done')
    const persisted = (await store.read()).articles.find(item => item.id === article.id)
    assert.match(persisted.wechatDraftPushedAt, /^\d{4}-\d{2}-\d{2}T/)

    const dismissRes = mockRes()
    await handler(
      mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/dismiss', { id: article.id, jobId: started.jobId }),
      dismissRes,
    )
    const dismissed = await dismissRes.json()
    assert.equal(dismissRes.statusCode, 200)
    assert.equal(dismissed.current.draftJob, null)
  } finally {
    // maxRetries 吸收 POSIX rm 递归删除时目录项在 readdir 与 rmdir 之间被任务收尾写入重新填入的 ENOTEMPTY 竞态
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('host 接口 wechat/draft/start 遇到 40164 时在 draftJob 定格错误阶段和原因', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-draft-fail-'))
  try {
    const store = new Store(root)
    const article = createArticle({ markdown: '# 白名单报错测试\n\n正文' })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    await updateSettings(root, { mp: { appId: 'wx123', appSecret: 'a'.repeat(32) } })

    const fetchImpl = async () => Response.json({ errcode: 40164, errmsg: 'invalid ip 198.51.100.9, not in whitelist' })
    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })

    const startRes = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', { id: article.id, html: '<p>正文</p>' }), startRes)
    assert.equal(startRes.statusCode, 200)

    let failedSnap = null
    for (let i = 0; i < 600; i++) {
      const stateRes = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), stateRes)
      failedSnap = await stateRes.json()
      if (failedSnap.current.draftJob?.status === 'failed') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(failedSnap.current.draftJob.status, 'failed')
    assert.equal(failedSnap.current.draftJob.failedStage, 'auth')
    assert.equal(failedSnap.current.draftJob.errcode, 40164)
    assert.match(failedSnap.current.draftJob.error, /198\.51\.100\.9/)
  } finally {
    // maxRetries 吸收 POSIX rm 递归删除时目录项在 readdir 与 rmdir 之间被任务收尾写入重新填入的 ENOTEMPTY 竞态
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('草稿标题、摘要与信息流预览自动清理 Markdown 反斜杠转义（如 \\+）', async () => {
  const rawTitle = '朱雀 新条款刚放行，我把开源的公众号\\+小红书'
  assert.equal(deriveDraftTitle({ title: rawTitle }), '朱雀 新条款刚放行，我把开源的公众号+小红书')
  assert.equal(deriveDigest({ summary: '效率提升 2\\+3 倍，零配置\\-直跑' }).text, '效率提升 2+3 倍，零配置-直跑')
  const feed = buildFeedCardModel({ article: { title: rawTitle, summary: '支持公众号\\+小红书' } })
  assert.equal(feed.title, '朱雀 新条款刚放行，我把开源的公众号+小红书')
  assert.equal(feed.summary, '支持公众号+小红书')

  let sent = null
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sent = JSON.parse(init.body).articles[0]
      return Response.json({ media_id: 'DRAFT-ESC' })
    }
    throw new Error(`unexpected ${target}`)
  }
  await pushWechatDraft({
    article: { title: rawTitle, summary: '支持公众号\\+小红书' },
    html: '<p>正文</p>',
    settings: { mp: { appId: 'a', appSecret: 'b' } },
    fetchImpl,
  })
  assert.doesNotMatch(sent.title, /\\/)
  assert.match(sent.title, /公众号\+小红书/)
  assert.equal(sent.digest, '支持公众号+小红书')
})

test('rewriteContentImages 遇网络瞬断自动重试并复用已下载图片，非瞬断错误不盲目重试', async () => {
  const png = placeholderPng(4, 4)
  const counts = { dl1: 0, dl2: 0, dl3: 0, up: 0 }
  const events = []

  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('flaky-dl.png')) {
      counts.dl1 += 1
      if (counts.dl1 === 1) {
        const err = new TypeError('fetch failed')
        err.cause = { code: 'ECONNRESET' }
        throw err
      }
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    }
    if (target.includes('flaky-up.png')) {
      counts.dl2 += 1
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    }
    if (target.includes('missing.png')) {
      counts.dl3 += 1
      return new Response('nope', { status: 404 })
    }
    if (target.includes('uploadimg')) {
      counts.up += 1
      // 第 2 次 uploadimg 模拟微信连接瞬断，验证会复用已下载 buffer 仅重传而不重下
      if (counts.up === 2) {
        const err = new TypeError('fetch failed')
        err.cause = { code: 'UND_ERR_SOCKET' }
        throw err
      }
      return Response.json({ url: 'https://mmbiz.qpic.cn/recovered.png' })
    }
    throw new Error(`unexpected ${target}`)
  }

  const html = [
    '<img src="https://cdn.example.com/flaky-dl.png">',
    '<img src="https://cdn.example.com/flaky-up.png">',
    '<img src="https://cdn.example.com/missing.png">',
  ].join('')

  const { warnings } = await rewriteContentImages(html, {
    token: 'tok',
    fetchImpl,
    concurrency: 1,
    retries: 2,
    retryDelayMs: 5,
    onProgress: ev => events.push(ev),
  })

  assert.equal(counts.dl1, 2, '下载瞬断应重试 1 次后恢复')
  assert.equal(counts.dl2, 1, '仅上传瞬断时应复用已下载数据，不重复下载')
  assert.equal(counts.dl3, 1, '404 非瞬断错误不应浪费重试')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /第 3 张图没能转存.*404/)
  assert.ok(events.some(ev => ev.type === 'image' && ev.status === 'retrying'))
  assert.equal(events.filter(ev => ev.type === 'image' && ev.status === 'done' && ev.retried).length, 2)

  // 解包网络错误为可读中文
  const e = new TypeError('fetch failed')
  e.cause = { code: 'ECONNRESET' }
  assert.equal(describeNetworkError(e), '网络连接被重置')
  assert.equal(describeNetworkError(new TypeError('fetch failed')), '网络请求中断')

  // 模型层正确渲染重试态与重试恢复标签
  const retryingView = resolveDraftPushView({
    id: 'job-r',
    status: 'running',
    stage: 'images',
    totalImages: 2,
    images: [
      { index: 0, url: 'https://a.com/1.png', label: '1.png', status: 'retrying', attempt: 2, maxAttempts: 3 },
      { index: 1, url: 'https://a.com/2.png', label: '2.png', status: 'pending' },
    ],
  })
  assert.match(retryingView.detail, /第 01 张网络波动，正自动第 2\/3 次重试/)

  const recoveredView = resolveDraftPushView({
    id: 'job-r',
    status: 'succeeded',
    stage: 'done',
    updated: true,
    totalImages: 2,
    images: [
      { index: 0, url: 'https://a.com/1.png', label: '1.png', status: 'done', cached: true },
      { index: 1, url: 'https://a.com/2.png', label: '2.png', status: 'done', retried: true },
    ],
  })
  assert.equal(recoveredView.headline, '已更新公众号草稿')
  assert.ok(recoveredView.receiptTags.includes('复用 1 张'))
  assert.ok(recoveredView.receiptTags.includes('重试恢复 1 张'))

  const partialFailed = resolveDraftPushView({
    id: 'job-pf',
    status: 'succeeded',
    stage: 'done',
    totalImages: 2,
    images: [
      { index: 0, url: 'https://a.com/1.png', label: '1.png', status: 'done' },
      { index: 1, url: 'https://a.com/2.png', label: '2.png', status: 'failed', error: '下载图片失败（网络连接被重置），已自动重试 3 次' },
    ],
  })
  assert.match(partialFailed.recoveryHint, /已成功的 1 张已自动缓存.*补传失败素材.*TUN 模式/)
})

test('补传失败素材：持久化复用已传成功的微信图床缓存，并原地 draft/update 更新原草稿', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-draft-cache-'))
  try {
    const store = new Store(root)
    const article = createArticle({ markdown: '# 补传测试\n\n正文' })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    await updateSettings(root, { mp: { appId: 'wx-cache', appSecret: 'b'.repeat(32) } })

    const png = placeholderPng(4, 4)
    const hits = { img1: 0, img2: 0, draftAdd: 0, draftUpdate: 0 }
    let img2Fail = true
    let updatePayload = null

    const fetchImpl = async (url, init) => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
      if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
      if (target.includes('img-1.png')) {
        hits.img1 += 1
        return new Response(png, { headers: { 'content-type': 'image/png' } })
      }
      if (target.includes('img-2.png')) {
        hits.img2 += 1
        if (img2Fail) return new Response('not found', { status: 404 })
        return new Response(png, { headers: { 'content-type': 'image/png' } })
      }
      if (target.includes('uploadimg')) return Response.json({ url: `http://mmecoa.qpic.cn/sz_mmecoa_png/u-${hits.img1}-${hits.img2}/0?from=appmsg` })
      if (target.includes('draft/add')) {
        hits.draftAdd += 1
        return Response.json({ media_id: 'DRAFT-ORIGIN' })
      }
      if (target.includes('draft/update')) {
        hits.draftUpdate += 1
        updatePayload = JSON.parse(init.body)
        return Response.json({ errcode: 0, errmsg: 'ok' })
      }
      throw new Error(`unexpected ${target}`)
    }

    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })
    const html = '<p><img src="https://cdn.example.com/img-1.png"><img src="https://cdn.example.com/img-2.png"></p>'

    // 第 1 次推送：图 1 成功并写入缓存，图 2 失败
    const r1 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', { id: article.id, html }), r1)
    assert.equal(r1.statusCode, 200)
    let snap1 = null
    for (let i = 0; i < 600; i++) {
      const s = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), s)
      snap1 = await s.json()
      if (snap1.current.draftJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(snap1.current.draftJob.mediaId, 'DRAFT-ORIGIN')
    assert.equal(snap1.current.draftJob.images[0].status, 'done')
    assert.equal(snap1.current.draftJob.images[1].status, 'failed')
    assert.equal(hits.img1, 1)
    assert.equal(hits.draftAdd, 1)

    // 缓存落盘无需额外等待：src 里 job.status 置为 succeeded 前已 await flushCache()

    // 第 2 次补传：图 2 恢复，传入 existingMediaId，图 1 应 0 次下载直接复用缓存，并走 draft/update
    img2Fail = false
    const r2 = mockRes()
    await handler(
      mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', { id: article.id, html, existingMediaId: 'DRAFT-ORIGIN' }),
      r2,
    )
    assert.equal(r2.statusCode, 200)
    let snap2 = null
    for (let i = 0; i < 600; i++) {
      const s = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), s)
      snap2 = await s.json()
      if (snap2.current.draftJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(hits.img1, 1, '已成功上传的图 1 必须命中缓存，不再重复下载')
    assert.equal(hits.img2, 2, '只应补传上次失败的图 2')
    assert.equal(hits.draftAdd, 1, '原地更新不应新建重复草稿')
    assert.equal(hits.draftUpdate, 1)
    assert.equal(updatePayload.media_id, 'DRAFT-ORIGIN')
    assert.equal(updatePayload.index, 0)
    assert.equal(typeof updatePayload.articles, 'object')
    assert.equal(Array.isArray(updatePayload.articles), false)
    assert.equal(snap2.current.draftJob.updated, true)
    assert.equal(snap2.current.draftJob.images[0].cached, true)
    assert.equal(snap2.current.draftJob.images[1].status, 'done')

    // 验证 isWechatImageUrl 与 contentImageUrls 同时识别 mmbiz.qpic.cn 和新版 mmecoa.qpic.cn
    assert.equal(isWechatImageUrl('http://mmecoa.qpic.cn/sz_mmecoa_png/abc/0?from=appmsg'), true)
    assert.equal(isWechatImageUrl('https://mmbiz.qpic.cn/mmbiz_png/abc/0'), true)
    assert.equal(isWechatImageUrl('https://res.cloudinary.com/demo/image.png'), false)
    assert.deepEqual(
      contentImageUrls('<img src="http://mmecoa.qpic.cn/a.png"><img src="https://mmbiz.qpic.cn/b.png"><img src="https://res.cloudinary.com/c.png">'),
      ['https://res.cloudinary.com/c.png'],
    )
  } finally {
    // maxRetries 吸收 POSIX rm 递归删除时目录项在 readdir 与 rmdir 之间被任务收尾写入重新填入的 ENOTEMPTY 竞态
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('host 接口 wechat/newspic/start 解包二进制 ZIP、隔离 newspicJob、复用永久素材缓存并按 runId 原地更新', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-newspic-host-'))
  try {
    const store = new Store(root)
    const article = createArticle({
      markdown: '# 母稿长文标题\n\n这是一段充足的母稿测试正文，用来验证小红书画布一键直推小绿书草稿接口。',
    })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    const xhsBody = '这是小红书与小绿书共用的笔记正文，字数充足。'.repeat(6)
    const runRecord = await applyXhsDerivative(store, {
      id: article.id,
      payload: {
        deckStyle: 'editorial',
        title: '一套卡片双份流量',
        body: xhsBody,
        tags: ['AI写作', '公众号', '小绿书'],
        cards: [
          { kind: 'cover', heading: '封面主标题', lines: ['副标题'] },
          { kind: 'list', heading: '清单要点', lines: ['第一条 | 说明', '第二条 | 说明'] },
          { kind: 'steps', heading: '三步走', lines: ['一 | 制版', '二 | 传图', '三 | 入匣'] },
          { kind: 'quote', heading: '金句', lines: ['好资产一鱼两吃。'] },
          { kind: 'end', heading: '尾页', lines: ['欢迎收藏'] },
        ],
      },
    })
    await updateSettings(root, { mp: { name: '小绿书号', appId: 'wx-np', appSecret: 'c'.repeat(32) } })

    const card1 = placeholderPng(108, 144, [20, 40, 60])
    const card2 = placeholderPng(108, 144, [60, 40, 20])
    const card2Edited = placeholderPng(108, 144, [80, 90, 100])

    let materialUploads = 0
    let draftAdds = 0
    let draftUpdates = 0
    let lastAddBody = null
    let lastUpdateBody = null

    const fetchImpl = async (url, init) => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-np' })
      if (target.includes('/cgi-bin/material/add_material')) {
        materialUploads += 1
        return Response.json({ media_id: `NP_MAT_${materialUploads}`, url: `https://mmbiz.qpic.cn/np${materialUploads}.png` })
      }
      if (target.includes('/cgi-bin/draft/add')) {
        draftAdds += 1
        lastAddBody = JSON.parse(init.body)
        return Response.json({ media_id: `NEWSPIC-${100 + draftAdds}` })
      }
      if (target.includes('/cgi-bin/draft/update')) {
        draftUpdates += 1
        lastUpdateBody = JSON.parse(init.body)
        return Response.json({ errcode: 0, errmsg: 'ok' })
      }
      throw new Error(`unexpected ${target}`)
    }

    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })

    const makeZip = (c1, c2, title = '一套卡片双份流量') => createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          id: article.id,
          runId: runRecord.id,
          title,
          content: `${xhsBody}\n\n#AI写作 #公众号 #小绿书`,
          cards: [
            { file: 'card-01.png', label: '01 · 封面' },
            { file: 'card-02.png', label: '02 · 清单' },
          ],
        })),
      },
      { name: 'card-01.png', data: c1 },
      { name: 'card-02.png', data: c2 },
    ])

    // 第 1 次推送：新建小绿书草稿，且不污染长文 draftJob
    const r1 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', makeZip(card1, card2)), r1)
    assert.equal(r1.statusCode, 200)
    const started1 = await r1.json()
    assert.equal(started1.ok, true)
    assert.equal(started1.mpReady, true)
    assert.equal('appId' in started1.mp, false)
    assert.equal('appSecret' in started1.mp, false)
    assert.equal(started1.current.draftJob, null)
    assert.ok(started1.current.newspicJob)

    let snap1 = null
    for (let i = 0; i < 600; i++) {
      const s = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), s)
      snap1 = await s.json()
      if (snap1.current.newspicJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(snap1.current.newspicJob.status, 'succeeded')
    assert.equal(snap1.current.newspicJob.mediaId, 'NEWSPIC-101')
    assert.equal(snap1.current.newspicJob.runId, runRecord.id)
    assert.equal(snap1.current.draftJob, null)
    assert.equal(materialUploads, 2)
    assert.equal(draftAdds, 1)
    assert.equal(lastAddBody.articles[0].article_type, 'newspic')
    assert.equal(lastAddBody.articles[0].title, '一套卡片双份流量')
    assert.deepEqual(snap1.current.xhsRuns[0].wechatNewspic.mediaId, 'NEWSPIC-101')
    assert.deepEqual(snap1.current.xhsRuns[0].wechatNewspic.appId, 'wx-np')

    // 缓存落盘无需额外等待：src 里 newspicJob 状态置为 succeeded 前已 await flushCache()

    // 第 2 次推送同一 runId（仅改第 2 张卡）：自动读取该 run 已存的 mediaId 走 draft/update，第 1 张命中 SHA-256 缓存
    const r2 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', makeZip(card1, card2Edited, '微调后的标题')), r2)
    assert.equal(r2.statusCode, 200)

    let snap2 = null
    for (let i = 0; i < 600; i++) {
      const s = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), s)
      snap2 = await s.json()
      if (snap2.current.newspicJob?.status === 'succeeded' && snap2.current.newspicJob.id !== snap1.current.newspicJob.id) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(snap2.current.newspicJob.updated, true)
    assert.equal(snap2.current.newspicJob.mediaId, 'NEWSPIC-101')
    assert.equal(snap2.current.newspicJob.images[0].cached, true)
    assert.equal(snap2.current.newspicJob.images[1].cached, false)
    assert.equal(materialUploads, 3)
    assert.equal(draftAdds, 1)
    assert.equal(draftUpdates, 1)
    assert.equal(lastUpdateBody.media_id, 'NEWSPIC-101')
    assert.equal(lastUpdateBody.articles.title, '微调后的标题')

    // dismiss 收起小绿书送印单回执
    const dismissRes = mockRes()
    await handler(
      mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/dismiss', { id: article.id, jobId: snap2.current.newspicJob.id }),
      dismissRes,
    )
    const dismissed = await dismissRes.json()
    assert.equal(dismissed.current.newspicJob, null)
  } finally {
    // maxRetries 吸收 POSIX rm 递归删除时目录项在 readdir 与 rmdir 之间被任务收尾写入重新填入的 ENOTEMPTY 竞态
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('resolveDraftPushView 支持 newspic 四道工序（前端制版 -> 验印 -> 传图 -> 入匣）、本地缩略图叠加与回执签', () => {
  const previews = ['blob:local/card-1', 'blob:local/card-2', 'blob:local/card-3']

  // 1) 前端制版阶段（尚未请求服务端）
  const renderView = resolveDraftPushView(null, {
    kind: 'newspic',
    previewUrls: ['blob:local/card-1', '', ''],
    clientRender: {
      active: true,
      done: 1,
      total: 3,
      labels: ['01 · 封面', '02 · 清单', '03 · 尾页'],
      sizes: [420_000, null, null],
    },
  })
  assert.ok(renderView)
  assert.equal(renderView.isRunning, true)
  assert.deepEqual(renderView.steps.map(s => s.id), ['render', 'auth', 'images', 'draft'])
  assert.equal(renderView.steps[0].state, 'active')
  assert.equal(renderView.headline, '光栅化高清卡片')
  assert.match(renderView.detail, /1 \/ 3/)
  assert.equal(renderView.job.images[0].url, 'blob:local/card-1')
  assert.equal(renderView.job.images[1].status, 'rendering')

  // 2) 乐观提交态（ZIP 上传至后端瞬间）
  const submittingView = resolveDraftPushView(null, {
    kind: 'newspic',
    pending: 'wechat/newspic/start',
    previewUrls: previews,
  })
  assert.ok(submittingView)
  assert.equal(submittingView.steps[0].state, 'done')
  assert.equal(submittingView.steps[1].state, 'active')
  assert.ok(submittingView.percent > renderView.percent)

  // 3) 服务端上传永久素材阶段：自动叠加本地 blob 预览 URL
  const uploadingView = resolveDraftPushView({
    id: 'np-job-1',
    kind: 'newspic',
    status: 'running',
    stage: 'images',
    totalImages: 3,
    images: [
      { index: 0, url: '', label: '01 · 封面', status: 'done', cached: true, finalBytes: 420_000 },
      { index: 1, url: '', label: '02 · 清单', status: 'uploading', finalBytes: 510_000 },
      { index: 2, url: '', label: '03 · 尾页', status: 'pending' },
    ],
  }, { kind: 'newspic', previewUrls: previews })
  assert.equal(uploadingView.steps[2].state, 'active')
  assert.equal(uploadingView.job.images[0].url, 'blob:local/card-1')
  assert.equal(uploadingView.job.images[1].url, 'blob:local/card-2')
  assert.match(uploadingView.detail, /正上传第 02 张永久卡片素材/)
  assert.ok(uploadingView.percent > submittingView.percent)

  // 4) 服务端单张失败：给出永久素材 SHA-256 缓存恢复提示
  const failedUploadView = resolveDraftPushView({
    id: 'np-job-fail',
    kind: 'newspic',
    status: 'failed',
    stage: 'images',
    failedStage: 'images',
    error: '第 2 张卡片上传失败（网络连接被重置）',
    totalImages: 3,
    images: [
      { index: 0, url: '', label: '01 · 封面', status: 'done', finalBytes: 420_000 },
      { index: 1, url: '', label: '02 · 清单', status: 'failed', error: '网络连接被重置' },
      { index: 2, url: '', label: '03 · 尾页', status: 'pending' },
    ],
  }, { kind: 'newspic', previewUrls: previews })
  assert.equal(failedUploadView.isFailed, true)
  assert.equal(failedUploadView.headline, '传图受阻')
  assert.match(failedUploadView.recoveryHint, /已上传成功的 1 张卡片已记入/)

  // 5) 入匣完成（原地更新）
  const doneView = resolveDraftPushView({
    id: 'np-job-1',
    kind: 'newspic',
    status: 'succeeded',
    stage: 'done',
    updated: true,
    startedAt: 1000,
    finishedAt: 4200,
    totalImages: 3,
    images: [
      { index: 0, url: '', label: '01 · 封面', status: 'done', cached: true },
      { index: 1, url: '', label: '02 · 清单', status: 'done', compressed: true },
      { index: 2, url: '', label: '03 · 尾页', status: 'done' },
    ],
  }, { kind: 'newspic', previewUrls: previews })
  assert.equal(doneView.percent, 100)
  assert.equal(doneView.headline, '已更新公众号贴图草稿')
  assert.deepEqual(doneView.receiptTags, ['贴图 · 3 张', '首图封面', '复用 1 张', '压图 1 张'])

  // 6) 纯文案同步视图（仅 2 步：验印 -> 入匣，0 重绘 0 重传）
  const textOnlyRunning = resolveDraftPushView({
    id: 'np-job-text',
    kind: 'newspic',
    textOnly: true,
    status: 'running',
    stage: 'draft',
    totalImages: 3,
    images: [
      { index: 0, label: '01 · 封面', status: 'done', cached: true, reused: true },
      { index: 1, label: '02 · 清单', status: 'done', cached: true, reused: true },
      { index: 2, label: '03 · 尾页', status: 'done', cached: true, reused: true },
    ],
  }, { kind: 'newspic' })
  assert.deepEqual(textOnlyRunning.steps.map(s => s.id), ['auth', 'draft'])
  assert.match(textOnlyRunning.detail, /复用全部 3 张/)

  const textOnlyDone = resolveDraftPushView({
    id: 'np-job-text',
    kind: 'newspic',
    textOnly: true,
    status: 'succeeded',
    stage: 'done',
    updated: true,
    totalImages: 3,
    images: [
      { index: 0, label: '01 · 封面', status: 'done', cached: true, reused: true },
      { index: 1, label: '02 · 清单', status: 'done', cached: true, reused: true },
      { index: 2, label: '03 · 尾页', status: 'done', cached: true, reused: true },
    ],
  }, { kind: 'newspic' })
  assert.match(textOnlyDone.detail, /0 重绘 0 重传/)
  assert.ok(textOnlyDone.receiptTags.includes('仅同步文案'))

  // 7) 单张增量制版阶段：仅渲染改动页，其余页标为复用
  const partialRenderView = resolveDraftPushView(null, {
    kind: 'newspic',
    clientRender: {
      active: true,
      done: 0,
      total: 3,
      renderTotal: 1,
      reusedIndices: [0, 2],
      renderedIndices: [],
      labels: ['01 · 封面', '02 · 清单', '03 · 尾页'],
      sizes: [420_000, null, 380_000],
    },
  })
  assert.equal(partialRenderView.counterText, '0 / 1')
  assert.match(partialRenderView.detail, /已改动的 0 \/ 1 张卡片（其余 2 张直接复用）/)
  assert.equal(partialRenderView.job.images[0].cached, true)
  assert.equal(partialRenderView.job.images[1].status, 'rendering')
  assert.equal(partialRenderView.job.images[2].cached, true)
})

test('host 接口 wechat/newspic/start 支持按 cardKey 持久化回执、纯文案 0 图 ZIP 同步、单卡增量更新与失效自动清理回执', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-newspic-inc-'))
  try {
    const store = new Store(root)
    const article = createArticle({
      markdown: '# 增量更新测试母稿\n\n测试正文内容充足。',
    })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    const runRecord = await applyXhsDerivative(store, {
      id: article.id,
      payload: {
        deckStyle: 'editorial',
        title: '初始贴图标题',
        body: '初始贴图正文，字数充足。'.repeat(6),
        tags: ['测试', '贴图', '公众号'],
        cards: [
          { kind: 'cover', heading: '封面', lines: ['副标题'] },
          { kind: 'list', heading: '要点', lines: ['一 | 说明', '二 | 说明'] },
          { kind: 'steps', heading: '步骤', lines: ['1 | 制版', '2 | 传图', '3 | 入匣'] },
          { kind: 'quote', heading: '金句', lines: ['增量更新很快。'] },
          { kind: 'end', heading: '尾页', lines: ['再见'] },
        ],
      },
    })
    await updateSettings(root, { mp: { name: '贴图号', appId: 'wx-inc', appSecret: 'c'.repeat(32) } })

    const card1 = placeholderPng(108, 144, [15, 35, 55])
    const card2 = placeholderPng(108, 144, [55, 35, 15])
    const card2New = placeholderPng(108, 144, [95, 15, 135])

    let uploads = 0
    let adds = 0
    let updates = 0
    let expireReused = false
    let lastUpdate = null

    const fetchImpl = async (url, init) => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-inc' })
      if (target.includes('/cgi-bin/material/add_material')) {
        uploads += 1
        return Response.json({ media_id: `INC_MAT_${uploads}`, url: `https://mmbiz.qpic.cn/inc${uploads}.png` })
      }
      if (target.includes('/cgi-bin/draft/add')) {
        adds += 1
        if (expireReused) return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
        return Response.json({ media_id: `INC_DRAFT_${adds}` })
      }
      if (target.includes('/cgi-bin/draft/update')) {
        updates += 1
        lastUpdate = JSON.parse(init.body)
        if (expireReused) return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
        return Response.json({ errcode: 0, errmsg: 'ok' })
      }
      throw new Error(`unexpected ${target}`)
    }

    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })
    const waitJob = async prevId => {
      for (let i = 0; i < 600; i++) {
        const s = mockRes()
        await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), s)
        const snap = await s.json()
        const job = snap.current.newspicJob
        if (job && job.id !== prevId && job.status !== 'running') return snap
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      throw new Error('newspic job timeout')
    }

    // 1) 首次全量推送，带 cardKey，回执应写入 run.wechatNewspic.cards
    const zip1 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          id: article.id,
          runId: runRecord.id,
          title: '初始贴图标题',
          content: '初始文案',
          cards: [
            { file: 'card-01.png', label: '01 · 封面', cardKey: 'card:sha256:k1' },
            { file: 'card-02.png', label: '02 · 尾页', cardKey: 'card:sha256:k2' },
          ],
        })),
      },
      { name: 'card-01.png', data: card1 },
      { name: 'card-02.png', data: card2 },
    ])
    const r1 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip1), r1)
    assert.equal(r1.statusCode, 200)
    const snap1 = await waitJob(null)
    assert.equal(snap1.current.newspicJob.status, 'succeeded')
    assert.deepEqual(
      snap1.current.xhsRuns[0].wechatNewspic.cards.map(c => [c.cardKey, c.mediaId]),
      [['card:sha256:k1', 'INC_MAT_1'], ['card:sha256:k2', 'INC_MAT_2']],
    )

    // 2) 纯文案同步：ZIP 中只有 manifest.json，不含任何 PNG，0 上传原地更新
    const zip2 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          id: article.id,
          runId: runRecord.id,
          title: '改完的新标题',
          content: '改完的新文案',
          cards: [
            { label: '01 · 封面', cardKey: 'card:sha256:k1', reuseMediaId: 'INC_MAT_1' },
            { label: '02 · 尾页', cardKey: 'card:sha256:k2', reuseMediaId: 'INC_MAT_2' },
          ],
        })),
      },
    ])
    const r2 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip2), r2)
    assert.equal(r2.statusCode, 200)
    const snap2 = await waitJob(snap1.current.newspicJob.id)
    assert.equal(snap2.current.newspicJob.status, 'succeeded')
    assert.equal(snap2.current.newspicJob.updated, true)
    assert.equal(snap2.current.newspicJob.textOnly, true)
    assert.equal(uploads, 2)
    assert.equal(adds, 1)
    assert.equal(updates, 1)
    assert.equal(lastUpdate.articles.title, '改完的新标题')
    assert.equal(lastUpdate.articles.content, '改完的新文案')

    // 3) 单卡增量更新：只传第 2 张 PNG，第 1 张复用
    const zip3 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          id: article.id,
          runId: runRecord.id,
          title: '改第2张图',
          content: '改完的新文案',
          cards: [
            { label: '01 · 封面', cardKey: 'card:sha256:k1', reuseMediaId: 'INC_MAT_1' },
            { file: 'card-02.png', label: '02 · 尾页', cardKey: 'card:sha256:k2_v2' },
          ],
        })),
      },
      { name: 'card-02.png', data: card2New },
    ])
    const r3 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip3), r3)
    assert.equal(r3.statusCode, 200)
    const snap3 = await waitJob(snap2.current.newspicJob.id)
    assert.equal(snap3.current.newspicJob.status, 'succeeded')
    assert.equal(snap3.current.newspicJob.updated, true)
    assert.equal(snap3.current.newspicJob.textOnly, false)
    assert.equal(uploads, 3)
    assert.deepEqual(
      snap3.current.xhsRuns[0].wechatNewspic.cards.map(c => [c.cardKey, c.mediaId]),
      [['card:sha256:k1', 'INC_MAT_1'], ['card:sha256:k2_v2', 'INC_MAT_3']],
    )

    // 4) 若复用素材失效：job 标记 reusedMediaExpired 并清空 cards，但保留草稿 mediaId 供自动全量补传原地更新
    expireReused = true
    const r4 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip2), r4)
    assert.equal(r4.statusCode, 200)
    const snap4 = await waitJob(snap3.current.newspicJob.id)
    assert.equal(snap4.current.newspicJob.status, 'failed')
    assert.equal(snap4.current.newspicJob.reusedMediaExpired, true)
    assert.equal(snap4.current.xhsRuns[0].wechatNewspic.mediaId, 'INC_DRAFT_1')
    assert.equal(snap4.current.xhsRuns[0].wechatNewspic.cards, undefined)
  } finally {
    // maxRetries 吸收 POSIX rm 递归删除时目录项在 readdir 与 rmdir 之间被任务收尾写入重新填入的 ENOTEMPTY 竞态
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

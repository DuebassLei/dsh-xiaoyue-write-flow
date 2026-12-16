import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { createArticle } from '../src/article.js'
import {
  INLINE_STYLE_TEST_JOB_TTL_MS,
  MAX_INLINE_STYLE_TEST_JOB_HISTORY,
  pruneInlineStyleTestJobs,
  route,
} from '../src/host.js'
import { sourceHash } from '../src/inline-diagrams.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'

const crcTable = (() => {
  const table = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) >>> 0 : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
const crc32 = buf => {
  let crc = 0xffffffff
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function makePng(width = 160, height = 90) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const off = y * (width * 3 + 1)
    for (let x = 0; x < width; x++) {
      const p = off + 1 + x * 3
      raw[p] = 0x11
      raw[p + 1] = 0x55
      raw[p + 2] = 0x99
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const TEMPLATE = '16:9 warm hand-drawn explanatory diagram. Cream background, pastel cards, black ink outlines, generous whitespace, no photographs, no 3D.'

async function createHost({ provider = 'ark', key = 'sk-ark', model, modalities = ['text', 'image'], llmReplies = [], fetchImpl, withArticle = true } = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-custom-inline-routes-')))
  let article = null
  if (withArticle) {
    article = createArticle({ markdown: '# 插图路由测试\n\n第一段解释概念。\n\n第二段保持不变。' })
    article.inlineDiagrams = [{
      id: 'diagram-1',
      anchorId: article.blocks[0].id,
      sourceHash: sourceHash(article.blocks[0].text),
      kind: 'flow',
      title: '任务接力',
      reason: '看清步骤关系',
      brief: '输入 → 处理 → 输出，箭头依次向右。',
      status: 'suggested',
    }]
    await store.update(state => { state.articles.push(article); state.currentId = article.id })
  }
  const settings = { coverProvider: provider }
  if (provider === 'minimax') { settings.minimaxKey = key; if (model) settings.minimaxModel = model }
  else if (provider === 'gemini') { settings.geminiKey = key; if (model) settings.geminiModel = model }
  else if (provider === 'openai') { settings.openaiKey = key; if (model) settings.openaiModel = model }
  else { settings.arkKey = key; if (model) settings.arkModel = model }
  await updateSettings(store.root, settings)

  let replyIndex = 0
  const llm = {
    listModels: async () => [{ id: 'm', ...(modalities ? { inputModalities: modalities } : {}) }],
    prepareCall: async () => ({
      config: {},
      async *stream() {
        const next = llmReplies[Math.min(replyIndex++, Math.max(0, llmReplies.length - 1))]
        if (next instanceof Error) throw next
        yield { type: 'text-delta', text: typeof next === 'string' ? next : JSON.stringify(next ?? {}) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }
  const deps = { ctx: { get: name => services[name] ?? null }, store, pipeline: { job: () => null }, fetchImpl }
  const request = async (path, payload) => {
    const req = {
      url: '/dsh-xiaoyue-write-flow/' + path,
      method: payload !== undefined ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload !== undefined) yield Buffer.from(JSON.stringify(payload)) },
    }
    const headers = {}
    let status = 200
    let body
    try {
      await route(deps, req, {
        set statusCode(value) { status = value },
        get statusCode() { return status },
        setHeader(name, value) { headers[name.toLowerCase()] = value },
        end(value) { body = value },
      })
    } catch (err) {
      status = err.status || 500
      body = JSON.stringify({ error: err.message, ...(err.code ? { code: err.code } : {}) })
    }
    return { status, headers, json: () => JSON.parse(body), raw: body }
  }
  return { store, article, request }
}

async function waitTestJob(request, jobId) {
  for (let i = 0; i < 300; i++) {
    const res = await request(`inline-styles/test-status?jobId=${encodeURIComponent(jobId)}`)
    const data = res.json()
    if (data.status !== 'running') return data
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('插图试生成任务未结束')
}

async function waitInline(request) {
  for (let i = 0; i < 300; i++) {
    const state = await request('state')
    const current = state.json().current
    if (!current.inlineDiagramJob) return current
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('正文插图任务未结束')
}

test('GET inline-styles：无文章时可访问，返回 7 套内置、visionSupport 三态与 activeTestJob', async () => {
  for (const [modalities, expected] of [[['text', 'image'], true], [['text'], false], [null, null]]) {
    const { request } = await createHost({ modalities, withArticle: false })
    const res = await request('inline-styles')
    assert.equal(res.status, 200)
    const data = res.json()
    assert.equal(data.styles.length, 7)
    assert.deepEqual(data.warnings, [])
    assert.equal(data.visionSupport, expected)
    assert.equal(data.activeTestJob, null)
  }
})

test('自定义插图完整闭环：analyze → 试生成 → 保存 → state 选择器 → 正式生成 → 删除后历史风格名保留', async () => {
  const png = makePng(320, 180)
  const fetchCalls = []
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init })
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  }
  const { article, request } = await createHost({
    fetchImpl,
    llmReplies: [
      { name: '暖白手绘', description: '温暖纸感与低饱和粉彩', template: TEMPLATE, guidance: '保持大量留白' },
      { kind: 'flow', title: 'AI 写作流水线', brief: '读取素材 → 生成初稿 → 质检 → 回到对应步骤' },
    ],
  })
  const analyzed = await request('inline-styles/analyze', { requirement: '暖白手绘，不要照片' })
  assert.equal(analyzed.status, 200)
  const draft = analyzed.json().draft
  assert.equal(draft.name, '暖白手绘')

  const started = await request('inline-styles/test-generate', { draft, testMarkdown: 'AI 写作系统先读取素材，再生成初稿并质检，发现问题后回到对应步骤。' })
  assert.equal(started.status, 200)
  const jobId = started.json().jobId
  assert.ok(jobId)
  const finished = await waitTestJob(request, jobId)
  assert.equal(finished.status, 'succeeded')
  assert.match(finished.result.previewUrl, /inline-styles\/draft-preview\?token=/)
  assert.equal(finished.result.diagram.kind, 'flow')
  assert.equal(finished.result.diagram.title, 'AI 写作流水线')
  assert.equal('path' in finished.result, false)

  const draftImage = await request(`inline-styles/draft-preview?token=${encodeURIComponent(finished.result.draftToken)}`)
  assert.equal(draftImage.status, 200)
  assert.equal(draftImage.headers['content-type'], 'image/png')
  assert.ok(Buffer.isBuffer(draftImage.raw))

  const saved = await request('inline-styles/save', { ...draft, userRequirement: '暖白手绘，不要照片', previewDraftToken: finished.result.draftToken })
  assert.equal(saved.status, 200)
  const style = saved.json().style
  assert.equal(saved.json().styles.length, 8)
  assert.match(style.previewUrl, /inline-styles\/preview\?id=/)
  assert.equal((await request(`inline-styles/item?id=${encodeURIComponent(style.id)}`)).json().style.template, TEMPLATE)
  assert.equal((await request(`inline-styles/preview?id=${encodeURIComponent(style.id)}`)).headers['content-type'], 'image/png')

  const stateWithStyle = (await request('state')).json().current
  assert.ok(stateWithStyle.inlineDiagramStyles.some(item => item.id === style.id && item.source === 'custom'))
  assert.match(stateWithStyle.inlineDiagramStyles.find(item => item.id === style.id).previewUrl, /inline-styles\/preview/)

  const generated = await request('inline-diagrams/generate', { id: article.id, diagramId: 'diagram-1', style: style.id })
  assert.equal(generated.status, 200)
  const afterGenerate = await waitInline(request)
  assert.equal(afterGenerate.inlineDiagrams[0].status, 'generated')
  assert.equal(afterGenerate.inlineDiagrams[0].style, style.id)
  assert.equal(afterGenerate.inlineDiagrams[0].styleName, '暖白手绘')
  assert.match(JSON.parse(fetchCalls.at(-1).init.body).prompt, /保持大量留白/)

  assert.equal((await request('inline-styles/delete', { id: style.id })).status, 200)
  const afterDelete = (await request('state')).json().current
  assert.ok(!afterDelete.inlineDiagramStyles.some(item => item.id === style.id))
  assert.equal(afterDelete.inlineDiagrams[0].styleName, '暖白手绘')
  assert.ok(afterDelete.inlineDiagrams[0].assetId)
})

test('试生成单活锁与后台任务恢复：并发重复提交返 409 + activeJobId', async () => {
  const png = makePng(320, 180)
  let releaseFetch
  const gate = new Promise(resolve => { releaseFetch = resolve })
  const fetchImpl = async () => {
    await gate
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  }
  const { request } = await createHost({
    fetchImpl,
    llmReplies: [{ kind: 'concept', title: '锁测试', brief: '中心概念连接两个节点' }],
  })
  const draft = { name: '锁测试', description: '描', template: TEMPLATE, guidance: '', useStyleReference: false }
  const first = await request('inline-styles/test-generate', { draft, testMarkdown: '一个中心概念连接两个节点。' })
  assert.equal(first.status, 200)
  const jobId = first.json().jobId
  const duplicate = await request('inline-styles/test-generate', { draft, testMarkdown: '另一个测试正文。' })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.json().activeJobId, jobId)
  assert.equal((await request('inline-styles')).json().activeTestJob.jobId, jobId)
  releaseFetch()
  assert.equal((await waitTestJob(request, jobId)).status, 'succeeded')
})

test('MiniMax 试生成超时保留计费提醒且不重试，任务 TTL 与历史上限常量正确', async () => {
  let fetchCalls = 0
  const { store, request } = await createHost({
    provider: 'minimax',
    key: 'sk-mm',
    fetchImpl: async () => { fetchCalls++; throw new DOMException('timeout', 'TimeoutError') },
    llmReplies: [{ kind: 'flow', title: '超时测试', brief: '输入到输出' }],
  })
  const draft = { name: '超时测试', description: '描', template: TEMPLATE, guidance: '', useStyleReference: false }
  const started = await request('inline-styles/test-generate', { draft, testMarkdown: '输入经过处理后输出。' })
  const finished = await waitTestJob(request, started.json().jobId)
  assert.equal(finished.status, 'failed')
  assert.match(finished.error, /600 秒.*计费/)
  assert.doesNotMatch(finished.error, /请重试/)
  assert.equal(fetchCalls, 1)
  assert.equal(INLINE_STYLE_TEST_JOB_TTL_MS, 30 * 60 * 1000)
  assert.equal(MAX_INLINE_STYLE_TEST_JOB_HISTORY, 20)
  assert.equal(pruneInlineStyleTestJobs(store, Date.now() + INLINE_STYLE_TEST_JOB_TTL_MS + 1000), 1)
  assert.equal((await request(`inline-styles/test-status?jobId=${encodeURIComponent(started.json().jobId)}`)).status, 404)
})

test('非法 ID、缺失资源与损坏预览返回 400/404/415', async () => {
  const { store, request } = await createHost({ fetchImpl: async () => Response.json({ data: [{ b64_json: makePng().toString('base64') }] }) })
  assert.equal((await request('inline-styles/item?id=notebook')).status, 400)
  assert.equal((await request('inline-styles/item?id=custom-inline-deadbeef')).status, 404)
  assert.equal((await request('inline-styles/preview?id=../evil')).status, 400)
  assert.equal((await request('inline-styles/draft-preview?token=not-a-uuid')).status, 400)
  assert.equal((await request('inline-styles/delete', { id: 'notebook' })).status, 400)
  assert.equal((await request('inline-styles/delete', { id: 'custom-inline-deadbeef' })).status, 404)
  const saved = await request('inline-styles/save', {
    name: '损坏预览',
    description: '描',
    template: TEMPLATE,
    guidance: '',
    fallbackReferenceImage: `data:image/png;base64,${makePng().toString('base64')}`,
  })
  assert.equal(saved.status, 200)
  const style = saved.json().style
  const previewPath = join(store.root, 'inline-styles', style.id, 'preview.png')
  await writeFile(previewPath, 'corrupt-text')
  assert.equal((await request(`inline-styles/preview?id=${encodeURIComponent(style.id)}`)).status, 415)
  assert.match(await readFile(previewPath, 'utf8'), /corrupt-text/)
})

test('试生成允许空名称简介并同步校验风格参考图，支持读取已保存 style-ref', async () => {
  const png = makePng(320, 180)
  const refDataUrl = `data:image/png;base64,${png.toString('base64')}`
  const { request } = await createHost({
    fetchImpl: async () => Response.json({ data: [{ b64_json: png.toString('base64') }] }),
    llmReplies: [{ kind: 'concept', title: '无名试生成', brief: '中心概念与两个子节点' }],
  })

  const badRef = await request('inline-styles/test-generate', {
    draft: { name: '', description: '', template: TEMPLATE, guidance: '', useStyleReference: true },
    styleReferenceImage: 'data:image/png;base64,bm90LWEtcG5n',
    testMarkdown: '一段测试正文。',
  })
  assert.equal(badRef.status, 400)

  const ok = await request('inline-styles/test-generate', {
    draft: { name: '', description: '', template: TEMPLATE, guidance: '', useStyleReference: false },
    testMarkdown: '一段测试正文。',
  })
  assert.equal(ok.status, 200)
  const finished = await waitTestJob(request, ok.json().jobId)
  assert.equal(finished.status, 'succeeded')
  assert.equal(finished.result.diagram.title, '无名试生成')

  const saved = await request('inline-styles/save', {
    name: '带参考图风格',
    description: '测试读取 style-ref',
    template: TEMPLATE,
    guidance: '',
    useStyleReference: true,
    styleReferenceImage: refDataUrl,
  })
  assert.equal(saved.status, 200)
  const style = saved.json().style
  assert.match(style.styleReferenceUrl, /inline-styles\/style-ref\?id=/)
  const refRes = await request(`inline-styles/style-ref?id=${encodeURIComponent(style.id)}`)
  assert.equal(refRes.status, 200)
  assert.equal(refRes.headers['content-type'], 'image/png')
  assert.equal((await request('inline-styles/style-ref?id=../evil')).status, 400)
  assert.equal((await request('inline-styles/style-ref?id=custom-inline-deadbeef')).status, 404)
})

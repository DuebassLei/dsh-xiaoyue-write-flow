import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { route } from '../src/host.js'
import { Store } from '../src/store.js'
import { resetPersonalTemplateCaches } from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

const FIXTURE_URL = new URL('./fixtures/xhs-personal-template.json', import.meta.url)

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-xhs-tpl-routes-'))
  const store = new Store(root)
  const article = createArticle({
    markdown: '# ONLY_719 机密标题\n\n第一段含 ONLY_719 原文私密内容。\n\n第二段讲步骤。',
  })
  article.xhsRuns = [
    {
      id: 'r6',
      createdAt: '2026-12-14T10:00:00.000Z',
      payload: {
        mode: 'auto',
        deckStyle: 'editorial',
        designPrompt: '清淡青绿山水风格',
        cards: [{ kind: 'cover', heading: 'ONLY_719 标题' }],
      },
    },
    {
      id: 'r_kit',
      createdAt: '2026-12-14T10:05:00.000Z',
      payload: {
        mode: 'kit',
        deckStyle: 'editorial',
        designPrompt: '红笔手账备课本',
        cards: [{ kind: 'cover', heading: '手账封面' }],
      },
    },
  ]
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })

  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  const request = async (path, payload) => {
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: payload !== undefined ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() {
        if (payload !== undefined) yield Buffer.from(JSON.stringify(payload))
      },
    }
    let rawBody = null
    const res = {
      statusCode: 0,
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value },
      end(value) { rawBody = value },
    }
    try {
      await route(deps, req, res)
    } catch (error) {
      res.statusCode = error.status || 500
      res.setHeader('content-type', 'application/json; charset=utf-8')
      rawBody = JSON.stringify({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.currentRevision ? { currentRevision: error.currentRevision } : {}),
      })
    }
    const ct = String(res.headers['content-type'] || '')
    const body = ct.startsWith('application/json') && typeof rawBody === 'string'
      ? JSON.parse(rawBody)
      : rawBody
    return { status: res.statusCode, headers: res.headers, body }
  }

  return { root, store, article, request }
}

test('Task 10: 个人模板宿主路由完整协议（收藏/列表/详情/预览头与CSP/改名冲突/删除/来源与模式校验/无原文日志）', async t => {
  const { root, article, request } = await setup()
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })

  const fixture = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  const spec = fixture.spec
  const previews = renderTemplatePreviews(spec)

  const logs = []
  const origLog = console.log
  const origWarn = console.warn
  const origErr = console.error
  console.log = (...args) => logs.push(args.join(' '))
  console.warn = (...args) => logs.push(args.join(' '))
  console.error = (...args) => logs.push(args.join(' '))
  t.after(() => {
    console.log = origLog
    console.warn = origWarn
    console.error = origErr
  })

  // 1. 禁止收藏内置 kit 模式作品
  const kitReject = await request('xhs-templates', {
    operationId: 'op_kit_1',
    onSourceConflict: 'check',
    source: { articleId: article.id, runId: 'r_kit' },
    extraction: { eligiblePages: 3, totalPages: 4 },
    spec,
    previews,
  })
  assert.equal(kitReject.status, 400)

  // 2. 禁止收藏不存在的来源文章/版本
  const missingSource = await request('xhs-templates', {
    operationId: 'op_missing_1',
    onSourceConflict: 'check',
    source: { articleId: 'nonexistent', runId: 'r6' },
    extraction: { eligiblePages: 3, totalPages: 4 },
    spec,
    previews,
  })
  assert.equal(missingSource.status, 404)

  // 3. 首次收藏返回 201，同载荷重放返回 200
  const capturePayload = {
    operationId: 'op_create_1',
    onSourceConflict: 'check',
    source: { articleId: article.id, runId: 'r6' },
    extraction: { eligiblePages: 7, totalPages: 8, referencePage: 2 },
    spec,
    previews,
  }
  const created = await request('xhs-templates', capturePayload)
  assert.equal(created.status, 201)
  assert.equal(created.body.created, true)
  assert.match(created.body.id, /^xpt_[0-9a-f]{8,32}$/)

  const replay = await request('xhs-templates', capturePayload)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.id, created.body.id)
  assert.equal(replay.body.created, false)

  // 4. 列表只返回摘要与带版本号的预览 URL，不内联 spec
  const listRes = await request('xhs-templates')
  assert.equal(listRes.status, 200)
  assert.equal(listRes.body.templates.length, 1)
  assert.equal(listRes.body.templates[0].spec, undefined)
  assert.match(listRes.body.templates[0].previews.end, /xhs-templates\/preview\?id=xpt_.*&role=end&v=r1/)

  // 5. 详情路由返回完整 spec
  const itemRes = await request(`xhs-templates/item?id=${created.body.id}`)
  assert.equal(itemRes.status, 200)
  assert.equal(itemRes.body.template.id, created.body.id)
  assert.ok(itemRes.body.template.spec)
  assert.equal(itemRes.body.template.spec.layouts.length, 1)

  // 6. 预览路由返回严格 MIME、nosniff 与 CSP 头，拒绝非法 role
  const previewRes = await request(`xhs-templates/preview?id=${created.body.id}&role=end&v=r1`)
  assert.equal(previewRes.status, 200)
  assert.match(previewRes.headers['content-type'], /^image\/svg\+xml/)
  assert.equal(previewRes.headers['x-content-type-options'], 'nosniff')
  assert.equal(previewRes.headers['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'")
  const svgText = Buffer.isBuffer(previewRes.body) ? previewRes.body.toString('utf8') : String(previewRes.body)
  assert.match(svgText, /viewBox="0 0 1080 1440"/)

  const badRole = await request(`xhs-templates/preview?id=${created.body.id}&role=../../etc/passwd`)
  assert.equal(badRole.status, 400)

  // 7. 改名置 nameCustomized=true，过期修订号返回 409
  const renamed = await request('xhs-templates/rename', {
    id: created.body.id,
    name: '青绿手调版',
    expectedRevision: 1,
  })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.body.template.name, '青绿手调版')
  assert.equal(renamed.body.template.nameCustomized, true)
  assert.equal(renamed.body.template.revision, 2)

  const staleRename = await request('xhs-templates/rename', {
    id: created.body.id,
    name: '过期改名',
    expectedRevision: 1,
  })
  assert.equal(staleRename.status, 409)

  // 8. 删除支持修订保护，删后再查返回 404
  const staleDel = await request('xhs-templates/delete', {
    id: created.body.id,
    expectedRevision: 1,
  })
  assert.equal(staleDel.status, 409)

  const deleted = await request('xhs-templates/delete', {
    id: created.body.id,
    expectedRevision: 2,
  })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.deleted, true)

  const afterDel = await request(`xhs-templates/item?id=${created.body.id}`)
  assert.equal(afterDel.status, 404)

  // 9. 全过程日志零原文泄漏
  assert.doesNotMatch(logs.join('\n'), /ONLY_719/)
})

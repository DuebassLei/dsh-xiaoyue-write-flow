// P0-2：作品输入里选定的内置风格、个人模板与品牌，在策划时由服务端冻结进大纲，并真正驱动逐页设计。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { BrandStore } from '../src/newspic-brand.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'
import { createPersonalTemplate, deletePersonalTemplate, resetPersonalTemplateCaches } from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

const SPEC = {
  deckStyle: 'editorial',
  tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
  palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
  type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
  layouts: [
    { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.2] }] },
    { role: 'interior', pattern: 'interior-text', requiresImage: false, capacity: 160, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }] },
    { role: 'end', pattern: 'end-boat', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }] },
  ],
}

async function setup() {
  const root = tmp('ws-np-choices-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const calls = []
  const fakeModel = async (_ctx, req) => {
    calls.push(req)
    if (req.task === 'newspic-plan') {
      return JSON.stringify({ title: '三步', pages: [{ kind: 'cover', heading: '封面', body: '开篇' }, { kind: 'end', heading: '收尾', body: '收藏' }] })
    }
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading}</h2><p>正文</p></div></xhs-card>`
  }
  const handler = createHandler(mockCtx(), { store, newspicStore, callModelFn: fakeModel })
  const call = async (path, body) => {
    const raw = Buffer.from(JSON.stringify(body))
    const chunks = []
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      writeHead(s) { res.statusCode = s; res.headersSent = true },
      write(c) { chunks.push(Buffer.from(c)) },
      end(c) { if (c != null) chunks.push(Buffer.from(c)) },
    }
    await handler({
      method: 'POST',
      url: `/dsh-xiaoyue-write-flow/${path}`,
      headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
      async *[Symbol.asyncIterator]() { yield raw },
    }, res)
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  }
  return { root, newspicStore, calls, call, brands: new BrandStore(root) }
}

test('个人模板与品牌：策划冻结快照，逐页设计带上模板与品牌，版本保留快照供画布与导出', async t => {
  const { root, newspicStore, calls, call, brands } = await setup()
  t.after(() => resetPersonalTemplateCaches(root))
  const tpl = await createPersonalTemplate(root, {
    operationId: 'op_np_choice',
    onSourceConflict: 'check',
    source: { articleId: 'a_seed', runId: 'r_seed' },
    extraction: { eligiblePages: 3, totalPages: 3 },
    spec: SPEC,
    previews: renderTemplatePreviews(SPEC),
  })
  const brand = await brands.saveProfile({ name: '青禾工作室', signature: '@青禾', cta: '关注获取模板' })
  const work = await newspicStore.create({
    input: { prompt: '番茄工作法', refs: [], templateId: tpl.id, templateRevision: tpl.template.revision, brandId: brand.id, useBrand: true },
  })

  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'review' })
  assert.equal(planned.status, 200)
  const outline = planned.body.outline
  assert.equal(outline.templateId, tpl.id)
  assert.equal(outline.templateSnapshot?.id, tpl.id)
  assert.equal(outline.brandId, brand.id)
  assert.equal(outline.brandSnapshot?.name, '青禾工作室')

  // 客户端改大纲不能篡改服务端冻结的快照
  const revised = await call('newspic/outline/revise', {
    workId: work.id,
    expectedRev: planned.body.work.rev,
    outline: { ...outline, brandSnapshot: { name: '冒名品牌' }, templateSnapshot: null, templateId: null },
  })
  assert.equal(revised.status, 200)
  assert.equal(revised.body.outline.brandSnapshot.name, '青禾工作室')
  assert.equal(revised.body.outline.templateSnapshot?.id, tpl.id)

  // 冻结后删除模板不影响生成
  await deletePersonalTemplate(root, { id: tpl.id })
  const rendered = await call('newspic/render', { workId: work.id, wait: true })
  assert.equal(rendered.status, 200)
  assert.equal(rendered.body.status, 'completed')

  const cardCalls = calls.filter(c => c.task !== 'newspic-plan')
  assert.equal(cardCalls.length, 2)
  const cardPrompt = cardCalls[0].system + cardCalls[0].user
  assert.ok(cardPrompt.includes('templatePageGuide'), '单页提示词应带个人模板版式指引')
  assert.ok(cardPrompt.includes('青禾工作室') && cardPrompt.includes('@青禾'), '单页提示词应带品牌')

  const detail = await newspicStore.get(work.id, { includeRuns: true })
  const run = detail.runs[0]
  assert.equal(run.templateSnapshot?.id, tpl.id)
  assert.equal(run.brandSnapshot?.name, '青禾工作室')
  assert.equal(run.payload.mode, 'personal')
  assert.equal(run.payload.templateSnapshot?.id, tpl.id)
})

test('内置风格：按风格 ID 取完整设计提示词，版本记录风格模式', async () => {
  const { newspicStore, calls, call } = await setup()
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [], kit: 'monocle', style: 'monocle', useBrand: false } })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  assert.equal(planned.status, 200)
  assert.equal(planned.body.outline.kit, 'monocle')
  assert.equal(planned.body.outline.brandSnapshot, null)
  await call('newspic/render', { workId: work.id, wait: true })

  const cardPrompt = calls.find(c => c.task !== 'newspic-plan')
  assert.match(cardPrompt.system + cardPrompt.user, /Monocle/)
  const run = (await newspicStore.get(work.id, { includeRuns: true })).runs[0]
  assert.equal(run.payload.mode, 'kit')
  assert.match(run.payload.designPrompt, /Monocle/)
})

test('所选品牌或模板已删除：策划前直接报错，不浪费模型调用', async () => {
  const { newspicStore, calls, call } = await setup()
  const goneBrand = await newspicStore.create({ input: { prompt: 'x', refs: [], brandId: 'brand_gone', useBrand: true } })
  const r1 = await call('newspic/plan', { workId: goneBrand.id, expectedRev: goneBrand.rev, mode: 'review' })
  assert.equal(r1.status, 404)

  const goneTpl = await newspicStore.create({ input: { prompt: 'x', refs: [], templateId: 'xpt_deadbeef0000', useBrand: false } })
  const r2 = await call('newspic/plan', { workId: goneTpl.id, expectedRev: goneTpl.rev, mode: 'review' })
  assert.ok([400, 404].includes(r2.status))
  assert.equal(calls.length, 0)
})

test('画布「换个风格」：整套重新生成带新风格，新的一套用新风格，旧的一套和品牌不变', async () => {
  const { newspicStore, calls, call, brands } = await setup()
  const brand = await brands.saveProfile({ name: '青禾工作室' })
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [], kit: 'notebook', style: 'notebook', brandId: brand.id, useBrand: true } })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  assert.equal(planned.body.outline.kit, 'notebook')
  await call('newspic/render', { workId: work.id, wait: true })
  const first = (await newspicStore.get(work.id, { includeRuns: true })).runs[0]

  calls.length = 0
  const res = await call('newspic/render', { workId: work.id, style: { kit: 'vinyl' }, wait: true })
  assert.equal(res.status, 200)
  assert.equal(res.body.status, 'completed')
  assert.match(calls[0].system + calls[0].user, /黑胶/)

  const detail = await newspicStore.get(work.id, { includeRuns: true })
  assert.equal(detail.runs.length, 2)
  const old = detail.runs.find(r => r.id === first.id)
  const next = detail.runs.find(r => r.id !== first.id)
  assert.equal(old.outlineSnapshot.kit, 'notebook')
  assert.match(old.payload.designPrompt, /手账/)
  assert.equal(next.styleId, 'vinyl')
  assert.equal(next.outlineSnapshot.kit, 'vinyl')
  assert.match(next.payload.designPrompt, /黑胶/)
  assert.equal(next.brandSnapshot?.name, '青禾工作室')
  assert.equal(detail.outline.kit, 'vinyl')
  assert.equal(detail.input.kit, 'vinyl')
  assert.equal(detail.activeRunId, next.id)
})

test('画布「换个风格」选智能匹配：去掉内置风格，按自由发挥生成', async () => {
  const { newspicStore, call } = await setup()
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [], kit: 'notebook', style: 'notebook', useBrand: false } })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  assert.equal(planned.body.outline.kit, 'notebook')
  await call('newspic/render', { workId: work.id, style: { kit: null }, wait: true })
  const detail = await newspicStore.get(work.id, { includeRuns: true })
  const run = detail.runs.find(r => r.id === detail.activeRunId)
  assert.equal(detail.outline.kit, null)
  assert.equal(run.payload.mode, 'auto')
  assert.equal(run.styleId, 'auto')
})

test('按页重绘不接受换风格：带 style 直接报错，不改大纲', async () => {
  const { newspicStore, call } = await setup()
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [], kit: 'notebook', style: 'notebook', useBrand: false } })
  await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  await call('newspic/render', { workId: work.id, wait: true })
  const detail = await newspicStore.get(work.id, { includeRuns: true })
  const pageId = detail.outline.pages[0].id
  const res = await call('newspic/render', { workId: work.id, runId: detail.runs[0].id, targetPageIds: [pageId], style: { kit: 'vinyl' }, wait: true })
  assert.equal(res.status, 400)
  assert.equal((await newspicStore.get(work.id)).outline.kit, 'notebook')
})

test('版本 payload 带上整套风格：deckStyle、配色、视觉方向、风格 id 与名称', async () => {
  const { newspicStore, call } = await setup()
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [], kit: 'shanshui', style: 'shanshui', useBrand: false } })
  await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  await call('newspic/render', { workId: work.id, wait: true })
  const run = (await newspicStore.get(work.id, { includeRuns: true })).runs[0]
  assert.equal(run.styleId, 'shanshui')
  assert.match(run.styleLabel, /青绿山水/)
  assert.equal(run.payload.mode, 'kit')
  assert.equal(run.payload.deckStyle, 'editorial')
  assert.equal(run.payload.tweaks.preset, 'emerald')
  assert.ok('artDirection' in run.payload)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { planWorkOutline } from '../src/newspic-plan.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const rawOutline = () => ({
  title: '策划中止',
  publishCopy: '文案',
  tags: ['t'],
  pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: '内容', assetIds: [], locked: false }],
})

test('planWorkOutline shouldAbort 为真时不写大纲（调模型前）', async () => {
  const store = new NewspicStore(tmp('ws-np-abort1-'))
  const work = await store.create({ title: '', input: { prompt: '做一套图' } })
  let calls = 0
  await assert.rejects(
    planWorkOutline({ newspicStore: store, workId: work.id, callPlanner: async () => { calls += 1; return rawOutline() }, shouldAbort: async () => true }),
    err => err.code === 'NEWSPIC_PLAN_ABORTED' && err.status === 409,
  )
  const after = await store.get(work.id)
  assert.ok(!after.outline)
  assert.equal(after.status, 'draft')
  assert.equal(calls, 0)
})

test('planWorkOutline shouldAbort 在模型返回后才变真：不写盘', async () => {
  const store = new NewspicStore(tmp('ws-np-abort2-'))
  const work = await store.create({ title: '', input: { prompt: '做一套图' } })
  let aborted = false
  let calls = 0
  await assert.rejects(
    planWorkOutline({
      newspicStore: store,
      workId: work.id,
      callPlanner: async () => { calls += 1; aborted = true; return rawOutline() },
      shouldAbort: async () => aborted,
    }),
    err => err.code === 'NEWSPIC_PLAN_ABORTED',
  )
  const after = await store.get(work.id)
  assert.ok(!after.outline)
  assert.equal(after.status, 'draft')
  assert.equal(calls, 1)
})

// ---- startGenerateJob ----
import { readFileSync } from 'node:fs'
import { readActiveJobLeaseSync } from '../src/job-lease.js'
import { releaseCancelledPlanning, startGenerateJob } from '../src/newspic-generate.js'
import { NEWSPIC_JOB_SCOPE, cancelRenderJob, retryFailedPages } from '../src/newspic-jobs.js'

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const threePages = () => ({
  title: '三页', publishCopy: '文案', tags: ['t'],
  pages: ['p1', 'p2', 'p3'].map((id, i) => ({ id, kind: i === 0 ? 'cover' : 'list', heading: `页${i + 1}`, body: '内容', assetIds: [], locked: false })),
})
const okRender = async ({ page }) => ({ id: page.id, kind: page.kind, heading: page.heading, html: `<div>${page.heading}</div>` })
async function setup(prefix, input = { prompt: '做一套图' }) {
  const root = tmp(prefix)
  const store = new NewspicStore(root)
  const work = await store.create({ title: '', input })
  return { root, store, work }
}
const leaseHeld = (root, id) => Boolean(readActiveJobLeaseSync(root, id, NEWSPIC_JOB_SCOPE))

test('generate：立即返回策划中任务，后台策划后出图完成', async () => {
  const { root, store, work } = await setup('ws-gen1-')
  const gate = deferred()
  const planner = async () => { await gate.promise; return threePages() }
  const res = await startGenerateJob({ root, newspicStore: store, workId: work.id, callPlanner: planner, renderPage: okRender })
  assert.equal(res.work.status, 'generating')
  assert.equal(res.work.jobs.active.phase, 'planning')
  assert.equal(res.work.jobs.active.status, 'running')
  assert.equal(res.jobId, res.work.jobs.active.id)
  const startedAt = res.work.jobs.active.startedAt
  gate.resolve()
  await res.settled
  const job = await store.readJob(work.id)
  assert.equal(job.phase, 'rendering')
  assert.equal(job.status, 'completed')
  assert.equal(job.planStartedAt, startedAt)
  const after = await store.get(work.id)
  assert.equal(after.status, 'editing')
  assert.ok(after.activeRunId)
  assert.equal(leaseHeld(root, work.id), false)
})

test('generate：同 requestId 幂等，不同 requestId 409', async () => {
  const { root, store, work } = await setup('ws-gen2-')
  const gate = deferred()
  let calls = 0
  const planner = async () => { calls += 1; await gate.promise; return threePages() }
  const args = { root, newspicStore: store, workId: work.id, callPlanner: planner, renderPage: okRender }
  const a = await startGenerateJob({ ...args, requestId: 'r1' })
  const b = await startGenerateJob({ ...args, requestId: 'r1' })
  assert.equal(b.jobId, a.jobId)
  await assert.rejects(startGenerateJob({ ...args, requestId: 'r2' }), err => err.status === 409 && err.message === '这件作品正在生成')
  gate.resolve()
  await a.settled
  assert.equal(calls, 1)
})

test('generate：非草稿 409', async () => {
  const { root, store, work } = await setup('ws-gen3-')
  await store.save(work.id, { keepRev: true, mutate(d) { d.outline = { ...threePages(), rev: 1 }; d.status = 'awaiting-review' } })
  await assert.rejects(
    startGenerateJob({ root, newspicStore: store, workId: work.id, callPlanner: async () => threePages(), renderPage: okRender }),
    err => err.status === 409 && err.message === '这件作品已策划过，请从大纲或画布继续',
  )
})

test('generate：策划中取消 → 无大纲、仍是草稿、不出图', async () => {
  const { root, store, work } = await setup('ws-gen4-')
  const gate = deferred()
  let renders = 0
  const res = await startGenerateJob({
    root, newspicStore: store, workId: work.id,
    callPlanner: async () => { await gate.promise; return threePages() },
    renderPage: async a => { renders += 1; return okRender(a) },
  })
  await cancelRenderJob({ newspicStore: store, workId: work.id })
  gate.resolve()
  await res.settled
  const after = await store.get(work.id)
  assert.ok(!after.outline?.pages?.length)
  assert.equal((await store.readJob(work.id)).status, 'cancelled')
  assert.equal(renders, 0)
  assert.equal(leaseHeld(root, work.id), false)
  const raw = JSON.parse(readFileSync(join(root, 'newspic', 'works', work.id, 'work.json'), 'utf8'))
  assert.equal(raw.status, 'draft')
})

test('generate：大纲已写、出图前取消 → 停在待确认大纲', async () => {
  const { root, store, work } = await setup('ws-gen5-')
  const realSave = store.save.bind(store)
  store.save = async (id, opts) => {
    const saved = await realSave(id, opts)
    if (saved?.outline?.pages?.length) await cancelRenderJob({ newspicStore: store, workId: id })
    return saved
  }
  let renders = 0
  const res = await startGenerateJob({
    root, newspicStore: store, workId: work.id,
    callPlanner: async () => threePages(),
    renderPage: async a => { renders += 1; return okRender(a) },
  })
  await res.settled
  const after = await store.get(work.id)
  assert.equal(after.outline.pages.length, 3)
  assert.equal(after.status, 'awaiting-review')
  assert.equal(renders, 0)
  assert.equal((await store.readJob(work.id)).status, 'cancelled')
  assert.equal(leaseHeld(root, work.id), false)
})

test('generate：策划失败 → 任务 failed/planning，输入原样，租约释放', async () => {
  const { root, store, work } = await setup('ws-gen6-')
  const before = structuredClone((await store.get(work.id)).input)
  const res = await startGenerateJob({
    root, newspicStore: store, workId: work.id,
    callPlanner: async () => { throw new Error('策划模型未返回有效大纲') },
    renderPage: okRender,
  })
  await res.settled
  const job = await store.readJob(work.id)
  assert.equal(job.status, 'failed')
  assert.equal(job.phase, 'planning')
  assert.equal(job.error, '策划模型未返回有效大纲')
  const after = await store.get(work.id)
  assert.equal(after.status, 'draft')
  assert.deepEqual(after.input, before)
  assert.equal(leaseHeld(root, work.id), false)
})

test('generate：修订冲突文案', async () => {
  const { root, store, work } = await setup('ws-gen7-')
  const staleRev = work.rev
  await store.save(work.id, { expectedRev: staleRev, patch: { title: 'x' } })
  const res = await startGenerateJob({
    root, newspicStore: store, workId: work.id, expectedRev: staleRev,
    callPlanner: async () => threePages(), renderPage: okRender,
  })
  await res.settled
  const job = await store.readJob(work.id)
  assert.equal(job.status, 'failed')
  assert.equal(job.error, '这件作品在别处被改动了，请重新生成')
})

test('generate：出图中途取消后能补完剩余页', async () => {
  const { root, store, work } = await setup('ws-gen8-')
  const gate = deferred()
  let cancelled = false
  const renderPage = async a => {
    if (a.page.id === 'p2' && !cancelled) { cancelled = true; await cancelRenderJob({ newspicStore: store, workId: work.id }); await gate.promise }
    return okRender(a)
  }
  const res = await startGenerateJob({
    root, newspicStore: store, workId: work.id, callPlanner: async () => threePages(), renderPage, concurrency: 1,
  })
  await new Promise(r => setTimeout(r, 50))
  gate.resolve()
  await res.settled
  await retryFailedPages({ root, newspicStore: store, workId: work.id, renderPage: okRender })
  const w = await store.get(work.id)
  const run = await store.getRun(work.id, w.activeRunId)
  assert.deepEqual(run.payload.cards.filter(c => c.html).map(c => c.id).sort(), ['p1', 'p2', 'p3'])
})

test('generate：路由 newspic/generate 已挂载且只回 jobId 与 work', () => {
  const src = readFileSync(new URL('../src/newspic-routes.js', import.meta.url), 'utf8')
  assert.match(src, /case 'newspic\/generate'/)
  assert.match(src, /helpers\.json\(res, 200, \{ jobId, work \}\)/)
})

test('generate：策划中取消立即放租约，马上再生成不 409；旧策划返回后不写大纲、不扰新任务', async () => {
  const { root, store, work } = await setup('ws-gen9-')
  const gateA = deferred()
  const plannerA = async () => { await gateA.promise; return { ...threePages(), title: '旧策划' } }
  const a = await startGenerateJob({ root, newspicStore: store, workId: work.id, requestId: 'rA', callPlanner: plannerA, renderPage: okRender })
  await cancelRenderJob({ newspicStore: store, workId: work.id })
  releaseCancelledPlanning(work.id, a.jobId)
  assert.equal(leaseHeld(root, work.id), false)
  const gateB = deferred()
  const b = await startGenerateJob({
    root, newspicStore: store, workId: work.id, requestId: 'rB',
    callPlanner: async () => { await gateB.promise; return { ...threePages(), title: '新策划' } },
    renderPage: okRender,
  })
  assert.notEqual(b.jobId, a.jobId)
  gateA.resolve()
  await a.settled
  assert.ok(!(await store.get(work.id)).outline?.pages?.length)
  const midJob = await store.readJob(work.id)
  assert.equal(midJob.id, b.jobId)
  assert.equal(midJob.status, 'running')
  assert.equal(leaseHeld(root, work.id), true)
  gateB.resolve()
  await b.settled
  const after = await store.get(work.id)
  assert.equal(after.outline.title, '新策划')
  assert.equal(after.status, 'editing')
  const job = await store.readJob(work.id)
  assert.equal(job.id, b.jobId)
  assert.equal(job.status, 'completed')
  assert.equal(leaseHeld(root, work.id), false)
})

test('generate：取消路由在策划中立即放租约，马上再「直接生成」不 409', async () => {
  const { createHandler } = await import('../src/host.js')
  const { Store } = await import('../src/store.js')
  const root = tmp('ws-gen-route-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const gates = []
  const fakeModel = async (_ctx, req) => {
    if (req.task === 'newspic-plan') {
      const gate = deferred()
      gates.push(gate)
      await gate.promise
      return JSON.stringify({ title: `第${gates.length}次`, pages: [{ kind: 'cover', heading: '封面', body: 'a' }, { kind: 'end', heading: '收尾', body: 'b' }] })
    }
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading}</h2></div></xhs-card>`
  }
  const handler = createHandler({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) }, { store, newspicStore, callModelFn: fakeModel })
  const call = async (path, body) => {
    const raw = Buffer.from(JSON.stringify(body))
    const chunks = []
    const res = {
      statusCode: 200, headersSent: false, setHeader() {},
      writeHead(s) { res.statusCode = s; res.headersSent = true },
      write(c) { chunks.push(Buffer.from(c)) },
      end(c) { if (c != null) chunks.push(Buffer.from(c)) },
    }
    await handler({
      method: 'POST', url: `/dsh-xiaoyue-write-flow/${path}`,
      headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
      async *[Symbol.asyncIterator]() { yield raw },
    }, res)
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  }
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [] } })
  const a = await call('newspic/generate', { workId: work.id, expectedRev: work.rev, requestId: 'rA' })
  assert.equal(a.status, 200)
  const cancel = await call('newspic/cancel', { workId: work.id })
  assert.equal(cancel.body.cancelled, true)
  assert.equal(leaseHeld(root, work.id), false)
  const b = await call('newspic/generate', { workId: work.id, expectedRev: cancel.body.work.rev, requestId: 'rB' })
  assert.equal(b.status, 200, JSON.stringify(b.body))
  assert.notEqual(b.body.jobId, a.body.jobId)
})

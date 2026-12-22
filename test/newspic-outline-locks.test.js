import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { planWorkOutline } from '../src/newspic-plan.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'np-locks-'))
const page = (id, heading, locked = false) => ({ id, kind: 'list', heading, body: 'b', locked })

async function seed(ns, lockedIndex = 1) {
  const w = await ns.create({ title: 't', input: { prompt: 'x' } })
  const pages = [page('p1', '封面'), page('p2', '第二页'), page('p3', '第三页')]
  pages[lockedIndex] = { ...pages[lockedIndex], heading: '锁定页', locked: true }
  return ns.save(w.id, { expectedRev: w.rev, patch: { outline: { title: 't', pages } } })
}

async function call(handler, path, body) {
  const raw = Buffer.from(JSON.stringify(body))
  const req = {
    method: 'POST',
    url: `/dsh-xiaoyue-write-flow/${path}`,
    headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
    async *[Symbol.asyncIterator]() { yield raw },
  }
  const chunks = []
  const res = {
    statusCode: 200, headersSent: false, writableEnded: false,
    setHeader() {}, getHeader() {}, on() {}, off() {},
    writeHead(s) { res.statusCode = s; res.headersSent = true },
    end(d) { if (d != null) chunks.push(Buffer.from(String(d))); res.writableEnded = true },
  }
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
}

test('newspic/save cannot rewrite the outline (locks are enforced by outline/revise)', async () => {
  const root = tmp()
  const ns = new NewspicStore(root)
  const work = await seed(ns)
  const handler = createHandler({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) }, { store: new Store(root), newspicStore: ns })
  const r = await call(handler, 'newspic/save', {
    workId: work.id,
    expectedRev: work.rev,
    patch: { title: '新标题', outline: { title: 't', pages: [page('p1', '封面'), page('p2', '被改了', true), page('p3', '第三页')] } },
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const after = await ns.get(work.id)
  assert.equal(after.outline.pages[1].heading, '锁定页')
  assert.equal(after.title, '新标题')
})

test('AI re-planning keeps locked pages at their position, verbatim', async () => {
  const root = tmp()
  const ns = new NewspicStore(root)
  const work = await seed(ns)
  await planWorkOutline({
    newspicStore: ns,
    workId: work.id,
    mode: 'review',
    callPlanner: async () => ({ title: 't', pages: [page('p1', 'AI 封面'), page('p2', 'AI 改写第二页'), page('p3', 'AI 第三页'), page('p4', 'AI 第四页')] }),
  })
  const { pages } = (await ns.get(work.id)).outline
  assert.deepEqual(pages.map(p => p.heading), ['AI 封面', '锁定页', 'AI 第三页', 'AI 第四页'])
  assert.equal(pages[1].locked, true)
  assert.equal(new Set(pages.map(p => p.id)).size, pages.length)
})

test('AI re-planning renames an AI page that reuses a locked page id elsewhere', async () => {
  const root = tmp()
  const ns = new NewspicStore(root)
  const work = await seed(ns)
  await planWorkOutline({
    newspicStore: ns,
    workId: work.id,
    mode: 'review',
    callPlanner: async () => ({ title: 't', pages: [page('p2', 'AI 封面'), page('x1', 'AI 第二页'), page('p3', 'AI 第三页')] }),
  })
  const { pages } = (await ns.get(work.id)).outline
  assert.deepEqual(pages.map(p => p.heading), ['AI 封面', '锁定页', 'AI 第三页'])
  assert.equal(pages[1].id, 'p2')
  assert.equal(new Set(pages.map(p => p.id)).size, 3)
})

test('AI re-planning with too few pages for a locked position is refused, outline untouched', async () => {
  const root = tmp()
  const ns = new NewspicStore(root)
  const work = await seed(ns, 2)
  await assert.rejects(
    planWorkOutline({
      newspicStore: ns,
      workId: work.id,
      mode: 'review',
      callPlanner: async () => ({ title: 't', pages: [page('p1', 'AI 封面'), page('p2', 'AI 第二页')] }),
    }),
    err => err.status === 409 && err.code === 'OUTLINE_LOCK_CONFLICT',
  )
  assert.equal((await ns.get(work.id)).outline.pages[2].heading, '锁定页')
})

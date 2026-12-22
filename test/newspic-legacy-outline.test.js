// P1-4：迁移来的旧作品只有图卡没有大纲：重新生成先给出明确错误码，再按现有图卡整理成待确认大纲，确认后生成新版本、旧版本保留。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-legacy-'))
  const newspicStore = new NewspicStore(root)
  const fakeModel = async (_ctx, req) => {
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>新版 ${targetCard.heading}</h2></div></xhs-card>`
  }
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore, callModelFn: fakeModel })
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
      method: 'POST',
      url: `/dsh-xiaoyue-write-flow/${path}`,
      headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
      async *[Symbol.asyncIterator]() { yield raw },
    }, res)
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  }
  // 模拟迁移结果：outline 为 null，只有一套旧版图卡（旧卡没有页 ID）
  const work = await newspicStore.create({ input: { prompt: '', refs: [] } })
  const saved = await newspicStore.saveRun(work.id, {
    expectedRev: work.rev,
    run: {
      id: 'run_legacy',
      payload: {
        title: '旧作品',
        body: '旧文案',
        tags: ['旧'],
        cards: [
          { kind: 'cover', heading: '旧封面', lines: ['第一行'], html: '<div>旧封面</div>' },
          { kind: 'list', heading: '旧要点', lines: ['一', '二'], html: '<div>旧要点</div>' },
        ],
      },
    },
  })
  return { newspicStore, call, workId: work.id, rev: saved.work.rev }
}

test('旧作品没有大纲：重新生成返回 NEWSPIC_OUTLINE_MISSING，而不是笼统的 400', async () => {
  const { call, workId } = await setup()
  const res = await call('newspic/render', { workId, wait: true })
  assert.equal(res.status, 409)
  assert.equal(res.body.code, 'NEWSPIC_OUTLINE_MISSING')
})

test('按现有图卡整理成待确认大纲，确认后生成新版本，旧版本原样保留', async () => {
  const { newspicStore, call, workId, rev } = await setup()
  const adopted = await call('newspic/outline/from-run', { workId, expectedRev: rev })
  assert.equal(adopted.status, 200)
  assert.equal(adopted.body.work.status, 'awaiting-review')
  assert.deepEqual(adopted.body.outline.pages.map(p => p.heading), ['旧封面', '旧要点'])
  assert.equal(adopted.body.outline.pages[1].body, '一\n二')

  const rendered = await call('newspic/render', { workId, wait: true })
  assert.equal(rendered.status, 200)
  assert.equal(rendered.body.status, 'completed')
  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.equal(detail.runs.length, 2)
  const legacy = detail.runs.find(r => r.id === 'run_legacy')
  assert.deepEqual(legacy.payload.cards.map(c => c.html), ['<div>旧封面</div>', '<div>旧要点</div>'])
  assert.equal(detail.activeRunId, rendered.body.runId)
})

test('已有大纲的作品不能再从图卡覆盖大纲', async () => {
  const { call, workId, rev } = await setup()
  const first = await call('newspic/outline/from-run', { workId, expectedRev: rev })
  const again = await call('newspic/outline/from-run', { workId, expectedRev: first.body.work.rev })
  assert.equal(again.status, 409)
})

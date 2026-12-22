import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createHandler } from '../src/host.js'
import { findNewspicProject, saveNewspicProject, deleteNewspicProject, clearNewspicProjectReceipts } from '../src/newspic-store.js'
import { Store } from '../src/store.js'
import { updateSettings } from '../src/settings.js'
import { createZip } from '../src/zip.js'
import { placeholderPng } from '../src/wechat.js'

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

test('独立贴图项目：CRUD、项目推送全链路（回执按 pageId 记账 + 40007 清回执）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'newspic-project-'))
  const store = new Store(root)
  try {
    await updateSettings(root, { mp: { name: '贴图台', appId: 'wx-np-studio', appSecret: 'd'.repeat(32) } })
    await saveNewspicProject(store, {
      id: 'npA', title: '独立贴图', content: '工作台文案', deckStyle: 'tech',
      pages: [
        { id: 'pA', kind: 'cover', heading: '封面页', lines: ['第一页'] },
        { id: 'pB', kind: 'end', heading: '尾页', lines: ['第二页'] },
      ],
    })

    let uploads = 0
    let adds = 0
    let updates = 0
    let expireReused = false
    const fetchImpl = async url => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-np' })
      if (target.includes('/cgi-bin/material/add_material')) {
        uploads += 1
        return Response.json({ media_id: `NP_MAT_${uploads}`, url: `https://mmbiz.qpic.cn/np${uploads}.png` })
      }
      if (target.includes('/cgi-bin/draft/add')) {
        adds += 1
        if (expireReused) return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
        return Response.json({ media_id: `NP_DRAFT_${adds}` })
      }
      if (target.includes('/cgi-bin/draft/update')) {
        updates += 1
        if (expireReused) return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
        return Response.json({ errcode: 0, errmsg: 'ok' })
      }
      throw new Error(`unexpected ${target}`)
    }

    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })
    const waitProjectJob = async () => {
      let lastBody = null
      for (let i = 0; i < 600; i++) {
        const s = mockRes()
        await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/newspic/projects'), s)
        const data = await s.json()
        lastBody = data
        const job = data.jobs?.npA
        if (job && job.status !== 'running') return data
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      throw new Error(`project newspic job timeout, last=${JSON.stringify(lastBody).slice(0, 600)}`)
    }

    // 1) 项目模式首次全量推送：manifest 只带 projectId，不依赖 article
    const zip1 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          projectId: 'npA',
          title: '独立贴图标题',
          content: '独立文案',
          cards: [
            { file: 'card-01.png', label: '01 · 封面', cardKey: 'card:sha256:pa' },
            { file: 'card-02.png', label: '02 · 尾页', cardKey: 'card:sha256:pb' },
          ],
        })),
      },
      { name: 'card-01.png', data: placeholderPng(108, 144, [20, 40, 60]) },
      { name: 'card-02.png', data: placeholderPng(108, 144, [60, 40, 20]) },
    ])
    const r1 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip1), r1)
    assert.equal(r1.statusCode, 200)
    const body1 = await r1.json()
    assert.equal(body1.ok, true)
    assert.equal(body1.projectId, 'npA')
    const data1 = await waitProjectJob()
    assert.equal(data1.jobs.npA.status, 'succeeded')
    const project1 = await findNewspicProject(store, 'npA')
    assert.equal(project1.push.mediaId, 'NP_DRAFT_1')
    assert.equal(project1.push.appId, 'wx-np-studio')
    assert.deepEqual(
      project1.push.cards.map(c => [c.pageId, c.cardKey, c.mediaId]),
      [['pA', 'card:sha256:pa', 'NP_MAT_1'], ['pB', 'card:sha256:pb', 'NP_MAT_2']],
    )

    // 2) 纯文案更新：回执全命中，manifest 只有复用 mediaId，不再上传素材
    const zip2 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          projectId: 'npA',
          title: '改标题',
          content: '改文案',
          cards: [
            { label: '01 · 封面', cardKey: 'card:sha256:pa', reuseMediaId: 'NP_MAT_1', format: 'png', finalBytes: 1000 },
            { label: '02 · 尾页', cardKey: 'card:sha256:pb', reuseMediaId: 'NP_MAT_2', format: 'png', finalBytes: 1000 },
          ],
        })),
      },
    ])
    const r2 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip2), r2)
    assert.equal(r2.statusCode, 200)
    const data2 = await waitProjectJob()
    assert.equal(data2.jobs.npA.status, 'succeeded')
    assert.equal(data2.jobs.npA.textOnly, true)
    assert.equal(data2.jobs.npA.updated, true, '纯文案更新应走 draft/update 原地更新')
    const project2 = await findNewspicProject(store, 'npA')
    assert.equal(project2.push.mediaId, 'NP_DRAFT_1', '原地更新不产生新 media_id')
    assert.equal(updates, 1, '纯文案更新应调用 draft/update')
    assert.equal(uploads, 2, '纯文案更新不应重复上传素材')

    // 3) 40007：复用素材失效 → 清项目回执 + job 标记 reusedMediaExpired
    expireReused = true
    const zip3 = createZip([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify({
          projectId: 'npA',
          cards: [
            { label: '01 · 封面', cardKey: 'card:sha256:pa', reuseMediaId: 'NP_MAT_1' },
            { label: '02 · 尾页', cardKey: 'card:sha256:pb', reuseMediaId: 'NP_MAT_2' },
          ],
        })),
      },
    ])
    const r3 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', zip3), r3)
    assert.equal(r3.statusCode, 200)
    const data3 = await waitProjectJob()
    assert.equal(data3.jobs.npA.status, 'failed')
    assert.equal(data3.jobs.npA.reusedMediaExpired, true)
    const project3 = await findNewspicProject(store, 'npA')
    assert.equal(project3.push, null, '40007 后项目回执应被清空')

    // 4) 项目 CRUD 路由 + 未知项目推送报 404
    const saveRes = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/newspic/project/save', {
      project: { id: 'npB', title: '第二个项目', pages: [{ id: 'q1', kind: 'quote', lines: ['一句'] }] },
    }), saveRes)
    assert.equal(saveRes.statusCode, 200)
    const savedBody = await saveRes.json()
    assert.equal(savedBody.project.pages.length, 1)

    const missRes = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/newspic/start', createZip([{
      name: 'manifest.json',
      data: new TextEncoder().encode(JSON.stringify({ projectId: 'npMISS', cards: [{ file: 'card-01.png', label: 'x', cardKey: 'k' }] })),
    }, { name: 'card-01.png', data: placeholderPng(4, 4) }])), missRes)
    assert.equal(missRes.statusCode, 404)

    const delRes = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/newspic/project/delete', { id: 'npB' }), delRes)
    assert.equal(delRes.statusCode, 200)
    assert.equal(await findNewspicProject(store, 'npB'), null)

    // 5) clearNewspicProjectReceipts 幂等
    await clearNewspicProjectReceipts(store, 'npA')
    assert.equal((await findNewspicProject(store, 'npA')).push, null)
    await deleteNewspicProject(store, 'npA')
    assert.equal(await findNewspicProject(store, 'npA'), null)
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
})

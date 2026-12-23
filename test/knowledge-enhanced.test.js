import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { routeKnowledge } from '../src/knowledge-routes.js'
import { Store } from '../src/store.js'
import { createZip } from '../src/zip.js'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-enhanced-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new Store(root)
  async function request(target, body, extraDeps = {}) {
    const url = new URL(`http://local/knowledge${target}`)
    const req = { method: body === undefined ? 'GET' : 'POST' }
    let status, value
    const helpers = {
      json(_res, code, data) { status = code; value = data },
      async readJson() { return body },
      async readBuffer() { return body },
    }
    const res = { setHeader() {}, end(data) { value = data; status = this.statusCode } }
    await routeKnowledge({ store, ...extraDeps }, req, res, url.pathname.slice(1), url, helpers)
    return { status, body: value }
  }
  return { root, request }
}

test('搜索正文、标题、目录和标签并返回匹配信息', async t => {
  const { request } = await setup(t)
  await request('/save', { title: '标题关键', folder: '目录关键', tags: ['标签关键'], markdown: '正文包含独特词句' })
  for (const [query, field] of [['独特词句', 'markdown'], ['标题关键', 'title'], ['目录关键', 'folder'], ['标签关键', 'tags']]) {
    const result = await request(`?q=${encodeURIComponent(query)}`)
    assert.equal(result.body.documents.length, 1)
    assert.ok(result.body.documents[0].matches.includes(field))
    if (field === 'markdown') assert.match(result.body.documents[0].snippet, /独特词句/)
  }
  assert.equal((await request('?q=不存在')).body.documents.length, 0)
})

test('元数据默认值、更新、打开及保存兼容', async t => {
  const { request } = await setup(t)
  const saved = (await request('/save', { title: '文档', markdown: '正文' })).body.document
  assert.deepEqual([saved.tags, saved.favorite, saved.pinned, saved.lastOpenedAt, saved.status], [[], false, false, null, 'active'])
  const id = saved.id
  const updated = (await request('/metadata', { id, tags: ['甲'], favorite: true, pinned: true, status: 'archived' })).body.document
  assert.deepEqual([updated.tags, updated.favorite, updated.pinned, updated.status], [['甲'], true, true, 'archived'])
  const opened = (await request('/open', { id })).body.document
  assert.ok(Date.parse(opened.lastOpenedAt))
  const again = (await request('/save', { id, title: '文档', markdown: '新正文' })).body.document
  assert.deepEqual([again.tags, again.favorite, again.pinned, again.status, again.lastOpenedAt], [['甲'], true, true, 'archived', opened.lastOpenedAt])
})

test('版本保存、恢复、限制 30 个及无效版本', async t => {
  const { root, request } = await setup(t)
  const id = (await request('/save', { title: '文档', markdown: '初稿' })).body.document.id
  const first = (await request(`/versions?id=${id}`)).body.versions[0].versionId
  await request('/save', { id, title: '文档', markdown: '二稿' })
  assert.equal((await request('/version/restore', { id, versionId: first })).body.document.markdown, '初稿')
  assert.equal((await request(`/document?id=${id}`)).body.document.markdown, '初稿')
  assert.equal((await request('/version/restore', { id, versionId: 'aaaaaaaa' })).status, 404)
  for (let i = 0; i < 30; i++) await request('/save', { id, title: '文档', markdown: `正文${i}` })
  assert.equal((await request(`/versions?id=${id}`)).body.versions.length, 30)
  const files = await readdir(join(root, 'knowledge', 'versions', id))
  assert.equal(files.filter(name => name.endsWith('.md')).length, 30)
  assert.equal(await readFile(join(root, 'knowledge', 'documents', `${id}.md`), 'utf8'), '正文29')
})

test('旧 ZIP 默认元数据及新 ZIP 元数据往返兼容', async t => {
  const { request } = await setup(t)
  const id = 'abcdef1234567890'
  const old = Buffer.from(createZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: 1, documents: [{ id, title: '旧文档' }] })) },
    { name: `documents/${id}.md`, data: Buffer.from('旧正文') },
  ]))
  assert.equal((await request('/import', old)).status, 200)
  let item = (await request('')).body.documents[0]
  assert.deepEqual([item.tags, item.favorite, item.status], [[], false, 'active'])
  await request('/metadata', { id, tags: ['保留'], favorite: true })
  const zip = (await request('/export')).body
  assert.equal((await request('/import', zip)).status, 200)
  item = (await request('')).body.documents[0]
  assert.deepEqual([item.tags, item.favorite], [['保留'], true])
})

test('AI 编辑、润色、总结返回模型结果并拒绝无效请求', async t => {
  const { request } = await setup(t)
  const calls = []
  const model = async (_ctx, payload) => { calls.push(payload); return `${payload.task}:结果` }
  for (const action of ['edit', 'polish', 'summarize']) {
    const result = await request('/ai', { action, text: '选中的内容', instruction: '更清楚' }, { ctx: {}, callModelFn: model })
    assert.equal(result.status, 200)
    assert.equal(result.body.output, `knowledge-${action}:结果`)
  }
  assert.equal(calls.length, 3)
  assert.equal((await request('/ai', { action: 'unknown', text: '内容' }, { ctx: {}, callModelFn: model })).status, 400)
  assert.equal((await request('/ai', { action: 'edit', text: '' }, { ctx: {}, callModelFn: model })).status, 400)
})

test('导入 md、txt，拒绝其他格式和路径', async t => {
  const { request } = await setup(t)
  for (const filename of ['笔记.md', '文字.TXT']) {
    const result = await request('/import-file', { filename, content: '导入正文', folder: '素材/笔记' })
    assert.equal(result.status, 200)
    assert.equal(result.body.document.title, filename.replace(/\.(md|txt)$/i, ''))
    assert.equal(result.body.document.markdown, '导入正文')
    assert.equal(result.body.document.folder, '素材/笔记')
  }
  assert.equal((await request('/import-file', { filename: '../evil.md', content: '' })).status, 400)
  assert.equal((await request('/import-file', { filename: '文件.pdf', content: '' })).status, 400)
})

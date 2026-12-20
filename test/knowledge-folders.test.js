import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createZip } from '../src/zip.js'
import { readZipEntries } from '../src/zip-reader.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { routeKnowledge } from '../src/knowledge-routes.js'
import { Store } from '../src/store.js'

function makeResponse() {
  let status = 200
  let body
  const res = {
    headers: {},
    set statusCode(value) { status = value },
    get statusCode() { return status },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(value) {
      body = this.headers['content-type']?.startsWith('application/json')
        ? JSON.parse(Buffer.from(value).toString('utf8'))
        : Buffer.from(value ?? '')
    },
  }
  return { res, result: () => ({ status, body }) }
}

function request(store, path, payload) {
  const method = payload === undefined ? 'GET' : 'POST'
  const req = {
    method,
    url: `http://local/knowledge${path ? `/${path}` : ''}`,
    headers: {},
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload))
    },
  }
  const { res, result } = makeResponse()
  const helpers = {
    json(response, status, value) {
      response.statusCode = status
      response.setHeader('content-type', 'application/json; charset=utf-8')
      response.end(JSON.stringify(value))
    },
    async readJson() { return payload },
    async readBuffer() { return Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '') },
  }
  return routeKnowledge({ store }, req, res, `knowledge${path ? `/${path}` : ''}`, new URL(req.url), helpers)
    .then(() => result())
}

function temporaryStore(prefix = 'knowledge-folders-') {
  return new Store(mkdtempSync(join(tmpdir(), prefix)))
}

test('POST knowledge/folder 创建文件夹，GET knowledge 返回 folders', async () => {
  const store = temporaryStore()
  const created = await request(store, 'folder', { path: '素材/选题/技术' })
  assert.equal(created.status, 200)

  const listed = await request(store, '')
  assert.equal(listed.status, 200)
  assert.ok(Array.isArray(listed.body.folders))
  assert.ok(listed.body.folders.includes('素材/选题/技术'))
})

test('重复创建同一路径返回 4xx', async () => {
  const store = temporaryStore()
  assert.equal((await request(store, 'folder', { path: '素材/选题/技术' })).status, 200)
  const duplicate = await request(store, 'folder', { path: '素材/选题/技术' })
  assert.ok(duplicate.status >= 400 && duplicate.status < 500)
})

test('空路径或包含 .. 的路径返回 4xx', async () => {
  const store = temporaryStore()
  for (const path of ['', '../技术', '素材/../技术', '..']) {
    const response = await request(store, 'folder', { path })
    assert.ok(response.status >= 400 && response.status < 500, `路径 ${JSON.stringify(path)} 应被拒绝`)
  }
})

test('导出再导入 ZIP 后仍保留空文件夹', async () => {
  const source = temporaryStore('knowledge-folders-source-')
  assert.equal((await request(source, 'folder', { path: '素材/选题/技术' })).status, 200)

  const exported = await request(source, 'export')
  assert.equal(exported.status, 200)
  assert.ok(exported.body.length > 0)

  const target = temporaryStore('knowledge-folders-target-')
  const imported = await request(target, 'import', exported.body)
  assert.equal(imported.status, 200)

  const listed = await request(target, '')
  assert.equal(listed.status, 200)
  assert.ok(imported.body.folders.includes('素材/选题/技术'))
  assert.deepEqual(listed.body.folders, imported.body.folders)
})

test('已显示的文档目录及父级不可重复创建', async () => {
  const store = temporaryStore()
  assert.equal((await request(store, 'save', { title: '已有', folder: '/素材// 技术 /' })).status, 200)
  for (const path of ['素材', '素材/技术']) assert.equal((await request(store, 'folder', { path })).status, 409)
  assert.equal((await request(store, 'folder', { path: '素材/技术分享' })).status, 200)
})

test('创建和导入均按展开后的目录数量限制，拒绝时保留原库', async () => {
  const store = temporaryStore()
  const folders = Array.from({ length: 2500 }, (_, i) => `分组${i}/子目录`)
  const pack = () => Buffer.from(createZip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: 1, folders, documents: [] })) }]))
  assert.equal((await request(store, 'import', pack())).body.folders.length, 5000)
  assert.equal((await request(store, 'folder', { path: '新增' })).status, 400)
  folders.push('超限/子目录')
  assert.equal((await request(store, 'import', pack())).status, 400)
  const backup = await request(store, 'export')
  assert.equal((await request(store, 'import', backup.body)).body.folders.length, 5000)
})

test('空正文可导出，正文文件缺失则明确报告文档名', async () => {
  const store = temporaryStore()
  const { id } = (await request(store, 'save', { title: '检查正文', markdown: '' })).body.document
  assert.equal((await request(store, 'export')).status, 200)
  rmSync(join(store.root, 'knowledge', 'documents', `${id}.md`))
  const result = await request(store, 'export')
  assert.equal(result.status, 409)
  assert.match(result.body.error, /检查正文/)
})

test('同 ID 导入在索引提交失败时保留旧正文和缓存，成功后可再次保存、导出和删除', async () => {
  const store = temporaryStore()
  const root = join(store.root, 'knowledge')
  const { id } = (await request(store, 'save', { title: '旧标题', markdown: '旧正文' })).body.document
  const pack = Buffer.from(createZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: 1, documents: [{ id, title: '新标题' }] })) },
    { name: `documents/${id}.md`, data: Buffer.from('新正文') },
  ]))
  async function bodyOf(target) {
    const zip = await request(target, 'export')
    const entries = await readZipEntries(zip.body)
    return new TextDecoder().decode(entries.get(`documents/${id}.md`))
  }
  // 让旧索引无法重命名为备份，触发真实提交失败。
  const blocker = join(root, 'index.json.bak')
  mkdirSync(blocker)
  assert.equal((await request(store, 'import', pack)).status, 500)
  assert.equal((await request(store, '')).body.documents[0].title, '旧标题')
  assert.equal(await bodyOf(store), '旧正文')
  assert.equal(await bodyOf(new Store(store.root)), '旧正文')
  assert.equal(readdirSync(root).some(name => name.startsWith('documents-')), false)
  rmSync(blocker, { recursive: true })
  assert.equal((await request(store, 'import', pack)).status, 200)
  assert.equal(await bodyOf(new Store(store.root)), '新正文')
  assert.equal((await request(store, 'save', { id, title: '改后', markdown: '修改' })).status, 200)
  assert.equal(await bodyOf(store), '修改')
  assert.equal((await request(store, 'delete', { id })).body.documents.length, 0)
})

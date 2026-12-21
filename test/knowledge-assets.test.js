import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createZip } from '../src/zip.js'
import { readZipEntries } from '../src/zip-reader.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { routeKnowledge } from '../src/knowledge-routes.js'
import { sanitizeFileName } from '../src/knowledge-markdown.js'
import { Store } from '../src/store.js'

// 1x1 透明 PNG。
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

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
  return { res, result: () => ({ status, body, headers: res.headers }) }
}

function request(store, target, payload) {
  const [pathPart, query = ''] = target.split('?')
  const route = pathPart.replace(/^knowledge\//, '')
  const fullPath = `knowledge${route ? `/${route}` : ''}`
  const url = `http://local/${fullPath}${query ? `?${query}` : ''}`
  const req = {
    method: payload === undefined ? 'GET' : 'POST',
    url,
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
  return routeKnowledge({ store }, req, res, fullPath, new URL(url), helpers)
    .then(() => result())
}

function temporaryStore(prefix = 'knowledge-assets-') {
  return new Store(mkdtempSync(join(tmpdir(), prefix)))
}

test('sanitizeFileName 清理非法字符并兜底', () => {
  assert.equal(sanitizeFileName('我的/文档:测试', 'md'), '我的 文档 测试.md')
  assert.equal(sanitizeFileName('   ', 'docx'), '未命名文档.docx')
  assert.equal(sanitizeFileName('a'.repeat(200), 'pdf').length, 84)
})

test('POST knowledge/asset 上传 PNG，GET 读取同字节内容', async () => {
  const store = temporaryStore()
  const uploaded = await request(store, 'asset', PNG)
  assert.equal(uploaded.status, 200)
  const { asset } = uploaded.body
  assert.match(asset.name, /^[a-z0-9]{32}\.png$/)
  assert.equal(asset.url, `knowledge/asset?name=${asset.name}`)
  assert.equal(asset.mime, 'image/png')
  assert.equal(asset.size, PNG.length)

  const fetched = await request(store, asset.url)
  assert.equal(fetched.status, 200)
  assert.equal(fetched.headers['content-type'], 'image/png')
  assert.deepEqual(Buffer.from(fetched.body), PNG)
})

test('非图片内容与非法图片名返回 4xx', async () => {
  const store = temporaryStore()
  const bad = await request(store, 'asset', Buffer.from('not an image'))
  assert.equal(bad.status, 415)
  assert.match(bad.body.error, /PNG/)
  const invalidName = await request(store, 'asset?name=../index.json')
  assert.equal(invalidName.status, 400)
  const missing = await request(store, 'asset?name=abcdefgh.png')
  assert.equal(missing.status, 404)
})

test('单篇导出 Markdown 与不支持格式', async () => {
  const store = temporaryStore()
  const markdown = '# 标题\n\n正文 **加粗**'
  const md = await request(store, 'export-document', { title: '我的 文档', markdown, format: 'md' })
  assert.equal(md.status, 200)
  assert.match(md.headers['content-type'], /text\/markdown/)
  assert.match(md.headers['content-disposition'], /attachment/)
  assert.match(md.headers['content-disposition'], /filename\*=UTF-8''/)
  assert.equal(md.body.toString('utf8'), markdown)

  const bad = await request(store, 'export-document', { title: 'x', markdown, format: 'exe' })
  assert.equal(bad.status, 400)
})

test('单篇导出 Word 生成包含正文、表格、代码与本地图片的 docx', async () => {
  const store = temporaryStore()
  const uploaded = await request(store, 'asset', PNG)
  const { asset } = uploaded.body
  const markdown = [
    '# 一级标题',
    '',
    '段落包含 **加粗**、*斜体*、~~删除~~、`行内代码` 与 [链接](https://example.com)。',
    '',
    '- 项目一',
    '- 项目二',
    '',
    '1. 第一',
    '2. 第二',
    '',
    '> 引用内容',
    '',
    '```js',
    'const a = 1 < 2 && "x"',
    '```',
    '',
    '| 列A | 列B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '---',
    '',
    `![示意图](${asset.url})`,
  ].join('\n')
  const exported = await request(store, 'export-document', { title: '导出测试', markdown, format: 'docx' })
  assert.equal(exported.status, 200)
  assert.equal(exported.headers['content-type'], DOCX_MIME)
  assert.match(exported.headers['content-disposition'], /filename\*=UTF-8''/)
  const entries = await readZipEntries(exported.body)
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']) {
    assert.ok(entries.has(name), `docx 应包含 ${name}`)
  }
  const documentXml = entries.get('word/document.xml').toString('utf8')
  assert.ok(documentXml.includes('一级标题'))
  assert.ok(documentXml.includes('加粗'))
  assert.ok(documentXml.includes('链接'))
  assert.ok(documentXml.includes('const a = 1 &lt; 2 &amp;&amp; &quot;x&quot;'))
  assert.ok(documentXml.includes('<w:tbl>'))
  assert.ok(entries.has('word/media/image1.png'), '本地图片应嵌入 docx')
  assert.deepEqual(Buffer.from(entries.get('word/media/image1.png')), PNG)
  const docRels = entries.get('word/_rels/document.xml.rels').toString('utf8')
  assert.ok(docRels.includes('image1.png'))
  assert.ok(docRels.includes('https://example.com'))
})

test('知识库 ZIP 导出与导入保留图片资产，非法资产被拒绝', async () => {
  const source = temporaryStore('knowledge-assets-source-')
  const uploaded = await request(source, 'asset', PNG)
  const { asset } = uploaded.body
  const exported = await request(source, 'export')
  assert.equal(exported.status, 200)
  const entries = await readZipEntries(exported.body)
  assert.ok(entries.has(`assets/${asset.name}`))
  assert.deepEqual(Buffer.from(entries.get(`assets/${asset.name}`)), PNG)

  const target = temporaryStore('knowledge-assets-target-')
  const imported = await request(target, 'import', exported.body)
  assert.equal(imported.status, 200)
  const fetched = await request(target, asset.url)
  assert.equal(fetched.status, 200)
  assert.deepEqual(Buffer.from(fetched.body), PNG)

  const manifest = Buffer.from(JSON.stringify({ version: 1, folders: [], documents: [] }))
  const badName = Buffer.from(createZip([
    { name: 'manifest.json', data: manifest },
    { name: 'assets/notes.txt', data: Buffer.from('hello') },
  ]))
  assert.equal((await request(temporaryStore(), 'import', badName)).status, 400)
  const badExt = Buffer.from(createZip([
    { name: 'manifest.json', data: manifest },
    { name: 'assets/abcdefgh.jpg', data: PNG },
  ]))
  assert.equal((await request(temporaryStore(), 'import', badExt)).status, 400)
})

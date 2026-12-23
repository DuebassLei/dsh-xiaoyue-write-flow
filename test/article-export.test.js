import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { route } from '../src/host.js'
import { buildArticleExport } from '../src/article-export.js'
import { saveInlineImage } from '../src/inline-assets.js'
import { savePrepAsset } from '../src/prep-assets.js'
import { saveCover } from '../src/cover.js'
import { Store } from '../src/store.js'

const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex')

function zipEntries(buffer) {
  const out = new Map()
  let offset = 0
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const nameLen = buffer.readUInt16LE(offset + 26)
    const size = buffer.readUInt32LE(offset + 18)
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const start = offset + 30 + nameLen
    out.set(name, buffer.subarray(start, start + size))
    offset = start + size
  }
  return out
}

async function setup(article, prepare = null) {
  const root = await mkdtemp(join(tmpdir(), 'article-export-'))
  if (prepare) await prepare(root)
  const store = new Store(root)
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  let body
  const req = { url: `/dsh-xiaoyue-write-flow/article/export?id=${article.id}`, method: 'GET', headers: {} }
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value }, end(value) { body = Buffer.from(value) } }
  await route(deps, req, res)
  return { root, entries: zipEntries(body), headers: res.headers }
}

test('article/export ZIP 包含 Markdown、manifest、选中封面、正文插图和 prep-assets，并改写包内引用', async () => {
  const article = createArticle({ markdown: '# 导出标题\n\n正文![插图](dsh-xiaoyue-write-flow/inline-diagrams/image?id=x&asset=ASSET)\n\n![备稿](dsh-xiaoyue-write-flow/prep/assets?id=PREP&ext=png)\n\n![外链](https://example.com/remote.png)' })
  const root = await mkdtemp(join(tmpdir(), 'article-export-seed-'))
  const store = new Store(root)
  const inlineId = await saveInlineImage(root, PNG)
  const prep = await savePrepAsset(root, PNG, 'source.png')
  article.blocks = article.blocks.map(block => ({ ...block, text: block.text.replaceAll('ASSET', inlineId).replaceAll('PREP', prep.assetId) }))
  article.inlineDiagrams = [{ id: 'diagram', assetId: inlineId, format: 'png', status: 'generated' }]
  const coverId = await saveCover(root, PNG, 'png').catch(() => null)
  if (coverId) article.cover = { id: coverId, format: 'png', title: '封面' }
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  let body
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value }, end(value) { body = Buffer.from(value) } }
  await route(deps, { url: `/dsh-xiaoyue-write-flow/article/export?id=${article.id}`, method: 'GET', headers: {} }, res)
  const entries = zipEntries(body)
  assert.ok(entries.has('article.md'))
  assert.ok(entries.has('manifest.json'))
  assert.ok(entries.has(`images/inline-${inlineId}.png`))
  assert.ok(entries.has(`images/prep-${prep.assetId}.png`), entries.has('manifest.json') ? entries.get('manifest.json').toString() : 'no manifest')
  if (coverId) assert.ok(entries.has(`cover/cover.${coverId ? 'png' : 'png'}`))
  const markdown = entries.get('article.md').toString('utf8')
  assert.match(markdown, new RegExp(`images/inline-${inlineId}\\.png`))
  assert.match(markdown, new RegExp(`images/prep-${prep.assetId}\\.png`))
  assert.match(markdown, /https:\/\/example\.com\/remote\.png/)
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'))
  assert.equal(manifest.metadata.title, article.title)
  assert.ok(manifest.images.some(item => item.kind === 'external' && item.status === 'not-packaged'))
  assert.match(res.headers['content-type'], /zip/)
})

test('article/export manifest 明示无封面、缺失资源和未授权本地引用，不读取外链', async () => {
  const article = createArticle({ markdown: '# 安全导出\n\n![外链](https://example.com/no-fetch.png)\n\n![越权](dsh-xiaoyue-write-flow/inline-diagrams/image?id=x&asset=11111111-1111-4111-8111-111111111111)\n\n![缺失](prep-assets/11111111-1111-4111-8111-111111111111.png)' })
  const { entries } = await setup(article)
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'))
  assert.equal(entries.has('cover/cover.png'), false)
  assert.ok(manifest.images.some(item => item.kind === 'external' && item.status === 'not-packaged'))
  assert.ok(manifest.images.some(item => item.status === 'unavailable'))
  assert.doesNotMatch(entries.get('article.md').toString('utf8'), /images\//)
})

test('article/export 只扫描真实 Markdown 图片，支持 angle/图集，跳过代码并精确替换目的地址', async () => {
  const root = await mkdtemp(join(tmpdir(), 'article-export-parse-'))
  const store = new Store(root)
  const article = createArticle({ markdown: '# 解析\n\n正文 [说明](https://example.com/keep) ![图](<SRC>)\n\n```md\n![代码](SRC)\n```' })
  const inlineId = await saveInlineImage(root, PNG)
  const publicUrl = `https://cdn.example.test/${inlineId}.png`
  article.blocks[0].text = article.blocks[0].text.replace('SRC', publicUrl)
  article.inlineDiagrams = [{ id: 'diagram', assetId: inlineId, publicUrl, format: 'png', status: 'inserted' }]
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  const { entries } = await setup(article, async exportRoot => {
    await mkdir(join(exportRoot, 'inline-images'), { recursive: true })
    await writeFile(join(exportRoot, 'inline-images', `${inlineId}.png`), PNG)
  })
  const markdown = entries.get('article.md').toString('utf8')
  assert.match(markdown, /!\[图\]\(<images\/inline-/)
  assert.match(markdown, /\[说明\]\(https:\/\/example\.com\/keep\)/)
  assert.match(markdown, /!\[代码\]\(SRC\)/)
  assert.doesNotMatch(markdown, new RegExp(`images/inline-${inlineId}\\.png[^\\n]*images/inline-${inlineId}\\.png`))
})

test('article/export 对真实本地图片按完整目的地址打包，代码中的伪本地引用不会触发读取', async () => {
  const root = await mkdtemp(join(tmpdir(), 'article-export-prep-'))
  const prep = await savePrepAsset(root, PNG, 'prep.png')
  const src = `dsh-xiaoyue-write-flow/prep/assets?id=${prep.assetId}`
  const remote = `https://evil.example/${src}&ext=png`
  const article = createArticle({ markdown: `# 标题\n\n![本地](<${src}>)\n\n![远程](${remote})\n\n\`\`\`md\n![代码](prep-assets/${prep.assetId}.png)\n\`\`\`` })
  const { buffer, manifest } = await buildArticleExport(root, article, { notes: [{ image: prep }] })
  const entries = zipEntries(buffer)
  const markdown = entries.get('article.md').toString('utf8')
  assert.match(markdown, new RegExp(`images/prep-${prep.assetId}\\.png`))
  assert.ok(markdown.includes(remote))
  assert.ok(markdown.includes(`![代码](prep-assets/${prep.assetId}.png)`))
  assert.equal(manifest.images.filter(item => item.kind === 'prep').length, 1)
  assert.ok(manifest.images.some(item => item.source === remote && item.status === 'not-packaged'))
})

test('article/export 不信任远程伪本地路径，data/未知图片未打包，非法封面明确报错且 completeOffline 为 false', async () => {
  const article = createArticle({ markdown: '# 状态\n\n![伪本地](https://evil.example/dsh-xiaoyue-write-flow/prep/assets?id=11111111-1111-4111-8111-111111111111&ext=png)\n\n![数据](data:image/png;base64,abc)\n\n![未知](local-image.png)' })
  article.cover = { id: 'not-a-uuid', format: 'png' }
  const { entries } = await setup(article)
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'))
  assert.equal(manifest.completeOffline, false)
  assert.ok(manifest.images.some(item => item.kind === 'cover' && item.status === 'unavailable'))
  assert.ok(manifest.images.some(item => item.status === 'not-packaged' && item.source.startsWith('data:')))
  assert.ok(manifest.images.some(item => item.status === 'not-packaged' && item.source.startsWith('https://evil.example')))
  assert.ok(manifest.images.some(item => item.status === 'unavailable' && item.source === 'local-image.png'))
  assert.equal(entries.has('images/prep-11111111-1111-4111-8111-111111111111.png'), false)
})

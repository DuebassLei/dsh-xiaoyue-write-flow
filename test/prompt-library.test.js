import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rm } from 'node:fs/promises'
import { getStudioPrompt, listStudioPrompts, saveStudioPrompt, updateStudioPromptCategory } from '../src/prompt-library.js'
import { routeStudio } from '../src/studio-routes.js'
import { buildStudioJob, saveStudioJob, writeStudioItemImage } from '../src/studio-store.js'
import { makeTempRoot, TINY_PNG } from './studio-fixtures.mjs'

function makeRes() {
  return { statusCode: 200, headers: {}, body: null, headersSent: false,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value },
    end(value) { this.body = Buffer.from(String(value ?? '')); this.headersSent = true } }
}
function json(res, status, body) { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)) }
async function call(deps, method, path, body = {}) {
  const url = new URL(`http://local/${path}`); const res = makeRes()
  const routePath = url.pathname.replace(/^\//, '')
  await routeStudio(deps, { method, url: `/dsh-xiaoyue-write-flow/${path}` }, res, routePath, url, { json, readJson: async () => body })
  return { status: res.statusCode, json: JSON.parse(res.body.toString()) }
}

test('保存图室历史作品时读取原任务参数，示例图独立于原图', async t => {
  const root = await makeTempRoot('prompt-history-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const job = buildStudioJob({ recipe: { provider: 'ark', model: 'demo', resolution: '1K' }, items: [{ ratio: '3:4' }] })
  const item = job.items[0]
  item.prompt = '山间小屋'
  item.file = (await writeStudioItemImage(root, job.id, item.id, TINY_PNG)).file
  await saveStudioJob(root, job)
  const result = await call({ store: { root } }, 'GET', `studio/prompts/history?job=${job.id}&item=${item.id}`)
  assert.equal(result.json.model, 'ark:demo')
  assert.equal(result.json.ratio, '3:4')
  assert.equal(result.json.quality, '1K')
  assert.equal(result.json.content, item.prompt)
  const saved = await saveStudioPrompt(root, { ...result.json, name: '山间' })
  assert.equal(saved.exampleDataUrl, `data:image/png;base64,${TINY_PNG.toString('base64')}`)
})

test('图室创建单图保留库提示词与应用方式，过长正文明确拒绝', async t => {
  const root = await makeTempRoot('prompt-create-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const deps = { store: { root } }
  const recipe = { promptLibraryMode: 'raw', promptLibraryText: '铅笔画夜景' }
  const result = await call(deps, 'POST', 'studio/create', { topic: '夜景', recipe })
  assert.equal(result.status, 200)
  assert.equal(result.json.job.recipe.promptLibraryText, recipe.promptLibraryText)
  assert.equal(result.json.job.recipe.promptLibraryMode, 'raw')
  recipe.promptLibraryText = '画'.repeat(16001)
  assert.equal((await call(deps, 'POST', 'studio/create', { topic: '夜景', recipe })).status, 400)
})

test('提示词库保存、列表缩略图、详情示例图与分类操作', async t => {
  const root = await makeTempRoot('prompt-library-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const deps = { store: { root } }
  const dataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`
  const saved = await call(deps, 'POST', 'studio/prompts/save', {
    name: '测试提示词', category: '测试', tags: ['a'], type: 'template', content: '你好 {{name}}',
    variables: [{ name: 'name', required: true }], snapshot: '{"name":"old"}', thumbDataUrl: dataUrl, exampleDataUrl: dataUrl,
  })
  assert.equal(saved.status, 200)
  const id = saved.json.item.id
  assert.equal(saved.json.item.exampleSource, 'generated')
  const list = await call(deps, 'GET', 'studio/prompts')
  assert.deepEqual(list.json.items[0].exampleSource, 'generated')
  assert.equal(list.json.items[0].snapshot, '{"name":"old"}')
  assert.equal(list.json.items[0].thumbDataUrl, dataUrl)
  assert.equal('exampleDataUrl' in list.json.items[0], false)
  assert.ok(list.json.categories.includes('未分类'))
  const detail = await call(deps, 'GET', `studio/prompts/detail?id=${id}`)
  assert.equal(detail.json.item.exampleDataUrl, dataUrl)

  const renamed = await call(deps, 'POST', 'studio/prompts/categories', { action: 'rename', name: '测试', newName: '新分类' })
  assert.ok(renamed.json.categories.includes('新分类'))
  const added = await call(deps, 'POST', 'studio/prompts/categories', { action: 'add', name: '临时' })
  assert.ok(added.json.categories.includes('临时'))
  await call(deps, 'POST', 'studio/prompts/categories', { action: 'delete', name: '临时' })
  assert.equal((await listStudioPrompts(root)).categories.includes('临时'), false)
  assert.equal((await getStudioPrompt(root, id)).category, '新分类')
  await updateStudioPromptCategory(root, 'delete', '新分类')
  assert.equal((await getStudioPrompt(root, id)).category, '未分类')
  await Promise.all(['use', 'favorite', 'use'].map(action => call(deps, 'POST', `studio/prompts/${action}`, { id })))
  const edited = await saveStudioPrompt(root, { id, name: '新名称', usageCount: 0, favorite: false })
  assert.equal(edited.usageCount, 2)
  assert.equal(edited.favorite, true)
  assert.equal(edited.exampleDataUrl, dataUrl)
  const removed = await saveStudioPrompt(root, { id, exampleDataUrl: '' })
  assert.equal(removed.thumbDataUrl, '')
  assert.ok(!removed.exampleDataUrl)
  assert.equal((await call(deps, 'POST', 'studio/prompts/delete', { id })).status, 200)
  await assert.rejects(saveStudioPrompt(root, { id, content: '旧正文', name: '旧记录' }), { status: 404 })
  assert.equal((await listStudioPrompts(root)).items.length, 0)
})

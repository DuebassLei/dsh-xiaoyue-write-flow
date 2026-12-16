import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deriveCustomTheme } from '../src/custom-theme.js'
import { route } from '../src/host.js'
import { Store } from '../src/store.js'

const BAD_COLOR = '请选择有效的自定义颜色。'
const BAD_PREFS = '请选择有效的正文风格和配色。'

async function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-custom-color-')))
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null } }
  async function request(path, payload) {
    const req = { url: '/dsh-xiaoyue-write-flow/' + path, method: payload ? 'POST' : 'GET',
      async *[Symbol.asyncIterator]() { if (payload) yield Buffer.from(JSON.stringify(payload)) } }
    const res = { statusCode: 200, setHeader() {}, end(value) { this.body = JSON.parse(value) } }
    await route(deps, req, res)
    return { status: res.statusCode, body: res.body }
  }
  const { body } = await request('articles/new', { markdown: '# 标题\n\n正文一段。', titles: false })
  return { store, request, id: body.current.id }
}

test('自定义颜色：存原色、跨内置配色保留、校验顺序', async () => {
  const { store, request, id } = await setup()
  let r = await request('layout/preferences', { id, style: 'std', theme: 'custom', color: 'ffd400' })
  assert.equal(r.status, 200)
  const want = { style: 'std', theme: 'custom', color: '#FFD400' }
  let state = await store.read()
  assert.deepEqual(state.articles[0].layoutPreferences, want)
  assert.deepEqual(state.lastLayoutPreferences, want)
  assert.equal(r.body.current.effectiveLayoutPreferences.color, '#FFD400')
  assert.equal(r.body.current.xhsPalette.main, deriveCustomTheme('#FFD400').main)

  r = await request('layout/preferences', { id, style: 'std', theme: 'blue' })
  assert.equal(r.status, 200)
  assert.deepEqual((await store.read()).articles[0].layoutPreferences, { style: 'std', theme: 'blue', color: '#FFD400' })

  r = await request('layout/preferences', { id, style: 'std', theme: 'custom' })
  assert.equal(r.status, 200)
  assert.deepEqual((await store.read()).articles[0].layoutPreferences, want)

  const page = await request('layout')
  assert.equal(page.status, 200)
  assert.ok(page.body.html.includes('custom'))
})

test('自定义颜色：非法输入返回 400', async () => {
  const { request, id } = await setup()
  let r = await request('layout/preferences', { id, style: 'std', theme: 'custom' })
  assert.deepEqual([r.status, r.body.error], [400, BAD_COLOR])
  r = await request('layout/preferences', { id, style: 'std', theme: 'blue', color: 'zzz' })
  assert.deepEqual([r.status, r.body.error], [400, BAD_COLOR])
  r = await request('layout/preferences', { id, style: 'x', theme: 'custom', color: '#FFD400' })
  assert.deepEqual([r.status, r.body.error], [400, BAD_PREFS])
})

test('自定义颜色：脏数据（custom 无 color）回落到橙色且页面可渲染', async () => {
  const { store, request, id } = await setup()
  await store.update(state => { state.articles[0].layoutPreferences = { style: 'std', theme: 'custom' } })
  const r = await request('state')
  assert.equal(r.body.current.xhsPalette.main, '#C9643E')
  assert.equal((await request('layout')).status, 200)
})

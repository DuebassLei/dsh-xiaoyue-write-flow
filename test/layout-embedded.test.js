import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderPage } from '../vendor/layout/layout.js'

const md = '# 标题\n\n正文。'
const studioOptions = { banner: { style: 'none', choices: [], ready: false, warnings: [] }, followCard: false, layoutPreferences: null }
const standalone = renderPage(md, { name: 'a.md' }).html
const embedded = renderPage(md, { name: 'a.md', studioOptions }).html

test('单独页面保留工具条与右栏，不带嵌入类', () => {
  for (const id of ['settings-toggle', 'copy-all', 'review-panel']) assert.ok(standalone.includes(`id="${id}"`), id)
  assert.doesNotMatch(standalone, /<body class="studio-embedded">/)
})

test('带 studioOptions 时直接输出嵌入 body 并暴露 studioLayout', () => {
  assert.match(embedded, /<\/style><\/head><body class="studio-embedded">/)
  assert.match(embedded, /window\.studioLayout=/)
})

test('拼全文只有一处定义，三个出口都调用它', () => {
  assert.equal(embedded.split(`'<section style="margin:0 0 24px">'`).length - 1, 1)
  assert.equal(embedded.match(/function fullHtml\(/g)?.length, 1)
  const calls = body => body.match(/\bfullHtml\(/g)?.length ?? 0
  for (const name of ['async function copyAll', 'async function pushDraft']) {
    const start = embedded.indexOf(name)
    assert.ok(start >= 0, name)
    assert.ok(calls(embedded.slice(start, start + 700)) >= 1, name)
  }
  const bridge = embedded.slice(embedded.indexOf('window.studioLayout='))
  assert.ok(calls(bridge) >= 1)
  assert.ok(calls(embedded) >= 4)
})

test('嵌入模式不读写 lq_layout_panel / lq_layout_style / lq_layout_theme', () => {
  const lines = embedded.split('\n')
  for (const key of ['lq_layout_panel', 'lq_layout_style', 'lq_layout_theme']) {
    const hits = lines.filter(l => l.includes(key))
    assert.ok(hits.length > 0, key)
    for (const l of hits) assert.match(l, /EMBED/, `${key} 的读写没有被 EMBED 判断包住`)
  }
})

test('studioLayout 在 studio-options-ready 派发之前就已定义', () => {
  const bridge = embedded.indexOf('window.studioLayout=')
  const ready = embedded.indexOf('studio-options-ready')
  assert.ok(bridge >= 0 && ready >= 0)
  assert.ok(bridge < ready)
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { renderLayout, renderSvgCard, renderWechatHtml, resolveLayoutPreferences, themeColors } from '../src/layout.js'
import { deriveCustomTheme } from '../src/custom-theme.js'

const md = '# 标题\n\n## 小节\n\n正文。'
const studioOptions = { banner: { style: 'none', choices: [], ready: false, warnings: [] }, followCard: false, layoutPreferences: null }
const pageData = html => JSON.parse(html.match(/^const D=(.*);$/m)[1])

test('自定义配色进入页面数据', async () => {
  const { html } = await renderLayout(md, { theme: 'custom', color: '#FFD400', studioOptions })
  const data = pageData(html)
  assert.equal(data.palette.custom.main, deriveCustomTheme('#FFD400').main)
  assert.equal(data.names.custom, '自定义')
  assert.equal(data.default_theme, 'custom')
})

test('自定义配色带横幅时每个配色都有一份', async () => {
  const banner = JSON.parse(await readFile(new URL('./fixtures/layout-golden/banner.json', import.meta.url), 'utf8'))
  const { html } = await renderLayout(md, { theme: 'custom', color: '#FFD400', banner, studioOptions })
  assert.ok(pageData(html).banner.custom)
})

test('没有颜色时自定义回落品牌橙', async () => {
  const { html } = await renderLayout(md, { theme: 'custom', studioOptions })
  const data = pageData(html)
  assert.equal(data.default_theme, 'orange')
  assert.equal(data.palette.custom, undefined)
})

test('微信 HTML 用自定义主色', async () => {
  const { html, theme } = await renderWechatHtml(md, { theme: 'custom', color: '#2952B6' })
  assert.equal(theme, 'custom')
  assert.ok(html.includes('#2952B6'))
  assert.ok(!html.includes('#C9643E'))
})

test('单卡渲染用自定义主色', async () => {
  const { html } = await renderSvgCard({ kind: 'svg-bars', title: 't', lines: ['甲 | 3', '乙 | 5'] }, { style: 'std', theme: 'custom', color: '#2952B6' })
  assert.ok(html.includes('#2952B6'))
})

test('resolveLayoutPreferences 处理 color', () => {
  const pref = layoutPreferences => resolveLayoutPreferences({}, { layoutPreferences })
  assert.deepEqual(pref({ style: 'std', theme: 'custom', color: 'ffd400' }), { style: 'std', theme: 'custom', color: '#FFD400' })
  assert.deepEqual(pref({ style: 'std', theme: 'custom' }), { style: 'std', theme: 'orange', color: null })
  assert.deepEqual(pref({ style: 'std', theme: 'custom', color: 'nope' }), { style: 'std', theme: 'orange', color: null })
  assert.deepEqual(resolveLayoutPreferences({ theme: 'teal' }, { layoutPreferences: { theme: 'custom' } }), { style: 'std', theme: 'teal', color: null })
  assert.deepEqual(pref({ theme: 'blue', color: '#FFD400' }), { style: 'std', theme: 'blue', color: '#FFD400' })
})

test('themeColors', () => {
  assert.equal(themeColors({ theme: 'custom', color: '#FFD400' }).main, deriveCustomTheme('#FFD400').main)
  assert.equal(themeColors({ theme: 'blue' }).main, '#2952B6')
})

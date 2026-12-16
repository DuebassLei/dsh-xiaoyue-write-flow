import assert from 'node:assert/strict'
import test from 'node:test'
import { applyCustomPlan, bannerStatus, customSwatch, nextPending, reviewSummary, subtitleStatus } from '../client/layout-panel-model.js'
import { deriveCustomTheme } from '../src/custom-theme.js'

const rv = patch => ({ before: [], notes: [], videos: [], stats: '', ...patch })

test('reviewSummary', () => {
  assert.deepEqual(reviewSummary(null), { text: '自查 · 排版好后再看', dot: false, expandable: false, gate: false })
  assert.deepEqual(reviewSummary(rv({ before: ['a', 'b'] })), { text: '自查 · 2 处建议先看', dot: true, expandable: true, gate: true })
  assert.deepEqual(reviewSummary(rv({ videos: ['演示'] })), { text: '自查 · 1 处建议先看', dot: true, expandable: true, gate: false })
  assert.deepEqual(reviewSummary(rv({ notes: ['x', 'y', 'z'] })), { text: '自查 · 3 条排版提示', dot: false, expandable: true, gate: false })
  assert.deepEqual(reviewSummary(rv({})), { text: '自查 · 没有要处理的', dot: false, expandable: false, gate: false })
})

test('bannerStatus', () => {
  assert.deepEqual(bannerStatus({ style: 'none' }), { text: '', action: null })
  assert.deepEqual(bannerStatus({ style: 's', making: true }), { text: '正在生成横幅…', action: null })
  assert.deepEqual(bannerStatus({ style: 's', failed: true }), { text: '横幅没做出来', bad: true, action: '重新生成' })
  assert.deepEqual(bannerStatus({ style: 's', ready: true, warnings: ['w1', 'w2'] }), { text: '有 2 处字数提醒', title: 'w1\nw2', action: '重新生成' })
  assert.deepEqual(bannerStatus({ style: 's', ready: true, warnings: [] }), { text: '已生成', action: '重新生成' })
  assert.deepEqual(bannerStatus({ style: 's' }), { text: '待生成', action: '生成' })
})

test('subtitleStatus', () => {
  assert.equal(subtitleStatus({ total: 0 }), null)
  assert.deepEqual(subtitleStatus({ total: 3, withSubtitle: 0 }), { text: '3 个小节，还没有副标题', action: '生成' })
  assert.deepEqual(subtitleStatus({ total: 3, withSubtitle: 2 }), { text: '2 / 3 节有副标题', action: '补全' })
  assert.deepEqual(subtitleStatus({ total: 3, withSubtitle: 3 }), { text: '3 节都有副标题', action: '重生成' })
  assert.deepEqual(subtitleStatus({ total: 3, withSubtitle: 1, generating: true }), { text: '正在生成…', action: null })
})

test('nextPending', () => {
  assert.deepEqual(nextPending(null, { type: 'request', kind: 'copy', fallback: false, gate: false }),
    { pending: null, run: { kind: 'copy', fallback: false } })
  const held = nextPending(null, { type: 'request', kind: 'copy', fallback: true, gate: true })
  assert.deepEqual(held, { pending: { kind: 'copy', fallback: true }, run: null })
  assert.deepEqual(nextPending(held.pending, { type: 'confirm' }), { pending: null, run: { kind: 'copy', fallback: true } })
  assert.deepEqual(nextPending(held.pending, { type: 'collapse' }), { pending: null, run: null })
  assert.deepEqual(nextPending(null, { type: 'confirm' }), { pending: null, run: null })
})

test('applyCustomPlan: same normalized colour just switches, otherwise saves', () => {
  assert.equal(applyCustomPlan('#FFD400', 'ffd400'), 'switch')
  assert.equal(applyCustomPlan('#FFD400', '#2952b6'), 'save')
  assert.equal(applyCustomPlan(null, '#2952B6'), 'save')
})

test('customSwatch: colour comes from the saved colour, darkened', () => {
  const on = customSwatch({ theme: 'custom', palettes: [{ id: 'custom' }] }, '#FFD400')
  assert.equal(on.selected, true)
  assert.equal(on.darkened, true)
  assert.equal(on.color, deriveCustomTheme('#FFD400').main)
  assert.deepEqual(customSwatch({ theme: 'blue', palettes: [] }, null), { color: null, selected: false, darkened: false })
  const off = customSwatch({ theme: 'blue', palettes: [{ id: 'custom' }] }, '#2952B6')
  assert.equal(off.selected, false)
  assert.equal(off.color, deriveCustomTheme('#2952B6').main)
})

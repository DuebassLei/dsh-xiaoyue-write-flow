import test from 'node:test'
import assert from 'node:assert/strict'
import { getState, loadInsights, loadLibrary, loadSettings, loadSkills } from '../client/state.js'
import { setApiTransport } from '../client/runtime.js'
import { TITLE, SUMMARY, INSERT, paperInput } from '../client/paper-model.js'
import { focusTabByKey } from '../client/tab-keys.js'

test('标题、摘要和续写在重新打开后独立恢复，清空摘要属于修改', () => {
  const drafts = new Map()
  for (const [key, original, text] of [[TITLE, '旧标题', '新标题'], [SUMMARY, '摘要', ''], [INSERT, 'b2', '续写']]) {
    drafts.set(key, paperInput(drafts, key, original).change(text))
  }
  const restored = new Map(JSON.parse(JSON.stringify([...drafts])))
  assert.equal(paperInput(restored, TITLE, '旧标题').value, '新标题')
  assert.equal(paperInput(restored, SUMMARY, '摘要').value, '')
  assert.equal(paperInput(restored, SUMMARY, '摘要').change('摘要'), null)
  assert.equal(paperInput(restored, INSERT, 'end').value, '续写')
  assert.equal(paperInput(restored, INSERT, 'end').conflict, true)
  assert.equal(paperInput(restored, INSERT, 'b2').change(''), null)
  assert.equal(paperInput(new Map(), INSERT, 'b2').value, '')
})

test('旧保存请求不得删除后续输入，远端变更后保留原始基线', () => {
  const drafts = new Map([[TITLE, { text: '本地', original: '原文' }]])
  const submitted = paperInput(drafts, TITLE, '原文')
  assert.equal(submitted.canClear(), true)
  drafts.set(TITLE, submitted.change('继续编辑'))
  assert.equal(submitted.canClear(), false)
  const next = paperInput(drafts, TITLE, '其他版本')
  assert.equal(next.conflict, true)
  assert.equal(next.change('继续修改').original, '原文')
  assert.equal(next.change('其他版本'), null)
})

test('复盘切换范围以最后一次为准，失败不清空数据，重试恢复', async t => {
  t.after(() => setApiTransport(null))
  let resolve
  setApiTransport(() => new Promise(done => { resolve = done }))
  const slow = loadInsights('30')
  setApiTransport(async () => ({ range: '7' }))
  await loadInsights('7')
  resolve({ range: '30' })
  await slow
  assert.equal(getState().insights.range, '7')
  setApiTransport(async () => { throw Error('断线') })
  await loadInsights('all')
  assert.equal(getState().insights.range, '7')
  assert.equal(getState().insightsFailedRange, 'all')
  assert.equal(getState().insightsError, '断线')
  setApiTransport(async () => ({ range: 'all' }))
  await loadInsights('all')
  assert.equal(getState().insightsError, null)
  assert.equal(getState().insightsLoading, null)
  assert.equal(getState().insights.range, 'all')
})

test('设置、技能、图库读取失败后可以重试并清除错误', async t => {
  t.after(() => setApiTransport(null))
  t.mock.method(globalThis, 'setTimeout', () => 0)
  setApiTransport(async () => { throw Error('连接中断') })
  await Promise.all([loadSettings(), loadLibrary(), loadSkills()])
  assert.equal(getState().settingsError, '连接中断')
  assert.equal(getState().libraryError, '连接中断')
  assert.equal(getState().skills.error, '连接中断')
  setApiTransport(async path => ({ path }))
  await Promise.all([loadSettings(), loadLibrary(), loadSkills()])
  assert.equal(getState().settingsError, null)
  assert.equal(getState().libraryError, null)
  assert.equal(getState().skills.path, 'skills')
})

test('方向键仅移动标签焦点，尊重已处理的按键与系统快捷键', () => {
  let focused = -1
  const tabs = [0, 1, 2].map(i => ({ focus: () => { focused = i } }))
  const run = (key, extra = {}) => focusTabByKey({ key, target: tabs[0], currentTarget: { querySelectorAll: () => tabs }, preventDefault() {}, ...extra })
  run('ArrowLeft')
  assert.equal(focused, 2)
  run('Home')
  assert.equal(focused, 0)
  run('ArrowRight')
  assert.equal(focused, 1)
  run('End', { defaultPrevented: true })
  run('ArrowLeft', { metaKey: true })
  assert.equal(focused, 1)
})

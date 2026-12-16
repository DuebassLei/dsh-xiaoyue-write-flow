import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { modelLabel, nextFlaggedId, noteLabel, paperH2Display, paperStatus, stackPaperAnnotations } from '../client/paper-model.js'

test('旧稿二级标题隐藏原节号，保留标题和英文副标题', () => {
  const fixture = readFileSync(new URL('./fixtures/layout-golden/article.md', import.meta.url), 'utf8')
  const legacyHeading = fixture.split('\n').find(line => line.startsWith('## 01 '))
  assert.deepEqual(paperH2Display(legacyHeading), { title: '先把标题和段落跑一遍', subtitle: 'Headings' })
  for (const prefix of ['01 ', '01、', 'PART 01 ', 'PART 01：']) {
    assert.deepEqual(paperH2Display(`## ${prefix}旧稿章节编号 | OLD SECTION`), {
      title: '旧稿章节编号', subtitle: 'OLD SECTION',
    })
  }
  assert.deepEqual(paperH2Display('## 01 | ONE'), { title: '01', subtitle: 'ONE' })
  assert.deepEqual(paperH2Display('## 正常标题'), { title: '正常标题', subtitle: '' })
})

const blk = (status, extra = {}) => ({ id: Math.random().toString(36).slice(2), text: 'x', check: status ? { status, ...extra } : undefined })
const art = (o = {}) => ({ title: 'T', blocks: [blk()], zhuque: { round: 1 }, preflight: { counts: { blocking: 0 } }, ...o })
const bl = n => ({ preflight: { counts: { blocking: n } } })

test('paperStatus: no blocks -> null', () => {
  assert.equal(paperStatus(art({ blocks: [] })), null)
})
test('paperStatus: flagged wins', () => {
  assert.deepEqual(
    paperStatus(art({ title: '', blocks: [blk('flag'), blk('flag'), blk('fixed')], ...bl(1) })),
    { tone: 'bad', text: '标红 2 段', label: '标红 2 段，跳到下一处', action: 'next' },
  )
})
test('paperStatus: blocking', () => {
  assert.deepEqual(paperStatus(art(bl(1))), { tone: 'bad', text: '1 处发布阻断', label: '1 处发布阻断，打开质检', action: 'quality' })
})
test('paperStatus: retest', () => {
  assert.deepEqual(paperStatus(art({ blocks: [blk('fixed')] })), { tone: 'muted', text: '1 段待复测', label: '1 段待复测，打开质检', action: 'quality' })
})
test('paperStatus: no title', () => {
  assert.deepEqual(paperStatus(art({ title: '' })), { tone: 'muted', text: '还没有标题', label: '还没有标题，打开文章信息', action: 'article' })
})
test('paperStatus: not checked', () => {
  const want = { tone: 'muted', text: '还没质检', label: '还没质检，打开质检', action: 'quality' }
  assert.deepEqual(paperStatus(art({ zhuque: { round: 0 } })), want)
  assert.deepEqual(paperStatus(art({ zhuque: undefined })), want)
})
test('paperStatus: missing preflight = 0 blocking; all clear = ok', () => {
  assert.deepEqual(paperStatus(art({ preflight: undefined })), { tone: 'ok', text: '质检通过', label: '质检通过，打开质检', action: 'quality' })
})

test('nextFlaggedId', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const blocks = ids.map(id => ({ id, check: id === 'b' || id === 'd' ? { status: 'flag' } : undefined }))
  const cases = [[null, 'b'], ['a', 'b'], ['b', 'd'], ['c', 'd'], ['d', 'b'], ['e', 'b'], ['不存在', 'b']]
  for (const [from, want] of cases) assert.equal(nextFlaggedId(blocks, from), want, String(from))
  assert.equal(nextFlaggedId(blocks.map(b => ({ id: b.id })), null), null)
})

const dsh = { kind: 'dsh' }

test('modelLabel: dsh', () => {
  assert.deepEqual(modelLabel({ model: 'deepseek-v4-pro' }, dsh), { label: 'deepseek-v4-pro', title: '跟随 DeepSeek Harness 默认模型，点击切换', warn: false, warnText: '' })
  assert.equal(modelLabel({ model: 'x', modelPinned: true }, dsh).title, '插件指定的模型，点击切换')
  assert.equal(modelLabel({ model: 'x', modelError: 'boom' }, dsh).title, '上次调用失败：boom')
  const off = modelLabel({ model: '' }, dsh)
  assert.equal(off.label, '选择模型')
  assert.equal(off.warn, true)
  assert.equal(off.warnText, '选择模型')
  const bad = modelLabel({ model: 'x', modelOk: false }, dsh)
  assert.equal(bad.warn, true)
  assert.equal(bad.warnText, '模型不可用')
  const offBad = modelLabel({ model: '', modelOk: false }, dsh)
  assert.equal(offBad.label, '选择模型')
  assert.equal(offBad.warn, true)
  assert.equal(offBad.warnText, '模型不可用')
})
test('noteLabel', () => {
  assert.equal(noteLabel({ status: 'flag', level: 'suspect', source: 'api', score: 0.8 }), '疑似 AI · 80%')
  assert.equal(noteLabel({ status: 'flag', level: 'ai', source: 'api', score: 0.876 }), 'AI 特征 · 88%')
  assert.equal(noteLabel({ status: 'flag', level: 'suspect', source: 'pdf', score: 0.72 }), '疑似 AI · 报告 0.72')
})
test('纸边碰撞只顺延批注，后面的批注能回到自己的段落', () => {
  assert.deepEqual(stackPaperAnnotations([
    { anchor: 25, height: 90 },
    { anchor: 60, height: 36 },
    { anchor: 82, height: 42 },
    { anchor: 300, height: 24 },
  ]), [
    { top: 25, bottom: 115 },
    { top: 123, bottom: 159 },
    { top: 167, bottom: 209 },
    { top: 300, bottom: 324 },
  ])
  assert.deepEqual(stackPaperAnnotations([]), [])
})

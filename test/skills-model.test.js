import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SKILL_INFO, builtinSummary, skillsOverview } from '../client/skills-model.js'

const S = (active) => ({ active })
const L = (...src) => ({ styles: src.map((source, i) => ({ id: String(i), source })) })

test('skillsOverview: voice off, no custom styles', () => {
  assert.deepEqual(skillsOverview({ style: S(false), coverStyles: L('builtin'), inlineStyles: L() }), {
    lead: '写稿还在用默认口吻。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('skillsOverview: voice off, 2 covers', () => {
  assert.deepEqual(skillsOverview({ style: S(false), coverStyles: L('custom', 'custom', 'builtin'), inlineStyles: L() }), {
    lead: '写稿还在用默认口吻，封面有 2 套你的风格。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('skillsOverview: voice on, none custom', () => {
  assert.deepEqual(skillsOverview({ style: S(true), coverStyles: L(), inlineStyles: L() }), {
    lead: '写稿用的是你的口吻。',
    rest: '封面和插图还只用内置风格。',
  })
})
test('skillsOverview: voice on, covers only', () => {
  assert.equal(skillsOverview({ style: S(true), coverStyles: L('custom'), inlineStyles: L() }).rest, '插图还只用内置风格。')
})
test('skillsOverview: voice on, inline only', () => {
  const o = skillsOverview({ style: S(true), coverStyles: L(), inlineStyles: L('custom', 'custom') })
  assert.equal(o.lead, '写稿用的是你的口吻，插图有 2 套你的风格。')
  assert.equal(o.rest, '封面还只用内置风格。')
})
test('skillsOverview: everything set', () => {
  assert.deepEqual(skillsOverview({ style: S(true), coverStyles: L('custom'), inlineStyles: L('custom', 'custom', 'custom') }), {
    lead: '写稿用的是你的口吻，封面有 1 套、插图有 3 套你的风格。',
    rest: '内置技能放在最下面，一般不用动。',
  })
})
test('skillsOverview: errors and nulls count as zero / voice off', () => {
  assert.deepEqual(skillsOverview({ style: { error: 'x' }, coverStyles: null, inlineStyles: { error: 'y' } }), {
    lead: '写稿还在用默认口吻。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('builtinSummary', () => {
  const k = (...src) => src.map((source, i) => ({ name: 'n' + i, source }))
  assert.deepEqual(builtinSummary(k('bundled', 'bundled')), { total: 2, text: '都在用内置版本', missing: 0 })
  assert.deepEqual(builtinSummary(k('user', 'bundled', 'user')), { total: 3, text: '2 项用的是你的版本', missing: 0 })
  assert.deepEqual(builtinSummary(k('bundled', 'missing')), { total: 2, text: '', missing: 1 })
  assert.deepEqual(builtinSummary(k('user', 'missing')), { total: 2, text: '1 项用的是你的版本', missing: 1 })
  assert.deepEqual(builtinSummary([]), { total: 0, text: '都在用内置版本', missing: 0 })
  assert.deepEqual(builtinSummary([null, { source: 'user' }, undefined]), { total: 1, text: '1 项用的是你的版本', missing: 0 })
})
test('SKILL_INFO has the 10 skills with short uses', () => {
  assert.equal(Object.keys(SKILL_INFO).length, 10)
  assert.equal(SKILL_INFO.cover.use, '按文章和所选风格写封面提示词')
  assert.equal(SKILL_INFO['wechat-svg-cards'].name, '公众号动画卡片')
})

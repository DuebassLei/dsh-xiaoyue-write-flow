import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composeStudioPrompt } from '../src/studio-prompt.js'

test('提示词库原始模式保留原文并拒绝禁词与超长', async () => {
  const global = { promptLibraryText: '铅笔画', promptLibraryMode: 'raw' }
  const single = await composeStudioPrompt(global, { theme: '旧主题' }, { blocklist: [] })
  assert.equal(single.prompt, '铅笔画')
  const page = await composeStudioPrompt(global, { theme: '熊猫', promptLibraryText: '淡彩', promptLibraryMode: 'merge' }, { blocklist: [] })
  assert.match(page.prompt, /熊猫/)
  assert.match(page.prompt, /淡彩/)
  assert.doesNotMatch(page.prompt, /铅笔画/)
  await assert.rejects(() => composeStudioPrompt({}, { promptLibraryText: '禁止词', promptLibraryMode: 'raw' }, { blocklist: ['禁止词'] }), /命中禁词/)
  await assert.rejects(() => composeStudioPrompt({}, { promptLibraryText: 'x'.repeat(16001), promptLibraryMode: 'raw' }, { blocklist: [] }), /超过 16000 字/)
})

test('提示词库融合模式追加且超长拒绝', async () => {
  const result = await composeStudioPrompt({ mode: 'graphic-text' }, { theme: '主题', promptLibraryText: '补充提示', promptLibraryMode: 'merge' }, { blocklist: [] })
  assert.match(result.prompt, /主题：主题/)
  assert.match(result.prompt, /补充提示/)
  await assert.rejects(() => composeStudioPrompt({}, { theme: '主题', promptLibraryText: 'x'.repeat(16000), promptLibraryMode: 'merge' }, { blocklist: [] }), /融合后的提示词超过/)
})

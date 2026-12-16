import { test } from 'node:test'
import assert from 'node:assert/strict'

test('G16 可暂停的个人准则', async () => {
  const { activePrinciples, dismissalKey, normalizePrincipleInput } = await import('../src/review-growth/principles.js')
  const p = { id: 'p', enabled: true, scope: '实测', action: '先展示成果' }
  assert.deepEqual(activePrinciples([p], '实测', new Set()), [p])
  assert.deepEqual(activePrinciples([p], '观点', new Set()), [])
  assert.deepEqual(activePrinciples([p], '', new Set()), [])
  assert.deepEqual(activePrinciples([p], '实测', new Set(['p'])), [])
  assert.deepEqual(activePrinciples([{ ...p, enabled: false }], '实测', new Set()), [])
  assert.deepEqual(activePrinciples([{ ...p, needsReview: true }], '实测', new Set()), [])
  assert.notEqual(dismissalKey('a:b', 'c'), dismissalKey('a', 'b:c'))
  assert.throws(() => normalizePrincipleInput({ name: '好开头', scope: '', action: '先给结果' }))
  assert.equal(normalizePrincipleInput({ name: ' 成果前置 ', scope: ' 工具  实测 ', action: ' 前两段放截图 ' }).scope, '工具 实测')
})

test('G18 独立评审 B · 长期指令差异与撤回', async () => {
  const {
    canApply,
    upsertPrincipleBlock,
    removePrincipleBlock,
    listAppliedPrincipleIds,
    extractPrinciplesSection,
  } = await import('../src/review-growth/principles.js')
  assert.equal(canApply('old', 'new', true), false)
  assert.equal(canApply('same', 'same', false), false)
  assert.equal(canApply('same', 'same', true), true)

  const base = '# 作者手写规则\n\n## 我的固定习惯\n\n- 保持短段落\n\n## 数据复盘规则\n\n- 标题套路：C 高于 A。\n'
  const p1 = { id: 'pri_1', name: '成果前置', scope: '工具实测', action: '前两段先展示成果', exception: '涉及账号安全先讲风险', revision: 1 }
  const p2 = { id: 'pri_2', name: '数字落地', scope: '教程', action: '结论后跟实测数字', exception: '', revision: 0 }

  const with1 = upsertPrincipleBlock(base, p1)
  assert.deepEqual(listAppliedPrincipleIds(with1), ['pri_1'])
  assert.match(with1, /## 我的固定习惯/)
  assert.match(with1, /## 数据复盘规则/)

  // 二次更新同一 ID 只更新唯一托管段，不重复追加
  const with1Updated = upsertPrincipleBlock(with1, { ...p1, action: '首屏就给最终截图', revision: 2 })
  assert.deepEqual(listAppliedPrincipleIds(with1Updated), ['pri_1'])
  assert.match(with1Updated, /首屏就给最终截图/)
  assert.match(with1Updated, /准则版本：v2/)

  const withBoth = upsertPrincipleBlock(with1Updated, p2)
  assert.deepEqual(listAppliedPrincipleIds(withBoth), ['pri_1', 'pri_2'])

  // 撤回 pri_1 仅移除 pri_1，保留 pri_2、数据复盘规则与手写段
  const afterWithdraw1 = removePrincipleBlock(withBoth, 'pri_1')
  assert.deepEqual(listAppliedPrincipleIds(afterWithdraw1), ['pri_2'])
  assert.match(afterWithdraw1, /## 我的固定习惯/)
  assert.match(afterWithdraw1, /## 数据复盘规则/)
  assert.doesNotMatch(afterWithdraw1, /首屏就给最终截图/)

  // 撤回最后一条后清理空的 ## 个人写作准则 节，保留手写段与数据复盘规则
  const afterWithdraw2 = removePrincipleBlock(afterWithdraw1, 'pri_2')
  assert.equal(extractPrinciplesSection(afterWithdraw2), null)
  assert.match(afterWithdraw2, /## 我的固定习惯/)
  assert.match(afterWithdraw2, /## 数据复盘规则/)

  // 回归：更新或撤回单条准则绝不折叠段外手写代码块/段落中的连续空行，撤回后文件逐字恢复原貌
  const withBlankCodeBlock = [
    '# 手写技能',
    '',
    '```js',
    'const a = 1',
    '',
    '',
    'const b = 2',
    '```',
    '',
    '',
    '## 手写说明',
    '',
    '- 保留上面的双空行',
    '',
  ].join('\n')
  const added1 = upsertPrincipleBlock(withBlankCodeBlock, p1)
  assert.ok(added1.includes('const a = 1\n\n\nconst b = 2'))
  assert.ok(added1.includes('```\n\n\n## 手写说明'))
  const updated1 = upsertPrincipleBlock(added1, { ...p1, action: '首段直接放结果', revision: 2 })
  assert.ok(updated1.includes('const a = 1\n\n\nconst b = 2'))
  assert.ok(updated1.includes('```\n\n\n## 手写说明'))
  const added2 = upsertPrincipleBlock(updated1, p2)
  assert.ok(added2.includes('const a = 1\n\n\nconst b = 2'))
  const removed2 = removePrincipleBlock(added2, 'pri_2')
  assert.ok(removed2.includes('const a = 1\n\n\nconst b = 2'))
  const removedAll = removePrincipleBlock(removed2, 'pri_1')
  assert.equal(removedAll, withBlankCodeBlock)

  // 段后存在手写节时，更新与撤回同样逐字保留段后代码块中的连续空行
  const withMiddleSection = [
    '# 前缀',
    '',
    '## 个人写作准则',
    '',
    '> 以下由作者明确确认写入的个人写作准则，按准则 ID 独立管理与撤回。',
    '',
    '<!-- ws-principle:start:pri_1 -->',
    '### 成果前置（适用：工具实测）',
    '- 做法：旧做法',
    '- 准则版本：v1',
    '<!-- ws-principle:end:pri_1 -->',
    '',
    '## 后置手写段',
    '',
    '```txt',
    'x',
    '',
    '',
    'y',
    '```',
    '',
  ].join('\n')
  const midUpdated = upsertPrincipleBlock(withMiddleSection, { ...p1, action: '新做法', revision: 2 })
  assert.ok(midUpdated.includes('x\n\n\ny'))
  const midWithdrawn = removePrincipleBlock(midUpdated, 'pri_1')
  assert.ok(midWithdrawn.includes('x\n\n\ny'))
  assert.equal(extractPrinciplesSection(midWithdrawn), null)

  // 参数化回归：文件末尾为 ''、'\n'、'\n\n'、'\n\n\n' 以及已有准则节后带多空行与后置 H2，写入/更新/撤回后逐字还原
  for (const ending of ['', '\n', '\n\n', '\n\n\n']) {
    const orig = `# 手写${ending}`
    const s1 = upsertPrincipleBlock(orig, p1)
    const s2 = upsertPrincipleBlock(s1, { ...p1, action: '改版做法', revision: 2 })
    const s3 = upsertPrincipleBlock(s2, p2)
    assert.equal(removePrincipleBlock(removePrincipleBlock(s3, 'pri_1'), 'pri_2'), orig, `ending=${JSON.stringify(ending)} (remove p1 then p2)`)
    assert.equal(removePrincipleBlock(removePrincipleBlock(s3, 'pri_2'), 'pri_1'), orig, `ending=${JSON.stringify(ending)} (remove p2 then p1)`)
  }
  assert.equal(removePrincipleBlock(upsertPrincipleBlock('', p1), 'pri_1'), '')

  const existingSectionWithMultiBlank = '# 头部\n\n## 个人写作准则\n\n手写内容\n\n\n\n## 后置\n\n- 尾注\n'
  const app1 = upsertPrincipleBlock(existingSectionWithMultiBlank, p1)
  assert.ok(app1.includes('<!-- ws-principle:end:pri_1 -->\n\n\n\n## 后置\n'))
  const app2 = upsertPrincipleBlock(app1, p2)
  assert.ok(app2.includes('<!-- ws-principle:end:pri_2 -->\n\n\n\n## 后置\n'))
  assert.equal(removePrincipleBlock(removePrincipleBlock(app2, 'pri_1'), 'pri_2'), existingSectionWithMultiBlank)
  assert.equal(removePrincipleBlock(removePrincipleBlock(app2, 'pri_2'), 'pri_1'), existingSectionWithMultiBlank)

  for (const ending of ['', '\n', '\n\n']) {
    const existingEof = `## 个人写作准则\n\n手写保留${ending}`
    const a1 = upsertPrincipleBlock(existingEof, p1)
    assert.equal(removePrincipleBlock(a1, 'pri_1'), existingEof, `existingEof ending=${JSON.stringify(ending)}`)
  }
})

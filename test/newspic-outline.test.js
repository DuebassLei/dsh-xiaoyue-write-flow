import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canRender,
  duplicateOutlinePage,
  moveOutlinePage,
  validateOutlineBeforeConfirm,
} from '../client/newspic-outline-model.js'

test('先看大纲与版本快照：确认门禁、复制生成新 ID、键盘移动与锁页保护', () => {
  assert.equal(canRender('awaiting-review', false), false)
  assert.equal(canRender('awaiting-review', true), true)
  assert.equal(canRender('render', false), true)

  const pages = [
    { id: 'p1', kind: 'cover', heading: '封面', body: '正文1', locked: false, assetIds: [] },
    { id: 'p2', kind: 'list', heading: '要点', body: '正文2', locked: true, assetIds: ['a1'] },
    { id: 'p3', kind: 'summary', heading: '结尾', body: '正文3', locked: false, assetIds: [] },
  ]

  // 复制页生成全新稳定 ID 且默认不继承锁定
  const dup = duplicateOutlinePage(pages, 0, () => 'p_copy')
  assert.equal(dup.length, 4)
  assert.equal(dup[1].id, 'p_copy')
  assert.equal(dup[1].locked, false)

  // 键盘移动跳过或拦截锁定页移位
  assert.throws(() => moveOutlinePage(pages, 1, 2), /锁定/)
  assert.throws(() => moveOutlinePage(pages, 0, 1), /锁定/)

  const unlocked = pages.map(p => ({ ...p, locked: false }))
  const moved = moveOutlinePage(unlocked, 0, 2)
  assert.deepEqual(moved.map(p => p.id), ['p2', 'p3', 'p1'])

  const check = validateOutlineBeforeConfirm({ title: '测试', pages: unlocked }, { availableAssetIds: new Set(['a1']) })
  assert.equal(check.ok, true)
  const badCheck = validateOutlineBeforeConfirm({ title: '测试', pages: unlocked }, { availableAssetIds: new Set() })
  assert.equal(badCheck.ok, false)
  assert.match(badCheck.errors[0], /a1/)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildOutlineTree, visibleOutlineRows } from '../client/knowledge-outline.js'

const headings = [
  { level: 1, text: 'A', index: 0 },
  { level: 2, text: 'A1', index: 1 },
  { level: 3, text: 'A1a', index: 2 },
  { level: 2, text: 'A2', index: 3 },
  { level: 1, text: 'B', index: 4 },
]

test('buildOutlineTree 按标题级别组树', () => {
  const tree = buildOutlineTree(headings, entry => entry.index)
  assert.equal(tree.length, 2)
  assert.equal(tree[0].key, 0)
  assert.deepEqual(tree[0].children.map(node => node.key), [1, 3])
  assert.deepEqual(tree[0].children[0].children.map(node => node.key), [2])
  assert.equal(tree[1].key, 4)
  assert.deepEqual(tree[1].children, [])
})

test('visibleOutlineRows 展开时输出层级深度', () => {
  const tree = buildOutlineTree(headings, entry => entry.index)
  const rows = visibleOutlineRows(tree, new Set())
  assert.deepEqual(rows.map(row => row.node.key), [0, 1, 2, 3, 4])
  assert.deepEqual(rows.map(row => row.depth), [0, 1, 2, 1, 0])
  assert.deepEqual(rows.map(row => row.hasChildren), [true, true, false, false, false])
  assert.ok(rows.every(row => row.open))
})

test('折叠父级后隐藏其所有后代，折叠叶子无影响', () => {
  const tree = buildOutlineTree(headings, entry => entry.index)
  const rows = visibleOutlineRows(tree, new Set([0]))
  assert.deepEqual(rows.map(row => row.node.key), [0, 4])
  assert.equal(rows[0].open, false)
  const nested = visibleOutlineRows(tree, new Set([0, 1]))
  assert.deepEqual(nested.map(row => row.node.key), [0, 4])
  const leaf = visibleOutlineRows(tree, new Set([4]))
  assert.deepEqual(leaf.map(row => row.node.key), [0, 1, 2, 3, 4])
})

test('默认 keyOf 使用 index 或 id', () => {
  const tree = buildOutlineTree([{ level: 1, text: 'A', id: 'a' }, { level: 2, text: 'B', id: 'b' }])
  assert.equal(tree[0].key, 'a')
  assert.equal(tree[0].children[0].key, 'b')
})

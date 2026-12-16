import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { detect, mapSegments } from '../src/zhuque.js'

test('detect preserves order and mapSegments produces reverse segment-to-blocks mapping', async () => {
  const p1 = '第一段文字需要超过二十个字才能进入朱雀检测队列并正确完成段落映射。'
  const p2 = '第二段文字同样需要超过二十个字用来验证朱雀片段反向映射到段号数组。'
  const res = await detect(`${p1}\n\n${p2}`, {
    key: 'test-key',
    fetchImpl: async () => Response.json({
      status: 'success',
      labels_ratio: { 0: 0.5, 1: 0.5, 2: 0 },
      segment_labels: [
        { order: 2, text: p2, label: 1, conf: 0.91 },
        { order: 1, text: p1, label: 0, conf: 0.12 },
      ],
    }),
  })
  assert.deepEqual(res.segments.map(s => s.order), [1, 2])

  const article = createArticle({
    markdown: `# 标题\n\n${p1}\n\n${p2}`,
  })
  const mapped = mapSegments(article, res.segments)
  assert.deepEqual(mapped.segmentBlocks, [[1], [2]])
  assert.equal(mapped.segments.length, 1)
  assert.equal(mapped.segments[0].block, 2)
})

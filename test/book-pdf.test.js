import assert from 'node:assert/strict'
import test from 'node:test'
import jpeg from 'jpeg-js'
import { getDocumentProxy } from 'unpdf'
import { bookPdf, bookTurns, missingPictures, PAGE_WIDTH, PAGE_HEIGHT } from '../client/book-pdf.js'

const measure = (text, size) => Array.from(text).length * size

test('未完成或缺图的画面不能跳过', () => {
  assert.deepEqual(missingPictures([
    { status: 'succeeded', file: 'a.jpg' }, { status: 'succeeded' },
    { status: 'failed', file: 'old.jpg' }, { status: 'running' },
  ]), [2, 3, 4])
  assert.throws(() => bookPdf([]), /没有/)
  assert.throws(() => bookPdf([null]), /编码失败/)
})

test('长文按完整字形续页，跨页左右分栏且页码连续', () => {
  const story = '小熊走过的每一片森林，都藏着一个秘密。'.repeat(60)
  const turns = bookTurns([{ text: story, spread: true }, { text: '早安\n晚安' }], '森林', 60, measure)
  assert.deepEqual(turns[0].leaves, [['森林']])
  const spreads = turns.slice(1, -1)
  assert.ok(spreads.length > 1)
  assert.equal(spreads.flatMap(t => t.leaves.flat()).join(''), story)
  spreads.forEach((turn, i) => {
    assert.equal(turn.number, i * 2 + 1)
    assert.equal(turn.leaves.length, 2)
    for (const leaf of turn.leaves) {
      assert.ok(leaf.length <= 6)
      assert.ok(leaf.every(line => measure(line, 60) <= 1000))
    }
  })
  assert.equal(turns.at(-1).number, spreads.length * 2 + 1)
  assert.deepEqual(turns.at(-1).leaves, [['早安', '晚安']])
})

test('PDF 解析器读取封面、单页和跨页两半，每页均引用完整 JPEG', async () => {
  const turns = bookTurns([{ text: '天亮了' }, { spread: true, text: '左\n右' }], '早晨', 48, measure)
  const data = Buffer.alloc(PAGE_WIDTH * PAGE_HEIGHT * 4, 255)
  const jpg = jpeg.encode({ width: PAGE_WIDTH, height: PAGE_HEIGHT, data }).data
  const image = new Blob([jpg], { type: 'image/jpeg' })
  const pdf = bookPdf(turns.flatMap(turn => turn.leaves.map(() => image)))
  assert.equal(pdf.type, 'application/pdf')
  const bytes = new Uint8Array(await pdf.arrayBuffer())
  const raw = Buffer.from(bytes).toString('latin1')
  assert.equal(raw.split(jpg.toString('latin1')).length - 1, 4)
  const xref = Number(raw.match(/startxref\n(\d+)/)[1])
  assert.equal(raw.slice(xref, xref + 4), 'xref')
  const doc = await getDocumentProxy(bytes)
  try {
    assert.equal(doc.numPages, 4)
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      assert.deepEqual(page.view, [0, 0, 480, 600])
      const ops = await page.getOperatorList()
      assert.ok(ops.argsArray.some(args => args?.[1] === PAGE_WIDTH && args[2] === PAGE_HEIGHT))
    }
  } finally {
    await doc.destroy()
  }
})

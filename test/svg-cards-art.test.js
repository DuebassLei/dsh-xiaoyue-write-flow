import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SaxesParser } from 'saxes'
import { CARD_SAMPLES } from '../client/svg-card-samples.js'
import { createArticle } from '../src/article.js'
import { toPortableMarkdown } from '../src/derive-markdown.js'
import { renderSvgCard, renderWechatHtml, SVG_CARD_KINDS } from '../src/layout.js'
import { buildSvgCardPrompt, normalizeSvgCard, parseSvgCardBlock, serializeSvgCard } from '../src/svg-cards.js'
import { STUDIO_FORMATS } from '../src/svg-card-catalog.js'

test('版式印样覆盖全部可插入卡型', () => {
  assert.deepEqual(Object.keys(CARD_SAMPLES), SVG_CARD_KINDS)
})

for (const [kind, [color, title, ...lines]] of Object.entries(CARD_SAMPLES)) {
  test(kind + ' 印样可往返正文、渲染 XML、复制及导出', async () => {
    const card = normalizeSvgCard({ kind, title, lines }, { sourceText: lines.join('\n') })
    const fence = serializeSvgCard(card)
    assert.deepEqual(parseSvgCardBlock(fence), card)
    const source = '# 版式\n\n' + fence
    const { html } = await renderSvgCard(card, { theme: 'custom', color })
    new SaxesParser().write(html).close()
    assert.doesNotMatch(html, /NaN|undefined|Infinity|(?:width|height)="-/)
    const pushed = await renderWechatHtml(source, { theme: 'custom', color, style: 'std' })
    assert.ok(pushed.html.includes(html.match(/<svg[\s\S]*?<\/svg>/)[0]))
    const article = createArticle({ markdown: source })
    const { markdown } = toPortableMarkdown(article, { target: 'blog' })
    assert.ok(markdown.includes(title))
    assert.doesNotMatch(markdown, /```svg-/)
    if (STUDIO_FORMATS[kind]) {
      for (const line of lines) for (const cell of line.split('|')) assert.ok(markdown.includes(cell.trim()))
      const prompt = await buildSvgCardPrompt(article, { blockId: article.blocks[0].id, kind })
      assert.ok(prompt.system.includes(STUDIO_FORMATS[kind]))
    }
  })
}

test('金句逐字核对原段落，问答、漏斗、环形拒绝错误字段和行数', () => {
  const check = (kind, lines) => normalizeSvgCard({ kind, title: '测试', lines }, { sourceText: '雨停了。' })
  assert.throws(() => check('svg-quote', ['晴了。']), /逐字/)
  assert.throws(() => check('svg-faq', ['只有问题']), /分隔/)
  for (const kind of ['svg-funnel', 'svg-orbit']) assert.throws(() => check(kind, ['A | B']), /3–5/)
})

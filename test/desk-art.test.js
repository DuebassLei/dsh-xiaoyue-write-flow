import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { UI_SKINS } from '../src/ui-skin-shared.js'

test('each desk has six distinct plates and preview copies keep local SVG references', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { mastheadArt } from './client/desk-art.jsx'
        export function render(skin, titles) {
          const Art = mastheadArt[skin]
          return renderToStaticMarkup(<div>{titles.map((title,i) =>
            <section key={i}><Art title={title}/></section>)}</div>)
        }
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  const titles = ['备稿', '稿面', '图库', '排期', '复盘', '技能']
  const print = render('editorial', titles)
  assert.deepEqual([...print.matchAll(/class="ws-print-folio"[^>]*>([^<]+)</g)].map(m => m[1]),
    ['采撷篇', '笔墨篇', '图鉴篇', '刊行篇', '观澜篇', '器用篇'])
  for (const skin of UI_SKINS) {
    const figures = new Set()
    for (const title of titles) {
      const art = render(skin, [title])
      if (skin === 'plain') {
        assert.match(art, /class="ws-plain-folio"[^>]*>([^<]+)</)
        assert.equal(new Set([...art.matchAll(/>([^<]+)</g)].map(m => m[1])).size, 1)
      } else {
        assert.match(art, /<svg /)
      }
      assert.doesNotMatch(art, /NaN|undefined|<h1/)
      if (skin === 'landscape') {
        assert.match(art, /class="ws-land-flock"/)
        assert.match(art, /class="ws-land-glints"/)
        assert.equal(art.includes('ws-land-boat'), ['备稿', '稿面'].includes(title))
        assert.equal(art.includes('ws-land-spray'), title === '图库')
      } else if (skin === 'orbit') {
        assert.match(art, /class="ws-orbit-dial"/)
        const delays = [...art.matchAll(/class="ws-orbit-spark" style="animation-delay:(\d+)ms"/g)]
        assert.equal(delays.length, 4)
        assert.equal(new Set(delays.map(match => match[1])).size, 4)
      } else {
        assert.doesNotMatch(art, /ws-land-|ws-orbit-/)
      }
      figures.add(skin === 'plain'
        ? art.match(/class="ws-plain-folio"[^>]*>[^<]+</)[0]
        : art.match(/<svg .*?<\/svg>/s)[0])
    }
    assert.equal(figures.size, titles.length, skin)
    const html = render(skin, [...titles, ...titles])
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1])
    assert.equal(new Set(ids).size, ids.length, skin)
    for (const [, section] of html.matchAll(/<section>(.*?)<\/section>/gs)) {
      for (const [, id] of section.matchAll(/url\(#([^)]+)\)/g)) {
        assert.ok(section.includes('id="' + id + '"'), skin + ' ' + id)
      }
    }
  }
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { attributionText, describePack, studioScreenState, studioStateError } from '../client/studio-model.js'

test('画室加载状态：读取失败进错误态，不再停在「正在读取资源包…」', () => {
  assert.equal(studioScreenState(null, ''), 'loading')
  assert.equal(studioScreenState(null, '没有这个接口'), 'error')
  assert.equal(studioScreenState({ pack: { ready: false, source: 'offline' } }, ''), 'ready')
  // 返回体缺 pack 属于异常数据，不能当成已加载（否则顶部会一直显示「正在读取资源包…」）。
  assert.equal(studioScreenState({ options: {} }, ''), 'error')
  assert.equal(studioScreenState({ pack: null }, '断线'), 'error')
  assert.match(studioStateError({ options: {} }), /缺少资源包信息/)
  assert.equal(studioStateError({ pack: { ready: true } }), '')
  assert.equal(studioStateError(null), '画室状态数据异常')
})

test('资源包状态文案：离线显示未就绪，缺数据时不再伪装成读取中', () => {
  assert.equal(describePack(null).text, '资源包状态暂不可用')
  assert.notEqual(describePack(null).text, '正在读取资源包…')
  assert.deepEqual(describePack({ ready: false, source: 'offline' }), { ready: false, text: '资源包尚未就绪' })
  const ready = describePack({ ready: true, source: 'cache', version: 'v1', counts: { styles: 2, layouts: 3, colors: 4, tones: 5 } })
  assert.equal(ready.ready, true)
  assert.match(ready.text, /本机缓存 · v1 · 画风 2 \/ 图型 3 \/ 主题色 4 \/ 影调 5/)
})

test('画室首屏渲染：读取中只显示打开提示，不带资源包状态行', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { StudioView } from './client/studio.jsx'
        export function render() { return renderToStaticMarkup(<StudioView data={{ articles: [] }} />) }
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty' },
  })
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  const html = render()
  assert.match(html, /正在打开画室…/)
  assert.doesNotMatch(html, /正在读取资源包…/)
  assert.doesNotMatch(html, /ws-studio-pack-line/)
})

test('资源包署名字段：各种上游形态都转为可渲染文本', () => {
  assert.equal(attributionText({ name: 'handraw-style', url: 'https://example.invalid' }), 'handraw-style')
  assert.equal(attributionText('handraw-style'), 'handraw-style')
  assert.equal(attributionText({ '作者甲': { status: 'living' }, '作者乙': { status: 'deceased' } }), 'handraw-style（2 位作者）')
  assert.equal(attributionText(['A', 'B']), 'A、B')
  assert.equal(attributionText(null), '')
  assert.equal(attributionText({}), '')
})

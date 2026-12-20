import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { attributionText, describePack, firstModelFor, providerModelList, studioScreenState, studioStateError } from '../client/studio-model.js'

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
        import { CharacterEditor } from './client/character-editor.jsx'
        import { createComicCharacter } from './client/studio-model.js'
        export function renderEditor() {
          const initial = createComicCharacter({ id: 'first', name: '阿橘', description: '短毛', references: [{ type: 'side', label: '侧面图' }], versions: [{ at: '2026-12-01' }], relations: [{ targetId: 'second', label: '搭档' }] })
          return renderToStaticMarkup(<CharacterEditor initial={initial} library={[{ id: 'second', name: '阿青' }]} />)
        }
        export function render() { return renderToStaticMarkup(<StudioView data={{ articles: [] }} />) }
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty' },
  })
  const { render, renderEditor } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  const editor = renderEditor()
  for (const label of ['阿橘', '阿青', '搭档', '侧面图', '对比历史版本', '生成AI 角色卡', '生成三视图', '生成表情图', '设为标准']) assert.ok(editor.includes(label), label)
  const html = render()
  assert.match(html, /正在打开图室…/)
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

test('画室模型选择：自定义 OpenAI 兼容没有固定模型列表，返回空数组交给文本输入', () => {
  const models = [
    { id: 'doubao-seedream-5-5-261028', provider: 'ark' },
    { id: 'qwen-image-2.1-pro', provider: 'bailian' },
    { id: 'qwen-image-3.0-pro', provider: 'bailian' },
  ]
  assert.deepEqual(providerModelList(models, 'ark').map(m => m.id), ['doubao-seedream-5-5-261028'])
  assert.deepEqual(providerModelList(models, 'bailian').map(m => m.id), ['qwen-image-2.1-pro', 'qwen-image-3.0-pro'])
  // openai-compat 在 COVER_MODELS 里没有任何条目，列表必须为空（UI 据此切换为文本输入）。
  assert.deepEqual(providerModelList(models, 'openai-compat'), [])
  // 异常输入不抛错。
  assert.deepEqual(providerModelList(null, 'ark'), [])
  assert.deepEqual(providerModelList(undefined, 'ark'), [])
  assert.deepEqual(providerModelList(models, undefined), [])
  assert.deepEqual(providerModelList([{ id: 'x' }, null], 'ark'), [])
})

test('画室切换提供方：默认选中该提供方第一个模型，自由填写时清空', () => {
  const models = [
    { id: 'first-bailian', provider: 'bailian' },
    { id: 'second-bailian', provider: 'bailian' },
  ]
  assert.equal(firstModelFor(models, 'bailian'), 'first-bailian')
  // 没有固定列表的提供方（自定义 OpenAI 兼容）清空模型，由设置里的 compatModel 兜底。
  assert.equal(firstModelFor(models, 'openai-compat'), '')
  assert.equal(firstModelFor(null, 'ark'), '')
  assert.equal(firstModelFor(models, 'unknown'), '')
})

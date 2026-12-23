import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { isCurrentStudioEdit, resultCanvasDrag, resultCanvasFit, studioJobMode, attributionText, createModePrompts, describePack, firstModelFor, parseImportedRecipe, patchModePrompts, providerModelList, studioScreenState, studioStateError } from '../client/studio-model.js'

test('任务摘要和完整任务正确区分四模式，改图不归入漫画', () => {
  assert.equal(studioJobMode({ mode: 'single' }), 'single')
  assert.equal(studioJobMode({ mode: 'series' }), 'series')
  assert.equal(studioJobMode({ mode: 'comic' }), 'comic')
  assert.equal(studioJobMode({ mode: 'comic', book: true }), 'book')
  assert.equal(studioJobMode({ mode: 'comic', recipe: { comic: { book: {} } } }), 'book')
  assert.equal(studioJobMode({ mode: 'edit', recipe: { comic: { book: {} } } }), 'single')
})

test('改图回调仅在原任务、请求和弹窗仍为当前上下文时生效', () => {
  const edit = { jobId: 'a', mode: 'single', request: 2 }
  const current = { edit, jobId: 'a', mode: 'single', request: 2 }
  assert.equal(isCurrentStudioEdit(edit, current), true)
  for (const change of [{ edit: { ...edit } }, { jobId: 'b' }, { mode: 'comic' }, { request: 3 }, { edit: null }]) {
    assert.equal(isCurrentStudioEdit(edit, { ...current, ...change }), false)
  }
})

test('画板区分点击和拖动并计算平移位置', () => {
  const start = { x: 20, y: 30, left: 100, top: 60, moved: false }
  assert.equal(resultCanvasDrag(start, 22, 31).moved, false)
  assert.deepEqual(resultCanvasDrag(start, 30, 40), { moved: true, left: 90, top: 50 })
  assert.equal(resultCanvasDrag({ ...start, moved: true }, 20, 30).moved, true)
})

test('结果画布适配同时计算间距、宽度及多行高度', () => {
  assert.equal(resultCanvasFit(868, 252, 4), 1)
  assert.ok(Math.abs(resultCanvasFit(832, 252, 4) - 800 / 836) < 1e-10)
  assert.ok(Math.abs(resultCanvasFit(1000, 300, 8) - 268 / 452) < 1e-10)
  assert.equal(resultCanvasFit(800, 300, 0), 1)
})

test('四种模式独立维护情绪、补充说明与提示词，导入只覆盖目标模式', () => {
  let modes = createModePrompts({ mood: '默认', extra: '默认说明' })
  for (const mode of ['single', 'series', 'comic', 'book']) {
    modes = patchModePrompts(modes, mode, { mood: `${mode}情绪`, extra: `${mode}说明`, promptLibraryText: `${mode}提示`, promptLibraryMode: 'raw' })
  }
  const fields = parseImportedRecipe({ recipe: { mood: '新情绪', promptLibraryText: ' 新提示 ', promptLibraryMode: 'raw' } }).fields
  modes = patchModePrompts(modes, 'book', fields)
  assert.deepEqual(modes.book, { mood: '新情绪', extra: 'book说明', promptLibraryText: '新提示', promptLibraryMode: 'raw' })
  for (const mode of ['single', 'series', 'comic']) assert.deepEqual(modes[mode], { mood: `${mode}情绪`, extra: `${mode}说明`, promptLibraryText: `${mode}提示`, promptLibraryMode: 'raw' })
  modes = patchModePrompts(modes, 'book', parseImportedRecipe({ recipe: {} }).fields)
  assert.equal(modes.book.promptLibraryText, '')
  assert.equal(modes.book.promptLibraryMode, '')
  assert.equal(modes.book.mood, '新情绪')
})

test('导入提示词限制长度并规范模式和无效值', () => {
  assert.equal(parseImportedRecipe({ promptLibraryText: 'x'.repeat(16000), promptLibraryMode: 'raw' }).fields.promptLibraryMode, 'raw')
  assert.throws(() => parseImportedRecipe({ promptLibraryText: 'x'.repeat(16001) }), /16000/)
  assert.deepEqual(parseImportedRecipe({ promptLibraryText: ' 文本 ', promptLibraryMode: 'invalid' }).fields, { promptLibraryText: '文本', promptLibraryMode: 'merge' })
  assert.deepEqual(parseImportedRecipe({ promptLibraryText: {}, promptLibraryMode: 'raw' }).fields, { promptLibraryText: '', promptLibraryMode: '' })
})

test('图室隔离提示词并保护历史任务请求', async () => {
  const source = await readFile(new URL('../client/studio.jsx', import.meta.url), 'utf8')
  assert.match(source, /modePrompts\[creativeMode\]/)
  assert.match(source, /patchRecipe\(parsed\.fields, destinationMode\)/)
  assert.match(source, /const original = previous \|\| ''/)
  assert.doesNotMatch(source, /const original = previous \|\| recipe\.promptLibraryText/)
  assert.match(source, /activeJob\.recipe\?\.comic\?\.book \? 'book' : activeJob\.mode/)
  assert.match(source, /request === activeJobRequest\.current/)
  assert.match(source, /activeJobId === requestedJobId\.current/)
})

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

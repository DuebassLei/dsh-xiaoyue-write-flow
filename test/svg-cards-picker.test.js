import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  filterPickerItems,
  formatBlockPreview,
  isCandidateSelectionChanged,
  nextPickerKeyAction,
  resolvePickerActiveId,
  resolveSvgPreviewStatus,
  formatSvgElapsed,
} from '../client/svg-cards-model.js'

const sampleBlocks = [
  { id: 'b1', text: '开场白：一个多月没自己动手剪片子了。' },
  { id: 'b2', text: '## 老素材丢进去，自动混剪' },
  { id: 'b3', text: '![声网大会现场](https://example.com/demo.png)' },
  { id: 'b4', text: '![Image](https://wechatstudio.cloudnative1.example/a.png)' },
  { id: 'b5', text: '> 一句值得摘录的原话' },
]

const sampleItems = sampleBlocks.map((block, index) => ({
  block,
  index,
  info: formatBlockPreview(block),
}))

test('formatBlockPreview: 清洗 Markdown 标题、图片与引用，不暴露裸 URL', () => {
  assert.deepEqual(formatBlockPreview(sampleBlocks[0]), {
    kindLabel: '',
    text: '开场白：一个多月没自己动手剪片子了。',
    isHeading: false,
    isMuted: false,
  })
  assert.deepEqual(formatBlockPreview(sampleBlocks[1]), {
    kindLabel: '小节',
    text: '老素材丢进去，自动混剪',
    isHeading: true,
    isMuted: false,
  })
  assert.deepEqual(formatBlockPreview(sampleBlocks[2]), {
    kindLabel: '图片',
    text: '声网大会现场',
    isHeading: false,
    isMuted: false,
  })
  const plainImage = formatBlockPreview(sampleBlocks[3])
  assert.equal(plainImage.kindLabel, '图片')
  assert.equal(plainImage.text, 'Image')
  assert.doesNotMatch(plainImage.text, /https?:\/\//)
  assert.deepEqual(formatBlockPreview(sampleBlocks[4]), {
    kindLabel: '引用',
    text: '一句值得摘录的原话',
    isHeading: false,
    isMuted: false,
  })
})

test('filterPickerItems: 支持正文关键词、类型标签与段号筛选', () => {
  assert.deepEqual(filterPickerItems(sampleItems, '').map(x => x.block.id), ['b1', 'b2', 'b3', 'b4', 'b5'])
  assert.deepEqual(filterPickerItems(sampleItems, '混剪').map(x => x.block.id), ['b2'])
  assert.deepEqual(filterPickerItems(sampleItems, '图片').map(x => x.block.id), ['b3', 'b4'])
  assert.deepEqual(filterPickerItems(sampleItems, '5').map(x => x.block.id), ['b5'])
  assert.deepEqual(filterPickerItems(sampleItems, '不存在的关键词'), [])
})

test('resolvePickerActiveId: 维持单 Tab 停靠点并在筛选过滤后平滑回退', () => {
  assert.equal(resolvePickerActiveId(sampleItems, 'b3', 'b1'), 'b3')
  assert.equal(resolvePickerActiveId(sampleItems, 'missing', 'b2'), 'b2')
  assert.equal(resolvePickerActiveId(sampleItems, 'missing', 'also-missing'), 'b1')

  const onlyImages = filterPickerItems(sampleItems, '图片')
  assert.equal(resolvePickerActiveId(onlyImages, 'b1', 'b1'), 'b3')
  assert.equal(resolvePickerActiveId([], 'b1', 'b1'), null)
})

test('nextPickerKeyAction: 列表方向键、Home/End、Enter/Space 与边界钳制', () => {
  assert.deepEqual(
    nextPickerKeyAction({ key: 'ArrowDown', fromSearch: false, filtered: sampleItems, activeId: 'b1', value: 'b1' }),
    { type: 'focus', id: 'b2' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'ArrowUp', fromSearch: false, filtered: sampleItems, activeId: 'b1', value: 'b1' }),
    { type: 'focus', id: 'b1' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'End', fromSearch: false, filtered: sampleItems, activeId: 'b1', value: 'b1' }),
    { type: 'focus', id: 'b5' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'ArrowDown', fromSearch: false, filtered: sampleItems, activeId: 'b5', value: 'b1' }),
    { type: 'focus', id: 'b5' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'Home', fromSearch: false, filtered: sampleItems, activeId: 'b4', value: 'b1' }),
    { type: 'focus', id: 'b1' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'Enter', fromSearch: false, filtered: sampleItems, activeId: 'b3', value: 'b1' }),
    { type: 'choose', id: 'b3' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: ' ', fromSearch: false, filtered: sampleItems, activeId: 'b2', value: 'b1' }),
    { type: 'choose', id: 'b2' },
  )
})

test('nextPickerKeyAction: 搜索框按 ↓ 聚焦结果首项/当前项，按 Enter 直接选中，不劫持普通输入键', () => {
  const onlyImages = filterPickerItems(sampleItems, '图片')
  assert.deepEqual(
    nextPickerKeyAction({ key: 'ArrowDown', fromSearch: true, filtered: onlyImages, activeId: 'b1', value: 'b1' }),
    { type: 'focus', id: 'b3' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'Enter', fromSearch: true, filtered: onlyImages, activeId: 'b1', value: 'b1' }),
    { type: 'choose', id: 'b3' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: ' ', fromSearch: true, filtered: onlyImages, activeId: 'b3', value: 'b1' }),
    { type: 'noop' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'Home', fromSearch: true, filtered: onlyImages, activeId: 'b3', value: 'b1' }),
    { type: 'noop' },
  )
  assert.deepEqual(
    nextPickerKeyAction({ key: 'ArrowDown', fromSearch: true, filtered: [], activeId: null, value: 'b1' }),
    { type: 'noop' },
  )
})

test('nextPickerKeyAction: 中文输入法组合态下 Enter 与方向键不触发选择或跳转', () => {
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' ']) {
    assert.deepEqual(
      nextPickerKeyAction({ key, fromSearch: true, isComposing: true, filtered: sampleItems, activeId: 'b1', value: 'b1' }),
      { type: 'noop' },
    )
    assert.deepEqual(
      nextPickerKeyAction({ key, fromSearch: false, isComposing: true, filtered: sampleItems, activeId: 'b1', value: 'b1' }),
      { type: 'noop' },
    )
  }
})

test('isCandidateSelectionChanged: 切换目标段落或卡型时标记失配，恢复后解除', () => {
  const candidate = { blockId: 'b2', card: { kind: 'svg-steps', title: '步骤', lines: ['a'] } }
  assert.equal(isCandidateSelectionChanged(null, 'b2', 'svg-steps'), false)
  assert.equal(isCandidateSelectionChanged(candidate, 'b2', 'svg-steps'), false)
  assert.equal(isCandidateSelectionChanged(candidate, 'b3', 'svg-steps'), true)
  assert.equal(isCandidateSelectionChanged(candidate, 'b2', 'svg-compare'), true)
})

test('SvgBlockPickerDialog 合约：roving tabIndex、IME 组合态保护、Esc 关闭与焦点恢复', () => {
  const src = fs.readFileSync(new URL('../client/svg-cards.jsx', import.meta.url), 'utf8')
  assert.match(src, /event\.nativeEvent\?\.isComposing \|\| event\.keyCode === 229/)
  assert.match(src, /tabIndex=\{isTabStop \? 0 : -1\}/)
  assert.match(src, /onKeyDown=\{event => handleKeyDown\(event, true\)\}/)
  assert.match(src, /onKeyDown=\{event => handleKeyDown\(event, false\)\}/)
  assert.match(src, /onCancel=\{event => \{ event\.preventDefault\(\); requestClose\(\) \}\}/)
  assert.match(src, /if \(previous\?\.isConnected\) previous\.focus\(\{ preventScroll: true \}\)/)
})

test('resolveSvgPreviewStatus 与 formatSvgElapsed: 准确区分草稿提炼、排版渲染、待同步、失败与就绪态', () => {
  assert.equal(resolveSvgPreviewStatus({ hasCard: false, busy: null, previewKey: 'k1', renderedKey: null }), 'idle')
  assert.equal(resolveSvgPreviewStatus({ hasCard: true, busy: 'draft', previewKey: 'k1', renderedKey: 'k1' }), 'drafting')
  assert.equal(resolveSvgPreviewStatus({ hasCard: true, busy: 'preview', previewKey: 'k2', renderedKey: 'k1', previewError: 'old err' }), 'rendering')
  assert.equal(resolveSvgPreviewStatus({ hasCard: true, busy: null, previewKey: 'k2', renderedKey: 'k1' }), 'stale')
  assert.equal(resolveSvgPreviewStatus({ hasCard: true, busy: null, previewKey: 'k2', renderedKey: 'k1', previewError: '渲染失败' }), 'error')
  assert.equal(resolveSvgPreviewStatus({ hasCard: true, busy: null, previewKey: 'k2', renderedKey: 'k2', previewError: 'ignored' }), 'ready')

  assert.equal(formatSvgElapsed(-100), '00:00')
  assert.equal(formatSvgElapsed(4500), '00:04')
  assert.equal(formatSvgElapsed(73000), '01:13')
})

test('SvgCardWorkbenchDialog 边界合约：插入期锁定编辑、合并同 key 预览并取消防抖计时器', () => {
  const src = fs.readFileSync(new URL('../client/svg-cards.jsx', import.meta.url), 'utf8')
  assert.match(src, /const isEditingLocked = Boolean\(busy\)/)
  assert.match(src, /if \(busy\) return/)
  assert.match(src, /if \(inFlightPreviewRef\.current\?\.key === key\)/)
  assert.match(src, /clearPendingPreviewTimer\(\)/)
})

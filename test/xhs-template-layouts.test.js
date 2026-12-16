import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { normalizePersonalTemplateSpec } from '../src/xhs-template-shared.js'
import {
  estimateRegionCapacity,
  extractPageLayoutRegions,
  relativeBox,
  selectTemplateLayouts,
} from '../client/xhs-template-layouts.js'

test('xhs-template-layouts.js 不含 node:* 导入', async () => {
  const src = await readFile(new URL('../client/xhs-template-layouts.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
})

test('relativeBox 缩放无关归一化、零面积过滤、几何容量估算（拒绝用原文字数冒充容量）与窄图/跨两栏插画识别', () => {
  assert.deepEqual(
    relativeBox({ left: 10, top: 20, width: 50, height: 40 }, { left: 10, top: 20, width: 100, height: 80 }),
    [0, 0, 0.5, 0.5],
  )

  // 0.25x 缩略画布与 1.0x 原寸画布提取到完全一致的归一化区域框、页码位置与标题左距，且零原文残留
  function buildMockInspection(scale, bodyCopy) {
    const r = (x, y, w, h) => ({
      left: (100 + x) * scale,
      top: (50 + y) * scale,
      right: (100 + x + w) * scale,
      bottom: (50 + y + h) * scale,
      width: w * scale,
      height: h * scale,
    })
    const board = r(0, 0, 1080, 1440)
    const titleEl = {
      tagName: 'H1',
      getBoundingClientRect: () => r(68, 150, 944, 160),
      style: { fontSize: '60px', lineHeight: '72px', writingMode: 'horizontal-tb' },
      closest: () => null,
      contains(n) { return n === titleEl },
    }
    const colLeftEl = {
      tagName: 'DIV',
      getBoundingClientRect: () => r(68, 350, 440, 360),
      style: { fontSize: '30px', lineHeight: '45px', writingMode: 'horizontal-tb' },
      closest: () => null,
      contains(n) { return n === colLeftEl },
    }
    const colRightEl = {
      tagName: 'DIV',
      getBoundingClientRect: () => r(572, 350, 440, 360),
      style: { fontSize: '30px', lineHeight: '45px', writingMode: 'horizontal-tb' },
      closest: () => null,
      contains(n) { return n === colRightEl },
    }
    const zeroEl = {
      tagName: 'DIV',
      getBoundingClientRect: () => r(68, 720, 944, 0),
      style: { fontSize: '30px', lineHeight: '45px', writingMode: 'horizontal-tb' },
      closest: () => null,
      contains: () => false,
    }
    const folioEl = {
      tagName: 'SPAN',
      getBoundingClientRect: () => r(920, 64, 92, 32),
      style: { fontSize: '22px', lineHeight: '28px', writingMode: 'horizontal-tb' },
      closest: () => true,
      contains: () => false,
    }
    const wideSvgEl = {
      tagName: 'SVG',
      localName: 'svg',
      getBoundingClientRect: () => r(68, 760, 944, 420),
      style: {},
      closest: () => null,
    }
    const actionEl = {
      tagName: 'DIV',
      className: 'cd-callout',
      getBoundingClientRect: () => r(68, 1230, 944, 110),
      style: { fontSize: '26px', lineHeight: '38px', writingMode: 'horizontal-tb' },
      closest: sel => (sel.includes('callout') ? actionEl : null),
      contains: () => false,
    }
    const root = {
      querySelectorAll(sel) {
        if (sel.includes('callout')) return [actionEl]
        if (sel.includes('folio')) return [folioEl]
        return []
      },
    }
    const page = {
      hasImage: false,
      artwork: true,
      text: [
        { el: folioEl, copy: 'SECRET_SENTINEL 02 / 08', size: 22, meta: true },
        { el: titleEl, copy: 'SECRET_SENTINEL 主标题文案', size: 60, meta: false },
        { el: colLeftEl, copy: bodyCopy, size: 30, meta: false },
        { el: colRightEl, copy: bodyCopy, size: 30, meta: false },
        { el: zeroEl, copy: '零高度碎片', size: 30, meta: false },
        { el: actionEl, copy: 'SECRET_SENTINEL 底部提示', size: 26, meta: false },
      ],
      media: [
        // Design-pixel coordinates in page.media (0..1080 × 0..1440)
        { left: 68, top: 760, right: 1012, bottom: 1180, el: wideSvgEl, img: false },
      ],
    }
    const roles = { title: [titleEl], body: [colLeftEl, colRightEl] }
    const visual = { left: 68, folio: true, titleSize: 60, bodySize: 30, bodyBase: 30 }
    return extractPageLayoutRegions({
      root,
      page,
      roles,
      visual,
      board,
      scale,
      getStyle: el => el.style || {},
    })
  }

  const zoomedShort = buildMockInspection(0.25, '短句')
  const fullLong = buildMockInspection(1, '这是一段很长很长的原稿正文内容，用来证明容量估算只取决于版面几何与字号行高而非原稿字数。'.repeat(2))

  assert.deepEqual(zoomedShort.regions, fullLong.regions)
  assert.equal(zoomedShort.capacity, fullLong.capacity)
  assert.ok(Number.isInteger(zoomedShort.capacity) && zoomedShort.capacity > 50)
  assert.equal(zoomedShort.requiresImage, false)
  assert.equal(zoomedShort.folioPosition, 'top-right')
  assert.doesNotMatch(JSON.stringify(zoomedShort), /SECRET_SENTINEL|短句|原稿正文/)

  // 跨两栏插画保留全宽 art 槽位（width ≈ 944 / 1080 = 0.8741），零面积节点已被剔除
  const artRegion = zoomedShort.regions.find(reg => reg.slot === 'art')
  assert.ok(artRegion)
  assert.ok(artRegion.box[2] > 0.85)
  assert.ok(zoomedShort.regions.every(reg => reg.box[2] > 0 && reg.box[3] > 0))

  // 窄竖图卡片：标记 requiresImage: true 并保留窄图比例，不被当成插画
  const narrowImgPage = extractPageLayoutRegions({
    root: { querySelectorAll: () => [] },
    board: { left: 0, top: 0, width: 1080, height: 1440 },
    scale: 1,
    visual: { titleSize: 56, bodySize: 28 },
    roles: {
      title: [{
        tagName: 'H1',
        getBoundingClientRect: () => ({ left: 68, top: 120, width: 944, height: 140 }),
        style: { fontSize: '56px', lineHeight: '68px', writingMode: 'horizontal-tb' },
        closest: () => null,
      }],
      body: [{
        tagName: 'DIV',
        getBoundingClientRect: () => ({ left: 460, top: 320, width: 552, height: 680 }),
        style: { fontSize: '28px', lineHeight: '42px', writingMode: 'horizontal-tb' },
        closest: () => null,
      }],
    },
    page: {
      hasImage: true,
      artwork: false,
      text: [],
      media: [{
        left: 68,
        top: 320,
        right: 428,
        bottom: 960,
        img: true,
        el: { tagName: 'IMG', getAttribute: () => null, closest: () => null },
      }],
    },
    getStyle: el => el.style || {},
  })
  assert.equal(narrowImgPage.requiresImage, true)
  const imgRegion = narrowImgPage.regions.find(reg => reg.slot === 'image')
  assert.ok(imgRegion)
  assert.ok(imgRegion.box[2] > 0.3 && imgRegion.box[2] < 0.36)

  // 估算不可靠（字号缺失/NaN 或正交竖排无可靠行距）时必须返回 null
  assert.equal(estimateRegionCapacity({ widthPx: 400, heightPx: 300, fontSizePx: Number.NaN, lineHeightPx: 40 }), null)
  assert.equal(estimateRegionCapacity({ widthPx: 400, heightPx: 300, fontSizePx: 0, lineHeightPx: 40 }), null)
  assert.equal(estimateRegionCapacity({ widthPx: 400, heightPx: 300, fontSizePx: 28, lineHeightPx: 42, writingMode: 'vertical-rl' }), null)

  // 整页构图 capacity 只汇总 body 正文区域，不把标题（30）与行动区（72）混入正文容量（3）
  const smallBodyPage = extractPageLayoutRegions({
    root: {
      querySelectorAll: sel => (sel.includes('callout')
        ? [{
          tagName: 'DIV',
          className: 'cd-callout',
          getBoundingClientRect: () => ({ left: 68, top: 1180, width: 936, height: 76 }),
          style: { fontSize: '26px', lineHeight: '38px', writingMode: 'horizontal-tb' },
          closest: () => null,
          contains: () => false,
        }]
        : []),
    },
    board: { left: 0, top: 0, width: 1080, height: 1440 },
    scale: 1,
    visual: { titleSize: 60, bodySize: 30, bodyBase: 30 },
    roles: {
      title: [{
        tagName: 'H1',
        getBoundingClientRect: () => ({ left: 68, top: 120, width: 900, height: 144 }),
        style: { fontSize: '60px', lineHeight: '72px', writingMode: 'horizontal-tb' },
        closest: () => null,
        contains: () => false,
      }],
      body: [{
        tagName: 'P',
        getBoundingClientRect: () => ({ left: 68, top: 340, width: 90, height: 45 }),
        style: { fontSize: '30px', lineHeight: '45px', writingMode: 'horizontal-tb' },
        closest: () => null,
        contains: () => false,
      }],
    },
    page: { hasImage: false, artwork: false, text: [], media: [] },
    getStyle: el => el.style || {},
  })
  assert.equal(smallBodyPage.regions.find(r => r.slot === 'title')?.capacity, 30)
  assert.equal(smallBodyPage.regions.find(r => r.slot === 'body')?.capacity, 3)
  assert.equal(smallBodyPage.regions.find(r => r.slot === 'action')?.capacity, 72)
  assert.equal(smallBodyPage.capacity, 3)
})

test('代表构图与样板页选择：重复内页拓扑不挤占名额，执行 1/3/1/1 配额、接近基准排序、局部反白标记并优先选三类样张页', () => {
  const mkRegions = (slots, extra = {}) => ({
    folioPosition: 'top-right',
    requiresImage: slots.includes('image'),
    capacity: 120,
    regions: slots.map((slot, i) => ({
      slot,
      box: [0.06, 0.1 + i * 0.22, 0.88, 0.18],
      ...(slot === 'title' || slot === 'body' ? { capacity: 60 } : {}),
    })),
    ...extra,
  })

  // 8 页作品：1 封面 + 5 内页（其中第 2/3/4 页同为 list 同构拓扑，第 5 页为带图 steps，第 6 页为反白 compare）+ 1 金句 + 1 尾页
  const cards = [
    { kind: 'cover', heading: '封面', html: '<header></header><main><h1>封面</h1><svg></svg></main>' },
    { kind: 'list', heading: '清单A', html: '<header></header><main><h1>A</h1><ul><li>1</li><li>2</li></ul></main>' },
    { kind: 'list', heading: '清单B', html: '<header></header><main><h1>B</h1><ul><li>1</li><li>2</li></ul></main>' },
    { kind: 'list', heading: '清单C', html: '<header></header><main><h1>C</h1><ul><li>1</li><li>2</li></ul></main>' },
    { kind: 'steps', heading: '带图步骤', html: '<header></header><main><h1>步骤</h1><img src="https://example.com/a.png"/><ol><li>1</li></ol></main>' },
    { kind: 'compare', heading: '深色反白对比', html: '<header></header><main><h1>对比</h1><table><tr><td>1</td><td>2</td></tr></table></main>' },
    { kind: 'quote', heading: '金句', html: '<main><blockquote>金句</blockquote></main>' },
    { kind: 'end', heading: '尾页', html: '<main><h1>尾页</h1><svg></svg><p>提问</p></main>' },
  ]

  const baseVis = { titleFont: 'Songti SC', titleSize: 62, bodyFont: 'PingFang SC', bodySize: 28, bodyBase: 28, paper: '#F6FAF8', titleColor: '#10231F', left: 68, width: 944, header: true, folio: true }
  const pages = [
    { visual: { ...baseVis, titleSize: 78 }, text: [{ copy: '封面文字', size: 78 }], end: 1200, gap: 60, artwork: true },
    // 第 2 页偏离基准字号（titleSize: 80），第 3 页完全贴合基准（titleSize: 62）-> 同拓扑去重应优先选更接近基准的第 3 页！
    { visual: { ...baseVis, titleSize: 80 }, text: [{ copy: '清单A正文文字足够长', size: 28 }], end: 1200, gap: 60 },
    { visual: { ...baseVis, titleSize: 62 }, text: [{ copy: '清单B正文文字足够长', size: 28 }], end: 1200, gap: 60 },
    { visual: { ...baseVis, titleSize: 63 }, text: [{ copy: '清单C正文文字足够长', size: 28 }], end: 1200, gap: 60 },
    { visual: baseVis, hasImage: true, text: [{ copy: '步骤正文文字足够长', size: 28 }], end: 1200, gap: 60 },
    { visual: { ...baseVis, paper: '#10231F', titleColor: '#FFFFFF' }, text: [{ copy: '对比正文文字足够长', size: 28 }], end: 1200, gap: 60 },
    { visual: { ...baseVis, titleSize: 52 }, text: [{ copy: '金句文字', size: 52 }], end: 980, gap: 100 },
    { visual: { ...baseVis, titleSize: 68 }, text: [{ copy: '尾页文字', size: 68 }], end: 1180, gap: 80, artwork: true },
  ]
  const extractedByIndex = [
    mkRegions(['title', 'art']),
    mkRegions(['title', 'body']),
    mkRegions(['title', 'body']),
    mkRegions(['title', 'body']),
    mkRegions(['title', 'image', 'body']),
    mkRegions(['title', 'body']),
    mkRegions(['body']),
    mkRegions(['title', 'art', 'action']),
  ]

  const selected = selectTemplateLayouts({ cards, pages, extractedByIndex })
  const byRole = role => selected.layouts.filter(l => l.role === role)
  assert.equal(byRole('cover').length, 1)
  assert.equal(byRole('interior').length, 3)
  assert.equal(byRole('quote').length, 1)
  assert.equal(byRole('end').length, 1)

  // 三个重复 list 页只占 1 个名额，且选中的是更贴近基准的第 3 页（index 2），不会挤掉带图 steps（index 4）与反白 compare（index 5）
  const interiorPages = selected.layoutSources.filter(s => s.role === 'interior').map(s => s.page)
  assert.deepEqual(interiorPages.sort((a, b) => a - b), [3, 5, 6])
  const darkCompareLayout = selected.layouts.find(l => l.topology?.includes('table'))
  assert.equal(darkCompareLayout?.darkVariant, true)
  const imageStepsLayout = selected.layouts.find(l => l.requiresImage === true)
  assert.ok(imageStepsLayout)

  // Exemplar 代表页最多 3 张，优先覆盖 cover / interior / end 三类样张角色
  assert.equal(selected.exemplarSources.length, 3)
  assert.deepEqual(selected.exemplarSources.map(s => s.role), ['cover', 'interior', 'end'])

  // 产出的 layouts 可直接通过 Task 1 的 normalizePersonalTemplateSpec 严格校验
  const validated = normalizePersonalTemplateSpec({
    deckStyle: 'editorial',
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64' },
    type: { title: { size: 62 }, body: { size: 28 } },
    grid: { left: 68, width: 944, header: true, folio: selected.folio },
    layouts: selected.layouts,
  })
  assert.equal(validated.layouts.length, 6)
})

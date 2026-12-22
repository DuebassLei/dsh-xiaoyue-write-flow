import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Store } from '../src/store.js'
import { computeNewspicCardKey } from '../src/derive-wechat.js'
import { NEWSPIC_PALETTES, newspicPalette } from '../src/newspic-palettes.js'
import { saveNewspicProject, findNewspicProject, newspicProjectContent, newspicProjectView } from '../src/newspic-store.js'
import { planProjectIncrementalPush, pageToRenderCard, newspicImagePageHtml, projectContent } from '../client/newspic-model.js'
import { planNewspicIncrementalPush } from '../client/xhs-editor-model.js'

const page = { id: 'p1', kind: 'list', heading: '标题', badge: '', accent: '', callout: '', lines: ['a', 'b'], html: '', pageCss: '', imageUrl: '', sourceLabel: '' }
const palette = { main: '#C9643E', soft: '#FCF6F2', tint: '#F7E3D5', line: '#DAB196', mark: '#FCE7A6' }

test('贴图主题色表：15 套与排版引擎同源，newspicPalette 白名单兜底', () => {
  assert.equal(NEWSPIC_PALETTES.length, 15)
  assert.equal(newspicPalette('orange').main, '#C9643E')
  assert.equal(newspicPalette('nope').id, 'orange', '非法 paletteId 回退品牌橙')
})

test('computeNewspicCardKey：template 字段纳入指纹，不传时与旧指纹完全一致', () => {
  const base = { card: page, index: 0, total: 2, palette, author: '作者', deckStyle: 'tech', tweaks: null, customCss: '', designPrompt: '', artDirection: null }
  const withoutTemplate = computeNewspicCardKey(base)
  const legacyShape = computeNewspicCardKey({ ...base, template: undefined })
  assert.equal(withoutTemplate, legacyShape, '不传 template 与旧调用指纹一致（文章链路零破坏）')
  const snapshotA = { id: 'tpl1', spec: { deckStyle: 'tech', palette: { paper: '#fff' } } }
  const snapshotB = { id: 'tpl1', spec: { deckStyle: 'bold', palette: { paper: '#fff' } } }
  const withA = computeNewspicCardKey({ ...base, template: snapshotA })
  const withB = computeNewspicCardKey({ ...base, template: snapshotB })
  assert.notEqual(withA, withoutTemplate, '模板快照应改变指纹')
  assert.notEqual(withA, withB, '模板内容变化应改变指纹')
})

test('planNewspicIncrementalPush（文章链路）不传 template 时指纹不受影响', () => {
  const run = { wechatNewspic: { appId: 'wx1', mediaId: 'M', cards: [{ cardKey: 'card:sha256:x', mediaId: 'M1' }] } }
  const cards = [{ kind: 'cover', heading: 'A', lines: [] }, { kind: 'list', heading: 'B', lines: ['x'] }]
  const plan = planNewspicIncrementalPush({ cards, run, mpAppId: 'wx1', palette, author: '作者' })
  const manual = plan.items.map(item => computeNewspicCardKey({
    card: cards[item.index], index: item.index, total: 2, palette, author: '作者',
    deckStyle: 'tech', tweaks: null, customCss: '', designPrompt: '', artDirection: null,
  }))
  assert.deepEqual(plan.items.map(item => item.cardKey), manual, '文章链路 cardKey 与逐卡手算一致（无 template 字段）')
})

test('planProjectIncrementalPush：模板/细调/主题色纳入指纹，模板更新触发全量重绘', () => {
  const projectBase = {
    id: 'np1', title: 'T', body: '', tags: [], deckStyle: 'tech', paletteId: 'blue',
    tweaks: null, templateSnapshot: null, templateId: '', templateName: '',
    push: { appId: 'wx1', mediaId: 'DRAFT', pushedAt: '', cards: [] },
    pages: [page, { ...page, id: 'p2', heading: '第二页' }],
  }
  const plan1 = planProjectIncrementalPush({ pages: projectBase.pages, project: projectBase, mpAppId: 'wx1', author: '' })
  assert.equal(plan1.dirtyIndices.length, 2, '无回执时全量重绘')

  const cardKeys1 = plan1.items.map(item => item.cardKey)
  // 用首次推送的回执填回去，第二次应全部复用
  const filled = {
    ...projectBase,
    push: { ...projectBase.push, cards: plan1.items.map(item => ({ pageId: item.pageId, cardKey: item.cardKey, mediaId: `M-${item.index}` })) },
  }
  const plan2 = planProjectIncrementalPush({ pages: projectBase.pages, project: filled, mpAppId: 'wx1', author: '' })
  assert.equal(plan2.textOnly, true, '回执全命中时应零重绘')

  // 模板更新 → 指纹全部变化 → 全量重绘（修复错误复用）
  const withTemplate = { ...filled, templateSnapshot: { id: 't', spec: { deckStyle: 'tech' } }, templateId: 't', templateName: '模板' }
  const plan3 = planProjectIncrementalPush({ pages: projectBase.pages, project: withTemplate, mpAppId: 'wx1', author: '' })
  assert.equal(plan3.renderCount, 2, '模板更新后应全量重绘')
  plan3.items.forEach((item, i) => assert.notEqual(item.cardKey, cardKeys1[i]))

  // 细调变化 → 指纹变化
  const withTweaks = { ...filled, tweaks: { ...filled.tweaks, accent: '#2563EB', radius: 8 } }
  const plan4 = planProjectIncrementalPush({ pages: projectBase.pages, project: withTweaks, mpAppId: 'wx1', author: '' })
  assert.equal(plan4.renderCount, 2, 'tweaks 变化应触发重绘')

  // 主题色变化 → 指纹变化
  const withPalette = { ...filled, paletteId: 'teal' }
  const plan5 = planProjectIncrementalPush({ pages: projectBase.pages, project: withPalette, mpAppId: 'wx1', author: '' })
  assert.equal(plan5.renderCount, 2, '主题色变化应触发重绘')
})

test('pageToRenderCard / newspicImagePageHtml：渲染契约与整图页合成', () => {
  const card = pageToRenderCard(page)
  assert.equal(card.kind, 'list')
  assert.equal(card.visualMatch, null)
  assert.equal(newspicImagePageHtml('https://mmbiz.qpic.cn/a.png'), '<div style="width:100%;height:100%;overflow:hidden;"><img src="https://mmbiz.qpic.cn/a.png" alt="" style="display:block;width:100%;height:100%;object-fit:cover;">')
  assert.equal(newspicImagePageHtml(''), '')
})

test('贴图项目文案：body + tags 拼话题链接，旧 content 兜底', async () => {
  const root = await mkdtemp(join(tmpdir(), 'newspic-final-'))
  const store = new Store(root)
  try {
    await saveNewspicProject(store, {
      id: 'npC', title: '文案测试', body: '正文一段', tags: ['#AI', '效率工具, #AI', '写作'],
      pages: [page],
    })
    const saved = await findNewspicProject(store, 'npC')
    assert.deepEqual(saved.tags, ['AI', '效率工具', '写作'], 'tags 去重并去 # 前缀')
    const content = newspicProjectContent(saved)
    assert.ok(content.startsWith('正文一段'), '正文在前')
    assert.ok(content.includes('wx_topic_link'), '话题链接已拼入')
    assert.ok(content.includes('#AI') && content.includes('#效率工具') && content.includes('#写作'))

    // 旧数据（只有 content）保持兼容
    await saveNewspicProject(store, { id: 'npD', title: '旧项目', content: '旧版文案', pages: [] })
    const legacy = await findNewspicProject(store, 'npD')
    assert.equal(newspicProjectContent(legacy), '旧版文案')

    // 视图与客户端 projectContent 同构（topic-id 为随机生成，剥离后比较结构）
    const view = newspicProjectView(saved)
    const strip = text => text.replaceAll(/topic-id="[^"]*"/g, 'topic-id=""')
    assert.equal(strip(projectContent(view)), strip(content))
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
})

test('贴图项目规范化：paletteId/tweaks/templateSnapshot 校验与字段裁剪', async () => {
  const root = await mkdtemp(join(tmpdir(), 'newspic-normalize-'))
  const store = new Store(root)
  try {
    await saveNewspicProject(store, {
      id: 'npE', title: '规范化',
      paletteId: 'no-such-palette',
      tweaks: { accent: 'not-a-hex', radius: 999, scale: 5, font: '<script>', unknownField: 'x', decor: 'ink-wash', preset: 'editorial', surface: '#FAF7F2' },
      templateSnapshot: { broken: true },
      pages: [],
    })
    const saved = await findNewspicProject(store, 'npE')
    assert.equal(saved.paletteId, 'orange', '非法主题色回退默认')
    assert.equal(saved.tweaks.decor, 'ink-wash')
    assert.equal(saved.tweaks.preset, 'editorial')
    assert.equal(saved.tweaks.surface, '#faf7f2')
    assert.equal(saved.tweaks.accent, undefined, '非法强调色被丢弃')
    assert.equal(saved.tweaks.radius, 40, 'radius 限幅 0..40')
    assert.equal(saved.tweaks.scale, 2, 'scale 限幅 0.5..2')
    assert.equal(saved.tweaks.font, '<script>'.slice(0, 24), '文本字段仅截断（渲染层转义）')
    assert.equal(saved.tweaks.unknownField, undefined, '未知字段被裁剪')
    assert.equal(saved.templateSnapshot, null, '无 spec 的模板快照被拒绝')

    const okSnapshot = { id: 't1', spec: { deckStyle: 'tech', sharedCss: '.a{}' } }
    await saveNewspicProject(store, { id: 'npE', templateSnapshot: okSnapshot, templateId: 't1', templateName: '名字', pages: [] })
    const again = await findNewspicProject(store, 'npE')
    assert.deepEqual(again.templateSnapshot, okSnapshot)
    assert.equal(again.templateId, 't1')
    assert.equal(again.templateName, '名字')
    assert.equal(again.push, null, '保存不携带 push 时保留既有回执字段语义（此处为空）')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
})

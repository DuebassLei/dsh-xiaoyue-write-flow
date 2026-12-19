import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadCatalog } from '../src/studio-catalog.js'
import {
  FUSION_PRINCIPLE_ZH,
  SERIES_ANCHOR_PREFIX,
  SERIES_SINGLE_FRAME_RULE_ZH,
  STYLE_ISOLATION_ZH,
  STUDIO_SERIES_OUTLINE_MAX,
  STUDIO_THEME_MAX,
  anchorDirective,
  comicTags,
  composeStudioPrompt,
  graphicSuffix,
  outputLanguage,
  photoLayout,
  pureSuffix,
  redrawZh,
  refRoleDirective,
  refRoleLabel,
  seriesOutlineContext,
  shouldAttachStyleReference,
  whitespaceModes,
} from '../src/studio-prompt.js'
import { makeTempDir, makeTempRoot, writeFixturePack } from './studio-fixtures.mjs'

async function fixtureCatalog() {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const catalog = await loadCatalog({ root, settings: { studio: { packDir } } })
  assert.equal(catalog.ready, true)
  return { root, catalog }
}

const ordered = (text, labels) => {
  let last = -1
  for (const label of labels) {
    const idx = text.indexOf(label)
    assert.ok(idx >= 0, `缺少：${label}`)
    assert.ok(idx > last, `顺序不对：${label}（${idx} 应大于 ${last}）`)
    last = idx
  }
}

test('输出语言：显式 zh/en/both 优先，否则按主题是否含中文自动判断', () => {
  assert.equal(outputLanguage({ language: 'auto' }, { theme: '秋日散步' }), 'zh')
  assert.equal(outputLanguage({}, { theme: 'autumn walk' }), 'en')
  assert.equal(outputLanguage({ language: 'en' }, { theme: '中文主题' }), 'en')
  assert.equal(outputLanguage({ language: 'both' }, { theme: 'abc' }), 'both')
  assert.equal(outputLanguage({ language: 'zh' }, { theme: 'abc' }), 'zh')
  assert.equal(outputLanguage({ language: 'auto' }, { theme: '混合 mixed' }), 'zh')
})

test('系列大纲与主题截断：大纲 420 字、主题 800 字、摘要 120 字以内', async () => {
  const { root, catalog } = await fixtureCatalog()
  const longOutline = '纲'.repeat(600)
  assert.equal(seriesOutlineContext(longOutline).length, STUDIO_SERIES_OUTLINE_MAX)
  assert.equal(seriesOutlineContext('  a \n b  '), 'a b')
  assert.equal(seriesOutlineContext(123), '')
  const res = await composeStudioPrompt(
    { mode: 'graphic-text', ratio: '3:4', extra: '要'.repeat(1500) },
    { theme: '题'.repeat(1000), text: '文'.repeat(2000) },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.equal(res.promptZh.includes('题'.repeat(STUDIO_THEME_MAX)), true)
  assert.equal(res.promptZh.includes('题'.repeat(STUDIO_THEME_MAX + 1)), false)
  assert.equal(res.promptZh.includes('要'.repeat(1200)), true)
  assert.equal(res.promptZh.includes('要'.repeat(1201)), false)
  assert.equal(res.promptZh.includes('文'.repeat(1600)), true)
  assert.equal(res.promptZh.includes('文'.repeat(1601)), false)
})

test('参考图使用说明与角色指令按 attachment 顺序编号', async () => {
  const { root, catalog } = await fixtureCatalog()
  const res = await composeStudioPrompt(
    { style: 'FA-001', ratio: '3:4', mode: 'graphic-text' },
    { theme: '咖啡店一角' },
    {
      root, catalog, mode: 'single', blocklist: [],
      attachments: [{ role: 'style' }, { role: 'subject' }, { role: 'anchor' }],
    },
  )
  ordered(res.promptZh, [
    '【参考图使用说明】',
    '图 1：画风参考',
    '图 2：主体/角色参考',
    '图 3：首图样张锚点',
    STYLE_ISOLATION_ZH,
    '图 1 为画风参考',
    '图 2 为主体/角色参考',
    '图 3 为首图样张锚点',
  ])
  assert.ok(res.promptZh.includes('禁止照抄其中的文字与主体'))
  const resEn = await composeStudioPrompt(
    { style: 'FA-001', ratio: '3:4', language: 'en', mode: 'graphic-text' },
    { theme: 'quiet cafe corner' },
    { root, catalog, mode: 'single', blocklist: [], attachments: [{ role: 'style' }, { role: 'anchor' }], anchor: true },
  )
  ordered(resEn.prompt, [
    '[Reference images]',
    'Image 1: style reference',
    'Image 2: first-image sample anchor',
    'Image 2 is the first-image sample anchor',
  ])
  assert.ok(resEn.prompt.includes('Reference image 2 is the first sample'))
  assert.equal(refRoleLabel('pose', false), '姿态参考')
  assert.equal(refRoleLabel('unknown', true), 'style reference')
  assert.ok(refRoleDirective('outfit', 4, false).includes('图 4 为服装参考'))
  assert.ok(refRoleDirective('scene', 2, true).includes('Image 2 is a scene reference'))
})

test('提示词按设计文档固定顺序组装', async () => {
  const { root, catalog } = await fixtureCatalog()
  const res = await composeStudioPrompt(
    {
      provider: 'ark', mode: 'graphic-text', ratio: '3:4', style: 'FA-001', style2: 'FB-002', fusion: true,
      layout: 'SC-001', color: 'C-01', tone: 'T-01', whitespace: 'moderate', language: 'zh', extra: '画面要求补充',
    },
    { theme: '春日野餐', text: '周末去野餐', scenario: '生活方式账号', audience: '年轻白领' },
    {
      root, catalog, mode: 'series', outline: '整套围绕四季野餐展开', anchor: true, anchorNumber: 2,
      attachments: [{ role: 'style' }, { role: 'anchor' }],
      characters: [{ name: '小钥', description: '短发女生，米色风衣' }],
      prevTheme: '上一页：出发前的准备', redraw: true, blocklist: [],
    },
  )
  const prompt = res.promptZh
  ordered(prompt, [
    '【参考图使用说明】',
    STYLE_ISOLATION_ZH,
    '角色／主体画风：',
    '场景／环境画风：',
    FUSION_PRINCIPLE_ZH,
    '主题色为赤红',
    '主题：春日野餐',
    '业务场景：生活方式账号',
    '目标受众：年轻白领',
    '【角色设定】',
    '小钥：短发女生，米色风衣',
    '【上一页剧情摘要】上一页：出发前的准备',
    '画幅比例：3:4',
    '影调：清透',
    whitespaceModes.moderate[0],
    '画面要求：画面要求补充',
    '画面文案：周末去野餐',
    '排版图型（SC-001）',
    redrawZh,
    graphicSuffix,
    SERIES_ANCHOR_PREFIX + '整套围绕四季野餐展开',
    anchorDirective(2, false),
  ])
  assert.ok(prompt.includes('参考图 2 为第 1 张样张'))
  // 系列每张必须只画当前卡片，避免把同套其他卡片内容画进本图。
  assert.ok(prompt.includes(SERIES_SINGLE_FRAME_RULE_ZH))
  assert.equal(res.refs.style, 'FA-001')
  assert.equal(res.refs.style2, 'FB-002')
  assert.equal(res.refs.layout, 'SC-001')
  assert.equal(res.refs.color, 'C-01')
  assert.equal(res.refs.tone, 'T-01')
  assert.equal(res.mode, 'graphic-text')
  // 纯图模式丢弃画面文案、不带图文后缀。
  const pure = await composeStudioPrompt(
    { mode: 'pure-image', ratio: '1:1', whitespace: 'high', style: 'FA-001' },
    { theme: '山间晨雾', text: '不该出现的文案' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(pure.promptZh.includes(pureSuffix))
  assert.ok(!pure.promptZh.includes(graphicSuffix))
  assert.ok(!pure.promptZh.includes('不该出现的文案'))
  assert.ok(pure.promptZh.includes(whitespaceModes.high[0]))
})

test('双画风融合：fusion 未开启时只出现主画风；style2 无 style 时按单画风处理', async () => {
  const { root, catalog } = await fixtureCatalog()
  const noFusion = await composeStudioPrompt(
    { style: 'FA-001', style2: 'FB-002', fusion: false, ratio: '1:1' },
    { theme: '海边灯塔' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(noFusion.promptZh.includes('画风：极简手绘（FA-001）'))
  assert.ok(!noFusion.promptZh.includes(FUSION_PRINCIPLE_ZH))
  assert.ok(!noFusion.promptZh.includes('厚涂写实'))
  assert.equal(noFusion.refs.style2, null)
  const styleOnly = await composeStudioPrompt(
    { style2: 'FB-002', fusion: true, ratio: '1:1' },
    { theme: '海边灯塔' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(!styleOnly.promptZh.includes(FUSION_PRINCIPLE_ZH))
})

test('SC-021 照片拼手绘按 layoutVariant 与横竖比例切换引导', async () => {
  const { root, catalog } = await fixtureCatalog()
  const horizontal = await composeStudioPrompt(
    { layout: 'SC-021', layoutVariant: 3, ratio: '16:9', mode: 'graphic-text' },
    { theme: '雨后街道' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(horizontal.promptZh.includes('类型 03'))
  assert.ok(horizontal.promptZh.includes('左右等分'))
  const vertical = await composeStudioPrompt(
    { layout: 'SC-021', layoutVariant: 5, ratio: '9:16', mode: 'graphic-text' },
    { theme: '雨后街道' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.ok(vertical.promptZh.includes('类型 05'))
  assert.ok(vertical.promptZh.includes('上下等分'))
  // 非 SC-021 图型不追加照片拼手绘引导。
  const other = await composeStudioPrompt({ layout: 'SC-001', ratio: '1:1' }, { theme: '雨后街道' }, { root, catalog, mode: 'single', blocklist: [] })
  assert.ok(!other.promptZh.includes('左右等分') && !other.promptZh.includes('上下等分'))
  // 其他图型或变体越界时安全回退。
  assert.ok(photoLayout('- 【类型 01】甲\n- 【类型 02】乙', 2, false, '1:1').includes('类型 02'))
  assert.ok(!photoLayout('- 【类型 01】甲\n- 【类型 02】乙', 2, false, '1:1').includes('类型 01'))
  assert.ok(photoLayout('- 【类型 01】甲', 9, false, '1:1').includes('类型 01'))
})

test('EC-* 电商图型强制图文模式，即使配方是纯图', async () => {
  const { root, catalog } = await fixtureCatalog()
  const res = await composeStudioPrompt(
    { mode: 'pure-image', layout: 'EC-001', ratio: '1:1' },
    { theme: '新品保温杯', text: '长效保温 12 小时' },
    { root, catalog, mode: 'single', blocklist: [] },
  )
  assert.equal(res.mode, 'graphic-text')
  assert.ok(res.promptZh.includes('画面文案：长效保温 12 小时'))
  assert.ok(res.promptZh.includes(graphicSuffix))
  assert.ok(!res.promptZh.includes(pureSuffix))
})

test('漫画文字规则四组合与旁白关闭时不追加图文后缀', async () => {
  const both = comicTags(true, true)
  assert.ok(both.zh.includes('旁白框与对话气泡'))
  const narrationOnly = comicTags(true, false)
  assert.ok(narrationOnly.zh.includes('不画对话气泡'))
  const bubbleOnly = comicTags(false, true)
  assert.ok(bubbleOnly.zh.includes('禁止讲解类旁白框') && bubbleOnly.zh.includes('对白气泡'))
  assert.ok(bubbleOnly.zh.includes('只允许角色对白气泡'))
  const silent = comicTags(false, false)
  assert.ok(silent.zh.includes('不画旁白框与对话气泡'))
  assert.ok(silent.zh.includes('纯视觉无字漫画'))
  assert.equal(bubbleOnly.zh.includes('图片必须有文字'), false)
  assert.equal(silent.zh.includes('图片必须有文字'), false)

  const { root, catalog } = await fixtureCatalog()
  const recipe = { style: 'FA-001', ratio: '3:4', mode: 'graphic-text', comic: { narration: false, bubble: true, characterRefs: [] } }
  const res = await composeStudioPrompt(recipe, { theme: '第 1 页' }, { root, catalog, mode: 'comic', blocklist: [] })
  assert.ok(!res.promptZh.includes('图片必须有文字'))
  assert.ok(res.promptZh.includes('禁止讲解类旁白框'))
  // 单页覆盖：显式 narration=true 时恢复图文后缀。
  const override = await composeStudioPrompt({ ...recipe, comic: { narration: false, bubble: true } }, { theme: '第 1 页', narration: true }, { root, catalog, mode: 'comic', blocklist: [] })
  assert.ok(override.promptZh.includes('图片必须有文字'))
  // 四项全开时包含图文后缀。
  const full = await composeStudioPrompt({ ...recipe, comic: { narration: true, bubble: true } }, { theme: '第 2 页' }, { root, catalog, mode: 'comic', blocklist: [] })
  assert.ok(full.promptZh.includes(graphicSuffix))
  assert.ok(full.promptZh.includes('旁白框与对话气泡'))
})

test('漫画：角色设定（字符串/对象，最多 3 个）、上一页摘要、禁词清洗', async () => {
  const { root, catalog } = await fixtureCatalog()
  const res = await composeStudioPrompt(
    {
      style: 'FA-001', ratio: '9:16', mode: 'graphic-text',
      comic: { narration: true, bubble: true, characterRefs: ['主角小钥', { name: '阿橘', description: '橘猫' }, { name: '只写名字' }, '多余角色'] },
    },
    { theme: '结尾：大家一起吃火锅', text: '吃火锅啦' },
    { root, catalog, mode: 'comic', prevTheme: '上一页：小钥在超市买食材'.repeat(10), characters: undefined, blocklist: ['火锅'] },
  )
  assert.ok(res.promptZh.includes('【角色设定】'))
  assert.ok(res.promptZh.includes('- 主角小钥'))
  assert.ok(res.promptZh.includes('- 阿橘：橘猫'))
  assert.ok(res.promptZh.includes('- 只写名字'))
  assert.ok(!res.promptZh.includes('多余角色'))
  assert.ok(res.promptZh.includes('【上一页剧情摘要】'))
  const summaryLine = res.promptZh.split('\n').find(line => line.startsWith('【上一页剧情摘要】'))
  assert.ok(summaryLine.length <= '【上一页剧情摘要】'.length + 120)
  assert.ok(res.blocked.includes('火锅'))
  assert.ok(!res.promptZh.includes('火锅'))
  assert.ok(!res.promptEn.includes('火锅'))
})

test('画风参考策略：model_capabilities 强激活时省略参考图，未知画风报错', async () => {
  const { catalog } = await fixtureCatalog()
  assert.equal(shouldAttachStyleReference('FA-001', 'ark:default', catalog), true)
  assert.equal(shouldAttachStyleReference('FA-001', 'unknown-model', catalog), true)
  assert.equal(shouldAttachStyleReference('FA-001', 'm', catalog, 'never'), false)
  assert.equal(shouldAttachStyleReference('FA-001', 'm', catalog, 'always'), true)
  assert.equal(shouldAttachStyleReference('', 'm', catalog), false)
  const strongCatalog = { ...catalog, modelCapabilities: { models: { 'm1': { traits_activation: 'strong' }, 'm2': { styles: { 'FA-001': { name_activation: 'strong' } } } } } }
  assert.equal(shouldAttachStyleReference('FA-001', 'm1', strongCatalog), false)
  assert.equal(shouldAttachStyleReference('FA-001', 'm2', strongCatalog), false)
  assert.equal(shouldAttachStyleReference('FB-002', 'm2', strongCatalog), true)
  assert.throws(() => shouldAttachStyleReference('FA-999', 'm', catalog), /未知的画风编号/)
})

test('未知编号与资源未就绪：400/503 中文错误', async () => {
  const { root, catalog } = await fixtureCatalog()
  await assert.rejects(() => composeStudioPrompt({ style: 'FA-999', ratio: '1:1' }, { theme: 'x' }, { root, catalog, mode: 'single', blocklist: [] }), err => err.status === 400 && /未知的画风编号/.test(err.message))
  await assert.rejects(() => composeStudioPrompt({ layout: 'SC-999', ratio: '1:1' }, { theme: 'x' }, { root, catalog, mode: 'single', blocklist: [] }), err => err.status === 400 && /未知的图型编号/.test(err.message))
  await assert.rejects(() => composeStudioPrompt({ color: 'C-99', ratio: '1:1' }, { theme: 'x' }, { root, catalog, mode: 'single', blocklist: [] }), err => err.status === 400 && /未知的主题色编号/.test(err.message))
  await assert.rejects(() => composeStudioPrompt({ tone: 'T-99', ratio: '1:1' }, { theme: 'x' }, { root, catalog, mode: 'single', blocklist: [] }), err => err.status === 400 && /未知的影调编号/.test(err.message))
  const offline = { ready: false, source: 'offline', styles: [], layouts: [], colors: [], tones: [], aliasMap: {} }
  await assert.rejects(() => composeStudioPrompt({ style: 'FA-001', ratio: '1:1' }, { theme: 'x' }, { root, catalog: offline, mode: 'single', blocklist: [] }), err => err.status === 503 && /画室资源包尚未就绪/.test(err.message))
  await assert.rejects(() => composeStudioPrompt({ layout: 'SC-001', ratio: '1:1' }, { theme: 'x' }, { root, catalog: offline, mode: 'single', blocklist: [] }), err => err.status === 503)
  // 未指定画风/图型时离线仍可生成纯提示词。
  const plain = await composeStudioPrompt({ ratio: '1:1', mode: 'graphic-text' }, { theme: 'x' }, { root, catalog: offline, mode: 'single', blocklist: [] })
  assert.ok(plain.promptZh.includes('主题：x'))
})

test('语言 both 同时输出中英文，en 输出英文并保留参考图锚点指令', async () => {
  const { root, catalog } = await fixtureCatalog()
  const both = await composeStudioPrompt({ language: 'both', ratio: '1:1', style: 'FA-001' }, { theme: '主题' }, { root, catalog, mode: 'single', blocklist: [] })
  assert.ok(both.prompt.includes('主题：主题'))
  assert.ok(both.prompt.includes('--- English ---'))
  assert.ok(both.prompt.includes('Theme: 主题'))
  const en = await composeStudioPrompt({ language: 'en', ratio: '1:1', style: 'FA-001' }, { theme: 'theme' }, { root, catalog, mode: 'single', blocklist: [], attachments: [{ role: 'style' }], anchor: true })
  assert.ok(en.prompt.includes('Visual style:'))
  assert.ok(!en.prompt.includes('画风：'))
  assert.ok(en.prompt.includes('Reference image 1 is the first sample'))
})

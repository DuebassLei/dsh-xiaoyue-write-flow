import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCompatModelCatalog,
  buildSettingsPatch,
  computeDirtyPages,
  computeReadinessSummary,
  countFixedLines,
  coverProviderMode,
  describeCoverSelectionStatus,
  describeImageHostStatus,
  firstDisplayChar,
  groupCoverProviders,
  highlightModelText,
  parseCompatModelId,
  parsePreflightTerms,
  pickCoverProviderForMode,
  resolveBrandPreview,
} from '../client/settings-dialog-model.js'

const BASE_SETTINGS = {
  brand: { author: '小钥', slogan: '我是小钥，教你用AI干掉90%的重复劳动' },
  portraitUrl: '',
  portraitIsAuthorSample: false,
  persona: { gender: 'auto', outfit: 'photo', outfitText: '', appearance: '' },
  coverProvider: 'ark',
  arkModel: 'doubao-seedream-5-5-261028',
  arkKeySet: true,
  bailianModel: 'qwen-image-2.1-pro',
  bailianKeySet: false,
  minimaxModel: 'MiniMax-H3-Image',
  minimaxKeySet: false,
  geminiModel: 'gemini-nano-banana-2.1',
  geminiKeySet: false,
  geminiBaseUrl: '',
  openaiModel: 'gpt-image-2.6-sunburst',
  openaiKeySet: false,
  openaiBaseUrl: '',
  cloudinary: { cloudName: 'demo', apiKey: 'k1', apiSecretSet: true },
  zhuqueKeySet: true,
  zhuqueKeyTail: '1234',
  zhuqueEndpoint: 'https://edgeone.example',
  zhuqueEndpointDefault: true,
  fixedLines: ['设为「星标」', '教你用AI干掉90%的重复劳动'],
  preflightWords: ['竞品A'],
  mp: { name: '小钥', author: '小钥', appId: 'wx123', appSecretSet: false, headImg: '' },
  version: '0.4.1',
}

test('skin is an appearance edit and only enters the patch when changed', () => {
  const settings = { ...BASE_SETTINGS, uiSkin: 'editorial' }
  const draft = { portraitUrl: null, preflightWords: null, endpoint: null, fixed: null, uiSkin: 'classic' }
  assert.deepEqual(computeDirtyPages(settings, draft), ['appearance'])
  assert.equal(buildSettingsPatch(settings, draft).uiSkin, 'classic')
  assert.equal(Object.hasOwn(buildSettingsPatch(settings, { ...draft, uiSkin: 'editorial' }), 'uiSkin'), false)
  assert.equal(Object.hasOwn(buildSettingsPatch(settings, draft).brand, 'author'), false)
})

test('computeReadinessSummary: tallies only the 4 external capabilities so random persona still reaches 4/4', () => {
  const summary = computeReadinessSummary(BASE_SETTINGS, { coverProvider: 'ark', portraitUrl: null })
  assert.equal(summary.readyCount, 3)
  assert.equal(summary.totalCount, 4)
  assert.equal(summary.byPage.cover, true)
  assert.equal(summary.byPage.storage, true)
  assert.equal(summary.byPage.quality, true)
  assert.equal(summary.byPage.mp, false)
  assert.equal(summary.byPage.persona, false)

  // With mp configured and NO portraitUrl (valid "随机人物" mode), external readiness reaches 4/4
  const allReady = computeReadinessSummary({ ...BASE_SETTINGS, mp: { ...BASE_SETTINGS.mp, appSecretSet: true } }, { coverProvider: 'ark', portraitUrl: '' })
  assert.equal(allReady.readyCount, 4)
  assert.equal(allReady.totalCount, 4)
  assert.equal(allReady.byPage.persona, false)
})

test('computeDirtyPages: detects edits across individual tabs and stays clean when reverted', () => {
  const emptyDraft = {
    brand: {},
    coverProvider: null,
    coverModels: {},
    coverKeys: {},
    coverBaseUrls: {},
    portraitUrl: null,
    persona: {},
    cloudinary: {},
    key: '',
    endpoint: null,
    fixed: null,
    preflightWords: null,
    mp: null,
  }
  assert.deepEqual(computeDirtyPages(BASE_SETTINGS, emptyDraft), [])

  assert.deepEqual(computeDirtyPages(BASE_SETTINGS, {
    ...emptyDraft,
    brand: { author: BASE_SETTINGS.brand.author },
    coverProvider: 'ark',
    fixed: BASE_SETTINGS.fixedLines.join('\n'),
  }), [])

  const dirty = computeDirtyPages(BASE_SETTINGS, {
    ...emptyDraft,
    brand: { slogan: '新口号' },
    coverKeys: { gemini: 'AIza-new' },
    preflightWords: '竞品A\n竞品B',
  })
  assert.deepEqual(dirty, ['brand', 'cover', 'preflight'])

  assert.deepEqual(computeDirtyPages(BASE_SETTINGS, {
    ...emptyDraft,
    mp: { author: '新草稿作者' },
  }), ['mp'])
})

test('resolveBrandPreview & firstDisplayChar: handles defaults and emoji/surrogate-pair leading names cleanly', () => {
  assert.deepEqual(resolveBrandPreview({ author: '小钥', slogan: '写给技术人的实操笔记' }), {
    author: '小钥',
    slogan: '写给技术人的实操笔记',
    monogram: '小',
    isDefaultAuthor: false,
    isDefaultSlogan: false,
  })
  assert.deepEqual(resolveBrandPreview({ author: '  ', slogan: '' }), {
    author: '小钥',
    slogan: '我是小钥，教你用AI干掉90%的重复劳动',
    monogram: '小',
    isDefaultAuthor: true,
    isDefaultSlogan: true,
  })
  // Surrogate pair / ZWJ emoji must not split into broken UTF-16 code units
  assert.equal(resolveBrandPreview({ author: '🚀火箭技术笔记', slogan: '测试' }).monogram, '🚀')
  assert.equal(firstDisplayChar('🦊狐狸笔记', '公'), '🦊')
  assert.equal(firstDisplayChar('   ', '公'), '公')
})

test('parsePreflightTerms & countFixedLines: match backend save semantics exactly', () => {
  // Preflight: trim, 60-char slice, dedupe, max 100
  assert.deepEqual(parsePreflightTerms(' 竞品A \n\n竞品B\n竞品A\n内部代号 '), ['竞品A', '竞品B', '内部代号'])
  assert.equal(parsePreflightTerms(Array.from({ length: 120 }, (_, i) => `词${i}`).join('\n')).length, 100)

  // Fixed lines: trim & filter non-empty, NO dedupe, max 20 (same as backend src/settings.js)
  assert.equal(countFixedLines('设为「星标」\n设为「星标」\n\n结尾关注'), 3)
  assert.equal(countFixedLines(Array.from({ length: 25 }, (_, i) => `句${i}`).join('\n')), 20)
})

test('buildSettingsPatch: produces exact backend payload preserving untouched secrets', () => {
  const patch = buildSettingsPatch(BASE_SETTINGS, {
    brand: { author: '新号名' },
    coverProvider: 'gemini',
    coverModels: { gemini: 'gemini-3-pro-image' },
    coverKeys: { gemini: '  AIza-123  ', ark: '   ' },
    coverBaseUrls: { gemini: ' https://relay.example ' },
    portraitUrl: null,
    persona: { gender: 'male' },
    cloudinary: { cloudName: 'c2', apiSecret: '' },
    key: '  ',
    endpoint: null,
    fixed: null,
    preflightWords: '禁词1\n禁词2',
    mp: { name: '测试号', author: '独立草稿作者', appSecret: '' },
  })
  assert.equal(patch.coverProvider, 'gemini')
  assert.equal(patch.geminiModel, 'gemini-3-pro-image')
  assert.equal(patch.geminiKey, 'AIza-123')
  assert.equal(patch.arkKey, undefined)
  assert.equal(patch.geminiBaseUrl, 'https://relay.example')
  assert.equal(patch.portraitUrl, undefined)
  assert.equal(patch.zhuqueKey, undefined)
  assert.equal(patch.cloudinary.apiSecret, undefined)
  assert.equal(patch.mp.appSecret, undefined)
  assert.equal(patch.mp.author, '独立草稿作者')
  assert.deepEqual(patch.preflightWords, ['禁词1', '禁词2'])
  assert.equal(patch.persona.gender, 'male')
  assert.equal(patch.persona.outfit, 'photo')
})

test('chatgpt-sub: readiness, dirty tracking, and settings patch handle keyField=null and fixedModel cleanly', () => {
  const loggedOut = {
    ...BASE_SETTINGS,
    coverProvider: 'chatgpt-sub',
    chatgptSubModel: 'gpt-image-2.6-flare',
    chatgptSubLoggedIn: false,
    chatgptSubEmail: '',
  }
  assert.equal(computeReadinessSummary(loggedOut, { coverProvider: 'chatgpt-sub' }).byPage.cover, false)

  const loggedIn = { ...loggedOut, chatgptSubLoggedIn: true, chatgptSubEmail: 'sub@example.com' }
  assert.equal(computeReadinessSummary(loggedIn, { coverProvider: 'chatgpt-sub' }).byPage.cover, true)

  const emptyDraft = {
    brand: {},
    coverProvider: null,
    coverModels: {},
    coverKeys: {},
    coverBaseUrls: {},
    portraitUrl: null,
    persona: {},
    cloudinary: {},
    key: '',
    endpoint: null,
    fixed: null,
    preflightWords: null,
    mp: null,
  }
  assert.deepEqual(computeDirtyPages(loggedIn, emptyDraft), [])
  assert.deepEqual(computeDirtyPages(BASE_SETTINGS, { ...emptyDraft, coverProvider: 'chatgpt-sub' }), ['cover'])

  const patch = buildSettingsPatch(BASE_SETTINGS, {
    ...emptyDraft,
    coverProvider: 'chatgpt-sub',
    coverKeys: { 'chatgpt-sub': 'should-ignore' },
  })
  assert.equal(patch.coverProvider, 'chatgpt-sub')
  assert.equal(Object.hasOwn(patch, 'null'), false)
  assert.equal(Object.hasOwn(patch, 'undefined'), false)
  assert.equal(Object.hasOwn(patch, 'chatgptSubModel'), false)
})

test('openai-compat: free-form model, compat fields, readiness and patch', () => {
  const settings = {
    ...BASE_SETTINGS,
    compatBaseUrl: 'https://relay.example.com/v1',
    compatModel: 'Qwen/Qwen-Image',
    compatCoverSize: '1536x1024',
    compatInlineSize: '1536x1024',
    compatEdits: false,
    compatExtraBody: '',
    compatKeySet: true,
    compatReady: true,
  }
  const emptyDraft = {
    brand: {}, coverProvider: null, coverModels: {}, coverKeys: {}, coverBaseUrls: {}, compat: {},
    portraitUrl: null, persona: {}, cloudinary: {}, key: '', endpoint: null, fixed: null, preflightWords: null, mp: null,
  }
  assert.equal(computeReadinessSummary(settings, { coverProvider: 'openai-compat' }).byPage.cover, true)
  assert.equal(computeReadinessSummary({ ...settings, compatReady: false }, { coverProvider: 'openai-compat' }).byPage.cover, false)
  assert.deepEqual(computeDirtyPages(settings, emptyDraft), [])
  assert.deepEqual(computeDirtyPages(settings, { ...emptyDraft, coverModels: { 'openai-compat': ' Qwen/Qwen-Image ' } }), [])
  assert.deepEqual(computeDirtyPages(settings, { ...emptyDraft, compat: { coverSize: '1536x1024', edits: false } }), [])
  assert.deepEqual(computeDirtyPages(settings, { ...emptyDraft, compat: { edits: true } }), ['cover'])
  assert.deepEqual(computeDirtyPages(settings, { ...emptyDraft, compat: { extraBody: '{"watermark":false}' } }), ['cover'])
  assert.deepEqual(computeDirtyPages(settings, { ...emptyDraft, compat: { inlineSize: '' } }), ['cover'])

  const untouched = buildSettingsPatch(settings, emptyDraft)
  assert.equal(Object.hasOwn(untouched, 'compatModel'), false)
  assert.equal(Object.hasOwn(untouched, 'compatEdits'), false)

  const patch = buildSettingsPatch(settings, {
    ...emptyDraft,
    coverProvider: 'openai-compat',
    coverModels: { 'openai-compat': '  black-forest-labs/FLUX.1-schnell  ' },
    coverKeys: { 'openai-compat': ' sk-new ' },
    coverBaseUrls: { 'openai-compat': ' https://api.siliconflow.cn/v1 ' },
    compat: { coverSize: ' 1024x1024 ', inlineSize: '', edits: true, extraBody: ' {"watermark":false} ' },
  })
  assert.equal(patch.coverProvider, 'openai-compat')
  assert.equal(patch.compatModel, 'black-forest-labs/FLUX.1-schnell')
  assert.equal(patch.compatKey, 'sk-new')
  assert.equal(patch.compatBaseUrl, 'https://api.siliconflow.cn/v1')
  assert.equal(patch.compatCoverSize, '1024x1024')
  assert.equal(patch.compatInlineSize, '')
  assert.equal(patch.compatEdits, true)
  assert.equal(patch.compatExtraBody, '{"watermark":false}')
})

test('compat model catalog: parses vendor/name, ranks OpenAI & compat image models above Gemini, auto-expands search, and highlights hits', () => {
  const parsed = parseCompatModelId('google/gemini-2.5-flash-image')
  assert.deepEqual(parsed, {
    id: 'google/gemini-2.5-flash-image',
    vendor: 'google',
    name: 'gemini-2.5-flash-image',
    monogram: 'G',
    isImage: true,
    compatTier: 'gemini-image',
    compatRank: 2,
  })
  assert.equal(parseCompatModelId('gpt-image-2').vendor, '')
  assert.equal(parseCompatModelId('gpt-image-2').monogram, 'G')
  assert.equal(parseCompatModelId('gpt-image-2').compatTier, 'openai-image')
  assert.equal(parseCompatModelId('Qwen/Qwen-Image').compatTier, 'compat-image')

  const sample = [
    'google/gemini-2.5-flash-image',
    'openai/gpt-image-2',
    'Qwen/Qwen-Image',
    'google/gemini-3-pro-image',
    'deepseek-ai/deepseek-v3.2',
    'anthropic/claude-sonnet-4.6',
    'qwen/qwen3.6-plus',
  ]

  // Default auto scope lands on 推荐生图 with OpenAI > compat > Gemini ranking
  const initial = buildCompatModelCatalog(sample, { selectedValue: 'openai/gpt-image-2' })
  assert.equal(initial.effectiveScope, 'image')
  assert.equal(initial.totalCount, 7)
  assert.equal(initial.imageCount, 4)
  assert.equal(initial.matchedCount, 4)
  assert.deepEqual(initial.flatItems.map(i => i.id), [
    'openai/gpt-image-2',
    'Qwen/Qwen-Image',
    'google/gemini-2.5-flash-image',
    'google/gemini-3-pro-image',
  ])
  assert.deepEqual(initial.vendors.map(v => v.id), ['openai', 'Qwen', 'google'])
  assert.equal(initial.flatItems.find(item => item.id === 'openai/gpt-image-2')?.isSelected, true)

  // Searching a non-image model while in image scope auto-expands to all models
  const expanded = buildCompatModelCatalog(sample, { scope: 'image', query: 'deepseek v3' })
  assert.equal(expanded.effectiveScope, 'all')
  assert.equal(expanded.autoExpandedToAll, true)
  assert.deepEqual(expanded.flatItems.map(i => i.id), ['deepseek-ai/deepseek-v3.2'])

  // All scope groups image models and other models into two labeled sections
  const allView = buildCompatModelCatalog(sample, { scope: 'all' })
  assert.deepEqual(allView.sections.map(s => s.id), ['image', 'other'])
  assert.equal(allView.sections[0].items.length, 4)
  assert.equal(allView.sections[1].items.length, 3)

  // Highlighting splits overlapping/multiple tokens cleanly
  assert.deepEqual(highlightModelText('gemini-2.5-flash-image', ['flash', 'img']), [
    { text: 'gemini-2.5-', hit: false },
    { text: 'flash', hit: true },
    { text: '-image', hit: false },
  ])
})

test('cover provider mode grouping & memory-aware mode switching', () => {
  assert.equal(coverProviderMode('ark'), 'api')
  assert.equal(coverProviderMode('bailian'), 'api')
  assert.equal(coverProviderMode('openai'), 'api')
  assert.equal(coverProviderMode('chatgpt-sub'), 'subscription')
  assert.equal(coverProviderMode('openai-compat'), 'custom')

  const groups = groupCoverProviders()
  assert.deepEqual(groups.api.map(item => item.id), ['ark', 'bailian', 'minimax', 'gemini', 'openai'])
  assert.deepEqual(groups.subscription.map(item => item.id), ['chatgpt-sub'])
  assert.deepEqual(groups.custom.map(item => item.id), ['openai-compat'])

  // Priority: remembered in session > saved coverProvider in mode > first ready provider in mode > first provider
  const bailianReadySettings = { ...BASE_SETTINGS, coverProvider: 'chatgpt-sub', arkKeySet: false, bailianKeySet: true }
  assert.equal(pickCoverProviderForMode('api', { settings: bailianReadySettings }), 'bailian')
  assert.equal(pickCoverProviderForMode('api', { settings: bailianReadySettings, lastByMode: { api: 'openai' } }), 'openai')
  assert.equal(pickCoverProviderForMode('api', { settings: { ...BASE_SETTINGS, coverProvider: 'minimax', arkKeySet: true } }), 'minimax')
  assert.equal(pickCoverProviderForMode('api', { settings: { ...BASE_SETTINGS, coverProvider: 'openai-compat', arkKeySet: false } }), 'ark')
  assert.equal(pickCoverProviderForMode('subscription', { settings: BASE_SETTINGS }), 'chatgpt-sub')
  assert.equal(pickCoverProviderForMode('custom', { settings: BASE_SETTINGS }), 'openai-compat')
})

test('describeCoverSelectionStatus: clearly distinguishes active saved model vs pending switch vs missing auth', () => {
  const minimaxSaved = {
    ...BASE_SETTINGS,
    coverProvider: 'minimax',
    minimaxKeySet: true,
    minimaxModel: 'MiniMax-H3-Image-Highspeed',
    bailianKeySet: true,
    bailianModel: 'qwen-image-3.0-pro',
    chatgptSubLoggedIn: false,
    chatgptSubModel: 'gpt-image-2.6-flare',
  }

  // Saved & ready strips redundant vendor prefix cleanly
  assert.deepEqual(
    describeCoverSelectionStatus(minimaxSaved, { providerId: 'minimax', modelId: 'MiniMax-H3-Image-Highspeed' }),
    { tone: 'ok', label: '当前生效：MiniMax · H3 Image Highspeed' },
  )

  // Within-vendor model change shows pending activation
  assert.deepEqual(
    describeCoverSelectionStatus(minimaxSaved, { providerId: 'minimax', modelId: 'MiniMax-H3-Image' }),
    { tone: 'pending', label: '保存后生效：MiniMax · H3 Image' },
  )

  // Switching to another ready provider shows exact target
  assert.deepEqual(
    describeCoverSelectionStatus(minimaxSaved, { providerId: 'bailian', modelId: 'qwen-image-3.0-pro' }),
    { tone: 'pending', label: '保存后生效：阿里云百炼 · Qwen-Image 3.0 Pro' },
  )

  // Switching to an unconfigured provider warns about missing key until a draft key is entered
  assert.deepEqual(
    describeCoverSelectionStatus(minimaxSaved, { providerId: 'openai', modelId: 'gpt-image-2.6-sunburst' }),
    { tone: 'pending', label: '保存后生效：OpenAI · GPT Image 2.6 Sunburst（待填密钥）' },
  )
  assert.deepEqual(
    describeCoverSelectionStatus(minimaxSaved, { providerId: 'openai', modelId: 'gpt-image-2.6-sunburst', draftKey: 'sk-test' }),
    { tone: 'pending', label: '保存后生效：OpenAI · GPT Image 2.6 Sunburst' },
  )

  // Saved unready provider clearly shows current selection + missing auth
  assert.deepEqual(
    describeCoverSelectionStatus({ ...minimaxSaved, coverProvider: 'chatgpt-sub' }, { providerId: 'chatgpt-sub' }),
    { tone: 'muted', label: '当前选中：ChatGPT 订阅 · GPT Image 2.6 Flare · 未登录' },
  )
})

test('describeImageHostStatus: 右上角显示当前生效的图床，切换未保存显示保存后生效', () => {
  const cloud = { ...BASE_SETTINGS, imageHost: 'cloudinary', cloudinary: { cloudName: 'demo', apiKey: 'k', apiSecretSet: true } }
  assert.deepEqual(describeImageHostStatus(cloud, null), { tone: 'ok', label: '当前生效：Cloudinary' })
  assert.deepEqual(describeImageHostStatus(cloud, 'r2'), { tone: 'pending', label: '保存后生效：Cloudflare R2' })
  const r2 = { ...cloud, imageHost: 'r2', r2: { accountId: 'a', accessKeyId: 'k', bucket: 'b', publicBaseUrl: 'https://x', secretAccessKeySet: true } }
  assert.deepEqual(describeImageHostStatus(r2, 'r2'), { tone: 'ok', label: '当前生效：Cloudflare R2' })
  assert.deepEqual(describeImageHostStatus({ ...r2, r2: { ...r2.r2, bucket: '' } }), { tone: 'muted', label: '当前选中：Cloudflare R2 · 待完善' })
})

test('palette preview marks only the appearance page dirty and can be reverted independently', () => {
  const settings = { ...BASE_SETTINGS, uiSkin: 'classic', uiPalette: 'pine' }
  const draft = { portraitUrl: null, preflightWords: null, endpoint: null, fixed: null, uiPalette: 'seal' }
  assert.deepEqual(computeDirtyPages(settings, draft), ['appearance'])
  const patch = buildSettingsPatch(settings, draft)
  assert.equal(patch.uiPalette, 'seal')
  assert.ok(!('theme' in patch) && !('uiSkin' in patch))
  for (const uiPalette of ['pine', null]) {
    const reset = { ...draft, uiPalette }
    assert.deepEqual(computeDirtyPages(settings, reset), [])
    assert.ok(!('uiPalette' in buildSettingsPatch(settings, reset)))
  }
})

test('style and palette share one dirty indicator independent of brand edits', () => {
  const settings = { ...BASE_SETTINGS, uiSkin: 'orbit', uiPalette: 'pine' }
  const draft = { portraitUrl: null, preflightWords: null, endpoint: null, fixed: null,
    uiSkin: 'landscape', uiPalette: 'plum', brand: { author: '编辑部' } }
  assert.deepEqual(computeDirtyPages(settings, draft), ['brand', 'appearance'])
  assert.deepEqual(computeDirtyPages(settings, { ...draft, uiSkin: null, uiPalette: null }), ['brand'])
  assert.deepEqual(computeDirtyPages(settings, { ...draft, brand: {} }), ['appearance'])
})
